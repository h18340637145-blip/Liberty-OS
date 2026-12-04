import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  CreateTransactionSchema,
  DEFAULT_BUDGET_BUCKETS,
  LedgerResetRequestSchema,
  ReimburseAdvanceSchema,
  SaveMonthlyLumpSumSchema,
  UpdateSubscriptionSchema,
  computeAdvanceSettlementUpdate,
  computeBucketNetExpenseCents,
  computeBudgetAllocation,
  computeMonthEndSupplement,
  deductFromLumpSumResidual,
  evaluateOriginalPaymentDeletionImpact,
  getWorkAdvanceCategoryByCode,
  getWorkAdvanceCategoryName,
  isBucketOverspent,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode, TransactionKind } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { getLumpSumCalibrationState, toIsoDate, toIsoTimestamp } from '../../services/ledger-helpers';

export const mpTransactionRoutes = new Hono<{ Variables: AppVariables }>();

function aggregateNetExpenseByBucket(
  rows: ReadonlyArray<{
    bucket_code: string;
    direction: 'income' | 'expense' | 'self_transfer';
    tx_kind?: string | null;
    amount_cents: number | string;
    converted_expense_cents?: number | string | null;
  }>
): Map<string, number> {
  const grouped = new Map<
    string,
    Array<{
      direction: 'income' | 'expense' | 'self_transfer';
      txKind: TransactionKind;
      amountCents: number;
      convertedExpenseCents: number;
    }>
  >();

  for (const r of rows) {
    if (
      !r.bucket_code ||
      r.bucket_code === 'income' ||
      r.bucket_code === 'transfer' ||
      r.bucket_code === 'advance'
    ) {
      continue;
    }
    const list = grouped.get(r.bucket_code) ?? [];
    list.push({
      direction: r.direction,
      txKind: (r.tx_kind as TransactionKind) || 'regular',
      amountCents: Number(r.amount_cents),
      convertedExpenseCents: Number(r.converted_expense_cents ?? 0),
    });
    grouped.set(r.bucket_code, list);
  }

  const out = new Map<string, number>();
  for (const [bucket, items] of grouped.entries()) {
    out.set(bucket, computeBucketNetExpenseCents(items));
  }
  return out;
}

