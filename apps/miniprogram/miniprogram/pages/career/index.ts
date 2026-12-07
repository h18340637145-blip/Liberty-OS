import { getLocalTodayIso } from '../../services/local-date';
import { centsToYuanText, requestApi } from '../../services/api';
import type { PersonalProjectStatus } from '../../shared/index';

interface SkillView {
  id: string;
  skillName: string;
  currentLevel: number;
  targetLevel: number;
  gap: number;
  progressScale: number;
}

interface LearningOutputView {
  id: string;
  title: string;
  progressPercent: number;
  lastStudiedOn: string;
}

interface ProjectCardView {
  id: string;
  name: string;
  status: PersonalProjectStatus;
  statusLabel: string;
  hypothesis: string;
  stageFeedback: string;
  incomeYuan: string;
  costYuan: string;
  hoursText: string;
  netProfitYuan: string;
  roiText: string;
  hourlyRateText: string;
}

const STATUS_TABS: ReadonlyArray<{ code: PersonalProjectStatus; label: string }> = [
  { code: 'ideation', label: '构想中' },
  { code: 'validating', label: '验证中' },
  { code: 'running', label: '运行中' },
  { code: 'paused', label: '已暂停' },
  { code: 'archived', label: '已归档' },
];

const STATUS_LABELS: Record<PersonalProjectStatus, string> = {
  ideation: '构想中',
  validating: '验证中',
  running: '运行中',
  paused: '已暂停',
  archived: '已归档',
};

