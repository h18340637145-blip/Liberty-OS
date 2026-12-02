/* ==========================================================================
   LIBERTY OS Prototype — PRD-Grounded Initial Datasets
   Strictly aligned with docs/LIBERTY产品需求文档.md (2026-12-01)
   ========================================================================== */

(function () {
  const BUDGET_BUCKETS = [
    {
      code: 'essential',
      name: '基础必要生活',
      cycle: '按月考核',
      defaultRatio: 36,
      ratio: 36,
      color: '#1d6b52',
      desc: '刚性日常开销，直接自动作为经济安全周期月必要支出基线（无需额外手填）',
    },
    {
      code: 'flexible',
      name: '弹性生活与出行',
      cycle: '按月考核（探亲/旅行支持年累计参考）',
      defaultRatio: 17,
      ratio: 17,
      color: '#2f5b8a',
      desc: '弹性体验消费池，「游戏」子类支持独立子预算',
    },
    {
      code: 'protection',
      name: '保障与防风险',
      cycle: '按年滚存考核',
      defaultRatio: 4,
      ratio: 4,
      color: '#a86b12',
      desc: '按月计提、按全年 12 个月滚存总额判断超支，避免年缴保费单月误报',
    },
    {
      code: 'growth',
      name: '成长与个人事业',
      cycle: '按月考核',
      defaultRatio: 3.5,
      ratio: 3.5,
      color: '#644b8f',
      desc: '职业进阶与副业验证独立预算池，可关联具体项目核算 ROI',
    },
    {
      code: 'savings',
      name: '储蓄目标',
      cycle: '单列目标',
      defaultRatio: 39.5,
      ratio: 39.5,
      color: '#2a8569',
      desc: '计划储蓄额，不计入支出预算，与 4 个支出桶合计 ≤ 100%',
      isSavings: true,
    },
  ];

  // 10 standard expense categories (pet/cat category & toggle removed per confirmed PRD)
  const EXPENSE_CATEGORIES = [
    { code: 'housing', name: '居住', bucket: 'essential', active: true, subs: ['房租', '物业', '水电燃气'], example: '房租、物业费、水电燃气费' },
    { code: 'dining', name: '餐饮', bucket: 'essential', active: true, subs: ['日常用餐', '食材', '聚餐'], example: '午餐、外卖、买菜、聚餐' },
    { code: 'transport', name: '交通', bucket: 'essential', active: true, subs: ['公共交通', '打车', '用车'], example: '公交、地铁、网约车、油费、停车费' },
    { code: 'lifestyle', name: '生活与娱乐', bucket: 'flexible', active: true, subs: ['美妆', '衣鞋', '零食', '兴趣体验', '游戏', '数字内容'], example: '化妆品、衣服、鞋子、兴趣班、游戏充值、影音会员' },
    { code: 'travel', name: '旅行', bucket: 'flexible', active: true, subs: ['交通', '住宿', '游玩'], example: '旅行车票、酒店、景点门票' },
    { code: 'homecoming', name: '回家探亲', bucket: 'flexible', active: true, subs: ['往返交通', '途中住宿'], example: '回家的火车票、机票及途中住宿' },
    { code: 'insurance', name: '保险', bucket: 'protection', active: true, subs: ['本人', '长辈'], example: '个人保费、父母长辈保费' },
    { code: 'medical', name: '医疗', bucket: 'protection', active: true, subs: ['药品', '门诊检查', '治疗'], example: '日常药品、医院挂号、检查和治疗费用' },
    { code: 'startup', name: '个人创业', bucket: 'growth', active: true, subs: ['服务器', '域名', 'SaaS 与工具'], example: '云服务器租费、域名续费、创业项目工具订阅' },
    { code: 'learning', name: '个人提升', bucket: 'growth', active: true, subs: ['课程', '知识付费', '学习工具'], example: '技能课程、知识社群、学习工具订阅' },
  ];

  const IMPORT_SAMPLE = [
    { externalId: 'WX-DEMO-001', title: '盒马鲜生', amount: 126, date: '2026-11-25', type: 'expense', category: 'dining', sub: '食材', accountId: 'acc-1', settled: true },
    { externalId: 'WX-DEMO-002', title: '秋冬跑鞋', amount: 500, date: '2026-11-22', type: 'expense', category: 'lifestyle', sub: '衣鞋', accountId: 'acc-1', settled: true },
    { externalId: 'WX-DEMO-003', title: '某未付款测试订单', amount: 88, date: '2026-11-21', type: 'expense', category: 'dining', sub: '日常用餐', accountId: 'acc-1', settled: false },
  ];

  const INITIAL_MP_STATE = {
    loggedIn: true,
    stage: 3, // 1 | 2 | 3
    scope: 'personal', // 'personal' | 'family'
    today: '2026-11-30',
    activeAnnouncement: {
      id: 'ANN-20261125',
      type: '账单导入提示',
      title: '微信离线账单解析模板已热更新至 v2.4，支持 2026 新版导出表头',
    },
    profile: {
      name: '林远',
      gender: '男',
      birthday: '1995-06-14',
      workStatus: '在职',
      role: '嵌入式系统工程师（车载方向）',
      netSalary: 11000,
      salaryEffectiveMonth: '2026-07',
      vision: '拥有选择生活方式的权利',
      annualInsuranceAmortized: 100, // 年缴保费 ¥1,200 自动按月摊销 ¥100/月
      targetWeeklyAutoHours: 30,
      runwayAlertMonths: 6,
      renewalAdvanceDays: 3,
      subscribeMsgEnabled: true,
    },
    buckets: BUDGET_BUCKETS.map((b) => ({ ...b })),
    accounts: [
      { id: 'acc-1', name: '招商银行储蓄卡', type: '储蓄卡', initial: 15000, balance: 85000, includeInSavings: true, includeInRunway: true, pendingInitial: false, lastCalibrated: '2026-11-20 21:30' },
      { id: 'acc-2', name: '日常现金钱包', type: '现金', initial: 5000, balance: 5000, includeInSavings: true, includeInRunway: true, pendingInitial: false, lastCalibrated: '2026-11-18 19:10' },
      { id: 'acc-3', name: '工商银行备用卡', type: '储蓄卡', initial: null, balance: -320, includeInSavings: true, includeInRunway: false, pendingInitial: true, lastCalibrated: null },
    ],
    // Exact PRD §4 example: Month-end actual spend ¥3,000, itemized recorded ¥2,000 -> residual ¥1,000, awaiting calibration
    monthlyLumpSum: {
      month: '2026-11',
      mode: 'full', // 'full' (月度全额补录) | 'diff' (差额补录)
      inputAmount: 3000,
      residual: 1000,
      pendingCalibration: true,
    },
    // Personal expenses in 2026-11 sum to exact ¥2,000 (62 + 140 + 500 + 1200 + 98 = 2000)
    transactions: [
      { id: 'TX-1001', date: '2026-11-26', budgetMonth: '2026-11', type: 'expense', amount: 62, category: 'dining', sub: '日常用餐', bucket: 'essential', accountId: 'acc-1', title: '工作日午晚餐合计', source: '语音记账', scope: 'personal', tags: [], projectId: null },
      { id: 'TX-1002', date: '2026-11-24', budgetMonth: '2026-11', type: 'expense', amount: 140, category: 'startup', sub: 'SaaS 与工具', bucket: 'growth', accountId: 'acc-1', title: 'GPT Plus 月度订阅', source: '手动记账', scope: 'personal', tags: ['订阅·月付'], subscription: { cycle: '月付', nextDate: '2026-12-24', status: '订阅中' }, projectId: 'PRJ-01' },
      { id: 'TX-1003', date: '2026-11-22', budgetMonth: '2026-11', type: 'expense', amount: 500, category: 'lifestyle', sub: '衣鞋', bucket: 'flexible', accountId: 'acc-1', title: '秋冬跑鞋', source: '离线账单导入', sourceKey: 'wechat_offline:WX-DEMO-002', scope: 'personal', tags: [], projectId: null },
      { id: 'TX-1004', date: '2026-11-18', budgetMonth: '2026-11', type: 'expense', amount: 1200, category: 'insurance', sub: '本人', bucket: 'protection', accountId: 'acc-1', title: '百万医疗险年缴保费', source: '手动记账', scope: 'personal', tags: ['年付', '保障对象:本人'], projectId: null },
      { id: 'TX-1005', date: '2026-11-15', budgetMonth: '2026-11', type: 'expense', amount: 98, category: 'lifestyle', sub: '游戏', bucket: 'flexible', accountId: 'acc-1', title: 'Steam 独立游戏购买', source: '离线账单导入', scope: 'personal', tags: ['游戏子类'], projectId: null },
      { id: 'TX-1006', date: '2026-11-10', budgetMonth: '2026-11', type: 'income', amount: 11000, category: 'salary', sub: '月度工资', bucket: 'income', accountId: 'acc-1', title: '11 月实发到手工资', source: '手动记账', scope: 'personal', tags: ['工资'], projectId: null },
      { id: 'TX-1007', date: '2026-11-05', budgetMonth: '2026-11', type: 'expense', amount: 2000, category: 'housing', sub: '房租', bucket: 'essential', accountId: 'acc-1', title: '11 月家庭房租分摊', source: '家庭内部转账', scope: 'family', tags: ['家庭预算', '月付'], projectId: null },
    ],
    reimbursements: [
      { id: 'RB-01', date: '2026-11-12', title: '团队差旅垫付酒店', originalAmount: 500, reimbursedAmount: 300, selfPaidAmount: 0, status: '部分报销（待结清）', events: ['2026-11-12 垫付 −¥500', '2026-11-21 部分报销 ＋¥300'] },
    ],
    refundDemoDone: false,
    goals: [
      {
        id: 'G-5Y-1',
        level: '五年目标',
        domain: '财务',
        title: '建立 18 个月经济安全垫与 ¥200,000 总储蓄',
        metricType: 'total_savings',
        target: 200000,
        current: 90000,
        deadline: '2030-12',
        children: [
          {
            id: 'G-1Y-1',
            level: '年度目标',
            title: '2026 年期间新增储蓄 ¥30,000',
            metricType: 'period_delta',
            target: 30000,
            current: 22400,
            deadline: '2026-12',
            children: [
              { id: 'G-Q4-1', level: '季度目标', title: 'Q4 净储蓄 ¥12,000', target: 12000, current: 8600, deadline: '2026-12' },
              { id: 'G-M11-1', level: '月度目标', title: '11 月储蓄 ¥4,345', target: 4345, current: 3680, deadline: '2026-11' },
            ],
          },
        ],
      },
      {
        id: 'G-5Y-2',
        level: '五年目标',
        domain: '职业',
        title: '打造可持续的个人产品第二收入引擎',
        target: 20000,
        current: 2000,
        deadline: '2026-12',
        children: [
          { id: 'G-1Y-2', level: '年度目标', title: '年内实现第二收入 ¥20,000（关联项目净收入）', target: 20000, current: 2000, deadline: '2026-12', linkedProject: 'PRJ-01' },
        ],
      },
    ],
    weeklyActions: [
      { id: 'ACT-1', title: '完成 11 月底预算补录并校准招商银行储蓄卡余额', goalPath: '五年储蓄 → 11 月储蓄 ¥4,345', done: false },
      { id: 'ACT-2', title: '完成车载 QNX 通信模块笔记并输出 Demo', goalPath: '职业进阶 → 技能树提升', done: true },
      { id: 'ACT-3', title: '本周累计跑步 3 次（每次 ≥30 分钟）', goalPath: '健康状态 → 维持精力与睡眠', done: false },
    ],
    family: {
      status: 'active', // 'active' | 'archived'
      joinedMonth: '2026-08',
      partnerName: '陈岚',
      familySavingsDemo: 440000,
      familySalaryDemo: 18900,
      rentBudgetConfirmed: 4000,
      pendingTransfer: {
        id: 'FIT-202611',
        from: '陈岚',
        to: '林远',
        amount: 2000,
        date: '2026-11-05',
        linkedBill: '11 月 · 林远支付房租 ¥4,000',
        status: 'pending', // pending | confirmed | rejected
      },
      pendingApproval: {
        id: 'APR-202611',
        proposer: '陈岚',
        billTitle: '11 月家庭水电燃气',
        oldAmount: 360,
        newAmount: 420,
        reason: '补计入 11 月燃气抄表费 ¥60',
        status: 'pending', // pending | approved | rejected | voided
      },
      jointBills: [
        { id: 'JB-1', month: '2026-11', category: '居住 → 房租', payer: '林远', amount: 4000, note: '家庭预算·双方分摊各 ¥2,000' },
        { id: 'JB-2', month: '2026-11', category: '居住 → 水电燃气', payer: '陈岚', amount: 360, note: '11 月水电基础费用' },
        { id: 'JB-3', month: '2026-10', category: '旅行 → 住宿', payer: '林远', amount: 1280, note: '国庆莫干山民宿' },
      ],
      wishes: [
        { id: 'W-1', title: '2027 年春季京都旅行 7 天', owner: '林远', shared: true, est: 16000 },
        { id: 'W-2', title: '升级 4K 护眼外接显示器', owner: '林远', shared: false, est: 3200 },
      ],
      commLogs: [
        { month: '2026-11', consensus: '11–12 月家庭房租预算维持 ¥4,000/月；年底探亲机票纳入年度弹性池。', openTopic: '元旦返乡往返交通预算与父母年度体检安排。' },
      ],
    },
    career: {
      targetRole: '智能座舱系统架构师 / 独立产品开发者',
      transitionPeriod: '18 个月',
      skills: [
        { name: 'C++', current: 4, target: 5, plan: '现代 C++20 并发与零拷贝实战' },
        { name: 'Android', current: 3, target: 4, plan: 'AAOS Binder 与 HAL 架构梳理' },
        { name: 'QNX', current: 3, target: 4, plan: 'QNX 实时调度与安全启动专题' },
        { name: 'AI', current: 3, target: 5, plan: 'AI Agent 工程化与结构化输出' },
        { name: '英语', current: 3, target: 4, plan: '每日技术文档精读与口语复述' },
      ],
      wipLimit: 2,
      projects: [
        { id: 'PRJ-01', name: 'LIBERTY 人生规划小程序', status: '运行中', hypothesis: '预算桶与细分类解耦能显著提升持续记账留存', cost: 1000, revenue: 3000, hours: 20, lastActiveDays: 1, goal: '年内实现第二收入 ¥20,000' },
        { id: 'PRJ-02', name: '车载日志智能诊断工具', status: '验证中', hypothesis: '嵌入式工程师愿为自动日志归因工具付费', cost: 320, revenue: 0, hours: 14, lastActiveDays: 34, goal: '主业效率沉淀' },
        { id: 'PRJ-03', name: '极简英语卡片插件', status: '构想中', hypothesis: '程序员阅读文档即时复习词汇', cost: 0, revenue: 0, hours: 0, lastActiveDays: 6, goal: '个人提升' },
        { id: 'PRJ-04', name: '旧版家庭账单脚本', status: '已归档', hypothesis: '本地 CSV 合并工具', cost: 0, revenue: 0, hours: 8, lastActiveDays: 95, goal: '无' },
      ],
    },
    timeHealth: {
      records: [],
      templateMode: 'workday',
      templates: {
        workday: [
          { id: 'T1', name: '睡眠', hours: 7.5, category: 'sleep', auto: false, confirmed: true, actualHours: 6.0 },
          { id: 'T2', name: '通勤', hours: 1.5, category: 'work', auto: false, confirmed: true, actualHours: 1.5 },
          { id: 'T3', name: '本职工作', hours: 9.0, category: 'work', auto: false, confirmed: true, actualHours: 9.5 },
          { id: 'T4', name: '日常杂务', hours: 2.0, category: 'chores', auto: false, confirmed: false, actualHours: 2.0 },
          { id: 'T5', name: '个人项目开发（自主）', hours: 2.0, category: 'auto', auto: true, confirmed: true, actualHours: 2.0, projectId: 'PRJ-01' },
          { id: 'T6', name: '跑步运动（自主）', hours: 0.5, category: 'auto', auto: true, confirmed: true, actualHours: 0.5 },
        ],
        weekend: [
          { id: 'W1', name: '睡眠', hours: 8.5, category: 'sleep', auto: false, confirmed: false, actualHours: 8.5 },
          { id: 'W2', name: '家庭与社交', hours: 5.0, category: 'family', auto: false, confirmed: false, actualHours: 5.0 },
          { id: 'W3', name: '日常杂务', hours: 2.0, category: 'chores', auto: false, confirmed: false, actualHours: 2.0 },
          { id: 'W4', name: '自主学习与项目', hours: 4.5, category: 'auto', auto: true, confirmed: false, actualHours: 4.5 },
        ],
      },
      weeklyHours: {
        sleep: 45.5,
        work: 56.0,
        family: 14.0,
        chores: 12.5,
        auto: 26.0,
        unrecorded: 14.0,
      },
      healthTag: '疲惫',
      twoWeekAvgSleep: [6.2, 6.3],
      workOccupiedAutoWeeks: 2,
    },
    aiReview: {
      mode: 'qualified', // 'qualified' (≥7天) | 'insufficient' (<7天)
      authScopes: { finance: true, career: true, health: true, familySummary: true },
      versions: [
        {
          id: 'REV-v1',
          generatedAt: '2026-11-30 09:15',
          budgetSnapshot: '11 月工资 ¥11,000 · 基础 36% / 弹性 17% / 保障 4% / 成长 3.5% / 储蓄 39.5%',
          days: { finance: 16, career: 9, health: 12 },
          summary: '11 月底补录后总花销 ¥3,000（低于支出预算 ¥6,655），保障大桶按全年滚存 ¥5,280 考核未超支；但连续两周日均睡眠低于 6.5 小时且工作挤占自主时间，建议暂缓新增并行项目，为恢复与家庭预留两个完整晚间。',
        },
      ],
    },
    notifications: [
      { id: 'N-0', type: '财务预警', title: '月底补录待校准：11 月尚有 ¥1,000 补录余款待核对储蓄卡真实余额', date: '2026-11-30', read: false, targetPage: 'finance' },
      { id: 'N-1', type: '家庭协作', title: '待审批：陈岚申请修改「11 月家庭水电燃气」¥360 → ¥420', date: '2026-11-26', read: false, targetPage: 'family' },
      { id: 'N-2', type: '家庭协作', title: '待确认收款：陈岚转入 ¥2,000（关联 11 月房租）', date: '2026-11-25', read: false, targetPage: 'family' },
      { id: 'N-3', type: '财务预警', title: '续费提醒：GPT Plus（¥140/月）将于 2026-12-24 续费', date: '2026-11-26', read: false, targetPage: 'finance' },
      { id: 'N-4', type: '财务预警', title: '经济安全周期充足：当前可用储备可自动覆盖 22.2 个月（高于 6 个月提醒线）', date: '2026-11-24', read: true, targetPage: 'console' },
      { id: 'N-5', type: '系统通知', title: '微信离线账单解析模板已热更新至 v2.4', date: '2026-11-25', read: false, targetPage: 'finance' },
    ],
  };

  const INITIAL_ADMIN_STATE = {
    authenticated: false,
    adminAccountLabel: 'admin（环境变量 ADMIN_USERNAME 读取）',
    loginTime: '2026-12-01 10:15:22',
    loginIp: '10.16.4.28',
    sessionIdleMinutes: 30,
    failedAttempts: 0,
    lockedUntil: null,
    range: '7d',
    users: [
      { id: 'U-10081', openidMasked: 'oL9xK***8dF2a', ledgerId: 'LDG-10081', setup: '月薪/期初/预算完整', txCount: 148, accountCount: 3, familyStatus: '活跃中 (FAM-204)', aiQuotaUsed: '18 / 100', status: '正常', lastActive: '2026-12-01 09:42' },
      { id: 'U-10082', openidMasked: 'oL9xK***3pM7c', ledgerId: 'LDG-10082', setup: '月薪/期初/预算完整', txCount: 112, accountCount: 2, familyStatus: '活跃中 (FAM-204)', aiQuotaUsed: '9 / 100', status: '正常', lastActive: '2026-12-01 09:10' },
      { id: 'U-10095', openidMasked: 'oL9xK***9qW1e', ledgerId: 'LDG-10095', setup: '待补期初余额', txCount: 24, accountCount: 1, familyStatus: '未加入家庭', aiQuotaUsed: '4 / 100', status: '正常', lastActive: '2026-11-30 22:18' },
      { id: 'U-10102', openidMasked: 'oL9xK***5zR8k', ledgerId: 'LDG-10102', setup: '仅建默认账本', txCount: 310, accountCount: 4, familyStatus: '已归档 (FAM-188)', aiQuotaUsed: '100 / 100', status: '冻结', lastActive: '2026-11-27 14:03' },
    ],
    families: [
      { id: 'FAM-204', status: '活跃中', members: 'U-10081, U-10082 (2/2)', joinedMonth: '2026-08', archivedAt: '—', jointBills: 19, pendingApprovals: 1, inTransitTransfers: 1, rejoinCount: 0, abnormal: false },
      { id: 'FAM-188', status: '已归档', members: 'U-10102, U-10064 (2/2)', joinedMonth: '2026-03', archivedAt: '2026-10-14', jointBills: 34, pendingApprovals: 1, inTransitTransfers: 0, rejoinCount: 0, abnormal: true, abnormalNote: '退出归档后残留 1 条待审批单未标「已作废」' },
    ],
    importJobs: [
      { id: 'IMP-9041', userId: 'U-10081', source: '微信离线账单', format: 'XLSX', encoding: 'UTF-8', total: 86, imported: 79, skipped: 4, dup: 3, err: 0, status: '已完成', cosStatus: '待 24h 自动清理', createdAt: '2026-12-01 08:32' },
      { id: 'IMP-9038', userId: 'U-10095', source: '支付宝离线账单', format: 'CSV', encoding: 'GBK', total: 142, imported: 0, skipped: 0, dup: 0, err: 142, status: '解析失败', cosStatus: '滞留超 24h（告警）', errorMsg: '列头「收/付款方式」变更导致映射失败', createdAt: '2026-11-28 21:14' },
      { id: 'IMP-9032', userId: 'U-10082', source: '微信离线账单', format: 'CSV', encoding: 'UTF-8-BOM', total: 54, imported: 51, skipped: 2, dup: 1, err: 0, status: '已清理', cosStatus: '已自动销毁', createdAt: '2026-11-27 19:05' },
    ],
    parserTemplates: {
      wechat_offline: {
        name: '微信离线账单模板',
        version: 'v2.4',
        encodingPriority: 'UTF-8(BOM), GBK',
        headerMatch: '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号',
        ignoredStatuses: '已关闭,未付款,对方已退还',
        updatedAt: '2026-11-25 14:20',
      },
      alipay_offline: {
        name: '支付宝离线账单模板',
        version: 'v2.1',
        encodingPriority: 'GBK, UTF-8(BOM)',
        headerMatch: '交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号',
        ignoredStatuses: '交易关闭,等待付款',
        updatedAt: '2026-11-12 10:05',
      },
    },
    reconcileResult: {
      ledgerId: 'LDG-10081',
      checkedAt: '2026-12-01 10:18:04',
      items: [
        { check: '账户基准余额 vs 流水净收付', status: '通过', detail: '3 个账户基准时点核对一致（偏差 ¥0）' },
        { check: '月底补录余款非负性与模式一致性', status: '通过', detail: '2026-11 全额补录 ¥3,000 − 已逐笔 ¥2,000 = 余款 ¥1,000 ≥ 0' },
        { check: '跨月退款与垫付报销关联合法性', status: '通过', detail: '所有关联流水 ID 均有效闭合' },
        { check: '导入与语音幂等防重键校验', status: '通过', detail: '无重复入账键冲突' },
        { check: '月度预算大桶已用缓存一致性', status: '发现偏差', detail: '弹性生活与出行大桶缓存差额 ¥98（关联流水 TX-1005，可受控重算）' },
        { check: '项目成本／工时聚合一致性', status: '通过', detail: 'PRJ-01 累计成本 ¥1,000 / 20h 核对一致' },
      ],
    },
    buckets: BUDGET_BUCKETS.map((b) => ({ ...b })),
    categories: EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    systemParams: {
      simMaxSalary: 40000,
      simMaxExpense: 30000,
      simMaxYears: 10,
      projectWipLimit: 2,
      projectStaleDays: 30,
      aiMinRecordedDays: 7,
      sleepAlertHours: 6.5,
      renewalAdvanceDays: 3,
    },
    configVersions: [
      { version: 'v1.5', publishedAt: '2026-12-01 10:00', diff: '确认方案 A 5 大预算桶（36/17/4/3.5/39.5）与 10 大标准记账细分类基线', active: true },
      { version: 'v1.4', publishedAt: '2026-11-18 11:30', diff: '新增生活与娱乐 → 游戏独立子类预算配置项', active: false },
    ],
    aiLogs: [
      { reqId: 'ASR-8102', userId: 'U-10081', task: 'Gemini 语音转写', model: 'gemini-2.5-flash', latencyMs: 820, tokens: 195, status: '成功', note: '音频内存态识别完成，热词提示注入生效（零录音落盘）', time: '2026-12-01 09:44' },
      { reqId: 'AI-7821', userId: 'U-10081', task: '实时分类/纠错', model: 'glm-4-flash', latencyMs: 640, tokens: 318, status: '成功', note: '脱敏校验通过（移除 1 处订单号）', time: '2026-12-01 09:42' },
      { reqId: 'AI-7819', userId: 'U-10082', task: '语音语义拆卡', model: 'glm-4-flash', latencyMs: 6012, tokens: 0, status: '超时降级', note: '触发 6s 超时熔断，保留 Gemini 转写文本平滑回退小程序手填', time: '2026-12-01 09:15' },
      { reqId: 'AI-7804', userId: 'U-10095', task: '月度复盘', model: 'glm-4-plus', latencyMs: 120, tokens: 0, status: '门控拦截', note: '财务仅实记 5 天 < 7 天硬门槛，已截断趋势输出', time: '2026-11-29 21:40' },
      { reqId: 'AI-7798', userId: 'U-10081', task: '月度复盘', model: 'glm-4-plus', latencyMs: 3840, tokens: 2150, status: '成功', note: '按授权范围与伴侣汇总口径生成快照 REV-v1', time: '2026-11-29 19:20' },
    ],
    aiRules: [
      { id: 'RULE-01', keywords: '父母医疗险,百万医疗险,重疾险,意外险', target: '保险 → 长辈 / 本人', kind: '冲突纠错', reason: '描述含商业保费属性，提醒勿归入「医疗 → 门诊检查」，按年滚存桶统计', enabled: true },
      { id: 'RULE-02', keywords: '云服务器,域名续费,GPT Plus,SaaS', target: '个人创业 → 服务器 / SaaS 与工具', kind: '精准建议', reason: '明确涉及个人产品与开发工具订阅投入', enabled: true },
      { id: 'RULE-03', keywords: '买书,买资料,技术专栏', target: '个人提升 → 学习工具 / 生活与娱乐 → 数字内容', kind: '模糊澄清', reason: '提示用户确认属于职业学习资料还是休闲阅读内容', enabled: true },
    ],
    asrHotwords: ['LIBERTY', 'C++', 'QNX', 'Android', 'AAOS', 'GPT Plus', 'Gemini', '百万医疗险', '医保个账', '莫干山'],
    aiConfig: {
      asrModel: 'gemini-2.5-flash',
      fastModel: 'glm-4-flash',
      proModel: 'glm-4-plus',
      timeoutSec: 6,
      emergencyFallback: false,
      dailyUserQuota: 100,
    },
    cronJobs: [
      { id: 'CRON-01', name: '每日订阅续费预警扫描', cron: '0 8 * * *', lastRun: '2026-12-01 08:00:02', duration: '1.4s', scanned: 284, triggered: 14, status: '成功' },
      { id: 'CRON-02', name: '预算大桶超支与安全周期扫描', cron: '30 8 * * *', lastRun: '2026-12-01 08:30:05', duration: '2.9s', scanned: 612, triggered: 9, status: '成功' },
      { id: 'CRON-03', name: 'COS 临时账单／录音 24h 清理巡检', cron: '0 3 * * *', lastRun: '2026-12-01 03:00:11', duration: '4.1s', scanned: 45, triggered: 1, status: '部分失败' },
    ],
    deliveries: [
      { id: 'MSG-501', type: '续费临期', channel: '微信订阅消息', dedupeKey: 'renew:U-10081:2026-12-24', status: '已送达', errCode: '0 (ok)', time: '2026-12-01 08:00' },
      { id: 'MSG-502', type: '预算超支', channel: '微信订阅消息', dedupeKey: 'over:U-10095:2026-11:flex', status: '发送失败', errCode: '43101 (用户未授权/额度用尽)', time: '2026-12-01 08:30' },
      { id: 'MSG-503', type: '共同账单审批', channel: '站内通知中心', dedupeKey: 'apr:FAM-204:APR-202611', status: '已送达', errCode: '—', time: '2026-11-26 11:05' },
    ],
    announcements: [
      { id: 'ANN-20261125', title: '微信离线账单解析模板已热更新至 v2.4，支持 2026 新版导出表头', type: '账单导入提示', position: '首页顶条', window: '2026-11-25 ~ 2026-12-10', status: '展示中' },
      { id: 'ANN-20261201', title: '例行数据库备份维护说明（凌晨 02:00 预计影响 1 分钟）', type: '停服维护', position: '弹窗提醒', window: '2026-12-01 ~ 2026-12-02', status: '定时待发布' },
    ],
    auditLogs: [
      { id: 'AUD-309', time: '2026-12-01 10:15:22', ip: '10.16.4.28', module: '认证会话', action: '登录成功', target: 'ENV:ADMIN_USERNAME', reason: '内置固定管理员例行登录巡检', before: { session: 'none' }, after: { session: 'active', idleTimeoutMin: 30 } },
      { id: 'AUD-308', time: '2026-11-27 14:12:08', ip: '10.16.4.28', module: '用户与家庭', action: '账号冻结', target: 'U-10102', reason: '工单 #TK-2041：异常高频触发 AI 配额，临时冻结排查', before: { status: '正常', tokenVersion: 3 }, after: { status: '冻结', tokenVersion: 4 } },
      { id: 'AUD-307', time: '2026-12-01 10:00:19', ip: '10.16.4.28', module: '字典与参数', action: '发布配置', target: 'config_versions:v1.5', reason: '同步最新 PRD：5 大预算桶默认比例与 10 大标准记账细分类', before: { version: 'v1.4' }, after: { version: 'v1.5', categoriesCount: 10, ratios: '36/17/4/3.5/39.5' } },
      { id: 'AUD-306', time: '2026-11-25 14:20:41', ip: '10.16.4.28', module: '账单导入', action: '热发布模板', target: 'wechat_offline:v2.4', reason: '适配 2026 新版微信离线导出账单表头字段', before: { version: 'v2.3' }, after: { version: 'v2.4' } },
    ],
  };

  window.LibertyData = {
    BUDGET_BUCKETS,
    EXPENSE_CATEGORIES,
    IMPORT_SAMPLE,
    INITIAL_MP_STATE,
    INITIAL_ADMIN_STATE,
  };
})();
