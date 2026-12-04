import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPENSE_CATEGORY_CODE,
  WORK_ADVANCE_CATEGORIES,
  buildPairFingerprint,
  computeAdvanceSettlementUpdate,
  computeBucketNetExpenseCents,
  computeFamilyMonthlyOverview,
  computeGoalProgress,
  computeGoalTreeWithCalendar,
  enumerateIsoDates,
  evaluateAiReviewGate,
  evaluateOriginalPaymentDeletionImpact,
  getMonthRangeIso,
  simulateFutureAssets,
  validateGoalAmountQuantification,
  validateGoalCalendarMarkDate,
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

describe('2026-12-04 PRD Refactor Acceptance Calculators', () => {
  it('verifies default expense category dining and 4 dedicated work-advance categories', () => {
    expect(DEFAULT_EXPENSE_CATEGORY_CODE).toBe('dining');
    expect(WORK_ADVANCE_CATEGORIES.map((c) => c.code)).toEqual([
      'adv_transport',
      'adv_dining',
      'adv_supplies',
      'adv_labor',
    ]);
    expect(WORK_ADVANCE_CATEGORIES.map((c) => c.name)).toEqual(['交通', '餐饮', '用品', '用工']);
  });

  it('validates monthly same-month rule, leap-year month range, and daily mark date bounds', () => {
    expect(getMonthRangeIso('2026-02')).toEqual({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      daysInMonth: 28,
    });
    expect(getMonthRangeIso('2028-02')).toEqual({
      startDate: '2028-02-01',
      endDate: '2028-02-29',
      daysInMonth: 29,
    });

    const crossMonth = validateGoalHierarchyAndBounds({
      level: 'monthly',
      startDate: '2026-01-25',
      endDate: '2026-02-05',
      parentGoal: { id: 'g_q1', level: 'quarterly', startDate: '2026-01-01', endDate: '2026-03-31' },
    });
    expect(crossMonth.valid).toBe(false);
    if (!crossMonth.valid) expect(crossMonth.code).toBe('MONTHLY_GOAL_CROSS_MONTH');

    // Reject future date and out-of-range date
    const futureRes = validateGoalCalendarMarkDate({
      markDate: '2026-01-20',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      today: '2026-01-15',
    });
    expect(futureRes.valid).toBe(false);
    if (!futureRes.valid) expect(futureRes.code).toBe('MARK_DATE_IN_FUTURE');

    const outOfRangeRes = validateGoalCalendarMarkDate({
      markDate: '2026-02-01',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      today: '2026-03-01',
    });
    expect(outOfRangeRes.valid).toBe(false);
    if (!outOfRangeRes.valid) expect(outOfRangeRes.code).toBe('MARK_DATE_OUT_OF_GOAL_RANGE');

    const okRes = validateGoalCalendarMarkDate({
      markDate: '2026-01-15',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      today: '2026-01-15',
    });
    expect(okRes.valid).toBe(true);
  });

  it('computes Q1 + Annual union-day calendar progress (15/59=25% -> 14/59=24%), same-day dedup, and empty state', () => {
    const goals = [
      {
        id: 'g_5y',
        parentGoalId: null,
        level: 'five_year' as const,
        scope: 'personal' as const,
        title: '五年复利计划',
        metricType: 'qualitative_milestone' as const,
        targetCents: null,
        quantifyByAmount: false,
        periodKey: '2026-2030',
        startDate: '2026-01-01',
        endDate: '2030-12-31',
        status: 'active' as const,
      },
      {
        id: 'g_2026',
        parentGoalId: 'g_5y',
        level: 'annual' as const,
        scope: 'personal' as const,
        title: '2026 年度成长',
        metricType: 'qualitative_milestone' as const,
        targetCents: null,
        quantifyByAmount: false,
        periodKey: '2026',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'active' as const,
      },
      {
        id: 'g_2027_empty',
        parentGoalId: 'g_5y',
        level: 'annual' as const,
        scope: 'personal' as const,
        title: '2027 空白年度',
        metricType: 'qualitative_milestone' as const,
        targetCents: null,
        quantifyByAmount: false,
        periodKey: '2027',
        startDate: '2027-01-01',
        endDate: '2027-12-31',
        status: 'active' as const,
      },
      {
        id: 'g_q1',
        parentGoalId: 'g_2026',
        level: 'quarterly' as const,
        scope: 'personal' as const,
        title: '2026 Q1',
        metricType: 'qualitative_milestone' as const,
        targetCents: null,
        quantifyByAmount: false,
        periodKey: '2026-Q1',
        startDate: '2026-01-01',
        endDate: '2026-03-31',
        status: 'active' as const,
      },
      {
        id: 'g_m1',
        parentGoalId: 'g_q1',
        level: 'monthly' as const,
        scope: 'personal' as const,
        title: '1月每日运动',
        metricType: 'qualitative_milestone' as const,
        targetCents: null,
        quantifyByAmount: false,
        periodKey: '2026-01',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        status: 'active' as const,
      },
      {
        id: 'g_m2',
        parentGoalId: 'g_q1',
        level: 'monthly' as const,
        scope: 'personal' as const,
        title: '2月每日运动',
        metricType: 'qualitative_milestone' as const,
        targetCents: null,
        quantifyByAmount: false,
        periodKey: '2026-02',
        startDate: '2026-02-01',
        endDate: '2026-02-28',
        status: 'active' as const,
      },
    ];

    const jan10 = enumerateIsoDates('2026-01-01', '2026-01-10').map((d) => ({
      goalId: 'g_m1',
      markDate: d,
      status: 'achieved' as const,
    }));
    const feb5 = enumerateIsoDates('2026-02-01', '2026-02-05').map((d) => ({
      goalId: 'g_m2',
      markDate: d,
      status: 'achieved' as const,
    }));

    const tree1 = computeGoalTreeWithCalendar({
      goals,
      dailyMarks: [...jan10, ...feb5],
      confirmedSavingsStockCents: 0,
      flows: [],
    });
    const byId1 = new Map(tree1.map((n) => [n.goalId, n]));
    expect(byId1.get('g_q1')?.calendarProgress).toMatchObject({
      state: 'ready',
      plannedDays: 59,
      achievedDays: 15,
      progressPercent: 25,
    });
    expect(byId1.get('g_2026')?.calendarProgress).toMatchObject({
      state: 'ready',
      plannedDays: 59,
      achievedDays: 15,
      progressPercent: 25,
    });
    expect(byId1.get('g_2027_empty')?.calendarProgress).toMatchObject({
      state: 'pending_monthly_breakdown',
      progressPercent: null,
      emptyLabel: '待拆解月度目标',
    });

    // Change 2026-01-10 from achieved -> missed: 14/59 = 24%
    const marksMissed = [
      ...jan10.slice(0, 9),
      { goalId: 'g_m1', markDate: '2026-01-10', status: 'missed' as const },
      ...feb5,
    ];
    const tree2 = computeGoalTreeWithCalendar({
      goals,
      dailyMarks: marksMissed,
      confirmedSavingsStockCents: 0,
      flows: [],
    });
    const q1Missed = tree2.find((n) => n.goalId === 'g_q1')!.calendarProgress;
    expect(q1Missed.achievedDays).toBe(14);
    expect(q1Missed.missedDays).toBe(1);
    expect(q1Missed.progressPercent).toBe(24);

    // Change 2026-01-10 to unmarked (remove row): still 14/59 = 24%, missedDays = 0
    const marksUnmarked = [...jan10.slice(0, 9), ...feb5];
    const tree3 = computeGoalTreeWithCalendar({
      goals,
      dailyMarks: marksUnmarked,
      confirmedSavingsStockCents: 0,
      flows: [],
    });
    const q1Unmarked = tree3.find((n) => n.goalId === 'g_q1')!.calendarProgress;
    expect(q1Unmarked.achievedDays).toBe(14);
    expect(q1Unmarked.missedDays).toBe(0);
    expect(q1Unmarked.progressPercent).toBe(24);

    // Same-day deduplication across 2 Jan monthly goals
    const dedupGoals = [
      goals[3]!, // g_q1
      goals[4]!, // g_m1 (Jan)
      {
        ...goals[4]!,
        id: 'g_m1_b',
        title: '1月早睡',
      },
    ];
    const dedupTree = computeGoalTreeWithCalendar({
      goals: dedupGoals,
      dailyMarks: [
        { goalId: 'g_m1', markDate: '2026-01-05', status: 'achieved' },
        { goalId: 'g_m1_b', markDate: '2026-01-05', status: 'achieved' },
      ],
      confirmedSavingsStockCents: 0,
      flows: [],
    });
    expect(dedupTree.find((n) => n.goalId === 'g_q1')?.calendarProgress).toMatchObject({
      plannedDays: 31,
      achievedDays: 1,
      progressPercent: 3,
    });
    // Unmarking one keeps 01-05 as 1 achieved day
    const dedupTreeAfterUnmark = computeGoalTreeWithCalendar({
      goals: dedupGoals,
      dailyMarks: [{ goalId: 'g_m1_b', markDate: '2026-01-05', status: 'achieved' }],
      confirmedSavingsStockCents: 0,
      flows: [],
    });
    expect(dedupTreeAfterUnmark.find((n) => n.goalId === 'g_q1')?.calendarProgress).toMatchObject({
      plannedDays: 31,
      achievedDays: 1,
      progressPercent: 3,
    });
  });

  it('decouples optional amount quantification switch from calendar progress', () => {
    expect(
      validateGoalAmountQuantification({
        quantifyByAmount: false,
        metricType: 'qualitative_milestone',
        targetCents: null,
      }).valid
    ).toBe(true);
    expect(
      validateGoalAmountQuantification({
        quantifyByAmount: true,
        metricType: 'period_net_savings',
        targetCents: 0,
      }).valid
    ).toBe(false);

    const monthlyGoal = {
      id: 'g_m_amt',
      parentGoalId: null,
      level: 'monthly' as const,
      scope: 'personal' as const,
      title: '1月储蓄与记账',
      metricType: 'period_net_savings' as const,
      targetCents: 100_000, // ¥1,000
      quantifyByAmount: true,
      periodKey: '2026-01',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      status: 'active' as const,
    };
    const flows = [
      {
        id: 'tx_inc',
        direction: 'income' as const,
        txKind: 'regular' as const,
        amountCents: 40_000, // ¥400 -> 40%
        occurredOn: '2026-01-10',
        budgetMonth: '2026-01',
        scope: 'personal' as const,
      },
    ];
    const marks = [{ goalId: 'g_m_amt', markDate: '2026-01-10', status: 'achieved' as const }];

    const enabled = computeGoalTreeWithCalendar({
      goals: [monthlyGoal],
      dailyMarks: marks,
      confirmedSavingsStockCents: 0,
      flows,
    })[0]!;
    expect(enabled.calendarProgress.achievedDays).toBe(1);
    expect(enabled.calendarProgress.progressPercent).toBe(3);
    expect(enabled.amountProgress).toMatchObject({
      currentCents: 40_000,
      targetCents: 100_000,
      progressPercent: 40,
    });

    const disabled = computeGoalTreeWithCalendar({
      goals: [{ ...monthlyGoal, quantifyByAmount: false }],
      dailyMarks: marks,
      confirmedSavingsStockCents: 0,
      flows,
    })[0]!;
    expect(disabled.amountProgress).toBeNull();
    expect(disabled.calendarProgress.achievedDays).toBe(1);
    expect(disabled.calendarProgress.progressPercent).toBe(3);
  });

  it('evaluates original payment deletion impact (baseline, lump-sum, and historical refund guard)', () => {
    const afterBaseline = evaluateOriginalPaymentDeletionImpact({
      direction: 'expense',
      txKind: 'regular',
      amountCents: 10_000,
      occurredAt: '2026-11-20T10:00:00Z',
      budgetMonth: '2026-11',
      deductedLumpSumCents: 2_000,
      hasHistoricalRefund: false,
      account: { pendingInitial: false, baselineAt: '2026-11-01T00:00:00Z' },
    });
    expect(afterBaseline.blocked).toBe(false);
    expect(afterBaseline.accountBalanceImpact).toBe('restored_after_baseline');
    expect(afterBaseline.accountBalanceDeltaCents).toBe(10_000);
    expect(afterBaseline.restoresLumpSumResidualCents).toBe(2_000);

    const beforeBaseline = evaluateOriginalPaymentDeletionImpact({
      direction: 'expense',
      txKind: 'regular',
      amountCents: 10_000,
      occurredAt: '2026-10-15T10:00:00Z',
      budgetMonth: '2026-10',
      hasHistoricalRefund: false,
      account: { pendingInitial: false, baselineAt: '2026-11-01T00:00:00Z' },
    });
    expect(beforeBaseline.accountBalanceImpact).toBe('retained_calibration_baseline');
    expect(beforeBaseline.accountBalanceDeltaCents).toBe(0);

    const blockedByRefund = evaluateOriginalPaymentDeletionImpact({
      direction: 'expense',
      txKind: 'regular',
      amountCents: 10_000,
      occurredAt: '2026-11-20T10:00:00Z',
      budgetMonth: '2026-11',
      hasHistoricalRefund: true,
      account: { pendingInitial: false, baselineAt: '2026-11-01T00:00:00Z' },
    });
    expect(blockedByRefund.blocked).toBe(true);
    expect(blockedByRefund.blockCode).toBe('HISTORICAL_REFUND_ALREADY_APPLIED');
  });
});
