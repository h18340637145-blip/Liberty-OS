import type { BudgetBucketCode } from '../constants/budget';
import { isBucketOverspent } from './budget';

export type NotificationCategory =
  | 'finance_alert'
  | 'family_collab'
  | 'system_notice'
  | 'custom_reminder';

export interface ProactiveAlertCandidate {
  category: NotificationCategory;
  title: string;
  summary: string;
  metricLabel: string;
  targetRoute: string;
  dedupeKey: string;
  sourceRefId: string | null;
}

export interface ProactiveAlertsEvaluationResult {
  candidates: ProactiveAlertCandidate[];
  revokeNotificationIds: string[];
}

function addDaysIsoUtc(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return isoDate;
  const d = new Date(ms + days * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatYuanText(cents: number): string {
  return `¥${(Math.round(cents) / 100).toFixed(2)}`;
}

/**
 * PRD §10 按考核周期精准生成主动预警与退订/改期自动撤销列表：
 * - 仅对「订阅中」(status='active') 且含下次续费日位于提前天数窗口内的项目生成提醒；已退订或改期后旧提醒立即列入撤销；
 * - 基础必要/弹性/成长对照当月桶额度预警；保障与防风险严格对照全年 12 个月滚存额度预警；
 * - 经济安全周期跌破个人提醒线、月底补录后待校准、家庭待确认收款/待审批申请分别生成唯一 dedupeKey 与一键直达路由。
 */
export function evaluateProactiveAlerts(params: {
  userId: string;
  ledgerId: string;
  today: string; // 'YYYY-MM-DD'
  yearMonth: string; // 'YYYY-MM'
  renewalAdvanceDays: number;
  runwayWarnMonths: number;
  runwayMonths: number | null;
  lumpSumPendingCalibration: boolean;
  pendingFamilyTransferCount: number;
  pendingFamilyApprovalCount: number;
  subscriptions: ReadonlyArray<{
    id: string;
    name: string;
    amountCents: number;
    status: 'active' | 'cancelled';
    nextRenewalDate: string | null;
  }>;
  existingActiveSubAlertRefs?: ReadonlyArray<{
    notificationId: string;
    sourceRefId: string | null;
    dedupeKey: string;
  }>;
  buckets: ReadonlyArray<{
    code: BudgetBucketCode;
    name: string;
    monthSpentCents: number;
    monthBudgetCents: number;
    yearCumulativeSpentCents: number;
    yearRolloverBudgetCents: number;
  }>;
}): ProactiveAlertsEvaluationResult {
  const candidates: ProactiveAlertCandidate[] = [];
  const validSubDedupeKeys = new Set<string>();
  const windowEnd = addDaysIsoUtc(params.today, Math.max(0, Math.round(params.renewalAdvanceDays)));

  // 1. Subscription renewal alerts & revocation tracking
  for (const sub of params.subscriptions) {
    if (sub.status !== 'active' || !sub.nextRenewalDate) continue;
    const due = sub.nextRenewalDate.slice(0, 10);
    const key = `sub_renew:${sub.id}:${due}`;
    validSubDedupeKeys.add(key);

    if (due >= params.today && due <= windowEnd) {
      candidates.push({
        category: 'finance_alert',
        title: `订阅续费临期：${sub.name}`,
        summary: `将于 ${due} 续费，如无需继续使用请及时退订或更新续费日。`,
        metricLabel: formatYuanText(sub.amountCents),
        targetRoute: '/pages/finance/index?tab=import',
        dedupeKey: key,
        sourceRefId: sub.id,
      });
    }
  }

  const revokeNotificationIds: string[] = [];
  const activeSubMap = new Map(params.subscriptions.map((s) => [s.id, s]));
  for (const ref of params.existingActiveSubAlertRefs ?? []) {
    if (!ref.sourceRefId) continue;
    const sub = activeSubMap.get(ref.sourceRefId);
    if (!sub || sub.status !== 'active' || !sub.nextRenewalDate || !validSubDedupeKeys.has(ref.dedupeKey)) {
      revokeNotificationIds.push(ref.notificationId);
    }
  }

  // 2. 5 Budget Buckets (monthly vs protection annual rollover)
  const year = params.yearMonth.slice(0, 4);
  for (const b of params.buckets) {
    if (b.code === 'savings') continue;
    const overspent = isBucketOverspent({
      bucketCode: b.code,
      monthSpentCents: b.monthSpentCents,
      monthBudgetCents: b.monthBudgetCents,
      yearCumulativeSpentCents: b.yearCumulativeSpentCents,
      yearRolloverBudgetCents: b.yearRolloverBudgetCents,
    });
    if (!overspent) continue;

    if (b.code === 'protection') {
      const overCents = b.yearCumulativeSpentCents - b.yearRolloverBudgetCents;
      candidates.push({
        category: 'finance_alert',
        title: `保障与防风险全年额度超支预警`,
        summary: `${year} 年累计支出 ${formatYuanText(b.yearCumulativeSpentCents)}，已超出全年滚存额度 ${formatYuanText(b.yearRolloverBudgetCents)}。`,
        metricLabel: `超支 ${formatYuanText(overCents)}`,
        targetRoute: '/pages/finance/index?tab=budgets',
        dedupeKey: `bucket_over_year:${params.ledgerId}:${year}:protection`,
        sourceRefId: 'protection',
      });
    } else {
      const overCents = b.monthSpentCents - b.monthBudgetCents;
      candidates.push({
        category: 'finance_alert',
        title: `${b.name}当月预算超支预警`,
        summary: `${params.yearMonth} 已用 ${formatYuanText(b.monthSpentCents)}，超出当月额度 ${formatYuanText(b.monthBudgetCents)}。`,
        metricLabel: `超支 ${formatYuanText(overCents)}`,
        targetRoute: '/pages/finance/index?tab=budgets',
        dedupeKey: `bucket_over:${params.ledgerId}:${params.yearMonth}:${b.code}`,
        sourceRefId: b.code,
      });
    }
  }

  // 3. Economic safety runway threshold warning
  if (params.runwayMonths !== null && params.runwayMonths < params.runwayWarnMonths) {
    candidates.push({
      category: 'finance_alert',
      title: '经济安全周期低于个人预警线',
      summary: `当前可用应急储备覆盖 ${params.runwayMonths.toFixed(1)} 个月，低于设定的 ${params.runwayWarnMonths.toFixed(1)} 个月安全线。`,
      metricLabel: `${params.runwayMonths.toFixed(1)} 个月`,
      targetRoute: '/pages/console/index',
      dedupeKey: `runway_low:${params.userId}:${params.yearMonth}`,
      sourceRefId: 'runway',
    });
  }

  // 4. Month-end lump-sum calibration reminder
  if (params.lumpSumPendingCalibration) {
    candidates.push({
      category: 'finance_alert',
      title: `${params.yearMonth} 月底补录后待校准账户余额`,
      summary: '月底补录余款仅计入月报不扣减账户，请核对银行卡实际余额完成校准。',
      metricLabel: '待校准',
      targetRoute: '/pages/finance/index?tab=accounts',
      dedupeKey: `lump_calib:${params.ledgerId}:${params.yearMonth}`,
      sourceRefId: 'lump_sum_calibration',
    });
  }

  // 5. Family collaboration pending transfers / approvals
  const totalFamTodo = params.pendingFamilyTransferCount + params.pendingFamilyApprovalCount;
  if (totalFamTodo > 0) {
    candidates.push({
      category: 'family_collab',
      title: '双人家庭空间有待确认协作事项',
      summary: `含 ${params.pendingFamilyTransferCount} 笔待确认内部收款与 ${params.pendingFamilyApprovalCount} 项待审批共同改账申请。`,
      metricLabel: `${totalFamTodo} 项待办`,
      targetRoute: '/pages/family/index',
      dedupeKey: `family_todo:${params.userId}:${params.yearMonth}:${params.pendingFamilyTransferCount}:${params.pendingFamilyApprovalCount}`,
      sourceRefId: 'family_collab',
    });
  }

  return { candidates, revokeNotificationIds };
}
