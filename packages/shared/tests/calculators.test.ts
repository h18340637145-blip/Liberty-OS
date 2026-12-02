import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUDGET_BUCKETS,
  DEFAULT_EXPENSE_CATEGORIES,
  allocateRemainingToSavings,
  bpToPercent,
  computeAccountCurrentBalanceCents,
  computeAmortizedNecessaryMonthlyCents,
  computeBudgetAllocation,
  computeMonthEndSupplement,
  computeMonthlyLumpSumResidual,
  computeRunway,
  computeTotalSavingsCents,
  deductFromLumpSumResidual,
  isBucketOverspent,
  resolveEffectiveSalaryCents,
  reverseCalculateRatioBpFromAmount,
} from '../src/index';

describe('Stage 1 PRD Pure Calculators (C-01 ~ C-06)', () => {
  it('defines exact 10 standard expense categories without cat scene', () => {
    expect(DEFAULT_EXPENSE_CATEGORIES).toHaveLength(10);
    expect(DEFAULT_EXPENSE_CATEGORIES.some((c) => c.code === 'cat')).toBe(false);
    expect(DEFAULT_EXPENSE_CATEGORIES.find((c) => c.code === 'insurance')?.subCategories).toEqual(['本人', '长辈']);
  });
  it('C-01: computes ¥11,000 5-bucket allocation and 2-decimal reverse ratio', () => {
    const summary = computeBudgetAllocation(
      1_100_000, // ¥11,000 in cents
      DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }))
    );

    expect(summary.isOverAllocated).toBe(false);
    expect(summary.totalRatioBp).toBe(10_000);
    expect(summary.expenseBudgetCents).toBe(665_500); // ¥6,655
    expect(summary.savingsTargetCents).toBe(434_500); // ¥4,345
    expect(summary.estimatedSurplusCents).toBe(434_500); // ¥4,345
    expect(summary.unallocatedCents).toBe(0);

    const protection = summary.buckets.find((b) => b.code === 'protection');
    expect(protection?.monthlyAmountCents).toBe(44_000); // ¥440/mo
    expect(protection?.annualRolloverCents).toBe(528_000); // ¥5,280/yr

    // Reverse calculate ¥4,000 against ¥11,000 -> 36.36% (3636 bp)
    const bp = reverseCalculateRatioBpFromAmount(1_100_000, 400_000);
    expect(bp).toBe(3636);
    expect(bpToPercent(bp)).toBe(36.36);

    // Over 100% check
    const over = computeBudgetAllocation(1_100_000, [
      { code: 'essential', ratioBp: 5000 },
      { code: 'flexible', ratioBp: 3000 },
      { code: 'protection', ratioBp: 1000 },
      { code: 'growth', ratioBp: 1000 },
      { code: 'savings', ratioBp: 500 },
    ]);
    expect(over.isOverAllocated).toBe(true);

    // Remaining to savings
    const rebalanced = allocateRemainingToSavings([
      { code: 'essential', ratioBp: 3600 },
      { code: 'flexible', ratioBp: 1700 },
      { code: 'protection', ratioBp: 400 },
      { code: 'growth', ratioBp: 350 },
      { code: 'savings', ratioBp: 0 },
    ]);
    expect(rebalanced.find((r) => r.code === 'savings')?.ratioBp).toBe(3950);
  });

  it('C-02: resolves salary effective month without mutating prior months', () => {
    const history = [
      { effectiveMonth: '2026-01', netSalaryCents: 1_000_000 },
      { effectiveMonth: '2026-07', netSalaryCents: 1_100_000 },
    ];
    expect(resolveEffectiveSalaryCents('2026-06', history)).toBe(1_000_000);
    expect(resolveEffectiveSalaryCents('2026-07', history)).toBe(1_100_000);
    expect(resolveEffectiveSalaryCents('2026-11', history)).toBe(1_100_000);
  });

  it('C-03: excludes pending_initial accounts from savings until calibrated', () => {
    const accounts = [
      { id: 'a1', pendingInitial: false, includeInSavings: true, includeInRunway: true, baselineBalanceCents: 1_500_000, baselineAt: '2026-11-01', currentBalanceCents: 1_500_000 },
      { id: 'a2', pendingInitial: false, includeInSavings: true, includeInRunway: true, baselineBalanceCents: 500_000, baselineAt: '2026-11-01', currentBalanceCents: 500_000 },
      { id: 'a3', pendingInitial: true, includeInSavings: true, includeInRunway: false, baselineBalanceCents: 0, baselineAt: null, currentBalanceCents: -32_000 },
    ];
    const before = computeTotalSavingsCents(accounts);
    expect(before.totalSavingsCents).toBe(2_000_000); // ¥20,000
    expect(before.pendingInitialCount).toBe(1);

    accounts[2] = { ...accounts[2]!, pendingInitial: false, baselineBalanceCents: 200_000, currentBalanceCents: 200_000 };
    const after = computeTotalSavingsCents(accounts);
    expect(after.totalSavingsCents).toBe(2_200_000); // ¥22,000
    expect(after.pendingInitialCount).toBe(0);
  });

  it('C-04: verifies shoe ¥500 + lump sum ¥3,000 + calibrate ¥7,000 + backfill meal ¥100', () => {
    const bank = {
      id: 'bank-1',
      pendingInitial: false,
      includeInSavings: true,
      includeInRunway: true,
      baselineBalanceCents: 1_000_000, // ¥10,000
      baselineAt: '2026-03-01T00:00:00Z',
    };
    const afterShoe = computeAccountCurrentBalanceCents(bank, [
      { accountId: 'bank-1', direction: 'expense', amountCents: 50_000, occurredAt: '2026-03-10T12:00:00Z' },
    ]);
    expect(afterShoe).toBe(950_000); // ¥9,500

    const lump = computeMonthlyLumpSumResidual(300_000, 50_000);
    expect(lump.residualCents).toBe(250_000); // ¥2,500
    expect(lump.reportTotalCents).toBe(300_000); // ¥3,000

    // Calibrate bank to ¥7,000 on 2026-03-31, then backfill a pre-calibration meal of ¥100 inside lump sum
    const calibratedBank = {
      ...bank,
      baselineBalanceCents: 700_000,
      baselineAt: '2026-03-31T20:00:00Z',
    };
    const newResidual = deductFromLumpSumResidual(lump.residualCents, 10_000);
    expect(newResidual).toBe(240_000); // ¥2,400
    const newItemized = 50_000 + 10_000; // ¥600
    expect(newItemized + newResidual).toBe(300_000); // Monthly report still ¥3,000

    const balanceAfterHistoricalBackfill = computeAccountCurrentBalanceCents(calibratedBank, [
      { accountId: 'bank-1', direction: 'expense', amountCents: 50_000, occurredAt: '2026-03-10T12:00:00Z' },
      { accountId: 'bank-1', direction: 'expense', amountCents: 10_000, occurredAt: '2026-03-15T12:00:00Z' },
    ]);
    expect(balanceAfterHistoricalBackfill).toBe(700_000); // Bank balance still ¥7,000!
  });

  it('C-06: amortizes annual insurance ¥1,200 to ¥100/mo for runway and prevents single-month false overspend', () => {
    const amortized = computeAmortizedNecessaryMonthlyCents([
      { amountCents: 120_000, cycle: 'yearly' }, // ¥1,200/yr -> ¥100/mo
      { amountCents: 410_000, cycle: 'monthly' }, // ¥4,100/mo
    ]);
    expect(amortized).toBe(420_000); // ¥4,200/mo

    const runway = computeRunway({
      accounts: [
        { id: 'a1', pendingInitial: false, includeInSavings: true, includeInRunway: true, baselineBalanceCents: 9_000_000, baselineAt: '2026-11-01', currentBalanceCents: 9_000_000 },
      ],
      periodicNecessaryItems: [{ amountCents: 120_000, cycle: 'yearly' }],
      confirmedMonthlyNecessaryCents: 420_000,
    });
    expect(runway.status).toBe('ready');
    expect(runway.runwayMonths).toBe(21.4);

    // Paying ¥1,200 insurance in Nov against ¥440 monthly accrual / ¥5,280 annual rollover -> NOT overspent
    expect(
      isBucketOverspent({
        bucketCode: 'protection',
        monthSpentCents: 120_000,
        monthBudgetCents: 44_000,
        yearCumulativeSpentCents: 120_000,
        yearRolloverBudgetCents: 528_000,
      })
    ).toBe(false);

    // Auto-derives necessary living baseline from essential monthly budget + periodic subscriptions without manual input
    const autoRunway = computeRunway({
      accounts: [
        { id: 'a1', pendingInitial: false, includeInSavings: true, includeInRunway: true, baselineBalanceCents: 9_000_000, baselineAt: '2026-11-01', currentBalanceCents: 9_000_000 },
      ],
      periodicNecessaryItems: [{ amountCents: 120_000, cycle: 'yearly' }], // +¥100/mo
      confirmedMonthlyNecessaryCents: null,
      essentialMonthlyBudgetCents: 396_000, // ¥3,960/mo -> effective ¥4,060/mo
    });
    expect(autoRunway.status).toBe('ready');
    expect(autoRunway.confirmedMonthlyNecessaryCents).toBe(406_000);
    expect(autoRunway.runwayMonths).toBe(22.2);
  });

  it('C-04b: supports equivalent full (¥3,000) and diff (¥1,000) month-end budget supplements over ¥2,000 itemized', () => {
    const fullMode = computeMonthEndSupplement({
      mode: 'full',
      amountCents: 300_000,
      itemizedExpenseCents: 200_000,
    });
    expect(fullMode.residualCents).toBe(100_000);
    expect(fullMode.reportTotalCents).toBe(300_000);
    expect(fullMode.needsCalibrationHint).toBe(true);

    const diffMode = computeMonthEndSupplement({
      mode: 'diff',
      amountCents: 100_000,
      itemizedExpenseCents: 200_000,
    });
    expect(diffMode.residualCents).toBe(100_000);
    expect(diffMode.reportTotalCents).toBe(300_000);
    expect(diffMode.inputTotalCents).toBe(300_000);
    expect(diffMode.needsCalibrationHint).toBe(true);

    expect(() =>
      computeMonthEndSupplement({
        mode: 'full',
        amountCents: 180_000,
        itemizedExpenseCents: 200_000,
      })
    ).toThrow('LUMP_SUM_BELOW_ITEMIZED');
  });
});
