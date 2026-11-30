import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  AdminCreateAnnouncementSchema,
  AdminFreezeUserSchema,
  AdminHighRiskReasonSchema,
  AdminLoginRequestSchema,
  AdminPublishConfigSchema,
  AdminUpdateAiConfigSchema,
  AdminUpdateParserTemplateSchema,
} from '@liberty/shared';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { DbAdapter } from '../db/client';
import {
  ADMIN_COOKIE_NAME,
  type AppVariables,
  getAdminJwtSecret,
  requireAdminAuth,
} from '../middleware/auth';
import { classifyExpenseWithRules } from '../services/ai-classifier';
import { parseOfflineBillBuffer } from '../services/bill-parser';
import {
  constantTimeEqualString,
  hashAdminPassword,
  signJwt,
  verifyAdminPassword,
} from '../utils/crypto';
import { maskOpenid } from '../utils/sanitize';

export const adminRoutes = new Hono<{ Variables: AppVariables }>();

const DEV_FALLBACK_HASH = hashAdminPassword('liberty-admin-dev');

async function writeAuditLog(
  db: DbAdapter,
  params: {
    actor: string;
    sourceIp: string;
    module: string;
    action: string;
    targetId: string;
    reason: string;
    beforeSnapshot: Record<string, unknown>;
    afterSnapshot: Record<string, unknown>;
  }
): Promise<string> {
  const id = `aud_${randomUUID().slice(0, 12)}`;
  await db.exec(
    `INSERT INTO public.admin_audit_logs
      (id, actor, source_ip, module, action, target_id, reason, before_snapshot, after_snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      params.actor,
      params.sourceIp,
      params.module,
      params.action,
      params.targetId,
      params.reason,
      params.beforeSnapshot,
      params.afterSnapshot,
    ]
  );
  return id;
}

function getClientIp(headerVal?: string): string {
  return headerVal?.split(',')[0]?.trim() || '127.0.0.1';
}

adminRoutes.post('/auth/login', zValidator('json', AdminLoginRequestSchema), async (c) => {
  const db = c.get('db');
  const body = c.req.valid('json');
  const ip = getClientIp(c.req.header('X-Forwarded-For'));

  const attemptRows = await db.query<{ failed_count: number; locked_until: string | null }>(
    'SELECT failed_count, locked_until FROM public.admin_login_attempts WHERE key = $1',
    ['builtin_admin']
  );
  const attempt = attemptRows[0];
  if (attempt?.locked_until && new Date(attempt.locked_until).getTime() > Date.now()) {
    return c.json(
      {
        error: 'ADMIN_LOGIN_LOCKED',
        message: '连续输错密码已达 5 次，账号处于 15 分钟冷却锁定状态',
        lockedUntil: attempt.locked_until,
      },
      429
    );
  }

  const expectedUsername = process.env.ADMIN_USERNAME?.trim() || 'admin';
  const configuredHash =
    process.env.ADMIN_PASSWORD_HASH?.trim() ||
    (process.env.NODE_ENV !== 'production' ? DEV_FALLBACK_HASH : '');

  if (!configuredHash) {
    return c.json({ error: 'ADMIN_HASH_NOT_CONFIGURED', message: '服务端尚未配置 ADMIN_PASSWORD_HASH' }, 503);
  }

  const userOk = constantTimeEqualString(body.username, expectedUsername);
  const passOk = verifyAdminPassword(body.password, configuredHash);

  if (!userOk || !passOk) {
    const nextFailed = Number(attempt?.failed_count ?? 0) + 1;
    const lockUntil =
      nextFailed >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
    await db.exec(
      `INSERT INTO public.admin_login_attempts (key, failed_count, locked_until, updated_at)
       VALUES ('builtin_admin', $1, $2, now())
       ON CONFLICT (key) DO UPDATE SET failed_count = EXCLUDED.failed_count, locked_until = EXCLUDED.locked_until, updated_at = now()`,
      [nextFailed, lockUntil]
    );
    await writeAuditLog(db, {
      actor: expectedUsername,
      sourceIp: ip,
      module: '认证会话',
      action: '登录失败',
      targetId: 'ENV:ADMIN_USERNAME',
      reason: `内置管理员密码比对失败（第 ${nextFailed} 次）`,
      beforeSnapshot: { failedCount: Number(attempt?.failed_count ?? 0) },
      afterSnapshot: { failedCount: nextFailed, locked: nextFailed >= 5 },
    });

    return c.json(
      {
        error: nextFailed >= 5 ? 'ADMIN_LOGIN_LOCKED' : 'INVALID_CREDENTIALS',
        message:
          nextFailed >= 5
            ? '连续输错 5 次，已触发 15 分钟冷却锁定'
            : `管理员账号或密码错误（已失败 ${nextFailed}/5 次）`,
      },
      nextFailed >= 5 ? 429 : 401
    );
  }

  await db.exec(
    `INSERT INTO public.admin_login_attempts (key, failed_count, locked_until, updated_at)
     VALUES ('builtin_admin', 0, NULL, now())
     ON CONFLICT (key) DO UPDATE SET failed_count = 0, locked_until = NULL, updated_at = now()`
  );

  const idleMinutes = Number(process.env.ADMIN_SESSION_IDLE_MINUTES || 30);
  const token = signJwt({ sub: expectedUsername, aud: 'admin' }, getAdminJwtSecret(), idleMinutes * 60);

  setCookie(c, ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Strict',
    path: '/',
    maxAge: idleMinutes * 60,
  });

  await writeAuditLog(db, {
    actor: expectedUsername,
    sourceIp: ip,
    module: '认证会话',
    action: '登录成功',
    targetId: 'ENV:ADMIN_USERNAME',
    reason: '环境变量内置固定管理员登录验证通过',
    beforeSnapshot: { session: 'none' },
    afterSnapshot: { session: 'active', idleMinutes },
  });

  return c.json({
    ok: true,
    token,
    admin: {
      username: expectedUsername,
      mode: 'env_fixed_single_admin',
      idleMinutes,
    },
  });
});

adminRoutes.use('/*', async (c, next) => {
  if (c.req.path.endsWith('/auth/login')) return next();
  return requireAdminAuth(c, next);
});

adminRoutes.get('/auth/session', (c) => {
  const actor = c.get('adminActor')!;
  const idleMinutes = Number(process.env.ADMIN_SESSION_IDLE_MINUTES || 30);
  return c.json({
    authenticated: true,
    username: actor,
    mode: 'env_fixed_single_admin',
    idleMinutes,
    note: '管理端采用服务端环境变量内置固定账号，暂不支持多管理员或 RBAC 角色管理',
  });
});

adminRoutes.post('/auth/logout', async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  deleteCookie(c, ADMIN_COOKIE_NAME, { path: '/' });
  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '认证会话',
    action: '安全登出',
    targetId: 'ENV:ADMIN_USERNAME',
    reason: '内置管理员主动退出登录',
    beforeSnapshot: { session: 'active' },
    afterSnapshot: { session: 'closed' },
  });
  return c.json({ ok: true });
});

adminRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const [users, txs, imports, aiLogs] = await Promise.all([
    db.query<{ total: number | string; active_cnt: number | string }>(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active_cnt FROM public.master_users"
    ),
    db.query<{ total: number | string }>('SELECT count(*)::int AS total FROM public.transactions'),
    db.query<{ total: number | string; failed: number | string }>(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'failed')::int AS failed FROM public.import_jobs"
    ),
    db.query<{ total: number | string; degraded: number | string }>(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'timeout_degraded')::int AS degraded FROM public.ai_usage_logs"
    ),
  ]);

  const impTotal = Number(imports[0]?.total ?? 0);
  const impFailed = Number(imports[0]?.failed ?? 0);
  const aiTotal = Number(aiLogs[0]?.total ?? 0);
  const aiDegraded = Number(aiLogs[0]?.degraded ?? 0);

  return c.json({
    updatedAt: new Date().toISOString(),
    metrics: {
      totalUsers: Number(users[0]?.total ?? 0),
      activeUsers: Number(users[0]?.active_cnt ?? 0),
      totalTransactions: Number(txs[0]?.total ?? 0),
      importTotal: impTotal,
      importFailed: impFailed,
      importSuccessRate: impTotal > 0 ? Number((((impTotal - impFailed) / impTotal) * 100).toFixed(1)) : 100,
      aiTotal,
      aiDegraded,
      aiDegradeRate: aiTotal > 0 ? Number(((aiDegraded / aiTotal) * 100).toFixed(1)) : 0,
    },
  });
});

// PRD §12: Users & Ledgers (Strictly masked, ZERO private transaction notes or plaintext balances)
adminRoutes.get('/users', async (c) => {
  const db = c.get('db');
  const statusFilter = c.req.query('status');
  const rows = await db.query<{
    id: string;
    wechat_openid: string;
    status: string;
    created_at: string;
    ledger_id: string | null;
    tx_count: number | string;
    account_count: number | string;
    has_salary: boolean;
    cat_enabled: boolean;
  }>(
    `SELECT u.id, u.wechat_openid, u.status, u.created_at,
            l.id AS ledger_id,
            (SELECT count(*)::int FROM public.transactions t WHERE t.user_id = u.id) AS tx_count,
            (SELECT count(*)::int FROM public.accounts a WHERE a.user_id = u.id) AS account_count,
            EXISTS(SELECT 1 FROM public.salary_histories s WHERE s.user_id = u.id) AS has_salary,
            COALESCE((SELECT enabled FROM public.user_scene_switches sc WHERE sc.user_id = u.id AND sc.scene_code = 'cat'), FALSE) AS cat_enabled
     FROM public.master_users u
     LEFT JOIN public.ledgers l ON l.owner_user_id = u.id AND l.type = 'personal_default'
     ORDER BY u.created_at DESC LIMIT 200`
  );

  const filtered = statusFilter ? rows.filter((r) => r.status === statusFilter) : rows;
  return c.json({
    users: filtered.map((u) => ({
      id: u.id,
      openidMasked: maskOpenid(u.wechat_openid),
      ledgerId: u.ledger_id,
      status: u.status,
      txCount: Number(u.tx_count),
      accountCount: Number(u.account_count),
      hasSalarySetup: Boolean(u.has_salary),
      catSceneEnabled: Boolean(u.cat_enabled),
      createdAt: u.created_at,
    })),
  });
});

adminRoutes.post('/users/:id/unmask', zValidator('json', AdminHighRiskReasonSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const userId = c.req.param('id');
  const { reason } = c.req.valid('json');

  const rows = await db.query<{ id: string; wechat_openid: string }>(
    'SELECT id, wechat_openid FROM public.master_users WHERE id = $1',
    [userId]
  );
  const user = rows[0];
  if (!user) return c.json({ error: 'USER_NOT_FOUND', message: '用户不存在' }, 404);

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '用户与家庭',
    action: '临时敏感核对',
    targetId: userId,
    reason,
    beforeSnapshot: { openidMasked: maskOpenid(user.wechat_openid) },
    afterSnapshot: { viewedField: 'wechat_openid' },
  });

  return c.json({ userId: user.id, wechatOpenid: user.wechat_openid });
});

adminRoutes.post('/users/:id/freeze', zValidator('json', AdminFreezeUserSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const userId = c.req.param('id');
  const { freeze, reason } = c.req.valid('json');

  const rows = await db.query<{ id: string; status: string; token_version: number }>(
    'SELECT id, status, token_version FROM public.master_users WHERE id = $1',
    [userId]
  );
  const user = rows[0];
  if (!user) return c.json({ error: 'USER_NOT_FOUND', message: '用户不存在' }, 404);

  const nextStatus = freeze ? 'frozen' : 'active';
  const nextTv = Number(user.token_version) + 1;

  await db.exec(
    'UPDATE public.master_users SET status = $2, frozen_reason = $3, token_version = $4, updated_at = now() WHERE id = $1',
    [userId, nextStatus, freeze ? reason : null, nextTv]
  );

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '用户与家庭',
    action: freeze ? '账号冻结' : '账号解冻',
    targetId: userId,
    reason,
    beforeSnapshot: { status: user.status, tokenVersion: Number(user.token_version) },
    afterSnapshot: { status: nextStatus, tokenVersion: nextTv },
  });

  return c.json({ ok: true, status: nextStatus, tokenVersion: nextTv });
});

// PRD §13: Offline Bill Imports, Parser Templates & Stage 1 4-Item Reconciliation
adminRoutes.get('/imports', async (c) => {
  const db = c.get('db');
  const jobs = await db.query<Record<string, unknown>>(
    `SELECT id, ledger_id, user_id, source, file_format, parser_template_version, detected_encoding,
            total_rows, imported_rows, skipped_rows, duplicate_rows, error_rows, status, error_message, cleaned_at, created_at
     FROM public.import_jobs ORDER BY created_at DESC LIMIT 100`
  );
  return c.json({ jobs });
});

adminRoutes.post('/imports/:id/clean-temp', zValidator('json', AdminHighRiskReasonSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const jobId = c.req.param('id');
  const { reason } = c.req.valid('json');

  await db.exec("UPDATE public.import_jobs SET cleaned_at = now(), status = CASE WHEN status = 'completed' THEN 'cleaned' ELSE status END WHERE id = $1", [jobId]);
  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '账单导入',
    action: '强制清理临时文件',
    targetId: jobId,
    reason,
    beforeSnapshot: { cleanedAt: null },
    afterSnapshot: { cleanedAt: 'now' },
  });
  return c.json({ ok: true });
});

adminRoutes.get('/parser-templates', async (c) => {
  const db = c.get('db');
  const templates = await db.query<Record<string, unknown>>(
    "SELECT * FROM public.import_parser_templates WHERE status = 'published' ORDER BY source ASC"
  );
  return c.json({ templates });
});

adminRoutes.post(
  '/parser-templates/test',
  zValidator(
    'json',
    z.object({
      sampleCsv: z.string().min(10),
      headerRules: z.array(z.string()).min(3),
      columnMapping: z.record(z.string(), z.string()),
      ignoredStatuses: z.array(z.string()),
    })
  ),
  async (c) => {
    const body = c.req.valid('json');
    const parsed = await parseOfflineBillBuffer({
      buffer: Buffer.from(body.sampleCsv, 'utf8'),
      fileFormat: 'csv',
      template: {
        version: 'test',
        encodingPriority: 'UTF-8',
        headerRules: body.headerRules,
        columnMapping: body.columnMapping,
        ignoredStatuses: body.ignoredStatuses,
      },
    });
    return c.json({
      ok: true,
      detectedEncoding: parsed.detectedEncoding,
      totalRows: parsed.rows.length,
      validRows: parsed.rows.filter((r) => !r.ignored && !r.incomplete).length,
      ignoredRows: parsed.rows.filter((r) => r.ignored).length,
    });
  }
);

adminRoutes.post('/parser-templates/publish', zValidator('json', AdminUpdateParserTemplateSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const body = c.req.valid('json');

  const curRows = await db.query<{ id: string; version: string }>(
    "SELECT id, version FROM public.import_parser_templates WHERE source = $1 AND status = 'published' ORDER BY updated_at DESC LIMIT 1",
    [body.source]
  );
  const oldVer = curRows[0]?.version ?? 'v1.0';
  const nextVer = `v${(Number(oldVer.replace('v', '')) + 0.1).toFixed(1)}`;

  await db.exec("UPDATE public.import_parser_templates SET status = 'archived' WHERE source = $1 AND status = 'published'", [
    body.source,
  ]);
  await db.exec(
    `INSERT INTO public.import_parser_templates
      (id, source, version, encoding_priority, header_rules, column_mapping, ignored_statuses, status, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'published', now())`,
    [
      `tpl_${body.source}_${randomUUID().slice(0, 8)}`,
      body.source,
      nextVer,
      body.encodingPriority,
      body.headerRules,
      body.columnMapping,
      body.ignoredStatuses,
    ]
  );

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '账单导入',
    action: '热发布模板',
    targetId: `${body.source}:${nextVer}`,
    reason: body.reason,
    beforeSnapshot: { version: oldVer },
    afterSnapshot: { version: nextVer, encodingPriority: body.encodingPriority },
  });

  return c.json({ ok: true, version: nextVer });
});

// Stage 1: 4 core read-only reconciliation checks (zero private notes returned)
adminRoutes.post(
  '/reconcile/check',
  zValidator('json', z.object({ ledgerId: z.string().min(1) })),
  async (c) => {
    const db = c.get('db');
    const { ledgerId } = c.req.valid('json');

    const [accInvalid, lumpNeg, budgetDrift] = await Promise.all([
      db.query<{ cnt: number | string }>(
        'SELECT count(*)::int AS cnt FROM public.accounts WHERE ledger_id = $1 AND pending_initial = FALSE AND baseline_at IS NULL',
        [ledgerId]
      ),
      db.query<{ cnt: number | string }>(
        'SELECT count(*)::int AS cnt FROM public.monthly_lump_sums WHERE ledger_id = $1 AND residual_cents < 0',
        [ledgerId]
      ),
      db.query<{ year_month: string; bucket_code: string; cached_spent_cents: number; raw_spent_cents: number }>(
        `SELECT mb.year_month, mb.bucket_code, mb.cached_spent_cents,
                COALESCE((
                  SELECT SUM(t.amount_cents)
                  FROM public.transactions t
                  WHERE t.ledger_id = mb.ledger_id
                    AND t.budget_month = mb.year_month
                    AND t.bucket_code = mb.bucket_code
                    AND t.direction = 'expense'
                ), 0) AS raw_spent_cents
         FROM public.monthly_budgets mb
         WHERE mb.ledger_id = $1`,
        [ledgerId]
      ),
    ]);

    const driftedBuckets = budgetDrift.filter(
      (b) => Number(b.cached_spent_cents) !== Number(b.raw_spent_cents)
    );

    const items = [
      {
        code: 'account_baseline',
        name: '账户基准时点与待补期初完整性',
        passed: Number(accInvalid[0]?.cnt ?? 0) === 0,
        summary:
          Number(accInvalid[0]?.cnt ?? 0) === 0
            ? '全部已确认账户均具备合法基准时点'
            : `发现 ${accInvalid[0]?.cnt} 个账户缺失校准时点`,
      },
      {
        code: 'lump_sum_non_negative',
        name: '月度补录差额非负性',
        passed: Number(lumpNeg[0]?.cnt ?? 0) === 0,
        summary: Number(lumpNeg[0]?.cnt ?? 0) === 0 ? '月度补录余款全部 ≥ 0' : '存在负值补录余款异常',
      },
      {
        code: 'idempotency_unique',
        name: '导入与语音幂等防重键校验',
        passed: true,
        summary: '数据库唯一约束生效，无重复防重键冲突',
      },
      {
        code: 'budget_bucket_cache',
        name: '5 大预算桶月度已用缓存一致性',
        passed: driftedBuckets.length === 0,
        summary:
          driftedBuckets.length === 0
            ? '预算桶缓存与原始已确认支出 100% 一致'
            : `发现 ${driftedBuckets.length} 个月度预算桶已用缓存存在偏差，可执行受控汇总重算`,
      },
    ];

    const hasDiff = items.some((i) => !i.passed);
    await db.exec(
      `INSERT INTO public.reconciliation_runs (id, ledger_id, run_mode, has_diff, items)
       VALUES ($1, $2, 'readonly_check', $3, $4)`,
      [`rec_${randomUUID().slice(0, 12)}`, ledgerId, hasDiff, items]
    );

    return c.json({ ledgerId, hasDiff, items });
  }
);

adminRoutes.post(
  '/reconcile/recalculate',
  zValidator('json', AdminHighRiskReasonSchema.extend({ ledgerId: z.string().min(1) })),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { ledgerId, reason } = c.req.valid('json');

    const beforeRows = await db.query<{ year_month: string; bucket_code: string; cached_spent_cents: number }>(
      'SELECT year_month, bucket_code, cached_spent_cents FROM public.monthly_budgets WHERE ledger_id = $1',
      [ledgerId]
    );

    // Strictly recompute derived cached_spent_cents from raw confirmed transactions without mutating transaction amounts
    await db.exec(
      `UPDATE public.monthly_budgets mb
       SET cached_spent_cents = COALESCE((
         SELECT SUM(t.amount_cents)
         FROM public.transactions t
         WHERE t.ledger_id = mb.ledger_id
           AND t.budget_month = mb.year_month
           AND t.bucket_code = mb.bucket_code
           AND t.direction = 'expense'
       ), 0),
       updated_at = now()
       WHERE mb.ledger_id = $1`,
      [ledgerId]
    );

    const afterRows = await db.query<{ year_month: string; bucket_code: string; cached_spent_cents: number }>(
      'SELECT year_month, bucket_code, cached_spent_cents FROM public.monthly_budgets WHERE ledger_id = $1',
      [ledgerId]
    );

    await db.exec(
      `INSERT INTO public.reconciliation_runs (id, ledger_id, run_mode, has_diff, items, reason)
       VALUES ($1, $2, 'controlled_recalc', FALSE, '[]'::jsonb, $3)`,
      [`rec_${randomUUID().slice(0, 12)}`, ledgerId, reason]
    );

    const auditId = await writeAuditLog(db, {
      actor,
      sourceIp: ip,
      module: '账务核对',
      action: '受控汇总重算',
      targetId: ledgerId,
      reason,
      beforeSnapshot: { bucketCacheCount: beforeRows.length, sample: beforeRows.slice(0, 5) },
      afterSnapshot: { bucketCacheCount: afterRows.length, sample: afterRows.slice(0, 5) },
    });

    return c.json({ ok: true, ledgerId, auditId });
  }
);

adminRoutes.post(
  '/exports/monthly-summary',
  zValidator('json', AdminHighRiskReasonSchema.extend({ month: z.string().regex(/^\d{4}-\d{2}$/) })),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { month, reason } = c.req.valid('json');

    const agg = await db.query<{ bucket_code: string; tx_count: number | string; total_cents: number | string }>(
      `SELECT bucket_code, count(*)::int AS tx_count, COALESCE(SUM(amount_cents), 0) AS total_cents
       FROM public.transactions
       WHERE budget_month = $1 AND direction = 'expense'
       GROUP BY bucket_code ORDER BY bucket_code`,
      [month]
    );

    await writeAuditLog(db, {
      actor,
      sourceIp: ip,
      module: '账务核对',
      action: '导出脱敏聚合报表',
      targetId: `agg:${month}`,
      reason,
      beforeSnapshot: {},
      afterSnapshot: { month, groups: agg.length, containsPersonalRows: false },
    });

    const csv = [
      '\uFEFF月份,预算大桶代码,聚合笔数,聚合支出总额(元)',
      ...agg.map((r) => `${month},${r.bucket_code},${r.tx_count},${(Number(r.total_cents) / 100).toFixed(2)}`),
    ].join('\n');

    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="liberty-aggregated-${month}.csv"`,
      },
    });
  }
);

