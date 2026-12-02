import { describe, expect, it } from 'vitest';
import {
  buildPairFingerprint,
  computeAdvanceSettlementUpdate,
  computeBucketNetExpenseCents,
  computeFamilyMonthlyOverview,
  computeGoalProgress,
  evaluateAiReviewGate,
  simulateFutureAssets,
  validateGoalHierarchyAndBounds,
} from '../src/index';

describe('Stage 2 PRD Pure Calculators (S2-01 ~ S2-08)', () => {
  it('S2-01: enforces top-down goal date bounds and deduplicates income/savings across levels', () => {
    // Rejects quarterly goal without saved parent
    const orphanQ = validateGoalHierarchyAndBounds({
      level: 'quarterly',
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      parentGoal: null,
    });
    expect(orphanQ.valid).toBe(false);

    // Rejects quarterly goal exceeding annual goal endDate
    const outOfBoundsQ = validateGoalHierarchyAndBounds({
      level: 'quarterly',
      startDate: '2026-10-01',
      endDate: '2027-01-15',
      parentGoal: { id: 'g_ann', level: 'annual', startDate: '2026-01-01', endDate: '2026-12-31' },
    });
    expect(outOfBoundsQ.valid).toBe(false);

    // Deduplicates duplicate flow IDs & attributes April Q1 bonus to 2026-Q1 and 2026 annual income target
    const flows = [
      {
        id: 'tx_mar_sal',
        direction: 'income' as const,
        txKind: 'regular' as const,
        amountCents: 1_100_000,
        occurredOn: '2026-03-10',
        budgetMonth: '2026-03',
        scope: 'personal' as const,
      },
      // Duplicate reference of same tx id must NOT be counted twice
      {
        id: 'tx_mar_sal',
        direction: 'income' as const,
        txKind: 'regular' as const,
        amountCents: 1_100_000,
        occurredOn: '2026-03-10',
        budgetMonth: '2026-03',
        scope: 'personal' as const,
      },
      // Q1 bonus arriving in April 2026
      {
        id: 'tx_q1_bonus',
        direction: 'income' as const,
        txKind: 'regular' as const,
        amountCents: 200_000,
        occurredOn: '2026-04-15',
        budgetMonth: '2026-04',
        bonusPeriod: '2026-Q1',
        scope: 'personal' as const,
      },
      // Self transfer must contribute ¥0 to period_net_savings
      {
        id: 'tx_self_1',
        direction: 'self_transfer' as const,
        txKind: 'regular' as const,
        amountCents: 500_000,
        occurredOn: '2026-03-12',
        budgetMonth: '2026-03',
        scope: 'personal' as const,
      },
    ];

    const q1Prog = computeGoalProgress({
      goal: {
        id: 'g_q1',
        parentGoalId: 'g_2026',
        level: 'quarterly',
        scope: 'personal',
        title: 'Q1 收入目标',
        metricType: 'income_target',
        targetCents: 2_000_000,
        periodKey: '2026-Q1',
        startDate: '2026-01-01',
        endDate: '2026-03-31',
        status: 'active',
      },
      confirmedSavingsStockCents: 5_000_000,
      flows,
    });
    expect(q1Prog.currentCents).toBe(1_300_000); // ¥11,000 + ¥2,000 Q1 bonus, counted once

    const netSavProg = computeGoalProgress({
      goal: {
        id: 'g_m3',
        parentGoalId: 'g_q1',
        level: 'monthly',
        scope: 'personal',
        title: '3月新增储蓄',
        metricType: 'period_net_savings',
        targetCents: 1_000_000,
        periodKey: '2026-03',
        startDate: '2026-03-01',
        endDate: '2026-03-31',
        status: 'active',
      },
      confirmedSavingsStockCents: 5_000_000,
      flows,
    });
    expect(netSavProg.currentCents).toBe(1_100_000); // self_transfer contributed 0
  });

  it('S2-02 & S2-03: computes cross-month refund offset and advance partial reimbursement + remainder conversion', () => {
    const netNovSpent = computeBucketNetExpenseCents([
      { direction: 'expense', txKind: 'regular', amountCents: 50_000 },
      { direction: 'income', txKind: 'refund', amountCents: 50_000 },
    ]);
    expect(netNovSpent).toBe(0);

    // Advance ¥1,000 -> reimburse ¥700 -> convert remaining ¥300 to personal expense
    const step1 = computeAdvanceSettlementUpdate({
      principalCents: 100_000,
      currentReimbursedCents: 0,
      currentConvertedExpenseCents: 0,
      action: 'reimburse',
      reimburseAmountCents: 70_000,
    });
    expect(step1.nextStatus).toBe('partial');
    expect(step1.nextReimbursedCents).toBe(70_000);

    // Exceeding remaining ¥300 must throw
    expect(() =>
      computeAdvanceSettlementUpdate({
        principalCents: 100_000,
        currentReimbursedCents: 70_000,
        currentConvertedExpenseCents: 0,
        action: 'reimburse',
        reimburseAmountCents: 40_000,
      })
    ).toThrow('REIMBURSE_EXCEEDS_REMAINING');

    const step2 = computeAdvanceSettlementUpdate({
      principalCents: 100_000,
      currentReimbursedCents: 70_000,
      currentConvertedExpenseCents: 0,
      action: 'convert_remainder_to_expense',
    });
    expect(step2.nextStatus).toBe('converted_expense');
    expect(step2.addedConvertedExpenseCents).toBe(30_000);
  });

  it('S2-04: simulates 1..10y asset trajectory with manual exact expense override and unemployment shock', () => {
    const sim = simulateFutureAssets({
      initialReserveCents: 44_000_000, // ¥440,000
      monthlySalaryCents: 1_100_000, // ¥11,000
      annualExtraIncomeCents: 2_000_000, // ¥20,000
      sliderMonthlyExpenseCents: 650_000,
      manualExactMonthlyExpenseCents: 250_000, // ¥2,500 exact override
      years: 2,
      oneOffEvents: [{ id: 'ev1', yearOffset: 2, amountCents: 3_000_000, name: '大额支出' }],
    });
    // Year 1: 12*(11000-2500) + 20000 = 102000 + 20000 = +122,000 -> 562,000
    expect(sim.projections[0]?.endingReserveCents).toBe(56_200_000);
    // Year 2: +122,000 - 30,000 = +92,000 -> 654,000
    expect(sim.finalReserveCents).toBe(65_400_000);

    // Unemployment shock (salary = 0, manual expense exceeding slider max = ¥35,000/mo)
    const shock = simulateFutureAssets({
      initialReserveCents: 30_000_000,
      monthlySalaryCents: 0,
      annualExtraIncomeCents: 0,
      sliderMonthlyExpenseCents: 3_000_000,
      manualExactMonthlyExpenseCents: 3_500_000,
      years: 1,
      oneOffEvents: [],
    });
    expect(shock.finalReserveCents).toBe(-12_000_000);
    expect(shock.firstDeficitYearOffset).toBe(1);
  });

  it('S2-05: enforces effective-month boundary, pending rent guard, and family rent replacement', () => {
    expect(buildPairFingerprint('u_b', 'u_a')).toBe('pair:u_a:u_b');

    const members = [
      {
        userId: 'u_a',
        confirmedSavingsCents: 10_000_000,
        monthlySalaryCents: 1_100_000,
        essentialBudgetCents: 400_000,
        personalRentBudgetCents: 250_000,
        totalExpenseBudgetCents: 650_000,
      },
      {
        userId: 'u_b',
        confirmedSavingsCents: 8_000_000,
        monthlySalaryCents: 1_000_000,
        essentialBudgetCents: 380_000,
        personalRentBudgetCents: 250_000,
        totalExpenseBudgetCents: 600_000,
      },
    ];

    // Before effective month (2026-07 < 2026-08): not merged
    const pre = computeFamilyMonthlyOverview({
      targetMonth: '2026-07',
      effectiveMonth: '2026-08',
      jointRentBudgetCents: 400_000,
      members,
    });
    expect(pre.isEffectiveInTargetMonth).toBe(false);

    // Missing joint rent -> rentPendingConfirm = true, does NOT treat rent as 0
    const pendingRent = computeFamilyMonthlyOverview({
      targetMonth: '2026-08',
      effectiveMonth: '2026-08',
      jointRentBudgetCents: null,
      members,
    });
    expect(pendingRent.rentPendingConfirm).toBe(true);
    expect(pendingRent.familyEstimatedExpenseCents).toBeNull();

    // Confirmed joint rent ¥4,000 replaces (¥2,500 + ¥2,500):
    // Non-rent total expense = (6500 - 2500) + (6000 - 2500) = 4000 + 3500 = 7500; + 4000 joint rent = ¥11,500
    const active = computeFamilyMonthlyOverview({
      targetMonth: '2026-08',
      effectiveMonth: '2026-08',
      jointRentBudgetCents: 400_000,
      members,
    });
    expect(active.rentPendingConfirm).toBe(false);
    expect(active.familyEstimatedExpenseCents).toBe(1_150_000);
    expect(active.familyEstimatedSurplusCents).toBe(950_000); // 21,000 - 11,500 = ¥9,500
  });

  it('S2-08: enforces 7-day distinct natural date hard gate for Liberty AI monthly review', () => {
    const blocked = evaluateAiReviewGate({
      minRecordedDays: 7,
      authorizedScopes: ['finance'],
      recordedDatesByScope: {
        // Same day multiple records count as 1 day -> only 4 distinct days
        finance: ['2026-08-01', '2026-08-01', '2026-08-03', '2026-08-05', '2026-08-08'],
      },
    });
    expect(blocked.gatePassed).toBe(false);
    expect(blocked.recordedDaysByScope.finance).toBe(4);
    expect(blocked.blockedScopes[0]?.gapMessage).toContain('本月仅记录 4 天');

    const passed = evaluateAiReviewGate({
      minRecordedDays: 7,
      authorizedScopes: ['finance'],
      recordedDatesByScope: {
        finance: [
          '2026-08-01',
          '2026-08-02',
          '2026-08-04',
          '2026-08-06',
          '2026-08-09',
          '2026-08-12',
          '2026-08-15',
        ],
      },
    });
    expect(passed.gatePassed).toBe(true);
    expect(passed.recordedDaysByScope.finance).toBe(7);
  });
});
