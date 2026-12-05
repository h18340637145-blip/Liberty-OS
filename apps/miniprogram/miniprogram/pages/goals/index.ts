import { centsToYuanText, requestApi, yuanInputToCents } from '../../services/api';
import { getMonthRangeIso } from '../../shared/index';

interface VisionView {
  dimension: 'finance' | 'career' | 'family' | 'health';
  label: string;
  visionStatement: string;
  fiveYearGoal: string;
  targetYear: number | null;
}

type GoalLevel = 'five_year' | 'annual' | 'quarterly' | 'monthly';
type AmountMetricType = 'total_savings_stock' | 'period_net_savings' | 'income_target';

interface GoalView {
  id: string;
  parentGoalId: string | null;
  level: GoalLevel;
  levelLabel: string;
  depth: number;
  scope: 'personal' | 'family';
  title: string;
  quantifyByAmount: boolean;
  metricType: string;
  metricLabel: string;
  targetCents: number | null;
  targetYuan: string;
  currentYuan: string;
  amountProgressPercent: number;
  hasAmountProgress: boolean;
  periodKey: string;
  startDate: string;
  endDate: string;
  calendarState: 'ready' | 'pending_monthly_breakdown';
  plannedDays: number;
  achievedDays: number;
  missedDays: number;
  calendarPercent: number;
  calendarEmptyLabel: string;
}

interface RawGoalNode {
  id: string;
  parentGoalId: string | null;
  level: GoalLevel;
  scope: 'personal' | 'family';
  title: string;
  quantifyByAmount: boolean;
  metricType: string;
  targetCents: number | null;
  periodKey: string;
  startDate: string;
  endDate: string;
  calendarProgress: {
    state: 'ready' | 'pending_monthly_breakdown';
    plannedDays: number;
    achievedDays: number;
    missedDays: number;
    unmarkedDays: number;
    progressPercent: number | null;
    emptyLabel: string | null;
  };
  amountProgress: {
    metricType: string;
    currentCents: number;
    targetCents: number;
    progressPercent: number;
  } | null;
}

const DIM_LABELS: Record<string, string> = {
  finance: '财务自由',
  career: '职业进阶',
  family: '家庭与伴侣',
  health: '时间与健康',
};

const LEVEL_LABELS: Record<GoalLevel, string> = {
  five_year: '五年目标',
  annual: '年度目标',
  quarterly: '季度目标',
  monthly: '月度目标',
};

const LEVEL_DEPTH: Record<GoalLevel, number> = {
  five_year: 0,
  annual: 1,
  quarterly: 2,
  monthly: 3,
};

const METRIC_LABELS: Record<string, string> = {
  total_savings_stock: '总储蓄存量',
  period_net_savings: '周期净储蓄增量',
  income_target: '周期收入目标（含归属奖金）',
  qualitative_milestone: '按月度日历追踪',
};

const AMOUNT_METRIC_CODES: readonly AmountMetricType[] = [
  'total_savings_stock',
  'period_net_savings',
  'income_target',
];
const AMOUNT_METRIC_OPTIONS = ['总储蓄存量', '周期净储蓄增量', '周期收入目标'];

function orderGoalsHierarchically(rawGoals: RawGoalNode[]): RawGoalNode[] {
  const byId = new Map(rawGoals.map((g) => [g.id, g]));
  const children = new Map<string, RawGoalNode[]>();
  const roots: RawGoalNode[] = [];

  for (const g of rawGoals) {
    if (g.parentGoalId && byId.has(g.parentGoalId)) {
      const list = children.get(g.parentGoalId) ?? [];
      list.push(g);
      children.set(g.parentGoalId, list);
    } else {
      roots.push(g);
    }
  }

  const ordered: RawGoalNode[] = [];
  const visited = new Set<string>();
  function visit(node: RawGoalNode) {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push(node);
    const kids = children.get(node.id) ?? [];
    for (const k of kids) visit(k);
  }
  for (const r of roots) visit(r);
  for (const g of rawGoals) visit(g);
  return ordered;
}

