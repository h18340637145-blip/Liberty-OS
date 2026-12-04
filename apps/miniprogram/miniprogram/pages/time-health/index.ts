import { requestApi } from '../../services/api';
import type { AutonomousSubType, TimeBlockCategory } from '../../shared/index';

interface DayBlockView {
  id: string;
  category: TimeBlockCategory;
  categoryLabel: string;
  subType: AutonomousSubType | null;
  projectId: string | null;
  durationMinutes: number;
  hoursText: string;
  isConfirmed: boolean;
  isOvertime: boolean;
  note: string;
}

const CAT_LABELS: Record<TimeBlockCategory, string> = {
  sleep: '睡眠恢复',
  work_commute: '工作与通勤',
  family_social: '家庭与社交',
  chores: '日常杂务',
  autonomous: '自主支配',
};

const CAT_OPTIONS: ReadonlyArray<{ code: TimeBlockCategory; label: string }> = [
  { code: 'sleep', label: '睡眠恢复' },
  { code: 'work_commute', label: '工作与通勤' },
  { code: 'family_social', label: '家庭与社交' },
  { code: 'chores', label: '日常杂务' },
  { code: 'autonomous', label: '自主支配（学习/项目/运动/休息）' },
];

const SUB_OPTIONS: ReadonlyArray<{ code: AutonomousSubType; label: string }> = [
  { code: 'study', label: '学习进阶' },
  { code: 'project', label: '个人项目' },
  { code: 'exercise', label: '运动锻炼' },
  { code: 'rest', label: '主动休息' },
];

