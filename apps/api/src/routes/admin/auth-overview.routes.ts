import { zValidator } from '@hono/zod-validator';
import { AdminLoginRequestSchema } from '@liberty/shared';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { getRuntimeCapabilities } from '../../config/env';
import { ADMIN_COOKIE_NAME, type AppVariables, getAdminJwtSecret } from '../../middleware/auth';
import { getClientIp, writeAuditLog } from '../../services/audit-logger';
import {
  constantTimeEqualString,
  hashAdminPassword,
  signJwt,
  verifyAdminPassword,
} from '../../utils/crypto';

export const adminAuthOverviewRoutes = new Hono<{ Variables: AppVariables }>();

const DEV_FALLBACK_HASH = hashAdminPassword('liberty-admin-dev');

adminAuthOverviewRoutes.post('/auth/login', zValidator('json', AdminLoginRequestSchema), async (c) => {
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
    const lockUntil = nextFailed >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
    await db.transaction(async (tx) => {
      await tx.exec(
        `INSERT INTO public.admin_login_attempts (key, failed_count, locked_until, updated_at)
         VALUES ('builtin_admin', $1, $2, now())
         ON CONFLICT (key) DO UPDATE SET failed_count = EXCLUDED.failed_count, locked_until = EXCLUDED.locked_until, updated_at = now()`,
        [nextFailed, lockUntil]
      );
      await writeAuditLog(tx, {
        actor: expectedUsername,
        sourceIp: ip,
        module: '认证会话',
        action: '登录失败',
        targetId: 'ENV:ADMIN_USERNAME',
        reason: `内置管理员密码比对失败（第 ${nextFailed} 次）`,
        beforeSnapshot: { failedCount: Number(attempt?.failed_count ?? 0) },
        afterSnapshot: { failedCount: nextFailed, locked: nextFailed >= 5 },
      });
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

  const idleMinutes = Number(process.env.ADMIN_SESSION_IDLE_MINUTES || 30);
  const token = signJwt({ sub: expectedUsername, aud: 'admin' }, getAdminJwtSecret(), idleMinutes * 60);

  setCookie(c, ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Strict',
    path: '/',
    maxAge: idleMinutes * 60,
  });

  await db.transaction(async (tx) => {
    await tx.exec(
      `INSERT INTO public.admin_login_attempts (key, failed_count, locked_until, updated_at)
       VALUES ('builtin_admin', 0, NULL, now())
       ON CONFLICT (key) DO UPDATE SET failed_count = 0, locked_until = NULL, updated_at = now()`
    );
    await writeAuditLog(tx, {
      actor: expectedUsername,
      sourceIp: ip,
      module: '认证会话',
      action: '登录成功',
      targetId: 'ENV:ADMIN_USERNAME',
      reason: '环境变量内置固定管理员登录验证通过',
      beforeSnapshot: { session: 'none' },
      afterSnapshot: { session: 'active', idleMinutes },
    });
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

adminAuthOverviewRoutes.get('/auth/session', (c) => {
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

adminAuthOverviewRoutes.post('/auth/logout', async (c) => {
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

adminAuthOverviewRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const caps = getRuntimeCapabilities(db.driver);

  const [users, txs, imports, aiLogs, storageCnt, extTables] = await Promise.all([
    db.query<{ total: number | string; active_cnt: number | string }>(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active_cnt FROM public.master_users"
    ),
    db.query<{ total: number | string }>('SELECT count(*)::int AS total FROM public.transactions'),
    db.query<{ total: number | string; failed: number | string }>(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'failed')::int AS failed FROM public.import_jobs"
    ),
    db.query<{ total: number | string; degraded: number | string; err_cnt: number | string }>(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'timeout_degraded')::int AS degraded, count(*) FILTER (WHERE status = 'error')::int AS err_cnt FROM public.ai_usage_logs"
    ),
    db
      .query<{ active_cnt: number | string }>(
        "SELECT count(*) FILTER (WHERE status = 'active')::int AS active_cnt FROM public.storage_objects"
      )
      .catch(() => [{ active_cnt: 0 }]),
    db
      .query<{ cnt: number | string }>(
        "SELECT count(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
      )
      .catch(() => [{ cnt: 0 }]),
  ]);

  const impTotal = Number(imports[0]?.total ?? 0);
  const impFailed = Number(imports[0]?.failed ?? 0);
  const aiTotal = Number(aiLogs[0]?.total ?? 0);
  const aiDegraded = Number(aiLogs[0]?.degraded ?? 0);
  const aiError = Number(aiLogs[0]?.err_cnt ?? 0);

  return c.json({
    updatedAt: new Date().toISOString(),
    runtime: {
      wechatMiniappAppId: caps.wechatMiniappAppId,
      dbDriver: caps.dbDriver,
      storageDriver: caps.storageDriver,
      activeAsrSummary: caps.activeAsrSummary,
      totalSchemaTables: Number(extTables[0]?.cnt ?? 0),
    },
    metrics: {
      totalUsers: Number(users[0]?.total ?? 0),
      activeUsers: Number(users[0]?.active_cnt ?? 0),
      totalTransactions: Number(txs[0]?.total ?? 0),
      importTotal: impTotal,
      importFailed: impFailed,
      importSuccessRate: impTotal > 0 ? Number((((impTotal - impFailed) / impTotal) * 100).toFixed(1)) : 100,
      aiTotal,
      aiDegraded,
      aiError,
      aiDegradeRate: aiTotal > 0 ? Number(((aiDegraded / aiTotal) * 100).toFixed(1)) : 0,
      pendingTempObjects: Number(storageCnt[0]?.active_cnt ?? 0),
    },
  });
});
