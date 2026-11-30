import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  AiClassifyRequestSchema,
  ApplyAnnualBudgetSchema,
  CalibrateAccountSchema,
  CreateAccountSchema,
  CreateTransactionSchema,
  DEFAULT_BUDGET_BUCKETS,
  LedgerResetRequestSchema,
  MiniProgramLoginRequestSchema,
  ProfileUpdateSchema,
  SaveAnnualBudgetSchema,
  SaveMonthlyBudgetSchema,
  SaveMonthlyLumpSumSchema,
  VoiceParseRequestSchema,
  computeAccountCurrentBalanceCents,
  computeBudgetAllocation,
  computeMonthlyLumpSumResidual,
  computeRunway,
  computeTotalSavingsCents,
  deductFromLumpSumResidual,
  isBucketOverspent,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode } from '@liberty/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { DbAdapter } from '../db/client';
import { type AppVariables, getMpJwtSecret, requireMpAuth } from '../middleware/auth';
import { classifyExpenseWithRules, parseVoiceTranscriptToCards } from '../services/ai-classifier';
import { parseOfflineBillBuffer } from '../services/bill-parser';
import { signJwt } from '../utils/crypto';

export const mpRoutes = new Hono<{ Variables: AppVariables }>();

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toIsoDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

async function loadAccountsWithBalance(db: DbAdapter, ledgerId: string) {
  const accounts = await db.query<{
    id: string;
    name: string;
    account_type: 'debit_card' | 'cash';
    pending_initial: boolean;
    include_in_savings: boolean;
    include_in_runway: boolean;
    initial_balance_cents: number | null;
    baseline_balance_cents: number;
    baseline_at: Date | string | null;
  }>(
    `SELECT id, name, account_type, pending_initial, include_in_savings, include_in_runway,
            initial_balance_cents, baseline_balance_cents, baseline_at
     FROM public.accounts WHERE ledger_id = $1 ORDER BY created_at ASC`,
    [ledgerId]
  );

  const txs = await db.query<{
    account_id: string;
    counterparty_account_id: string | null;
    direction: 'income' | 'expense' | 'self_transfer';
    amount_cents: number;
    occurred_at: Date | string;
  }>(
    `SELECT account_id, counterparty_account_id, direction, amount_cents, occurred_at
     FROM public.transactions WHERE ledger_id = $1`,
    [ledgerId]
  );

  const txDeltas = txs.map((t) => ({
    accountId: t.account_id,
    counterpartyAccountId: t.counterparty_account_id,
    direction: t.direction,
    amountCents: Number(t.amount_cents),
    occurredAt: toIsoTimestamp(t.occurred_at),
  }));

  return accounts.map((acc) => {
    const snap = {
      id: acc.id,
      pendingInitial: Boolean(acc.pending_initial),
      includeInSavings: Boolean(acc.include_in_savings),
      includeInRunway: Boolean(acc.include_in_runway),
      baselineBalanceCents: Number(acc.baseline_balance_cents),
      baselineAt: acc.baseline_at ? toIsoTimestamp(acc.baseline_at) : null,
    };
    const currentBalanceCents = computeAccountCurrentBalanceCents(snap, txDeltas);
    return {
      ...snap,
      name: acc.name,
      accountType: acc.account_type,
      initialBalanceCents: acc.initial_balance_cents !== null ? Number(acc.initial_balance_cents) : null,
      currentBalanceCents,
    };
  });
}

mpRoutes.get('/health', (c) => c.json({ ok: true, service: 'liberty-api', surface: 'miniprogram' }));