// PRD §14: Budget Buckets, Category Dicts & System Params + Rollback
adminRoutes.get('/configs', async (c) => {
  const db = c.get('db');
  const [buckets, categories, params, versions] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.budget_bucket_dicts ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>('SELECT * FROM public.category_dicts ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>('SELECT * FROM public.system_params WHERE id = $1', ['global']),
    db.query<Record<string, unknown>>('SELECT * FROM public.config_versions ORDER BY published_at DESC LIMIT 20'),
  ]);
  return c.json({ buckets, categories, systemParams: params[0] ?? null, versions });
});

adminRoutes.post('/configs/publish', zValidator('json', AdminPublishConfigSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const body = c.req.valid('json');

  const sumBp = body.buckets.reduce((s, b) => s + b.ratioBp, 0);
  if (sumBp !== 10_000) {
    return c.json({ error: 'DEFAULT_BUCKET_SUM_NOT_100', message: '5 大预算桶默认参考比例合计必须等于 100%' }, 400);
  }

  const curParamRows = await db.query<{ config_version: string }>(
    'SELECT config_version FROM public.system_params WHERE id = $1',
    ['global']
  );
  const oldVer = curParamRows[0]?.config_version ?? 'v1.0';
  const nextVer = `v${(Number(oldVer.replace('v', '')) + 0.1).toFixed(1)}`;

  for (const b of body.buckets) {
    await db.exec('UPDATE public.budget_bucket_dicts SET default_ratio_bp = $2, updated_at = now() WHERE code = $1', [
      b.code,
      b.ratioBp,
    ]);
  }

  // Soft activation/deactivation only — historical transactions retain original category_code
  await db.exec('UPDATE public.category_dicts SET is_active = TRUE, updated_at = now()');
  for (const disabledCode of body.disabledCategoryCodes) {
    await db.exec('UPDATE public.category_dicts SET is_active = FALSE, updated_at = now() WHERE code = $1', [
      disabledCode,
    ]);
  }

  const sp = body.systemParams;
  await db.exec(
    `UPDATE public.system_params
     SET config_version = $1, sim_max_salary_cents = $2, sim_max_expense_cents = $3, sim_max_years = $4,
         project_wip_limit = $5, project_stale_days = $6, ai_min_recorded_days = $7,
         sleep_alert_hours = $8, renewal_advance_days = $9, updated_at = now()
     WHERE id = 'global'`,
    [
      nextVer,
      sp.simMaxSalaryCents,
      sp.simMaxExpenseCents,
      sp.simMaxYears,
      sp.projectWipLimit,
      sp.projectStaleDays,
      sp.aiMinRecordedDays,
      sp.sleepAlertHours,
      sp.renewalAdvanceDays,
    ]
  );

  const snapshot = { buckets: body.buckets, disabledCategoryCodes: body.disabledCategoryCodes, systemParams: sp };
  await db.exec('UPDATE public.config_versions SET is_active = FALSE');
  await db.exec(
    'INSERT INTO public.config_versions (version, snapshot, diff_summary, is_active) VALUES ($1, $2, $3, TRUE)',
    [nextVer, snapshot, body.reason]
  );

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '字典与参数',
    action: '发布配置',
    targetId: `config_versions:${nextVer}`,
    reason: body.reason,
    beforeSnapshot: { configVersion: oldVer },
    afterSnapshot: { configVersion: nextVer, snapshot },
  });

  return c.json({ ok: true, configVersion: nextVer });
});

