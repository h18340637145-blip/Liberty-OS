export interface AccountSnapshot {
  id: string;
  pendingInitial: boolean;
  includeInSavings: boolean;
  includeInRunway: boolean;
  baselineBalanceCents: number;
  baselineAt: string | null; // ISO timestamp or 'YYYY-MM-DD'
}

export interface LedgerTransactionDelta {
  accountId: string;
  counterpartyAccountId?: string | null;
  direction: 'income' | 'expense' | 'self_transfer';
  amountCents: number;
  occurredAt: string; // ISO timestamp or 'YYYY-MM-DD'
}

export interface PeriodicNecessaryItem {
  amountCents: number;
  cycle: 'monthly' | 'quarterly' | 'yearly';
}

export interface RunwayResult {
  status: 'ready' | 'pending';
  availableReserveCents: number;
  suggestedMonthlyNecessaryCents: number;
  confirmedMonthlyNecessaryCents: number | null;
  runwayMonths: number | null; // rounded to 1 decimal
  missingItems: string[];
}

function toComparableEpochMs(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Current account balance = baseline_balance_cents + SUM(confirmed net cashflows AFTER baseline_at).
 * Flows at or before baseline_at are already reflected in the baseline balance.
 */
export function computeAccountCurrentBalanceCents(
  account: AccountSnapshot,
  transactions: readonly LedgerTransactionDelta[]
): number {
  let netAfterBaseline = 0;
  const baselineMs = account.baselineAt === null ? null : toComparableEpochMs(account.baselineAt);
  for (const tx of transactions) {
    const afterBaseline =
      baselineMs === null ? true : toComparableEpochMs(tx.occurredAt) > baselineMs;
    if (!afterBaseline) continue;

    if (tx.direction === 'income' && tx.accountId === account.id) {
      netAfterBaseline += tx.amountCents;
    } else if (tx.direction === 'expense' && tx.accountId === account.id) {
      netAfterBaseline -= tx.amountCents;
    } else if (tx.direction === 'self_transfer') {
      if (tx.accountId === account.id) netAfterBaseline -= tx.amountCents;
      if (tx.counterpartyAccountId === account.id) netAfterBaseline += tx.amountCents;
    }
  }
  return account.baselineBalanceCents + netAfterBaseline;
}

export function computeTotalSavingsCents(
  accounts: readonly (AccountSnapshot & { currentBalanceCents: number })[]
): { totalSavingsCents: number; pendingInitialCount: number } {
  let totalSavingsCents = 0;
  let pendingInitialCount = 0;
  for (const acc of accounts) {
    if (acc.pendingInitial) {
      pendingInitialCount += 1;
      continue;
    }
    if (acc.includeInSavings) {
      totalSavingsCents += acc.currentBalanceCents;
    }
  }
  return { totalSavingsCents, pendingInitialCount };
}

export function computeAmortizedNecessaryMonthlyCents(items: readonly PeriodicNecessaryItem[]): number {
  let total = 0;
  for (const item of items) {
    if (item.cycle === 'monthly') total += item.amountCents;
    else if (item.cycle === 'quarterly') total += Math.round(item.amountCents / 3);
    else if (item.cycle === 'yearly') total += Math.round(item.amountCents / 12);
  }
  return total;
}

export function computeRunway(params: {
  accounts: readonly (AccountSnapshot & { currentBalanceCents: number })[];
  periodicNecessaryItems: readonly PeriodicNecessaryItem[];
  confirmedMonthlyNecessaryCents: number | null;
  essentialMonthlyBudgetCents?: number | null;
}): RunwayResult {
  const eligibleRunwayAccounts = params.accounts.filter((a) => a.includeInRunway && !a.pendingInitial);
  const availableReserveCents = eligibleRunwayAccounts.reduce((s, a) => s + a.currentBalanceCents, 0);
  const suggestedMonthlyNecessaryCents = computeAmortizedNecessaryMonthlyCents(params.periodicNecessaryItems);

  const autoDerivedNecessaryCents =
    (params.essentialMonthlyBudgetCents && params.essentialMonthlyBudgetCents > 0
      ? params.essentialMonthlyBudgetCents
      : 0) + suggestedMonthlyNecessaryCents;

  const effectiveMonthlyNecessaryCents =
    params.confirmedMonthlyNecessaryCents && params.confirmedMonthlyNecessaryCents > 0
      ? params.confirmedMonthlyNecessaryCents
      : autoDerivedNecessaryCents > 0
        ? autoDerivedNecessaryCents
        : null;

  const missingItems: string[] = [];
  if (eligibleRunwayAccounts.length === 0) {
    missingItems.push('可用储备账户待确认或待补期初');
  }
  if (effectiveMonthlyNecessaryCents === null || effectiveMonthlyNecessaryCents <= 0) {
    missingItems.push('基础必要生活月预算待设置');
  }

  if (missingItems.length > 0 || !effectiveMonthlyNecessaryCents) {
    return {
      status: 'pending',
      availableReserveCents,
      suggestedMonthlyNecessaryCents,
      confirmedMonthlyNecessaryCents: effectiveMonthlyNecessaryCents,
      runwayMonths: null,
      missingItems,
    };
  }

  const runwayMonths = Number((availableReserveCents / effectiveMonthlyNecessaryCents).toFixed(1));
  return {
    status: 'ready',
    availableReserveCents,
    suggestedMonthlyNecessaryCents,
    confirmedMonthlyNecessaryCents: effectiveMonthlyNecessaryCents,
    runwayMonths,
    missingItems: [],
  };
}

/**
 * Dual-mode month-end budget supplement calculation:
 * - mode === 'full': user enters full monthly total spend (e.g. ¥3,000 when itemized is ¥2,000 -> residual ¥1,000, report ¥3,000).
 *   Throws LUMP_SUM_BELOW_ITEMIZED if amountCents < itemizedExpenseCents.
 * - mode === 'diff': user directly enters unrecorded difference (e.g. ¥1,000 when itemized is ¥2,000 -> residual ¥1,000, report ¥3,000).
 *   Throws LUMP_DIFF_NEGATIVE if amountCents < 0.
 */
export function computeMonthEndSupplement(params: {
  mode: 'full' | 'diff';
  amountCents: number;
  itemizedExpenseCents: number;
}): {
  mode: 'full' | 'diff';
  inputTotalCents: number;
  residualCents: number;
  reportTotalCents: number;
  needsCalibrationHint: boolean;
} {
  if (params.mode === 'diff') {
    if (params.amountCents < 0) {
      throw new Error('LUMP_DIFF_NEGATIVE');
    }
    const residualCents = params.amountCents;
    const reportTotalCents = params.itemizedExpenseCents + residualCents;
    return {
      mode: 'diff',
      inputTotalCents: reportTotalCents,
      residualCents,
      reportTotalCents,
      needsCalibrationHint: residualCents > 0,
    };
  }

  if (params.amountCents < params.itemizedExpenseCents) {
    throw new Error('LUMP_SUM_BELOW_ITEMIZED');
  }
  const residualCents = params.amountCents - params.itemizedExpenseCents;
  return {
    mode: 'full',
    inputTotalCents: params.amountCents,
    residualCents,
    reportTotalCents: params.itemizedExpenseCents + residualCents,
    needsCalibrationHint: residualCents > 0,
  };
}

/**
 * Monthly lump-sum supplement calculation (full-amount shorthand):
 * residual = inputTotalCents - itemizedExpenseCents.
 * Throws if inputTotalCents < itemizedExpenseCents.
 */
export function computeMonthlyLumpSumResidual(
  inputTotalCents: number,
  itemizedExpenseCents: number
): { residualCents: number; reportTotalCents: number; needsCalibrationHint: true } {
  const res = computeMonthEndSupplement({
    mode: 'full',
    amountCents: inputTotalCents,
    itemizedExpenseCents,
  });
  return {
    residualCents: res.residualCents,
    reportTotalCents: res.reportTotalCents,
    needsCalibrationHint: true,
  };
}

/**
 * Deducts a newly backfilled itemized expense from existing monthly lump-sum residual
 * when user chooses "已包含在月度补录里".
 */
export function deductFromLumpSumResidual(
  currentResidualCents: number,
  newItemCents: number
): number {
  if (newItemCents <= 0) return currentResidualCents;
  if (currentResidualCents < newItemCents) {
    throw new Error('LUMP_SUM_RESIDUAL_INSUFFICIENT');
  }
  return currentResidualCents - newItemCents;
}
