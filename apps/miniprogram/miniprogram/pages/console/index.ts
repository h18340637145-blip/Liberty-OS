import { centsToYuanText, getMpToken, loginWithWeChat, requestApi } from '../../services/api';

interface ConsoleApiPayload {
  currentMonth: string;
  totalSavingsCents: number;
  pendingInitialAccountCount: number;
  lumpSumCalibrationPending?: boolean;
  lumpSumResidualCents?: number;
  salaryCents: number | null;
  estimatedExpenseCents: number | null;
  estimatedSurplusCents: number | null;
  surplusPendingReason: string | null;
  runway: {
    status: 'ready' | 'pending';
    availableReserveCents: number;
    suggestedMonthlyNecessaryCents: number;
    confirmedMonthlyNecessaryCents: number | null;
    runwayMonths: number | null;
    missingItems: string[];
  };
  announcement: { title: string } | null;
}

Page({
  data: {
    currentMonth: new Date().toISOString().slice(0, 7),
    announcementTitle: '',
    totalSavingsYuan: '0.00',
    pendingInitialCount: 0,
    lumpSumCalibrationPending: false,
    lumpSumResidualYuan: '0.00',
    salaryYuan: '--',
    estimatedExpenseYuan: '--',
    estimatedSurplusYuan: '--',
    surplusPendingReason: '待补充预计月到手工资',
    runwayStatus: 'pending' as 'ready' | 'pending',
    runwayMonths: 0,
    availableReserveYuan: '0.00',
    suggestedNecessaryYuan: '0.00',
    confirmedNecessaryYuan: '--',
    missingItems: [] as string[],
    showRunwayModal: false,
    voiceVisible: false,
  },

  onShow() {
    const tabBar = this.getTabBar?.() as
      | { setData?: (d: { selected: number; hidden?: boolean }) => void }
      | undefined;
    tabBar?.setData?.({ selected: 0, hidden: Boolean(this.data.voiceVisible) });
    void this.ensureAuthAndLoad();
  },

  noop() {
    // Prevent modal backdrop click through
  },

  async ensureAuthAndLoad() {
    try {
      if (!getMpToken()) {
        await loginWithWeChat();
      }
      const data = await requestApi<ConsoleApiPayload>({ path: '/console' });
      this.setData({
        currentMonth: data.currentMonth,
        announcementTitle: data.announcement?.title ?? '',
        totalSavingsYuan: centsToYuanText(data.totalSavingsCents),
        pendingInitialCount: data.pendingInitialAccountCount,
        lumpSumCalibrationPending: Boolean(data.lumpSumCalibrationPending),
        lumpSumResidualYuan: centsToYuanText(data.lumpSumResidualCents ?? 0),
        salaryYuan: centsToYuanText(data.salaryCents),
        estimatedExpenseYuan: centsToYuanText(data.estimatedExpenseCents),
        estimatedSurplusYuan: centsToYuanText(data.estimatedSurplusCents),
        surplusPendingReason: data.surplusPendingReason ?? '',
        runwayStatus: data.runway.status,
        runwayMonths: data.runway.runwayMonths ?? 0,
        availableReserveYuan: centsToYuanText(data.runway.availableReserveCents),
        suggestedNecessaryYuan: centsToYuanText(data.runway.suggestedMonthlyNecessaryCents),
        confirmedNecessaryYuan: centsToYuanText(data.runway.confirmedMonthlyNecessaryCents),
        missingItems: data.runway.missingItems,
      });
    } catch {
      // Redirect handled by requestApi or offline dev notice
    }
  },

  onToggleRunwayModal() {
    this.setData({ showRunwayModal: !this.data.showRunwayModal });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },

  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },

  onVoiceSaved() {
    void this.ensureAuthAndLoad();
  },

  onGoPlan() {
    this.setData({ showRunwayModal: false });
    wx.switchTab({ url: '/pages/plan/index' });
  },

  onGoFinanceAccounts() {
    wx.setStorageSync('liberty_finance_initial_tab', 'accounts');
    wx.switchTab({ url: '/pages/finance/index' });
  },

  onGoFinanceImport() {
    wx.setStorageSync('liberty_finance_initial_tab', 'import');
    wx.switchTab({ url: '/pages/finance/index' });
  },
});