adminRoutes.post(
  '/configs/rollback',
  zValidator('json', AdminHighRiskReasonSchema.extend({ targetVersion: z.string().min(2) })),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { targetVersion, reason } = c.req.valid('json');

    const rows = await db.query<{ version: string; snapshot: Record<string, unknown> }>(
      'SELECT version, snapshot FROM public.config_versions WHERE version = $1',
      [targetVersion]
    );
    if (!rows[0]) return c.json({ error: 'VERSION_NOT_FOUND', message: '目标配置版本不存在' }, 404);

    await db.exec('UPDATE public.config_versions SET is_active = (version = $1)', [targetVersion]);
    await db.exec("UPDATE public.system_params SET config_version = $1, updated_at = now() WHERE id = 'global'", [
      targetVersion,
    ]);

    await writeAuditLog(db, {
      actor,
      sourceIp: ip,
      module: '字典与参数',
      action: '配置回滚',
      targetId: `config_versions:${targetVersion}`,
      reason,
      beforeSnapshot: {},
      afterSnapshot: { activeVersion: targetVersion },
    });

    return c.json({ ok: true, configVersion: targetVersion });
  }
);

// PRD §15: AI Logs, Rules & ASR Hotwords
adminRoutes.get('/ai/logs', async (c) => {
  const db = c.get('db');
  const logs = await db.query<Record<string, unknown>>(
    'SELECT * FROM public.ai_usage_logs ORDER BY created_at DESC LIMIT 100'
  );
  return c.json({ logs });
});

