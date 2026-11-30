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
      wx.switchTab({ url: '/pages/console/index' });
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
