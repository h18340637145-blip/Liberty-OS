import { FINANCE_TAB_STORAGE_KEY } from '../../services/route-state';
import { getLocalTodayIso } from '../../services/local-date';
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
  { code: 'custom_reminder', label: '自定义备忘' },
] as const;

const TAB_ROUTES = new Set([
  '/pages/console/index',
  '/pages/finance/index',
  '/pages/goals/index',
  '/pages/more/index',
  '/pages/plan/index',
]);

function resolveNotificationRoute(route: string, dedupeKey?: string): string {
  // 兼容升级前已保存的财务预警。
  if (route !== '/pages/finance/index') return route || '/pages/console/index';
  const kind = dedupeKey?.split(':')[0];
  if (kind === 'sub_renew') return `${route}?tab=import`;
  if (kind === 'lump_calib') return `${route}?tab=accounts`;
  if (kind === 'bucket_over' || kind === 'bucket_over_year') return `${route}?tab=budgets`;
  return route;
}

Page({
  data: {
    filterTabs: FILTER_TABS,
    activeFilter: 'all',
    unreadCount: 0,
    notifications: [] as NotificationView[],

    remTitleInput: '',
    remTriggerDate: getLocalTodayIso(),

    renewalAdvanceDaysInput: '3',
    runwayWarnMonthsInput: '3.0',
    wechatSubEnabled: false,
    subscriptionTemplateIds: [] as string[],
    requestingSubscription: false,
    voiceVisible: false,
  },

  onLoad() {
    this.setData({ remTriggerDate: getLocalTodayIso() });
  },

  async onPullDownRefresh() {
    try {
      await this.loadNotifications(this.data.activeFilter);
    } finally {
      wx.stopPullDownRefresh();
    }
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
          subscriptionTemplateIds?: string[];
        };
        notifications: Array<{
          id: string;
          category: string;
          title: string;
          summary: string;
          metricLabel: string;
          targetRoute: string;
          dedupeKey?: string;
          isRead: boolean;
          triggerAt: string;
        }>;
      }>({ path: `/notifications?category=${encodeURIComponent(filter)}` });

      if (this.data.activeFilter !== filter) return;
      const templateIds = res.settings.subscriptionTemplateIds ?? [];
      this.setData({
        unreadCount: res.unreadCount,
        renewalAdvanceDaysInput: String(res.settings.renewalAdvanceDays),
        runwayWarnMonthsInput: String(res.settings.runwayWarnMonths),
        subscriptionTemplateIds: templateIds,
        wechatSubEnabled: templateIds.length > 0 && res.settings.wechatSubEnabled,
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
          targetRoute: resolveNotificationRoute(n.targetRoute, n.dedupeKey),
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
    const [path = '', query = ''] = route.split('?', 2);
    if (!TAB_ROUTES.has(path)) {
      wx.navigateTo({ url: route, fail: () => wx.showToast({ title: '无法打开通知关联页面', icon: 'none' }) });
      return;
    }

    if (path === '/pages/finance/index') {
      const tab = /(?:^|&)tab=(entry|advances|accounts|budgets|import)(?:&|$)/.exec(query)?.[1];
      wx.setStorageSync(FINANCE_TAB_STORAGE_KEY, tab ?? 'entry');
    }
    wx.switchTab({
      url: path,
      fail: () => {
        if (path === '/pages/finance/index') wx.removeStorageSync(FINANCE_TAB_STORAGE_KEY);
        wx.showToast({ title: '无法打开通知关联页面', icon: 'none' });
      },
    });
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
    if (this.data.requestingSubscription) return;
    if (this.data.wechatSubEnabled) {
      this.setData({ wechatSubEnabled: false });
      return;
    }

    const tmplIds = this.data.subscriptionTemplateIds;
    if (!tmplIds.length || typeof wx.requestSubscribeMessage !== 'function') {
      wx.showToast({ title: '当前通过站内通知提醒', icon: 'none' });
      return;
    }
    this.setData({ requestingSubscription: true });
    wx.requestSubscribeMessage({
      tmplIds,
      success: (res) => {
        const accepted = tmplIds.every((id) => res[id] === 'accept');
        this.setData({ wechatSubEnabled: accepted });
        if (!accepted) wx.showToast({ title: '未完成微信订阅，将使用站内通知', icon: 'none' });
      },
      fail: () => {
        this.setData({ wechatSubEnabled: false });
        wx.showToast({ title: '微信订阅未开启，将使用站内通知', icon: 'none' });
      },
      complete: () => this.setData({ requestingSubscription: false }),
    });
  },

  async onSaveSettings() {
    if (this.data.requestingSubscription) return;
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