mpRoutes.post('/auth/wechat-login', zValidator('json', MiniProgramLoginRequestSchema), async (c) => {
  const body = c.req.valid('json');
  const injectedOpenid = c.req.header('X-WX-OPENID')?.trim();
  let openid = injectedOpenid || '';

  if (!openid && body.devOpenid && process.env.NODE_ENV !== 'production') {
    openid = body.devOpenid.trim();
  }

  if (!openid && body.code) {
    const appId = process.env.WECHAT_MINIAPP_APP_ID?.trim();
    const secret = process.env.WECHAT_MINIAPP_APP_SECRET?.trim();
    if (appId && secret && process.env.NODE_ENV === 'production') {
      const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(secret)}&js_code=${encodeURIComponent(body.code)}&grant_type=authorization_code`;
      const wxRes = await fetch(url);
      const wxJson = (await wxRes.json()) as { openid?: string; errcode?: number; errmsg?: string };
      if (!wxJson.openid) {
        return c.json({ error: 'WECHAT_AUTH_FAILED', message: wxJson.errmsg || '微信登录凭证校验失败' }, 401);
      }
      openid = wxJson.openid;
    } else if (process.env.NODE_ENV !== 'production') {
      openid = `wx_dev_${body.code}`;
    }
  }

  if (!openid) {
    return c.json({ error: 'MISSING_WECHAT_IDENTITY', message: '未获取到微信登录身份标识' }, 400);
  }

  const db = c.get('db');
  const candidateUserId = `u_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await db.exec(
    `INSERT INTO public.master_users (id, wechat_openid, status, token_version)
     VALUES ($1, $2, 'active', 1)
     ON CONFLICT (wechat_openid) DO NOTHING`,
    [candidateUserId, openid]
  );

  const users = await db.query<{ id: string; status: string; token_version: number }>(
    'SELECT id, status, token_version FROM public.master_users WHERE wechat_openid = $1',
    [openid]
  );
  const user = users[0];
  if (!user) {
    return c.json({ error: 'USER_INIT_FAILED', message: '主账号初始化失败' }, 500);
  }
  if (user.status !== 'active') {
    return c.json({ error: 'ACCOUNT_FROZEN', message: '该账号已被冻结，暂无法登录' }, 403);
  }

  await db.exec(
    `INSERT INTO public.user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [user.id]
  );

  const candidateLedgerId = `ldg_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await db.exec(
    `INSERT INTO public.ledgers (id, owner_user_id, type, name)
     VALUES ($1, $2, 'personal_default', '个人默认账本')
     ON CONFLICT (owner_user_id) WHERE type = 'personal_default' DO NOTHING`,
    [candidateLedgerId, user.id]
  );

  const ledgers = await db.query<{ id: string; version: number }>(
    "SELECT id, version FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default'",
    [user.id]
  );
  const ledger = ledgers[0]!;

  const accessToken = signJwt(
    { sub: user.id, aud: 'miniprogram', tv: Number(user.token_version) },
    getMpJwtSecret(),
    2 * 3600
  );

  return c.json({
    accessToken,
    user: { id: user.id },
    ledger: { id: ledger.id, version: Number(ledger.version) },
  });
});

mpRoutes.get('/config/bootstrap', async (c) => {
  const db = c.get('db');
  const [paramsRows, bucketRows, catRows, annRows] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.system_params WHERE id = $1', ['global']),
    db.query<Record<string, unknown>>('SELECT * FROM public.budget_bucket_dicts ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>('SELECT * FROM public.category_dicts WHERE is_active = TRUE ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>("SELECT id, title, announcement_type, position FROM public.system_announcements WHERE status = 'active' ORDER BY created_at DESC LIMIT 3"),
  ]);

  const sys = paramsRows[0] ?? { config_version: 'v1.0' };
  return c.json({
    configVersion: sys.config_version,
    buckets: bucketRows,
    categories: catRows,
    systemParams: sys,
    announcements: annRows,
  });
});

mpRoutes.use('/*', async (c, next) => {
  if (c.req.path.endsWith('/health') || c.req.path.endsWith('/auth/wechat-login') || c.req.path.endsWith('/config/bootstrap')) {
    return next();
  }
  return requireMpAuth(c, next);
});

mpRoutes.get('/profile', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const [profiles, salaries, scenes, annualRatios] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.user_profiles WHERE user_id = $1', [mp.userId]),
    db.query<{ effective_month: string; net_salary_cents: number }>(
      'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1 ORDER BY effective_month ASC',
      [mp.userId]
    ),
    db.query<{ scene_code: string; enabled: boolean }>(
      'SELECT scene_code, enabled FROM public.user_scene_switches WHERE user_id = $1',
      [mp.userId]
    ),
    db.query<{ year: number; bucket_code: BudgetBucketCode; ratio_bp: number }>(
      'SELECT year, bucket_code, ratio_bp FROM public.annual_budget_ratios WHERE ledger_id = $1 ORDER BY year DESC',
      [mp.ledgerId]
    ),
  ]);

  const catSwitch = scenes.find((s) => s.scene_code === 'cat')?.enabled ?? false;
  return c.json({
    profile: profiles[0] ?? null,
    salaryHistory: salaries.map((s) => ({
      effectiveMonth: s.effective_month.trim(),
      netSalaryCents: Number(s.net_salary_cents),
    })),
    catSceneEnabled: Boolean(catSwitch),
    annualRatios: annualRatios.map((r) => ({
      year: Number(r.year),
      code: r.bucket_code,
      ratioBp: Number(r.ratio_bp),
    })),
  });
});