mpTransactionRoutes.get('/transactions', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const month = c.req.query('month');

  const rows = month
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM public.transactions
         WHERE ledger_id = $1
           AND (budget_month = $2 OR to_char(occurred_on, 'YYYY-MM') = $2)
         ORDER BY occurred_on DESC, created_at DESC`,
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
    transactions: rows.map((r) => ({
      ...r,
      advance_category_name: getWorkAdvanceCategoryName(
        typeof r.advance_category_code === 'string' ? r.advance_category_code : null
      ),
    })),
    monthlyLumpSum: lumpSums[0] ?? null,
  });
});

mpTransactionRoutes.post(
  '/transactions',
  zValidator('json', CreateTransactionSchema, (result, c) => {
    if (!result.success) {
      const raw = result.data as Record<string, unknown> | undefined;
      if (raw?.txKind === 'refund') {
        return c.json(
          {
            error: 'REFUND_ENTRY_DEPRECATED',
            message: '独立跨月退款入口已下线，请在原付款发生月份直接删除原付款流水',
          },
          400
        );
      }
      return c.json(
        {
          error: 'INVALID_PAYLOAD',
          message: result.error.issues[0]?.message ?? '记账参数不完整或格式错误',
          issues: result.error.issues,
        },
        400
      );
    }
  }),
  async (c) => {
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

    const txKind = body.txKind ?? 'regular';
    let resolvedDirection = body.direction;
    let resolvedCategoryCode = body.categoryCode;
    let resolvedSubCategoryName = body.subCategoryName;
    let advanceCategoryCode: string | null = null;
    const budgetMonth = body.budgetMonth ?? body.occurredOn.slice(0, 7);
    let linkedTxId: string | null = body.linkedTxId ?? null;
    let bucketCode = 'flexible';

    if (txKind === 'advance_out') {
      resolvedDirection = 'expense';
      linkedTxId = null;
      const advDef = getWorkAdvanceCategoryByCode(body.advanceCategoryCode);
      if (!advDef) {
        return c.json(
          {
            error: 'ADVANCE_CATEGORY_REQUIRED',
            message: '新建工作垫付仅可选择专用分类（交通、餐饮、用品、用工）',
          },
          400
        );
      }
      advanceCategoryCode = advDef.code;
      resolvedCategoryCode = advDef.code;
      resolvedSubCategoryName = advDef.name;
      // Pending work advances MUST NOT enter the 5 personal expense budget buckets
      bucketCode = 'advance';
    } else if (resolvedDirection === 'income') {
      bucketCode = 'income';
    } else if (resolvedDirection === 'self_transfer') {
      bucketCode = 'transfer';
    } else {
      const catRows = await db.query<{ bucket_code: string; is_active: boolean }>(
        'SELECT bucket_code, is_active FROM public.category_dicts WHERE code = $1',
        [resolvedCategoryCode]
      );
      if (catRows[0] && !catRows[0].is_active) {
        return c.json(
          {
            error: 'CATEGORY_DISABLED',
            message: '当前所选支出分类已停用，请选择其他可用分类',
          },
          400
        );
      }
      bucketCode = catRows[0]?.bucket_code ?? 'flexible';
    }

    let lumpIdToUpdate: string | null = null;
    let nextLumpResidual = 0;
    let deductedLumpCents = 0;

    if (body.deductFromLumpSum && resolvedDirection === 'expense' && txKind === 'regular') {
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

    let resolvedProjectId: string | null = null;
    if (body.projectId) {
      const projRows = await db.query<{ id: string }>(
        'SELECT id FROM public.personal_projects WHERE id = $1 AND user_id = $2',
        [body.projectId, mp.userId]
      );
      if (!projRows[0]) {
        return c.json({ error: 'PROJECT_NOT_FOUND', message: '未找到关联的个人项目' }, 404);
      }
      resolvedProjectId = projRows[0].id;
    }

    const txId = `tx_${randomUUID().slice(0, 12)}`;
    const occurredAtIso = `${body.occurredOn}T12:00:00.000Z`;
    const reimbursementStatus = txKind === 'advance_out' ? 'pending' : 'none';

    await db.transaction(async (tx) => {
      if (lumpIdToUpdate) {
        await tx.exec(
          'UPDATE public.monthly_lump_sums SET residual_cents = $2, needs_calibration = CASE WHEN $2::bigint <= 0 THEN FALSE ELSE needs_calibration END, updated_at = now() WHERE id = $1',
          [lumpIdToUpdate, nextLumpResidual]
        );
      }

      await tx.exec(
        `INSERT INTO public.transactions
          (id, ledger_id, user_id, direction, tx_kind, linked_tx_id, reimbursement_status, amount_cents,
           category_code, sub_category_name, advance_category_code, bucket_code, occurred_on, occurred_at, budget_month, bonus_period,
           account_id, counterparty_account_id, title, note, source, scope, project_id, beneficiary, tags, deducted_lump_sum_cents, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, 'personal', $22, $23, $24, $25, $26)`,
        [
          txId,
          mp.ledgerId,
          mp.userId,
          resolvedDirection,
          txKind,
          linkedTxId,
          reimbursementStatus,
          body.amountCents,
          resolvedCategoryCode,
          resolvedSubCategoryName,
          advanceCategoryCode,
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
          resolvedProjectId,
          body.beneficiary ?? null,
          body.tags,
          deductedLumpCents,
          body.idempotencyKey,
        ]
      );

      if (txKind === 'regular' && resolvedDirection === 'expense') {
        await tx.exec(
          `UPDATE public.monthly_budgets
           SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
           WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
          [mp.ledgerId, budgetMonth, bucketCode, body.amountCents]
        );
      }

      if (body.subscription && txKind === 'regular' && resolvedDirection === 'expense') {
        await tx.exec(
          `INSERT INTO public.subscriptions
            (id, ledger_id, user_id, name, category_code, sub_category_name, amount_cents, cycle, next_renewal_date, status, last_tx_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10)`,
          [
            `sub_${randomUUID().slice(0, 12)}`,
            mp.ledgerId,
            mp.userId,
            body.title,
            resolvedCategoryCode,
            resolvedSubCategoryName,
            body.amountCents,
            body.subscription.cycle,
            body.subscription.nextRenewalDate ?? null,
            txId,
          ]
        );
      }
    });

    return c.json(
      { id: txId, idempotentHit: false, bucketCode, budgetMonth, txKind, advanceCategoryCode },
      201
    );
  }
);

