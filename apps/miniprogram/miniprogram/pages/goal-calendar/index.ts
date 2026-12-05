import { centsToYuanText, requestApi } from '../../services/api';
import { getMonthRangeIso } from '../../shared/index';

type DailyMarkStatus = 'achieved' | 'missed';
type CellStatus = 'achieved' | 'missed' | 'unmarked';

interface CalendarCell {
  key: string;
  isBlank: boolean;
  date: string;
  dayNum: number;
  inRange: boolean;
  isFuture: boolean;
  isToday: boolean;
  locked: boolean;
  status: CellStatus;
  symbol: string;
}

interface AncestorProgressView {
  id: string;
  level: string;
  levelLabel: string;
  title: string;
  periodKey: string;
  state: 'ready' | 'pending_monthly_breakdown';
  plannedDays: number;
  achievedDays: number;
  progressPercent: number | null;
}

interface CalendarApiResponse {
  goal: {
    id: string;
    title: string;
    periodKey: string;
    startDate: string;
    endDate: string;
    quantifyByAmount: boolean;
    metricType: string;
  };
  yearMonth: string;
  today: string;
  dailyMarks: Record<string, DailyMarkStatus>;
  calendarProgress: {
    state: 'ready' | 'pending_monthly_breakdown';
    plannedDays: number;
    achievedDays: number;
    missedDays: number;
    unmarkedDays: number;
    progressPercent: number | null;
  };
  amountProgress: {
    metricType: string;
    currentCents: number;
    targetCents: number;
    progressPercent: number;
  } | null;
  ancestors: Array<{
    id: string;
    level: string;
    title: string;
    periodKey: string;
    calendarProgress: {
      state: 'ready' | 'pending_monthly_breakdown';
      plannedDays: number;
      achievedDays: number;
      progressPercent: number | null;
    };
  }>;
}

const LEVEL_LABELS: Record<string, string> = {
  five_year: '五年目标',
  annual: '年度目标',
  quarterly: '季度目标',
  monthly: '月度目标',
};

const METRIC_LABELS: Record<string, string> = {
  total_savings_stock: '总储蓄存量',
  period_net_savings: '周期净储蓄增量',
  income_target: '周期收入目标',
};

