import { FAMILY_INVITE_STORAGE_KEY } from '../../services/route-state';
import { loginWithWeChat, syncBootstrapConfig } from '../../services/api';

Page({
  data: {
    loading: false,
  },
  async onWeChatLogin() {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      await loginWithWeChat();
      await syncBootstrapConfig();
      const inviteCode = wx.getStorageSync(FAMILY_INVITE_STORAGE_KEY);
      if (typeof inviteCode === 'string' && inviteCode) {
        wx.redirectTo({ url: `/pages/family/index?inviteCode=${encodeURIComponent(inviteCode)}` });
      } else {
        wx.switchTab({ url: '/pages/console/index' });
      }
    } catch (err) {
      wx.showToast({
        title: err instanceof Error ? err.message : '微信登录失败',
        icon: 'none',
      });
    } finally {
      this.setData({ loading: false });
    }
  },
});