/**
 * PRD §4 垫付报销结算接口：
 * - reimburse：全额/部分报销到账，不修改原垫付专用分类；
 * - convert_remainder_to_expense：必选普通支出分类，不产生二次资金账户扣减，仅将未报销余款归集至普通支出预算桶并完整保留原垫付专用分类。
 */
mpTransactionRoutes.post(
  '/transactions/:id/reimburse',
  zValidator('json', ReimburseAdvanceSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const advanceId = c.req.param('id');
    const body = c.req.valid('json');

    const existingIdem = await db.query<{ id: string }>(
      'SELECT id FROM public.transactions WHERE idempotency_key = $1',
      [body.idempotencyKey]
    );
    if (existingIdem[0]) {
      return c.json({ ok: true, id: existingIdem[0].id, idempotentHit: true });
    }

    const advRows = await db.query<{
      id: string;
      amount_cents: number;
      reimbursed_cents: number;
      converted_expense_cents: number;
      reimbursement_status: string;
      category_code: string;
      sub_category_name: string;
      advance_category_code: string | null;
      bucket_code: string;
      budget_month: string;
      account_id: string;
      title: string;
    }>(
      `SELECT id, amount_cents, reimbursed_cents, converted_expense_cents, reimbursement_status,
              category_code, sub_category_name, advance_category_code, bucket_code, budget_month, account_id, title
       FROM public.transactions
       WHERE id = $1 AND ledger_id = $2 AND tx_kind = 'advance_out'`,
      [advanceId, mp.ledgerId]
    );

    const adv = advRows[0];
    if (!adv) {
      return c.json({ error: 'ADVANCE_TX_NOT_FOUND', message: '未找到对应垫付流水记录' }, 404);
    }

    let calc: ReturnType<typeof computeAdvanceSettlementUpdate>;
    try {
      calc = computeAdvanceSettlementUpdate({
        principalCents: Number(adv.amount_cents),
        currentReimbursedCents: Number(adv.reimbursed_cents ?? 0),
        currentConvertedExpenseCents: Number(adv.converted_expense_cents ?? 0),
        action: body.action,
        reimburseAmountCents: body.reimburseAmountCents,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'REIMBURSE_INVALID';
      const msg =
        code === 'ADVANCE_ALREADY_SETTLED'
          ? '该笔垫付已全额结清，不可重复报销'
          : code === 'REIMBURSE_EXCEEDS_REMAINING'
            ? '报销金额超过剩余待报销本金'
            : '请填写有效的报销金额';
      return c.json({ error: code, message: msg }, 400);
    }

    if (body.action === 'reimburse') {
      const receiveAccountId = body.receiveAccountId || adv.account_id;
      const occurredOn = body.occurredOn || new Date().toISOString().slice(0, 10);
      const reimbTxId = `tx_${randomUUID().slice(0, 12)}`;
      const reimbCents = body.reimburseAmountCents!;

      await db.transaction(async (tx) => {
        await tx.exec(
          `UPDATE public.transactions
           SET reimbursed_cents = $2, reimbursement_status = $3, updated_at = now()
           WHERE id = $1 AND ledger_id = $4`,
          [advanceId, calc.nextReimbursedCents, calc.nextStatus, mp.ledgerId]
        );

        await tx.exec(
          `INSERT INTO public.transactions
            (id, ledger_id, user_id, direction, tx_kind, linked_tx_id, reimbursement_status,
             amount_cents, category_code, sub_category_name, advance_category_code, bucket_code, occurred_on, occurred_at,
             budget_month, account_id, title, note, source, scope, idempotency_key)
           VALUES ($1, $2, $3, 'income', 'reimbursement_in', $4, $5, $6, $7, $8, $9, 'income', $10, $11, $12, $13, $14, $15, 'manual', 'personal', $16)`,
          [
            reimbTxId,
            mp.ledgerId,
            mp.userId,
            advanceId,
            calc.nextStatus,
            reimbCents,
            adv.category_code,
            adv.sub_category_name,
            adv.advance_category_code,
            occurredOn,
            `${occurredOn}T12:00:00.000Z`,
            occurredOn.slice(0, 7),
            receiveAccountId,
            `报销回款 · ${adv.title}`.slice(0, 120),
            body.note ?? null,
            body.idempotencyKey,
          ]
        );
      });

      return c.json({
        ok: true,
        reimbursementTxId: reimbTxId,
        reimbursementStatus: calc.nextStatus,
        reimbursedCents: calc.nextReimbursedCents,
        remainingCents:
          Number(adv.amount_cents) - calc.nextReimbursedCents - calc.nextConvertedExpenseCents,
        advanceCategoryCode: adv.advance_category_code,
      });
    }

    // convert_remainder_to_expense: 必须选择启用中的普通支出分类，原 advance_category_code 保持不变
    const nextCatCode = body.expenseCategoryCode;
    if (!nextCatCode) {
      return c.json(
        { error: 'EXPENSE_CATEGORY_REQUIRED', message: '将剩余垫付转为本人消费时，必须选择一个普通支出分类' },
        400
      );
    }

    const catRows = await db.query<{
      code: string;
      name: string;
      bucket_code: string;
      is_active: boolean;
      sub_categories: string[];
    }>(
      'SELECT code, name, bucket_code, is_active, sub_categories FROM public.category_dicts WHERE code = $1',
      [nextCatCode]
    );
    const cat = catRows[0];
    if (!cat || !cat.is_active) {
      return c.json(
        { error: 'INVALID_EXPENSE_CATEGORY', message: '请选择有效的启用中普通支出分类' },
        400
      );
    }

    const subList = Array.isArray(cat.sub_categories) ? cat.sub_categories : [];
    const nextSubName = body.expenseSubCategoryName?.trim() || subList[0] || cat.name;
    const targetBucket = cat.bucket_code;

    await db.transaction(async (tx) => {
      await tx.exec(
        `UPDATE public.transactions
         SET converted_expense_cents = $2,
             reimbursement_status = 'converted_expense',
             category_code = $3,
             sub_category_name = $4,
             bucket_code = $5,
             updated_at = now()
         WHERE id = $1 AND ledger_id = $6`,
        [advanceId, calc.nextConvertedExpenseCents, nextCatCode, nextSubName, targetBucket, mp.ledgerId]
      );

      await tx.exec(
        `UPDATE public.monthly_budgets
         SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
         WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
        [mp.ledgerId, adv.budget_month, targetBucket, calc.addedConvertedExpenseCents]
      );
    });

    return c.json({
      ok: true,
      reimbursementStatus: 'converted_expense',
      convertedExpenseCents: calc.nextConvertedExpenseCents,
      remainingCents: 0,
      advanceCategoryCode: adv.advance_category_code,
      expenseCategoryCode: nextCatCode,
      expenseSubCategoryName: nextSubName,
      bucketCode: targetBucket,
    });
  }
);

mpTransactionRoutes.post('/transactions/lump-sum', zValidator('json', SaveMonthlyLumpSumSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const mode = body.mode ?? 'full';
  const rawAmountCents = body.amountCents ?? body.inputTotalCents ?? 0;

  const monthRows = await db.query<{
    bucket_code: string;
    direction: 'income' | 'expense' | 'self_transfer';
    tx_kind: string;
    amount_cents: number;
    converted_expense_cents: number;
  }>(
    `SELECT bucket_code, direction, tx_kind, amount_cents, converted_expense_cents
     FROM public.transactions
     WHERE ledger_id = $1 AND budget_month = $2`,
    [mp.ledgerId, body.yearMonth]
  );
  const byBucket = aggregateNetExpenseByBucket(monthRows);
  const itemizedCents = Array.from(byBucket.values()).reduce((s, v) => s + v, 0);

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

/**
 * PRD §4 原付款删除前核对信息预览接口
 */
mpTransactionRoutes.get('/transactions/:id/delete-preview', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const txId = c.req.param('id');

  const rows = await db.query<{
    id: string;
    ledger_id: string;
    direction: 'income' | 'expense' | 'self_transfer';
    tx_kind: string;
    amount_cents: number;
    occurred_on: string;
    occurred_at: string;
    budget_month: string;
    category_code: string;
    sub_category_name: string;
    account_id: string;
    title: string;
    scope: string;
    deducted_lump_sum_cents?: number;
  }>(
    `SELECT id, ledger_id, direction, tx_kind, amount_cents, occurred_on, occurred_at, budget_month,
            category_code, sub_category_name, account_id, title, scope, deducted_lump_sum_cents
     FROM public.transactions
     WHERE id = $1
       AND (
         ledger_id = $2
         OR ledger_id IN (
           SELECT fs.joint_ledger_id
           FROM public.family_members fm
           JOIN public.family_spaces fs ON fs.id = fm.family_id
           WHERE fm.user_id = $3
         )
       )`,
    [txId, mp.ledgerId, mp.userId]
  );

  const row = rows[0];
  if (!row) {
    return c.json({ error: 'TX_NOT_FOUND', message: '未找到指定流水记录' }, 404);
  }
  if (row.scope !== 'personal' || row.tx_kind === 'family_transfer' || row.ledger_id !== mp.ledgerId) {
    return c.json(
      { error: 'FAMILY_TX_APPROVAL_REQUIRED', message: '家庭共同记录与已确认内部转账需经伴侣双向审批流程处理' },
      403
    );
  }

  const [accRows, refundRows] = await Promise.all([
    db.query<{ id: string; name: string; pending_initial: boolean; baseline_at: string | null }>(
      'SELECT id, name, pending_initial, baseline_at FROM public.accounts WHERE id = $1 AND ledger_id = $2',
      [row.account_id, mp.ledgerId]
    ),
    db.query<{ cnt: number | string }>(
      "SELECT count(*)::int AS cnt FROM public.transactions WHERE ledger_id = $1 AND linked_tx_id = $2 AND tx_kind = 'refund'",
      [mp.ledgerId, row.id]
    ),
  ]);

  const acc = accRows[0] ?? null;
  const impact = evaluateOriginalPaymentDeletionImpact({
    direction: row.direction,
    txKind: (row.tx_kind as TransactionKind) || 'regular',
    amountCents: Number(row.amount_cents),
    occurredAt: toIsoTimestamp(row.occurred_at),
    budgetMonth: row.budget_month,
    deductedLumpSumCents: Number(row.deducted_lump_sum_cents ?? 0),
    hasHistoricalRefund: Number(refundRows[0]?.cnt ?? 0) > 0,
    account: acc
      ? {
          pendingInitial: Boolean(acc.pending_initial),
          baselineAt: acc.baseline_at ? toIsoTimestamp(acc.baseline_at) : null,
        }
      : null,
  });

  return c.json({
    transaction: {
      id: row.id,
      title: row.title,
      direction: row.direction,
      txKind: row.tx_kind || 'regular',
      amountCents: Number(row.amount_cents),
      occurredOn: toIsoDate(row.occurred_on),
      budgetMonth: row.budget_month,
      categoryCode: row.category_code,
      subCategoryName: row.sub_category_name,
      accountId: row.account_id,
      accountName: acc?.name ?? '未知资金账户',
    },
    impact,
  });
});

mpTransactionRoutes.delete('/transactions/:id', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const txId = c.req.param('id');

  const rows = await db.query<{
    id: string;
    ledger_id: string;
    direction: 'income' | 'expense' | 'self_transfer';
    tx_kind: string;
    amount_cents: number;
    converted_expense_cents: number;
    occurred_at: string;
    budget_month: string;
    bucket_code: string;
    account_id: string;
    scope: string;
    deducted_lump_sum_cents?: number;
  }>(
    `SELECT id, ledger_id, direction, tx_kind, amount_cents, converted_expense_cents, occurred_at,
            budget_month, bucket_code, account_id, scope, deducted_lump_sum_cents
     FROM public.transactions
     WHERE id = $1
       AND (
         ledger_id = $2
         OR ledger_id IN (
           SELECT fs.joint_ledger_id
           FROM public.family_members fm
           JOIN public.family_spaces fs ON fs.id = fm.family_id
           WHERE fm.user_id = $3
         )
       )`,
    [txId, mp.ledgerId, mp.userId]
  );
  const row = rows[0];
  if (!row) {
    return c.json({ error: 'TX_NOT_FOUND', message: '未找到指定流水记录' }, 404);
  }
  if (row.scope !== 'personal' || row.tx_kind === 'family_transfer' || row.ledger_id !== mp.ledgerId) {
    return c.json(
      { error: 'FAMILY_TX_APPROVAL_REQUIRED', message: '家庭共同记录与已确认内部转账需经伴侣双向审批流程处理' },
      403
    );
  }

  const [accRows, refundRows] = await Promise.all([
    db.query<{ pending_initial: boolean; baseline_at: string | null }>(
      'SELECT pending_initial, baseline_at FROM public.accounts WHERE id = $1 AND ledger_id = $2',
      [row.account_id, mp.ledgerId]
    ),
    db.query<{ cnt: number | string }>(
      "SELECT count(*)::int AS cnt FROM public.transactions WHERE ledger_id = $1 AND linked_tx_id = $2 AND tx_kind = 'refund'",
      [mp.ledgerId, row.id]
    ),
  ]);

  const deductedLump = Number(row.deducted_lump_sum_cents ?? 0);
  const kind = (row.tx_kind as TransactionKind) || 'regular';
  const acc = accRows[0] ?? null;

  const impact = evaluateOriginalPaymentDeletionImpact({
    direction: row.direction,
    txKind: kind,
    amountCents: Number(row.amount_cents),
    occurredAt: toIsoTimestamp(row.occurred_at),
    budgetMonth: row.budget_month,
    deductedLumpSumCents: deductedLump,
    hasHistoricalRefund: Number(refundRows[0]?.cnt ?? 0) > 0,
    account: acc
      ? {
          pendingInitial: Boolean(acc.pending_initial),
          baselineAt: acc.baseline_at ? toIsoTimestamp(acc.baseline_at) : null,
        }
      : null,
  });

  if (impact.blocked) {
    return c.json(
      {
        error: impact.blockCode ?? 'HISTORICAL_REFUND_ALREADY_APPLIED',
        message: impact.blockMessage ?? '该笔原付款已关联历史跨月退款记录，禁止重复删除冲减',
      },
      409
    );
  }

  await db.transaction(async (tx) => {
    await tx.exec('DELETE FROM public.transactions WHERE id = $1 AND ledger_id = $2', [txId, mp.ledgerId]);

    if (kind === 'regular' && row.direction === 'expense') {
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
    } else if (kind === 'refund') {
      await tx.exec(
        `UPDATE public.monthly_budgets
         SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
         WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
        [mp.ledgerId, row.budget_month, row.bucket_code, Number(row.amount_cents)]
      );
    } else if (kind === 'advance_out' && Number(row.converted_expense_cents ?? 0) > 0) {
      await tx.exec(
        `UPDATE public.monthly_budgets
         SET cached_spent_cents = GREATEST(0, cached_spent_cents - $4), updated_at = now()
         WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
        [mp.ledgerId, row.budget_month, row.bucket_code, Number(row.converted_expense_cents)]
      );
    }
  });

  return c.json({ ok: true, impact });
});

mpTransactionRoutes.get('/finance/summary', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const yearMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);
  const year = yearMonth.slice(0, 4);

  const [
    salaries,
    monthBudgets,
    monthTxRows,
    yearTxRows,
    lumpState,
    yearIncomes,
    allAdvanceRows,
    catDictRows,
  ] = await Promise.all([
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
    db.query<{
      bucket_code: string;
      category_code: string;
      sub_category_name: string;
      direction: 'income' | 'expense' | 'self_transfer';
      tx_kind: string;
      amount_cents: number;
      converted_expense_cents: number;
    }>(
      `SELECT bucket_code, category_code, sub_category_name, direction, tx_kind, amount_cents, converted_expense_cents
       FROM public.transactions
       WHERE ledger_id = $1 AND budget_month = $2`,
      [mp.ledgerId, yearMonth]
    ),
    db.query<{
      bucket_code: string;
      direction: 'income' | 'expense' | 'self_transfer';
      tx_kind: string;
      amount_cents: number;
      converted_expense_cents: number;
    }>(
      `SELECT bucket_code, direction, tx_kind, amount_cents, converted_expense_cents
       FROM public.transactions
       WHERE ledger_id = $1 AND budget_month LIKE $2`,
      [mp.ledgerId, `${year}-%`]
    ),
    getLumpSumCalibrationState(db, mp.ledgerId, yearMonth),
    db.query<{
      occurred_on: Date | string;
      budget_month: string;
      amount_cents: number;
      bonus_period: string | null;
    }>(
      `SELECT occurred_on, budget_month, amount_cents, bonus_period
       FROM public.transactions
       WHERE ledger_id = $1 AND direction = 'income' AND tx_kind = 'regular'
         AND (budget_month LIKE $2 OR bonus_period LIKE $3)`,
      [mp.ledgerId, `${year}-%`, `${year}%`]
    ),
    db.query<{
      id: string;
      title: string;
      occurred_on: string;
      budget_month: string;
      amount_cents: number;
      reimbursed_cents: number;
      converted_expense_cents: number;
      reimbursement_status: string;
      category_code: string;
      sub_category_name: string;
      advance_category_code: string | null;
      account_id: string;
    }>(
      `SELECT id, title, occurred_on, budget_month, amount_cents, reimbursed_cents, converted_expense_cents,
              reimbursement_status, category_code, sub_category_name, advance_category_code, account_id
       FROM public.transactions
       WHERE ledger_id = $1 AND tx_kind = 'advance_out'
       ORDER BY occurred_on DESC, created_at DESC
       LIMIT 50`,
      [mp.ledgerId]
    ),
    db.query<{ code: string; name: string }>('SELECT code, name FROM public.category_dicts'),
  ]);

  const catNameMap = new Map(catDictRows.map((d) => [d.code, d.name]));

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
  const monthSpentMap = aggregateNetExpenseByBucket(monthTxRows);
  const yearSpentMap = aggregateNetExpenseByBucket(yearTxRows);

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

  const gameRows = monthTxRows
    .filter((r) => r.category_code === 'lifestyle' && r.sub_category_name === '游戏')
    .map((r) => ({
      direction: r.direction,
      txKind: (r.tx_kind as TransactionKind) || 'regular',
      amountCents: Number(r.amount_cents),
      convertedExpenseCents: Number(r.converted_expense_cents ?? 0),
    }));
  const gameSpentCents = computeBucketNetExpenseCents(gameRows);

  const normalizedAdvances = allAdvanceRows.map((a) => {
    const advCatName =
      getWorkAdvanceCategoryName(a.advance_category_code) ??
      catNameMap.get(a.category_code) ??
      a.sub_category_name;
    return {
      id: a.id,
      title: a.title,
      occurredOn: toIsoDate(a.occurred_on),
      budgetMonth: a.budget_month,
      principalCents: Number(a.amount_cents),
      reimbursedCents: Number(a.reimbursed_cents ?? 0),
      convertedExpenseCents: Number(a.converted_expense_cents ?? 0),
      remainingCents:
        Number(a.amount_cents) - Number(a.reimbursed_cents ?? 0) - Number(a.converted_expense_cents ?? 0),
      status: a.reimbursement_status,
      advanceCategoryCode: a.advance_category_code,
      advanceCategoryName: advCatName,
      categoryCode: a.category_code,
      categoryName: catNameMap.get(a.category_code) ?? a.category_code,
      subCategoryName: a.sub_category_name,
      accountId: a.account_id,
    };
  });

  const pendingAdvances = normalizedAdvances.filter(
    (a) => a.status === 'pending' || a.status === 'partial'
  );
  const advanceHistory = normalizedAdvances.filter(
    (a) => a.status === 'settled' || a.status === 'converted_expense'
  );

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
    pendingAdvances,
    advanceHistory,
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
    tx_kind: string;
    amount_cents: number;
    category_code: string;
    sub_category_name: string;
    advance_category_code: string | null;
    title: string;
    source: string;
    scope: string;
  }>(
    `SELECT id, occurred_on, budget_month, direction, tx_kind, amount_cents, category_code, sub_category_name, advance_category_code, title, source, scope
     FROM public.transactions WHERE ledger_id = $1 ORDER BY occurred_on DESC`,
    [mp.ledgerId]
  );

  const header = '流水ID,发生日期,预算归属月,方向,类型,金额(元),主类代码,子类,垫付分类,说明,来源,归属';
  const lines = rows.map(
    (r) =>
      `${r.id},${toIsoDate(r.occurred_on)},${r.budget_month},${r.direction},${r.tx_kind || 'regular'},${(Number(r.amount_cents) / 100).toFixed(2)},${r.category_code},${r.sub_category_name},${getWorkAdvanceCategoryName(r.advance_category_code) ?? ''},"${String(r.title).replace(/"/g, '""')}",${r.source},${r.scope}`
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
      "SELECT count(*)::int AS cnt FROM public.transactions WHERE ledger_id = $1 AND scope = 'personal' AND tx_kind <> 'family_transfer'",
      [mp.ledgerId]
    ),
    db.query<{ cnt: number | string }>(
      `SELECT count(*)::int AS cnt FROM public.transactions
       WHERE (ledger_id = $1 AND (scope = 'family' OR tx_kind = 'family_transfer'))
          OR ledger_id IN (
            SELECT fs.joint_ledger_id FROM public.family_members fm
            JOIN public.family_spaces fs ON fs.id = fm.family_id
            WHERE fm.user_id = $2
          )`,
      [mp.ledgerId, mp.userId]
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
    await tx.exec(
      "DELETE FROM public.transactions WHERE ledger_id = $1 AND scope = 'personal' AND tx_kind <> 'family_transfer'",
      [mp.ledgerId]
    );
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

mpTransactionRoutes.get('/subscriptions', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const rows = await db.query<Record<string, unknown>>(
    'SELECT * FROM public.subscriptions WHERE ledger_id = $1 ORDER BY status ASC, next_renewal_date ASC NULLS LAST, created_at DESC',
    [mp.ledgerId]
  );
  return c.json({ subscriptions: rows });
});

mpTransactionRoutes.put('/subscriptions/:id', zValidator('json', UpdateSubscriptionSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const subId = c.req.param('id');
  const body = c.req.valid('json');

  const existingRows = await db.query<{
    id: string;
    status: string;
    next_renewal_date: string | null;
    amount_cents: number;
  }>('SELECT id, status, next_renewal_date, amount_cents FROM public.subscriptions WHERE id = $1 AND ledger_id = $2', [
    subId,
    mp.ledgerId,
  ]);
  const cur = existingRows[0];
  if (!cur) {
    return c.json({ error: 'SUBSCRIPTION_NOT_FOUND', message: '未找到对应周期订阅项' }, 404);
  }

  const nextStatus = body.status ?? cur.status;
  const nextRenewalDate =
    body.nextRenewalDate !== undefined
      ? body.nextRenewalDate
      : cur.next_renewal_date
        ? toIsoDate(cur.next_renewal_date)
        : null;
  const nextAmountCents = body.amountCents ?? Number(cur.amount_cents);

  const shouldRevokePending =
    nextStatus === 'cancelled' ||
    nextRenewalDate === null ||
    (cur.next_renewal_date !== null && nextRenewalDate !== toIsoDate(cur.next_renewal_date));

  await db.transaction(async (tx) => {
    await tx.exec(
      'UPDATE public.subscriptions SET status = $2, next_renewal_date = $3, amount_cents = $4, updated_at = now() WHERE id = $1',
      [subId, nextStatus, nextRenewalDate, nextAmountCents]
    );

    if (shouldRevokePending) {
      await tx.exec(
        "UPDATE public.message_delivery_logs SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending' AND notification_id IN (SELECT id FROM public.user_notifications WHERE user_id = $1 AND source_ref_id = $2 AND status = 'active')",
        [mp.userId, subId]
      );
      await tx.exec(
        "UPDATE public.user_notifications SET status = 'cancelled' WHERE user_id = $1 AND source_ref_id = $2 AND status = 'active'",
        [mp.userId, subId]
      );
    }
  });

  return c.json({
    ok: true,
    id: subId,
    status: nextStatus,
    nextRenewalDate,
    revokedPendingAlerts: shouldRevokePending,
  });
});