mpRoutes.put('/profile', zValidator('json', ProfileUpdateSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  if (body.birthday) {
    const today = new Date().toISOString().slice(0, 10);
    if (body.birthday > today) {
      return c.json({ error: 'INVALID_BIRTHDAY', message: '出生日期须为今天或过去的日期' }, 400);
    }
  }

  const existing = await db.query<{
    display_name: string;
    gender: string;
    birthday: string | null;
    work_status: string;
    role_title: string;
    confirmed_necessary_cost_cents: number | null;
  }>('SELECT * FROM public.user_profiles WHERE user_id = $1', [mp.userId]);
  const cur = existing[0];

  await db.exec(
    `UPDATE public.user_profiles
     SET display_name = $2, gender = $3, birthday = $4, work_status = $5, role_title = $6,
         confirmed_necessary_cost_cents = $7, updated_at = now()
     WHERE user_id = $1`,
    [
      mp.userId,
      body.displayName ?? cur?.display_name ?? '',
      body.gender ?? cur?.gender ?? 'unspecified',
      body.birthday !== undefined ? body.birthday : (cur?.birthday ?? null),
      body.workStatus ?? cur?.work_status ?? '',
      body.roleTitle ?? cur?.role_title ?? '',
      body.confirmedNecessaryCostCents !== undefined
        ? body.confirmedNecessaryCostCents
        : (cur?.confirmed_necessary_cost_cents ?? null),
    ]
  );

  if (body.netSalaryCents !== undefined) {
    const effMonth = body.salaryEffectiveMonth ?? new Date().toISOString().slice(0, 7);
    await db.exec(
      `INSERT INTO public.salary_histories (id, user_id, effective_month, net_salary_cents)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, effective_month)
       DO UPDATE SET net_salary_cents = EXCLUDED.net_salary_cents`,
      [`sal_${randomUUID().slice(0, 12)}`, mp.userId, effMonth, body.netSalaryCents]
    );
  }

  if (body.catSceneEnabled !== undefined) {
    await db.exec(
      `INSERT INTO public.user_scene_switches (user_id, scene_code, enabled, updated_at)
       VALUES ($1, 'cat', $2, now())
       ON CONFLICT (user_id, scene_code) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
      [mp.userId, body.catSceneEnabled]
    );
  }

  return c.json({ ok: true });
});

mpRoutes.put('/profile/annual-budget', zValidator('json', SaveAnnualBudgetSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const totalBp = body.buckets.reduce((s, b) => s + b.ratioBp, 0);
  if (totalBp > 10_000) {
    return c.json({ error: 'RATIO_OVER_100', message: '5 大预算桶比例合计不能超过 100%' }, 400);
  }

  for (const b of body.buckets) {
    await db.exec(
      `INSERT INTO public.annual_budget_ratios (id, ledger_id, year, bucket_code, ratio_bp, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (ledger_id, year, bucket_code) DO UPDATE SET ratio_bp = EXCLUDED.ratio_bp, updated_at = now()`,
      [`abr_${randomUUID().slice(0, 12)}`, mp.ledgerId, body.year, b.code, b.ratioBp]
    );
  }

  return c.json({ ok: true, totalRatioBp: totalBp });
});

mpRoutes.post('/profile/annual-budget/apply', zValidator('json', ApplyAnnualBudgetSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const annualRows = await db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
    'SELECT bucket_code, ratio_bp FROM public.annual_budget_ratios WHERE ledger_id = $1 AND year = $2',
    [mp.ledgerId, body.year]
  );
  const ratios =
    annualRows.length === 5
      ? annualRows.map((r) => ({ code: r.bucket_code, ratioBp: Number(r.ratio_bp) }))
      : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));

  const targetMonths: string[] = [];
  for (let m = 1; m <= 12; m++) {
    const ym = `${body.year}-${String(m).padStart(2, '0')}`;
    if (body.overwriteHistory || ym >= body.currentMonth) {
      targetMonths.push(ym);
    }
  }

  if (body.overwriteHistory && !body.confirmedOverwrite) {
    return c.json({
      requiresConfirmation: true,
      affectedMonths: targetMonths,
      message: '覆盖历史月份将更新过去月份保存的预算比例（已生成的月度复盘快照保持不变），请确认',
    });
  }

  const salaries = await db.query<{ effective_month: string; net_salary_cents: number }>(
    'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
    [mp.userId]
  );
  const history = salaries.map((s) => ({
    effectiveMonth: s.effective_month.trim(),
    netSalaryCents: Number(s.net_salary_cents),
  }));

  for (const ym of targetMonths) {
    const effSal = resolveEffectiveSalaryCents(ym, history) ?? 0;
    for (const r of ratios) {
      await db.exec(
        `INSERT INTO public.monthly_budgets (id, ledger_id, year_month, bucket_code, ratio_bp, effective_salary_cents, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (ledger_id, year_month, bucket_code)
         DO UPDATE SET ratio_bp = EXCLUDED.ratio_bp, effective_salary_cents = EXCLUDED.effective_salary_cents, updated_at = now()`,
        [`mb_${randomUUID().slice(0, 12)}`, mp.ledgerId, ym, r.code, r.ratioBp, effSal]
      );
    }
  }

  return c.json({ ok: true, appliedMonths: targetMonths });
});

mpRoutes.put('/profile/monthly-budget', zValidator('json', SaveMonthlyBudgetSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const totalBp = body.buckets.reduce((s, b) => s + b.ratioBp, 0);
  if (totalBp > 10_000) {
    return c.json({ error: 'RATIO_OVER_100', message: '月度 5 大预算桶比例合计不能超过 100%' }, 400);
  }

  const salaries = await db.query<{ effective_month: string; net_salary_cents: number }>(
    'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
    [mp.userId]
  );
  const effSal =
    resolveEffectiveSalaryCents(
      body.yearMonth,
      salaries.map((s) => ({ effectiveMonth: s.effective_month.trim(), netSalaryCents: Number(s.net_salary_cents) }))
    ) ?? 0;

  for (const b of body.buckets) {
    await db.exec(
      `INSERT INTO public.monthly_budgets (id, ledger_id, year_month, bucket_code, ratio_bp, effective_salary_cents, game_sub_budget_cents, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (ledger_id, year_month, bucket_code)
       DO UPDATE SET ratio_bp = EXCLUDED.ratio_bp, effective_salary_cents = EXCLUDED.effective_salary_cents,
                     game_sub_budget_cents = EXCLUDED.game_sub_budget_cents, updated_at = now()`,
      [
        `mb_${randomUUID().slice(0, 12)}`,
        mp.ledgerId,
        body.yearMonth,
        b.code,
        b.ratioBp,
        effSal,
        b.code === 'flexible' ? (body.gameSubBudgetCents ?? null) : null,
      ]
    );
  }

  return c.json({ ok: true });
});

mpRoutes.get('/accounts', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const accounts = await loadAccountsWithBalance(db, mp.ledgerId);
  const savings = computeTotalSavingsCents(accounts);
  return c.json({ accounts, ...savings });
});

mpRoutes.post('/accounts', zValidator('json', CreateAccountSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const hasInitial = body.initialBalanceCents !== undefined && body.initialBalanceCents !== null;
  const id = `acc_${randomUUID().slice(0, 12)}`;
  const baselineAt = hasInitial ? '1970-01-01T00:00:00.000Z' : null;

  await db.exec(
    `INSERT INTO public.accounts
      (id, ledger_id, user_id, name, account_type, pending_initial, include_in_savings, include_in_runway,
       initial_balance_cents, baseline_balance_cents, baseline_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id,
      mp.ledgerId,
      mp.userId,
      body.name,
      body.accountType,
      !hasInitial,
      body.includeInSavings,
      body.includeInRunway,
      hasInitial ? body.initialBalanceCents! : null,
      hasInitial ? body.initialBalanceCents! : 0,
      baselineAt,
    ]
  );

  return c.json({ id, pendingInitial: !hasInitial }, 201);
});

mpRoutes.post('/accounts/:id/calibrate', zValidator('json', CalibrateAccountSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const accountId = c.req.param('id');
  const body = c.req.valid('json');

  const accounts = await loadAccountsWithBalance(db, mp.ledgerId);
  const target = accounts.find((a) => a.id === accountId);
  if (!target) {
    return c.json({ error: 'ACCOUNT_NOT_FOUND', message: '未找到指定资金账户' }, 404);
  }

  const calibratedAt = body.calibratedAt ?? new Date().toISOString();
  const diffCents = body.actualBalanceCents - target.currentBalanceCents;

  await db.exec(
    `INSERT INTO public.account_calibrations
      (id, account_id, ledger_id, book_balance_cents, actual_balance_cents, diff_cents, include_diff_in_uncategorized, note, calibrated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      `cal_${randomUUID().slice(0, 12)}`,
      accountId,
      mp.ledgerId,
      target.currentBalanceCents,
      body.actualBalanceCents,
      diffCents,
      body.includeDiffInUncategorized,
      body.note ?? null,
      calibratedAt,
    ]
  );

  await db.exec(
    `UPDATE public.accounts
     SET pending_initial = FALSE, baseline_balance_cents = $2, baseline_at = $3, updated_at = now()
     WHERE id = $1 AND ledger_id = $4`,
    [accountId, body.actualBalanceCents, calibratedAt, mp.ledgerId]
  );

  return c.json({
    ok: true,
    bookBalanceCents: target.currentBalanceCents,
    actualBalanceCents: body.actualBalanceCents,
    diffCents,
    calibratedAt,
  });
});

mpRoutes.get('/console', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const currentMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);

  const [accounts, profiles, salaries, monthBudgets, subs, anns] = await Promise.all([
    loadAccountsWithBalance(db, mp.ledgerId),
    db.query<{ confirmed_necessary_cost_cents: number | null; display_name: string }>(
      'SELECT confirmed_necessary_cost_cents, display_name FROM public.user_profiles WHERE user_id = $1',
      [mp.userId]
    ),
    db.query<{ effective_month: string; net_salary_cents: number }>(
      'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
      [mp.userId]
    ),
    db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
      'SELECT bucket_code, ratio_bp FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
      [mp.ledgerId, currentMonth]
    ),
    db.query<{ amount_cents: number; cycle: 'monthly' | 'quarterly' | 'yearly'; category_code: string }>(
      "SELECT amount_cents, cycle, category_code FROM public.subscriptions WHERE ledger_id = $1 AND status = 'active'",
      [mp.ledgerId]
    ),
    db.query<{ id: string; title: string; announcement_type: string }>(
      "SELECT id, title, announcement_type FROM public.system_announcements WHERE status = 'active' ORDER BY created_at DESC LIMIT 1"
    ),
  ]);

  const savings = computeTotalSavingsCents(accounts);
  const salaryCents = resolveEffectiveSalaryCents(
    currentMonth,
    salaries.map((s) => ({ effectiveMonth: s.effective_month.trim(), netSalaryCents: Number(s.net_salary_cents) }))
  );

  const bucketInputs =
    monthBudgets.length === 5
      ? monthBudgets.map((b) => ({ code: b.bucket_code, ratioBp: Number(b.ratio_bp) }))
      : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));
  const allocation = salaryCents !== null ? computeBudgetAllocation(salaryCents, bucketInputs) : null;

  const confirmedNecessary =
    profiles[0]?.confirmed_necessary_cost_cents !== null && profiles[0]?.confirmed_necessary_cost_cents !== undefined
      ? Number(profiles[0].confirmed_necessary_cost_cents)
      : null;

  const runway = computeRunway({
    accounts,
    periodicNecessaryItems: subs
      .filter((s) => ['housing', 'insurance', 'dining', 'transport', 'cat'].includes(s.category_code))
      .map((s) => ({ amountCents: Number(s.amount_cents), cycle: s.cycle })),
    confirmedMonthlyNecessaryCents: confirmedNecessary,
  });

  return c.json({
    currentMonth,
    totalSavingsCents: savings.totalSavingsCents,
    pendingInitialAccountCount: savings.pendingInitialCount,
    salaryCents,
    estimatedExpenseCents: allocation ? allocation.expenseBudgetCents : null,
    estimatedSurplusCents: allocation ? allocation.estimatedSurplusCents : null,
    surplusPendingReason: salaryCents === null ? '待补充预计月到手工资' : null,
    runway,
    announcement: anns[0] ?? null,
  });
});

mpRoutes.get('/transactions', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const month = c.req.query('month');

  const rows = month
    ? await db.query<Record<string, unknown>>(
        'SELECT * FROM public.transactions WHERE ledger_id = $1 AND budget_month = $2 ORDER BY occurred_on DESC, created_at DESC',
        [mp.ledgerId, month]
      )
    : await db.query<Record<string, unknown>>(
        'SELECT * FROM public.transactions WHERE ledger_id = $1 ORDER BY occurred_on DESC, created_at DESC LIMIT 200',
        [mp.ledgerId]
      );

  const lumpSums = month
    ? await db.query<Record<string, unknown>>(
        "SELECT * FROM public.monthly_lump_sums WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'",
        [mp.ledgerId, month]
      )
    : [];

  return c.json({
    transactions: rows,
    monthlyLumpSum: lumpSums[0] ?? null,
  });
});

mpRoutes.post('/transactions', zValidator('json', CreateTransactionSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  // Idempotency check
  const existing = await db.query<{ id: string }>(
    'SELECT id FROM public.transactions WHERE idempotency_key = $1',
    [body.idempotencyKey]
  );
  if (existing[0]) {
    return c.json({ id: existing[0].id, idempotentHit: true });
  }

  const budgetMonth = body.budgetMonth ?? body.occurredOn.slice(0, 7);
  const catRows = await db.query<{ bucket_code: string }>(
    'SELECT bucket_code FROM public.category_dicts WHERE code = $1',
    [body.categoryCode]
  );
  const bucketCode =
    body.direction === 'income'
      ? 'income'
      : body.direction === 'self_transfer'
        ? 'transfer'
        : (catRows[0]?.bucket_code ?? 'flexible');

  // Deduct from monthly lump-sum residual when requested
  if (body.deductFromLumpSum && body.direction === 'expense') {
    const lumpRows = await db.query<{ id: string; residual_cents: number }>(
      "SELECT id, residual_cents FROM public.monthly_lump_sums WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'",
      [mp.ledgerId, budgetMonth]
    );
    const lump = lumpRows[0];
    if (!lump) {
      return c.json({ error: 'LUMP_SUM_NOT_FOUND', message: '当月尚无月度补录记录可冲减' }, 400);
    }
    try {
      const nextResidual = deductFromLumpSumResidual(Number(lump.residual_cents), body.amountCents);
      await db.exec('UPDATE public.monthly_lump_sums SET residual_cents = $2, updated_at = now() WHERE id = $1', [
        lump.id,
        nextResidual,
      ]);
    } catch {
      return c.json({ error: 'LUMP_SUM_RESIDUAL_INSUFFICIENT', message: '当月补录余款不足，请先核对金额' }, 400);
    }
  }

  const txId = `tx_${randomUUID().slice(0, 12)}`;
  const occurredAtIso = `${body.occurredOn}T12:00:00.000Z`;

  await db.exec(
    `INSERT INTO public.transactions
      (id, ledger_id, user_id, direction, amount_cents, category_code, sub_category_name, bucket_code,
       occurred_on, occurred_at, budget_month, bonus_period, account_id, counterparty_account_id,
       title, note, source, scope, beneficiary, tags, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'personal', $18, $19, $20)`,
    [
      txId,
      mp.ledgerId,
      mp.userId,
      body.direction,
      body.amountCents,
      body.categoryCode,
      body.subCategoryName,
      bucketCode,
      body.occurredOn,
      occurredAtIso,
      budgetMonth,
      body.bonusPeriod ?? null,
      body.accountId,
      body.counterpartyAccountId ?? null,
      body.title,
      body.note ?? null,
      body.source,
      body.beneficiary ?? null,
      body.tags,
      body.idempotencyKey,
    ]
  );

  if (body.direction === 'expense') {
    await db.exec(
      `UPDATE public.monthly_budgets
       SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
       WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
      [mp.ledgerId, budgetMonth, bucketCode, body.amountCents]
    );
  }

  if (body.subscription) {
    await db.exec(
      `INSERT INTO public.subscriptions
        (id, ledger_id, user_id, name, category_code, sub_category_name, amount_cents, cycle, next_renewal_date, status, last_tx_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10)`,
      [
        `sub_${randomUUID().slice(0, 12)}`,
        mp.ledgerId,
        mp.userId,
        body.title,
        body.categoryCode,
        body.subCategoryName,
        body.amountCents,
        body.subscription.cycle,
        body.subscription.nextRenewalDate ?? null,
        txId,
      ]
    );
  }

  return c.json({ id: txId, idempotentHit: false, bucketCode }, 201);
});

mpRoutes.post('/transactions/lump-sum', zValidator('json', SaveMonthlyLumpSumSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const expRows = await db.query<{ itemized_sum: number | string }>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS itemized_sum
     FROM public.transactions
     WHERE ledger_id = $1 AND budget_month = $2 AND direction = 'expense'`,
    [mp.ledgerId, body.yearMonth]
  );
  const itemizedCents = Number(expRows[0]?.itemized_sum ?? 0);

  try {
    const res = computeMonthlyLumpSumResidual(body.inputTotalCents, itemizedCents);
    await db.exec(
      `INSERT INTO public.monthly_lump_sums (id, ledger_id, year_month, category_scope, input_total_cents, residual_cents, updated_at)
       VALUES ($1, $2, $3, 'all', $4, $5, now())
       ON CONFLICT (ledger_id, year_month, category_scope)
       DO UPDATE SET input_total_cents = EXCLUDED.input_total_cents, residual_cents = EXCLUDED.residual_cents, updated_at = now()`,
      [`lump_${randomUUID().slice(0, 12)}`, mp.ledgerId, body.yearMonth, body.inputTotalCents, res.residualCents]
    );
    return c.json({
      ok: true,
      itemizedExpenseCents: itemizedCents,
      ...res,
    });
  } catch {
    return c.json(
      {
        error: 'LUMP_SUM_BELOW_ITEMIZED',
        message: `本月总支出不能低于已逐笔记账合计（¥${(itemizedCents / 100).toFixed(2)}）`,
      },
      400
    );
  }
});

mpRoutes.delete('/transactions/:id', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const txId = c.req.param('id');

  const rows = await db.query<{
    id: string;
    direction: string;
    amount_cents: number;
    budget_month: string;
    bucket_code: string;
    scope: string;
  }>(
    'SELECT id, direction, amount_cents, budget_month, bucket_code, scope FROM public.transactions WHERE id = $1 AND ledger_id = $2',
    [txId, mp.ledgerId]
  );
  const tx = rows[0];
  if (!tx) {
    return c.json({ error: 'TX_NOT_FOUND', message: '未找到指定流水记录' }, 404);
  }
  if (tx.scope !== 'personal') {
    return c.json({ error: 'FAMILY_TX_APPROVAL_REQUIRED', message: '家庭共同记录需经审批流程处理' }, 403);
  }

  await db.exec('DELETE FROM public.transactions WHERE id = $1 AND ledger_id = $2', [txId, mp.ledgerId]);
  if (tx.direction === 'expense') {
    await db.exec(
      `UPDATE public.monthly_budgets
       SET cached_spent_cents = GREATEST(0, cached_spent_cents - $4), updated_at = now()
       WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
      [mp.ledgerId, tx.budget_month, tx.bucket_code, Number(tx.amount_cents)]
    );
  }

  return c.json({ ok: true });
});

mpRoutes.get('/finance/summary', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const yearMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);
  const year = yearMonth.slice(0, 4);

  const [salaries, monthBudgets, monthExpenses, yearExpenses, lumpSums, yearIncomes, gameSpentRows] =
    await Promise.all([
      db.query<{ effective_month: string; net_salary_cents: number }>(
        'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
        [mp.userId]
      ),
      db.query<{
        bucket_code: BudgetBucketCode;
        ratio_bp: number;
        effective_salary_cents: number;
        game_sub_budget_cents: number | null;
      }>(
        'SELECT bucket_code, ratio_bp, effective_salary_cents, game_sub_budget_cents FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
        [mp.ledgerId, yearMonth]
      ),
      db.query<{ bucket_code: string; spent_cents: number | string }>(
        `SELECT bucket_code, COALESCE(SUM(amount_cents), 0) AS spent_cents
         FROM public.transactions
         WHERE ledger_id = $1 AND budget_month = $2 AND direction = 'expense'
         GROUP BY bucket_code`,
        [mp.ledgerId, yearMonth]
      ),
      db.query<{ bucket_code: string; spent_cents: number | string }>(
        `SELECT bucket_code, COALESCE(SUM(amount_cents), 0) AS spent_cents
         FROM public.transactions
         WHERE ledger_id = $1 AND budget_month LIKE $2 AND direction = 'expense'
         GROUP BY bucket_code`,
        [mp.ledgerId, `${year}-%`]
      ),
      db.query<{ input_total_cents: number; residual_cents: number }>(
        "SELECT input_total_cents, residual_cents FROM public.monthly_lump_sums WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'",
        [mp.ledgerId, yearMonth]
      ),
      db.query<{ occurred_on: Date | string; budget_month: string; amount_cents: number; bonus_period: string | null }>(
        `SELECT occurred_on, budget_month, amount_cents, bonus_period
         FROM public.transactions
         WHERE ledger_id = $1 AND direction = 'income' AND (budget_month LIKE $2 OR bonus_period LIKE $3)`,
        [mp.ledgerId, `${year}-%`, `${year}%`]
      ),
      db.query<{ game_cents: number | string }>(
        `SELECT COALESCE(SUM(amount_cents), 0) AS game_cents
         FROM public.transactions
         WHERE ledger_id = $1 AND budget_month = $2 AND direction = 'expense'
           AND category_code = 'lifestyle' AND sub_category_name = '游戏'`,
        [mp.ledgerId, yearMonth]
      ),
    ]);

  const resolvedSalary =
    resolveEffectiveSalaryCents(
      yearMonth,
      salaries.map((s) => ({ effectiveMonth: s.effective_month.trim(), netSalaryCents: Number(s.net_salary_cents) }))
    ) ?? 0;

  const effectiveSalaryCents =
    monthBudgets[0] && Number(monthBudgets[0].effective_salary_cents) > 0
      ? Number(monthBudgets[0].effective_salary_cents)
      : resolvedSalary;

  const bucketInputs =
    monthBudgets.length === 5
      ? monthBudgets.map((b) => ({ code: b.bucket_code, ratioBp: Number(b.ratio_bp) }))
      : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));

  const allocation = computeBudgetAllocation(effectiveSalaryCents, bucketInputs);
  const monthSpentMap = new Map(monthExpenses.map((r) => [r.bucket_code, Number(r.spent_cents)]));
  const yearSpentMap = new Map(yearExpenses.map((r) => [r.bucket_code, Number(r.spent_cents)]));

  const buckets = allocation.buckets.map((b) => {
    const monthSpentCents = monthSpentMap.get(b.code) ?? 0;
    const yearCumulativeSpentCents = yearSpentMap.get(b.code) ?? 0;
    const overspent = isBucketOverspent({
      bucketCode: b.code,
      monthSpentCents,
      monthBudgetCents: b.monthlyAmountCents,
      yearCumulativeSpentCents,
      yearRolloverBudgetCents: b.annualRolloverCents,
    });
    return {
      ...b,
      isAnnualRollover: b.code === 'protection',
      monthSpentCents,
      yearCumulativeSpentCents,
      overspent,
    };
  });

  const itemizedExpenseCents = Array.from(monthSpentMap.values()).reduce((s, v) => s + v, 0);
  const lumpResidualCents = lumpSums[0] ? Number(lumpSums[0].residual_cents) : 0;

  const quarterlyBonusByPeriod: Record<string, number> = {};
  let monthCashflowIncomeCents = 0;
  let annualIncomeCents = 0;

  for (const inc of yearIncomes) {
    const amt = Number(inc.amount_cents);
    const occurredYm = toIsoTimestamp(inc.occurred_on).slice(0, 7);
    if (occurredYm === yearMonth) {
      monthCashflowIncomeCents += amt;
    }
    if (inc.bonus_period) {
      quarterlyBonusByPeriod[inc.bonus_period] = (quarterlyBonusByPeriod[inc.bonus_period] ?? 0) + amt;
      if (inc.bonus_period.startsWith(year)) {
        annualIncomeCents += amt;
      }
    } else if (inc.budget_month.startsWith(year)) {
      annualIncomeCents += amt;
    }
  }

  const flexRow = monthBudgets.find((b) => b.bucket_code === 'flexible');
  const gameBudgetCents =
    flexRow?.game_sub_budget_cents !== null && flexRow?.game_sub_budget_cents !== undefined
      ? Number(flexRow.game_sub_budget_cents)
      : null;
  const gameSpentCents = Number(gameSpentRows[0]?.game_cents ?? 0);

  return c.json({
    yearMonth,
    year: Number(year),
    effectiveSalaryCents,
    buckets,
    gameSubBudget: {
      budgetCents: gameBudgetCents,
      spentCents: gameSpentCents,
      overspent: gameBudgetCents !== null && gameSpentCents > gameBudgetCents,
    },
    monthlyExpenseReport: {
      itemizedExpenseCents,
      lumpSumResidualCents: lumpResidualCents,
      reportTotalExpenseCents: itemizedExpenseCents + lumpResidualCents,
    },
    incomeSummary: {
      monthCashflowIncomeCents,
      quarterlyBonusByPeriod,
      annualIncomeCents,
    },
  });
});

