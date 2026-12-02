import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import { CalibrateAccountSchema, CreateAccountSchema, computeTotalSavingsCents } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { loadAccountsWithBalance } from '../../services/ledger-helpers';

export const mpAccountRoutes = new Hono<{ Variables: AppVariables }>();

mpAccountRoutes.get('/accounts', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const accounts = await loadAccountsWithBalance(db, mp.ledgerId);
  const savings = computeTotalSavingsCents(accounts);
  return c.json({ accounts, ...savings });
});

mpAccountRoutes.post('/accounts', zValidator('json', CreateAccountSchema), async (c) => {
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

mpAccountRoutes.post('/accounts/:id/calibrate', zValidator('json', CalibrateAccountSchema), async (c) => {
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
  const calMonth = calibratedAt.slice(0, 7);

  if (body.includeDiffInUncategorized && diffCents < 0 && !body.confirmedWithLumpSum) {
    const lumpRows = await db.query<{ residual_cents: number }>(
      "SELECT residual_cents FROM public.monthly_lump_sums WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'",
      [mp.ledgerId, calMonth]
    );
    if (Number(lumpRows[0]?.residual_cents ?? 0) > 0) {
      return c.json(
        {
          error: 'CALIBRATION_DIFF_CONFLICTS_WITH_LUMP_SUM',
          requiresConfirmation: true,
          message:
            '当月已存在月度补录差额，若再将校准差额计入当月未分类支出可能导致月报重复统计；建议仅更新账户校准基准，或确认继续计入。',
        },
        409
      );
    }
  }

  await db.transaction(async (tx) => {
    await tx.exec(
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

    await tx.exec(
      `UPDATE public.accounts
       SET pending_initial = FALSE, baseline_balance_cents = $2, baseline_at = $3, updated_at = now()
       WHERE id = $1 AND ledger_id = $4`,
      [accountId, body.actualBalanceCents, calibratedAt, mp.ledgerId]
    );

    await tx.exec(
      `UPDATE public.monthly_lump_sums
       SET needs_calibration = FALSE, updated_at = now()
       WHERE ledger_id = $1 AND year_month <= $2`,
      [mp.ledgerId, calMonth]
    );

    if (body.includeDiffInUncategorized && diffCents !== 0) {
      const dir = diffCents > 0 ? 'income' : 'expense';
      const absCents = Math.abs(diffCents);
      await tx.exec(
        `INSERT INTO public.transactions
          (id, ledger_id, user_id, direction, tx_kind, amount_cents, category_code, sub_category_name, bucket_code,
           occurred_on, occurred_at, budget_month, account_id, title, note, source, scope, idempotency_key)
         VALUES ($1, $2, $3, $4, 'calibration_diff', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'manual', 'personal', $15)`,
        [
          `tx_${randomUUID().slice(0, 12)}`,
          mp.ledgerId,
          mp.userId,
          dir,
          absCents,
          dir === 'income' ? 'bonus' : 'lifestyle',
          '余额校准差额',
          dir === 'income' ? 'income' : 'flexible',
          calibratedAt.slice(0, 10),
          calibratedAt,
          calMonth,
          accountId,
          '账户余额校准差额计入未分类',
          body.note ?? null,
          `cal_tx_${accountId}_${calibratedAt}`,
        ]
      );
    }
  });

  return c.json({
    ok: true,
    bookBalanceCents: target.currentBalanceCents,
    actualBalanceCents: body.actualBalanceCents,
    diffCents,
    calibratedAt,
  });
});