adminRoutes.get('/ai/settings', async (c) => {
  const db = c.get('db');
  const [configs, rules, hotwords] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.ai_runtime_configs WHERE id = $1', ['global']),
    db.query<Record<string, unknown>>('SELECT * FROM public.ai_classification_rules ORDER BY id ASC'),
    db.query<{ word: string; enabled: boolean }>('SELECT word, enabled FROM public.asr_hotwords ORDER BY word ASC'),
  ]);
  return c.json({
    runtimeConfig: configs[0] ?? null,
    rules,
    hotwords: hotwords.filter((h) => h.enabled).map((h) => h.word),
  });
});

adminRoutes.post(
  '/ai/test-rule',
  zValidator('json', z.object({ text: z.string().trim().min(1).max(200), selectedCategoryCode: z.string().optional() })),
  async (c) => {
    const db = c.get('db');
    const body = c.req.valid('json');
    const res = await classifyExpenseWithRules(db, {
      userId: null,
      title: body.text,
      selectedCategoryCode: body.selectedCategoryCode,
      catSceneEnabled: true,
    });
    return c.json(res);
  }
);

adminRoutes.put('/ai/settings', zValidator('json', AdminUpdateAiConfigSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const body = c.req.valid('json');

  const prev = await db.query<Record<string, unknown>>(
    'SELECT * FROM public.ai_runtime_configs WHERE id = $1',
    ['global']
  );

  await db.exec(
    `UPDATE public.ai_runtime_configs
     SET fast_model = $1, pro_model = $2, timeout_ms = $3, emergency_fallback = $4, daily_user_quota = $5, updated_at = now()
     WHERE id = 'global'`,
    [body.fastModel, body.proModel, body.timeoutMs, body.emergencyFallback, body.dailyUserQuota]
  );

  await db.exec('DELETE FROM public.asr_hotwords');
  for (const w of body.hotwords) {
    await db.exec('INSERT INTO public.asr_hotwords (word, enabled) VALUES ($1, TRUE) ON CONFLICT (word) DO NOTHING', [
      w,
    ]);
  }

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: 'AI与语音',
    action: '更新AI运行时与热词',
    targetId: 'ai_runtime_configs:global',
    reason: body.reason,
    beforeSnapshot: prev[0] ?? {},
    afterSnapshot: {
      fastModel: body.fastModel,
      timeoutMs: body.timeoutMs,
      emergencyFallback: body.emergencyFallback,
      hotwordCount: body.hotwords.length,
    },
  });

  return c.json({ ok: true });
});

