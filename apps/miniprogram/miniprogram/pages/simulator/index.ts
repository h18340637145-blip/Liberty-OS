import { centsToYuanText, requestApi, yuanInputToCents } from '../../services/api';
import { type SimulationOneOffEvent, simulateFutureAssets } from '../../shared/index';

interface ProjectionView {
  yearOffset: number;
  calendarYear: number;
  netDeltaYuan: string;
  endingReserveYuan: string;
  endingWanText: string;
  isDeficit: boolean;
}

function salarySliderMax(yuan: number): number {
  return Math.max(40_000, Math.ceil(yuan / 500) * 500);
}

Page({
  data: {
    voiceVisible: false,
    baselineReserveCents: 10_000_000,
    baselineSalaryCents: 1_100_000,
    baselineExpenseCents: 665_500,

    years: 5,
    monthlySalaryYuan: 11000,
    monthlySalaryMaxYuan: 40_000,
    sliderExpenseYuan: 6600,
    manualExactExpenseYuan: '',
    annualExtraYuan: '0',

    events: [] as Array<SimulationOneOffEvent & { amountYuan: string }>,
    eventName: '',
    eventYearOffset: 2,
    eventAmountYuan: '',

    finalReserveYuan: '0.00',
    finalReserveWan: '0.00',
    effectiveMonthlyExpenseYuan: '0.00',
    firstDeficitYearOffset: null as number | null,
    projections: [] as ProjectionView[],
  },

  onLoad() {
    void this.loadRealBaseline();
  },

  async loadRealBaseline() {
    try {
      const res = await requestApi<{
        totalSavingsCents: number;
        salaryCents: number | null;
        estimatedExpenseCents: number | null;
      }>({ path: '/console' });
      const reserve = Number(res.totalSavingsCents ?? 0);
      const sal = res.salaryCents ?? 1_100_000;
      const exp = res.estimatedExpenseCents ?? 665_500;
      this.setData({
        baselineReserveCents: reserve,
        baselineSalaryCents: sal,
        baselineExpenseCents: exp,
        monthlySalaryYuan: Math.round(sal / 100),
        monthlySalaryMaxYuan: salarySliderMax(sal / 100),
        sliderExpenseYuan: Math.round(exp / 100),
        manualExactExpenseYuan: '',
      });
      this.recompute();
    } catch {
      this.recompute();
    }
  },

  recompute() {
    const manualTrimmed = this.data.manualExactExpenseYuan.trim();
    const manualExactCents = manualTrimmed.length > 0 ? yuanInputToCents(manualTrimmed) : null;
    const sim = simulateFutureAssets({
      initialReserveCents: this.data.baselineReserveCents,
      monthlySalaryCents: Math.round(this.data.monthlySalaryYuan * 100),
      annualExtraIncomeCents: yuanInputToCents(this.data.annualExtraYuan),
      sliderMonthlyExpenseCents: Math.round(this.data.sliderExpenseYuan * 100),
      manualExactMonthlyExpenseCents: manualExactCents,
      years: this.data.years,
      oneOffEvents: this.data.events,
    });

    const curYear = new Date().getFullYear();
    const projections: ProjectionView[] = sim.projections.map((p) => ({
      yearOffset: p.yearOffset,
      calendarYear: curYear + p.yearOffset,
      netDeltaYuan: `${p.netDeltaCents >= 0 ? '+' : ''}${(p.netDeltaCents / 100).toFixed(2)}`,
      endingReserveYuan: centsToYuanText(p.endingReserveCents),
      endingWanText: (p.endingReserveCents / 1_000_000).toFixed(2),
      isDeficit: p.endingReserveCents < 0,
    }));

    this.setData({
      finalReserveYuan: centsToYuanText(sim.finalReserveCents),
      finalReserveWan: String(sim.finalReserveWanYuan),
      effectiveMonthlyExpenseYuan: centsToYuanText(sim.effectiveMonthlyExpenseCents),
      firstDeficitYearOffset: sim.firstDeficitYearOffset,
      projections,
    });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },
  onVoiceDraftConfirmed(e: WechatMiniprogram.CustomEvent) {
    const detail = e.detail as {
      amountCents?: number;
      stage2Draft?: {
        simulatorYears?: number;
        simulatorMonthlySalaryCents?: number | null;
        simulatorUnemployedMonths?: number;
      };
    };
    const nextYears = detail.stage2Draft?.simulatorYears ?? this.data.years;
    const unemployedMonths = detail.stage2Draft?.simulatorUnemployedMonths ?? 0;
    const rawSalCents =
      detail.stage2Draft && 'simulatorMonthlySalaryCents' in detail.stage2Draft
        ? detail.stage2Draft.simulatorMonthlySalaryCents
        : detail.amountCents;
    const nextSalCents =
      (rawSalCents === null || rawSalCents === undefined) && unemployedMonths > 0 ? 0 : rawSalCents;
    this.setData({
      voiceVisible: false,
      years: nextYears,
      eventYearOffset: Math.min(nextYears, this.data.eventYearOffset),
      ...(nextSalCents !== undefined && nextSalCents !== null && nextSalCents >= 0
        ? {
            monthlySalaryYuan: Math.round(nextSalCents / 100),
            monthlySalaryMaxYuan: salarySliderMax(Math.max(this.data.baselineSalaryCents, nextSalCents) / 100),
          }
        : {}),
    });
    this.recompute();
    wx.showToast({
      title: unemployedMonths > 0 ? `已应用推演假设（含停薪 ${unemployedMonths} 个月冲击）` : '已应用推演假设参数',
      icon: 'none',
    });
  },

  onYearsChange(e: WechatMiniprogram.SliderChange) {
    const years = Number(e.detail.value);
    this.setData({ years, eventYearOffset: Math.min(years, this.data.eventYearOffset) });
    this.recompute();
  },
  onSalarySliderChange(e: WechatMiniprogram.SliderChange) {
    this.setData({ monthlySalaryYuan: Number(e.detail.value) });
    this.recompute();
  },
  onExpenseSliderChange(e: WechatMiniprogram.SliderChange) {
    this.setData({ sliderExpenseYuan: Number(e.detail.value), manualExactExpenseYuan: '' });
    this.recompute();
  },
  onManualExpenseInput(e: WechatMiniprogram.Input) {
    this.setData({ manualExactExpenseYuan: e.detail.value });
    this.recompute();
  },
  onAnnualExtraInput(e: WechatMiniprogram.Input) {
    this.setData({ annualExtraYuan: e.detail.value });
    this.recompute();
  },

  onZeroSalaryShock() {
    this.setData({ monthlySalaryYuan: 0 });
    this.recompute();
    wx.showToast({ title: '已切换 0 月薪失业压力测试', icon: 'none' });
  },

  onResetBaseline() {
    this.setData({
      years: 5,
      eventYearOffset: Math.min(5, this.data.eventYearOffset),
      monthlySalaryMaxYuan: salarySliderMax(this.data.baselineSalaryCents / 100),
      monthlySalaryYuan: Math.round(this.data.baselineSalaryCents / 100),
      sliderExpenseYuan: Math.round(this.data.baselineExpenseCents / 100),
      manualExactExpenseYuan: '',
      annualExtraYuan: '0',
      events: [],
    });
    this.recompute();
    wx.showToast({ title: '已恢复真实账本基线', icon: 'success' });
  },

  onEventNameInput(e: WechatMiniprogram.Input) {
    this.setData({ eventName: e.detail.value });
  },
  onEventYearChange(e: WechatMiniprogram.SliderChange) {
    this.setData({ eventYearOffset: Number(e.detail.value) });
  },
  onEventAmtInput(e: WechatMiniprogram.Input) {
    this.setData({ eventAmountYuan: e.detail.value });
  },

  onAddEvent() {
    const cents = yuanInputToCents(this.data.eventAmountYuan);
    if (!this.data.eventName.trim() || cents <= 0) {
      wx.showToast({ title: '请填写大额事项与金额', icon: 'none' });
      return;
    }
    const ev = {
      id: `ev_${Date.now()}`,
      name: this.data.eventName.trim(),
      yearOffset: Math.min(this.data.years, Math.max(1, this.data.eventYearOffset)),
      amountCents: cents,
      amountYuan: (cents / 100).toFixed(0),
    };
    this.setData({
      events: [...this.data.events, ev],
      eventName: '',
      eventAmountYuan: '',
    });
    this.recompute();
  },

  onRemoveEvent(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    this.setData({ events: this.data.events.filter((ev) => ev.id !== id) });
    this.recompute();
  },
});
