import { requestApi } from '../../services/api';

Page({
  data: {
    hasActiveFamily: false,
    familyName: '双人家庭空间',
    pendingFamilyActions: 0,
    unreadNotificationCount: 0,
  },

  onShow() {
    const tabBar = this.getTabBar?.() as
      | { setData?: (d: { selected: number; hidden?: boolean }) => void }
      | undefined;
    tabBar?.setData?.({ selected: 3, hidden: false });
    void this.loadBadges();
  },

  async loadBadges() {
    try {
      const res = await requestApi<{
        unreadNotificationCount?: number;
        familyContext?: {
          hasActiveFamily: boolean;
          familyName: string | null;
          pendingIncomingTransferCount: number;
          pendingChangeApprovalCount: number;
        };
      }>({ path: '/console' });
      const fc = res.familyContext;
      this.setData({
        unreadNotificationCount: Number(res.unreadNotificationCount ?? 0),
        hasActiveFamily: Boolean(fc?.hasActiveFamily),
        familyName: fc?.familyName || '双人家庭空间',
        pendingFamilyActions:
          (fc?.pendingIncomingTransferCount ?? 0) + (fc?.pendingChangeApprovalCount ?? 0),
      });
    } catch {
      // handled globally
    }
  },

  onGoNotifications() {
    wx.navigateTo({ url: '/pages/notifications/index' });
  },

  onGoSimulator() {
    wx.navigateTo({ url: '/pages/simulator/index' });
  },

  onGoFamily() {
    wx.navigateTo({ url: '/pages/family/index' });
  },

  onGoAiReview() {
    wx.navigateTo({ url: '/pages/ai-review/index' });
  },

  onGoCareer() {
    wx.navigateTo({ url: '/pages/career/index' });
  },

  onGoTimeHealth() {
    wx.navigateTo({ url: '/pages/time-health/index' });
  },
});