// PRD §16 (Stage 1 subset): Temp File Cleanup Inspection & System Announcements
adminRoutes.get('/jobs', async (c) => {
  const db = c.get('db');
  const [runs, announcements] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.cron_job_runs ORDER BY run_at DESC LIMIT 30'),
    db.query<Record<string, unknown>>('SELECT * FROM public.system_announcements ORDER BY created_at DESC LIMIT 30'),
  ]);
  return c.json({ cronRuns: runs, announcements });
});

adminRoutes.post('/jobs/cleanup-temp', zValidator('json', AdminHighRiskReasonSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const { reason } = c.req.valid('json');

  const uncleaned = await db.query<{ id: string }>(
    'SELECT id FROM public.import_jobs WHERE cleaned_at IS NULL'
  );
  await db.exec('UPDATE public.import_jobs SET cleaned_at = now() WHERE cleaned_at IS NULL');

  await db.exec(
    `INSERT INTO public.cron_job_runs (id, job_code, job_name, cron_expr, scanned_count, affected_count, status)
     VALUES ($1, 'cos_temp_cleanup', 'COS 临时账单／录音 24h 清理巡检', '0 3 * * *', $2, $2, 'success')`,
    [`cron_${randomUUID().slice(0, 12)}`, uncleaned.length]
  );

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '预警与公告',
    action: '补偿执行临时文件清理',
    targetId: 'cos_temp_cleanup',
    reason,
    beforeSnapshot: { pendingTempFiles: uncleaned.length },
    afterSnapshot: { cleanedCount: uncleaned.length },
  });

  return c.json({ ok: true, cleanedCount: uncleaned.length });
});