mpRoutes.get('/transactions/export-csv', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const rows = await db.query<{
    id: string;
    occurred_on: string;
    budget_month: string;
    direction: string;
    amount_cents: number;
    category_code: string;
    sub_category_name: string;
    title: string;
    source: string;
    scope: string;
  }>(
    `SELECT id, occurred_on, budget_month, direction, amount_cents, category_code, sub_category_name, title, source, scope
     FROM public.transactions WHERE ledger_id = $1 ORDER BY occurred_on DESC`,
    [mp.ledgerId]
  );

  const header = '流水ID,发生日期,预算归属月,方向,金额(元),主类代码,子类,说明,来源,归属';
  const lines = rows.map(
    (r) =>
      `${r.id},${toIsoDate(r.occurred_on)},${r.budget_month},${r.direction},${(Number(r.amount_cents) / 100).toFixed(2)},${r.category_code},${r.sub_category_name},"${String(r.title).replace(/"/g, '""')}",${r.source},${r.scope}`
  );
  const csv = `\uFEFF${[header, ...lines].join('\n')}`;
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="liberty-personal-ledger.csv"',
    },
  });
});

mpRoutes.get('/ledger/reset-preview', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const [privTx, jointTx, cals] = await Promise.all([
    db.query<{ cnt: number | string }>(
      "SELECT count(*)::int AS cnt FROM public.transactions WHERE ledger_id = $1 AND scope = 'personal'",
      [mp.ledgerId]
    ),
    db.query<{ cnt: number | string }>(
      "SELECT count(*)::int AS cnt FROM public.transactions WHERE ledger_id = $1 AND scope = 'family'",
      [mp.ledgerId]
    ),
    db.query<{ cnt: number | string }>(
      'SELECT count(*)::int AS cnt FROM public.account_calibrations WHERE ledger_id = $1',
      [mp.ledgerId]
    ),
  ]);

  return c.json({
    privateTransactionsToClear: Number(privTx[0]?.cnt ?? 0),
    calibrationsToClear: Number(cals[0]?.cnt ?? 0),
    familyJointRecordsPreserved: Number(jointTx[0]?.cnt ?? 0),
    exportCsvPath: '/api/v1/transactions/export-csv',
  });
});