function getDefaultDatesForLevel(level: GoalLevel): {
  periodKey: string;
  startDate: string;
  endDate: string;
} {
  const now = new Date();
  const yr = now.getFullYear();
  const ym = `${yr}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if (level === 'five_year') {
    return { periodKey: `${yr}-${yr + 4}`, startDate: `${yr}-01-01`, endDate: `${yr + 4}-12-31` };
  }
  if (level === 'annual') {
    return { periodKey: String(yr), startDate: `${yr}-01-01`, endDate: `${yr}-12-31` };
  }
  if (level === 'quarterly') {
    const q = Math.floor(now.getMonth() / 3) + 1;
    const startM = String((q - 1) * 3 + 1).padStart(2, '0');
    const endM = String(q * 3).padStart(2, '0');
    const endRange = getMonthRangeIso(`${yr}-${endM}`);
    return {
      periodKey: `${yr}-Q${q}`,
      startDate: `${yr}-${startM}-01`,
      endDate: endRange.endDate,
    };
  }
  const range = getMonthRangeIso(ym);
  return { periodKey: ym, startDate: range.startDate, endDate: range.endDate };
}

Page({
  data: {
    activeSubTab: 'tree' as 'tree' | 'visions',
    voiceVisible: false,

    visions: [] as VisionView[],
    editingDimIdx: 0,
    dimLabels: ['财务自由', '职业进阶', '家庭与伴侣', '时间与健康'],
    dimCodes: ['finance', 'career', 'family', 'health'] as const,
    visionInput: '',
    fiveYearInput: '',

    goals: [] as GoalView[],
    levelOptions: ['五年目标', '年度目标', '季度目标', '月度目标'],
    levelCodes: ['five_year', 'annual', 'quarterly', 'monthly'] as const,
    selectedLevelIdx: 1,
    scopeOptions: ['个人目标', '双人家庭目标'],
    scopeCodes: ['personal', 'family'] as const,
    selectedScopeIdx: 0,

    // PRD §3: 「用金额量化」新建默认关闭，允许无金额保存
    quantifyByAmount: false,
    metricOptions: AMOUNT_METRIC_OPTIONS,
    selectedMetricIdx: 1,
    parentCandidates: [{ id: '', label: '不挂载五年目标（独立年度目标）' }] as Array<{
      id: string;
      label: string;
    }>,
    selectedParentIdx: 0,
    goalTitle: '',
    goalTargetYuan: '',
    goalPeriodKey: String(new Date().getFullYear()),
    goalStartDate: `${new Date().getFullYear()}-01-01`,
    goalEndDate: `${new Date().getFullYear()}-12-31`,

    // Modal for toggling amount quantification on an existing goal
    editingGoalId: '',
    editingGoalTitle: '',
    editQuantifyByAmount: false,
    editMetricIdx: 1,
    editTargetYuan: '',
  },

  async onPullDownRefresh() {
    try {
      await this.loadGoalTree();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  onShow() {
    const tabBar = this.getTabBar?.() as
      | { setData?: (d: { selected: number; hidden?: boolean }) => void }
      | undefined;
    tabBar?.setData?.({ selected: 2, hidden: Boolean(this.data.voiceVisible) });
    void this.loadGoalTree();
  },

  noop() {
    // modal backdrop guard
  },

  onSwitchSubTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (e.currentTarget.dataset as { tab: 'tree' | 'visions' }).tab;
    this.setData({ activeSubTab: tab });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },

  onVoiceDraftConfirmed(e: WechatMiniprogram.CustomEvent) {
    const detail = e.detail as {
      title?: string;
      amountCents?: number;
      stage2Draft?: { goalLevel?: string };
    };
    const levelCode = (detail.stage2Draft?.goalLevel as GoalLevel) || 'annual';
    const levelIdx = Math.max(0, this.data.levelCodes.indexOf(levelCode));
    const defaults = getDefaultDatesForLevel(this.data.levelCodes[levelIdx] ?? 'annual');
    const hasAmount = Boolean(detail.amountCents && detail.amountCents > 0);
    this.setData({
      voiceVisible: false,
      activeSubTab: 'tree',
      selectedLevelIdx: levelIdx,
      goalTitle: detail.title || '',
      quantifyByAmount: hasAmount,
      goalTargetYuan: hasAmount ? (detail.amountCents! / 100).toFixed(0) : '',
      goalPeriodKey: defaults.periodKey,
      goalStartDate: defaults.startDate,
      goalEndDate: defaults.endDate,
    });
    this.refreshParentCandidates(levelIdx, this.data.goals);
    wx.showToast({ title: '已填入目标草稿，请核对保存', icon: 'none' });
  },

  refreshParentCandidates(levelIdx: number, goals: GoalView[]) {
    const level = this.data.levelCodes[levelIdx] ?? 'annual';
    if (level === 'five_year') {
      this.setData({
        parentCandidates: [{ id: '', label: '无上级（顶层五年目标）' }],
        selectedParentIdx: 0,
      });
      return;
    }
    const allowedParentLevels =
      level === 'annual' ? ['five_year'] : level === 'quarterly' ? ['annual'] : ['quarterly', 'annual'];
    const filtered = goals
      .filter((g) => allowedParentLevels.includes(g.level))
      .map((g) => ({ id: g.id, label: `[${g.levelLabel}] ${g.title}` }));
    const list =
      level === 'annual' ? [{ id: '', label: '不挂载五年目标（独立年度目标）' }, ...filtered] : filtered;
    this.setData({
      parentCandidates: list.length > 0 ? list : [{ id: '', label: '请先创建并保存上级目标' }],
      selectedParentIdx: 0,
    });
  },

  async loadGoalTree() {
    try {
      const res = await requestApi<{
        visions: Array<{
          dimension: 'finance' | 'career' | 'family' | 'health';
          visionStatement: string;
          fiveYearGoal: string;
          targetYear: number | null;
        }>;
        goals: RawGoalNode[];
      }>({ path: '/goals/tree' });

      const visions: VisionView[] = res.visions.map((v) => ({
        ...v,
        label: DIM_LABELS[v.dimension] ?? v.dimension,
      }));
      const curVision = visions[this.data.editingDimIdx];

      const orderedRaw = orderGoalsHierarchically(res.goals ?? []);
      const goals: GoalView[] = orderedRaw.map((g) => ({
        id: g.id,
        parentGoalId: g.parentGoalId,
        level: g.level,
        levelLabel: LEVEL_LABELS[g.level] ?? g.level,
        depth: LEVEL_DEPTH[g.level] ?? 0,
        scope: g.scope,
        title: g.title,
        quantifyByAmount: Boolean(g.quantifyByAmount),
        metricType: g.metricType,
        metricLabel: METRIC_LABELS[g.metricType] ?? g.metricType,
        targetCents: g.targetCents,
        targetYuan: centsToYuanText(g.amountProgress?.targetCents ?? g.targetCents),
        currentYuan: centsToYuanText(g.amountProgress?.currentCents ?? 0),
        amountProgressPercent: g.amountProgress?.progressPercent ?? 0,
        hasAmountProgress: Boolean(g.quantifyByAmount && g.amountProgress),
        periodKey: g.periodKey,
        startDate: g.startDate,
        endDate: g.endDate,
        calendarState: g.calendarProgress.state,
        plannedDays: g.calendarProgress.plannedDays,
        achievedDays: g.calendarProgress.achievedDays,
        missedDays: g.calendarProgress.missedDays,
        calendarPercent: g.calendarProgress.progressPercent ?? 0,
        calendarEmptyLabel: g.calendarProgress.emptyLabel ?? '待拆解月度目标',
      }));

      this.setData({
        visions,
        visionInput: curVision?.visionStatement ?? '',
        fiveYearInput: curVision?.fiveYearGoal ?? '',
        goals,
      });
      this.refreshParentCandidates(this.data.selectedLevelIdx, goals);
    } catch {
      // handled globally
    }
  },

  onDimChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value);
    const v = this.data.visions[idx];
    this.setData({
      editingDimIdx: idx,
      visionInput: v?.visionStatement ?? '',
      fiveYearInput: v?.fiveYearGoal ?? '',
    });
  },
  onVisionInput(e: WechatMiniprogram.Input) {
    this.setData({ visionInput: e.detail.value });
  },
  onFiveYearInput(e: WechatMiniprogram.Input) {
    this.setData({ fiveYearInput: e.detail.value });
  },

  async onSaveVision() {
    const dim = this.data.dimCodes[this.data.editingDimIdx] ?? 'finance';
    try {
      await requestApi({
        path: '/goals/visions',
        method: 'PUT',
        data: {
          dimension: dim,
          visionStatement: this.data.visionInput,
          fiveYearGoal: this.data.fiveYearInput,
          targetYear: new Date().getFullYear() + 5,
        },
      });
      wx.showToast({ title: '人生愿景已保存', icon: 'success' });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  onLevelChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value);
    const level = this.data.levelCodes[idx] ?? 'annual';
    const defaults = getDefaultDatesForLevel(level);
    this.setData({
      selectedLevelIdx: idx,
      goalPeriodKey: defaults.periodKey,
      goalStartDate: defaults.startDate,
      goalEndDate: defaults.endDate,
    });
    this.refreshParentCandidates(idx, this.data.goals);
  },

  onScopeChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedScopeIdx: Number(e.detail.value) });
  },
  onToggleQuantify(e: WechatMiniprogram.SwitchChange) {
    this.setData({ quantifyByAmount: Boolean(e.detail.value) });
  },
  onMetricChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedMetricIdx: Number(e.detail.value) });
  },
  onParentChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedParentIdx: Number(e.detail.value) });
  },
  onGoalTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ goalTitle: e.detail.value });
  },
  onGoalTargetInput(e: WechatMiniprogram.Input) {
    this.setData({ goalTargetYuan: e.detail.value });
  },
  onGoalPeriodInput(e: WechatMiniprogram.Input) {
    const val = e.detail.value.trim();
    const level = this.data.levelCodes[this.data.selectedLevelIdx];
    if (level === 'monthly' && /^\d{4}-(0[1-9]|1[0-2])$/.test(val)) {
      const range = getMonthRangeIso(val);
      this.setData({
        goalPeriodKey: val,
        goalStartDate: range.startDate,
        goalEndDate: range.endDate,
      });
      return;
    }
    this.setData({ goalPeriodKey: e.detail.value });
  },
  onGoalStartChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ goalStartDate: String(e.detail.value) });
  },
  onGoalEndChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ goalEndDate: String(e.detail.value) });
  },

  async onCreateGoal() {
    if (!this.data.goalTitle.trim()) {
      wx.showToast({ title: '请填写目标名称', icon: 'none' });
      return;
    }
    const level = this.data.levelCodes[this.data.selectedLevelIdx] ?? 'annual';
    if (level === 'monthly' && this.data.goalStartDate.slice(0, 7) !== this.data.goalEndDate.slice(0, 7)) {
      wx.showToast({ title: '月度目标起止日期须落在同一自然月内', icon: 'none' });
      return;
    }

    const quantify = Boolean(this.data.quantifyByAmount);
    let targetCents: number | null = null;
    let metricType: string = 'qualitative_milestone';
    if (quantify) {
      targetCents = yuanInputToCents(this.data.goalTargetYuan);
      if (targetCents <= 0) {
        wx.showToast({ title: '开启用金额量化后，请输入大于 0 的目标金额', icon: 'none' });
        return;
      }
      metricType = AMOUNT_METRIC_CODES[this.data.selectedMetricIdx] ?? 'period_net_savings';
    }

    const parentId = this.data.parentCandidates[this.data.selectedParentIdx]?.id || null;
    try {
      await requestApi({
        path: '/goals',
        method: 'POST',
        data: {
          parentGoalId: parentId,
          level,
          scope: this.data.scopeCodes[this.data.selectedScopeIdx],
          title: this.data.goalTitle.trim(),
          quantifyByAmount: quantify,
          metricType,
          targetCents,
          periodKey: this.data.goalPeriodKey.trim() || String(new Date().getFullYear()),
          startDate: this.data.goalStartDate,
          endDate: this.data.goalEndDate,
        },
      });
      this.setData({
        goalTitle: '',
        goalTargetYuan: '',
        quantifyByAmount: false,
      });
      wx.showToast({ title: '目标已加入规划树', icon: 'success' });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '创建失败', icon: 'none' });
    }
  },

  onOpenGoalCalendar(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; level: GoalLevel };
    if (ds.level !== 'monthly') return;
    wx.navigateTo({ url: `/pages/goal-calendar/index?id=${ds.id}` });
  },

  onOpenEditAmountModal(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    const target = this.data.goals.find((g) => g.id === id);
    if (!target) return;
    const metricIdx = Math.max(0, AMOUNT_METRIC_CODES.indexOf(target.metricType as AmountMetricType));
    this.setData({
      editingGoalId: target.id,
      editingGoalTitle: target.title,
      editQuantifyByAmount: target.quantifyByAmount,
      editMetricIdx: metricIdx,
      editTargetYuan: target.targetCents && target.targetCents > 0 ? (target.targetCents / 100).toFixed(0) : '',
    });
  },

  onCloseEditAmountModal() {
    this.setData({ editingGoalId: '', editingGoalTitle: '' });
  },

  onToggleEditQuantify(e: WechatMiniprogram.SwitchChange) {
    this.setData({ editQuantifyByAmount: Boolean(e.detail.value) });
  },

  onEditMetricChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ editMetricIdx: Number(e.detail.value) });
  },

  onEditTargetInput(e: WechatMiniprogram.Input) {
    this.setData({ editTargetYuan: e.detail.value });
  },

  async onSaveEditAmount() {
    const quantify = Boolean(this.data.editQuantifyByAmount);
    let targetCents: number | null = null;
    let metricType = 'qualitative_milestone';
    if (quantify) {
      targetCents = yuanInputToCents(this.data.editTargetYuan);
      if (targetCents <= 0) {
        wx.showToast({ title: '开启用金额量化后，目标金额必须大于 0', icon: 'none' });
        return;
      }
      metricType = AMOUNT_METRIC_CODES[this.data.editMetricIdx] ?? 'period_net_savings';
    }

    try {
      await requestApi({
        path: `/goals/${this.data.editingGoalId}`,
        method: 'PUT',
        data: {
          quantifyByAmount: quantify,
          metricType,
          targetCents,
        },
      });
      this.setData({ editingGoalId: '', editingGoalTitle: '' });
      wx.showToast({ title: quantify ? '已开启金额量化指标' : '已关闭金额量化（日历标记已保留）', icon: 'none' });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '更新失败', icon: 'none' });
    }
  },

  onDeleteGoal(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; title: string };
    wx.showModal({
      title: '确认删除目标',
      content: `删除「${ds.title}」将同时移除其下级子目标及关联日历标记，确认继续？`,
      confirmColor: '#a84d2d',
      success: (res) => {
        if (!res.confirm) return;
        void requestApi({ path: `/goals/${ds.id}`, method: 'DELETE' })
          .then(() => {
            wx.showToast({ title: '已删除目标', icon: 'success' });
            return this.loadGoalTree();
          })
          .catch((err) => {
            wx.showToast({ title: err instanceof Error ? err.message : '删除失败', icon: 'none' });
          });
      },
    });
  },
});
