import { centsToYuanText, requestApi, yuanInputToCents } from '../../services/api';

interface VisionView {
  dimension: 'finance' | 'career' | 'family' | 'health';
  label: string;
  visionStatement: string;
  fiveYearGoal: string;
  targetYear: number | null;
}

interface GoalView {
  id: string;
  parentGoalId: string | null;
  level: 'five_year' | 'annual' | 'quarterly' | 'monthly';
  levelLabel: string;
  scope: 'personal' | 'family';
  title: string;
  metricType: 'total_savings_stock' | 'period_net_savings' | 'income_target' | 'qualitative_milestone';
  metricLabel: string;
  targetYuan: string;
  currentYuan: string;
  periodKey: string;
  startDate: string;
  endDate: string;
  progressPercent: number;
  completedActions: number;
  totalActions: number;
}

interface ActionView {
  id: string;
  goalId: string;
  title: string;
  scheduledDate: string;
  status: 'todo' | 'done' | 'skipped';
  breadcrumbText: string;
}

const DIM_LABELS: Record<string, string> = {
  finance: '财务自由',
  career: '职业进阶',
  family: '家庭与伴侣',
  health: '时间与健康',
};

const LEVEL_LABELS: Record<string, string> = {
  five_year: '五年目标',
  annual: '年度目标',
  quarterly: '季度目标',
  monthly: '月度目标',
};

const METRIC_LABELS: Record<string, string> = {
  total_savings_stock: '总储蓄存量',
  period_net_savings: '周期净储蓄增量',
  income_target: '周期收入目标（含归属奖金）',
  qualitative_milestone: '定性里程碑（按行动完成率）',
};

