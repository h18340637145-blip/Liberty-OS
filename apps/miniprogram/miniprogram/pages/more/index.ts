import { requestApi } from '../../services/api';

Page({
  data: {
    hasActiveFamily: false,
    familyName: '双人家庭空间',
    pendingFamilyActions: 0,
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
        familyContext?: {
          hasActiveFamily: boolean;
          familyName: string | null;
          pendingIncomingTransferCount: number;
          pendingChangeApprovalCount: number;
        };
      }>({ path: '/console' });
      const fc = res.familyContext;
      this.setData({
        hasActiveFamily: Boolean(fc?.hasActiveFamily),
        familyName: fc?.familyName || '双人家庭空间',
        pendingFamilyActions:
          (fc?.pendingIncomingTransferCount ?? 0) + (fc?.pendingChangeApprovalCount ?? 0),
      });
    } catch {
      // handled globally
    }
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

  onStage3Tip() {
    wx.showToast({ title: '第三阶段模块，敬请期待', icon: 'none' });
  },
});
