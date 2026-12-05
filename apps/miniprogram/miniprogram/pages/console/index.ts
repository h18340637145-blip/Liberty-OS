import { FINANCE_TAB_STORAGE_KEY } from '../../services/route-state';
import { getLocalYearMonth } from '../../services/local-date';
import { centsToYuanText, getMpToken, loginWithWeChat, requestApi } from '../../services/api';

interface ConsoleApiPayload {
  currentMonth: string;
  unreadNotificationCount?: number;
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
  familyContext?: {
    hasActiveFamily: boolean;
    familyId: string | null;
    familyName: string | null;
    pendingIncomingTransferCount: number;
    pendingChangeApprovalCount: number;
  };
  goalSummary?: {
    activeGoalCount: number;
    monthlyGoalCount?: number;
    monthlyAchievedDays?: number;
    monthlyPlannedDays?: number;
    monthlyProgressPercent?: number | null;
    pendingActionCount?: number;
  };
}

interface FamilyOverviewPayload {
  overview: {
    isEffectiveInTargetMonth: boolean;
    familySavingsCents: number;
    familySalaryCents: number;
    rentPendingConfirm: boolean;
    jointRentBudgetCents: number | null;
    familyEssentialBaselineCents: number | null;
    familyEstimatedExpenseCents: number | null;
    familyEstimatedSurplusCents: number | null;
  } | null;
}

Page({
  data: {
    currentMonth: getLocalYearMonth(),
    unreadNotificationCount: 0,
    viewScope: 'personal' as 'personal' | 'family',
    hasActiveFamily: false,
    familyName: '',
    familyPendingTransferCount: 0,
    familyPendingChangeCount: 0,
    familySavingsYuan: '0.00',
    familySalaryYuan: '--',
    familyExpenseYuan: '--',
    familySurplusYuan: '--',
    familyRentPendingConfirm: false,
    activeGoalCount: 0,
    monthlyGoalCount: 0,
    monthlyCalendarSummaryText: '点击查看目标树',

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

  async onPullDownRefresh() {
    try {
      await this.ensureAuthAndLoad();
    } finally {
      wx.stopPullDownRefresh();
    }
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
      const hasFam = Boolean(data.familyContext?.hasActiveFamily);
      const monthlyPlanned = data.goalSummary?.monthlyPlannedDays ?? 0;
      const monthlyAchieved = data.goalSummary?.monthlyAchievedDays ?? 0;
      const monthlyPct = data.goalSummary?.monthlyProgressPercent;
      const monthlyCalendarSummaryText =
        monthlyPlanned > 0 && monthlyPct !== null && monthlyPct !== undefined
          ? `本月日历 ${monthlyAchieved}/${monthlyPlanned} 天 · ${monthlyPct}%`
          : '待拆解本月目标日历';
      this.setData({
        currentMonth: data.currentMonth,
        unreadNotificationCount: Number(data.unreadNotificationCount ?? 0),
        hasActiveFamily: hasFam,
        viewScope: hasFam ? this.data.viewScope : 'personal',
        familyName: data.familyContext?.familyName ?? '双人家庭空间',
        familyPendingTransferCount: data.familyContext?.pendingIncomingTransferCount ?? 0,
        familyPendingChangeCount: data.familyContext?.pendingChangeApprovalCount ?? 0,
        activeGoalCount: data.goalSummary?.activeGoalCount ?? 0,
        monthlyGoalCount: data.goalSummary?.monthlyGoalCount ?? 0,
        monthlyCalendarSummaryText,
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

      if (hasFam) {
        const famOv = await requestApi<FamilyOverviewPayload>({
          path: `/family/overview?month=${data.currentMonth}`,
        });
        if (famOv.overview) {
          this.setData({
            familySavingsYuan: centsToYuanText(famOv.overview.familySavingsCents),
            familySalaryYuan: centsToYuanText(famOv.overview.familySalaryCents),
            familyExpenseYuan: centsToYuanText(famOv.overview.familyEstimatedExpenseCents),
            familySurplusYuan: centsToYuanText(famOv.overview.familyEstimatedSurplusCents),
            familyRentPendingConfirm: Boolean(famOv.overview.rentPendingConfirm),
          });
        }
      }
    } catch {
      // Redirect handled by requestApi or offline dev notice
    }
  },

  onSwitchScope(e: WechatMiniprogram.BaseEvent) {
    const scope = (e.currentTarget.dataset as { scope: 'personal' | 'family' }).scope;
    this.setData({ viewScope: scope });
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

  onGoGoals() {
    wx.switchTab({ url: '/pages/goals/index' });
  },

  onGoFamily() {
    wx.navigateTo({ url: '/pages/family/index' });
  },

  onGoSimulator() {
    wx.navigateTo({ url: '/pages/simulator/index' });
  },

  onGoAiReview() {
    wx.navigateTo({ url: '/pages/ai-review/index' });
  },

  onGoNotifications() {
    wx.navigateTo({ url: '/pages/notifications/index' });
  },

  onGoFinanceAccounts() {
    wx.setStorageSync(FINANCE_TAB_STORAGE_KEY, 'accounts');
    wx.switchTab({ url: '/pages/finance/index' });
  },

  onGoFinanceImport() {
    wx.setStorageSync(FINANCE_TAB_STORAGE_KEY, 'import');
    wx.switchTab({ url: '/pages/finance/index' });
  },
});