Page({
  data: {
    currentRole: '',
    targetRole: '',
    transitionMonths: '',
    skillNameInput: '',
    currentLevelIdx: 2,
    targetLevelIdx: 4,
    levelLabels: ['1 级 · 入门', '2 级 · 基础', '3 级 · 熟练', '4 级 · 深入', '5 级 · 精通'],
    skills: [] as SkillView[],

    learnTitleInput: '',
    learnProgressInput: '50',
    learningOutputs: [] as LearningOutputView[],

    statusTabs: STATUS_TABS,
    activeStatus: 'validating' as PersonalProjectStatus,
    activeStatusLabel: STATUS_LABELS.validating,
    updatingLearningId: '',
    learningProgressOptions: [0, 25, 50, 75, 100],
    allProjects: [] as ProjectCardView[],
    filteredProjects: [] as ProjectCardView[],
    governanceAlerts: [] as Array<{ message: string }>,
    activeWipCount: 0,
    wipLimit: 2,

    projNameInput: '',
    projHypothesisInput: '',
    projNewStatusIdx: 1,

    wipConfirmModal: false,
    wipPromptMessage: '',
    pendingWipAction: null as
      | { kind: 'create' }
      | { kind: 'move'; projectId: string; status: PersonalProjectStatus }
      | null,

    voiceVisible: false,
  },

  onShow() {
    void this.loadOverview();
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },
  onVoiceDraftConfirmed(
    e: WechatMiniprogram.CustomEvent<{ title: string; stage2Draft?: { durationMinutes?: number } }>
  ) {
    const mins = e.detail.stage2Draft?.durationMinutes;
    const baseTitle = e.detail.title || '';
    const withDuration =
      mins && mins > 0 && !/分钟|小时/.test(baseTitle) ? `${baseTitle}（${mins}分钟）` : baseTitle;
    this.setData({
      learnTitleInput: withDuration,
      voiceVisible: false,
    });
    wx.showToast({ title: '已带入学习与投入表单', icon: 'none' });
  },

  async loadOverview() {
    try {
      const res = await requestApi<{
        currentRole: string;
        targetRole: string;
        transitionMonths: number | null;
        skills: Array<{
          id: string;
          skillName: string;
          currentLevel: number;
          targetLevel: number;
          gap: number;
        }>;
        learningOutputs: Array<{
          id: string;
          title: string;
          progressPercent: number;
          lastStudiedOn: string | null;
        }>;
        projects: Array<{
          id: string;
          name: string;
          status: PersonalProjectStatus;
          hypothesis: string;
          stageFeedback: string;
          metrics: {
            totalIncomeCents: number;
            totalCostCents: number;
            totalConfirmedHours: number;
            netProfitCents: number;
            roiPercent: number | null;
            hourlyRateCents: number | null;
            costEmptyLabel: string | null;
            hoursEmptyLabel: string | null;
          };
        }>;
        governance: {
          activeWipCount: number;
          wipLimit: number;
          alerts: Array<{ message: string }>;
        };
      }>({ path: '/career/overview' });

      const mappedProjects: ProjectCardView[] = res.projects.map((p) => {
        const m = p.metrics;
        const netSign = m.netProfitCents >= 0 ? '+' : '-';
        return {
          id: p.id,
          name: p.name,
          status: p.status,
          statusLabel: STATUS_LABELS[p.status],
          hypothesis: p.hypothesis || '待补充核心验证假设',
          stageFeedback: p.stageFeedback || '',
          incomeYuan: centsToYuanText(m.totalIncomeCents),
          costYuan: centsToYuanText(m.totalCostCents),
          hoursText: `${m.totalConfirmedHours}h`,
          netProfitYuan: `${netSign}¥${centsToYuanText(Math.abs(m.netProfitCents))}`,
          roiText: m.roiPercent !== null ? `${m.roiPercent}%` : (m.costEmptyLabel ?? '暂无成本基数'),
          hourlyRateText:
            m.hourlyRateCents !== null
              ? `¥${centsToYuanText(m.hourlyRateCents)}/h`
              : (m.hoursEmptyLabel ?? '待记录工时'),
        };
      });

      this.setData({
        currentRole: res.currentRole || '未设置（可在个人计划页填写）',
        targetRole: res.targetRole || '',
        transitionMonths: res.transitionMonths ? String(res.transitionMonths) : '',
        skills: res.skills.map((s) => ({
          ...s,
          progressScale: Math.min(1, s.currentLevel / Math.max(1, s.targetLevel)),
        })),
        learningOutputs: res.learningOutputs.map((l) => ({
          id: l.id,
          title: l.title,
          progressPercent: l.progressPercent,
          lastStudiedOn: l.lastStudiedOn || '--',
        })),
        allProjects: mappedProjects,
        filteredProjects: mappedProjects.filter((p) => p.status === this.data.activeStatus),
        governanceAlerts: res.governance.alerts,
        activeWipCount: res.governance.activeWipCount,
        wipLimit: res.governance.wipLimit,
      });
    } catch {
      // handled globally
    }
  },

  onSwitchStatusTab(e: WechatMiniprogram.BaseEvent) {
    const code = (e.currentTarget.dataset as { code: PersonalProjectStatus }).code;
    this.setData({
      activeStatus: code,
      activeStatusLabel: STATUS_LABELS[code],
      filteredProjects: this.data.allProjects.filter((p) => p.status === code),
    });
  },

  onTargetRoleInput(e: WechatMiniprogram.Input) {
    this.setData({ targetRole: e.detail.value });
  },
  onTransitionInput(e: WechatMiniprogram.Input) {
    this.setData({ transitionMonths: e.detail.value });
  },
  onSkillNameInput(e: WechatMiniprogram.Input) {
    this.setData({ skillNameInput: e.detail.value });
  },
  onCurLevelChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ currentLevelIdx: Number(e.detail.value) });
  },
  onTgtLevelChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ targetLevelIdx: Number(e.detail.value) });
  },

  async onSaveSkill() {
    if (!this.data.skillNameInput.trim()) {
      wx.showToast({ title: '请填写技能名称', icon: 'none' });
      return;
    }
    const months = Number(this.data.transitionMonths);
    try {
      await requestApi({
        path: '/career/skills',
        method: 'POST',
        data: {
          targetRole: this.data.targetRole.trim(),
          transitionMonths: Number.isFinite(months) && months > 0 ? Math.round(months) : null,
          skillName: this.data.skillNameInput.trim(),
          currentLevel: this.data.currentLevelIdx + 1,
          targetLevel: this.data.targetLevelIdx + 1,
        },
      });
      this.setData({ skillNameInput: '' });
      wx.showToast({ title: '技能矩阵已保存', icon: 'success' });
      await this.loadOverview();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  onLearnTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ learnTitleInput: e.detail.value });
  },
  onLearnProgressInput(e: WechatMiniprogram.Input) {
    this.setData({ learnProgressInput: e.detail.value });
  },

  async onAddLearningOutput() {
    if (!this.data.learnTitleInput.trim()) {
      wx.showToast({ title: '请填写学习课题或作品名称', icon: 'none' });
      return;
    }
    const pct = Math.min(100, Math.max(0, Math.round(Number(this.data.learnProgressInput) || 0)));
    try {
      await requestApi({
        path: '/career/learning-outputs',
        method: 'POST',
        data: { title: this.data.learnTitleInput.trim(), progressPercent: pct, lastStudiedOn: getLocalTodayIso() },
      });
      this.setData({ learnTitleInput: '' });
      wx.showToast({ title: '学习产出已记录', icon: 'success' });
      await this.loadOverview();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  onProjNameInput(e: WechatMiniprogram.Input) {
    this.setData({ projNameInput: e.detail.value });
  },
  onProjHypothesisInput(e: WechatMiniprogram.Input) {
    this.setData({ projHypothesisInput: e.detail.value });
  },
  async onLearningProgressChange(e: WechatMiniprogram.PickerChange) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    const progressPercent = this.data.learningProgressOptions[Number(e.detail.value)];
    if (this.data.updatingLearningId || progressPercent === undefined) return;

    this.setData({ updatingLearningId: id });
    try {
      const lastStudiedOn = getLocalTodayIso();
      await requestApi({
        path: `/career/learning-outputs/${encodeURIComponent(id)}`,
        method: 'PUT',
        data: { progressPercent, lastStudiedOn },
      });
      this.setData({ learningOutputs: this.data.learningOutputs.map((item) =>
        item.id === id ? { ...item, progressPercent, lastStudiedOn } : item
      ) });
      wx.showToast({ title: '已更新学习进度', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '更新失败', icon: 'none' });
    } finally {
      this.setData({ updatingLearningId: '' });
    }
  },

  onProjNewStatusChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ projNewStatusIdx: Number(e.detail.value) });
  },

  async submitCreateProject(confirmExceedWip: boolean) {
    const chosenStatus = STATUS_TABS[this.data.projNewStatusIdx]?.code ?? 'ideation';
    try {
      await requestApi({
        path: '/career/projects',
        method: 'POST',
        data: {
          name: this.data.projNameInput.trim(),
          status: chosenStatus,
          hypothesis: this.data.projHypothesisInput.trim(),
          confirmExceedWip,
        },
      });
      this.setData({
        projNameInput: '',
        projHypothesisInput: '',
        activeStatus: chosenStatus,
        activeStatusLabel: STATUS_LABELS[chosenStatus],
        wipConfirmModal: false,
        pendingWipAction: null,
      });
      wx.showToast({ title: '项目已创建', icon: 'success' });
      await this.loadOverview();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '创建失败';
      if (!confirmExceedWip && msg.includes('并行')) {
        this.setData({
          wipConfirmModal: true,
          wipPromptMessage: msg,
          pendingWipAction: { kind: 'create' },
        });
        return;
      }
      wx.showToast({ title: msg, icon: 'none' });
    }
  },

  onCreateProject() {
    if (!this.data.projNameInput.trim()) {
      wx.showToast({ title: '请填写项目名称', icon: 'none' });
      return;
    }
    void this.submitCreateProject(false);
  },

  async onMoveProjectStatus(e: WechatMiniprogram.PickerChange) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    const nextStatus = STATUS_TABS[Number(e.detail.value)]?.code ?? 'ideation';
    await this.submitMoveProject(id, nextStatus, false);
  },

  async submitMoveProject(id: string, status: PersonalProjectStatus, confirmExceedWip: boolean) {
    try {
      await requestApi({
        path: `/career/projects/${id}`,
        method: 'PUT',
        data: { status, confirmExceedWip },
      });
      this.setData({ activeStatus: status, activeStatusLabel: STATUS_LABELS[status], wipConfirmModal: false, pendingWipAction: null });
      wx.showToast({ title: `已移至「${STATUS_LABELS[status]}」`, icon: 'success' });
      await this.loadOverview();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '更新失败';
      if (!confirmExceedWip && msg.includes('并行')) {
        this.setData({
          wipConfirmModal: true,
          wipPromptMessage: msg,
          pendingWipAction: { kind: 'move', projectId: id, status },
        });
        return;
      }
      wx.showToast({ title: msg, icon: 'none' });
    }
  },

  onCancelWipModal() {
    this.setData({ wipConfirmModal: false, pendingWipAction: null });
  },

  onConfirmExceedWip() {
    const act = this.data.pendingWipAction;
    if (!act) return;
    if (act.kind === 'create') {
      void this.submitCreateProject(true);
    } else {
      void this.submitMoveProject(act.projectId, act.status, true);
    }
  },
});
