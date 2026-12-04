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

export type OriginalPaymentBalanceImpact =
  | 'restored_after_baseline'
  | 'retained_calibration_baseline'
  | 'pending_initial_account'
  | 'no_balance_change';

export interface OriginalPaymentDeletionImpact {
  blocked: boolean;
  blockCode: 'HISTORICAL_REFUND_ALREADY_APPLIED' | null;
  blockMessage: string | null;
  budgetMonth: string;
  restoresBudgetSpentCents: number;
  restoresLumpSumResidualCents: number;
  accountBalanceImpact: OriginalPaymentBalanceImpact;
  accountBalanceDeltaCents: number;
  summaryMessage: string;
}

/**
 * PRD §4 原付款删除规则（替代原跨月全额退款独立入口）：
 * - 已关联历史跨月退款（tx_kind = 'refund'）的原付款，禁止重复删除冲减；
 * - 删除原付款仅回退原发生月逐笔支出与预算已用额，不在退款当月产生收入；
 * - 原付款晚于账户最近余额基准时间时恢复资金账户余额；早于或等于已确认校准基准时保留校准基准；
 * - 若该笔原付款曾从当月月底补录余款扣减，删除后同步恢复对应补录余款。
 */
export function evaluateOriginalPaymentDeletionImpact(params: {
  direction: 'income' | 'expense' | 'self_transfer';
  txKind: TransactionKind;
  amountCents: number;
  occurredAt: string;
  budgetMonth: string;
  deductedLumpSumCents?: number;
  hasHistoricalRefund: boolean;
  account: Pick<AccountSnapshot, 'pendingInitial' | 'baselineAt'> | null;
}): OriginalPaymentDeletionImpact {
  const deductedLumpSum = Math.max(0, Math.round(params.deductedLumpSumCents ?? 0));

  if (params.hasHistoricalRefund) {
    return {
      blocked: true,
      blockCode: 'HISTORICAL_REFUND_ALREADY_APPLIED',
      blockMessage: '该笔原付款已关联历史跨月退款记录，为防止预算与账面余额重复冲减，不可直接删除原付款。',
      budgetMonth: params.budgetMonth,
      restoresBudgetSpentCents: 0,
      restoresLumpSumResidualCents: 0,
      accountBalanceImpact: 'no_balance_change',
      accountBalanceDeltaCents: 0,
      summaryMessage: '已关联历史退款记录，系统已阻断重复删除冲减。',
    };
  }

  const restoresBudgetSpentCents =
    params.direction === 'expense' && params.txKind === 'regular' ? params.amountCents : 0;

  let accountBalanceImpact: OriginalPaymentBalanceImpact = 'no_balance_change';
  let accountBalanceDeltaCents = 0;

  if (!params.account || params.account.pendingInitial) {
    accountBalanceImpact = 'pending_initial_account';
    accountBalanceDeltaCents = 0;
  } else {
    const baselineMs =
      params.account.baselineAt === null ? null : toComparableEpochMs(params.account.baselineAt);
    const txMs = toComparableEpochMs(params.occurredAt);
    const isAfterBaseline = baselineMs === null ? true : txMs > baselineMs;

    if (!isAfterBaseline) {
      accountBalanceImpact = 'retained_calibration_baseline';
      accountBalanceDeltaCents = 0;
    } else {
      accountBalanceImpact = 'restored_after_baseline';
      if (params.direction === 'expense') {
        accountBalanceDeltaCents = params.amountCents;
      } else if (params.direction === 'income') {
        accountBalanceDeltaCents = -params.amountCents;
      } else {
        accountBalanceDeltaCents = params.amountCents;
      }
    }
  }

  const parts: string[] = [];
  if (restoresBudgetSpentCents > 0) {
    parts.push(`回退 ${params.budgetMonth} 月逐笔支出与预算已用额，且不在其他月份新增收入`);
  }
  if (deductedLumpSum > 0) {
    parts.push(`恢复 ${params.budgetMonth} 月底补录余款 ¥${(deductedLumpSum / 100).toFixed(2)}`);
  }
  if (accountBalanceImpact === 'restored_after_baseline') {
    parts.push(
      params.direction === 'expense'
        ? '该笔付款晚于余额基准，删除后将恢复对应资金账户余额'
        : params.direction === 'income'
          ? '该笔收入晚于余额基准，删除后将扣回对应资金账户余额'
          : '该笔互转晚于余额基准，删除后将撤销两账户转出与转入变动'
    );
  } else if (accountBalanceImpact === 'retained_calibration_baseline') {
    parts.push('该笔流水早于或等于账户最近余额校准基准，删除后保留已确认校准余额不变');
  } else if (accountBalanceImpact === 'pending_initial_account') {
    parts.push('关联账户处于待补期初状态，删除后不会影响已确认储蓄汇总');
  }

  return {
    blocked: false,
    blockCode: null,
    blockMessage: null,
    budgetMonth: params.budgetMonth,
    restoresBudgetSpentCents,
    restoresLumpSumResidualCents: deductedLumpSum,
    accountBalanceImpact,
    accountBalanceDeltaCents,
    summaryMessage: parts.join('；') || '删除后将移除该笔流水。',
  };
}
