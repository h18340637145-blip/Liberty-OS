import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  CreateTransactionSchema,
  DEFAULT_BUDGET_BUCKETS,
  LedgerResetRequestSchema,
  SaveMonthlyLumpSumSchema,
  computeBudgetAllocation,
  computeMonthEndSupplement,
  deductFromLumpSumResidual,
  isBucketOverspent,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { getLumpSumCalibrationState, toIsoDate, toIsoTimestamp } from '../../services/ledger-helpers';

export const mpTransactionRoutes = new Hono<{ Variables: AppVariables }>();

mpTransactionRoutes.get('/transactions', async (c) => {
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

mpTransactionRoutes.post('/transactions', zValidator('json', CreateTransactionSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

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

  let lumpIdToUpdate: string | null = null;
  let nextLumpResidual = 0;
  let deductedLumpCents = 0;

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
      nextLumpResidual = deductFromLumpSumResidual(Number(lump.residual_cents), body.amountCents);
      lumpIdToUpdate = lump.id;
      deductedLumpCents = body.amountCents;
    } catch {
      return c.json({ error: 'LUMP_SUM_RESIDUAL_INSUFFICIENT', message: '当月补录余款不足，请先核对金额' }, 400);
    }
  }

  const txId = `tx_${randomUUID().slice(0, 12)}`;
  const occurredAtIso = `${body.occurredOn}T12:00:00.000Z`;

  await db.transaction(async (tx) => {
    if (lumpIdToUpdate) {
      await tx.exec(
        'UPDATE public.monthly_lump_sums SET residual_cents = $2, needs_calibration = CASE WHEN $2::bigint <= 0 THEN FALSE ELSE needs_calibration END, updated_at = now() WHERE id = $1',
        [lumpIdToUpdate, nextLumpResidual]
      );
    }

    await tx.exec(
      `INSERT INTO public.transactions
        (id, ledger_id, user_id, direction, amount_cents, category_code, sub_category_name, bucket_code,
         occurred_on, occurred_at, budget_month, bonus_period, account_id, counterparty_account_id,
         title, note, source, scope, beneficiary, tags, deducted_lump_sum_cents, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'personal', $18, $19, $20, $21)`,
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
        deductedLumpCents,
        body.idempotencyKey,
      ]
    );

    if (body.direction === 'expense') {
      await tx.exec(
        `UPDATE public.monthly_budgets
         SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
         WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
        [mp.ledgerId, budgetMonth, bucketCode, body.amountCents]
      );
    }

    if (body.subscription) {
      await tx.exec(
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
  });

  return c.json({ id: txId, idempotentHit: false, bucketCode }, 201);
});

mpTransactionRoutes.post('/transactions/lump-sum', zValidator('json', SaveMonthlyLumpSumSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const mode = body.mode ?? 'full';
  const rawAmountCents = body.amountCents ?? body.inputTotalCents ?? 0;

  const expRows = await db.query<{ itemized_sum: number | string }>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS itemized_sum
     FROM public.transactions
     WHERE ledger_id = $1 AND budget_month = $2 AND direction = 'expense'`,
    [mp.ledgerId, body.yearMonth]
  );
  const itemizedCents = Number(expRows[0]?.itemized_sum ?? 0);

  try {
    const res = computeMonthEndSupplement({
      mode,
      amountCents: rawAmountCents,
      itemizedExpenseCents: itemizedCents,
    });
    const needsCalibration = res.residualCents > 0;
    await db.exec(
      `INSERT INTO public.monthly_lump_sums
         (id, ledger_id, year_month, category_scope, supplement_mode, input_total_cents, residual_cents, needs_calibration, updated_at)
       VALUES ($1, $2, $3, 'all', $4, $5, $6, $7, now())
       ON CONFLICT (ledger_id, year_month, category_scope)
       DO UPDATE SET supplement_mode = EXCLUDED.supplement_mode,
                     input_total_cents = EXCLUDED.input_total_cents,
                     residual_cents = EXCLUDED.residual_cents,
                     needs_calibration = EXCLUDED.needs_calibration,
                     updated_at = now()`,
      [
        `lump_${randomUUID().slice(0, 12)}`,
        mp.ledgerId,
        body.yearMonth,
        res.mode,
        res.inputTotalCents,
        res.residualCents,
        needsCalibration,
      ]
    );
    return c.json({
      ok: true,
      itemizedExpenseCents: itemizedCents,
      lumpSumCalibrationPending: needsCalibration,
      ...res,
    });
  } catch {
    return c.json(
      {
        error: 'LUMP_SUM_BELOW_ITEMIZED',
        message: `全额补录下本月总支出不能低于已逐笔记账合计（¥${(itemizedCents / 100).toFixed(2)}），可改用「差额补录」直接录入未记差额`,
      },
      400
    );
  }
});

mpTransactionRoutes.delete('/transactions/:id', async (c) => {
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
    deducted_lump_sum_cents?: number;
  }>(
    'SELECT id, direction, amount_cents, budget_month, bucket_code, scope, deducted_lump_sum_cents FROM public.transactions WHERE id = $1 AND ledger_id = $2',
    [txId, mp.ledgerId]
  );
  const row = rows[0];
  if (!row) {
    return c.json({ error: 'TX_NOT_FOUND', message: '未找到指定流水记录' }, 404);
  }
  if (row.scope !== 'personal') {
    return c.json({ error: 'FAMILY_TX_APPROVAL_REQUIRED', message: '家庭共同记录需经审批流程处理' }, 403);
  }

  const deductedLump = Number(row.deducted_lump_sum_cents ?? 0);

  await db.transaction(async (tx) => {
    await tx.exec('DELETE FROM public.transactions WHERE id = $1 AND ledger_id = $2', [txId, mp.ledgerId]);
    if (row.direction === 'expense') {
      await tx.exec(
        `UPDATE public.monthly_budgets
         SET cached_spent_cents = GREATEST(0, cached_spent_cents - $4), updated_at = now()
         WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
        [mp.ledgerId, row.budget_month, row.bucket_code, Number(row.amount_cents)]
      );
      if (deductedLump > 0) {
        await tx.exec(
          `UPDATE public.monthly_lump_sums
           SET residual_cents = residual_cents + $3, updated_at = now()
           WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'`,
          [mp.ledgerId, row.budget_month, deductedLump]
        );
      }
    }
  });

  return c.json({ ok: true });
});