function buildCalendarGrid(params: {
  yearMonth: string;
  startDate: string;
  endDate: string;
  today: string;
  marks: Record<string, DailyMarkStatus>;
}): {
  cells: CalendarCell[];
  plannedDays: number;
  achievedDays: number;
  missedDays: number;
  unmarkedDays: number;
  progressPercent: number;
} {
  const { yearMonth, startDate, endDate, today, marks } = params;
  const { daysInMonth } = getMonthRangeIso(yearMonth);
  const [yStr, mStr] = yearMonth.split('-');
  const firstUtcDay = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 1)).getUTCDay();
  // Monday = 0 ... Sunday = 6
  const leadingBlanks = (firstUtcDay + 6) % 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < leadingBlanks; i++) {
    cells.push({
      key: `blank_${i}`,
      isBlank: true,
      date: '',
      dayNum: 0,
      inRange: false,
      isFuture: false,
      isToday: false,
      locked: true,
      status: 'unmarked',
      symbol: '',
    });
  }

  let plannedDays = 0;
  let achievedDays = 0;
  let missedDays = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${yearMonth}-${String(d).padStart(2, '0')}`;
    const inRange = date >= startDate && date <= endDate;
    const isFuture = date > today;
    const isToday = date === today;
    const locked = !inRange || isFuture;
    const rawStatus: CellStatus = inRange && marks[date] ? marks[date]! : 'unmarked';

    if (inRange) {
      plannedDays += 1;
      if (rawStatus === 'achieved') achievedDays += 1;
      else if (rawStatus === 'missed') missedDays += 1;
    }

    cells.push({
      key: date,
      isBlank: false,
      date,
      dayNum: d,
      inRange,
      isFuture,
      isToday,
      locked,
      status: rawStatus,
      symbol: rawStatus === 'achieved' ? '✓' : rawStatus === 'missed' ? '×' : '',
    });
  }

  const unmarkedDays = Math.max(0, plannedDays - achievedDays - missedDays);
  const progressPercent = plannedDays > 0 ? Math.round((achievedDays / plannedDays) * 100) : 0;

  return {
    cells,
    plannedDays,
    achievedDays,
    missedDays,
    unmarkedDays,
    progressPercent,
  };
}

Page({
  data: {
    goalId: '',
    loading: true,
    saving: false,
    goalTitle: '',
    yearMonth: '',
    startDate: '',
    endDate: '',
    today: '',

    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    cells: [] as CalendarCell[],
    plannedDays: 0,
    achievedDays: 0,
    missedDays: 0,
    unmarkedDays: 0,
    progressPercent: 0,

    hasAmountProgress: false,
    amountMetricLabel: '',
    amountCurrentYuan: '0.00',
    amountTargetYuan: '0.00',
    amountProgressPercent: 0,

    ancestors: [] as AncestorProgressView[],

    savedMarks: {} as Record<string, DailyMarkStatus>,
    draftMarks: {} as Record<string, DailyMarkStatus>,
    dirtyCount: 0,
  },

  onLoad(options: Record<string, string | undefined>) {
    const id = options.id ?? '';
    if (!id) {
      wx.showToast({ title: '缺少目标参数', icon: 'none' });
      wx.navigateBack();
      return;
    }
    this.setData({ goalId: id });
    void this.loadCalendar(id);
  },

  applyServerSnapshot(res: CalendarApiResponse) {
    const savedMarks: Record<string, DailyMarkStatus> = { ...(res.dailyMarks ?? {}) };
    const draftMarks: Record<string, DailyMarkStatus> = { ...savedMarks };
    // 兼容旧版服务端 PUT 响应未返回 yearMonth / today 的情况
    const yearMonth = res.yearMonth || res.goal.startDate.slice(0, 7) || this.data.yearMonth;
    const today = res.today || this.data.today;
    const grid = buildCalendarGrid({
      yearMonth,
      startDate: res.goal.startDate,
      endDate: res.goal.endDate,
      today,
      marks: draftMarks,
    });

    const ancestors: AncestorProgressView[] = (res.ancestors ?? []).map((a) => ({
      id: a.id,
      level: a.level,
      levelLabel: LEVEL_LABELS[a.level] ?? a.level,
      title: a.title,
      periodKey: a.periodKey,
      state: a.calendarProgress.state,
      plannedDays: a.calendarProgress.plannedDays,
      achievedDays: a.calendarProgress.achievedDays,
      progressPercent: a.calendarProgress.progressPercent,
    }));

    this.setData({
      loading: false,
      goalTitle: res.goal.title,
      yearMonth,
      startDate: res.goal.startDate,
      endDate: res.goal.endDate,
      today,
      savedMarks,
      draftMarks,
      dirtyCount: 0,
      cells: grid.cells,
      plannedDays: grid.plannedDays,
      achievedDays: grid.achievedDays,
      missedDays: grid.missedDays,
      unmarkedDays: grid.unmarkedDays,
      progressPercent: grid.progressPercent,
      hasAmountProgress: Boolean(res.amountProgress),
      amountMetricLabel: res.amountProgress
        ? (METRIC_LABELS[res.amountProgress.metricType] ?? res.amountProgress.metricType)
        : '',
      amountCurrentYuan: res.amountProgress ? centsToYuanText(res.amountProgress.currentCents) : '0.00',
      amountTargetYuan: res.amountProgress ? centsToYuanText(res.amountProgress.targetCents) : '0.00',
      amountProgressPercent: res.amountProgress ? res.amountProgress.progressPercent : 0,
      ancestors,
    });
  },

  async loadCalendar(goalId: string) {
    this.setData({ loading: true });
    try {
      const res = await requestApi<CalendarApiResponse>({
        path: `/goals/${goalId}/calendar`,
      });
      this.applyServerSnapshot(res);
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err instanceof Error ? err.message : '加载日历失败', icon: 'none' });
    }
  },

  computeDirtyMarks(
    saved: Record<string, DailyMarkStatus>,
    draft: Record<string, DailyMarkStatus>
  ): Array<{ date: string; status: CellStatus }> {
    const keys = new Set<string>([...Object.keys(saved), ...Object.keys(draft)]);
    const diff: Array<{ date: string; status: CellStatus }> = [];
    for (const date of keys) {
      const before = saved[date] ?? 'unmarked';
      const after = draft[date] ?? 'unmarked';
      if (before !== after) {
        diff.push({ date, status: after });
      }
    }
    return diff;
  },

  onTapCell(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as {
      date: string;
      inRange: boolean;
      isFuture: boolean;
      status: CellStatus;
    };
    if (this.data.saving) return;
    if (!ds.date) return;
    if (!ds.inRange) {
      wx.showToast({ title: '该日期不在月度目标起止范围内', icon: 'none' });
      return;
    }
    if (ds.isFuture) {
      wx.showToast({ title: '未来日期不可提前标记达成或未达成', icon: 'none' });
      return;
    }

    const nextMarks: Record<string, DailyMarkStatus> = { ...this.data.draftMarks };
    if (ds.status === 'unmarked') {
      nextMarks[ds.date] = 'achieved';
    } else if (ds.status === 'achieved') {
      nextMarks[ds.date] = 'missed';
    } else {
      delete nextMarks[ds.date];
    }

    const grid = buildCalendarGrid({
      yearMonth: this.data.yearMonth,
      startDate: this.data.startDate,
      endDate: this.data.endDate,
      today: this.data.today,
      marks: nextMarks,
    });
    const diff = this.computeDirtyMarks(this.data.savedMarks, nextMarks);
    if (diff.length > 0 && this.data.dirtyCount === 0) {
      wx.enableAlertBeforeUnload?.({ message: '还有未保存的打卡变更，确定离开吗？' });
    } else if (diff.length === 0 && this.data.dirtyCount > 0) {
      wx.disableAlertBeforeUnload?.({});
    }

    this.setData({
      draftMarks: nextMarks,
      dirtyCount: diff.length,
      cells: grid.cells,
      plannedDays: grid.plannedDays,
      achievedDays: grid.achievedDays,
      missedDays: grid.missedDays,
      unmarkedDays: grid.unmarkedDays,
      progressPercent: grid.progressPercent,
    });
  },

  onRevertDraft() {
    if (this.data.saving) return;
    wx.disableAlertBeforeUnload?.({});
    const restored: Record<string, DailyMarkStatus> = { ...this.data.savedMarks };
    const grid = buildCalendarGrid({
      yearMonth: this.data.yearMonth,
      startDate: this.data.startDate,
      endDate: this.data.endDate,
      today: this.data.today,
      marks: restored,
    });
    this.setData({
      draftMarks: restored,
      dirtyCount: 0,
      cells: grid.cells,
      plannedDays: grid.plannedDays,
      achievedDays: grid.achievedDays,
      missedDays: grid.missedDays,
      unmarkedDays: grid.unmarkedDays,
      progressPercent: grid.progressPercent,
    });
    wx.showToast({ title: '已恢复到上次已保存状态', icon: 'none' });
  },

  async onSaveCalendar() {
    if (this.data.saving) return;
    const diff = this.computeDirtyMarks(this.data.savedMarks, this.data.draftMarks);
    if (diff.length === 0) {
      wx.showToast({ title: '当前没有未保存的日期变更', icon: 'none' });
      return;
    }

    this.setData({ saving: true });
    let res: CalendarApiResponse;
    try {
      res = await requestApi<CalendarApiResponse>({
        path: `/goals/${this.data.goalId}/calendar`,
        method: 'PUT',
        data: { marks: diff },
      });
    } catch (err) {
      wx.disableAlertBeforeUnload?.({});
      // 保存失败时恢复上次已保存的快照。
      const rollback: Record<string, DailyMarkStatus> = { ...this.data.savedMarks };
      const grid = buildCalendarGrid({
        yearMonth: this.data.yearMonth,
        startDate: this.data.startDate,
        endDate: this.data.endDate,
        today: this.data.today,
        marks: rollback,
      });
      this.setData({
        saving: false,
        draftMarks: rollback,
        dirtyCount: 0,
        cells: grid.cells,
        plannedDays: grid.plannedDays,
        achievedDays: grid.achievedDays,
        missedDays: grid.missedDays,
        unmarkedDays: grid.unmarkedDays,
        progressPercent: grid.progressPercent,
      });
      wx.showModal({
        title: '保存失败，已自动回滚',
        content: `${err instanceof Error ? err.message : '网络异常'}。日历网格已回滚至上次已保存状态，请检查后重试。`,
        showCancel: false,
      });
      return;
    }

    wx.disableAlertBeforeUnload?.({});
    // 服务端已成功保存：渲染异常时不再误判为保存失败，而是重新拉取最新快照
    try {
      this.applyServerSnapshot(res);
      this.setData({ saving: false });
      wx.showToast({ title: '日历已保存并刷新进度树', icon: 'success' });
    } catch {
      this.setData({ saving: false });
      wx.showToast({ title: '日历已保存', icon: 'success' });
      await this.loadCalendar(this.data.goalId);
    }
  },
});