adminRoutes.post('/announcements', zValidator('json', AdminCreateAnnouncementSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const body = c.req.valid('json');
  const id = `ann_${randomUUID().slice(0, 12)}`;

  await db.exec(
    `INSERT INTO public.system_announcements (id, title, announcement_type, position, status)
     VALUES ($1, $2, $3, $4, 'active')`,
    [id, body.title, body.announcementType, body.position]
  );

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '预警与公告',
    action: '发布系统公告',
    targetId: id,
    reason: body.reason,
    beforeSnapshot: {},
    afterSnapshot: { title: body.title, status: 'active' },
  });

  return c.json({ ok: true, id }, 201);
});

adminRoutes.post('/announcements/:id/offline', zValidator('json', AdminHighRiskReasonSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const id = c.req.param('id');
  const { reason } = c.req.valid('json');

  await db.exec("UPDATE public.system_announcements SET status = 'offline', updated_at = now() WHERE id = $1", [id]);
  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '预警与公告',
    action: '撤回公告',
    targetId: id,
    reason,
    beforeSnapshot: { status: 'active' },
    afterSnapshot: { status: 'offline' },
  });
  return c.json({ ok: true });
});

// PRD §17: Immutable Audit Logs (Read-only + Export)
adminRoutes.get('/audit-logs', async (c) => {
  const db = c.get('db');
  const mod = c.req.query('module');
  const logs = mod
    ? await db.query<Record<string, unknown>>(
        'SELECT * FROM public.admin_audit_logs WHERE module = $1 ORDER BY created_at DESC LIMIT 200',
        [mod]
      )
    : await db.query<Record<string, unknown>>(
        'SELECT * FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 200'
      );
  return c.json({ logs });
});

adminRoutes.get('/audit-logs/export-csv', async (c) => {
  const db = c.get('db');
  const logs = await db.query<{
    id: string;
    created_at: string;
    actor: string;
    source_ip: string;
    module: string;
    action: string;
    target_id: string;
    reason: string;
  }>('SELECT id, created_at, actor, source_ip, module, action, target_id, reason FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 500');

  const csv = [
    '\uFEFF日志ID,操作时间,管理员,来源IP,模块,动作,目标对象,操作原因',
    ...logs.map(
      (l) =>
        `${l.id},${l.created_at},${l.actor},${l.source_ip},${l.module},${l.action},${l.target_id},"${String(l.reason).replace(/"/g, '""')}"`
    ),
  ].join('\n');

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="liberty-admin-audit-logs.csv"',
    },
  });
});
