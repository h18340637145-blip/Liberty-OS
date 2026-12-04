export type GoalLevel = 'five_year' | 'annual' | 'quarterly' | 'monthly';
export type GoalMetricType =
  | 'total_savings_stock'
  | 'period_net_savings'
  | 'income_target'
  | 'qualitative_milestone';

export interface GoalNodeInput {
  id: string;
  parentGoalId: string | null;
  level: GoalLevel;
  scope: 'personal' | 'family';
  title: string;
  metricType: GoalMetricType;
  targetCents: number | null;
  quantifyByAmount?: boolean;
  periodKey: string; // e.g. '2026-2030', '2026', '2026-Q1', '2026-08'
  startDate: string; // 'YYYY-MM-DD'
  endDate: string; // 'YYYY-MM-DD'
  status: 'active' | 'completed' | 'archived';
}

export type GoalDailyMarkStatus = 'achieved' | 'missed';
export type GoalCalendarInputStatus = 'achieved' | 'missed' | 'unmarked';

export interface GoalDailyMarkInput {
  goalId: string;
  markDate: string; // 'YYYY-MM-DD'
  status: GoalDailyMarkStatus;
}

export interface GoalCalendarProgressSummary {
  state: 'ready' | 'pending_monthly_breakdown';
  plannedDays: number;
  achievedDays: number;
  missedDays: number;
  unmarkedDays: number;
  progressPercent: number | null;
  emptyLabel: string | null;
  descendantMonthlyGoalCount: number;
}

export interface GoalAmountProgressSummary {
  metricType: Exclude<GoalMetricType, 'qualitative_milestone'>;
  currentCents: number;
  targetCents: number;
  progressPercent: number;
  countedTxIds: string[];
}

export interface GoalTreeNodeWithProgress {
  goalId: string;
  quantifyByAmount: boolean;
  calendarProgress: GoalCalendarProgressSummary;
  amountProgress: GoalAmountProgressSummary | null;
  childAnnualSummaries?: Array<{
    id: string;
    title: string;
    periodKey: string;
    state: 'ready' | 'pending_monthly_breakdown';
    plannedDays: number;
    achievedDays: number;
    progressPercent: number | null;
  }>;
}

export interface GoalActionItem {
  id: string;
  goalId: string;
  status: 'todo' | 'done' | 'skipped';
}

export interface GoalFlowRecord {
  id: string;
  direction: 'income' | 'expense' | 'self_transfer';
  txKind: 'regular' | 'refund' | 'advance_out' | 'reimbursement_in' | 'family_transfer' | 'calibration_diff';
  amountCents: number;
  convertedExpenseCents?: number;
  occurredOn: string; // 'YYYY-MM-DD'
  budgetMonth: string; // 'YYYY-MM'
  bonusPeriod?: string | null; // 'YYYY-Q1' | 'YYYY'
  scope: 'personal' | 'family';
  /** True when a family joint bill was paid out of the current user's personal account */
  paidByCurrentUser?: boolean;
  /** For confirmed family_transfer: +1 if current user is payer (net family share outflow), -1 if recipient */
  familyInternalSign?: -1 | 0 | 1;
}

const EXPECTED_PARENT_LEVEL: Record<GoalLevel, GoalLevel | null> = {
  five_year: null,
  annual: 'five_year',
  quarterly: 'annual',
  monthly: 'quarterly',
};

/**
 * PRD §3 自上而下层级与起止时间范围约束：
 * - 五年目标可独立创建；
 * - 年度目标须归属五年目标（或允许直接作为顶层年度目标但若有上级须为 five_year）；
 * - 季度与月度目标必须先保存上级目标，且起止时间严格落在所属上级（及年度）目标范围内。
 */
