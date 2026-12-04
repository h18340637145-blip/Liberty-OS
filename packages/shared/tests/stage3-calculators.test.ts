import { describe, expect, it } from 'vitest';
import {
  ConfirmImportJobSchema,
  CreateTransactionSchema,
  computeProjectMetrics,
  computeWeekly168Summary,
  evaluateProactiveAlerts,
  evaluateProjectGovernance,
  evaluateTwoWeekSleepAndOvertime,
  validateDailyTimeBlocks,
} from '../src/index';

describe('Stage 3 & v1.4 Shared Calculators and Schemas', () => {
  it('accepts optional projectId on CreateTransactionSchema and row mappings on ConfirmImportJobSchema', () => {
    const txParsed = CreateTransactionSchema.safeParse({
      idempotencyKey: 'tx_proj_1',
      direction: 'expense',
      txKind: 'regular',
      amountCents: 100_00,
      categoryCode: 'startup',
      subCategoryName: 'SaaS 与工具',
      occurredOn: '2026-12-04',
      accountId: 'acc_1',
      title: '购买云服务',
      projectId: 'proj_alpha',
    });
    expect(txParsed.success).toBe(true);

    const impParsed = ConfirmImportJobSchema.safeParse({
      selectedRowIds: ['impr_1', 'impr_2'],
      paymentMethodAccountMap: { 招商银行储蓄卡: 'acc_cmb' },
      rowOverrides: {
        impr_2: { accountId: 'acc_cash', categoryCode: 'dining', subCategoryName: '聚餐' },
      },
      deductFromLumpSum: true,
    });
    expect(impParsed.success).toBe(true);
  });

  it('computes PRD §7 project net profit, ROI, hourly rate, and excludes unconfirmed template time drafts', () => {
    // PRD §7 exact case: income ¥3,000, cost ¥1,000, confirmed 20h -> net ¥2,000, ROI 200%, ¥100/h
    const res = computeProjectMetrics({
      projectId: 'proj_1',
      flows: [
        {
          id: 'tx_inc_1',
          projectId: 'proj_1',
          direction: 'income',
          txKind: 'regular',
          categoryCode: 'side_income',
          amountCents: 3000_00,
        },
        // Duplicate id must be deduplicated
        {
          id: 'tx_inc_1',
          projectId: 'proj_1',
          direction: 'income',
          txKind: 'regular',
          categoryCode: 'side_income',
          amountCents: 3000_00,
        },
        {
          id: 'tx_cost_1',
          projectId: 'proj_1',
          direction: 'expense',
          txKind: 'regular',
          categoryCode: 'startup',
          amountCents: 800_00,
        },
        {
          id: 'tx_adv_1',
          projectId: 'proj_1',
          direction: 'expense',
          txKind: 'advance_out',
          categoryCode: 'adv_supplies',
          amountCents: 500_00,
          convertedExpenseCents: 200_00, // only converted personal portion counts as cost
        },
      ],
      timeBlocks: [
        { id: 'tb_1', projectId: 'proj_1', durationMinutes: 1200, isConfirmed: true, source: 'manual' }, // 20 hours
        { id: 'tb_draft', projectId: 'proj_1', durationMinutes: 600, isConfirmed: false, source: 'template_draft' }, // MUST NOT COUNT
      ],
    });

    expect(res.totalIncomeCents).toBe(3000_00);
    expect(res.totalCostCents).toBe(1000_00);
    expect(res.totalConfirmedMinutes).toBe(1200);
    expect(res.netProfitCents).toBe(2000_00);
    expect(res.roiPercent).toBe(200);
    expect(res.hourlyRateCents).toBe(100_00);
    expect(res.costEmptyLabel).toBeNull();
    expect(res.hoursEmptyLabel).toBeNull();
  });

  it('guards zero cost base and zero confirmed hours on personal projects', () => {
    const emptyRes = computeProjectMetrics({
      projectId: 'proj_zero',
      flows: [],
      timeBlocks: [],
    });
    expect(emptyRes.roiPercent).toBeNull();
    expect(emptyRes.costEmptyLabel).toBe('暂无成本基数');
    expect(emptyRes.hourlyRateCents).toBeNull();
    expect(emptyRes.hoursEmptyLabel).toBe('待记录工时');
  });

  it('enforces WIP limit (default 2) and 30-day stale detection on personal projects', () => {
    const gov = evaluateProjectGovernance({
      today: '2026-12-04',
      wipLimit: 2,
      staleDays: 30,
      projects: [
        { id: 'p1', name: 'A', status: 'validating', lastActiveOn: '2026-12-01', createdAt: '2026-11-20' },
        { id: 'p2', name: 'B', status: 'running', lastActiveOn: '2026-10-25', createdAt: '2026-10-01' },
        { id: 'p3', name: 'C', status: 'running', lastActiveOn: null, createdAt: '2026-10-15' },
      ],
    });

    expect(gov.activeWipCount).toBe(3);
    expect(gov.isWipExceeded).toBe(true);
    expect(gov.staleProjectIds).toEqual(['p2', 'p3']);
  });

  it('validates 24-hour cap and overlapping intervals on daily time blocks', () => {
    const over24 = validateDailyTimeBlocks([
      { category: 'sleep', durationMinutes: 600 },
      { category: 'work_commute', durationMinutes: 900 },
    ]);
    expect(over24.valid).toBe(false);
    if (!over24.valid) {
      expect(over24.code).toBe('DAILY_EXCEEDS_24H');
    }

    const overlap = validateDailyTimeBlocks([
      { category: 'work_commute', startMinute: 540, endMinute: 720, durationMinutes: 180 },
      { category: 'autonomous', subType: 'study', startMinute: 700, endMinute: 760, durationMinutes: 60 },
    ]);
    expect(overlap.valid).toBe(false);
    if (!overlap.valid) {
      expect(overlap.code).toBe('TIME_BLOCK_OVERLAP');
    }

    const ok = validateDailyTimeBlocks([
      { category: 'sleep', startMinute: 0, endMinute: 450, durationMinutes: 450 },
      { category: 'work_commute', startMinute: 540, endMinute: 1080, durationMinutes: 540 },
    ]);
    expect(ok.valid).toBe(true);
  });

  it('computes 168-hour weekly summary (30h autonomous -> 17.9%) and isolates unconfirmed drafts', () => {
    const summary = computeWeekly168Summary({
      weekStart: '2026-11-30',
      weekEnd: '2026-12-06',
      targetAutonomousHours: 35,
      blocks: [
        {
          id: 'b1',
          recordDate: '2026-11-30',
          category: 'autonomous',
          subType: 'project',
          projectId: 'proj_1',
          durationMinutes: 1800, // 30 hours confirmed
          isConfirmed: true,
        },
        {
          id: 'b2',
          recordDate: '2026-12-01',
          category: 'sleep',
          durationMinutes: 3150, // 52.5 hours confirmed
          isConfirmed: true,
        },
        {
          id: 'b_unconfirmed',
          recordDate: '2026-12-02',
          category: 'autonomous',
          subType: 'study',
          durationMinutes: 600,
          isConfirmed: false, // template draft: must enter unrecorded, NOT autonomous
        },
      ],
    });

    expect(summary.confirmedAutonomousHours).toBe(30);
    expect(summary.autonomousSharePercent).toBe(17.9);
    expect(summary.gapToTargetHours).toBe(-5);
    expect(summary.unrecordedMinutes).toBe(10_080 - 1800 - 3150);
  });

  it('detects consecutive two-week low sleep (< 6.5h) and overtime squeeze from confirmed logs only', () => {
    const check = evaluateTwoWeekSleepAndOvertime({
      sleepAlertHours: 6.5,
      workdayPlannedWorkMinutes: 540,
      week1Range: { start: '2026-11-16', end: '2026-11-22' },
      week2Range: { start: '2026-11-23', end: '2026-11-29' },
      healthLogs: [
        { recordDate: '2026-11-17', sleepHours: 6.0, isConfirmed: true },
        { recordDate: '2026-11-18', sleepHours: 6.2, isConfirmed: true },
        { recordDate: '2026-11-24', sleepHours: 5.8, isConfirmed: true },
        { recordDate: '2026-11-25', sleepHours: 6.0, isConfirmed: true },
      ],
      timeBlocks: [
        { recordDate: '2026-11-18', category: 'work_commute', durationMinutes: 660, isConfirmed: true, isOvertime: true },
        { recordDate: '2026-11-26', category: 'work_commute', durationMinutes: 630, isConfirmed: true, isOvertime: false },
      ],
    });

    expect(check.consecutiveLowSleep).toBe(true);
    expect(check.consecutiveOvertimeSqueeze).toBe(true);
    expect(check.aiEvidenceLines.length).toBeGreaterThanOrEqual(2);
  });

  it('evaluates PRD §10 proactive alerts with annual rollover protection bucket and subscription cancellation revocation', () => {
    const alerts = evaluateProactiveAlerts({
      userId: 'u_1',
      ledgerId: 'led_1',
      today: '2026-12-04',
      yearMonth: '2026-12',
      renewalAdvanceDays: 3,
      runwayWarnMonths: 6.0,
      runwayMonths: 4.2,
      lumpSumPendingCalibration: true,
      pendingFamilyTransferCount: 1,
      pendingFamilyApprovalCount: 0,
      subscriptions: [
        {
          id: 'sub_active',
          name: '云服务器续费',
          amountCents: 99_00,
          status: 'active',
          nextRenewalDate: '2026-12-06', // within 3 days
        },
        {
          id: 'sub_cancelled',
          name: '已退订会员',
          amountCents: 30_00,
          status: 'cancelled',
          nextRenewalDate: '2026-12-05',
        },
      ],
      existingActiveSubAlertRefs: [
        { notificationId: 'n_old', sourceRefId: 'sub_cancelled', dedupeKey: 'sub_renew:sub_cancelled:2026-12-05' },
      ],
      buckets: [
        {
          code: 'essential',
          name: '基础必要生活',
          monthSpentCents: 4200_00,
          monthBudgetCents: 3960_00, // overspent monthly
          yearCumulativeSpentCents: 4200_00,
          yearRolloverBudgetCents: 47520_00,
        },
        {
          code: 'protection',
          name: '保障与防风险',
          monthSpentCents: 3800_00, // > monthly 440, MUST NOT alert because < annual 5280!
          monthBudgetCents: 440_00,
          yearCumulativeSpentCents: 3800_00,
          yearRolloverBudgetCents: 5280_00,
        },
      ],
    });

    const keys = alerts.candidates.map((c) => c.dedupeKey);
    expect(keys).toContain('sub_renew:sub_active:2026-12-06');
    expect(keys).toContain('bucket_over:led_1:2026-12:essential');
    // Protection bucket MUST NOT trigger false monthly overspend alert!
    expect(keys.some((k) => k.includes('protection'))).toBe(false);
    expect(keys).toContain('runway_low:u_1:2026-12');
    expect(keys).toContain('lump_calib:led_1:2026-12');
    expect(keys).toContain('family_todo:u_1:2026-12:1:0');
    expect(alerts.revokeNotificationIds).toEqual(['n_old']);
  });
});
