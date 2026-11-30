import { type BudgetBucketCode, DEFAULT_BUDGET_BUCKETS } from '../constants/budget';

export interface BucketRatioInput {
  code: BudgetBucketCode;
  ratioBp: number; // integer basis points, 0..10000
}

export interface ComputedBucketAllocation {
  code: BudgetBucketCode;
  name: string;
  ratioBp: number;
  ratioPercent: number;
  monthlyAmountCents: number;
  annualRolloverCents: number;
  isSavings: boolean;
}

export interface BudgetAllocationSummary {
  salaryCents: number;
  buckets: ComputedBucketAllocation[];
  totalRatioBp: number;
  expenseBudgetCents: number;
  savingsTargetCents: number;
  estimatedSurplusCents: number;
  unallocatedCents: number;
  isOverAllocated: boolean;
}

export interface SalaryHistoryPoint {
  effectiveMonth: string; // 'YYYY-MM'
  netSalaryCents: number;
}

export function percentToBp(percent: number): number {
  return Math.round(percent * 100);
}

export function bpToPercent(bp: number): number {
  return Number((bp / 100).toFixed(2));
}

export function calculateMonthlyBucketAmountCents(salaryCents: number, ratioBp: number): number {
  if (salaryCents <= 0 || ratioBp <= 0) return 0;
  return Math.round((salaryCents * ratioBp) / 10_000);
}

/**
 * Directly entering a target monthly amount (in cents) back-calculates ratio in 2-decimal precision (basis points).
 */
export function reverseCalculateRatioBpFromAmount(salaryCents: number, targetAmountCents: number): number {
  if (salaryCents <= 0) {
    throw new Error('SALARY_REQUIRED_FOR_REVERSE_RATIO');
  }
  if (targetAmountCents <= 0) return 0;
  return Math.round((targetAmountCents * 10_000) / salaryCents);
}

/**
 * Assigns remaining ratio (10000 - sum of 4 expense buckets) to the savings bucket.
 */
export function allocateRemainingToSavings(inputs: readonly BucketRatioInput[]): BucketRatioInput[] {
  const expenseSumBp = inputs
    .filter((i) => i.code !== 'savings')
    .reduce((acc, cur) => acc + Math.max(0, Math.round(cur.ratioBp)), 0);
  const remainingBp = Math.max(0, 10_000 - expenseSumBp);
  return inputs.map((item) =>
    item.code === 'savings' ? { ...item, ratioBp: remainingBp } : { ...item, ratioBp: Math.round(item.ratioBp) }
  );
}

export function computeBudgetAllocation(
  salaryCents: number,
  inputs: readonly BucketRatioInput[]
): BudgetAllocationSummary {
  const safeSalary = Math.max(0, Math.round(salaryCents));
  const defMap = new Map(DEFAULT_BUDGET_BUCKETS.map((d) => [d.code, d]));

  let totalRatioBp = 0;
  let expenseBudgetCents = 0;
  let savingsTargetCents = 0;

  const buckets: ComputedBucketAllocation[] = inputs.map((input) => {
    const def = defMap.get(input.code);
    const ratioBp = Math.max(0, Math.round(input.ratioBp));
    totalRatioBp += ratioBp;
    const monthlyAmountCents = calculateMonthlyBucketAmountCents(safeSalary, ratioBp);
    const isSavings = def ? def.isSavings : input.code === 'savings';
    if (isSavings) {
      savingsTargetCents += monthlyAmountCents;
    } else {
      expenseBudgetCents += monthlyAmountCents;
    }
    return {
      code: input.code,
      name: def ? def.name : input.code,
      ratioBp,
      ratioPercent: bpToPercent(ratioBp),
      monthlyAmountCents,
      annualRolloverCents: monthlyAmountCents * 12,
      isSavings,
    };
  });

  const estimatedSurplusCents = safeSalary - expenseBudgetCents;
  const unallocatedCents = safeSalary - expenseBudgetCents - savingsTargetCents;

  return {
    salaryCents: safeSalary,
    buckets,
    totalRatioBp,
    expenseBudgetCents,
    savingsTargetCents,
    estimatedSurplusCents,
    unallocatedCents,
    isOverAllocated: totalRatioBp > 10_000,
  };
}

/**
 * Resolves the effective salary for a target 'YYYY-MM' without retroactively mutating earlier months.
 */
export function resolveEffectiveSalaryCents(
  targetMonth: string,
  history: readonly SalaryHistoryPoint[]
): number | null {
  if (history.length === 0) return null;
  const sorted = [...history].sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
  let matched: number | null = null;
  for (const point of sorted) {
    if (point.effectiveMonth <= targetMonth) {
      matched = point.netSalaryCents;
    }
  }
  return matched;
}

/**
 * Determines whether a bucket has exceeded its applicable budget threshold:
 * - protection: evaluated strictly against full-year rollover sum (12 months) to prevent false alarms on annual insurance
 * - others: evaluated against current month budget
 */
export function isBucketOverspent(params: {
  bucketCode: BudgetBucketCode;
  monthSpentCents: number;
  monthBudgetCents: number;
  yearCumulativeSpentCents: number;
  yearRolloverBudgetCents: number;
}): boolean {
  if (params.bucketCode === 'savings') return false;
  if (params.bucketCode === 'protection') {
    return params.yearRolloverBudgetCents > 0 && params.yearCumulativeSpentCents > params.yearRolloverBudgetCents;
  }
  return params.monthBudgetCents > 0 && params.monthSpentCents > params.monthBudgetCents;
}
