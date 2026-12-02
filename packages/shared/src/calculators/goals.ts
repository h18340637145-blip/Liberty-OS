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
  periodKey: string; // e.g. '2026-2030', '2026', '2026-Q1', '2026-08'
  startDate: string; // 'YYYY-MM-DD'
  endDate: string; // 'YYYY-MM-DD'
  status: 'active' | 'completed' | 'archived';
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

  if (params.level === 'monthly' && !['quarterly', 'annual'].includes(params.parentGoal.level)) {
    return {
      valid: false,
      code: 'MONTHLY_PARENT_INVALID',
      message: '月度目标须挂载在已保存的季度或年度目标下',
    };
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

export { EXPECTED_PARENT_LEVEL };