Page({
  data: {
    targetDate: new Date().toISOString().slice(0, 10),
    dayTypeLabel: '工作日',
    dayIsConfirmed: false,
    dayBlocks: [] as DayBlockView[],

    weeklyAutonomousHours: 0,
    weeklyAutonomousPct: 0,
    weeklyUnrecordedHours: 168,
    sleepPct: 0,
    workPct: 0,
    autoPct: 0,
    otherPct: 0,

    catOptions: CAT_OPTIONS,
    subOptions: SUB_OPTIONS,
    newCatIdx: 4,
    newSubIdx: 0,
    newHoursInput: '1.5',
    newIsOvertime: false,
    projects: [{ id: '', name: '不关联项目' }] as Array<{ id: string; name: string }>,
    selectedProjIdx: 0,

    sleepHoursInput: '7.5',
    exerciseSummaryInput: '',
    exerciseMinutesInput: '30',
    energyLabels: ['充沛', '疲惫', '生病'],
    energyCodes: ['energetic', 'tired', 'sick'] as const,
    energyIdx: 0,
    medicalMemoInput: '',

    twoWeekEvidence: [] as string[],
    voiceVisible: false,
  },

  onShow() {
    void this.loadOverview(this.data.targetDate);
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },
  onVoiceDraftConfirmed(
    e: WechatMiniprogram.CustomEvent<{
      title: string;
      stage2Draft?: { sleepHours?: number | null; exerciseMinutes?: number };
    }>
  ) {
    const d = e.detail.stage2Draft ?? {};
    this.setData({
      sleepHoursInput: d.sleepHours ? String(d.sleepHours) : this.data.sleepHoursInput,
      exerciseSummaryInput: e.detail.title || this.data.exerciseSummaryInput,
      exerciseMinutesInput: d.exerciseMinutes ? String(d.exerciseMinutes) : this.data.exerciseMinutesInput,
      voiceVisible: false,
    });
    wx.showToast({ title: '已预填健康快记，核对后点击保存', icon: 'none' });
  },

  async loadOverview(date: string) {
    try {
      const res = await requestApi<{
        targetDate: string;
        dayType: 'workday' | 'restday';
        dayIsConfirmed: boolean;
        dayBlocks: Array<{
          id: string;
          category: TimeBlockCategory;
          subType: AutonomousSubType | null;
          projectId: string | null;
          durationMinutes: number;
          isConfirmed: boolean;
          isOvertime: boolean;
          note: string;
        }>;
        weekly168: {
          confirmedMinutesByCategory: Record<TimeBlockCategory, number>;
          confirmedAutonomousHours: number;
          autonomousSharePercent: number;
          unrecordedHours: number;
        };
        dayHealthLog: {
          sleepHours: number | null;
          exerciseSummary: string;
          exerciseMinutes: number;
          energyState: 'energetic' | 'tired' | 'sick';
          medicalMemo: string | null;
        } | null;
        projects: Array<{ id: string; name: string }>;
        twoWeekCheck: { aiEvidenceLines: string[] };
      }>({ path: `/time-health/overview?date=${encodeURIComponent(date)}` });

      const mins = res.weekly168.confirmedMinutesByCategory;
      const pct = (m: number) => Math.min(100, Math.round((m / 10080) * 100));

      const hl = res.dayHealthLog;
      const eIdx = hl ? Math.max(0, ['energetic', 'tired', 'sick'].indexOf(hl.energyState)) : 0;

      this.setData({
        targetDate: res.targetDate,
        dayTypeLabel: res.dayType === 'restday' ? '休息日模板' : '工作日模板',
        dayIsConfirmed: res.dayIsConfirmed,
        dayBlocks: res.dayBlocks.map((b) => ({
          ...b,
          categoryLabel: CAT_LABELS[b.category],
          hoursText: (b.durationMinutes / 60).toFixed(1),
        })),
        weeklyAutonomousHours: res.weekly168.confirmedAutonomousHours,
        weeklyAutonomousPct: res.weekly168.autonomousSharePercent,
        weeklyUnrecordedHours: res.weekly168.unrecordedHours,
        sleepPct: pct(mins.sleep),
        workPct: pct(mins.work_commute),
        autoPct: pct(mins.autonomous),
        otherPct: pct(mins.family_social + mins.chores),
        projects: [{ id: '', name: '不关联项目' }, ...(res.projects ?? [])],
        sleepHoursInput: hl?.sleepHours !== null && hl?.sleepHours !== undefined ? String(hl.sleepHours) : '7.5',
        exerciseSummaryInput: hl?.exerciseSummary ?? '',
        exerciseMinutesInput: hl ? String(hl.exerciseMinutes) : '30',
        energyIdx: eIdx,
        medicalMemoInput: hl?.medicalMemo ?? '',
        twoWeekEvidence: res.twoWeekCheck.aiEvidenceLines ?? [],
      });
    } catch {
      // handled globally
    }
  },

  onDateChange(e: WechatMiniprogram.PickerChange) {
    const d = String(e.detail.value);
    this.setData({ targetDate: d });
    void this.loadOverview(d);
  },

  onBlockHoursInput(e: WechatMiniprogram.Input) {
    const idx = Number((e.currentTarget.dataset as { index: number }).index);
    const hrs = Number(e.detail.value);
    const mins = Number.isFinite(hrs) && hrs > 0 ? Math.round(hrs * 60) : 30;
    const list = [...this.data.dayBlocks];
    const target = list[idx];
    if (!target) return;
    list[idx] = { ...target, durationMinutes: mins, hoursText: e.detail.value };
    this.setData({ dayBlocks: list });
  },

  onNewCatChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ newCatIdx: Number(e.detail.value) });
  },
  onNewSubChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ newSubIdx: Number(e.detail.value) });
  },
  onNewHoursInput(e: WechatMiniprogram.Input) {
    this.setData({ newHoursInput: e.detail.value });
  },
  onProjPickChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedProjIdx: Number(e.detail.value) });
  },
  onToggleOvertime() {
    this.setData({ newIsOvertime: !this.data.newIsOvertime });
  },

  onAppendBlockToDraft() {
    const hrs = Number(this.data.newHoursInput);
    if (!Number.isFinite(hrs) || hrs <= 0) {
      wx.showToast({ title: '请输入有效小时数', icon: 'none' });
      return;
    }
    const cat = CAT_OPTIONS[this.data.newCatIdx]?.code ?? 'autonomous';
    const sub = cat === 'autonomous' ? (SUB_OPTIONS[this.data.newSubIdx]?.code ?? 'study') : null;
    const projId =
      cat === 'autonomous' && sub === 'project'
        ? (this.data.projects[this.data.selectedProjIdx]?.id || null)
        : null;
    const mins = Math.round(hrs * 60);

    const nextList: DayBlockView[] = [
      ...this.data.dayBlocks,
      {
        id: `local_${Date.now()}`,
        category: cat,
        categoryLabel: CAT_LABELS[cat],
        subType: sub,
        projectId: projId,
        durationMinutes: mins,
        hoursText: hrs.toFixed(1),
        isConfirmed: false,
        isOvertime: cat === 'work_commute' && this.data.newIsOvertime,
        note: '',
      },
    ];
    this.setData({ dayBlocks: nextList });
  },

  async onConfirmDayBlocks() {
    if (this.data.dayBlocks.length === 0) {
      wx.showToast({ title: '当日暂无可确认时段', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: '/time-health/day-blocks',
        method: 'PUT',
        data: {
          recordDate: this.data.targetDate,
          blocks: this.data.dayBlocks.map((b) => ({
            category: b.category,
            subType: b.subType,
            projectId: b.projectId,
            durationMinutes: b.durationMinutes,
            isOvertime: b.isOvertime,
            source: 'manual',
            note: b.note || undefined,
          })),
        },
      });
      wx.showToast({ title: '已确认计入 168h 实记', icon: 'success' });
      await this.loadOverview(this.data.targetDate);
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  onSleepInput(e: WechatMiniprogram.Input) {
    this.setData({ sleepHoursInput: e.detail.value });
  },
  onExSummaryInput(e: WechatMiniprogram.Input) {
    this.setData({ exerciseSummaryInput: e.detail.value });
  },
  onExMinInput(e: WechatMiniprogram.Input) {
    this.setData({ exerciseMinutesInput: e.detail.value });
  },
  onEnergyChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ energyIdx: Number(e.detail.value) });
  },
  onMedicalInput(e: WechatMiniprogram.Input) {
    this.setData({ medicalMemoInput: e.detail.value });
  },

  async onSaveHealthLog() {
    const sh = Number(this.data.sleepHoursInput);
    const exMins = Math.max(0, Math.round(Number(this.data.exerciseMinutesInput) || 0));
    try {
      await requestApi({
        path: '/time-health/health-logs',
        method: 'PUT',
        data: {
          recordDate: this.data.targetDate,
          sleepHours: Number.isFinite(sh) && sh >= 0 ? sh : null,
          exerciseSummary: this.data.exerciseSummaryInput.trim(),
          exerciseMinutes: exMins,
          energyState: this.data.energyCodes[this.data.energyIdx] ?? 'energetic',
          medicalMemo: this.data.medicalMemoInput.trim() || null,
        },
      });
      wx.showToast({ title: '当日健康日志已确认', icon: 'success' });
      await this.loadOverview(this.data.targetDate);
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },
});