export function validateGoalHierarchyAndBounds(params: {
  level: GoalLevel;
  startDate: string;
  endDate: string;
  parentGoal?: Pick<GoalNodeInput, 'id' | 'level' | 'startDate' | 'endDate'> | null;
}): { valid: true } | { valid: false; code: string; message: string } {
  if (params.endDate < params.startDate) {
    return { valid: false, code: 'GOAL_INVALID_DATE_RANGE', message: '目标结束日期不能早于开始日期' };
  }

  if (params.level === 'five_year') {
    if (params.parentGoal) {
      return { valid: false, code: 'FIVE_YEAR_NO_PARENT', message: '五年顶层目标不可挂载于其他目标之下' };
    }
    return { valid: true };
  }

  if (params.level === 'annual') {
    if (params.parentGoal && params.parentGoal.level !== 'five_year') {
      return { valid: false, code: 'ANNUAL_PARENT_MUST_BE_FIVE_YEAR', message: '年度目标仅可挂载在五年目标下' };
    }
    if (
      params.parentGoal &&
      (params.startDate < params.parentGoal.startDate || params.endDate > params.parentGoal.endDate)
    ) {
      return {
        valid: false,
        code: 'GOAL_OUTSIDE_PARENT_RANGE',
        message: `年度目标起止时间须落在五年目标区间（${params.parentGoal.startDate} ~ ${params.parentGoal.endDate}）内`,
      };
    }
    return { valid: true };
  }

  if (!params.parentGoal) {
    return {
      valid: false,
      code: 'PARENT_GOAL_REQUIRED',
      message: '请先保存上级目标后再拆解季度或月度子目标',
    };
  }

  if (params.level === 'quarterly' && params.parentGoal.level !== 'annual') {
    return { valid: false, code: 'QUARTERLY_PARENT_MUST_BE_ANNUAL', message: '季度目标须挂载在已保存的年度目标下' };
  }

  if (params.level === 'monthly') {
    if (params.startDate.slice(0, 7) !== params.endDate.slice(0, 7)) {
      return {
        valid: false,
        code: 'MONTHLY_GOAL_CROSS_MONTH',
        message: '月度目标的起止日期须落在同一个自然月内',
      };
    }
    if (!['quarterly', 'annual'].includes(params.parentGoal.level)) {
      return {
        valid: false,
        code: 'MONTHLY_PARENT_INVALID',
        message: '月度目标须挂载在已保存的季度或年度目标下',
      };
    }
  }

  if (params.startDate < params.parentGoal.startDate || params.endDate > params.parentGoal.endDate) {
    return {
      valid: false,
      code: 'GOAL_OUTSIDE_PARENT_RANGE',
      message: `子目标起止时间须严格落在上级目标区间（${params.parentGoal.startDate} ~ ${params.parentGoal.endDate}）内`,
    };
  }

  return { valid: true };
}

export function validateGoalAmountQuantification(params: {
  quantifyByAmount: boolean;
  metricType?: GoalMetricType | null;
  targetCents?: number | null;
}): { valid: true } | { valid: false; code: string; message: string } {
  if (!params.quantifyByAmount) {
    return { valid: true };
  }
  if (!params.metricType || params.metricType === 'qualitative_milestone') {
    return {
      valid: false,
      code: 'GOAL_METRIC_REQUIRED',
      message: '开启用金额量化后，请选择有效的金额统计口径',
    };
  }
  if (params.targetCents === null || params.targetCents === undefined || params.targetCents <= 0) {
    return {
      valid: false,
      code: 'GOAL_AMOUNT_REQUIRED',
      message: '开启用金额量化后，目标金额必须大于 0',
    };
  }
  return { valid: true };
}

