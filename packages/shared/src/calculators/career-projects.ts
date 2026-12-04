export type PersonalProjectStatus = 'ideation' | 'validating' | 'running' | 'paused' | 'archived';

export interface ProjectFlowInput {
  id: string;
  projectId: string | null | undefined;
  direction: 'income' | 'expense' | 'self_transfer';
  txKind: 'regular' | 'refund' | 'advance_out' | 'reimbursement_in' | 'family_transfer' | 'calibration_diff';
  categoryCode: string;
  amountCents: number;
  convertedExpenseCents?: number;
}

export interface ProjectTimeBlockInput {
  id: string;
  projectId: string | null | undefined;
  durationMinutes: number;
  isConfirmed: boolean;
  source?: 'template_draft' | 'manual' | 'voice';
}

export interface ProjectMetricsResult {
  projectId: string;
  totalIncomeCents: number;
  totalCostCents: number;
  totalConfirmedMinutes: number;
  totalConfirmedHours: number;
  netProfitCents: number;
  roiPercent: number | null;
  hourlyRateCents: number | null;
  costEmptyLabel: string | null;
  hoursEmptyLabel: string | null;
  countedTxIds: string[];
  countedTimeBlockIds: string[];
}

/**
 * PRD §7 项目经营指标计算与空基数保护：
 * - 自动去重汇总关联该 projectId 的已确认「个人创业/个人提升」支出（含垫付转本人消费差额）与副业收入；
 * - 工时仅统计 isConfirmed === true 的实际时段（未确认模板草稿严禁计入工时）；
 * - 净收益 = 累计收入 - 累计成本；
 * - 成本为 0 时显示「暂无成本基数」（roiPercent = null）；工时为 0 时显示「待记录工时」（hourlyRateCents = null）。
 */
export function computeProjectMetrics(params: {
  projectId: string;
  flows: readonly ProjectFlowInput[];
  timeBlocks: readonly ProjectTimeBlockInput[];
}): ProjectMetricsResult {
  const seenTxIds = new Set<string>();
  let totalIncomeCents = 0;
  let grossCostCents = 0;
  let refundOffsetCents = 0;

  for (const tx of params.flows) {
    if (tx.projectId !== params.projectId) continue;
    if (seenTxIds.has(tx.id)) continue;
    if (tx.direction === 'self_transfer' || tx.txKind === 'calibration_diff' || tx.txKind === 'family_transfer') {
      continue;
    }

    if (tx.direction === 'income' && tx.txKind === 'regular') {
      seenTxIds.add(tx.id);
      totalIncomeCents += Math.max(0, Math.round(tx.amountCents));
      continue;
    }

    if (tx.txKind === 'refund') {
      seenTxIds.add(tx.id);
      refundOffsetCents += Math.max(0, Math.round(tx.amountCents));
      continue;
    }

    if (tx.txKind === 'advance_out') {
      const converted = Math.max(0, Math.round(tx.convertedExpenseCents ?? 0));
      if (converted > 0) {
        seenTxIds.add(tx.id);
        grossCostCents += converted;
      }
      continue;
    }

    if (tx.direction === 'expense' && tx.txKind === 'regular') {
      seenTxIds.add(tx.id);
      grossCostCents += Math.max(0, Math.round(tx.amountCents));
    }
  }

  const totalCostCents = Math.max(0, grossCostCents - refundOffsetCents);

  const seenBlockIds = new Set<string>();
  let totalConfirmedMinutes = 0;
  for (const tb of params.timeBlocks) {
    if (tb.projectId !== params.projectId) continue;
    if (!tb.isConfirmed) continue;
    if (seenBlockIds.has(tb.id)) continue;
    const mins = Math.max(0, Math.round(tb.durationMinutes));
    if (mins > 0) {
      seenBlockIds.add(tb.id);
      totalConfirmedMinutes += mins;
    }
  }

  const totalConfirmedHours = Number((totalConfirmedMinutes / 60).toFixed(2));
  const netProfitCents = totalIncomeCents - totalCostCents;

  const roiPercent =
    totalCostCents > 0 ? Math.round((netProfitCents / totalCostCents) * 100) : null;
  const hourlyRateCents =
    totalConfirmedMinutes > 0 ? Math.round((netProfitCents * 60) / totalConfirmedMinutes) : null;

  return {
    projectId: params.projectId,
    totalIncomeCents,
    totalCostCents,
    totalConfirmedMinutes,
    totalConfirmedHours,
    netProfitCents,
    roiPercent,
    hourlyRateCents,
    costEmptyLabel: totalCostCents === 0 ? '暂无成本基数' : null,
    hoursEmptyLabel: totalConfirmedMinutes === 0 ? '待记录工时' : null,
    countedTxIds: Array.from(seenTxIds),
    countedTimeBlockIds: Array.from(seenBlockIds),
  };
}

export interface ProjectGovernanceItemInput {
  id: string;
  name: string;
  status: PersonalProjectStatus;
  lastActiveOn: string | null; // 'YYYY-MM-DD'
  createdAt: string; // 'YYYY-MM-DD' or ISO string
}

export interface ProjectGovernanceSummary {
  activeWipCount: number;
  wipLimit: number;
  isWipExceeded: boolean;
  staleProjectIds: string[];
  alerts: Array<{
    kind: 'wip_exceeded' | 'project_stale';
    projectId?: string;
    message: string;
  }>;
}

function diffDaysUtc(fromIsoDate: string, toIsoDate: string): number {
  const fromMs = Date.parse(`${fromIsoDate.slice(0, 10)}T00:00:00.000Z`);
  const toMs = Date.parse(`${toIsoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return 0;
  return Math.floor((toMs - fromMs) / 86_400_000);
}

/**
 * PRD §7 并行项目上限（WIP 默认 2）与连续 30 天停滞治理提醒
 */
export function evaluateProjectGovernance(params: {
  today: string;
  wipLimit: number;
  staleDays: number;
  projects: readonly ProjectGovernanceItemInput[];
}): ProjectGovernanceSummary {
  const safeWipLimit = Math.max(1, Math.round(params.wipLimit));
  const safeStaleDays = Math.max(1, Math.round(params.staleDays));

  const activeProjects = params.projects.filter(
    (p) => p.status === 'validating' || p.status === 'running'
  );
  const activeWipCount = activeProjects.length;
  const isWipExceeded = activeWipCount > safeWipLimit;

  const staleProjectIds: string[] = [];
  const alerts: ProjectGovernanceSummary['alerts'] = [];

  if (isWipExceeded) {
    alerts.push({
      kind: 'wip_exceeded',
      message: `当前「验证中 + 运行中」并行项目共 ${activeWipCount} 个，已超出上限 ${safeWipLimit} 个，建议暂停或归档次要项目以保持专注。`,
    });
  }

  for (const p of activeProjects) {
    const anchorDate = (p.lastActiveOn ?? p.createdAt).slice(0, 10);
    const inactiveDays = diffDaysUtc(anchorDate, params.today);
    if (inactiveDays >= safeStaleDays) {
      staleProjectIds.push(p.id);
      alerts.push({
        kind: 'project_stale',
        projectId: p.id,
        message: `项目「${p.name}」已连续 ${inactiveDays} 天无新增确认工时或产出，请选择继续推进、暂停或归档。`,
      });
    }
  }

  return {
    activeWipCount,
    wipLimit: safeWipLimit,
    isWipExceeded,
    staleProjectIds,
    alerts,
  };
}