Page({
  data: {
    activeSubTab: 'tree' as 'tree' | 'visions' | 'actions',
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
    metricOptions: ['总储蓄存量', '周期净储蓄增量', '周期收入目标', '定性里程碑'],
    metricCodes: ['total_savings_stock', 'period_net_savings', 'income_target', 'qualitative_milestone'] as const,
    selectedMetricIdx: 1,
    parentCandidates: [{ id: '', label: '无上级（顶层目标）' }] as Array<{ id: string; label: string }>,
    selectedParentIdx: 0,
    goalTitle: '',
    goalTargetYuan: '',
    goalPeriodKey: String(new Date().getFullYear()),
    goalStartDate: `${new Date().getFullYear()}-01-01`,
    goalEndDate: `${new Date().getFullYear()}-12-31`,

    actions: [] as ActionView[],
    actionGoalIdx: 0,
    actionTitle: '',
    actionDate: new Date().toISOString().slice(0, 10),
  },

  onShow() {
    const tabBar = this.getTabBar?.() as
      | { setData?: (d: { selected: number; hidden?: boolean }) => void }
      | undefined;
    tabBar?.setData?.({ selected: 2, hidden: Boolean(this.data.voiceVisible) });
    void this.loadGoalTree();
  },

  onSwitchSubTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (e.currentTarget.dataset as { tab: 'tree' | 'visions' | 'actions' }).tab;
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
    const levelIdx = Math.max(0, this.data.levelCodes.indexOf((detail.stage2Draft?.goalLevel as 'annual') || 'annual'));
    this.setData({
      voiceVisible: false,
      activeSubTab: 'tree',
      selectedLevelIdx: levelIdx,
      goalTitle: detail.title || '',
      goalTargetYuan: detail.amountCents && detail.amountCents > 0 ? (detail.amountCents / 100).toFixed(0) : '',
    });
    this.refreshParentCandidates(levelIdx, this.data.goals);
    wx.showToast({ title: '已填入目标草稿，请核对保存', icon: 'none' });
  },

  refreshParentCandidates(levelIdx: number, goals: GoalView[]) {
    const level = this.data.levelCodes[levelIdx] ?? 'annual';
    if (level === 'five_year') {
      this.setData({ parentCandidates: [{ id: '', label: '无上级（顶层五年目标）' }], selectedParentIdx: 0 });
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
        goals: Array<{
          id: string;
          parentGoalId: string | null;
          level: GoalView['level'];
          scope: 'personal' | 'family';
          title: string;
          metricType: GoalView['metricType'];
          targetCents: number | null;
          periodKey: string;
          startDate: string;
          endDate: string;
          progress: {
            currentCents: number | null;
            progressPercent: number;
            completedActions: number;
            totalActions: number;
          };
        }>;
        actions: ActionView[];
      }>({ path: '/goals/tree' });

      const visions: VisionView[] = res.visions.map((v) => ({
        ...v,
        label: DIM_LABELS[v.dimension] ?? v.dimension,
      }));
      const curVision = visions[this.data.editingDimIdx];

      const goals: GoalView[] = res.goals.map((g) => ({
        id: g.id,
        parentGoalId: g.parentGoalId,
        level: g.level,
        levelLabel: LEVEL_LABELS[g.level] ?? g.level,
        scope: g.scope,
        title: g.title,
        metricType: g.metricType,
        metricLabel: METRIC_LABELS[g.metricType] ?? g.metricType,
        targetYuan: centsToYuanText(g.targetCents),
        currentYuan: centsToYuanText(g.progress.currentCents),
        periodKey: g.periodKey,
        startDate: g.startDate,
        endDate: g.endDate,
        progressPercent: g.progress.progressPercent,
        completedActions: g.progress.completedActions,
        totalActions: g.progress.totalActions,
      }));

      this.setData({
        visions,
        visionInput: curVision?.visionStatement ?? '',
        fiveYearInput: curVision?.fiveYearGoal ?? '',
        goals,
        actions: res.actions,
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
    const yr = new Date().getFullYear();
    const level = this.data.levelCodes[idx];
    const defaultPeriod =
      level === 'five_year'
        ? `${yr}-${yr + 4}`
        : level === 'annual'
          ? `${yr}`
          : level === 'quarterly'
            ? `${yr}-Q1`
            : new Date().toISOString().slice(0, 7);
    const defaultStart =
      level === 'monthly' ? `${defaultPeriod}-01` : `${yr}-01-01`;
    const defaultEnd =
      level === 'five_year'
        ? `${yr + 4}-12-31`
        : level === 'quarterly'
          ? `${yr}-03-31`
          : level === 'monthly'
            ? `${defaultPeriod}-28`
            : `${yr}-12-31`;
    this.setData({
      selectedLevelIdx: idx,
      goalPeriodKey: defaultPeriod,
      goalStartDate: defaultStart,
      goalEndDate: defaultEnd,
    });
    this.refreshParentCandidates(idx, this.data.goals);
  },
  onScopeChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedScopeIdx: Number(e.detail.value) });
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
    const parentId = this.data.parentCandidates[this.data.selectedParentIdx]?.id || null;
    const metricType = this.data.metricCodes[this.data.selectedMetricIdx] ?? 'period_net_savings';
    const targetCents =
      metricType === 'qualitative_milestone' ? null : yuanInputToCents(this.data.goalTargetYuan);

    try {
      await requestApi({
        path: '/goals',
        method: 'POST',
        data: {
          parentGoalId: parentId,
          level: this.data.levelCodes[this.data.selectedLevelIdx],
          scope: this.data.scopeCodes[this.data.selectedScopeIdx],
          title: this.data.goalTitle.trim(),
          metricType,
          targetCents,
          periodKey: this.data.goalPeriodKey.trim() || String(new Date().getFullYear()),
          startDate: this.data.goalStartDate,
          endDate: this.data.goalEndDate,
        },
      });
      this.setData({ goalTitle: '', goalTargetYuan: '' });
      wx.showToast({ title: '目标已加入规划树', icon: 'success' });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '创建失败', icon: 'none' });
    }
  },

  async onDeleteGoal(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    try {
      await requestApi({ path: `/goals/${id}`, method: 'DELETE' });
      wx.showToast({ title: '已删除目标', icon: 'success' });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '删除失败', icon: 'none' });
    }
  },

  onActionGoalChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ actionGoalIdx: Number(e.detail.value) });
  },
  onActionTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ actionTitle: e.detail.value });
  },
  onActionDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ actionDate: String(e.detail.value) });
  },

  async onCreateAction() {
    const targetGoal = this.data.goals[this.data.actionGoalIdx];
    if (!targetGoal) {
      wx.showToast({ title: '请先创建一个目标再拆解行动', icon: 'none' });
      return;
    }
    if (!this.data.actionTitle.trim()) {
      wx.showToast({ title: '请输入具体行动内容', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: `/goals/${targetGoal.id}/actions`,
        method: 'POST',
        data: {
          title: this.data.actionTitle.trim(),
          scheduledDate: this.data.actionDate,
        },
      });
      this.setData({ actionTitle: '' });
      wx.showToast({ title: '行动已创建', icon: 'success' });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '添加失败', icon: 'none' });
    }
  },

  async onToggleActionDone(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; status: string };
    const nextStatus = ds.status === 'done' ? 'todo' : 'done';
    try {
      await requestApi({
        path: `/goals/actions/${ds.id}`,
        method: 'PUT',
        data: { status: nextStatus },
      });
      await this.loadGoalTree();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '更新失败', icon: 'none' });
    }
  },
});
