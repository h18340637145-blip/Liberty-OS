import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  ApplyAnnualBudgetSchema,
  DEFAULT_BUDGET_BUCKETS,
  ProfileUpdateSchema,
  SaveAnnualBudgetSchema,
  SaveMonthlyBudgetSchema,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';

export const mpProfileBudgetRoutes = new Hono<{ Variables: AppVariables }>();

mpProfileBudgetRoutes.get('/profile', async (c) => {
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

mpProfileBudgetRoutes.put('/profile', zValidator('json', ProfileUpdateSchema), async (c) => {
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

  await db.transaction(async (tx) => {
    await tx.exec(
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
      await tx.exec(
        `INSERT INTO public.salary_histories (id, user_id, effective_month, net_salary_cents)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, effective_month)
         DO UPDATE SET net_salary_cents = EXCLUDED.net_salary_cents`,
        [`sal_${randomUUID().slice(0, 12)}`, mp.userId, effMonth, body.netSalaryCents]
      );
    }

    if (body.catSceneEnabled !== undefined) {
      await tx.exec(
        `INSERT INTO public.user_scene_switches (user_id, scene_code, enabled, updated_at)
         VALUES ($1, 'cat', $2, now())
         ON CONFLICT (user_id, scene_code) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
        [mp.userId, body.catSceneEnabled]
      );
    }
  });

  return c.json({ ok: true });
});

mpProfileBudgetRoutes.put('/profile/annual-budget', zValidator('json', SaveAnnualBudgetSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const totalBp = body.buckets.reduce((s, b) => s + b.ratioBp, 0);
  if (totalBp > 10_000) {
    return c.json({ error: 'RATIO_OVER_100', message: '5 大预算桶比例合计不能超过 100%' }, 400);
  }

  await db.transaction(async (tx) => {
    for (const b of body.buckets) {
      await tx.exec(
        `INSERT INTO public.annual_budget_ratios (id, ledger_id, year, bucket_code, ratio_bp, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (ledger_id, year, bucket_code) DO UPDATE SET ratio_bp = EXCLUDED.ratio_bp, updated_at = now()`,
        [`abr_${randomUUID().slice(0, 12)}`, mp.ledgerId, body.year, b.code, b.ratioBp]
      );
    }
  });

  return c.json({ ok: true, totalRatioBp: totalBp });
});

mpProfileBudgetRoutes.post('/profile/annual-budget/apply', zValidator('json', ApplyAnnualBudgetSchema), async (c) => {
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

  await db.transaction(async (tx) => {
    for (const ym of targetMonths) {
      const effSal = resolveEffectiveSalaryCents(ym, history) ?? 0;
      for (const r of ratios) {
        await tx.exec(
          `INSERT INTO public.monthly_budgets (id, ledger_id, year_month, bucket_code, ratio_bp, effective_salary_cents, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())
           ON CONFLICT (ledger_id, year_month, bucket_code)
           DO UPDATE SET ratio_bp = EXCLUDED.ratio_bp, effective_salary_cents = EXCLUDED.effective_salary_cents, updated_at = now()`,
          [`mb_${randomUUID().slice(0, 12)}`, mp.ledgerId, ym, r.code, r.ratioBp, effSal]
        );
      }
    }
  });

  return c.json({ ok: true, appliedMonths: targetMonths });
});

mpProfileBudgetRoutes.get('/profile/monthly-budget', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const yearMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
    return c.json({ error: 'INVALID_MONTH', message: '月份格式须为 YYYY-MM' }, 400);
  }
  const year = Number(yearMonth.slice(0, 4));

  const [monthRows, annualRows, salaries] = await Promise.all([
    db.query<{
      bucket_code: BudgetBucketCode;
      ratio_bp: number;
      game_sub_budget_cents: number | null;
    }>(
      'SELECT bucket_code, ratio_bp, game_sub_budget_cents FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
      [mp.ledgerId, yearMonth]
    ),
    db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
      'SELECT bucket_code, ratio_bp FROM public.annual_budget_ratios WHERE ledger_id = $1 AND year = $2',
      [mp.ledgerId, year]
    ),
    db.query<{ effective_month: string; net_salary_cents: number }>(
      'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
      [mp.userId]
    ),
  ]);

  const effectiveSalaryCents =
    resolveEffectiveSalaryCents(
      yearMonth,
      salaries.map((s) => ({
        effectiveMonth: s.effective_month.trim(),
        netSalaryCents: Number(s.net_salary_cents),
      }))
    ) ?? 0;

  const hasCustomMonthly = monthRows.length === 5;
  const buckets = DEFAULT_BUDGET_BUCKETS.map((def) => {
    const mHit = monthRows.find((r) => r.bucket_code === def.code);
    const aHit = annualRows.find((r) => r.bucket_code === def.code);
    return {
      code: def.code,
      name: def.name,
      ratioBp: mHit ? Number(mHit.ratio_bp) : aHit ? Number(aHit.ratio_bp) : def.defaultRatioBp,
    };
  });

  const flexRow = monthRows.find((r) => r.bucket_code === 'flexible');
  const gameSubBudgetCents =
    flexRow && flexRow.game_sub_budget_cents !== null && flexRow.game_sub_budget_cents !== undefined
      ? Number(flexRow.game_sub_budget_cents)
      : null;

  return c.json({
    yearMonth,
    hasCustomMonthly,
    effectiveSalaryCents,
    gameSubBudgetCents,
    buckets,
  });
});

mpProfileBudgetRoutes.put('/profile/monthly-budget', zValidator('json', SaveMonthlyBudgetSchema), async (c) => {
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

  await db.transaction(async (tx) => {
    for (const b of body.buckets) {
      await tx.exec(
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
  });

  return c.json({ ok: true });
});