mpTransactionRoutes.get('/finance/summary', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const yearMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);
  const year = yearMonth.slice(0, 4);

  const [salaries, monthBudgets, monthExpenses, yearExpenses, lumpState, yearIncomes, gameSpentRows] =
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
      getLumpSumCalibrationState(db, mp.ledgerId, yearMonth),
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
  const lumpResidualCents = lumpState.lumpSumResidualCents;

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
      supplementMode: lumpState.supplementMode,
      inputTotalCents: lumpState.inputTotalCents,
      itemizedExpenseCents,
      lumpSumResidualCents: lumpResidualCents,
      lumpSumCalibrationPending: lumpState.lumpSumCalibrationPending,
      reportTotalExpenseCents: itemizedExpenseCents + lumpResidualCents,
    },
    incomeSummary: {
      monthCashflowIncomeCents,
      quarterlyBonusByPeriod,
      annualIncomeCents,
    },
  });
});

mpTransactionRoutes.get('/transactions/export-csv', async (c) => {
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

mpTransactionRoutes.get('/ledger/reset-preview', async (c) => {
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

mpTransactionRoutes.post('/ledger/reset', zValidator('json', LedgerResetRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  await db.transaction(async (tx) => {
    await tx.exec("DELETE FROM public.transactions WHERE ledger_id = $1 AND scope = 'personal'", [mp.ledgerId]);
    await tx.exec('DELETE FROM public.account_calibrations WHERE ledger_id = $1', [mp.ledgerId]);
    await tx.exec('DELETE FROM public.monthly_lump_sums WHERE ledger_id = $1', [mp.ledgerId]);
    await tx.exec('DELETE FROM public.subscriptions WHERE ledger_id = $1', [mp.ledgerId]);
    await tx.exec('DELETE FROM public.import_jobs WHERE ledger_id = $1', [mp.ledgerId]);
    await tx.exec(
      'UPDATE public.accounts SET pending_initial = TRUE, initial_balance_cents = NULL, baseline_balance_cents = 0, baseline_at = NULL, updated_at = now() WHERE ledger_id = $1',
      [mp.ledgerId]
    );

    if (body.clearBudgets) {
      await tx.exec('DELETE FROM public.annual_budget_ratios WHERE ledger_id = $1', [mp.ledgerId]);
      await tx.exec('DELETE FROM public.monthly_budgets WHERE ledger_id = $1', [mp.ledgerId]);
    } else {
      await tx.exec(
        'UPDATE public.monthly_budgets SET cached_spent_cents = 0, updated_at = now() WHERE ledger_id = $1',
        [mp.ledgerId]
      );
    }
  });

  return c.json({ ok: true, clearBudgets: body.clearBudgets });
});
