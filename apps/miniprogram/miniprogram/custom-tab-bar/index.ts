Component({
  data: {
    selected: 0,
    hidden: false,
    list: [
      { pagePath: '/pages/console/index', text: '控制台' },
      { pagePath: '/pages/finance/index', text: '财务中心' },
      { pagePath: '/pages/goals/index', text: '人生规划' },
      { pagePath: '/pages/more/index', text: '更多模块' },
      { pagePath: '/pages/plan/index', text: '个人计划' },
    ],
  },
  methods: {
    switchTab(e: WechatMiniprogram.BaseEvent) {
      const dataset = e.currentTarget.dataset as { path?: string; index?: number };
      if (!dataset.path) return;
      wx.switchTab({ url: dataset.path });
    },
  },
});