function parseStrictIsoDateUtc(isoDate: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const parts = isoDate.split('-').map(Number);
  const year = parts[0]!;
  const month = parts[1]!;
  const day = parts[2]!;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Enumerates every calendar date (inclusive) between startDate and endDate using pure UTC stepping.
 */
export function enumerateIsoDates(startDate: string, endDate: string): string[] {
  const start = parseStrictIsoDateUtc(startDate);
  const end = parseStrictIsoDateUtc(endDate);
  if (!start || !end || end.getTime() < start.getTime()) return [];

  const result: string[] = [];
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    result.push(formatIsoDateUtc(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

/**
 * Computes exact first and last calendar date of a YYYY-MM month (handles 28/29/30/31 accurately).
 */
export function getMonthRangeIso(yearMonth: string): {
  startDate: string;
  endDate: string;
  daysInMonth: number;
} {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${yearMonth}-01`,
    endDate: `${yearMonth}-${String(lastDay).padStart(2, '0')}`,
    daysInMonth: lastDay,
  };
}

/**
 * PRD §19: Daily calendar mark can only be saved for dates within [startDate, endDate] and <= today.
 */
export function validateGoalCalendarMarkDate(params: {
  markDate: string;
  startDate: string;
  endDate: string;
  today: string;
}): { valid: true } | { valid: false; code: string; message: string } {
  if (!parseStrictIsoDateUtc(params.markDate)) {
    return { valid: false, code: 'INVALID_MARK_DATE', message: `日期格式无效：${params.markDate}` };
  }
  if (params.markDate < params.startDate || params.markDate > params.endDate) {
    return {
      valid: false,
      code: 'MARK_DATE_OUT_OF_GOAL_RANGE',
      message: `日期 ${params.markDate} 不在月度目标起止范围（${params.startDate} ~ ${params.endDate}）内`,
    };
  }
  if (params.markDate > params.today) {
    return {
      valid: false,
      code: 'MARK_DATE_IN_FUTURE',
      message: `未来日期（${params.markDate}）不可提前标记达成或未达成`,
    };
  }
  return { valid: true };
}

function bonusMatchesGoalPeriod(
  bonusPeriod: string,
  goal: Pick<GoalNodeInput, 'level' | 'periodKey' | 'startDate' | 'endDate'>
): boolean {
  const year = goal.startDate.slice(0, 4);
  if (goal.level === 'annual') {
    return bonusPeriod === goal.periodKey || bonusPeriod.startsWith(`${year}-Q`) || bonusPeriod === year;
  }
  if (goal.level === 'quarterly') {
    return bonusPeriod === goal.periodKey;
  }
  if (goal.level === 'five_year') {
    const bonusYear = bonusPeriod.slice(0, 4);
    return bonusYear >= goal.startDate.slice(0, 4) && bonusYear <= goal.endDate.slice(0, 4);
  }
  return false;
}

/**
 * PRD §3 双口径储蓄与收入防重核定：
 * - total_savings_stock：纳入储蓄统计账户当前余额总和（本人互转总额变化 ¥0）；
 * - period_net_savings：周期内已确认对外净收支（本人互转、校准差额计 ¥0；个人口径含已确认家庭内部净分摊，家庭口径内部转账相抵）；
 * - income_target：按源流水唯一 id 去重汇总，含奖金归属期的奖金计入对应季度与年度目标；
 * - qualitative_milestone：按关联行动完成率统计。
 */
export function computeGoalProgress(params: {
  goal: GoalNodeInput;
  confirmedSavingsStockCents: number;
  flows: readonly GoalFlowRecord[];
  actions?: readonly GoalActionItem[];
}): {
  currentCents: number | null;
  targetCents: number | null;
  progressPercent: number;
  completedActions: number;
  totalActions: number;
  countedTxIds: string[];
} {
  const { goal } = params;
  const goalActions = (params.actions ?? []).filter((a) => a.goalId === goal.id);
  const completedActions = goalActions.filter((a) => a.status === 'done').length;

  if (goal.metricType === 'qualitative_milestone') {
    const pct =
      goal.status === 'completed'
        ? 100
        : goalActions.length > 0
          ? Math.min(100, Math.round((completedActions / goalActions.length) * 100))
          : 0;
    return {
      currentCents: null,
      targetCents: null,
      progressPercent: pct,
      completedActions,
      totalActions: goalActions.length,
      countedTxIds: [],
    };
  }

  if (goal.metricType === 'total_savings_stock') {
    const cur = params.confirmedSavingsStockCents;
    const tgt = goal.targetCents ?? 0;
    const pct = tgt > 0 ? Math.min(100, Math.max(0, Math.round((cur / tgt) * 100))) : 0;
    return {
      currentCents: cur,
      targetCents: goal.targetCents,
      progressPercent: pct,
      completedActions,
      totalActions: goalActions.length,
      countedTxIds: [],
    };
  }

  const seenIds = new Set<string>();
  let accCents = 0;

  if (goal.metricType === 'income_target') {
    for (const tx of params.flows) {
      if (seenIds.has(tx.id)) continue;
      if (tx.direction !== 'income' || tx.txKind !== 'regular') continue;
      if (goal.scope === 'personal' && tx.scope !== 'personal' && !tx.paidByCurrentUser) continue;

      const inDateRange = tx.occurredOn >= goal.startDate && tx.occurredOn <= goal.endDate;
      const matched = tx.bonusPeriod
        ? bonusMatchesGoalPeriod(tx.bonusPeriod, goal)
        : inDateRange;

      if (matched) {
        seenIds.add(tx.id);
        accCents += tx.amountCents;
      }
    }
  } else if (goal.metricType === 'period_net_savings') {
    for (const tx of params.flows) {
      if (seenIds.has(tx.id)) continue;
      if (tx.occurredOn < goal.startDate || tx.occurredOn > goal.endDate) continue;
      if (tx.direction === 'self_transfer' || tx.txKind === 'calibration_diff') continue;

      if (tx.txKind === 'family_transfer') {
        if (goal.scope === 'family') {
          // 家庭口径下内部转账相抵 ¥0
          continue;
        }
        if (tx.familyInternalSign === 1) {
          seenIds.add(tx.id);
          accCents -= tx.amountCents;
        } else if (tx.familyInternalSign === -1) {
          seenIds.add(tx.id);
          accCents += tx.amountCents;
        }
        continue;
      }

      if (goal.scope === 'personal' && tx.scope !== 'personal' && !tx.paidByCurrentUser) continue;

      if (tx.txKind === 'regular' && tx.direction === 'income') {
        seenIds.add(tx.id);
        accCents += tx.amountCents;
      } else if (tx.txKind === 'regular' && tx.direction === 'expense') {
        seenIds.add(tx.id);
        accCents -= tx.amountCents;
      } else if (tx.txKind === 'refund') {
        seenIds.add(tx.id);
        accCents += tx.amountCents;
      } else if (tx.txKind === 'advance_out' && (tx.convertedExpenseCents ?? 0) > 0) {
        seenIds.add(tx.id);
        accCents -= tx.convertedExpenseCents ?? 0;
      }
    }
  }

  const tgt = goal.targetCents ?? 0;
  const pct = tgt > 0 ? Math.min(100, Math.max(0, Math.round((accCents / tgt) * 100))) : 0;

  return {
    currentCents: accCents,
    targetCents: goal.targetCents,
    progressPercent: pct,
    completedActions,
    totalActions: goalActions.length,
    countedTxIds: Array.from(seenIds),
  };
}

/**
 * PRD §3 & §19 目标树月度日历并集去重进度 + 独立金额量化进度计算：
 * - 月度目标：按该月度目标起止范围内所有计划自然日（含未到达日期）作分母，标 achieved 的自然日数作分子；
 * - 季度/年度/五年目标：收集下属全部月度目标的有效自然日并集作为分母，至少一项月度目标标 achieved 的不同自然日并集作为分子（同日多目标只计 1 天，严禁取百分比算术平均）；无有效月度计划时返回 pending_monthly_breakdown（「待拆解月度目标」）；
 * - 金额量化进度仅在 quantifyByAmount === true 且 targetCents > 0 时独立核算，与日历进度互不干扰。
 */
export function computeGoalTreeWithCalendar(params: {
  goals: readonly GoalNodeInput[];
  dailyMarks: readonly GoalDailyMarkInput[];
  confirmedSavingsStockCents: number;
  flows: readonly GoalFlowRecord[];
}): GoalTreeNodeWithProgress[] {
  const childrenByParent = new Map<string, GoalNodeInput[]>();
  for (const g of params.goals) {
    if (g.parentGoalId) {
      const list = childrenByParent.get(g.parentGoalId) ?? [];
      list.push(g);
      childrenByParent.set(g.parentGoalId, list);
    }
  }

  const marksByGoal = new Map<string, GoalDailyMarkInput[]>();
  for (const m of params.dailyMarks) {
    const list = marksByGoal.get(m.goalId) ?? [];
    list.push(m);
    marksByGoal.set(m.goalId, list);
  }

  // Precompute per-monthly-goal planned/achieved/missed date sets (clipped strictly to [startDate, endDate])
  const monthlySets = new Map<
    string,
    {
      planned: Set<string>;
      achieved: Set<string>;
      missed: Set<string>;
    }
  >();

  for (const g of params.goals) {
    if (g.level !== 'monthly') continue;
    const plannedList = enumerateIsoDates(g.startDate, g.endDate);
    const planned = new Set<string>(plannedList);
    const achieved = new Set<string>();
    const missed = new Set<string>();
    for (const m of marksByGoal.get(g.id) ?? []) {
      if (!planned.has(m.markDate)) continue;
      if (m.status === 'achieved') {
        achieved.add(m.markDate);
      } else if (m.status === 'missed') {
        missed.add(m.markDate);
      }
    }
    // Defensive: if duplicate inputs ever contain both achieved and missed, achieved wins
    for (const d of achieved) {
      missed.delete(d);
    }
    monthlySets.set(g.id, { planned, achieved, missed });
  }

  function collectDescendantMonthlyGoals(root: GoalNodeInput): GoalNodeInput[] {
    if (root.level === 'monthly') return [root];
    const result: GoalNodeInput[] = [];
    const stack = [...(childrenByParent.get(root.id) ?? [])];
    const visited = new Set<string>([root.id]);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      if (cur.status === 'archived' && root.status !== 'archived') continue;
      if (cur.level === 'monthly') {
        result.push(cur);
      }
      const nextChildren = childrenByParent.get(cur.id);
      if (nextChildren) {
        for (const ch of nextChildren) {
          stack.push(ch);
        }
      }
    }
    return result;
  }

  const calendarByGoalId = new Map<string, GoalCalendarProgressSummary>();

  for (const g of params.goals) {
    const monthlyDescendants = collectDescendantMonthlyGoals(g);
    const unionPlanned = new Set<string>();
    const unionAchieved = new Set<string>();
    const unionMissedRaw = new Set<string>();

    for (const mg of monthlyDescendants) {
      const sets = monthlySets.get(mg.id);
      if (!sets) continue;
      for (const d of sets.planned) unionPlanned.add(d);
      for (const d of sets.achieved) unionAchieved.add(d);
      for (const d of sets.missed) unionMissedRaw.add(d);
    }

    // A date with at least one achieved monthly goal is achieved; missed only counts dates not achieved
    for (const d of unionAchieved) {
      unionMissedRaw.delete(d);
    }

    const plannedDays = unionPlanned.size;
    const achievedDays = unionAchieved.size;
    const missedDays = unionMissedRaw.size;
    const unmarkedDays = Math.max(0, plannedDays - achievedDays - missedDays);

    if (plannedDays === 0) {
      calendarByGoalId.set(g.id, {
        state: 'pending_monthly_breakdown',
        plannedDays: 0,
        achievedDays: 0,
        missedDays: 0,
        unmarkedDays: 0,
        progressPercent: null,
        emptyLabel: '待拆解月度目标',
        descendantMonthlyGoalCount: monthlyDescendants.length,
      });
    } else {
      calendarByGoalId.set(g.id, {
        state: 'ready',
        plannedDays,
        achievedDays,
        missedDays,
        unmarkedDays,
        progressPercent: Math.min(100, Math.max(0, Math.round((achievedDays / plannedDays) * 100))),
        emptyLabel: null,
        descendantMonthlyGoalCount: monthlyDescendants.length,
      });
    }
  }

  return params.goals.map((g) => {
    const calendarProgress = calendarByGoalId.get(g.id)!;
    const quantifyByAmount = Boolean(g.quantifyByAmount);
    let amountProgress: GoalAmountProgressSummary | null = null;

    if (quantifyByAmount && g.metricType !== 'qualitative_milestone' && (g.targetCents ?? 0) > 0) {
      const prog = computeGoalProgress({
        goal: g,
        confirmedSavingsStockCents: params.confirmedSavingsStockCents,
        flows: params.flows,
      });
      amountProgress = {
        metricType: g.metricType,
        currentCents: prog.currentCents ?? 0,
        targetCents: g.targetCents!,
        progressPercent: prog.progressPercent,
        countedTxIds: prog.countedTxIds,
      };
    }

    let childAnnualSummaries: GoalTreeNodeWithProgress['childAnnualSummaries'];
    if (g.level === 'five_year') {
      const annualChildren = (childrenByParent.get(g.id) ?? []).filter((ch) => ch.level === 'annual');
      childAnnualSummaries = annualChildren.map((ann) => {
        const annCal = calendarByGoalId.get(ann.id)!;
        return {
          id: ann.id,
          title: ann.title,
          periodKey: ann.periodKey,
          state: annCal.state,
          plannedDays: annCal.plannedDays,
          achievedDays: annCal.achievedDays,
          progressPercent: annCal.progressPercent,
        };
      });
    }

    return {
      goalId: g.id,
      quantifyByAmount,
      calendarProgress,
      amountProgress,
      ...(childAnnualSummaries ? { childAnnualSummaries } : {}),
    };
  });
}

export { EXPECTED_PARENT_LEVEL };