mpRoutes.post('/ledger/reset', zValidator('json', LedgerResetRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  // Strictly preserve family scope transactions while clearing personal scope records
  await db.exec("DELETE FROM public.transactions WHERE ledger_id = $1 AND scope = 'personal'", [mp.ledgerId]);
  await db.exec('DELETE FROM public.account_calibrations WHERE ledger_id = $1', [mp.ledgerId]);
  await db.exec('DELETE FROM public.monthly_lump_sums WHERE ledger_id = $1', [mp.ledgerId]);
  await db.exec('DELETE FROM public.subscriptions WHERE ledger_id = $1', [mp.ledgerId]);
  await db.exec('DELETE FROM public.import_jobs WHERE ledger_id = $1', [mp.ledgerId]);
  await db.exec(
    'UPDATE public.accounts SET pending_initial = TRUE, initial_balance_cents = NULL, baseline_balance_cents = 0, baseline_at = NULL, updated_at = now() WHERE ledger_id = $1',
    [mp.ledgerId]
  );

  if (body.clearBudgets) {
    await db.exec('DELETE FROM public.annual_budget_ratios WHERE ledger_id = $1', [mp.ledgerId]);
    await db.exec('DELETE FROM public.monthly_budgets WHERE ledger_id = $1', [mp.ledgerId]);
  } else {
    await db.exec('UPDATE public.monthly_budgets SET cached_spent_cents = 0, updated_at = now() WHERE ledger_id = $1', [
      mp.ledgerId,
    ]);
  }

  return c.json({ ok: true, clearBudgets: body.clearBudgets });
});

