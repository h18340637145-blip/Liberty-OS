import { requestApi } from '../../services/api';

interface NotificationView {
  id: string;
  category: string;
  categoryBadge: string;
  title: string;
  summary: string;
  metricLabel: string;
  targetRoute: string;
  isRead: boolean;
  triggerDateText: string;
}

const FILTER_TABS = [
  { code: 'all', label: '全部' },
  { code: 'unread', label: '未读' },
  { code: 'finance_alert', label: '财务预警' },
  { code: 'family_collab', label: '家庭协作' },
  { code: 'system_notice', label: '系统通知' },
] as const;

const TAB_ROUTES = new Set([
  '/pages/console/index',
  '/pages/finance/index',
  '/pages/goals/index',
  '/pages/more/index',
  '/pages/plan/index',
]);

Page({
  data: {
    filterTabs: FILTER_TABS,
    activeFilter: 'all',
    unreadCount: 0,
    notifications: [] as NotificationView[],

    remTitleInput: '',
    remTriggerDate: new Date().toISOString().slice(0, 10),

    renewalAdvanceDaysInput: '3',
    runwayWarnMonthsInput: '3.0',
    wechatSubEnabled: false,
    voiceVisible: false,
  },

  onShow() {
    void this.loadNotifications(this.data.activeFilter);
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
      stage2Draft?: { triggerDate?: string };
    }>
  ) {
    this.setData({
      remTitleInput: e.detail.title || '',
      remTriggerDate: e.detail.stage2Draft?.triggerDate || this.data.remTriggerDate,
      voiceVisible: false,
    });
    wx.showToast({ title: '已预填提醒事项', icon: 'none' });
  },

  async loadNotifications(filter: string) {
    try {
      const res = await requestApi<{
        unreadCount: number;
        settings: {
          renewalAdvanceDays: number;
          runwayWarnMonths: number;
          wechatSubEnabled: boolean;
        };
        notifications: Array<{
          id: string;
          category: string;
          title: string;
          summary: string;
          metricLabel: string;
          targetRoute: string;
          isRead: boolean;
          triggerAt: string;
        }>;
      }>({ path: `/notifications?category=${encodeURIComponent(filter)}` });

      this.setData({
        unreadCount: res.unreadCount,
        renewalAdvanceDaysInput: String(res.settings.renewalAdvanceDays),
        runwayWarnMonthsInput: String(res.settings.runwayWarnMonths),
        wechatSubEnabled: res.settings.wechatSubEnabled,
        notifications: res.notifications.map((n) => ({
          id: n.id,
          category: n.category,
          categoryBadge:
            n.category === 'finance_alert'
              ? '财务预警'
              : n.category === 'family_collab'
                ? '家庭协作'
                : n.category === 'custom_reminder'
                  ? '自定义备忘'
                  : '系统通知',
          title: n.title,
          summary: n.summary,
          metricLabel: n.metricLabel,
          targetRoute: n.targetRoute || '/pages/console/index',
          isRead: n.isRead,
          triggerDateText: String(n.triggerAt || '').slice(0, 10),
        })),
      });
    } catch {
      // handled globally
    }
  },

  onSwitchFilter(e: WechatMiniprogram.BaseEvent) {
    const code = (e.currentTarget.dataset as { code: string }).code;
    this.setData({ activeFilter: code });
    void this.loadNotifications(code);
  },

  async onMarkAllRead() {
    try {
      await requestApi({
        path: '/notifications/read',
        method: 'POST',
        data: { markAll: true },
      });
      wx.showToast({ title: '已全部标为已读', icon: 'success' });
      await this.loadNotifications(this.data.activeFilter);
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '操作失败', icon: 'none' });
    }
  },

  async onTapNotificationCard(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; route: string; read: boolean };
    if (!ds.read) {
      try {
        await requestApi({
          path: '/notifications/read',
          method: 'POST',
          data: { notificationIds: [ds.id] },
        });
      } catch {
        // non-blocking
      }
    }
    const route = ds.route || '/pages/console/index';
    if (TAB_ROUTES.has(route)) {
      wx.switchTab({ url: route });
    } else {
      wx.navigateTo({ url: route });
    }
  },

  onRemTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ remTitleInput: e.detail.value });
  },
  onRemDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ remTriggerDate: String(e.detail.value) });
  },

  async onCreateReminder() {
    if (!this.data.remTitleInput.trim()) {
      wx.showToast({ title: '请填写备忘提醒内容', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: '/notifications/reminders',
        method: 'POST',
        data: {
          title: this.data.remTitleInput.trim(),
          triggerDate: this.data.remTriggerDate,
        },
      });
      this.setData({ remTitleInput: '' });
      wx.showToast({ title: '提醒事项已添加', icon: 'success' });
      await this.loadNotifications(this.data.activeFilter);
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  onAdvDaysInput(e: WechatMiniprogram.Input) {
    this.setData({ renewalAdvanceDaysInput: e.detail.value });
  },
  onRunwayWarnInput(e: WechatMiniprogram.Input) {
    this.setData({ runwayWarnMonthsInput: e.detail.value });
  },

  onToggleWechatSub() {
    const nextVal = !this.data.wechatSubEnabled;
    const reqSub = (wx as unknown as { requestSubscribeMessage?: (opts: { tmplIds: string[]; complete: () => void }) => void })
      .requestSubscribeMessage;
    if (nextVal && typeof reqSub === 'function') {
      reqSub({
        tmplIds: [],
        complete: () => {
          this.setData({ wechatSubEnabled: nextVal });
        },
      });
      return;
    }
    this.setData({ wechatSubEnabled: nextVal });
  },

  async onSaveSettings() {
    const adv = Math.min(30, Math.max(1, Math.round(Number(this.data.renewalAdvanceDaysInput) || 3)));
    const rw = Math.min(60, Math.max(0, Number(this.data.runwayWarnMonthsInput) || 3.0));
    try {
      await requestApi({
        path: '/notifications/settings',
        method: 'PUT',
        data: {
          renewalAdvanceDays: adv,
          runwayWarnMonths: rw,
          wechatSubEnabled: this.data.wechatSubEnabled,
        },
      });
      wx.showToast({ title: '预警阈值与订阅设置已保存', icon: 'success' });
      await this.loadNotifications(this.data.activeFilter);
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },
});
