import { hidePrivacyOnPage, resolvePrivacy, showPrivacyOnPage } from '../../services/privacy';

const dialogs = new WeakMap<object, (visible: boolean) => void>();

Component({
  data: { visible: false },
  lifetimes: {
    attached() {
      const show = (visible: boolean) => {
        if (dialogs.has(this)) this.setData({ visible });
      };
      dialogs.set(this, show);
      showPrivacyOnPage(show);
    },
    detached() {
      const show = dialogs.get(this);
      dialogs.delete(this);
      if (show) hidePrivacyOnPage(show, true);
    },
  },
  pageLifetimes: {
    show() {
      const show = dialogs.get(this);
      if (show) showPrivacyOnPage(show);
    },
    hide() {
      const show = dialogs.get(this);
      if (show) hidePrivacyOnPage(show);
    },
  },
  methods: {
    onAgree() { resolvePrivacy('liberty-privacy-agree'); },
    onDecline() { resolvePrivacy(); },
    onOpenContract() {
      wx.openPrivacyContract?.({
        fail: () => wx.showToast({ title: '暂时无法打开隐私保护指引', icon: 'none' }),
      });
    },
    noop() {},
  },
});