const ImportPreviewRequestSchema = z.object({
  source: z.enum(['wechat_offline', 'alipay_offline']),
  fileFormat: z.enum(['csv', 'xlsx']),
  fileBase64: z.string().min(4),
  defaultAccountId: z.string().min(1),
  forceEncoding: z.enum(['UTF-8', 'GBK']).optional(),
});

mpRoutes.post('/imports/preview', zValidator('json', ImportPreviewRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const tplRows = await db.query<{
    version: string;
    encoding_priority: string;
    header_rules: string[];
    column_mapping: Record<string, string>;
    ignored_statuses: string[];
  }>(
    "SELECT version, encoding_priority, header_rules, column_mapping, ignored_statuses FROM public.import_parser_templates WHERE source = $1 AND status = 'published' ORDER BY updated_at DESC LIMIT 1",
    [body.source]
  );

  const tpl = tplRows[0];
  if (!tpl) {
    return c.json({ error: 'TEMPLATE_MISSING', message: '未找到可用的账单解析模板' }, 500);
  }

  const jobId = `imp_${randomUUID().slice(0, 12)}`;
  const buffer = Buffer.from(body.fileBase64, 'base64');

  try {
    const parsed = await parseOfflineBillBuffer({
      buffer,
      fileFormat: body.fileFormat,
      template: {
        version: tpl.version,
        encodingPriority: tpl.encoding_priority,
        headerRules: Array.isArray(tpl.header_rules) ? tpl.header_rules : JSON.parse(String(tpl.header_rules)),
        columnMapping:
          typeof tpl.column_mapping === 'object' ? tpl.column_mapping : JSON.parse(String(tpl.column_mapping)),
        ignoredStatuses: Array.isArray(tpl.ignored_statuses)
          ? tpl.ignored_statuses
          : JSON.parse(String(tpl.ignored_statuses)),
      },
      forceEncoding: body.forceEncoding,
    });

    const existingTxs = await db.query<{
      id: string;
      external_tx_id: string | null;
      occurred_on: string;
      amount_cents: number;
      direction: string;
    }>(
      'SELECT id, external_tx_id, occurred_on, amount_cents, direction FROM public.transactions WHERE ledger_id = $1',
      [mp.ledgerId]
    );

    const extSet = new Set(existingTxs.map((t) => t.external_tx_id).filter(Boolean));
    let readyCount = 0;
    let dupCount = 0;
    let skipCount = 0;

    await db.exec(
      `INSERT INTO public.import_jobs
        (id, ledger_id, user_id, source, file_format, parser_template_version, storage_key, detected_encoding, total_rows, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'preview_ready')`,
      [
        jobId,
        mp.ledgerId,
        mp.userId,
        body.source,
        body.fileFormat,
        tpl.version,
        `temp/${jobId}.${body.fileFormat}`,
        parsed.detectedEncoding,
        parsed.rows.length,
      ]
    );

    const previewRows = [];
    for (const r of parsed.rows) {
      let rowStatus: 'ready' | 'duplicate' | 'incomplete' | 'skipped' = 'ready';
      if (r.ignored) {
        rowStatus = 'skipped';
        skipCount++;
      } else if (r.incomplete) {
        rowStatus = 'incomplete';
        skipCount++;
      } else if (r.externalTxId && extSet.has(r.externalTxId)) {
        rowStatus = 'duplicate';
        dupCount++;
      } else {
        readyCount++;
      }

      const candidate = existingTxs.find(
        (t) =>
          toIsoDate(t.occurred_on) === r.occurredOn &&
          Number(t.amount_cents) === r.amountCents &&
          t.direction === r.direction
      );

      const advice = await classifyExpenseWithRules(db, {
        userId: mp.userId,
        title: `${r.counterparty} ${r.goodsDesc}`.trim(),
      });

      const rowId = `impr_${randomUUID().slice(0, 12)}`;
      await db.exec(
        `INSERT INTO public.import_job_rows
          (id, job_id, row_no, occurred_on, direction, amount_cents, counterparty, goods_desc, payment_method,
           mapped_account_id, external_tx_id, suggested_category_code, suggested_sub_category, row_status, candidate_tx_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          rowId,
          jobId,
          r.rowNo,
          r.occurredOn,
          r.direction === 'neutral' ? 'expense' : r.direction,
          r.amountCents,
          r.counterparty,
          r.goodsDesc,
          r.paymentMethod,
          body.defaultAccountId,
          r.externalTxId,
          advice.suggestedCategoryCode,
          advice.suggestedSubCategory,
          rowStatus,
          candidate?.id ?? null,
        ]
      );

      previewRows.push({
        id: rowId,
        rowNo: r.rowNo,
        occurredOn: r.occurredOn,
        direction: r.direction,
        amountCents: r.amountCents,
        counterparty: r.counterparty,
        goodsDesc: r.goodsDesc,
        rowStatus,
        candidateTxId: candidate?.id ?? null,
        suggestedCategoryCode: advice.suggestedCategoryCode,
        suggestedSubCategory: advice.suggestedSubCategory,
      });
    }

    await db.exec(
      'UPDATE public.import_jobs SET duplicate_rows = $2, skipped_rows = $3 WHERE id = $1',
      [jobId, dupCount, skipCount]
    );

    return c.json({
      jobId,
      detectedEncoding: parsed.detectedEncoding,
      templateVersion: tpl.version,
      summary: { total: parsed.rows.length, ready: readyCount, duplicate: dupCount, skipped: skipCount },
      rows: previewRows,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '账单解析失败';
    await db.exec(
      `INSERT INTO public.import_jobs
        (id, ledger_id, user_id, source, file_format, parser_template_version, storage_key, status, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'failed', $8)`,
      [jobId, mp.ledgerId, mp.userId, body.source, body.fileFormat, tpl.version, `temp/${jobId}`, msg]
    );
    return c.json({ error: 'PARSE_FAILED', message: msg }, 400);
  }
});

mpRoutes.post(
  '/imports/:jobId/confirm',
  zValidator('json', z.object({ selectedRowIds: z.array(z.string()).min(1) })),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const jobId = c.req.param('jobId');
    const { selectedRowIds } = c.req.valid('json');

    const jobs = await db.query<{ id: string; source: string }>(
      'SELECT id, source FROM public.import_jobs WHERE id = $1 AND ledger_id = $2',
      [jobId, mp.ledgerId]
    );
    const job = jobs[0];
    if (!job) {
      return c.json({ error: 'IMPORT_JOB_NOT_FOUND', message: '未找到对应导入任务' }, 404);
    }

    const rows = await db.query<{
      id: string;
      occurred_on: string;
      direction: 'income' | 'expense';
      amount_cents: number;
      counterparty: string;
      goods_desc: string;
      mapped_account_id: string;
      external_tx_id: string | null;
      suggested_category_code: string;
      suggested_sub_category: string;
      row_status: string;
    }>("SELECT * FROM public.import_job_rows WHERE job_id = $1 AND row_status = 'ready'", [jobId]);

    const catRows = await db.query<{ code: string; bucket_code: string }>(
      'SELECT code, bucket_code FROM public.category_dicts'
    );
    const bucketMap = new Map(catRows.map((x) => [x.code, x.bucket_code]));

    let importedCount = 0;
    const selectedSet = new Set(selectedRowIds);

    for (const r of rows) {
      if (!selectedSet.has(r.id)) continue;
      const occurredOn = toIsoDate(r.occurred_on);
      const budgetMonth = occurredOn.slice(0, 7);
      const bucketCode = r.direction === 'income' ? 'income' : (bucketMap.get(r.suggested_category_code) ?? 'flexible');

      await db.exec(
        `INSERT INTO public.transactions
          (id, ledger_id, user_id, direction, amount_cents, category_code, sub_category_name, bucket_code,
           occurred_on, occurred_at, budget_month, account_id, title, source, import_source, external_tx_id, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'import', $14, $15, $16)
         ON CONFLICT DO NOTHING`,
        [
          `tx_${randomUUID().slice(0, 12)}`,
          mp.ledgerId,
          mp.userId,
          r.direction,
          Number(r.amount_cents),
          r.suggested_category_code,
          r.suggested_sub_category,
          bucketCode,
          occurredOn,
          `${occurredOn}T12:00:00.000Z`,
          budgetMonth,
          r.mapped_account_id,
          `${r.counterparty} ${r.goods_desc}`.trim() || '导入账单记录',
          job.source,
          r.external_tx_id,
          `imp_${jobId}_${r.id}`,
        ]
      );

      if (r.direction === 'expense') {
        await db.exec(
          `UPDATE public.monthly_budgets
           SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
           WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
          [mp.ledgerId, budgetMonth, bucketCode, Number(r.amount_cents)]
        );
      }

      await db.exec("UPDATE public.import_job_rows SET row_status = 'imported' WHERE id = $1", [r.id]);
      importedCount++;
    }

    await db.exec("UPDATE public.import_jobs SET imported_rows = $2, status = 'completed' WHERE id = $1", [
      jobId,
      importedCount,
    ]);

    return c.json({ ok: true, importedCount });
  }
);

mpRoutes.post('/ai/classify', zValidator('json', AiClassifyRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const scenes = await db.query<{ enabled: boolean }>(
    "SELECT enabled FROM public.user_scene_switches WHERE user_id = $1 AND scene_code = 'cat'",
    [mp.userId]
  );
  const advice = await classifyExpenseWithRules(db, {
    userId: mp.userId,
    title: body.title,
    note: body.note,
    selectedCategoryCode: body.selectedCategoryCode,
    catSceneEnabled: Boolean(scenes[0]?.enabled),
  });
  return c.json(advice);
});

mpRoutes.post('/ai/voice-parse', zValidator('json', VoiceParseRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const scenes = await db.query<{ enabled: boolean }>(
    "SELECT enabled FROM public.user_scene_switches WHERE user_id = $1 AND scene_code = 'cat'",
    [mp.userId]
  );
  const res = await parseVoiceTranscriptToCards(db, {
    userId: mp.userId,
    transcript: body.transcript,
    today: new Date().toISOString().slice(0, 10),
    catSceneEnabled: Boolean(scenes[0]?.enabled),
    simulateTimeout: body.simulateTimeout,
  });
  return c.json(res);
});
