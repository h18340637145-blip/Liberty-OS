import { computeAccountCurrentBalanceCents } from '@liberty/shared';
import type { DbQueryExecutor } from '../db/client';

export function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function toIsoDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export async function getLumpSumCalibrationState(
  db: DbQueryExecutor,
  ledgerId: string,
  yearMonth: string
): Promise<{
  supplementMode: 'full' | 'diff';
  inputTotalCents: number;
  lumpSumResidualCents: number;
  lumpSumCalibrationPending: boolean;
}> {
  const lumpRows = await db.query<{
    supplement_mode?: string;
    input_total_cents: number;
    residual_cents: number;
    needs_calibration: boolean;
  }>(
    "SELECT supplement_mode, input_total_cents, residual_cents, needs_calibration FROM public.monthly_lump_sums WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'",
    [ledgerId, yearMonth]
  );
  const lump = lumpRows[0];
  const residualCents = lump ? Number(lump.residual_cents) : 0;
  return {
    supplementMode: lump?.supplement_mode === 'diff' ? 'diff' : 'full',
    inputTotalCents: lump ? Number(lump.input_total_cents) : 0,
    lumpSumResidualCents: residualCents,
    lumpSumCalibrationPending: residualCents > 0 && Boolean(lump?.needs_calibration),
  };
}

export async function loadAccountsWithBalance(db: DbQueryExecutor, ledgerId: string) {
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
    id: string;
    account_id: string;
    counterparty_account_id: string | null;
    direction: 'income' | 'expense' | 'self_transfer';
    amount_cents: number;
    occurred_at: Date | string;
  }>(
    `SELECT DISTINCT id, account_id, counterparty_account_id, direction, amount_cents, occurred_at
     FROM public.transactions
     WHERE ledger_id = $1
        OR account_id IN (SELECT id FROM public.accounts WHERE ledger_id = $1)
        OR counterparty_account_id IN (SELECT id FROM public.accounts WHERE ledger_id = $1)`,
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
