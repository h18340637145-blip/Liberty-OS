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

export type TransactionKind =
  | 'regular'
  | 'refund'
  | 'advance_out'
  | 'reimbursement_in'
  | 'family_transfer'
  | 'calibration_diff';

export interface BucketExpenseCalcRow {
  direction: 'income' | 'expense' | 'self_transfer';
  txKind?: TransactionKind;
  amountCents: number;
  convertedExpenseCents?: number;
}

/**
 * PRD §4 跨月退款与垫付转本人消费对预算桶支出的净额计算：
 * - 普通消费 (direction='expense' & txKind='regular' 或 calibration_diff)：+amountCents
 * - 垫付转本人消费 (txKind='advance_out' & convertedExpenseCents > 0)：+convertedExpenseCents（不重复扣现金流）
 * - 关联原消费归属月的退款 (txKind='refund')：-amountCents（最低冲减至 0）
 */
export function computeBucketNetExpenseCents(rows: readonly BucketExpenseCalcRow[]): number {
  let grossExpense = 0;
  let refundOffset = 0;

  for (const r of rows) {
    const kind = r.txKind ?? 'regular';
    if (kind === 'refund') {
      refundOffset += r.amountCents;
    } else if (kind === 'advance_out') {
      if ((r.convertedExpenseCents ?? 0) > 0) {
        grossExpense += r.convertedExpenseCents ?? 0;
      }
    } else if (r.direction === 'expense' && (kind === 'regular' || kind === 'calibration_diff')) {
      grossExpense += r.amountCents;
    }
  }

  return Math.max(0, grossExpense - refundOffset);
}

/**
 * PRD §4 垫付报销与剩余转本人消费核定（防止超本金报销或重复调整现金流）
 */
export function computeAdvanceSettlementUpdate(params: {
  principalCents: number;
  currentReimbursedCents: number;
  currentConvertedExpenseCents: number;
  action: 'reimburse' | 'convert_remainder_to_expense';
  reimburseAmountCents?: number;
}): {
  nextReimbursedCents: number;
  nextConvertedExpenseCents: number;
  addedConvertedExpenseCents: number;
  nextStatus: 'pending' | 'partial' | 'settled' | 'converted_expense';
} {
  const remaining = params.principalCents - params.currentReimbursedCents - params.currentConvertedExpenseCents;
  if (remaining <= 0) {
    throw new Error('ADVANCE_ALREADY_SETTLED');
  }

  if (params.action === 'convert_remainder_to_expense') {
    const nextConverted = params.currentConvertedExpenseCents + remaining;
    return {
      nextReimbursedCents: params.currentReimbursedCents,
      nextConvertedExpenseCents: nextConverted,
      addedConvertedExpenseCents: remaining,
      nextStatus: 'converted_expense',
    };
  }

  const reimb = Math.round(params.reimburseAmountCents ?? 0);
  if (reimb <= 0) {
    throw new Error('INVALID_REIMBURSE_AMOUNT');
  }
  if (reimb > remaining) {
    throw new Error('REIMBURSE_EXCEEDS_REMAINING');
  }

  const nextReimbursed = params.currentReimbursedCents + reimb;
  const nextRemaining = params.principalCents - nextReimbursed - params.currentConvertedExpenseCents;
  return {
    nextReimbursedCents: nextReimbursed,
    nextConvertedExpenseCents: params.currentConvertedExpenseCents,
    addedConvertedExpenseCents: 0,
    nextStatus: nextRemaining === 0 ? 'settled' : 'partial',
  };
}
