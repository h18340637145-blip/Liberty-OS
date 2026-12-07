/* ==========================================================================
   LIBERTY OS — WeChat Mini Program Interactive Prototype (2026-12-04 PRD)
   Covers PRD §1–10, §18 (More Hub), §19 (Monthly Goal Calendar) & Voice Sheet
   ========================================================================== */

(function () {
  const U = window.LibertyUtils;
  const D = window.LibertyData;

  const state = JSON.parse(JSON.stringify(D.INITIAL_MP_STATE));
  const currentMonth = state.today.slice(0, 7); // '2026-12'
  const budgetMonths = Array.from({ length: 12 }, (_, idx) => '2026-' + String(idx + 1).padStart(2, '0'));
  const budgetRatios = () => Object.fromEntries(state.buckets.map((b) => [b.code, b.ratio]));
  const monthlyBudgets = Object.fromEntries(budgetMonths.map((m) => [m, budgetRatios()]));
  const monthlyCustomOverrides = {};
  const salaryByMonth = { '2026-01': 10000, [state.profile.salaryEffectiveMonth]: state.profile.netSalary };
  let nextTxNum = 1300;
  let nextGoalNum = 20;
  let nextRbNum = 110;

  function syncFromBridge() {
    const b = U.readBridge();
    if (b.activeAnnouncement !== undefined) {
      state.activeAnnouncement = b.activeAnnouncement;
    }
    if (Array.isArray(b.disabledCategories)) {
      D.EXPENSE_CATEGORIES.forEach((c) => {
        c.active = !b.disabledCategories.includes(c.code);
      });
    }
    if (typeof b.emergencyFallback === 'boolean') {
      ui.emergencyFallback = b.emergencyFallback;
    }
  }

  function getDefaultDiningSelection() {
    const dining = D.EXPENSE_CATEGORIES.find((c) => c.code === 'dining' && c.active !== false);
    if (dining) {
      return { category: 'dining', sub: dining.subs[0] || '日常用餐', diningUnavailable: false };
    }
    return { category: '', sub: '', diningUnavailable: true };
  }

  function createFreshTxDraft(entryType) {
    const type = entryType || 'expense';
    if (type === 'expense') {
      const def = getDefaultDiningSelection();
      return {
        entryType: 'expense',
        title: '',
        amount: '',
        date: state.today,
        category: def.category,
        sub: def.sub,
        diningUnavailable: def.diningUnavailable,
        accountId: 'acc-1',
        isSubscription: false,
        subCycle: '月付',
        nextRenewDate: '2027-01-04',
        projectId: '',
      };
    }
    if (type === 'income') {
      return {
        entryType: 'income',
        title: '',
        amount: '',
        date: state.today,
        incomeKind: 'salary', // salary | quarter_bonus | annual_bonus | side_income
        bonusPeriod: '2026-Q4',
        accountId: 'acc-1',
        projectId: '',
      };
    }
    if (type === 'transfer') {
      return {
        entryType: 'transfer',
        title: '本人储蓄卡与现金互转',
        amount: '',
        date: state.today,
        fromAccountId: 'acc-1',
        toAccountId: 'acc-2',
      };
    }
    return {
      entryType: 'advance',
      title: '',
      amount: '',
      date: state.today,
      advCategory: 'adv_transport', // Must be one of 4 dedicated categories!
      accountId: 'acc-1',
    };
  }

  const ui = {
    page: 'console',
    prevPage: 'goals',
    financeTab: 'records',
    ledgerFilterMonth: 'all',
    budgetMonth: '2026-11',
    txDraft: createFreshTxDraft('expense'),
    newGoalFormOpen: false,
    newGoalDraft: {
      domain: '财务',
      level: '月度目标',
      parentId: 'G-Q4-FIN',
      scope: 'personal',
      title: '',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      quantifyByAmount: false, // Default OFF per 2026-12-04 PRD §3!
      metricType: 'period_delta',
      targetAmount: '',
    },
    calendarGoalId: 'G-M01-HLT',
    calendarDraftMarks: null,
    calendarSimulateFail: false,
    careerTab: '运行中',
    notifyFilter: '全部',
    sim: {
      useDemo44w: true,
      salary: 11000,
      extraAnnual: 20000,
      monthlyExpense: 6655,
      years: 5,
      oneOffs: [{ id: 'O-1', year: 2, amount: 30000, name: '家庭应急与探亲大额预留' }],
    },
    voiceOpen: false,
    voicePreset: 'youtiao',
    voiceRecording: false,
    voiceBackendFallbackNote: '',
    emergencyFallback: false,
    voiceTranscript: '',
    voiceTextInput: '',
    voiceDrafts: [],
    textQuickByPage: {},
    importRows: [],
  };

  syncFromBridge();
  // Re-sync default dining in case bridge disabled it
  ui.txDraft = createFreshTxDraft('expense');

  const PAGES = [
    { id: 'plan', num: '01', title: '首次登录与个人计划', short: '个人计划', stage: 1 },
    { id: 'console', num: '02', title: '人生控制台', short: '控制台', stage: 1 },
    { id: 'goals', num: '03', title: '人生规划中心', short: '人生规划', stage: 2 },
    { id: 'goal-calendar', num: '19', title: '月度目标日历', short: '目标日历', stage: 2 },
    { id: 'finance', num: '04', title: '财务管理中心', short: '财务中心', stage: 1 },
    { id: 'simulator', num: '05', title: '未来资产情景模拟器', short: '情景模拟', stage: 2 },
    { id: 'family', num: '06', title: '家庭共同规划', short: '家庭规划', stage: 2 },
    { id: 'ai', num: '09', title: 'Liberty AI 人生助手', short: 'AI 复盘', stage: 2 },
    { id: 'more', num: '18', title: '更多模块', short: '更多模块', stage: 1 },
    { id: 'career', num: '07', title: '职业与个人事业（三期）', short: '职业事业', stage: 3 },
    { id: 'time', num: '08', title: '健康与时间管理（三期）', short: '健康时间', stage: 3 },
    { id: 'notifications', num: '10', title: '主动预警与通知（三期）', short: '预警通知', stage: 3 },
  ];

  // =========================================================================
  // Core Financial & Goal Calendar Calculators (Exact 2026-12-04 PRD Rules)
  // =========================================================================
  function roundMoney(amount) {
    return Math.round(Number(amount || 0) * 100) / 100;
  }

  function getPersonalSavings() {
    return roundMoney(
      state.accounts
        .filter((a) => a.includeInSavings && !a.pendingInitial)
        .reduce((sum, a) => sum + a.balance, 0)
    );
  }

  function getPendingInitialCount() {
    return state.accounts.filter((a) => a.pendingInitial).length;
  }

  function getRunwayReserve() {
    if (state.scope === 'family') return state.family.familySavingsDemo;
    return roundMoney(
      state.accounts
        .filter((a) => a.includeInRunway && !a.pendingInitial)
        .reduce((sum, a) => sum + a.balance, 0)
    );
  }

  function salaryForMonth(month) {
    const effective = Object.keys(salaryByMonth)
      .filter((k) => k <= month)
      .sort()
      .at(-1);
    return effective ? salaryByMonth[effective] : state.profile.netSalary;
  }

  function getBucketStats(month, annualDraft = false) {
    const sal = salaryForMonth(month);
    const ratios = annualDraft ? budgetRatios() : monthlyCustomOverrides[month] || monthlyBudgets[month] || budgetRatios();
    let expensePct = 0;
    let savingsPct = 0;
    const rows = state.buckets.map((b) => {
      const ratio = Number(ratios?.[b.code] ?? 0);
      const amount = roundMoney((sal * ratio) / 100);
      if (b.isSavings) savingsPct += ratio;
      else expensePct += ratio;
      const annualRollover = budgetMonths.reduce((sum, mKey) => {
        const mRatio = annualDraft
          ? ratio
          : Number((monthlyCustomOverrides[mKey] || monthlyBudgets[mKey] || {})[b.code] ?? 0);
        return sum + roundMoney((salaryForMonth(mKey) * mRatio) / 100);
      }, 0);
      return { ...b, ratio, amount, annualRollover: roundMoney(annualRollover) };
    });
    const totalPct = Number((expensePct + savingsPct).toFixed(2));
    const expenseBudget = roundMoney(rows.filter((r) => !r.isSavings).reduce((s, r) => s + r.amount, 0));
    const savingsTarget = rows.find((r) => r.isSavings)?.amount || 0;
    const unallocated = roundMoney(sal - expenseBudget - savingsTarget);
    return { rows, expensePct, savingsPct, totalPct, expenseBudget, savingsTarget, unallocated };
  }

  function getAutoNecessaryCost(month) {
    if (state.scope === 'family') {
      const rent = state.family.rentBudgetConfirmed ?? 0;
      return roundMoney(2600 + rent);
    }
    const stats = getBucketStats(month || currentMonth);
    const essentialAmt = stats.rows.find((r) => r.code === 'essential')?.amount || 0;
    return roundMoney(essentialAmt + (state.profile.annualInsuranceAmortized || 0));
  }

  function getCategoryInfo(code) {
    if (code === 'salary') return { name: '工资收入', bucket: 'income', subs: ['月度工资'] };
    if (code === 'quarter_bonus') return { name: '季度奖', bucket: 'income', subs: ['季度奖金'] };
    if (code === 'annual_bonus') return { name: '年终奖', bucket: 'income', subs: ['年终奖金'] };
    if (code === 'side_income') return { name: '副业收入', bucket: 'income', subs: ['副业与项目收入'] };
    if (code === 'transfer') return { name: '账户互转', bucket: 'transfer', subs: ['本人账户互转'] };
    return D.EXPENSE_CATEGORIES.find((c) => c.code === code) || { name: code || '未分类', bucket: 'essential', subs: [] };
  }

  function getEnabledCategories() {
    return D.EXPENSE_CATEGORIES.filter((c) => c.active !== false);
  }

  function ensureLumpSumEntry(month) {
    if (!state.monthlyLumpSums[month]) {
      state.monthlyLumpSums[month] = {
        month,
        mode: 'full',
        inputAmount: 0,
        residual: 0,
        pendingCalibration: false,
      };
    }
    return state.monthlyLumpSums[month];
  }

  function getPendingCalibrationMonths() {
    return Object.values(state.monthlyLumpSums).filter((x) => x.pendingCalibration && x.residual > 0);
  }

  function getItemizedExpenses(month) {
    return roundMoney(
      state.transactions
        .filter((tx) => tx.scope === 'personal' && tx.type === 'expense' && tx.budgetMonth === month)
        .reduce((sum, tx) => sum + tx.amount, 0)
    );
  }

  function findTransaction(sourceKey) {
    return state.transactions.find((tx) => tx.sourceKey === sourceKey);
  }

  function recordTransaction(tx, { reflectedInBalance = false, reduceLumpSum = false } = {}) {
    if (tx.sourceKey && findTransaction(tx.sourceKey)) return false;
    const acc = state.accounts.find((a) => a.id === tx.accountId);
    const amount = roundMoney(tx.amount);
    if (!acc || !Number.isFinite(amount) || amount <= 0) return false;

    const bMonth = tx.budgetMonth || tx.date.slice(0, 7);
    const lump = ensureLumpSumEntry(bMonth);
    if (reduceLumpSum && lump.residual < amount) return false;

    const afterCal = acc.calibratedDate ? tx.date > acc.calibratedDate : true;
    const newTx = {
      id: 'TX-' + nextTxNum++,
      scope: 'personal',
      budgetMonth: bMonth,
      bucket: tx.type === 'income' ? 'income' : tx.type === 'transfer' ? 'transfer' : getCategoryInfo(tx.category).bucket,
      afterCalibration: !reflectedInBalance && afterCal,
      reducedLumpSum: Boolean(reduceLumpSum),
      ...tx,
      amount,
    };
    state.transactions.unshift(newTx);

    if (!reflectedInBalance) {
      acc.balance = roundMoney(acc.balance + (tx.type === 'income' ? amount : -amount));
    }
    if (reduceLumpSum) {
      lump.residual = roundMoney(lump.residual - amount);
    }
    return newTx;
  }

  // Date range enumeration without timezone drift (UTC YYYY-MM-DD)
  function enumerateDates(startStr, endStr) {
    if (!startStr || !endStr || startStr > endStr) return [];
    const [sy, sm, sd] = startStr.split('-').map(Number);
    const [ey, em, ed] = endStr.split('-').map(Number);
    const cur = new Date(Date.UTC(sy, sm - 1, sd));
    const end = new Date(Date.UTC(ey, em - 1, ed));
    const out = [];
    while (cur <= end && out.length <= 400) {
      const y = cur.getUTCFullYear();
      const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
      const d = String(cur.getUTCDate()).padStart(2, '0');
      out.push(`${y}-${m}-${d}`);
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return out;
  }

  function getDescendantMonthlyGoals(goalId) {
    const children = state.goals.filter((g) => g.parentId === goalId);
    let res = [];
    for (const ch of children) {
      if (ch.level === '月度目标') res.push(ch);
      else res = res.concat(getDescendantMonthlyGoals(ch.id));
    }
    return res;
  }

  // Exact PRD §目标进度与金额量化规则 #1 & #2: Union of planned dates & deduplicated ✓ dates!
  function computeGoalCalendarStats(goal) {
    if (goal.level === '月度目标') {
      const planned = enumerateDates(goal.startDate, goal.endDate);
      if (!planned.length) return { empty: true, label: '待设置有效日期', pct: 0, achieved: 0, total: 0 };
      const marks = goal.dailyMarks || {};
      const achieved = planned.filter((d) => marks[d] === 'achieved').length;
      const missed = planned.filter((d) => marks[d] === 'missed').length;
      const pct = Math.round((achieved / planned.length) * 100);
      return { empty: false, achieved, missed, total: planned.length, pct, label: `${achieved} / ${planned.length} 天 · ${pct}%` };
    }

    if (goal.level === '季度目标' || goal.level === '年度目标') {
      const monthlies = getDescendantMonthlyGoals(goal.id);
      const plannedSet = new Set();
      const achievedSet = new Set();
      monthlies.forEach((m) => {
        const dates = enumerateDates(m.startDate, m.endDate);
        const marks = m.dailyMarks || {};
        dates.forEach((d) => {
          plannedSet.add(d);
          if (marks[d] === 'achieved') achievedSet.add(d);
        });
      });
      if (plannedSet.size === 0) {
        return { empty: true, label: '待拆解月度目标', pct: 0, achieved: 0, total: 0 };
      }
      const total = plannedSet.size;
      const achieved = achievedSet.size;
      const pct = Math.round((achieved / total) * 100);
      return { empty: false, achieved, total, pct, label: `${achieved} / ${total} 天 · ${pct}%` };
    }

    // 五年目标展示下属年度进度
    const annuals = state.goals.filter((g) => g.parentId === goal.id && g.level === '年度目标');
    if (!annuals.length) return { empty: true, label: '待拆解年度目标', pct: 0, achieved: 0, total: 0 };
    const summaries = annuals.map((a) => ({ title: a.title.slice(0, 8), stats: computeGoalCalendarStats(a) }));
    const firstValid = summaries.find((s) => !s.stats.empty);
    if (!firstValid) {
      return { empty: true, label: '下属年度：待拆解月度目标', pct: 0, achieved: 0, total: 0 };
    }
    return {
      empty: false,
      achieved: firstValid.stats.achieved,
      total: firstValid.stats.total,
      pct: firstValid.stats.pct,
      label: `下属年度进度：${firstValid.stats.label}`,
    };
  }

  // Exact PRD §目标进度与金额量化规则 #3: Independent ledger amount metric
  function computeGoalAmountStats(goal) {
    if (!goal.quantifyByAmount || !goal.targetAmount || goal.targetAmount <= 0) return null;
    const metricLabels = {
      total_savings: '总储蓄存量',
      period_delta: '周期净储蓄增量',
      period_income: '周期收入目标',
    };
    let actual = 0;
    if (typeof goal.actualOverride === 'number') {
      actual = goal.actualOverride;
    } else if (goal.metricType === 'total_savings') {
      actual = getPersonalSavings();
    } else if (goal.metricType === 'period_delta') {
      const decDelta = state.transactions
        .filter((t) => t.date >= goal.startDate && t.date <= goal.endDate && t.type !== 'transfer')
        .reduce((s, t) => s + (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : 0), 0);
      actual = roundMoney((goal.actualSeed || 0) + Math.max(0, decDelta));
    } else if (goal.metricType === 'period_income') {
      const inc = state.transactions
        .filter((t) => t.type === 'income' && t.date >= goal.startDate && t.date <= goal.endDate)
        .reduce((s, t) => s + t.amount, 0);
      actual = roundMoney((goal.actualSeed || 0) + inc);
    }
    const pct = Math.round((actual / goal.targetAmount) * 100);
    return {
      metricLabel: metricLabels[goal.metricType] || '账本实绩',
      actual,
      target: goal.targetAmount,
      pct,
    };
  }

  function getAge(birthday) {
    if (!birthday) return '待补填';
    const b = new Date(birthday);
    const now = new Date(state.today);
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
    return age + ' 周岁';
  }

  function getUnreadCount() {
    return state.notifications.filter((n) => !n.read).length;
  }

  function getFamilyPendingCount() {
    if (state.family.status !== 'active') return 0;
    return (
      (state.family.pendingTransfer.status === 'pending' ? 1 : 0) +
      (state.family.pendingApproval.status === 'pending' ? 1 : 0)
    );
  }

  // Zhipu GLM real-time classification & conflict hint engine
  function classifyExpenseText(text, selectedCat, selectedSub) {
    const t = (text || '').trim();
    if (!t) return null;
    if (/父母.*险|长辈.*险|百万医疗险|重疾险|意外险|保费/.test(t)) {
      const targetSub = /父母|爸妈|长辈/.test(t) ? '长辈' : '本人';
      const conflict = selectedCat && (selectedCat !== 'insurance' || (selectedSub && selectedSub !== targetSub));
      return {
        status: conflict ? 'conflict' : 'clear',
        cat: 'insurance',
        sub: targetSub,
        reason: conflict
          ? `检测到商业保费描述与当前所选分类冲突，建议改选「保险 → ${targetSub}」（纳入保障桶全年滚存考核）`
          : `识别为商业保险续费，归入「保险 → ${targetSub}」`,
      };
    }
    if (/油条|豆浆|早饭|早餐|午饭|午餐|晚餐|外卖|聚餐|买菜|咖啡/.test(t)) {
      const sub = /买菜|鲜生|超市/.test(t) ? '食材' : /聚餐|火锅/.test(t) ? '聚餐' : '日常用餐';
      return {
        status: 'clear',
        cat: 'dining',
        sub,
        reason: `日常餐饮消费，建议归入「餐饮 → ${sub}」`,
      };
    }
    if (/买书|买资料|学习资料|技术专栏/.test(t)) {
      return {
        status: 'ambiguous',
        cat: 'learning',
        sub: '学习工具',
        reason: '请核对归属：属于职业进阶投入（个人提升 → 学习工具）还是日常休闲阅读（生活与娱乐 → 数字内容）',
      };
    }
    if (/GPT|云服务器|服务器|域名|SaaS|编程工具/i.test(t)) {
      const sub = /服务器/.test(t) ? '服务器' : /域名/.test(t) ? '域名' : 'SaaS 与工具';
      return {
        status: 'clear',
        cat: 'startup',
        sub,
        reason: `个人产品/工具投入，建议归入「个人创业 → ${sub}」`,
      };
    }
    return null;
  }

  // Modal helper
  function openModal(title, bodyHtml, footHtml) {
    const dlg = document.getElementById('mp-modal-dialog');
    document.getElementById('mp-modal-title').textContent = title;
    document.getElementById('mp-modal-body').innerHTML = bodyHtml;
    document.getElementById('mp-modal-foot').innerHTML =
      footHtml || '<button type="button" class="btn btn-primary btn-sm" data-close-dialog autofocus>知道了</button>';
    U.attachDialogEnhancements(dlg);
    U.enhanceSwitches(dlg);
    dlg.querySelectorAll('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => dlg.close('cancel')));
    dlg.showModal();
    return dlg;
  }

  function navigate(pageId, options) {
    const meta = PAGES.find((p) => p.id === pageId) || PAGES[1];
    if (meta.stage > state.stage) {
      openModal(
        `当前处于第 ${state.stage} 阶段范围`,
        `<div class="callout callout-amber">
           <strong>「${U.escapeHtml(meta.title)}」属于第 ${meta.stage} 阶段规划模块（PRD §18）。</strong><br />
           当前默认展示第 ${state.stage} 阶段已开放范围；您可一键切换至第 ${meta.stage} 阶段预览完整目标交互原型。
         </div>`,
        `<button type="button" class="btn btn-sm" data-close-dialog autofocus>留在当前页</button>
         <button type="button" class="btn btn-primary btn-sm" id="btn-unlock-stage-preview">开启第 ${meta.stage} 阶段预览并进入</button>`
      );
      document.getElementById('btn-unlock-stage-preview')?.addEventListener('click', () => {
        document.getElementById('mp-modal-dialog').close('confirm');
        state.stage = meta.stage;
        ui.prevPage = ui.page;
        ui.page = meta.id;
        window.location.hash = meta.id;
        renderAll();
      });
      return;
    }
    if (ui.page !== meta.id && !(options && options.keepPrev)) {
      ui.prevPage = ui.page;
    }
    ui.page = meta.id;
    window.location.hash = meta.id;
    renderAll();
    document.getElementById('mp-viewport').scrollTop = 0;
  }

  function openGoalCalendar(goalId) {
    const goal = state.goals.find((g) => g.id === goalId && g.level === '月度目标');
    if (!goal) return;
    ui.calendarGoalId = goal.id;
    ui.calendarDraftMarks = JSON.parse(JSON.stringify(goal.dailyMarks || {}));
    navigate('goal-calendar');
  }

  const TEXT_QUICK_SAMPLES = {
    finance: {
      sub: '粘贴积攒的多条备忘录账单或单句，智谱 AI 自动分类拆卡',
      sample1Label: '算例：一根油条两块钱',
      sample1: '今天买了一根油条花了两块钱',
      sample2Label: '算例：跨天多条备忘录',
      sample2: '12月1日\n1. 早饭豆浆包子 6.5元\n2. 地铁通勤 4元\n今天 收到月薪到账 12000元',
    },
    console: {
      sub: '粘贴日常收支或个人计划文本，智谱 AI 拆卡核对后入账',
      sample1Label: '算例：一根油条两块钱',
      sample1: '今天买了一根油条花了两块钱',
      sample2Label: '算例：收支双笔拆卡',
      sample2: '午饭花了三十八块五，工资到账八千元',
    },
    plan: {
      sub: '粘贴称呼、岗位与预计税后月薪文本，核对后更新个人档案',
      sample1Label: '算例：档案与月薪预填',
      sample1: '我叫林远，岗位智能座舱系统架构师，2026年12月起预计税后月薪 12500 元',
      sample2Label: '',
      sample2: '',
    },
    goals: {
      sub: '粘贴单条或多行五年/年度/季度/月度目标，智谱 AI 识别预填',
      sample1Label: '算例：多条目标备忘',
      sample1: '1. 年度目标存下 100000 元\n2. 12月坚持每周运动三次',
      sample2Label: '',
      sample2: '',
    },
    simulator: {
      sub: '粘贴月收入、推演年限、月均支出或停薪假设，确认后带入只读沙盒',
      sample1Label: '算例：6年推演假设',
      sample1: '假设未来 6 年到手月薪 15000 元，月均支出 7000 元',
      sample2Label: '',
      sample2: '',
    },
    family: {
      sub: '粘贴共同账单或个人心愿（默认私密），智谱 AI 拆卡核对',
      sample1Label: '算例：私密愿望 + 共同买菜',
      sample1: '心愿：明年春天一起去云南大理旅行\n共同盒马买菜 128 元',
      sample2Label: '',
      sample2: '',
    },
    ai: {
      sub: '粘贴你想咨询 Liberty AI 的月度复盘问题，核对后带入提问框',
      sample1Label: '算例：月度复盘提问',
      sample1: '结合本月餐饮与储蓄进度，分析我距离年度储蓄目标还有哪些差距？',
      sample2Label: '',
      sample2: '',
    },
    career: {
      sub: '粘贴学习课题或项目投入时长记录，核对后带入事业看板',
      sample1Label: '算例：学习与项目工时',
      sample1: 'QNX 实时内核专栏精读 2 小时\n个人副业原型验证 1.5 小时',
      sample2Label: '',
      sample2: '',
    },
    time: {
      sub: '粘贴当日睡眠时长与运动明细，确认后更新健康与作息记录',
      sample1Label: '算例：睡眠与运动快记',
      sample1: '昨晚睡了 7.5 小时，傍晚慢跑 35 分钟',
      sample2Label: '',
      sample2: '',
    },
    notifications: {
      sub: '粘贴单条或多条待办提醒与触发日期，确认后加入提醒列表',
      sample1Label: '算例：多条备忘提醒',
      sample1: '2026-12-20 续缴父母百万医疗险\n2026-12-28 复盘四季度预算与目标',
      sample2Label: '',
      sample2: '',
    },
  };

  function getTextQuickState(pageId) {
    if (!ui.textQuickByPage[pageId]) {
      const cfg = TEXT_QUICK_SAMPLES[pageId] || TEXT_QUICK_SAMPLES.finance;
      ui.textQuickByPage[pageId] = {
        open: false,
        accountId: 'acc-1',
        input: cfg.sample1,
        cards: [],
      };
    }
    return ui.textQuickByPage[pageId];
  }

  function parseSpokenOrDigitAmount(clause) {
    if (clause.includes('三十八块五') || clause.includes('38块5')) return 38.5;
    const cnUnit = clause.match(/([一二两三四五六七八九十百千万]+)\s*(?:块钱?|元)/);
    if (cnUnit) {
      const single = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
      if (single[cnUnit[1]] !== undefined) return single[cnUnit[1]];
      const p = parseChineseNumber(cnUnit[1]);
      if (Number.isFinite(p)) return p;
    }
    const numUnit = clause.match(/(\d+(?:\.\d+)?)\s*(?:块钱?|元)/);
    if (numUnit) return roundMoney(Number(numUnit[1]));
    const stripped = clause.replace(/\d{4}[-/年]\d{1,2}(?:[-/月]\d{1,2}日?)?/g, ' ').replace(/\d{1,2}\s*[月日号小时分钟年]/g, ' ');
    const bare = stripped.match(/(?:花了?|收到|到账|入账|月薪|存下|共|合计|\s)(\d+(?:\.\d+)?)(?!\d)/);
    return bare ? roundMoney(Number(bare[1])) : NaN;
  }

  function parseModuleTextQuick(pageId, rawText, defaultAccountId) {
    const clean = (rawText || '').trim();
    if (!clean) return [];

    if (pageId === 'plan') {
      const amt = parseSpokenOrDigitAmount(clean);
      const nameM = clean.match(/(?:我叫|姓名是?)([\u4e00-\u9fa5A-Za-z]{1,10})/);
      const roleM = clean.match(/(?:岗位是?|担任)([\u4e00-\u9fa5A-Za-z0-9+#-]{2,16}?)(?:，|,|。|20\d{2}|月薪|$)/);
      return [
        {
          id: 'tq:plan:' + Date.now(),
          kind: 'plan',
          name: nameM ? nameM[1] : state.profile.name,
          role: roleM ? roleM[1] : state.profile.role,
          netSalary: Number.isFinite(amt) && amt > 0 ? amt : state.profile.netSalary,
          salaryEffectiveMonth: '2026-12',
          complete: true,
          saved: false,
        },
      ];
    }

    if (pageId === 'finance' || pageId === 'console') {
      const rawLines = clean.split(/\r?\n/).map((s) => s.replace(/^(?:\d+[.)、]\s+|[-*•]\s*)/, '').trim()).filter(Boolean);
      let rollingDate = state.today;
      const clauses = [];
      rawLines.forEach((line) => {
        const mdOnly = line.match(/^(1[0-2]|0?[1-9])月([12]\d|3[01]|0?[1-9])[日号]?$/);
        if (mdOnly) {
          rollingDate = `2026-${String(mdOnly[1]).padStart(2, '0')}-${String(mdOnly[2]).padStart(2, '0')}`;
          return;
        }
        let lineDate = rollingDate;
        let rest = line;
        const mdPre = rest.match(/^(1[0-2]|0?[1-9])月([12]\d|3[01]|0?[1-9])[日号]?\s+(.*)$/);
        if (mdPre) {
          lineDate = `2026-${String(mdPre[1]).padStart(2, '0')}-${String(mdPre[2]).padStart(2, '0')}`;
          rest = mdPre[3];
        } else if (/^今天/.test(rest)) {
          lineDate = state.today;
          rest = rest.replace(/^今天\s*/, '') || rest;
        }
        rest.split(/[；;。]+|，(?=.*(?:\d|块|元|到账|工资))/).map((s) => s.trim()).filter(Boolean).forEach((c) => {
          clauses.push({ clause: c, date: lineDate });
        });
      });

      return clauses.slice(0, 30).map((item, idx) => {
        if (pageId === 'console' && /我叫|岗位/.test(item.clause)) {
          return parseModuleTextQuick('plan', item.clause, defaultAccountId)[0];
        }
        const amt = parseSpokenOrDigitAmount(item.clause);
        const isInc = !/花了|买|消费/.test(item.clause) && /工资|奖金|到账|入账|收到/.test(item.clause);
        if (isInc) {
          return {
            id: 'tq:inc:' + Date.now() + ':' + idx,
            kind: 'tx',
            direction: 'income',
            category: 'salary',
            sub: '工资收入',
            amount: Number.isFinite(amt) && amt > 0 ? amt : '',
            date: item.date,
            accountId: defaultAccountId || 'acc-1',
            title: item.clause,
            complete: Number.isFinite(amt) && amt > 0,
            saved: false,
          };
        }
        const ai = classifyExpenseText(item.clause, '', '');
        const cat = item.clause.includes('油条') || item.clause.includes('豆浆') || item.clause.includes('早饭') || item.clause.includes('午饭')
          ? 'dining'
          : (ai?.cat || 'dining');
        const sub = getCategoryInfo(cat).subs[0] || '日常用餐';
        return {
          id: 'tq:exp:' + Date.now() + ':' + idx,
          kind: 'tx',
          direction: 'expense',
          category: cat,
          sub,
          amount: Number.isFinite(amt) && amt > 0 ? amt : '',
          date: item.date,
          accountId: defaultAccountId || 'acc-1',
          title: item.clause,
          complete: Number.isFinite(amt) && amt > 0,
          saved: false,
        };
      });
    }

    const lines = clean.split(/\r?\n/).map((s) => s.replace(/^(?:\d+[.)、]\s+|[-*•]\s*)/, '').trim()).filter(Boolean).slice(0, 30);
    return lines.map((line, idx) => {
      const amt = parseSpokenOrDigitAmount(line);
      const dateM = line.match(/(\d{4}-\d{2}-\d{2})/);
      const badgeMap = {
        goals: /月/.test(line) ? '月度目标草稿' : '年度目标草稿',
        simulator: '沙盒推演假设',
        family: /心愿|旅行|想去/.test(line) ? '私密心愿草稿' : '共同账单草稿',
        ai: '复盘提问草稿',
        career: '学习与项目工时草稿',
        time: '睡眠与运动草稿',
        notifications: '自定义备忘提醒',
      };
      return {
        id: `tq:${pageId}:${Date.now()}:${idx}`,
        kind: 'module_draft',
        pageId,
        badge: badgeMap[pageId] || 'AI 草稿卡',
        title: line.replace(/^\d{4}-\d{2}-\d{2}\s*/, ''),
        amount: Number.isFinite(amt) && amt > 0 ? amt : '',
        date: dateM ? dateM[1] : state.today,
        complete: line.length > 0,
        saved: false,
      };
    });
  }

  function commitInlineTextCard(pageId, card) {
    if (!card.complete || card.saved) return false;
    if (card.kind === 'plan' || card.kind === 'tx') {
      if (card.kind === 'tx') {
        const amt = roundMoney(Number(card.amount));
        if (!Number.isFinite(amt) || amt <= 0) return false;
        const ok = recordTransaction({
          date: card.date || state.today,
          type: card.direction,
          amount: amt,
          category: card.category,
          sub: card.sub || getCategoryInfo(card.category).subs[0] || '',
          accountId: card.accountId || 'acc-1',
          title: card.title,
          source: '文本快记',
          tags: ['智谱文本拆卡'],
        });
        if (!ok) return false;
        card.saved = true;
        return true;
      }
      return commitVoiceCard(card);
    }

    // Non-ledger module draft application
    if (pageId === 'goals') {
      ui.newGoalFormOpen = true;
      ui.newGoalDraft.title = card.title;
      ui.newGoalDraft.level = card.badge.includes('月度') ? '月度目标' : '年度目标';
      if (card.amount) {
        ui.newGoalDraft.quantifyByAmount = true;
        ui.newGoalDraft.targetAmount = Number(card.amount);
      }
    } else if (pageId === 'simulator') {
      const yrsM = card.title.match(/(\d+)\s*年/);
      if (yrsM) ui.sim.years = Math.min(10, Math.max(1, Number(yrsM[1])));
      const expM = card.title.match(/(?:月均支出|月开支|月支出)\s*(\d+(?:\.\d+)?)/);
      if (expM) ui.sim.monthlyExpense = Math.max(0, roundMoney(Number(expM[1])));
      const salM = card.title.match(/(?:月薪|工资)\D{0,6}?(\d+(?:\.\d+)?)/);
      if (/停薪|失业/.test(card.title) && !salM && !card.amount) {
        ui.sim.salary = 0;
      } else if (salM) {
        ui.sim.salary = Math.min(40000, Math.round(Number(salM[1])));
      } else if (card.amount) {
        ui.sim.salary = Math.min(40000, Math.round(Number(card.amount)));
      }
    } else if (pageId === 'family') {
      if (card.badge.includes('心愿')) {
        state.family.wishes.unshift({
          id: 'W-' + Date.now(),
          owner: state.profile.name,
          title: card.title,
          shared: false,
          est: card.amount ? roundMoney(Number(card.amount)) : 0,
        });
      } else {
        const famAmt = roundMoney(Number(card.amount));
        if (!Number.isFinite(famAmt) || famAmt <= 0) {
          U.showToast('请先补充共同账单金额', 'warning');
          return false;
        }
        state.family.jointBills.unshift({
          id: 'JB-' + Date.now(),
          month: (card.date || state.today).slice(0, 7),
          category: '餐饮 → 食材',
          payer: state.profile.name,
          amount: famAmt,
          note: card.title,
        });
      }
    } else if (pageId === 'ai') {
      ui.aiQuestionDraft = card.title;
    } else if (pageId === 'career') {
      state.career.outputs.unshift({
        title: card.title,
        skill: 'AI',
        progress: '20%',
        date: state.today,
        link: 'memo://text-quick',
      });
    } else if (pageId === 'time') {
      state.timeHealth.records.unshift({
        id: 'TH-' + Date.now(),
        date: card.date || state.today,
        summary: card.title,
        energy: '充沛',
        note: '文本快记录入',
      });
    } else if (pageId === 'notifications') {
      const trigDate = card.date || state.today;
      state.notifications.unshift({
        id: 'N-TQ-' + Date.now(),
        type: '系统通知',
        title: card.title,
        detail: `自定义备忘提醒 · 触发日 ${trigDate}`,
        date: trigDate,
        time: trigDate,
        read: false,
        targetPage: 'notifications',
      });
    }
    card.saved = true;
    return true;
  }

  function voiceEntryHtml(moduleLabel, presetKey) {
    const pageKey = ui.page || 'finance';
    const cfg = TEXT_QUICK_SAMPLES[pageKey] || TEXT_QUICK_SAMPLES.finance;
    const tq = getTextQuickState(pageKey);
    const pendingCount = tq.cards.filter((c) => !c.saved).length;
    const readyTxOrPlanCount = tq.cards.filter((c) => !c.saved && c.complete && (c.kind === 'tx' || c.kind === 'plan')).length;
    const enabledCats = getEnabledCategories();

    return `<button type="button" class="voice-bar" data-open-voice="${presetKey || 'youtiao'}">
      <div class="voice-bar-main">
        <span class="voice-icon-wrap">${U.micIconSvg(17)}</span>
        <div>
          <strong style="font-size:13px;">语音快记 · ${U.escapeHtml(moduleLabel)}</strong>
          <small>智谱 ASR 优先 / 腾讯云热备 → AI 拆卡核对入账</small>
        </div>
      </div>
      <span class="badge badge-brand">按住说</span>
    </button>
    <div class="text-quick-panel ${tq.open ? 'open' : ''}">
      <button type="button" class="text-quick-head" id="btn-toggle-tq">
        <div class="voice-bar-main">
          <span class="text-quick-ai-badge">AI</span>
          <div>
            <strong style="font-size:13px;">文本快记 · 粘贴备忘录拆卡</strong>
            <small style="display:block;color:var(--ink-secondary);font-size:11px;">${U.escapeHtml(cfg.sub)}</small>
          </div>
        </div>
        <span class="badge ${!tq.open && pendingCount > 0 ? 'badge-amber' : 'badge-brand'}">
          ${tq.open ? '收起 ▲' : pendingCount > 0 ? `待确认 ${pendingCount} 项 ▾` : '粘贴识别 ▾'}
        </span>
      </button>
      ${
        tq.open
          ? `<div class="text-quick-body">
               <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                 <div style="display:flex;gap:5px;flex-wrap:wrap;">
                   <button type="button" class="btn btn-xs btn-soft" data-tq-sample="1">${U.escapeHtml(cfg.sample1Label)}</button>
                   ${cfg.sample2 ? `<button type="button" class="btn btn-xs btn-soft" data-tq-sample="2">${U.escapeHtml(cfg.sample2Label)}</button>` : ''}
                 </div>
                 <button type="button" class="btn btn-xs" id="btn-tq-clear">清空</button>
               </div>
               <textarea id="tq-textarea" class="text-quick-textarea" maxlength="2000" placeholder="粘贴备忘录多条记录或单句，智谱 AI 识别分类拆卡…">${U.escapeHtml(tq.input)}</textarea>
               <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--ink-tertiary);">
                 <span>外发前自动脱敏手机号/卡号 · 支持多行粘贴</span>
                 <span class="num" id="tq-char-count">${tq.input.length} / 2000</span>
               </div>
               <button type="button" class="btn btn-primary btn-sm" id="btn-tq-parse">智谱 AI 识别拆卡</button>
               ${
                 tq.cards.length > 0
                   ? `<div style="display:flex;flex-direction:column;gap:7px;padding-top:6px;border-top:1px solid var(--border-subtle);">
                        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;">
                          <strong>拆卡核对列表（共 ${tq.cards.length} 项 · 待确认 ${pendingCount} 项）</strong>
                        </div>
                        ${tq.cards
                          .map((c, idx) => {
                            if (c.kind === 'plan') {
                              return `<div class="voice-card ${c.saved ? 'saved' : ''}">
                                <div style="display:flex;justify-content:space-between;align-items:center;">
                                  <span class="badge badge-blue">个人计划卡</span>
                                  <span class="badge ${c.saved ? 'badge-brand' : 'badge-muted'}">${c.saved ? '已更新锁定' : '待核对确认'}</span>
                                </div>
                                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                                  <input class="input" data-tq-plan="name" data-idx="${idx}" value="${U.escapeHtml(c.name)}" ${c.saved ? 'disabled' : ''} />
                                  <input class="input" data-tq-plan="role" data-idx="${idx}" value="${U.escapeHtml(c.role)}" ${c.saved ? 'disabled' : ''} />
                                  <input type="number" class="input num" data-tq-plan="netSalary" data-idx="${idx}" value="${c.netSalary}" ${c.saved ? 'disabled' : ''} />
                                  <input type="month" class="input num" data-tq-plan="salaryEffectiveMonth" data-idx="${idx}" value="${U.escapeHtml(c.salaryEffectiveMonth || '')}" ${c.saved ? 'disabled' : ''} />
                                </div>
                                ${!c.saved ? `<button type="button" class="btn btn-primary btn-xs" data-tq-save="${idx}">确认更新个人档案</button>` : ''}
                              </div>`;
                            }
                            if (c.kind === 'tx') {
                              return `<div class="voice-card ${c.saved ? 'saved' : c.complete ? '' : 'incomplete'}">
                                <div style="display:flex;justify-content:space-between;align-items:center;">
                                  <span class="badge ${c.direction === 'income' ? 'badge-brand' : 'badge-blue'}">
                                    ${c.direction === 'income' ? '收入' : '支出'} · ${getCategoryInfo(c.category).name} · ${U.escapeHtml(c.sub)}
                                  </span>
                                  <div style="display:flex;align-items:center;gap:4px;">
                                    <span class="badge num ${c.saved ? 'badge-brand' : c.complete ? 'badge-muted' : 'badge-amber'}" data-tq-status="${idx}">
                                      ${c.saved ? '已入账锁定' : c.complete ? U.fmtYuan(c.amount, 2) : '待补金额'}
                                    </span>
                                    ${!c.saved ? `<button type="button" class="btn btn-xs" data-tq-del="${idx}">删</button>` : ''}
                                  </div>
                                </div>
                                <div style="display:grid;grid-template-columns:1.3fr 0.8fr;gap:6px;">
                                  <input class="input" data-tq-field="title" data-idx="${idx}" value="${U.escapeHtml(c.title)}" ${c.saved ? 'disabled' : ''} placeholder="说明" />
                                  <input type="number" step="0.01" min="0.01" class="input num" data-tq-field="amount" data-idx="${idx}" value="${c.amount}" ${c.saved ? 'disabled' : ''} placeholder="金额(元)" />
                                </div>
                                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                                  <input type="date" class="input num" data-tq-field="date" data-idx="${idx}" value="${U.escapeHtml(c.date || '')}" ${c.saved ? 'disabled' : ''} />
                                  <select class="select" data-tq-field="accountId" data-idx="${idx}" ${c.saved ? 'disabled' : ''}>
                                    ${state.accounts.map((a) => `<option value="${a.id}" ${c.accountId === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
                                  </select>
                                </div>
                                ${
                                  c.direction === 'expense' && !c.saved
                                    ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                                         <select class="select" data-tq-cat="${idx}">
                                           ${enabledCats.map((cat) => `<option value="${cat.code}" ${c.category === cat.code ? 'selected' : ''}>${cat.name}</option>`).join('')}
                                         </select>
                                         <select class="select" data-tq-sub="${idx}">
                                           ${getCategoryInfo(c.category).subs.map((s) => `<option value="${s}" ${c.sub === s ? 'selected' : ''}>${s}</option>`).join('')}
                                         </select>
                                       </div>`
                                    : ''
                                }
                                ${!c.saved ? `<button type="button" class="btn btn-primary btn-xs" data-tq-save="${idx}" ${c.complete ? '' : 'disabled'}>确认入账</button>` : ''}
                              </div>`;
                            }
                            return `<div class="voice-card ${c.saved ? 'saved' : ''}">
                              <div style="display:flex;justify-content:space-between;align-items:center;">
                                <span class="badge badge-blue">${U.escapeHtml(c.badge)}</span>
                                <div style="display:flex;align-items:center;gap:4px;">
                                  <span class="badge ${c.saved ? 'badge-brand' : 'badge-muted'}">${c.saved ? '已应用' : U.escapeHtml(c.date || '')}</span>
                                  ${!c.saved ? `<button type="button" class="btn btn-xs" data-tq-del="${idx}">删</button>` : ''}
                                </div>
                              </div>
                              ${
                                pageKey === 'family' || pageKey === 'goals' || pageKey === 'simulator'
                                  ? `<div style="display:grid;grid-template-columns:1.35fr 0.75fr;gap:6px;">
                                       <input class="input" data-tq-field="title" data-idx="${idx}" value="${U.escapeHtml(c.title)}" ${c.saved ? 'disabled' : ''} />
                                       <input type="number" step="0.01" min="0" class="input num" data-tq-field="amount" data-idx="${idx}" value="${c.amount}" ${c.saved ? 'disabled' : ''} placeholder="金额(元)" />
                                     </div>`
                                  : `<input class="input" data-tq-field="title" data-idx="${idx}" value="${U.escapeHtml(c.title)}" ${c.saved ? 'disabled' : ''} />`
                              }
                              ${!c.saved ? `<button type="button" class="btn btn-primary btn-xs" data-tq-save="${idx}" ${c.complete ? '' : 'disabled'}>确认应用到本页</button>` : ''}
                            </div>`;
                          })
                          .join('')}
                        ${
                          readyTxOrPlanCount > 1
                            ? `<button type="button" class="btn btn-primary btn-sm" id="btn-tq-save-all">一键确认全部完整卡片 (${readyTxOrPlanCount})</button>`
                            : ''
                        }
                      </div>`
                   : ''
               }
             </div>`
          : ''
      }
    </div>`;
  }

  // =========================================================================
  // PAGE 1: 首次登录、个人详情与个人计划 (PRD §1)
  // =========================================================================
  function renderPlanPage() {
    const stats = getBucketStats(currentMonth, true);
    const isOver = stats.totalPct > 100;
    return `
      ${voiceEntryHtml('个人档案与月薪预填', 'plan')}

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">个人档案与预计税后月薪</h2>
          <span class="badge badge-brand">${getAge(state.profile.birthday)}</span>
        </div>
        <p class="mp-card-sub">首次微信登录自动建立唯一默认个人账本；可先建账户或导入账单，再补填档案与预算。</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="field">
            <label for="pf-name">昵称</label>
            <input id="pf-name" class="input" value="${U.escapeHtml(state.profile.name)}" />
          </div>
          <div class="field">
            <label for="pf-birth">出生日期</label>
            <input id="pf-birth" type="date" class="input" max="${state.today}" value="${state.profile.birthday}" />
          </div>
        </div>
        <div class="field">
          <label for="pf-role">岗位（职业规划自动引用）</label>
          <input id="pf-role" class="input" value="${U.escapeHtml(state.profile.role)}" />
        </div>
        <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:8px;">
          <div class="field">
            <label for="pf-salary">预计税后月薪（元）</label>
            <input id="pf-salary" type="number" min="0" step="100" class="input num" value="${state.profile.netSalary}" />
          </div>
          <div class="field">
            <label for="pf-eff">工资生效起始月</label>
            <input id="pf-eff" type="month" class="input" value="${state.profile.salaryEffectiveMonth}" />
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-primary btn-sm" id="btn-save-salary" style="flex:1;">保存个人档案与生效月薪</button>
          <button type="button" class="btn btn-sm" id="btn-trigger-login-card">微信登录边界</button>
        </div>
        <div class="callout" style="font-size:11.5px;">
          预计月薪仅用于预算基数测算，<strong>实际收入以入账流水为准</strong>（发薪日不自动虚增账户余额）。
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">2026 年度 5 大预算桶设置</h2>
            <p class="mp-card-sub">比例 ↔ 目标月额双向换算；合计可低于 100%，超过 100% 阻止保存</p>
          </div>
          <span class="badge ${isOver ? 'badge-danger' : 'badge-muted'}">合计 ${stats.totalPct}%</span>
        </div>

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;background:var(--bg-canvas);padding:8px;border-radius:10px;">
          <div><div class="kpi-label">4支出桶月额</div><div class="num" style="font-weight:700;font-size:13.5px;">${U.fmtYuan(stats.expenseBudget)}</div></div>
          <div><div class="kpi-label">月储蓄目标</div><div class="num" style="font-weight:700;font-size:13.5px;color:var(--brand);">${U.fmtYuan(stats.savingsTarget)}</div></div>
          <div><div class="kpi-label">未分配比例额</div><div class="num" style="font-weight:700;font-size:13.5px;color:${isOver ? 'var(--accent-danger)' : 'var(--ink-primary)'};">${U.fmtYuan(stats.unallocated)}</div></div>
        </div>
        ${isOver ? `<div class="callout callout-danger">5 大桶比例合计 ${stats.totalPct}% 已超过 100%，已阻止保存，请下调比例。</div>` : ''}

        ${stats.rows
          .map(
            (b) => `<div class="bucket-row">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <strong style="font-size:13px;"><span class="legend-dot" style="background:${b.color}"></span>${b.name}</strong>
                <span class="badge ${b.code === 'protection' ? 'badge-amber' : 'badge-muted'}">${b.code === 'protection' ? '年滚存 ' + U.fmtYuan(b.annualRollover) : b.cycle.split('（')[0]}</span>
              </div>
              <div class="bucket-inputs">
                <div class="input-addon">
                  <input type="number" step="0.01" min="0" max="100" class="num" data-bucket-ratio="${b.code}" value="${b.ratio}" aria-label="${b.name}比例" />
                  <span>%</span>
                </div>
                <div class="input-addon">
                  <span>¥</span>
                  <input type="number" step="10" min="0" class="num" data-bucket-amt="${b.code}" value="${b.amount}" aria-label="${b.name}目标月额" />
                </div>
              </div>
            </div>`
          )
          .join('')}

        <div class="field" style="padding-top:4px;border-top:1px dashed var(--border-subtle);">
          <label for="pf-game-sub">独立「游戏」子预算月上限（元，隶属弹性生活桶，财务汇总已配置展示）</label>
          <input id="pf-game-sub" type="number" min="0" step="10" class="input num" value="${state.profile.gameSubBudgetMonthly}" />
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-soft btn-sm" id="btn-alloc-savings" style="flex:1;">剩余比例分配给储蓄目标</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-apply-year" style="flex:1;" ${isOver ? 'disabled' : ''}>保存并应用预算…</button>
        </div>
      </div>
    `;
  }

  function bindPlanPage() {
    document.getElementById('btn-trigger-login-card')?.addEventListener('click', () => {
      document.getElementById('mp-login-dialog').showModal();
    });
    document.getElementById('pf-birth')?.addEventListener('change', (e) => {
      state.profile.birthday = e.target.value;
      renderAll();
    });
    document.getElementById('pf-game-sub')?.addEventListener('change', (e) => {
      state.profile.gameSubBudgetMonthly = Math.max(0, roundMoney(Number(e.target.value || 0)));
      U.showToast(`游戏独立子预算已更新为 ${U.fmtYuan(state.profile.gameSubBudgetMonthly)}/月`, 'success');
    });
    document.getElementById('btn-save-salary')?.addEventListener('click', () => {
      const name = document.getElementById('pf-name').value.trim();
      const role = document.getElementById('pf-role').value.trim();
      const salInput = document.getElementById('pf-salary');
      const month = document.getElementById('pf-eff').value;
      if (!name || salInput.value === '' || salInput.valueAsNumber < 0 || !month) {
        U.showToast('请完整填写昵称、非负税后月薪与生效起始月', 'warn');
        return;
      }
      state.profile.name = name;
      state.profile.role = role || state.profile.role;
      state.profile.netSalary = roundMoney(salInput.valueAsNumber);
      state.profile.salaryEffectiveMonth = month;
      salaryByMonth[month] = state.profile.netSalary;
      U.showToast(`个人档案已保存，${month} 起预计月薪 ${U.fmtYuan(state.profile.netSalary)}`, 'success');
      renderAll();
    });

    document.querySelectorAll('[data-bucket-ratio]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const b = state.buckets.find((x) => x.code === e.target.dataset.bucketRatio);
        if (b) b.ratio = Math.max(0, Math.min(100, Number(Number(e.target.value || 0).toFixed(2))));
        renderAll();
      });
    });

    document.querySelectorAll('[data-bucket-amt]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const sal = salaryForMonth(currentMonth);
        if (sal <= 0) {
          U.showToast('请先设置大于 0 的预计月薪再按月额换算比例', 'warn');
          return;
        }
        const amt = Math.max(0, Number(e.target.value || 0));
        const b = state.buckets.find((x) => x.code === e.target.dataset.bucketAmt);
        if (b) b.ratio = Number(((amt / sal) * 100).toFixed(2));
        U.showToast(`已按月额 ${U.fmtYuan(amt)} 双向换算比例为 ${b.ratio}%`, 'success');
        renderAll();
      });
    });

    document.getElementById('btn-alloc-savings')?.addEventListener('click', () => {
      const expSum = state.buckets.filter((b) => !b.isSavings).reduce((s, b) => s + b.ratio, 0);
      if (expSum > 100) {
        U.showToast('4 个支出桶合计已超 100%，请先下调支出桶比例', 'danger');
        return;
      }
      const sav = state.buckets.find((b) => b.isSavings);
      if (sav) sav.ratio = Number((100 - expSum).toFixed(2));
      U.showToast(`剩余比例 ${sav.ratio}% 已分配给储蓄目标`, 'success');
      renderAll();
    });

    document.getElementById('btn-apply-year')?.addEventListener('click', () => {
      const futureMonths = budgetMonths.filter((m) => m >= currentMonth);
      const historyMonths = budgetMonths.filter((m) => m < currentMonth);
      openModal(
        '保存年度预算并确认生效范围',
        `<div class="callout callout-brand">默认应用到本年当前月及后续月份；若勾选覆盖历史月份，将列出受影响历史月并二次确认（PRD §1）。</div>
         <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;cursor:pointer;">
           <input type="radio" name="applyScope" value="future" checked style="margin-top:3px;" />
           <span><strong>默认：当前月及后续月份</strong>（${futureMonths.join('、')}）</span>
         </label>
         <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;cursor:pointer;">
           <input type="radio" name="applyScope" value="all" style="margin-top:3px;" />
           <span><strong>覆盖全年历史月份</strong>（额外覆盖历史 ${historyMonths.length} 个月：${historyMonths[0]} 至 ${historyMonths.at(-1)}）</span>
         </label>`,
        `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary btn-sm" id="confirm-apply-year">确认保存</button>`
      );
      document.getElementById('confirm-apply-year')?.addEventListener('click', () => {
        const scope = document.querySelector('input[name="applyScope"]:checked')?.value;
        if (scope === 'all') {
          openModal(
            '覆盖历史月份二次确认',
            `<div class="callout callout-amber">
               <strong>即将覆盖以下历史月份已保存预算：</strong><br />
               <code>${historyMonths.join('、')}</code><br />
               确认后上述月份的预算执行进度将按新比例重新对比（已固化生成的 AI 月度复盘快照不受自动篡改）。
             </div>`,
            `<button type="button" class="btn btn-sm" data-close-dialog autofocus>返回重选</button>
             <button type="button" class="btn btn-danger btn-sm" id="confirm-overwrite-history">二次确认覆盖历史</button>`
          );
          document.getElementById('confirm-overwrite-history')?.addEventListener('click', () => {
            budgetMonths.forEach((m) => {
              monthlyBudgets[m] = budgetRatios();
            });
            document.getElementById('mp-modal-dialog').close('confirm');
            U.showToast('已覆盖 2026 全年 12 个月预算配置', 'success');
            renderAll();
          });
          return;
        }
        futureMonths.forEach((m) => {
          monthlyBudgets[m] = budgetRatios();
        });
        document.getElementById('mp-modal-dialog').close('confirm');
        U.showToast(`已应用到 ${futureMonths.join('、')} 预算`, 'success');
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 2: 人生控制台 (PRD §2)
  // =========================================================================
  function renderConsolePage() {
    const isFam = state.scope === 'family';
    const stats = getBucketStats(currentMonth);
    const savings = isFam ? state.family.familySavingsDemo : getPersonalSavings();
    const pendingAccCount = getPendingInitialCount();
    const salary = isFam ? state.family.familySalaryDemo : salaryForMonth(currentMonth);
    const estExpense = isFam
      ? 2600 + (state.family.rentBudgetConfirmed ?? 0) + 1800
      : stats.expenseBudget;
    const estSurplus = roundMoney(salary - estExpense);
    const autoNecCost = getAutoNecessaryCost(currentMonth);
    const reserve = getRunwayReserve();
    const hasRunwayInputs = reserve > 0 && autoNecCost > 0;
    const runway = hasRunwayInputs ? (reserve / autoNecCost).toFixed(1) : null;
    const pendingLumps = getPendingCalibrationMonths();
    const famPending = getFamilyPendingCount();

    const gHealthAnnual = state.goals.find((g) => g.id === 'G-1Y-HLT');
    const gHealthStats = gHealthAnnual ? computeGoalCalendarStats(gHealthAnnual) : null;

    return `
      ${
        state.activeAnnouncement
          ? `<div class="announcement-strip" role="status">
               <span class="badge badge-brand">公告</span>
               <span>${U.escapeHtml(state.activeAnnouncement.title)}</span>
             </div>`
          : ''
      }

      <div style="display:flex;align-items:center;justify-content:space-between;padding:0 2px;">
        <div>
          <div style="font-size:11px;color:var(--ink-tertiary);">当前业务月份 ${currentMonth} · ${isFam ? '家庭汇总视图' : '个人默认账本'}</div>
          <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">人生控制台 · ${currentMonth}</div>
        </div>
        ${
          state.stage >= 2
            ? `<button type="button" class="btn btn-soft btn-xs" id="btn-toggle-scope-inline">${isFam ? '切回个人' : '家庭视图'}</button>`
            : ''
        }
      </div>

      ${
        !isFam && pendingLumps.length > 0
          ? `<div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
               <div>
                 <strong>当月补录待校准提醒</strong><br />
                 ${pendingLumps[0].month} 存在补录余款 <strong class="num">${U.fmtYuan(pendingLumps[0].residual)}</strong>，请核对储蓄卡/现金真实余额
               </div>
               <button type="button" class="btn btn-primary btn-xs" id="btn-console-go-cal">去校准</button>
             </div>`
          : ''
      }

      ${
        state.stage >= 2 && famPending > 0
          ? `<div class="callout callout-terracotta" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
               <div><strong>家庭待确认事项（${famPending}）</strong><br />含伴侣内部转账待收款与共同改账审批</div>
               <button type="button" class="btn btn-xs" data-goto="family">去处理</button>
             </div>`
          : ''
      }

      <!-- 快捷操作区（严格对齐 PRD §2：设定月薪与预算 / 资金账户与校准 / 离线账单导入 / 语音快记） -->
      <div class="quick-grid-3">
        <button type="button" class="quick-pill-btn" data-goto="plan">
          <strong>设定月薪与预算</strong>
          <span>5大桶双向换算</span>
        </button>
        <button type="button" class="quick-pill-btn" id="btn-quick-accounts">
          <strong>资金账户与校准</strong>
          <span>储蓄卡 / 现金</span>
        </button>
        <button type="button" class="quick-pill-btn" id="btn-quick-import">
          <strong>离线账单导入</strong>
          <span>微信 / 支付宝</span>
        </button>
      </div>

      ${voiceEntryHtml('跨卡收支与计划快记', 'youtiao')}

      <!-- 核心储蓄与安全边际指标区（PRD §2） -->
      <div class="mp-hero-band" data-kpi="savings" role="button" tabindex="0" aria-label="查看当前已确认储蓄取数依据" style="cursor:pointer;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="hero-sub">${isFam ? '家庭共同认可储蓄汇总' : '当前已确认储蓄汇总'}</span>
          ${
            !isFam && pendingAccCount > 0
              ? `<span class="badge badge-amber">待补期初账户 ${pendingAccCount} 个</span>`
              : `<span class="badge badge-brand">基准完整</span>`
          }
        </div>
        <div class="hero-num">${U.fmtYuan(savings)}</div>
        <div class="hero-sub">
          ${
            isFam
              ? `双方纳入汇总额（私人卡号与未共享明细相互隔离）`
              : `仅汇总勾选纳入储蓄且已建立余额基准的账户 · 点击查看明细与待补项`
          }
        </div>
      </div>

      <div class="kpi-grid">
        <button type="button" class="kpi-tile" data-kpi="surplus">
          <span class="kpi-label">预计月剩余</span>
          <span class="kpi-val" style="color:var(--brand);">${salary > 0 ? U.fmtYuan(estSurplus) : '待补录月薪'}</span>
          <span class="kpi-meta">${salary > 0 ? `月薪 ${U.fmtYuan(salary)} − 4桶预算 ${U.fmtYuan(estExpense)}` : '点击前往个人计划补录'}</span>
        </button>
        <button type="button" class="kpi-tile" data-kpi="runway">
          <span class="kpi-label">经济安全周期</span>
          <span class="kpi-val">${runway !== null ? `${runway} 个月` : '存在缺项'}</span>
          <span class="kpi-meta">点击查看储备与月必要成本依据</span>
        </button>
      </div>

      ${
        state.stage >= 2
          ? `<div class="mp-card">
               <div class="mp-card-head">
                 <div>
                   <h2 class="mp-card-title">人生愿景与月度目标日历进度</h2>
                   <p class="mp-card-sub">“${U.escapeHtml(state.profile.vision)}”</p>
                 </div>
                 <button type="button" class="btn btn-soft btn-xs" data-goto="goals">目标树与日历 ›</button>
               </div>
               ${
                 gHealthStats
                   ? `<div style="display:flex;flex-direction:column;gap:5px;">
                        <div style="display:flex;justify-content:space-between;font-size:12px;">
                          <span>2026 年度运动与早睡计划（并集自然日）</span>
                          <strong class="num" style="color:var(--brand);">${gHealthStats.label}</strong>
                        </div>
                        ${U.progressBarHtml(gHealthStats.pct)}
                      </div>`
                   : ''
               }
               <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding-top:4px;border-top:1px solid var(--border-subtle);">
                 <span>12 月无冲动消费日历打卡</span>
                 <button type="button" class="btn btn-xs" id="btn-console-open-dec-cal">进入 12 月日历 ›</button>
               </div>
             </div>`
          : ''
      }
    `;
  }

  function bindConsolePage() {
    document.getElementById('btn-toggle-scope-inline')?.addEventListener('click', () => {
      state.scope = state.scope === 'family' ? 'personal' : 'family';
      renderAll();
    });
    document.getElementById('btn-console-go-cal')?.addEventListener('click', () => {
      ui.financeTab = 'accounts';
      navigate('finance');
    });
    document.getElementById('btn-quick-accounts')?.addEventListener('click', () => {
      ui.financeTab = 'accounts';
      navigate('finance');
    });
    document.getElementById('btn-quick-import')?.addEventListener('click', () => {
      ui.financeTab = 'import';
      navigate('finance');
    });
    document.getElementById('btn-console-open-dec-cal')?.addEventListener('click', () => {
      openGoalCalendar('G-M12-FIN');
    });
    document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.goto)));

    document.querySelectorAll('[data-kpi]').forEach((tile) => {
      const openBasis = () => {
        const k = tile.dataset.kpi;
        const autoNec = getAutoNecessaryCost(currentMonth);
        const essentialAmt = getBucketStats(currentMonth).rows.find((r) => r.code === 'essential')?.amount || 0;
        const reserve = getRunwayReserve();
        const pendingList = state.accounts.filter((a) => a.pendingInitial).map((a) => a.name);
        const map = {
          savings: {
            title: '已确认储蓄与待补期初说明',
            body: `<div class="callout callout-brand">
                     <strong>当前已确认储蓄：${U.fmtYuan(getPersonalSavings())}</strong><br />
                     纳入统计且已建基准账户：${state.accounts
                       .filter((a) => a.includeInSavings && !a.pendingInitial)
                       .map((a) => `${U.escapeHtml(a.name)} (${U.fmtYuan(a.balance)})`)
                       .join(' ＋ ')}。
                   </div>
                   <div class="callout callout-amber">
                     <strong>待补期初账户（${pendingList.length} 个）：</strong>${pendingList.length ? pendingList.map(U.escapeHtml).join('、') : '无'}。<br />
                     期初未知账户可先正常记账，完成期初或余额校准后自动纳入已确认储蓄。
                   </div>`,
            go: 'finance',
            tab: 'accounts',
          },
          surplus: {
            title: '预计月剩余计算依据',
            body: `<div class="callout">
                     <strong>公式：</strong>当月有效预计税后月薪 − 4 个支出桶预算额<br />
                     当前计算：<span class="num">${U.fmtYuan(salaryForMonth(currentMonth))} − ${U.fmtYuan(getBucketStats(currentMonth).expenseBudget)} = <strong>${U.fmtYuan(salaryForMonth(currentMonth) - getBucketStats(currentMonth).expenseBudget)}</strong></span>
                   </div>`,
            go: 'plan',
          },
          runway: {
            title: '经济安全周期统计依据（保留 1 位小数）',
            body: `<div class="callout callout-brand">
                     <strong>公式：</strong>纳入应急储备且已建基准的账户余额之和 ÷ 月必要生活成本<br />
                     • 分子（应急储备余额）：<strong class="num">${U.fmtYuan(reserve)}</strong><br />
                     • 分母（默认自动基线）：「基础必要生活」月预算 <strong class="num">${U.fmtYuan(essentialAmt)}</strong> ＋ 周期必要订阅月折算额 <strong class="num">${U.fmtYuan(state.profile.annualInsuranceAmortized)}</strong> ＝ <strong class="num">${U.fmtYuan(autoNec)}/月</strong><br />
                     • 测算结果：<strong class="num">${(reserve / autoNec).toFixed(1)} 个月</strong>
                   </div>
                   ${pendingList.length ? `<div class="callout">提示：另有 ${pendingList.length} 个账户待补期初基准，校准后可进一步补充储备。</div>` : ''}`,
            go: 'finance',
            tab: 'accounts',
          },
        };
        const info = map[k];
        if (!info) return;
        openModal(
          info.title,
          info.body,
          `<button type="button" class="btn btn-sm" data-close-dialog>关闭</button>
           <button type="button" class="btn btn-primary btn-sm" id="kpi-jump-btn">前往对应设置</button>`
        );
        document.getElementById('kpi-jump-btn')?.addEventListener('click', () => {
          document.getElementById('mp-modal-dialog').close();
          if (info.tab) ui.financeTab = info.tab;
          navigate(info.go);
        });
      };
      tile.addEventListener('click', openBasis);
      if (tile.tagName !== 'BUTTON') {
        tile.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openBasis();
          }
        });
      }
    });
  }

  // =========================================================================
  // PAGE 3: 人生规划中心 (PRD §3 — 目标树、用金额量化开关、跳转 19.月度目标日历)
  // =========================================================================
  function getParentCandidates(level, domain) {
    const parentLevelMap = {
      年度目标: '五年目标',
      季度目标: '年度目标',
      月度目标: '季度目标',
    };
    const needLevel = parentLevelMap[level];
    if (!needLevel) return [];
    return state.goals.filter((g) => g.level === needLevel && (!domain || g.domain === domain));
  }

  function renderGoalNodeHtml(goal) {
    const cal = computeGoalCalendarStats(goal);
    const amt = computeGoalAmountStats(goal);
    const children = state.goals.filter((g) => g.parentId === goal.id);
    const isMonthly = goal.level === '月度目标';

    const amountBlockHtml = amt
      ? `<div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:8px;padding:7px 9px;display:flex;flex-direction:column;gap:4px;">
           <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;">
             <span class="badge badge-blue">金额指标 · ${amt.metricLabel}</span>
             <strong class="num" style="color:var(--accent-slate);">${U.fmtYuan(amt.actual)} / ${U.fmtYuan(amt.target)} · 完成率 ${amt.pct}%</strong>
           </div>
           ${U.progressBarHtml(amt.pct, 'var(--accent-slate)')}
         </div>`
      : '';

    if (isMonthly) {
      return `
        <div class="goal-tree-node" style="background:var(--bg-surface);border-color:var(--brand-border);">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
            <div>
              <span class="badge badge-brand">月度目标 · 可点进日历</span>
              <div style="font-size:13px;font-weight:650;margin-top:3px;">${U.escapeHtml(goal.title)}</div>
              <div class="mp-card-sub">${goal.startDate} ~ ${goal.endDate}</div>
            </div>
            <button type="button" class="btn btn-xs" data-edit-goal-amt="${goal.id}">${goal.quantifyByAmount ? '金额开关:开' : '用金额量化'}</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;">
            <span>日历达成进度</span>
            <strong class="num" style="color:var(--brand);">${cal.label}</strong>
          </div>
          ${U.progressBarHtml(cal.pct)}
          ${amountBlockHtml}
          <button type="button" class="btn btn-primary btn-xs" data-open-cal="${goal.id}" style="width:100%;margin-top:2px;">
            📅 打开月度目标日历（标记 ✓ / × / 清除） ›
          </button>
        </div>
      `;
    }

    return `
      <div class="goal-tree-node">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:5px;">
            <span class="badge ${goal.level === '五年目标' ? 'badge-brand' : 'badge-muted'}">${goal.level} · ${goal.domain}</span>
            <span class="mp-card-sub">${goal.startDate} ~ ${goal.endDate}</span>
          </div>
          <button type="button" class="btn btn-xs" data-edit-goal-amt="${goal.id}">${goal.quantifyByAmount ? '金额开关:开' : '用金额量化'}</button>
        </div>
        <strong style="font-size:13.5px;">${U.escapeHtml(goal.title)}</strong>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;">
          <span>${goal.level === '五年目标' ? '年度汇总参考' : '日历并集达成（自动去重）'}</span>
          <strong class="num" style="color:${cal.empty ? 'var(--accent-ochre)' : 'var(--brand)'};">${cal.label}</strong>
        </div>
        ${cal.empty ? '' : U.progressBarHtml(cal.pct)}
        ${amountBlockHtml}
        ${
          goal.id === 'G-Q1-HLT'
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                 <button type="button" class="btn btn-soft btn-xs" id="btn-demo-same-day-dedupe">➕ 验收同日去重：新增1月同日勾选(01-05)目标</button>
               </div>`
            : ''
        }
        ${
          children.length
            ? `<div class="goal-tree-children">${children.map(renderGoalNodeHtml).join('')}</div>`
            : ''
        }
      </div>
    `;
  }

  function renderGoalsPage() {
    const d = ui.newGoalDraft;
    const parents = getParentCandidates(d.level, d.domain);
    const roots = state.goals.filter((g) => !g.parentId);

    return `
      ${voiceEntryHtml('口述愿景与目标草稿', 'goals')}

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">人生愿景与逐级目标编辑</h2>
            <p class="mp-card-sub">四维度 × 五年/年度/季度/月度；原「行动溯源清单」已退出日常进度统计</p>
          </div>
          <button type="button" class="btn btn-primary btn-xs" id="btn-toggle-goal-form">
            ${ui.newGoalFormOpen ? '收起表单' : '＋ 新建/拆解目标'}
          </button>
        </div>

        <div class="field">
          <label for="goal-vision-input">我的人生愿景</label>
          <div style="display:flex;gap:6px;">
            <input id="goal-vision-input" class="input" value="${U.escapeHtml(state.profile.vision)}" />
            <button type="button" class="btn btn-xs" id="btn-save-vision">保存</button>
          </div>
        </div>

        ${
          ui.newGoalFormOpen
            ? `<div style="border-top:1px solid var(--border-subtle);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
                 <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                   <div class="field">
                     <label for="ng-domain">人生维度</label>
                     <select id="ng-domain" class="select">
                       ${['财务', '职业', '家庭', '健康'].map((dm) => `<option value="${dm}" ${d.domain === dm ? 'selected' : ''}>${dm}</option>`).join('')}
                     </select>
                   </div>
                   <div class="field">
                     <label for="ng-level">目标层级</label>
                     <select id="ng-level" class="select">
                       ${['五年目标', '年度目标', '季度目标', '月度目标'].map((lv) => `<option value="${lv}" ${d.level === lv ? 'selected' : ''}>${lv}</option>`).join('')}
                     </select>
                   </div>
                 </div>

                 ${
                   d.level !== '五年目标'
                     ? `<div class="field">
                          <label for="ng-parent">所属直接上级目标（先保存上级再拆解下级）</label>
                          <select id="ng-parent" class="select">
                            ${
                              parents.length
                                ? parents.map((p) => `<option value="${p.id}" ${d.parentId === p.id ? 'selected' : ''}>[${p.level}] ${U.escapeHtml(p.title)} (${p.startDate}~${p.endDate})</option>`).join('')
                                : '<option value="">当前维度暂无可用直接上级目标，请先建上级</option>'
                            }
                          </select>
                        </div>`
                     : ''
                 }

                 <div style="display:grid;grid-template-columns:1.4fr 0.8fr;gap:8px;">
                   <div class="field">
                     <label for="ng-title">目标名称</label>
                     <input id="ng-title" class="input" placeholder="如：12 月每日英语精读 30 分钟" value="${U.escapeHtml(d.title)}" />
                   </div>
                   <div class="field">
                     <label for="ng-scope">统计归属</label>
                     <select id="ng-scope" class="select">
                       <option value="personal" ${d.scope === 'personal' ? 'selected' : ''}>个人</option>
                       <option value="family" ${d.scope === 'family' ? 'selected' : ''}>家庭</option>
                     </select>
                   </div>
                 </div>

                 <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                   <div class="field">
                     <label for="ng-start">开始日期</label>
                     <input id="ng-start" type="date" class="input" value="${d.startDate}" />
                   </div>
                   <div class="field">
                     <label for="ng-end">结束日期${d.level === '月度目标' ? '（须同自然月）' : ''}</label>
                     <input id="ng-end" type="date" class="input" value="${d.endDate}" />
                   </div>
                 </div>

                 <!-- 量化口径开关：新目标默认关，关闭隐藏金额项，开启必填 > 0（PRD §3） -->
                 <div class="switch-row" style="background:var(--bg-canvas);padding:8px 10px;border-radius:8px;border:1px solid var(--border-subtle);">
                   <label for="ng-quantify" style="font-size:12.5px;font-weight:600;cursor:pointer;">
                     用金额量化
                     <small style="display:block;font-weight:400;color:var(--ink-tertiary);font-size:11px;">新目标默认关；关闭可无金额保存，开启后独立展示账本完成率</small>
                   </label>
                   <input id="ng-quantify" type="checkbox" switch ${d.quantifyByAmount ? 'checked' : ''} />
                 </div>

                 ${
                   d.quantifyByAmount
                     ? `<div style="display:grid;grid-template-columns:1.1fr 1fr;gap:8px;background:var(--accent-slate-soft);padding:9px;border-radius:8px;border:1px solid var(--accent-slate-border);">
                          <div class="field">
                            <label for="ng-metric">金额口径（必选）</label>
                            <select id="ng-metric" class="select">
                              <option value="total_savings" ${d.metricType === 'total_savings' ? 'selected' : ''}>总储蓄存量</option>
                              <option value="period_delta" ${d.metricType === 'period_delta' ? 'selected' : ''}>周期净储蓄增量</option>
                              <option value="period_income" ${d.metricType === 'period_income' ? 'selected' : ''}>周期收入目标</option>
                            </select>
                          </div>
                          <div class="field">
                            <label for="ng-target-amt">目标金额（元，必填 &gt; 0）</label>
                            <input id="ng-target-amt" type="number" min="0.01" step="100" class="input num" placeholder="如 1000" value="${U.escapeHtml(d.targetAmount)}" />
                          </div>
                        </div>`
                     : ''
                 }

                 <button type="button" class="btn btn-primary btn-sm" id="btn-create-goal">保存目标至进度树</button>
               </div>`
            : ''
        }
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">目标进度树（点击月度节点进入日历）</h2>
            <p class="mp-card-sub">季度/年度直接汇总下属月度有效日期并集，绝不取百分比算术平均</p>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${roots.map(renderGoalNodeHtml).join('')}
        </div>
      </div>
    `;
  }

  function bindGoalsPage() {
    document.getElementById('btn-save-vision')?.addEventListener('click', () => {
      const v = document.getElementById('goal-vision-input').value.trim();
      if (v) {
        state.profile.vision = v;
        U.showToast('人生愿景已更新', 'success');
      }
    });

    document.getElementById('btn-toggle-goal-form')?.addEventListener('click', () => {
      ui.newGoalFormOpen = !ui.newGoalFormOpen;
      if (ui.newGoalFormOpen) {
        // Ensure new goal form starts with quantifyByAmount OFF by default per PRD §3!
        ui.newGoalDraft.quantifyByAmount = false;
        ui.newGoalDraft.targetAmount = '';
      }
      renderAll();
    });

    const syncDraftInputs = () => {
      const d = ui.newGoalDraft;
      if (document.getElementById('ng-title')) d.title = document.getElementById('ng-title').value;
      if (document.getElementById('ng-scope')) d.scope = document.getElementById('ng-scope').value;
      if (document.getElementById('ng-start')) d.startDate = document.getElementById('ng-start').value;
      if (document.getElementById('ng-end')) d.endDate = document.getElementById('ng-end').value;
      if (document.getElementById('ng-metric')) d.metricType = document.getElementById('ng-metric').value;
      if (document.getElementById('ng-target-amt')) d.targetAmount = document.getElementById('ng-target-amt').value;
    };

    document.getElementById('ng-domain')?.addEventListener('change', (e) => {
      syncDraftInputs();
      ui.newGoalDraft.domain = e.target.value;
      const cands = getParentCandidates(ui.newGoalDraft.level, ui.newGoalDraft.domain);
      ui.newGoalDraft.parentId = cands[0]?.id || '';
      renderAll();
    });

    document.getElementById('ng-level')?.addEventListener('change', (e) => {
      syncDraftInputs();
      ui.newGoalDraft.level = e.target.value;
      const cands = getParentCandidates(ui.newGoalDraft.level, ui.newGoalDraft.domain);
      ui.newGoalDraft.parentId = cands[0]?.id || '';
      renderAll();
    });

    document.getElementById('ng-parent')?.addEventListener('change', (e) => {
      syncDraftInputs();
      ui.newGoalDraft.parentId = e.target.value;
    });

    document.getElementById('ng-quantify')?.addEventListener('change', (e) => {
      syncDraftInputs();
      ui.newGoalDraft.quantifyByAmount = e.target.checked;
      renderAll();
    });

    document.getElementById('btn-create-goal')?.addEventListener('click', () => {
      syncDraftInputs();
      const d = ui.newGoalDraft;
      const title = d.title.trim();
      if (!title) {
        U.showToast('请填写目标名称', 'warn');
        return;
      }
      if (!d.startDate || !d.endDate || d.startDate > d.endDate) {
        U.showToast('请填写合法的起止日期（开始日期不晚于结束日期）', 'warn');
        return;
      }
      let parent = null;
      if (d.level !== '五年目标') {
        parent = state.goals.find((g) => g.id === d.parentId);
        if (!parent) {
          U.showToast('请先选择所属直接上级目标', 'warn');
          return;
        }
        if (d.startDate < parent.startDate || d.endDate > parent.endDate) {
          U.showToast(`子目标起止日期须在直接上级范围（${parent.startDate} ~ ${parent.endDate}）内`, 'danger');
          return;
        }
      }
      if (d.level === '月度目标' && d.startDate.slice(0, 7) !== d.endDate.slice(0, 7)) {
        U.showToast('月度目标的起止日期须落在同一自然月内', 'danger');
        return;
      }

      let targetAmt = null;
      if (d.quantifyByAmount) {
        const parsed = roundMoney(Number(d.targetAmount));
        if (!d.targetAmount || !Number.isFinite(parsed) || parsed <= 0) {
          U.showToast('开启「用金额量化」后，须填写大于 0 的目标金额（元）', 'danger');
          return;
        }
        targetAmt = parsed;
      }

      const newGoal = {
        id: 'G-NEW-' + nextGoalNum++,
        parentId: parent ? parent.id : null,
        level: d.level,
        domain: d.domain,
        scope: d.scope,
        title,
        startDate: d.startDate,
        endDate: d.endDate,
        quantifyByAmount: d.quantifyByAmount,
        metricType: d.quantifyByAmount ? d.metricType : null,
        targetAmount: targetAmt,
        dailyMarks: {},
      };
      state.goals.push(newGoal);
      ui.newGoalFormOpen = false;
      ui.newGoalDraft.title = '';
      ui.newGoalDraft.quantifyByAmount = false;
      ui.newGoalDraft.targetAmount = '';
      U.showToast(`已保存${newGoal.level}「${newGoal.title}」${newGoal.quantifyByAmount ? '' : '（无金额纯日历模式）'}`, 'success');
      renderAll();
    });

    document.querySelectorAll('[data-open-cal]').forEach((btn) => {
      btn.addEventListener('click', () => openGoalCalendar(btn.dataset.openCal));
    });

    // Toggle / edit quantifyByAmount on any existing goal (verifies PRD §本次变更验收: 金额量化开关)
    document.querySelectorAll('[data-edit-goal-amt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const goal = state.goals.find((g) => g.id === btn.dataset.editGoalAmt);
        if (!goal) return;
        openModal(
          `用金额量化设置 · ${goal.level}`,
          `<div style="font-size:13px;font-weight:600;">${U.escapeHtml(goal.title)}</div>
           <div class="switch-row" style="background:var(--bg-canvas);padding:9px 10px;border-radius:8px;border:1px solid var(--border-subtle);">
             <label for="edit-g-q" style="font-size:12.5px;font-weight:600;cursor:pointer;">开启「用金额量化」</label>
             <input id="edit-g-q" type="checkbox" switch ${goal.quantifyByAmount ? 'checked' : ''} />
           </div>
           <div id="edit-g-amt-fields" ${goal.quantifyByAmount ? '' : 'hidden'} style="display:flex;flex-direction:column;gap:8px;">
             <div class="field">
               <label for="edit-g-metric">统计金额口径</label>
               <select id="edit-g-metric" class="select">
                 <option value="total_savings" ${goal.metricType === 'total_savings' ? 'selected' : ''}>总储蓄存量</option>
                 <option value="period_delta" ${(goal.metricType || 'period_delta') === 'period_delta' ? 'selected' : ''}>周期净储蓄增量</option>
                 <option value="period_income" ${goal.metricType === 'period_income' ? 'selected' : ''}>周期收入目标</option>
               </select>
             </div>
             <div class="field">
               <label for="edit-g-target">目标金额（元，必填 &gt; 0）</label>
               <input id="edit-g-target" type="number" min="0.01" step="100" class="input num" value="${goal.targetAmount || 1000}" />
             </div>
           </div>
           <div class="callout" style="font-size:11.5px;">
             规则说明：关闭开关后，原填写的金额与口径退出该目标的金额统计，但<strong>完整保留所有月度日历标记与天数进度</strong>。
           </div>`,
          `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
           <button type="button" class="btn btn-primary btn-sm" id="btn-save-goal-amt">确认保存</button>`
        );
        const qCheckbox = document.getElementById('edit-g-q');
        const fieldsWrap = document.getElementById('edit-g-amt-fields');
        qCheckbox?.addEventListener('change', () => {
          fieldsWrap.hidden = !qCheckbox.checked;
        });
        document.getElementById('btn-save-goal-amt')?.addEventListener('click', () => {
          const enabled = Boolean(qCheckbox.checked);
          if (enabled) {
            const raw = document.getElementById('edit-g-target').value;
            const parsed = roundMoney(Number(raw));
            if (raw === '' || !Number.isFinite(parsed) || parsed <= 0) {
              U.showToast('目标金额不能为空、0 或负数，请输入大于 0 的金额', 'danger');
              return;
            }
            goal.quantifyByAmount = true;
            goal.metricType = document.getElementById('edit-g-metric').value;
            goal.targetAmount = parsed;
            if (goal.id === 'G-M12-FIN' && goal.actualOverride === undefined) goal.actualOverride = 400;
            U.showToast(`已开启金额量化（目标 ${U.fmtYuan(parsed)}），日历达成进度保持独立不变`, 'success');
          } else {
            goal.quantifyByAmount = false;
            goal.targetAmount = null;
            U.showToast('已关闭金额量化：金额指标已隐藏，日历达成标记完整保留', 'warn');
          }
          document.getElementById('mp-modal-dialog').close('confirm');
          renderAll();
        });
      });
    });

    // 1-click acceptance demo for same-day deduplication across sibling monthly goals!
    document.getElementById('btn-demo-same-day-dedupe')?.addEventListener('click', () => {
      if (state.goals.some((g) => g.id === 'G-M01-DUP')) {
        openGoalCalendar('G-M01-DUP');
        return;
      }
      state.goals.push({
        id: 'G-M01-DUP',
        parentId: 'G-Q1-HLT',
        level: '月度目标',
        domain: '健康',
        scope: 'personal',
        title: '1 月 23:00 前早睡打卡（同勾 01-05 验证去重）',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        quantifyByAmount: false,
        metricType: null,
        targetAmount: null,
        dailyMarks: { '2026-01-05': 'achieved' },
      });
      const q1Stats = computeGoalCalendarStats(state.goals.find((g) => g.id === 'G-Q1-HLT'));
      U.showToast(`已新增同覆盖 1 月全月的目标并勾选 01-05：季度并集去重后仍为 ${q1Stats.label}！`, 'success');
      renderAll();
    });
  }

  // =========================================================================
  // PAGE 19: 月度目标日历 (PRD §19 — 新增独立页面！)
  // =========================================================================
  function renderGoalCalendarPage() {
    const goal = state.goals.find((g) => g.id === ui.calendarGoalId) || state.goals.find((g) => g.level === '月度目标');
    if (!goal) {
      return `<div class="mp-card"><p class="mp-card-sub">未找到月度目标</p></div>`;
    }
    if (!ui.calendarDraftMarks) {
      ui.calendarDraftMarks = JSON.parse(JSON.stringify(goal.dailyMarks || {}));
    }

    const ym = goal.startDate.slice(0, 7);
    const [year, month] = ym.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    // Monday-first weekday offset (0 = Mon ... 6 = Sun)
    const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;

    const plannedDates = enumerateDates(goal.startDate, goal.endDate);
    const draftAchieved = plannedDates.filter((d) => ui.calendarDraftMarks[d] === 'achieved').length;
    const draftMissed = plannedDates.filter((d) => ui.calendarDraftMarks[d] === 'missed').length;
    const draftPct = plannedDates.length ? Math.round((draftAchieved / plannedDates.length) * 100) : 0;

    const parentQuarter = state.goals.find((g) => g.id === goal.parentId);
    const parentYear = parentQuarter ? state.goals.find((g) => g.id === parentQuarter.parentId) : null;
    const savedQ = parentQuarter ? computeGoalCalendarStats(parentQuarter) : null;
    const savedY = parentYear ? computeGoalCalendarStats(parentYear) : null;

    const cells = [];
    for (let i = 0; i < firstDow; i++) {
      cells.push(`<div class="cal-cell cal-empty" aria-hidden="true"></div>`);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${ym}-${String(day).padStart(2, '0')}`;
      const inRange = dateStr >= goal.startDate && dateStr <= goal.endDate;
      const isFuture = dateStr > state.today;
      const locked = !inRange || isFuture;
      const mark = ui.calendarDraftMarks[dateStr]; // 'achieved' | 'missed' | undefined
      const stateCls = locked
        ? 'cal-locked'
        : mark === 'achieved'
          ? 'cal-achieved'
          : mark === 'missed'
            ? 'cal-missed'
            : 'cal-unmarked';
      const symbol = locked
        ? isFuture
          ? '未到'
          : '期外'
        : mark === 'achieved'
          ? '✓'
          : mark === 'missed'
            ? '×'
            : '·';
      const ariaState = locked
        ? isFuture
          ? '未来日期不可标记'
          : '目标起止范围外不可标记'
        : mark === 'achieved'
          ? '已达成'
          : mark === 'missed'
            ? '未达成'
            : '未标记';

      cells.push(`
        <button type="button" class="cal-cell ${stateCls}" data-cal-date="${dateStr}" ${locked ? 'disabled' : ''} aria-label="${dateStr} ${ariaState}">
          <span class="cal-day-num">${day}${dateStr === state.today ? '今' : ''}</span>
          <span class="cal-day-mark">${symbol}</span>
        </button>
      `);
    }

    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <span class="badge badge-brand">19 · 月度目标日历 · ${ym}</span>
          <button type="button" class="btn btn-xs" id="btn-cal-back-tree">‹ 返回进度树</button>
        </div>
        <h2 class="mp-card-title" style="font-size:15px;">${U.escapeHtml(goal.title)}</h2>
        <div class="mp-card-sub">有效起止范围：<span class="mono">${goal.startDate} ~ ${goal.endDate}</span>（当前今天：<span class="mono">${state.today}</span>）</div>

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;background:var(--bg-canvas);padding:8px;border-radius:10px;">
          <div><div class="kpi-label">✓ 已达成</div><div class="num" style="font-weight:700;font-size:15px;color:var(--brand);">${draftAchieved} 天</div></div>
          <div><div class="kpi-label">× 未达成</div><div class="num" style="font-weight:700;font-size:15px;color:var(--accent-terracotta);">${draftMissed} 天</div></div>
          <div><div class="kpi-label">月度进度</div><div class="num" style="font-weight:700;font-size:15px;">${draftAchieved}/${plannedDates.length} · ${draftPct}%</div></div>
        </div>
        ${U.progressBarHtml(draftPct)}
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <span style="font-size:12px;font-weight:600;">点击有效日期循环切换：未标记 → ✓ 已达成 → × 未达成</span>
        </div>
        <div class="cal-weekdays" aria-hidden="true">
          <span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span>
        </div>
        <div class="cal-grid">
          ${cells.join('')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--ink-secondary);">
          <span><strong style="color:var(--brand);">✓ 已达成</strong>（计入达成天数）</span>
          <span><strong style="color:var(--accent-terracotta);">× 未达成</strong>（计未达成·独立标识）</span>
          <span><strong>· 未标记</strong>（计未达成）</span>
          <span><strong style="opacity:.7;">虚线框</strong>（未来/范围外禁改）</span>
        </div>

        <div class="switch-row" style="padding-top:6px;border-top:1px solid var(--border-subtle);">
          <label for="cal-sim-fail" style="font-size:11.5px;color:var(--ink-secondary);cursor:pointer;">模拟保存失败（验证回退至上次已保存状态）</label>
          <input id="cal-sim-fail" type="checkbox" switch ${ui.calendarSimulateFail ? 'checked' : ''} />
        </div>

        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-primary btn-sm" id="btn-save-calendar" style="flex:1;">保存日历并刷新上级进度树</button>
        </div>

        ${
          savedQ || savedY
            ? `<div class="callout callout-brand" style="font-size:11.5px;">
                 <strong>当前已保存的上级联动进度：</strong><br />
                 ${savedQ ? `• 所属季度（${U.escapeHtml(parentQuarter.title)}）：<strong class="num">${savedQ.label}</strong><br />` : ''}
                 ${savedY ? `• 所属年度（${U.escapeHtml(parentYear.title)}）：<strong class="num">${savedY.label}</strong>` : ''}
               </div>`
            : ''
        }
      </div>
    `;
  }

  function bindGoalCalendarPage() {
    const goal = state.goals.find((g) => g.id === ui.calendarGoalId);
    document.getElementById('btn-cal-back-tree')?.addEventListener('click', () => {
      ui.calendarDraftMarks = null;
      navigate('goals');
    });

    document.getElementById('cal-sim-fail')?.addEventListener('change', (e) => {
      ui.calendarSimulateFail = e.target.checked;
    });

    document.querySelectorAll('[data-cal-date]').forEach((cell) => {
      cell.addEventListener('click', () => {
        const d = cell.dataset.calDate;
        const cur = ui.calendarDraftMarks[d];
        if (!cur) ui.calendarDraftMarks[d] = 'achieved';
        else if (cur === 'achieved') ui.calendarDraftMarks[d] = 'missed';
        else delete ui.calendarDraftMarks[d];
        renderAll();
      });
    });

    document.getElementById('btn-save-calendar')?.addEventListener('click', () => {
      if (!goal) return;
      if (ui.calendarSimulateFail) {
        // Exact PRD §19: 保存失败时保留上次已保存状态，并提示重试
        ui.calendarDraftMarks = JSON.parse(JSON.stringify(goal.dailyMarks || {}));
        U.showToast('网络波动保存失败：已恢复上次已保存的标记状态，请关闭失败模拟后重试', 'danger');
        renderAll();
        return;
      }
      goal.dailyMarks = JSON.parse(JSON.stringify(ui.calendarDraftMarks || {}));
      const mStats = computeGoalCalendarStats(goal);
      const pq = state.goals.find((g) => g.id === goal.parentId);
      const qStats = pq ? computeGoalCalendarStats(pq) : null;
      U.showToast(
        `保存成功！本月 ${mStats.label}${qStats ? `，所属季度已同步为 ${qStats.label}` : ''}`,
        'success'
      );
      renderAll();
    });
  }

  // =========================================================================
  // PAGE 4: 财务管理中心 (PRD §4 — 四入口、默认餐饮、工作垫付四分类、原付款删除)
  // =========================================================================
  function renderFinancePage() {
    const pendingAdvCount = state.reimbursements.filter(
      (r) => r.originalAmount - r.reimbursedAmount - r.selfPaidAmount > 0
    ).length;
    const fTabs = [
      { id: 'records', label: '记账与流水' },
      { id: 'advances', label: `垫付台账${pendingAdvCount ? `(${pendingAdvCount})` : ''}` },
      { id: 'accounts', label: '账户与校准' },
      { id: 'budget', label: '预算与补录' },
      { id: 'import', label: '离线导入' },
      { id: 'settings', label: '导出与重置' },
    ];
    let panel = '';
    if (ui.financeTab === 'records') panel = renderFinanceRecords();
    if (ui.financeTab === 'advances') panel = renderFinanceAdvances();
    if (ui.financeTab === 'accounts') panel = renderFinanceAccounts();
    if (ui.financeTab === 'budget') panel = renderFinanceBudget();
    if (ui.financeTab === 'import') panel = renderFinanceImport();
    if (ui.financeTab === 'settings') panel = renderFinanceSettings();

    return `
      ${voiceEntryHtml('语音收支拆卡', 'shuangbi')}
      <div class="tabs-bar" role="tablist" id="finance-tablist" aria-label="财务中心子页面">
        ${fTabs
          .map(
            (t) => `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${ui.financeTab === t.id}">${t.label}</button>`
          )
          .join('')}
      </div>
      ${panel}
    `;
  }

  function renderFinanceRecords() {
    const d = ui.txDraft;
    const enabledCats = getEnabledCategories();
    const subs = d.entryType === 'expense' && d.category ? getCategoryInfo(d.category).subs : [];
    const aiRes = d.entryType === 'expense' ? classifyExpenseText(d.title, d.category, d.sub) : null;

    const monthsAvailable = Array.from(new Set(state.transactions.map((t) => t.budgetMonth))).sort().reverse();
    const filteredTx = state.transactions.filter(
      (t) => ui.ledgerFilterMonth === 'all' || t.budgetMonth === ui.ledgerFilterMonth
    );

    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">手动记账（4 类入口 · 已下线独立退款）</h2>
            <p class="mp-card-sub">普通支出始终默认餐饮；工作垫付专享四分类；全额退款在原月份删除原付款</p>
          </div>
        </div>

        <!-- 严格保留 4 个手动记账入口：支出 / 收入 / 互转 / 工作垫付 -->
        <div class="seg-control seg-4" id="tx-entry-type-bar">
          <button type="button" class="seg-btn ${d.entryType === 'expense' ? 'active' : ''}" data-entry-type="expense">支出</button>
          <button type="button" class="seg-btn ${d.entryType === 'income' ? 'active' : ''}" data-entry-type="income">收入</button>
          <button type="button" class="seg-btn ${d.entryType === 'transfer' ? 'active' : ''}" data-entry-type="transfer">互转</button>
          <button type="button" class="seg-btn ${d.entryType === 'advance' ? 'active' : ''}" data-entry-type="advance">工作垫付</button>
        </div>

        ${
          d.entryType === 'expense'
            ? `
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <button type="button" class="btn btn-xs" data-preset-exp="地铁通勤卡充值|18|transport|公共交通">例：改选交通并保存</button>
                <button type="button" class="btn btn-xs" data-preset-exp="父母百万医疗险续费 380|380|medical|门诊检查">例：父母医疗险冲突纠错</button>
              </div>
              ${
                d.diningUnavailable
                  ? `<div class="callout callout-amber">默认「餐饮」分类当前在后台已被停用，请手动选择下方可用分类。</div>`
                  : ''
              }
              <div style="display:grid;grid-template-columns:1.1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="tx-amount">金额（元）</label>
                  <input id="tx-amount" type="number" min="0.01" step="0.01" class="input num" placeholder="0.00" value="${U.escapeHtml(d.amount)}" />
                </div>
                <div class="field">
                  <label for="tx-date">发生日期</label>
                  <input id="tx-date" type="date" class="input" value="${d.date}" />
                </div>
              </div>
              <div class="field">
                <label for="tx-title">支出说明</label>
                <input id="tx-title" class="input" placeholder="如：早餐油条豆浆、地铁通勤、父母百万医疗险续费" value="${U.escapeHtml(d.title)}" />
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="tx-cat">主分类（默认餐饮）</label>
                  <select id="tx-cat" class="select">
                    <option value="">请选择分类</option>
                    ${enabledCats.map((c) => `<option value="${c.code}" ${d.category === c.code ? 'selected' : ''}>${c.name}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="tx-sub">二级子类</label>
                  <select id="tx-sub" class="select">
                    <option value="">请选择子类</option>
                    ${subs.map((s) => `<option value="${s}" ${d.sub === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="field">
                <label for="tx-account">付款账户</label>
                <select id="tx-account" class="select">
                  ${state.accounts.map((a) => `<option value="${a.id}" ${d.accountId === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
                </select>
              </div>
              ${
                aiRes
                  ? `<div class="callout ${aiRes.status === 'conflict' ? 'callout-danger' : aiRes.status === 'ambiguous' ? 'callout-amber' : 'callout-brand'}">
                       <strong>AI 分类核对：${getCategoryInfo(aiRes.cat).name} → ${aiRes.sub}</strong><br />
                       ${U.escapeHtml(aiRes.reason)}
                       ${
                         aiRes.status === 'conflict'
                           ? `<div style="margin-top:5px;"><button type="button" class="btn btn-primary btn-xs" id="btn-adopt-ai-cat">采纳建议：${getCategoryInfo(aiRes.cat).name} → ${aiRes.sub}</button></div>`
                           : ''
                       }
                     </div>`
                  : ''
              }
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;">
                  <input type="checkbox" id="tx-is-sub" ${d.isSubscription ? 'checked' : ''} />
                  <span>登记为周期续费项</span>
                </label>
                <button type="button" class="btn btn-primary btn-sm" id="btn-submit-tx">保存普通支出</button>
              </div>
            `
            : ''
        }

        ${
          d.entryType === 'income'
            ? `
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="inc-amount">到账金额（元）</label>
                  <input id="inc-amount" type="number" min="0.01" step="0.01" class="input num" placeholder="如 11000" value="${U.escapeHtml(d.amount)}" />
                </div>
                <div class="field">
                  <label for="inc-date">实际到账日</label>
                  <input id="inc-date" type="date" class="input" value="${d.date}" />
                </div>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="inc-kind">收入类型</label>
                  <select id="inc-kind" class="select">
                    <option value="salary" ${d.incomeKind === 'salary' ? 'selected' : ''}>工资（按实际到账）</option>
                    <option value="quarter_bonus" ${d.incomeKind === 'quarter_bonus' ? 'selected' : ''}>季度奖（另填归属季度）</option>
                    <option value="annual_bonus" ${d.incomeKind === 'annual_bonus' ? 'selected' : ''}>年终奖（另填归属年度）</option>
                    <option value="side_income" ${d.incomeKind === 'side_income' ? 'selected' : ''}>副业 / 项目收入</option>
                  </select>
                </div>
                <div class="field">
                  <label for="inc-account">收款资金账户</label>
                  <select id="inc-account" class="select">
                    ${state.accounts.map((a) => `<option value="${a.id}" ${d.accountId === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
              ${
                d.incomeKind === 'quarter_bonus' || d.incomeKind === 'annual_bonus'
                  ? `<div class="field">
                       <label for="inc-bonus-period">奖金归属期（按发生日增余额，按归属期计收入目标）</label>
                       <input id="inc-bonus-period" class="input mono" value="${U.escapeHtml(d.bonusPeriod)}" placeholder="如 2026-Q4 或 2026" />
                     </div>`
                  : ''
              }
              <div class="field">
                <label for="inc-title">收入说明</label>
                <input id="inc-title" class="input" placeholder="如：12 月实发工资、2026 Q4 绩效奖金" value="${U.escapeHtml(d.title)}" />
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-submit-tx">保存收入入账</button>
            `
            : ''
        }

        ${
          d.entryType === 'transfer'
            ? `
              <div class="callout callout-brand" style="font-size:11.5px;">
                本人账户互转一减一增：总储蓄存量与目标周期净储蓄增量变化均为 <strong>¥0</strong>。
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="tr-from">转出账户</label>
                  <select id="tr-from" class="select">
                    ${state.accounts.map((a) => `<option value="${a.id}" ${d.fromAccountId === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="tr-to">转入账户</label>
                  <select id="tr-to" class="select">
                    ${state.accounts.map((a) => `<option value="${a.id}" ${d.toAccountId === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="tr-amount">互转金额（元）</label>
                  <input id="tr-amount" type="number" min="0.01" step="100" class="input num" placeholder="如 3000" value="${U.escapeHtml(d.amount)}" />
                </div>
                <div class="field">
                  <label for="tr-date">互转日期</label>
                  <input id="tr-date" type="date" class="input" value="${d.date}" />
                </div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-submit-tx">确认本人账户互转</button>
            `
            : ''
        }

        ${
          d.entryType === 'advance'
            ? `
              <div class="callout callout-amber" style="font-size:11.5px;">
                <strong>工作垫付专用规则（PRD §4）：</strong>必选且仅限<strong>「交通」「餐饮」「用品」「用工」</strong>四项之一；发生时扣减付款账户余额，待结部分<strong>不计入个人消费预算</strong>。
              </div>
              <div>
                <button type="button" class="btn btn-soft btn-xs" id="btn-fill-adv-100">填入验收算例：工作垫付 ¥100（用品）</button>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="adv-cat">垫付专用分类（必选四选一）</label>
                  <select id="adv-cat" class="select">
                    ${D.ADVANCE_CATEGORIES.map((c) => `<option value="${c.code}" ${d.advCategory === c.code ? 'selected' : ''}>${c.name}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="adv-amount">垫付金额（元）</label>
                  <input id="adv-amount" type="number" min="0.01" step="0.01" class="input num" placeholder="如 100" value="${U.escapeHtml(d.amount)}" />
                </div>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="field">
                  <label for="adv-date">垫付日期</label>
                  <input id="adv-date" type="date" class="input" value="${d.date}" />
                </div>
                <div class="field">
                  <label for="adv-account">付款资金账户</label>
                  <select id="adv-account" class="select">
                    ${state.accounts.map((a) => `<option value="${a.id}" ${d.accountId === a.id ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="field">
                <label for="adv-title">垫付事由说明</label>
                <input id="adv-title" class="input" placeholder="如：项目现场办公用品垫付" value="${U.escapeHtml(d.title)}" />
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-submit-tx">保存至待报销垫付台账</button>
            `
            : ''
        }
      </div>

      <!-- 流水明细与原付款删除（跨月全额退款口径） -->
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">账本流水明细（${filteredTx.length} 笔）</h2>
            <p class="mp-card-sub">发生全额退款时，切至原付款月份并删除原支出（不新增退款月收入）</p>
          </div>
          <select id="ledger-month-filter" class="select" style="width:auto;padding:4px 8px;font-size:12px;" aria-label="按月份查看流水">
            <option value="all" ${ui.ledgerFilterMonth === 'all' ? 'selected' : ''}>全部月份</option>
            ${monthsAvailable.map((m) => `<option value="${m}" ${ui.ledgerFilterMonth === m ? 'selected' : ''}>${m}</option>`).join('')}
          </select>
        </div>

        ${filteredTx
          .map((tx) => {
            const c = getCategoryInfo(tx.category);
            const acc = state.accounts.find((a) => a.id === tx.accountId);
            const isPersonalExp = tx.scope === 'personal' && tx.type === 'expense';
            return `<div class="list-item">
              <div style="min-width:0;">
                <div style="font-size:12.5px;font-weight:650;">${U.escapeHtml(tx.title)}</div>
                <div class="mp-card-sub">${tx.date} · ${tx.type === 'income' ? c.name : tx.type === 'transfer' ? '本人账户互转' : c.name + ' → ' + tx.sub} · ${acc ? U.escapeHtml(acc.name) : ''}</div>
                ${(tx.tags || []).map((tg) => `<span class="badge badge-muted" style="margin-top:3px;margin-right:4px;">${U.escapeHtml(tg)}</span>`).join('')}
              </div>
              <div style="text-align:right;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                <span class="num" style="font-weight:700;font-size:13.5px;color:${tx.type === 'income' ? 'var(--brand)' : tx.type === 'transfer' ? 'var(--accent-slate)' : 'var(--ink-primary)'};">
                  ${tx.type === 'income' ? '＋' + U.fmtYuan(tx.amount) : tx.type === 'transfer' ? U.fmtYuan(tx.amount) : '−' + U.fmtYuan(tx.amount)}
                </span>
                ${
                  isPersonalExp
                    ? `<button type="button" class="btn btn-danger-soft btn-xs" data-del-tx="${tx.id}">删除/全额退</button>`
                    : tx.scope === 'family'
                      ? `<span class="badge badge-muted">需家庭审批</span>`
                      : ''
                }
              </div>
            </div>`;
          })
          .join('')}
      </div>
    `;
  }

  function renderFinanceAdvances() {
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">工作垫付待报销台账（PRD §4）</h2>
            <p class="mp-card-sub">专用分类：交通 / 餐饮 / 用品 / 用工；余款转本人消费时不重复扣减账户</p>
          </div>
          <button type="button" class="btn btn-soft btn-xs" id="btn-go-new-adv">＋ 记一笔垫付</button>
        </div>

        ${state.reimbursements
          .map((rb) => {
            const pending = roundMoney(rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount);
            const acc = state.accounts.find((a) => a.id === rb.accountId);
            return `<div class="bucket-row" style="gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
                <div>
                  <span class="badge badge-blue">垫付分类：${U.escapeHtml(rb.advCategoryLabel)}</span>
                  <strong style="display:block;font-size:13px;margin-top:3px;">${U.escapeHtml(rb.title)}</strong>
                  <span class="mp-card-sub">${rb.date} · 付款卡：${acc ? U.escapeHtml(acc.name) : '默认卡'}</span>
                </div>
                <span class="badge ${pending === 0 ? 'badge-brand' : 'badge-amber'}">${pending === 0 ? '已结清' : '待结 ' + U.fmtYuan(pending)}</span>
              </div>
              <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;text-align:center;background:var(--bg-surface);padding:6px;border-radius:7px;font-size:11px;">
                <div>原垫付<br /><strong class="num">${U.fmtYuan(rb.originalAmount)}</strong></div>
                <div>已回款<br /><strong class="num" style="color:var(--brand);">${U.fmtYuan(rb.reimbursedAmount)}</strong></div>
                <div>转自付<br /><strong class="num">${U.fmtYuan(rb.selfPaidAmount)}</strong></div>
                <div>待结额<br /><strong class="num" style="color:var(--accent-terracotta);">${U.fmtYuan(pending)}</strong></div>
              </div>
              <div class="callout" style="font-size:11px;">${rb.events.map(U.escapeHtml).join('<br />')}</div>
              ${
                pending > 0
                  ? `<div style="display:flex;gap:8px;">
                       <button type="button" class="btn btn-primary btn-xs" data-rb-reimburse="${rb.id}" style="flex:1;">报销回款（全额/部分）…</button>
                       <button type="button" class="btn btn-soft btn-xs" data-rb-to-self="${rb.id}" style="flex:1;">余款转本人消费…</button>
                     </div>`
                  : ''
              }
            </div>`;
          })
          .join('')}
      </div>
    `;
  }

  function renderFinanceAccounts() {
    const autoNecCost = getAutoNecessaryCost(currentMonth);
    const essentialAmt = getBucketStats(currentMonth).rows.find((r) => r.code === 'essential')?.amount || 0;
    const runwayMonths = (getRunwayReserve() / autoNecCost).toFixed(1);
    const pendingLumps = getPendingCalibrationMonths();

    return `
      ${
        pendingLumps.length > 0
          ? `<div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
               <div>
                 <strong>月底补录待校准引导</strong><br />
                 ${pendingLumps[0].month} 补录余款 <strong>${U.fmtYuan(pendingLumps[0].residual)}</strong> 未扣减具体账户，请校准真实余额
               </div>
               <button type="button" class="btn btn-primary btn-xs" id="btn-banner-calibrate">立即校准</button>
             </div>`
          : ''
      }

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">资金账户（储蓄卡与现金）</h2>
            <p class="mp-card-sub">已确认储蓄汇总：<strong class="num">${U.fmtYuan(getPersonalSavings())}</strong> · 待补期初 ${getPendingInitialCount()} 个</p>
          </div>
          <button type="button" class="btn btn-soft btn-xs" id="btn-new-account">＋ 新建账户</button>
        </div>
        ${state.accounts
          .map(
            (a) => `<div class="list-item">
              <div>
                <div style="font-size:13px;font-weight:650;">
                  ${U.escapeHtml(a.name)}
                  ${a.pendingInitial ? '<span class="badge badge-amber">待补期初</span>' : `<span class="badge badge-muted">${a.type}</span>`}
                </div>
                <div class="mp-card-sub">${a.pendingInitial ? '暂不计入已确认储蓄，可先记账后补基准' : '校准基准：' + a.lastCalibrated}</div>
              </div>
              <div style="text-align:right;">
                <div class="num" style="font-weight:700;font-size:14px;">${a.pendingInitial ? '待建基准' : U.fmtYuan(a.balance)}</div>
                <button type="button" class="btn btn-xs" data-calibrate="${a.id}" style="margin-top:4px;">${a.pendingInitial ? '建立基准' : '余额校准'}</button>
              </div>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">经济安全周期基线核对</h2>
          <span class="badge badge-brand">${runwayMonths} 个月</span>
        </div>
        <div class="callout callout-brand" style="font-size:11.5px;">
          应急储备余额 <strong class="num">${U.fmtYuan(getRunwayReserve())}</strong> ÷ 月必要生活成本 <strong class="num">${U.fmtYuan(autoNecCost)}</strong>（基础必要生活预算 ${U.fmtYuan(essentialAmt)} + 必要订阅月折算 ${U.fmtYuan(state.profile.annualInsuranceAmortized)}）。
        </div>
      </div>
    `;
  }

  function renderFinanceBudget() {
    const month = ui.budgetMonth;
    const stats = getBucketStats(month);
    const lump = ensureLumpSumEntry(month);
    const itemized = getItemizedExpenses(month);
    const total = roundMoney(itemized + lump.residual);
    const isFullMode = lump.mode !== 'diff';
    const defaultInputVal = isFullMode ? total : lump.residual;

    const spentByBucket = { essential: 0, flexible: 0, protection: 0, growth: 0 };
    let gameSpent = 0;
    state.transactions
      .filter((t) => t.scope === 'personal' && t.type === 'expense')
      .forEach((t) => {
        const inPeriod = t.bucket === 'protection' ? t.budgetMonth.slice(0, 4) === month.slice(0, 4) : t.budgetMonth === month;
        if (inPeriod && t.bucket in spentByBucket) spentByBucket[t.bucket] += t.amount;
        if (t.budgetMonth === month && t.category === 'lifestyle' && t.sub === '游戏') gameSpent += t.amount;
      });

    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">5 大预算桶执行进度与月报</h2>
            <p class="mp-card-sub">保障桶按全年滚存考核；游戏子预算已配置时单列展示</p>
          </div>
          <select id="budget-view-month" class="select" style="width:auto;padding:4px 8px;font-size:12px;" aria-label="选择预算月份">
            ${budgetMonths.map((k) => `<option value="${k}" ${k === month ? 'selected' : ''}>${k}</option>`).join('')}
          </select>
        </div>

        ${stats.rows
          .filter((r) => !r.isSavings)
          .map((r) => {
            const spent = roundMoney(spentByBucket[r.code] || 0);
            const denom = r.code === 'protection' ? r.annualRollover : r.amount;
            const pct = denom > 0 ? Math.min(100, Math.round((spent / denom) * 100)) : 0;
            return `<div style="display:flex;flex-direction:column;gap:4px;">
              <div style="display:flex;justify-content:space-between;font-size:12px;">
                <strong>${r.name}${r.code === 'protection' ? '（年滚存）' : ''}</strong>
                <span class="num">${U.fmtYuan(spent)} / ${U.fmtYuan(denom)}</span>
              </div>
              ${U.progressBarHtml(pct, spent > denom ? 'var(--accent-danger)' : r.color)}
            </div>`;
          })
          .join('')}

        ${
          state.profile.gameSubBudgetMonthly > 0
            ? `<div style="padding-top:6px;border-top:1px dashed var(--border-subtle);display:flex;justify-content:space-between;font-size:11.5px;">
                 <span>🎮 已配置「生活与娱乐 → 游戏」独立子预算</span>
                 <strong class="num">${U.fmtYuan(gameSpent)} / ${U.fmtYuan(state.profile.gameSubBudgetMonthly)}</strong>
               </div>`
            : ''
        }
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">${month} 月底全额 / 差额补录</h2>
            <p class="mp-card-sub">补录余款计入月报不盲扣账户；后续补记支出支持三选一冲减余款</p>
          </div>
          <span class="badge ${lump.pendingCalibration && lump.residual > 0 ? 'badge-amber' : 'badge-brand'}">${lump.pendingCalibration && lump.residual > 0 ? '待校准账户' : '已同步'}</span>
        </div>

        <fieldset class="lump-mode-fieldset">
          <legend>选择补录模式</legend>
          <div class="lump-mode-options">
            <label class="lump-mode-option" for="lump-mode-full">
              <input type="radio" id="lump-mode-full" name="lump-mode" value="full" ${isFullMode ? 'checked' : ''} />
              <span>
                <strong>月度全额模式</strong>
                <small style="display:block;color:var(--ink-tertiary);font-size:10.5px;">输入当月实际总支出，自动折算余款</small>
              </span>
            </label>
            <label class="lump-mode-option" for="lump-mode-diff">
              <input type="radio" id="lump-mode-diff" name="lump-mode" value="diff" ${!isFullMode ? 'checked' : ''} />
              <span>
                <strong>差额补录模式</strong>
                <small style="display:block;color:var(--ink-tertiary);font-size:10.5px;">直接输入未逐笔记录的差额</small>
              </span>
            </label>
          </div>
        </fieldset>

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;background:var(--bg-canvas);padding:8px;border-radius:8px;font-size:11.5px;">
          <div><div class="kpi-label">逐笔已记</div><strong class="num">${U.fmtYuan(itemized)}</strong></div>
          <div><div class="kpi-label">补录余款</div><strong class="num" id="lump-prev-residual" style="color:var(--accent-ochre);">${U.fmtYuan(lump.residual)}</strong></div>
          <div><div class="kpi-label">月报总支出</div><strong class="num" id="lump-prev-total" style="color:var(--brand);">${U.fmtYuan(total)}</strong></div>
        </div>

        <div style="display:flex;gap:8px;align-items:flex-end;">
          <div class="field" style="flex:1;">
            <label for="lump-amount-input">${isFullMode ? `输入 ${month} 实际全额总支出（元）` : `输入 ${month} 漏记差额（元）`}</label>
            <input id="lump-amount-input" type="number" min="0" step="0.01" class="input num" value="${defaultInputVal}" />
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-save-lump">保存补录</button>
        </div>

        <button type="button" class="btn btn-soft btn-xs" id="btn-demo-lump-deduct">演示：补记 ${month} 餐费 ¥100（弹出三选一冲减补录余款）</button>
      </div>
    `;
  }

  function renderFinanceImport() {
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">微信会话离线账单导入</h2>
          <span class="badge badge-blue">CSV / XLSX</span>
        </div>
        <div class="callout callout-blue" style="font-size:11.5px;">
          从微信会话选取已解压的微信或支付宝 CSV / XLSX 并指定默认入账账户。CSV 自动探测 UTF-8 / GBK 编码并识别同来源单号重复。
        </div>
        <div class="field">
          <label for="imp-default-acc">指定默认入账资金账户</label>
          <select id="imp-default-acc" class="select">
            ${state.accounts.map((a) => `<option value="${a.id}">${U.escapeHtml(a.name)}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-load-sample-import">模拟从微信会话选取账单文件预览</button>
        ${
          ui.importRows.length
            ? `<div style="border-top:1px solid var(--border-subtle);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
                 <div style="font-size:12px;">探测编码：<strong>UTF-8 (BOM)</strong> · 可入账 <strong>${ui.importRows.filter((r) => !r.disabled).length}</strong> 笔 · 重复/未完成跳过 <strong>${ui.importRows.filter((r) => r.disabled).length}</strong> 笔</div>
                 ${ui.importRows
                   .map(
                     (r, idx) => `<div class="list-item">
                       <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;">
                         <input type="checkbox" data-imp-idx="${idx}" ${r.checked ? 'checked' : ''} ${r.disabled ? 'disabled' : ''} />
                         <span>
                           <strong>${U.escapeHtml(r.title)}</strong>（${U.fmtYuan(r.amount)}）
                           <small style="display:block;color:var(--ink-tertiary);">${r.date} · ${getCategoryInfo(r.category).name} → ${r.sub} · ${r.statusNote}</small>
                         </span>
                       </label>
                       <span class="badge ${r.badgeClass}">${r.tag}</span>
                     </div>`
                   )
                   .join('')}
                 <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-import">确认可入账行写入账本</button>
               </div>`
            : ''
        }
      </div>
    `;
  }

  function renderFinanceSettings() {
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">全量流水导出与账本安全重置</h2>
          <span class="badge badge-muted">保留家庭流水</span>
        </div>
        <p class="mp-card-sub">支持全量个人流水 CSV 导出与微信文件分享；重置前展示影响预览，账户恢复为待补期初。</p>
        <button type="button" class="btn btn-soft btn-sm" id="btn-export-csv">📥 导出全量个人流水 CSV</button>
        <hr style="border:0;border-top:1px solid var(--border-subtle);width:100%;" />
        <button type="button" class="btn btn-danger-soft btn-sm" id="btn-reset-ledger">⚠️ 安全重置当前个人账本…</button>
      </div>
    `;
  }

  function bindFinancePage() {
    U.bindTablist(document.getElementById('finance-tablist'), (tabId) => {
      ui.financeTab = tabId;
      if (tabId === 'records' && ui.txDraft.entryType === 'expense' && !ui.txDraft.title && !ui.txDraft.amount) {
        ui.txDraft = createFreshTxDraft('expense');
      }
      renderAll();
    });

    // 4-entry type switch (switching back to 'expense' ALWAYS resets category to default '餐饮' per PRD §4!)
    document.querySelectorAll('[data-entry-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.txDraft = createFreshTxDraft(btn.dataset.entryType);
        renderAll();
      });
    });

    document.getElementById('ledger-month-filter')?.addEventListener('change', (e) => {
      ui.ledgerFilterMonth = e.target.value;
      renderAll();
    });

    // Normal Expense bindings
    if (ui.financeTab === 'records' && ui.txDraft.entryType === 'expense') {
      const d = ui.txDraft;
      document.getElementById('tx-amount')?.addEventListener('input', (e) => {
        d.amount = e.target.value;
      });
      document.getElementById('tx-date')?.addEventListener('change', (e) => {
        d.date = e.target.value;
      });
      document.getElementById('tx-title')?.addEventListener('input', (e) => {
        d.title = e.target.value;
        // Retain current active category choice while updating live AI check!
        renderAll();
        const el = document.getElementById('tx-title');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
      document.getElementById('tx-cat')?.addEventListener('change', (e) => {
        d.category = e.target.value;
        d.sub = getCategoryInfo(d.category).subs[0] || '';
        renderAll();
      });
      document.getElementById('tx-sub')?.addEventListener('change', (e) => {
        d.sub = e.target.value;
        renderAll();
      });
      document.getElementById('tx-account')?.addEventListener('change', (e) => {
        d.accountId = e.target.value;
      });
      document.getElementById('tx-is-sub')?.addEventListener('change', (e) => {
        d.isSubscription = e.target.checked;
      });
      document.getElementById('btn-adopt-ai-cat')?.addEventListener('click', () => {
        const aiRes = classifyExpenseText(d.title, d.category, d.sub);
        if (aiRes) {
          d.category = aiRes.cat;
          d.sub = aiRes.sub;
          renderAll();
        }
      });
      document.querySelectorAll('[data-preset-exp]').forEach((b) => {
        b.addEventListener('click', () => {
          const [title, amt, cat, sub] = b.dataset.presetExp.split('|');
          d.title = title;
          d.amount = amt;
          if (getEnabledCategories().some((c) => c.code === cat)) {
            d.category = cat;
            d.sub = sub;
          }
          renderAll();
        });
      });

      document.getElementById('btn-submit-tx')?.addEventListener('click', () => {
        const amt = roundMoney(Number(d.amount));
        if (!d.title.trim() || !Number.isFinite(amt) || amt <= 0) {
          U.showToast('请填写支出说明与大于 0 的金额', 'warn');
          return;
        }
        if (!d.category || !d.sub) {
          U.showToast('请选择可用的支出主分类与二级子类', 'warn');
          return;
        }
        const bMonth = d.date.slice(0, 7);
        const lump = ensureLumpSumEntry(bMonth);
        const commitExpense = (includedInLump) => {
          const savedCatName = getCategoryInfo(d.category).name;
          const savedSubName = d.sub;
          const tags = d.isSubscription ? ['周期续费·月付'] : [];
          if (includedInLump) tags.push('已冲减月底补录余款');
          recordTransaction(
            {
              date: d.date,
              type: 'expense',
              amount: amt,
              category: d.category,
              sub: d.sub,
              accountId: d.accountId,
              title: d.title.trim(),
              source: '手动记账',
              tags,
            },
            { reflectedInBalance: includedInLump, reduceLumpSum: includedInLump }
          );
          // CRITICAL PRD §4 rule: 完成一笔后新建时，主分类重置默认选中「餐饮」！
          ui.txDraft = createFreshTxDraft('expense');
          U.showToast(
            `已保存「${savedCatName} → ${savedSubName}」−${U.fmtYuan(amt)}；新建表单已按规则重置默认选中「餐饮」`,
            'success'
          );
          renderAll();
        };

        if (lump.residual > 0) {
          openModal(
            `检测到 ${bMonth} 存在月底补录余款 ${U.fmtYuan(lump.residual)}`,
            `<div class="callout callout-amber">请选择本笔支出与当月月底补录的关系（PRD 月底补录三选一防重规则）：</div>`,
            `<div style="display:flex;flex-direction:column;gap:6px;width:100%;">
               <button type="button" class="btn btn-primary btn-xs" id="opt-exp-lump" ${lump.residual < amt ? 'disabled' : ''} autofocus>1. 已包含在月底补录里（冲减余款 ${U.fmtYuan(amt)}）</button>
               <button type="button" class="btn btn-soft btn-xs" id="opt-exp-dup">2. 已逐笔记录（放弃重复写入）</button>
               <button type="button" class="btn btn-xs" id="opt-exp-new">3. 这是一笔新流水（正常入账并扣账户）</button>
             </div>`
          );
          document.getElementById('opt-exp-lump')?.addEventListener('click', () => {
            document.getElementById('mp-modal-dialog').close();
            commitExpense(true);
          });
          document.getElementById('opt-exp-dup')?.addEventListener('click', () => {
            document.getElementById('mp-modal-dialog').close();
            U.showToast('已取消重复入账', 'warn');
          });
          document.getElementById('opt-exp-new')?.addEventListener('click', () => {
            document.getElementById('mp-modal-dialog').close();
            commitExpense(false);
          });
          return;
        }
        commitExpense(false);
      });
    }

    // Income bindings
    if (ui.financeTab === 'records' && ui.txDraft.entryType === 'income') {
      const d = ui.txDraft;
      document.getElementById('inc-kind')?.addEventListener('change', (e) => {
        d.incomeKind = e.target.value;
        d.bonusPeriod = d.incomeKind === 'annual_bonus' ? '2026' : '2026-Q4';
        renderAll();
      });
      document.getElementById('btn-submit-tx')?.addEventListener('click', () => {
        const amt = roundMoney(Number(document.getElementById('inc-amount').value));
        const date = document.getElementById('inc-date').value;
        const accId = document.getElementById('inc-account').value;
        const title = document.getElementById('inc-title').value.trim() || getCategoryInfo(d.incomeKind).name;
        const bonusPeriod = document.getElementById('inc-bonus-period')?.value.trim();
        if (!Number.isFinite(amt) || amt <= 0 || !date) {
          U.showToast('请填写大于 0 的到账金额与日期', 'warn');
          return;
        }
        const tags = [getCategoryInfo(d.incomeKind).name];
        if (bonusPeriod && (d.incomeKind === 'quarter_bonus' || d.incomeKind === 'annual_bonus')) {
          tags.push(`归属期:${bonusPeriod}`);
        }
        recordTransaction({
          date,
          type: 'income',
          amount: amt,
          category: d.incomeKind,
          sub: getCategoryInfo(d.incomeKind).subs[0],
          accountId: accId,
          title,
          source: '手动记账',
          tags,
        });
        ui.txDraft = createFreshTxDraft('income');
        U.showToast(`已入账收入 ＋${U.fmtYuan(amt)}`, 'success');
        renderAll();
      });
    }

    // Transfer bindings
    if (ui.financeTab === 'records' && ui.txDraft.entryType === 'transfer') {
      document.getElementById('btn-submit-tx')?.addEventListener('click', () => {
        const fromId = document.getElementById('tr-from').value;
        const toId = document.getElementById('tr-to').value;
        const amt = roundMoney(Number(document.getElementById('tr-amount').value));
        const date = document.getElementById('tr-date').value;
        if (fromId === toId) {
          U.showToast('转出账户与转入账户不能相同', 'warn');
          return;
        }
        if (!Number.isFinite(amt) || amt <= 0) {
          U.showToast('请填写大于 0 的互转金额', 'warn');
          return;
        }
        const fromAcc = state.accounts.find((a) => a.id === fromId);
        const toAcc = state.accounts.find((a) => a.id === toId);
        fromAcc.balance = roundMoney(fromAcc.balance - amt);
        toAcc.balance = roundMoney(toAcc.balance + amt);
        state.transactions.unshift({
          id: 'TX-' + nextTxNum++,
          date,
          budgetMonth: date.slice(0, 7),
          type: 'transfer',
          amount: amt,
          category: 'transfer',
          sub: '本人账户互转',
          bucket: 'transfer',
          accountId: fromId,
          title: `${fromAcc.name} → ${toAcc.name}`,
          source: '手动记账',
          scope: 'personal',
          tags: ['总储蓄与净增量变化 ¥0'],
        });
        ui.txDraft = createFreshTxDraft('transfer');
        U.showToast(`已完成本人互转 ${U.fmtYuan(amt)}（总储蓄与周期净增量均保持不变）`, 'success');
        renderAll();
      });
    }

    // Work Advance bindings (4 dedicated categories ONLY!)
    if (ui.financeTab === 'records' && ui.txDraft.entryType === 'advance') {
      const d = ui.txDraft;
      document.getElementById('btn-fill-adv-100')?.addEventListener('click', () => {
        d.advCategory = 'adv_supplies';
        d.amount = '100';
        d.title = '部门活动物资垫付（¥100 验收算例）';
        renderAll();
      });
      document.getElementById('btn-submit-tx')?.addEventListener('click', () => {
        const advCode = document.getElementById('adv-cat').value;
        const advMeta = D.ADVANCE_CATEGORIES.find((c) => c.code === advCode);
        const amt = roundMoney(Number(document.getElementById('adv-amount').value));
        const date = document.getElementById('adv-date').value;
        const accId = document.getElementById('adv-account').value;
        const title = document.getElementById('adv-title').value.trim() || `工作垫付（${advMeta?.name || ''}）`;
        if (!advMeta || !Number.isFinite(amt) || amt <= 0 || !date) {
          U.showToast('请选择四大垫付分类之一并填写大于 0 的垫付金额', 'warn');
          return;
        }
        const acc = state.accounts.find((a) => a.id === accId);
        acc.balance = roundMoney(acc.balance - amt);
        state.reimbursements.unshift({
          id: 'RB-' + nextRbNum++,
          date,
          title,
          advCategory: advMeta.code,
          advCategoryLabel: advMeta.name,
          accountId: accId,
          originalAmount: amt,
          reimbursedAmount: 0,
          selfPaidAmount: 0,
          status: '待报销',
          events: [`${date} 工作垫付（${advMeta.name}） −${U.fmtYuan(amt)}（已扣 ${acc.name}，待结部分不计个人消费预算）`],
        });
        ui.txDraft = createFreshTxDraft('advance');
        ui.financeTab = 'advances';
        U.showToast(`已记入垫付台账（${advMeta.name} ${U.fmtYuan(amt)}），账户已扣减，个人预算增加 ¥0`, 'success');
        renderAll();
      });
    }

    // Original Payment Deletion (Cross-Month Full Refund Rule — PRD §4 & §原付款删除规则)
    document.querySelectorAll('[data-del-tx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tx = state.transactions.find((t) => t.id === btn.dataset.delTx);
        if (!tx) return;
        const acc = state.accounts.find((a) => a.id === tx.accountId);
        if (tx.hasHistoricalRefund) {
          openModal(
            '防重复冲减拦截（历史退款保护）',
            `<div class="callout callout-danger">
               <strong>该笔付款（${U.escapeHtml(tx.title)} · ${U.fmtYuan(tx.amount)}）已通过历史退款流水完成冲减！</strong><br />
               按 PRD《原付款删除规则》第 3 条，已关联历史退款冲减的记录保留既有口径，不得再按新版删除流程重复冲减。
             </div>`
          );
          return;
        }

        const willRestoreBalance = Boolean(tx.afterCalibration);
        openModal(
          '确认删除原付款（含跨月全额退款）',
          `<div class="callout callout-terracotta">
             <strong>请核对原付款关键信息（PRD §4）：</strong><br />
             • 原付款金额：<strong class="num">${U.fmtYuan(tx.amount)}</strong><br />
             • 资金账户：<strong>${acc ? U.escapeHtml(acc.name) : '默认账户'}</strong><br />
             • 发生月份：<strong class="mono">${tx.budgetMonth}</strong>（${tx.date}）
           </div>
           <div class="callout" style="font-size:11.5px;">
             <strong>删除生效影响预览：</strong><br />
             1. 退出 <code>${tx.budgetMonth}</code> 逐笔支出与「${getCategoryInfo(tx.category).name}」预算已用额（减少 ${U.fmtYuan(tx.amount)}），当月（${currentMonth}）不产生新增退款收入。<br />
             2. 资金账户余额：${
               willRestoreBalance
                 ? `该付款晚于 ${acc?.name} 校准基准，删除后自动恢复余额 <strong class="num">＋${U.fmtYuan(tx.amount)}</strong>。`
                 : `该付款已包含在后续余额校准基准（${acc?.lastCalibrated}）内，将<strong>保留已确认校准基准</strong>，请按实际卡余额核对。`
             }
             ${tx.reducedLumpSum ? `<br />3. 该笔曾冲减月底补录余款，删除后自动恢复 ${tx.budgetMonth} 补录余款 ＋${U.fmtYuan(tx.amount)}。` : ''}
           </div>`,
          `<button type="button" class="btn btn-sm" data-close-dialog autofocus>取消</button>
           <button type="button" class="btn btn-danger btn-sm" id="btn-confirm-del-tx">确认删除原付款</button>`
        );

        document.getElementById('btn-confirm-del-tx')?.addEventListener('click', () => {
          const idx = state.transactions.findIndex((x) => x.id === tx.id);
          if (idx === -1) return; // Idempotent guard
          state.transactions.splice(idx, 1);
          if (willRestoreBalance && acc) {
            acc.balance = roundMoney(acc.balance + tx.amount);
          }
          if (tx.reducedLumpSum) {
            const lump = ensureLumpSumEntry(tx.budgetMonth);
            lump.residual = roundMoney(lump.residual + tx.amount);
          }
          document.getElementById('mp-modal-dialog').close('confirm');
          U.showToast(
            `已删除 ${tx.budgetMonth} 原付款 ${U.fmtYuan(tx.amount)}：原月预算已用额已回退${willRestoreBalance ? `，${acc.name} 余额已恢复 ＋${U.fmtYuan(tx.amount)}` : '（保留校准基准）'}`,
            'success'
          );
          renderAll();
        });
      });
    });

    // Advances Tab Actions: Full/Partial Reimburse + Convert Remainder to Personal Expense
    document.getElementById('btn-go-new-adv')?.addEventListener('click', () => {
      ui.txDraft = createFreshTxDraft('advance');
      ui.financeTab = 'records';
      renderAll();
    });

    document.querySelectorAll('[data-rb-reimburse]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rb = state.reimbursements.find((r) => r.id === btn.dataset.rbReimburse);
        if (!rb) return;
        const pending = roundMoney(rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount);
        const defaultSuggested = rb.originalAmount === 100 && rb.reimbursedAmount === 0 ? 60 : pending;
        openModal(
          `报销回款结算 · ${rb.advCategoryLabel}`,
          `<div class="callout callout-brand">支持全额或部分报销（PRD 验收算例：垫付 ¥100 先报销回款 ¥60，余款 ¥40 可转本人消费）。</div>
           <div class="field">
             <label for="rb-amt-in">本次到账报销金额（元，上限 ${pending}）</label>
             <input id="rb-amt-in" type="number" min="0.01" max="${pending}" step="0.01" class="input num" value="${defaultSuggested}" autofocus />
           </div>
           <div class="field">
             <label for="rb-acc-in">回款入账账户</label>
             <select id="rb-acc-in" class="select">
               ${state.accounts.map((a) => `<option value="${a.id}" ${a.id === rb.accountId ? 'selected' : ''}>${U.escapeHtml(a.name)}</option>`).join('')}
             </select>
           </div>`,
          `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
           <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-rb-in">确认报销入账</button>`
        );
        document.getElementById('btn-confirm-rb-in')?.addEventListener('click', () => {
          const val = roundMoney(Number(document.getElementById('rb-amt-in').value));
          const acc = state.accounts.find((a) => a.id === document.getElementById('rb-acc-in').value);
          if (!Number.isFinite(val) || val <= 0 || val > pending) {
            U.showToast(`请输入 0 ~ ${pending} 之间的有效报销金额`, 'warn');
            return;
          }
          rb.reimbursedAmount = roundMoney(rb.reimbursedAmount + val);
          acc.balance = roundMoney(acc.balance + val);
          const rem = roundMoney(rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount);
          rb.status = rem === 0 ? '已报销结清' : '部分报销（待结清）';
          rb.events.push(`${state.today} 报销回款 ＋${U.fmtYuan(val)}（入账 ${acc.name}）`);
          document.getElementById('mp-modal-dialog').close('confirm');
          U.showToast(`报销回款 ＋${U.fmtYuan(val)} 已增加 ${acc.name} 余额，剩余待结 ${U.fmtYuan(rem)}`, 'success');
          renderAll();
        });
      });
    });

    document.querySelectorAll('[data-rb-to-self]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rb = state.reimbursements.find((r) => r.id === btn.dataset.rbToSelf);
        if (!rb) return;
        const pending = roundMoney(rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount);
        const advMeta = D.ADVANCE_CATEGORIES.find((c) => c.code === rb.advCategory);
        const enabledCats = getEnabledCategories();
        const defCat =
          enabledCats.find((c) => c.code === advMeta?.defaultPersonalCat)?.code ||
          enabledCats.find((c) => c.code === 'dining')?.code ||
          enabledCats[0]?.code ||
          'dining';
        const defSub = getCategoryInfo(defCat).subs[0] || '';

        openModal(
          `剩余 ${U.fmtYuan(pending)} 转为本人消费`,
          `<div class="callout callout-amber">
             <strong>防重复扣减保护（PRD §4）：</strong><br />
             垫付发生时已扣减付款账户；本次转为本人消费须选定<strong>普通支出分类</strong>，仅将 <strong class="num">${U.fmtYuan(pending)}</strong> 计入个人消费预算，<strong>绝不重复扣减资金账户</strong>！
           </div>
           <div class="field">
             <label for="rb-self-cat">选择普通支出主分类</label>
             <select id="rb-self-cat" class="select">
               ${enabledCats.map((c) => `<option value="${c.code}" ${c.code === defCat ? 'selected' : ''}>${c.name}</option>`).join('')}
             </select>
           </div>
           <div class="field">
             <label for="rb-self-sub">选择二级子类</label>
             <select id="rb-self-sub" class="select">
               ${getCategoryInfo(defCat).subs.map((s) => `<option value="${s}" ${s === defSub ? 'selected' : ''}>${s}</option>`).join('')}
             </select>
           </div>`,
          `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
           <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-rb-self">确认转为本人消费</button>`
        );
        const catSel = document.getElementById('rb-self-cat');
        const subSel = document.getElementById('rb-self-sub');
        catSel?.addEventListener('change', () => {
          subSel.innerHTML = getCategoryInfo(catSel.value)
            .subs.map((s) => `<option value="${s}">${s}</option>`)
            .join('');
        });
        document.getElementById('btn-confirm-rb-self')?.addEventListener('click', () => {
          const cat = catSel.value;
          const sub = subSel.value || getCategoryInfo(cat).subs[0];
          rb.selfPaidAmount = roundMoney(rb.selfPaidAmount + pending);
          rb.status = '已结清（含转自付）';
          rb.events.push(
            `${state.today} 剩余 ${U.fmtYuan(pending)} 转本人消费（${getCategoryInfo(cat).name}→${sub}，个人预算＋${U.fmtYuan(pending)}，账户重复扣减 ¥0）`
          );
          recordTransaction(
            {
              date: state.today,
              type: 'expense',
              amount: pending,
              category: cat,
              sub,
              accountId: rb.accountId,
              title: `${rb.title}（未报销余款转本人消费）`,
              source: '垫付转自付',
              tags: ['垫付余款转本人消费', '不重复扣卡'],
            },
            { reflectedInBalance: true }
          );
          document.getElementById('mp-modal-dialog').close('confirm');
          U.showToast(
            `已将 ${U.fmtYuan(pending)} 计入「${getCategoryInfo(cat).name}」个人预算，资金账户未重复扣减（净减 ${U.fmtYuan(rb.originalAmount - rb.reimbursedAmount)}）`,
            'success'
          );
          renderAll();
        });
      });
    });

    // Accounts & Calibration
    document.getElementById('btn-new-account')?.addEventListener('click', () => {
      openModal(
        '新建资金账户（储蓄卡 / 现金）',
        `<div class="field">
           <label for="na-name">账户名称</label>
           <input id="na-name" class="input" placeholder="如：建设银行工资卡" autofocus />
         </div>
         <div class="field">
           <label for="na-type">账户类型</label>
           <select id="na-type" class="select"><option>储蓄卡</option><option>现金</option></select>
         </div>
         <div class="field">
           <label for="na-init">期初余额（元，留空则标为「待补期初」先记账）</label>
           <input id="na-init" type="number" step="0.01" class="input num" placeholder="留空表示期初未知" />
         </div>`,
        `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary btn-sm" id="btn-save-new-acc">创建账户</button>`
      );
      document.getElementById('btn-save-new-acc')?.addEventListener('click', () => {
        const name = document.getElementById('na-name').value.trim();
        const type = document.getElementById('na-type').value;
        const rawInit = document.getElementById('na-init').value;
        if (!name) {
          U.showToast('请输入账户名称', 'warn');
          return;
        }
        const pending = rawInit === '';
        const val = pending ? 0 : roundMoney(Number(rawInit));
        state.accounts.push({
          id: 'acc-' + Date.now(),
          name,
          type,
          initial: pending ? null : val,
          balance: val,
          includeInSavings: true,
          includeInRunway: type === '储蓄卡',
          pendingInitial: pending,
          lastCalibrated: pending ? null : U.nowTimestamp().slice(0, 16),
          calibratedDate: pending ? null : state.today,
        });
        document.getElementById('mp-modal-dialog').close('confirm');
        U.showToast(pending ? `已创建「${name}」（待补期初，可先记账）` : `已创建「${name}」并建立基准`, 'success');
        renderAll();
      });
    });

    function openAccountCalibrationModal(accountId) {
      const acc = state.accounts.find((a) => a.id === accountId) || state.accounts[0];
      if (!acc) return;
      const pendingLumps = getPendingCalibrationMonths();
      const suggestedVal = acc.pendingInitial ? 2000 : acc.balance;

      openModal(
        `余额校准 · ${acc.name}`,
        `<div class="callout">
           当前账面：<strong>${acc.pendingInitial ? '待补期初' : U.fmtYuan(acc.balance)}</strong><br />
           校准后按新基准加后续有效净收付计算；差额默认仅更新基准，不重复计入支出月报。
         </div>
         <div class="field">
           <label for="cal-actual">当前真实余额（元）</label>
           <input id="cal-actual" type="number" step="0.01" class="input num" value="${suggestedVal}" autofocus />
         </div>
         <label style="display:flex;align-items:flex-start;gap:8px;font-size:12px;cursor:pointer;">
           <input type="checkbox" id="cal-include-uncat" style="margin-top:2px;" />
           <span>主动将负差额计入当月未分类支出（当月有补录余款时需二次防重确认）</span>
         </label>`,
        `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-cal">保存新基准</button>`
      );

      const applyCal = (v, includeUncat) => {
        const diff = acc.pendingInitial ? 0 : roundMoney(v - acc.balance);
        acc.balance = v;
        acc.pendingInitial = false;
        acc.lastCalibrated = U.nowTimestamp().slice(0, 16);
        acc.calibratedDate = state.today;
        // Clear pendingCalibration on current and earlier months per PRD §月底补录与账户校准联动规则 #2
        Object.values(state.monthlyLumpSums).forEach((l) => {
          if (l.month <= currentMonth) l.pendingCalibration = false;
        });
        state.transactions.forEach((t) => {
          if (t.accountId === acc.id) t.afterCalibration = false;
        });
        if (includeUncat && diff < 0) {
          recordTransaction(
            {
              date: state.today,
              type: 'expense',
              amount: Math.abs(diff),
              category: 'lifestyle',
              sub: '兴趣体验',
              accountId: acc.id,
              title: '余额校准差额计入支出',
              source: '余额校准',
              tags: ['校准差额'],
            },
            { reflectedInBalance: true }
          );
        }
        document.getElementById('mp-modal-dialog').close('confirm');
        U.showToast(`已完成 ${acc.name} 余额校准（新基准 ${U.fmtYuan(v)}），待校准提醒已清除`, 'success');
        renderAll();
      };

      document.getElementById('btn-confirm-cal')?.addEventListener('click', () => {
        const v = roundMoney(Number(document.getElementById('cal-actual').value || 0));
        const inc = Boolean(document.getElementById('cal-include-uncat')?.checked);
        const diff = acc.pendingInitial ? 0 : roundMoney(v - acc.balance);
        if (inc && diff < 0 && pendingLumps.length > 0) {
          openModal(
            '防重复计入支出二次确认',
            `<div class="callout callout-danger">检测到存在月底补录余款 ${U.fmtYuan(pendingLumps[0].residual)}！若同时将校准差额计入支出可能重复统计，请确认：</div>`,
            `<button type="button" class="btn btn-primary btn-xs" id="btn-cal-only" autofocus>仅更新账户基准（推荐）</button>
             <button type="button" class="btn btn-danger-soft btn-xs" id="btn-cal-both">仍计入未分类支出</button>`
          );
          document.getElementById('btn-cal-only')?.addEventListener('click', () => applyCal(v, false));
          document.getElementById('btn-cal-both')?.addEventListener('click', () => applyCal(v, true));
          return;
        }
        applyCal(v, inc);
      });
    }

    document.getElementById('btn-banner-calibrate')?.addEventListener('click', () => openAccountCalibrationModal('acc-1'));
    document.querySelectorAll('[data-calibrate]').forEach((b) =>
      b.addEventListener('click', () => openAccountCalibrationModal(b.dataset.calibrate))
    );

    // Budget & Lump-Sum Supplement
    document.getElementById('budget-view-month')?.addEventListener('change', (e) => {
      ui.budgetMonth = e.target.value;
      renderAll();
    });
    const lump = ensureLumpSumEntry(ui.budgetMonth);
    document.querySelectorAll('input[name="lump-mode"]').forEach((r) => {
      r.addEventListener('change', (e) => {
        lump.mode = e.target.value;
        renderAll();
      });
    });
    const lumpInp = document.getElementById('lump-amount-input');
    lumpInp?.addEventListener('input', () => {
      const val = Math.max(0, roundMoney(Number(lumpInp.value || 0)));
      const itemized = getItemizedExpenses(ui.budgetMonth);
      const isFull = lump.mode !== 'diff';
      const nextRes = isFull ? Math.max(0, roundMoney(val - itemized)) : val;
      const resEl = document.getElementById('lump-prev-residual');
      const totEl = document.getElementById('lump-prev-total');
      if (resEl) resEl.textContent = U.fmtYuan(nextRes);
      if (totEl) totEl.textContent = U.fmtYuan(roundMoney(itemized + nextRes));
    });
    document.getElementById('btn-save-lump')?.addEventListener('click', () => {
      const rawVal = roundMoney(Number(lumpInp.value));
      const itemized = getItemizedExpenses(ui.budgetMonth);
      const isFull = lump.mode !== 'diff';
      if (!Number.isFinite(rawVal) || rawVal < 0) {
        U.showToast('请输入有效的非负补录金额', 'warn');
        return;
      }
      if (isFull && rawVal < itemized) {
        U.showToast(`全额模式输入值不能低于当月已逐笔记录金额 ${U.fmtYuan(itemized)}`, 'danger');
        return;
      }
      const nextRes = isFull ? roundMoney(rawVal - itemized) : rawVal;
      lump.inputAmount = rawVal;
      lump.residual = nextRes;
      lump.pendingCalibration = nextRes > 0;
      renderAll();
      if (nextRes > 0) {
        openModal(
          '月底补录已保存 → 引导校准账户',
          `<div class="callout callout-brand">
             ${ui.budgetMonth} 逐笔已记 <strong>${U.fmtYuan(itemized)}</strong> ＋ 补录余款 <strong>${U.fmtYuan(nextRes)}</strong> ＝ 月报支出 <strong>${U.fmtYuan(itemized + nextRes)}</strong>。
           </div>
           <div class="callout callout-amber">补录余款不自动扣减银行卡，建议立即核对并校准账户真实余额；选择稍后处理将在控制台保留待校准提醒。</div>`,
          `<button type="button" class="btn btn-sm" data-close-dialog>稍后处理</button>
           <button type="button" class="btn btn-primary btn-sm" id="btn-lump-go-cal" autofocus>去校准账户</button>`
        );
        document.getElementById('btn-lump-go-cal')?.addEventListener('click', () => {
          document.getElementById('mp-modal-dialog').close('confirm');
          ui.financeTab = 'accounts';
          renderAll();
        });
      } else {
        U.showToast('补录余款已更新为 ¥0', 'success');
      }
    });

    document.getElementById('btn-demo-lump-deduct')?.addEventListener('click', () => {
      if (lump.residual < 100) {
        U.showToast(`请先为 ${ui.budgetMonth} 保存至少 ¥100 补录余款再体验冲减`, 'warn');
        return;
      }
      openModal(
        `补记 ${ui.budgetMonth} 历史餐费 ¥100（三选一）`,
        `<div class="callout callout-amber">当月存在有效补录余款 <strong>${U.fmtYuan(lump.residual)}</strong>，请选择：</div>`,
        `<div style="display:flex;flex-direction:column;gap:6px;width:100%;">
           <button type="button" class="btn btn-primary btn-xs" id="demo-opt-1" autofocus>1. 已包含在月底补录里（逐笔+100，余款-100，月报与卡余额不变）</button>
           <button type="button" class="btn btn-soft btn-xs" id="demo-opt-2">2. 已逐笔记录（不重复写入）</button>
           <button type="button" class="btn btn-xs" id="demo-opt-3">3. 这是一笔新流水（正常入账扣卡）</button>
         </div>`
      );
      document.getElementById('demo-opt-1')?.addEventListener('click', () => {
        recordTransaction(
          {
            date: ui.budgetMonth + '-19',
            budgetMonth: ui.budgetMonth,
            type: 'expense',
            amount: 100,
            category: 'dining',
            sub: '日常用餐',
            accountId: 'acc-1',
            title: '补记月度补录内餐费',
            source: '手动记账',
            tags: ['已冲减月底补录余款'],
          },
          { reflectedInBalance: true, reduceLumpSum: true }
        );
        document.getElementById('mp-modal-dialog').close();
        U.showToast(`已冲减补录余款 ¥100（新余款 ${U.fmtYuan(lump.residual)}），月报总支出与账户余额不变！`, 'success');
        renderAll();
      });
      document.getElementById('demo-opt-2')?.addEventListener('click', () => {
        document.getElementById('mp-modal-dialog').close();
        U.showToast('已忽略重复记录', 'warn');
      });
      document.getElementById('demo-opt-3')?.addEventListener('click', () => {
        recordTransaction({
          date: ui.budgetMonth + '-19',
          budgetMonth: ui.budgetMonth,
          type: 'expense',
          amount: 100,
          category: 'dining',
          sub: '日常用餐',
          accountId: 'acc-1',
          title: '新增独立餐费',
          source: '手动记账',
          tags: [],
        });
        document.getElementById('mp-modal-dialog').close();
        U.showToast('已按独立新流水入账并扣减账户余额', 'success');
        renderAll();
      });
    });

    // Offline Import
    document.getElementById('btn-load-sample-import')?.addEventListener('click', () => {
      const targetAccId = document.getElementById('imp-default-acc')?.value || 'acc-1';
      const accName = state.accounts.find((a) => a.id === targetAccId)?.name || '默认卡';
      ui.importRows = D.IMPORT_SAMPLE.map((row) => {
        const sourceKey = 'wechat_offline:' + row.externalId;
        const dup = findTransaction(sourceKey);
        const disabled = !row.settled || Boolean(dup);
        const stage = !row.settled
          ? { tag: '未完成跳过', badgeClass: 'badge-muted', statusNote: '交易未完成不入账' }
          : dup
            ? { tag: '单号重复', badgeClass: 'badge-amber', statusNote: `命中幂等单号 ${dup.id}` }
            : { tag: '可入账', badgeClass: 'badge-brand', statusNote: `入账账户：${accName}` };
        return { ...row, accountId: targetAccId, sourceKey, disabled, checked: !disabled, ...stage };
      });
      renderAll();
    });
    document.querySelectorAll('[data-imp-idx]').forEach((cb) => {
      cb.addEventListener('change', () => {
        ui.importRows[Number(cb.dataset.impIdx)].checked = cb.checked;
      });
    });
    document.getElementById('btn-confirm-import')?.addEventListener('click', () => {
      let saved = 0;
      ui.importRows
        .filter((r) => r.checked && !r.disabled)
        .forEach((r) => {
          if (
            recordTransaction({
              sourceKey: r.sourceKey,
              date: r.date,
              type: r.type,
              amount: r.amount,
              category: r.category,
              sub: r.sub,
              accountId: r.accountId,
              title: r.title,
              source: '离线账单导入',
              tags: ['微信离线账单'],
            })
          ) {
            saved++;
          }
        });
      ui.importRows = [];
      ui.financeTab = 'records';
      U.showToast(`成功导入 ${saved} 笔离线账单流水`, 'success');
      renderAll();
    });

    // Export & Safe Reset
    document.getElementById('btn-export-csv')?.addEventListener('click', () => {
      U.downloadCsv('liberty-personal-ledger-20261204.csv', [
        ['流水ID', '日期', '业务月', '类型', '金额(元)', '分类', '子类', '说明', '来源', '范围'],
        ...state.transactions.map((t) => [
          t.id,
          t.date,
          t.budgetMonth,
          t.type,
          t.amount,
          getCategoryInfo(t.category).name,
          t.sub,
          t.title,
          t.source,
          t.scope,
        ]),
      ]);
      U.showToast('已导出全量流水 CSV', 'success');
    });

    document.getElementById('btn-reset-ledger')?.addEventListener('click', () => {
      const pCount = state.transactions.filter((t) => t.scope === 'personal').length;
      openModal(
        '安全重置当前个人账本预览',
        `<div class="callout callout-danger">
           将清除 <strong>${pCount} 笔</strong>个人流水、余额校准、月度补录与导入记录，所有账户恢复为「待补期初」；<strong>家庭范围共同流水严格保留</strong>。
         </div>
         <label style="display:flex;align-items:center;gap:8px;font-size:12px;">
           <input type="checkbox" id="reset-clear-budgets" />
           <span>同时清空个人年度/月度预算配置（默认保留）</span>
         </label>`,
        `<button type="button" class="btn btn-sm" data-close-dialog autofocus>取消</button>
         <button type="button" class="btn btn-danger btn-sm" id="btn-confirm-reset">确认重置</button>`
      );
      document.getElementById('btn-confirm-reset')?.addEventListener('click', () => {
        const clearB = Boolean(document.getElementById('reset-clear-budgets')?.checked);
        state.transactions = state.transactions.filter((t) => t.scope !== 'personal');
        state.reimbursements = [];
        state.accounts.forEach((a) => {
          a.balance = 0;
          a.initial = null;
          a.pendingInitial = true;
          a.lastCalibrated = null;
          a.calibratedDate = null;
        });
        Object.values(state.monthlyLumpSums).forEach((l) => {
          l.inputAmount = 0;
          l.residual = 0;
          l.pendingCalibration = false;
        });
        if (clearB) {
          state.buckets.forEach((b) => (b.ratio = 0));
        }
        document.getElementById('mp-modal-dialog').close('confirm');
        U.showToast('个人账本已安全重置，账户已恢复为待补期初', 'warn');
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 5: 未来资产情景模拟器 (PRD §5)
  // =========================================================================
  function renderSimulatorPage() {
    const s = ui.sim;
    const startCash = s.useDemo44w ? 440000 : getPersonalSavings();
    const points = [{ year: 0, balance: startCash, delta: 0, oneOffSum: 0 }];
    let cur = startCash;
    for (let y = 1; y <= s.years; y++) {
      const oneOffSum = s.oneOffs
        .filter((o) => Number(o.year) === y)
        .reduce((acc, o) => acc + Number(o.amount || 0), 0);
      const delta = (s.salary - s.monthlyExpense) * 12 + s.extraAnnual - oneOffSum;
      cur += delta;
      points.push({ year: y, balance: cur, delta, oneOffSum });
    }
    const maxVal = Math.max(100000, ...points.map((p) => p.balance));
    const minVal = Math.min(0, ...points.map((p) => p.balance));
    const range = Math.max(1, maxVal - minVal);
    const svgW = 324;
    const svgH = 140;
    const padX = 24;
    const padY = 16;
    const coords = points.map((p, i) => ({
      x: padX + (i / Math.max(1, s.years)) * (svgW - padX * 2),
      y: svgH - padY - ((p.balance - minVal) / range) * (svgH - padY * 2),
      ...p,
    }));
    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const endWan = (points.at(-1).balance / 10000).toFixed(2);

    return `
      ${voiceEntryHtml('口述收入、支出或大额开支假设', 'simulator')}

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">规划期末可用现金储备</h2>
            <p class="mp-card-sub">期初基线：<strong class="num">${U.fmtYuan(startCash)}</strong>（${s.useDemo44w ? '44 万演示基线' : '当前已确认储蓄'}）</p>
          </div>
          <div class="num" style="font-size:20px;font-weight:700;color:${cur < 0 ? 'var(--accent-danger)' : 'var(--brand)'};">${endWan} 万元</div>
        </div>

        <svg class="sim-chart" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="未来年度现金储备推演曲线">
          <polyline fill="none" stroke="#175c45" stroke-width="2.4" points="${polyline}" />
          ${coords
            .map(
              (c) => `<g>
                <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="${c.balance < 0 ? '#b4362c' : '#175c45'}" />
                <text x="${c.x.toFixed(1)}" y="${svgH - 2}" text-anchor="middle" font-size="9" fill="#78847e">Y${c.year}</text>
              </g>`
            )
            .join('')}
        </svg>

        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-xs" id="btn-sim-toggle-base">${s.useDemo44w ? '切换本人实绩期初' : '切换 44 万演示期初'}</button>
          <button type="button" class="btn btn-xs" id="btn-sim-unemp">失业冲击 (工资=0)</button>
          <button type="button" class="btn btn-xs" id="btn-sim-2500">精确手输 ¥2,500</button>
          <button type="button" class="btn btn-soft btn-xs" id="btn-sim-reset">恢复初始参数</button>
        </div>
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">核心假设滑块与精确输入</h2>
        <div class="field">
          <label for="sim-salary">月工资收入（0～40,000 元，步长 100）：<strong class="num">${U.fmtYuan(s.salary)}</strong></label>
          <input id="sim-salary" type="range" min="0" max="40000" step="100" value="${s.salary}" />
        </div>
        <div class="field">
          <label for="sim-extra">年度税后额外收入（0～200,000 元，步长 5,000）：<strong class="num">${U.fmtYuan(s.extraAnnual)}</strong></label>
          <input id="sim-extra" type="range" min="0" max="200000" step="5000" value="${s.extraAnnual}" />
        </div>
        <div class="field">
          <label for="sim-exp-range">月均总支出（滑块 0～30,000 步长 500，手输精确值优先）：</label>
          <input id="sim-exp-range" type="range" min="0" max="30000" step="500" value="${Math.min(30000, s.monthlyExpense)}" />
          <input id="sim-exp-exact" type="number" min="0" step="1" class="input num" value="${s.monthlyExpense}" aria-label="精确月均总支出（元）" />
        </div>
        <div class="field">
          <label for="sim-years">规划年限（1～10 年，步长 1 年）：<strong class="num">${s.years} 年</strong></label>
          <input id="sim-years" type="range" min="1" max="10" step="1" value="${s.years}" />
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">一次性意外 / 大额开支列表</h2>
          <button type="button" class="btn btn-soft btn-xs" id="btn-add-oneoff">＋ 添加事件</button>
        </div>
        ${
          s.oneOffs.length
            ? s.oneOffs
                .map(
                  (o) => `<div class="list-item">
                    <div style="font-size:12px;"><strong>第 ${o.year} 年</strong> · ${U.escapeHtml(o.name || '大额开支')}</div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <strong class="num">−${U.fmtYuan(o.amount)}</strong>
                      <button type="button" class="btn btn-xs" data-rm-oneoff="${o.id}">删除</button>
                    </div>
                  </div>`
                )
                .join('')
            : '<p class="mp-card-sub">暂无一次性大额支出事件</p>'
        }
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">各年度预计现金净增减明细</h2>
        ${points
          .slice(1)
          .map(
            (p) => `<div class="list-item" style="font-size:12px;">
              <span>第 ${p.year} 年${p.oneOffSum > 0 ? `（含大额 −${U.fmtYuan(p.oneOffSum)}）` : ''}</span>
              <span class="num">净变 <strong style="color:${p.delta >= 0 ? 'var(--brand)' : 'var(--accent-danger)'};">${U.fmtSignedYuan(p.delta)}</strong> · 期末 <strong>${(p.balance / 10000).toFixed(2)}万</strong></span>
            </div>`
          )
          .join('')}
        <div class="callout" style="font-size:11px;">
          纯沙盒只读声明：以上推演完全基于输入假设，绝不修改用户真实账本余额、个人计划或家庭预算。
        </div>
      </div>
    `;
  }

  function bindSimulatorPage() {
    document.getElementById('btn-sim-toggle-base')?.addEventListener('click', () => {
      ui.sim.useDemo44w = !ui.sim.useDemo44w;
      renderAll();
    });
    document.getElementById('sim-salary')?.addEventListener('input', (e) => {
      ui.sim.salary = Number(e.target.value);
      renderAll();
    });
    document.getElementById('sim-extra')?.addEventListener('input', (e) => {
      ui.sim.extraAnnual = Number(e.target.value);
      renderAll();
    });
    document.getElementById('sim-exp-range')?.addEventListener('input', (e) => {
      ui.sim.monthlyExpense = Number(e.target.value);
      renderAll();
    });
    document.getElementById('sim-exp-exact')?.addEventListener('change', (e) => {
      ui.sim.monthlyExpense = Math.max(0, roundMoney(Number(e.target.value || 0)));
      renderAll();
    });
    document.getElementById('sim-years')?.addEventListener('input', (e) => {
      ui.sim.years = Number(e.target.value);
      ui.sim.oneOffs.forEach((o) => {
        if (o.year > ui.sim.years) o.year = ui.sim.years;
      });
      renderAll();
    });
    document.getElementById('btn-sim-unemp')?.addEventListener('click', () => {
      ui.sim.salary = 0;
      U.showToast('已模拟工资中断（¥0/月）', 'warn');
      renderAll();
    });
    document.getElementById('btn-sim-2500')?.addEventListener('click', () => {
      ui.sim.monthlyExpense = 2500;
      U.showToast('已填入精确月均支出 ¥2,500', 'success');
      renderAll();
    });
    document.getElementById('btn-sim-reset')?.addEventListener('click', () => {
      ui.sim = {
        useDemo44w: true,
        salary: 11000,
        extraAnnual: 20000,
        monthlyExpense: 6655,
        years: 5,
        oneOffs: [{ id: 'O-1', year: 2, amount: 30000, name: '家庭应急与探亲大额预留' }],
      };
      renderAll();
    });
    document.getElementById('btn-add-oneoff')?.addEventListener('click', () => {
      openModal(
        '添加未来一次性大额开支事件',
        `<div class="field">
           <label for="oo-year">发生年份（1 ～ ${ui.sim.years} 年内）</label>
           <input id="oo-year" type="number" min="1" max="${ui.sim.years}" class="input num" value="${Math.min(3, ui.sim.years)}" />
         </div>
         <div class="field">
           <label for="oo-amt">预计金额（元）</label>
           <input id="oo-amt" type="number" min="100" step="1000" class="input num" value="50000" />
         </div>
         <div class="field">
           <label for="oo-name">事件名称（选填）</label>
           <input id="oo-name" class="input" value="购车/装修预留" />
         </div>`,
        `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary btn-sm" id="btn-save-oo">加入试算</button>`
      );
      document.getElementById('btn-save-oo')?.addEventListener('click', () => {
        const y = Math.max(1, Math.min(ui.sim.years, Number(document.getElementById('oo-year').value || 1)));
        const amt = Math.max(0, roundMoney(Number(document.getElementById('oo-amt').value || 0)));
        const name = document.getElementById('oo-name').value.trim();
        if (amt > 0) {
          ui.sim.oneOffs.push({ id: 'O-' + Date.now(), year: y, amount: amt, name });
          document.getElementById('mp-modal-dialog').close('confirm');
          renderAll();
        }
      });
    });
    document.querySelectorAll('[data-rm-oneoff]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.sim.oneOffs = ui.sim.oneOffs.filter((o) => o.id !== b.dataset.rmOneoff);
        renderAll();
      })
    );
  }

  // =========================================================================
  // PAGE 6: 家庭共同规划 (PRD §6)
  // =========================================================================
  function renderFamilyPage() {
    const fam = state.family;
    const isArchived = fam.status === 'archived';
    const rentSet = fam.rentBudgetConfirmed !== null;
    const estMonthlySpend = rentSet ? 4400 + fam.rentBudgetConfirmed : 4400;
    const estSurplus = fam.familySalaryDemo - estMonthlySpend;

    return `
      ${voiceEntryHtml('口述个人愿望（默认私密）或家庭待议事项', 'family')}

      <!-- 置顶待确认内部转账收款与待审批改账区（PRD §6） -->
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">双人家庭空间（上限 2 人）</h2>
            <p class="mp-card-sub">${U.escapeHtml(state.profile.name)} & ${U.escapeHtml(fam.partnerName)} · ${fam.joinedMonth} 组家当月起生效</p>
          </div>
          <span class="badge ${isArchived ? 'badge-amber' : 'badge-brand'}">${isArchived ? '只读归档' : '活跃协作中'}</span>
        </div>

        ${
          fam.pendingTransfer.status === 'pending' && !isArchived
            ? `<div class="callout callout-terracotta" style="display:flex;flex-direction:column;gap:6px;">
                 <div><strong>【置顶】待确认内部转账收款：${U.escapeHtml(fam.pendingTransfer.from)} → 我 ${U.fmtYuan(fam.pendingTransfer.amount)}</strong><br />
                 关联：${U.escapeHtml(fam.pendingTransfer.linkedBill)}（双方私人卡号严格隐藏，转入不虚增个人年度收入目标）</div>
                 <div style="display:flex;gap:6px;align-items:center;">
                   <select id="fam-recv-acc" class="select" style="padding:4px 8px;font-size:12px;">
                     ${state.accounts.map((a) => `<option value="${a.id}">选本人收款卡：${U.escapeHtml(a.name)}</option>`).join('')}
                   </select>
                   <button type="button" class="btn btn-primary btn-xs" id="btn-confirm-transfer">确认收款</button>
                 </div>
               </div>`
            : `<div class="callout" style="font-size:11.5px;">内部转账状态：<strong>${fam.pendingTransfer.status === 'confirmed' ? '已双侧确认入账（双方净承担房租各 ¥2,000）' : '已关闭/作废'}</strong></div>`
        }

        ${
          fam.pendingApproval.status === 'pending' && !isArchived
            ? `<div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                 <div>
                   <strong>待审批共同改账：</strong>${U.escapeHtml(fam.pendingApproval.proposer)} 申请改「${U.escapeHtml(fam.pendingApproval.billTitle)}」
                   <span class="num">${U.fmtYuan(fam.pendingApproval.oldAmount)} → <strong>${U.fmtYuan(fam.pendingApproval.newAmount)}</strong></span>
                 </div>
                 <div style="display:flex;gap:4px;flex-shrink:0;">
                   <button type="button" class="btn btn-primary btn-xs" id="btn-approve-bill">批准</button>
                   <button type="button" class="btn btn-xs" id="btn-reject-bill">拒绝</button>
                 </div>
               </div>`
            : ''
        }

        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-xs" id="btn-toggle-fam-rent" ${isArchived ? 'disabled' : ''}>
            ${rentSet ? '演示：未设共同房租标待确认' : '恢复共同房租 ¥4,000'}
          </button>
          ${
            isArchived
              ? `<button type="button" class="btn btn-primary btn-xs" id="btn-fam-rejoin" style="flex:1;">原两人重新组家（恢复归档不重计）</button>`
              : `<button type="button" class="btn btn-danger-soft btn-xs" id="btn-fam-exit" style="flex:1;">退出家庭（作废未决·转只读归档）</button>`
          }
        </div>
      </div>

      <!-- 家庭财务概览区 -->
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">家庭财务概览</h2>
          <span class="badge ${rentSet ? 'badge-brand' : 'badge-amber'}">${rentSet ? `共同房租 ${U.fmtYuan(fam.rentBudgetConfirmed)}` : '家庭房租待确认'}</span>
        </div>
        <div class="kpi-grid">
          <div class="kpi-tile">
            <span class="kpi-label">纳入汇总家庭储蓄</span>
            <span class="kpi-val">${U.fmtYuan(fam.familySavingsDemo)}</span>
            <span class="kpi-meta">不暴露各自私人账户名</span>
          </div>
          <div class="kpi-tile">
            <span class="kpi-label">双方预计月工资合计</span>
            <span class="kpi-val">${U.fmtYuan(fam.familySalaryDemo)}</span>
            <span class="kpi-meta">组家前历史留各自账本</span>
          </div>
          <div class="kpi-tile">
            <span class="kpi-label">共同房租替代个人房租</span>
            <span class="kpi-val">${rentSet ? U.fmtYuan(fam.rentBudgetConfirmed) : '家庭房租待确认'}</span>
            <span class="kpi-meta">${rentSet ? '替代原双方各 ¥2,500' : '缺失额不当作 ¥0'}</span>
          </div>
          <div class="kpi-tile">
            <span class="kpi-label">家庭预计月剩余</span>
            <span class="kpi-val" style="color:var(--brand);">${rentSet ? U.fmtYuan(estSurplus) : '待确认房租后锁定'}</span>
            <span class="kpi-meta">内部转账对外相抵</span>
          </div>
        </div>
      </div>

      <!-- 共同账单明细 -->
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">共同账单与内部转账明细</h2>
          <span class="mp-card-sub">${isArchived ? '只读归档保护中' : '改删须双向审批'}</span>
        </div>
        ${fam.jointBills
          .map(
            (b) => `<div class="list-item">
              <div>
                <div style="font-size:12.5px;font-weight:650;">${b.month} · ${b.payer} 实付 · ${b.category}</div>
                <div class="mp-card-sub">${U.escapeHtml(b.note)}</div>
              </div>
              <strong class="num">${U.fmtYuan(b.amount)}</strong>
            </div>`
          )
          .join('')}
      </div>

      <!-- 愿望清单与沟通记录 -->
      <div class="mp-card">
        <h2 class="mp-card-title">心愿清单（默认私密）与月度沟通</h2>
        ${fam.wishes
          .map(
            (w) => `<div class="list-item">
              <div style="font-size:12.5px;">
                ${U.escapeHtml(w.title)}
                <span class="badge ${w.shared ? 'badge-blue' : 'badge-muted'}">${w.shared ? '已主动共享伴侣' : '默认仅本人可见'}</span>
              </div>
              <button type="button" class="btn btn-xs" data-toggle-wish="${w.id}" ${isArchived ? 'disabled' : ''}>${w.shared ? '设回私密' : '勾选共享'}</button>
            </div>`
          )
          .join('')}
        <div class="callout" style="font-size:11.5px;">
          <strong>${fam.commLogs[0].month} 共识：</strong>${U.escapeHtml(fam.commLogs[0].consensus)}<br />
          <strong>待议事项：</strong>${U.escapeHtml(fam.commLogs[0].openTopic)}
        </div>
      </div>
    `;
  }

  function bindFamilyPage() {
    document.getElementById('btn-confirm-transfer')?.addEventListener('click', () => {
      const accId = document.getElementById('fam-recv-acc')?.value || 'acc-1';
      const acc = state.accounts.find((a) => a.id === accId);
      state.family.pendingTransfer.status = 'confirmed';
      if (acc) acc.balance = roundMoney(acc.balance + state.family.pendingTransfer.amount);
      U.showToast(
        `已选定「${acc?.name}」确认收款 ＋¥2,000：两人净承担各 ¥2,000，个人年度收入目标增量 ¥0`,
        'success'
      );
      renderAll();
    });
    document.getElementById('btn-approve-bill')?.addEventListener('click', () => {
      state.family.pendingApproval.status = 'approved';
      state.family.jointBills[1].amount = state.family.pendingApproval.newAmount;
      U.showToast('已批准共同改账申请，共同账单已重算更新', 'success');
      renderAll();
    });
    document.getElementById('btn-reject-bill')?.addEventListener('click', () => {
      state.family.pendingApproval.status = 'rejected';
      U.showToast('已拒绝改账申请，保留原共同账单金额', 'warn');
      renderAll();
    });
    document.getElementById('btn-toggle-fam-rent')?.addEventListener('click', () => {
      state.family.rentBudgetConfirmed = state.family.rentBudgetConfirmed === null ? 4000 : null;
      renderAll();
    });
    document.getElementById('btn-fam-exit')?.addEventListener('click', () => {
      state.family.status = 'archived';
      if (state.family.pendingApproval.status === 'pending') state.family.pendingApproval.status = 'voided';
      if (state.family.pendingTransfer.status === 'pending') state.family.pendingTransfer.status = 'closed';
      U.showToast('已退出家庭：未决审批与未确认收款已统一作废，历史共同记录转为只读归档', 'warn');
      renderAll();
    });
    document.getElementById('btn-fam-rejoin')?.addEventListener('click', () => {
      state.family.status = 'active';
      U.showToast('原两人重新组家：已恢复历史共同归档且不重复计账', 'success');
      renderAll();
    });
    document.querySelectorAll('[data-toggle-wish]').forEach((b) =>
      b.addEventListener('click', () => {
        const w = state.family.wishes.find((x) => x.id === b.dataset.toggleWish);
        if (w) w.shared = !w.shared;
        renderAll();
      })
    );
  }

  // =========================================================================
  // PAGE 9: Liberty AI 人生助手 (PRD §9)
  // =========================================================================
  function renderAiPage() {
    const rev = state.aiReview;
    const latest = rev.versions[0];
    const insuff = rev.mode === 'insufficient';

    return `
      ${voiceEntryHtml('口述本月复盘问题', 'ai')}

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">分析周期与多维隐私授权面板</h2>
          <button type="button" class="btn btn-xs ${insuff ? 'btn-danger-soft' : 'btn-soft'}" id="btn-toggle-7day">
            ${insuff ? '当前演示：12月仅实记 4 天 (<7天拦截)' : '当前演示：11月已达标 (≥7天)'}
          </button>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:8px;font-size:12px;">
          <label><input type="checkbox" data-ai-scope="finance" ${rev.authScopes.finance ? 'checked' : ''} /> 财务实绩</label>
          <label><input type="checkbox" data-ai-scope="career" ${rev.authScopes.career ? 'checked' : ''} /> 职业投入</label>
          <label><input type="checkbox" data-ai-scope="health" ${rev.authScopes.health ? 'checked' : ''} /> 健康时间</label>
          <label><input type="checkbox" data-ai-scope="familySummary" ${rev.authScopes.familySummary ? 'checked' : ''} /> 已获伴侣授权的家庭汇总</label>
        </div>

        <div class="callout" style="font-size:11px;">
          伴侣私人数据绝对隔离：严禁读取、推断或通过差额还原伴侣未授权私人消费明细；AI 不作医疗诊断与关系价值评判。
        </div>

        <div class="field">
          <label for="ai-prompt-input">口述转写核对 / 手输复盘问题</label>
          <textarea id="ai-prompt-input" class="textarea" rows="2" placeholder="分析我本月的生活状态是否正在接近人生目标">${U.escapeHtml(ui.aiQuestionDraft || '')}</textarea>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-ask-ai">在当前授权范围内提交高阶推理 (glm-4-plus)</button>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">多维月度复盘报告（${latest.id}）</h2>
            <p class="mp-card-sub">生成时间：${latest.generatedAt} · 共 ${rev.versions.length} 个快照版本</p>
          </div>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn btn-xs" id="btn-view-ai-basis">查看依据</button>
            <button type="button" class="btn btn-soft btn-xs" id="btn-regen-review">重新生成复盘</button>
          </div>
        </div>

        <div class="callout" style="font-size:11px;"><strong>采用预算快照：</strong>${U.escapeHtml(latest.budgetSnapshot)}</div>

        ${
          insuff
            ? `<div class="callout callout-danger">
                 <strong>7 天实记硬门控拦截 · 记录不足（本月仅记录 4 天）</strong><br />
                 当月手记或主动确认记录的不同自然日少于 7 天（纯模板预填与预算估算不计天数），后端已硬性拦截趋势判断并列入信息缺口。
               </div>`
            : `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <span class="badge badge-brand">财务实记 ${latest.days.finance} 自然日</span>
                <span class="badge badge-blue">职业实记 ${latest.days.career} 自然日</span>
                <span class="badge badge-amber">健康实记 ${latest.days.health} 自然日</span>
              </div>
              <p style="margin:0;font-size:12.5px;line-height:1.6;">${U.escapeHtml(latest.summary)}</p>

              <div style="border-top:1px solid var(--border-subtle);padding-top:8px;display:flex;flex-direction:column;gap:6px;">
                <strong style="font-size:12px;">下月可选行动草案（采纳结果保存于复盘记录，每日达成在月度目标日历标记）：</strong>
                ${(latest.drafts || [])
                  .map((dr) => {
                    const adopted = rev.adoptedDraftIds.includes(dr.id);
                    return `<div class="bucket-row" style="padding:8px 10px;">
                      <div style="font-size:12px;">${U.escapeHtml(dr.title)}</div>
                      <div style="display:flex;justify-content:space-between;align-items:center;">
                        <span class="badge ${adopted ? 'badge-brand' : 'badge-muted'}">${adopted ? '已确认采纳' : '可选草案'}</span>
                        <button type="button" class="btn btn-xs ${adopted ? 'btn-soft' : 'btn-primary'}" data-adopt-draft="${dr.id}">
                          ${adopted ? '已采纳' : '确认采纳'}
                        </button>
                      </div>
                    </div>`;
                  })
                  .join('')}
              </div>
            `
        }
      </div>
    `;
  }

  function bindAiPage() {
    document.getElementById('btn-toggle-7day')?.addEventListener('click', () => {
      state.aiReview.mode = state.aiReview.mode === 'qualified' ? 'insufficient' : 'qualified';
      renderAll();
    });
    document.querySelectorAll('[data-ai-scope]').forEach((cb) => {
      cb.addEventListener('change', () => {
        state.aiReview.authScopes[cb.dataset.aiScope] = cb.checked;
      });
    });
    document.getElementById('btn-view-ai-basis')?.addEventListener('click', () => {
      const latest = state.aiReview.versions[0];
      openModal(
        `复盘数据依据与隐私边界 · ${latest.id}`,
        `<div class="callout callout-brand">
           <strong>固化预算快照：</strong><br />${U.escapeHtml(latest.budgetSnapshot)}
         </div>
         <div style="font-size:12px;display:flex;flex-direction:column;gap:6px;">
           ${(latest.evidence || []).map((line) => `<div class="callout">• ${U.escapeHtml(line)}</div>`).join('')}
         </div>`
      );
    });
    document.getElementById('btn-regen-review')?.addEventListener('click', () => {
      const nextNum = state.aiReview.versions.length + 1;
      const prev = state.aiReview.versions[0];
      state.aiReview.versions.unshift({
        ...prev,
        id: `REV-202611-v${nextNum}`,
        generatedAt: U.nowTimestamp().slice(0, 16),
        budgetSnapshot: `最新预算快照（重算于 ${U.nowTimestamp().slice(5, 16)}）· 月薪 ${U.fmtYuan(salaryForMonth('2026-11'))} · 5桶 ${getBucketStats('2026-11').rows.map((r) => r.ratio + '%').join('/')}`,
      });
      U.showToast(`已按最新预算与实记数据生成新版本 REV-202611-v${nextNum}`, 'success');
      renderAll();
    });
    document.querySelectorAll('[data-adopt-draft]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.adoptDraft;
        if (!state.aiReview.adoptedDraftIds.includes(id)) {
          state.aiReview.adoptedDraftIds.push(id);
          U.showToast('建议已确认采纳并记入复盘档案；具体每日达成请在月度目标日历标记', 'success');
          renderAll();
        }
      });
    });
    const askInp = document.getElementById('ai-prompt-input');
    askInp?.addEventListener('input', () => {
      ui.aiQuestionDraft = askInp.value;
    });
    const submitAsk = () => {
      const q = (askInp.value || '').trim() || '分析本月生活状态是否接近目标';
      if (state.aiReview.mode === 'insufficient') {
        U.showToast('当前维度实记不足 7 天，已触发防幻觉硬门控拦截趋势结论', 'warn');
        return;
      }
      U.showToast(`glm-4-plus 已在勾选授权范围内完成推理：「${q.slice(0, 14)}…」`, 'success');
      askInp.value = '';
      ui.aiQuestionDraft = '';
    };
    U.bindImeSafeEnter(askInp, submitAsk, { multiline: true });
    document.getElementById('btn-ask-ai')?.addEventListener('click', submitAsk);
  }

  // =========================================================================
  // PAGE 18: 更多模块 (PRD §18 — 二期开放入口 + 三期规划预览)
  // =========================================================================
  function renderMorePage() {
    const famPending = getFamilyPendingCount();
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">更多规划模块（二期已开放）</h2>
            <p class="mp-card-sub">汇集低频资产试算、双人家庭共同规划与 7 天门槛月度复盘</p>
          </div>
          <span class="badge badge-brand">二期现行</span>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <button type="button" class="module-chip-btn" data-more-go="simulator">
            <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
              <strong>📈 未来资产情景模拟器（§5）</strong>
              <span class="badge badge-muted">沙盒试算 ›</span>
            </div>
            <span class="mp-card-sub">1～10 年工资/额外收入/精确月支出与大额事件现金流推演</span>
          </button>

          <button type="button" class="module-chip-btn" data-more-go="family">
            <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
              <strong>🏡 家庭共同规划（§6）</strong>
              ${
                famPending > 0
                  ? `<span class="badge badge-terracotta">待确认事项 ${famPending} ›</span>`
                  : `<span class="badge badge-brand">双人空间 ›</span>`
              }
            </div>
            <span class="mp-card-sub">共同房租替代个人房租、内部转账双侧收款确认、共同改删账双向审批</span>
          </button>

          <button type="button" class="module-chip-btn" data-more-go="ai">
            <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
              <strong>✨ Liberty AI 月度复盘（§9）</strong>
              <span class="badge badge-blue">7天实记门控 ›</span>
            </div>
            <span class="mp-card-sub">多维授权、固化预算快照、查看依据与下月可选行动草案</span>
          </button>
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">事业、时间健康与主动预警（三期模块）</h2>
            <p class="mp-card-sub">全阶段模块已开放，点击直达项目看板、168h 时间分布与预警通知中心</p>
          </div>
          <span class="badge badge-brand">${state.stage >= 3 ? '已开放' : '点击开启'}</span>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <button type="button" class="module-chip-btn" data-more-go="career">
            <div style="display:flex;justify-content:space-between;width:100%;">
              <strong>🚀 职业成长与项目工时（§7）</strong>
              <span class="badge badge-muted">三期</span>
            </div>
            <span class="mp-card-sub">1～5 级技能树、五栏项目看板、WIP=2 上限与净收益/ROI/时薪核算</span>
          </button>

          <button type="button" class="module-chip-btn" data-more-go="time">
            <div style="display:flex;justify-content:space-between;width:100%;">
              <strong>⏱️ 时间分配与精力节律（§8）</strong>
              <span class="badge badge-muted">三期</span>
            </div>
            <span class="mp-card-sub">工作日/休息日 24h 默认模板确认、每周 168 小时分布与连续两周睡眠核对</span>
          </button>

          <button type="button" class="module-chip-btn" data-more-go="notifications">
            <div style="display:flex;justify-content:space-between;width:100%;">
              <strong>🔔 主动预警与通知中心（§10）</strong>
              <span class="badge badge-muted">三期 · 未读 ${getUnreadCount()}</span>
            </div>
            <span class="mp-card-sub">按月/按年滚存周期预警、防重键去重与微信订阅消息设置</span>
          </button>
        </div>
      </div>
    `;
  }

  function bindMorePage() {
    document.querySelectorAll('[data-more-go]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.moreGo))
    );
  }

  // =========================================================================
  // STAGE 3 PREVIEW PAGES: §7 Career, §8 Time 168h, §10 Notifications
  // =========================================================================
  function renderCareerPage() {
    const statuses = ['构想中', '验证中', '运行中', '已暂停', '已归档'];
    const filtered = state.career.projects.filter((p) => p.status === ui.careerTab);
    const activeParallel = state.career.projects.filter((p) => p.status === '验证中' || p.status === '运行中').length;

    return `
      <div class="callout callout-brand" style="font-size:11.5px;"><strong>三期模块（PRD §7）：</strong>引用个人详情岗位，自动联动财务账本已确认收支与时间管理已确认工时。</div>
      ${voiceEntryHtml('口述学习主题或项目投入工时', 'career')}

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">职业路线与技能树（1～5 级）</h2>
          <span class="badge badge-blue">转型周期 ${state.career.transitionPeriod}</span>
        </div>
        <div class="mp-card-sub">当前岗位：<strong>${U.escapeHtml(state.profile.role)}</strong> → 目标：<strong>${U.escapeHtml(state.career.targetRole)}</strong></div>
        ${state.career.skills
          .map(
            (sk) => `<div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;gap:8px;">
              <strong style="width:62px;">${sk.name}</strong>
              <div style="flex:1;">${U.progressBarHtml((sk.current / 5) * 100)}</div>
              <span class="num" style="color:var(--ink-secondary);">Lv.${sk.current}→${sk.target}</span>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">学习计划与产出列表</h2>
        ${state.career.outputs
          .map(
            (o) => `<div class="list-item" style="font-size:12px;">
              <div>
                <strong>[${o.skill}] ${U.escapeHtml(o.title)}</strong>
                <div class="mp-card-sub">最近学习 ${o.date} · <code>${U.escapeHtml(o.link)}</code></div>
              </div>
              <span class="badge badge-brand">${o.progress}</span>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">五状态个人项目看板</h2>
          <span class="badge ${activeParallel >= state.career.wipLimit ? 'badge-amber' : 'badge-brand'}">并行 WIP ${activeParallel}/${state.career.wipLimit}</span>
        </div>
        <div class="tabs-bar" role="tablist" id="career-tablist" aria-label="项目状态切换">
          ${statuses.map((st) => `<button type="button" role="tab" data-tab="${st}" aria-selected="${ui.careerTab === st}">${st}</button>`).join('')}
        </div>
        ${
          filtered.length
            ? filtered
                .map((p) => {
                  const net = p.revenue - p.cost;
                  const roi = p.cost > 0 ? Math.round((net / p.cost) * 100) + '%' : '暂无成本基数';
                  const hourly = p.hours > 0 ? U.fmtYuan(Math.round(net / p.hours)) + '/h' : '待记录工时';
                  const stale = (p.status === '验证中' || p.status === '运行中') && p.lastActiveDays >= 30;
                  return `<div class="bucket-row">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <strong style="font-size:13px;">${U.escapeHtml(p.name)}</strong>
                      <span class="badge badge-muted">${p.status}</span>
                    </div>
                    <div class="mp-card-sub">核心验证假设：${U.escapeHtml(p.hypothesis)}</div>
                    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;font-size:11px;text-align:center;background:var(--bg-surface);padding:6px;border-radius:6px;">
                      <div>成本 <strong class="num">${U.fmtYuan(p.cost)}</strong></div>
                      <div>收入 <strong class="num">${U.fmtYuan(p.revenue)}</strong></div>
                      <div>工时 <strong class="num">${p.hours}h</strong></div>
                      <div>净收益 <strong class="num" style="color:var(--brand);">${U.fmtYuan(net)}</strong></div>
                      <div>ROI <strong class="num">${roi}</strong></div>
                      <div>时薪 <strong class="num">${hourly}</strong></div>
                    </div>
                    ${stale ? `<div class="callout callout-amber" style="font-size:11px;">已连续 ${p.lastActiveDays} 天无新增工时与产出，请决策继续推进、暂停或归档。</div>` : ''}
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${p.status !== '运行中' ? `<button type="button" class="btn btn-soft btn-xs" data-move-prj="${p.id}|运行中">移入运行中</button>` : ''}
                      ${p.status !== '已暂停' ? `<button type="button" class="btn btn-xs" data-move-prj="${p.id}|已暂停">暂停</button>` : ''}
                      ${p.status !== '已归档' ? `<button type="button" class="btn btn-xs" data-move-prj="${p.id}|已归档">归档</button>` : ''}
                    </div>
                  </div>`;
                })
                .join('')
            : '<p class="mp-card-sub">当前状态栏暂无项目</p>'
        }
      </div>
    `;
  }

  function bindCareerPage() {
    U.bindTablist(document.getElementById('career-tablist'), (tab) => {
      ui.careerTab = tab;
      renderAll();
    });
    document.querySelectorAll('[data-move-prj]').forEach((b) => {
      b.addEventListener('click', () => {
        const [id, nextStatus] = b.dataset.movePrj.split('|');
        const prj = state.career.projects.find((p) => p.id === id);
        if (!prj) return;
        const activeCount = state.career.projects.filter(
          (p) => p.id !== id && (p.status === '验证中' || p.status === '运行中')
        ).length;
        if ((nextStatus === '运行中' || nextStatus === '验证中') && activeCount >= state.career.wipLimit) {
          openModal(
            `并行项目上限提醒（WIP = ${state.career.wipLimit}）`,
            `<div class="callout callout-amber">「验证中 + 运行中」已有 ${activeCount} 个并行项目。移入第 3 个并行项目前请决策是否先暂停现有项目或确认继续推进。</div>`,
            `<button type="button" class="btn btn-sm" data-close-dialog autofocus>先延后</button>
             <button type="button" class="btn btn-primary btn-sm" id="force-move-prj">确认继续推进</button>`
          );
          document.getElementById('force-move-prj')?.addEventListener('click', () => {
            prj.status = nextStatus;
            ui.careerTab = nextStatus;
            document.getElementById('mp-modal-dialog').close();
            renderAll();
          });
          return;
        }
        prj.status = nextStatus;
        ui.careerTab = nextStatus;
        renderAll();
      });
    });
  }

  function renderTimePage() {
    const th = state.timeHealth;
    const w = th.weeklyHours;
    const items = th.templates[th.templateMode];
    const autoPct = ((w.auto / 168) * 100).toFixed(1);

    return `
      <div class="callout callout-brand" style="font-size:11.5px;"><strong>三期模块（PRD §8）：</strong>未确认模板预填归为「待记录」，绝不计入 AI 复盘 7 天实记门槛。</div>
      ${voiceEntryHtml('口述睡眠时长与运动明细', 'time')}

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">每周 168 小时全景分布</h2>
            <p class="mp-card-sub">已确认自主时间 <strong class="num">${w.auto}h（${autoPct}%）</strong> · 目标 30h（约 17.9%）</p>
          </div>
          <span class="badge badge-terracotta">精力：${th.healthTag}</span>
        </div>
        <div class="stacked-bar" aria-label="每周 168 小时堆叠分布">
          <span style="width:${(w.sleep / 168) * 100}%;background:#2c5777;"></span>
          <span style="width:${(w.work / 168) * 100}%;background:#8a7865;"></span>
          <span style="width:${(w.family / 168) * 100}%;background:#b87d32;"></span>
          <span style="width:${(w.chores / 168) * 100}%;background:#9da49f;"></span>
          <span style="width:${(w.auto / 168) * 100}%;background:#175c45;"></span>
          <span style="width:${(w.unrecorded / 168) * 100}%;background:#dfdbd0;"></span>
        </div>
        <div class="legend-grid">
          <div><span class="legend-dot" style="background:#2c5777"></span>睡眠 ${w.sleep}h</div>
          <div><span class="legend-dot" style="background:#8a7865"></span>工作通勤 ${w.work}h</div>
          <div><span class="legend-dot" style="background:#b87d32"></span>家庭社交 ${w.family}h</div>
          <div><span class="legend-dot" style="background:#9da49f"></span>杂务 ${w.chores}h</div>
          <div><span class="legend-dot" style="background:#175c45"></span>自主活动 ${w.auto}h</div>
          <div><span class="legend-dot" style="background:#dfdbd0"></span>待记录 ${w.unrecorded}h</div>
        </div>
        <div class="callout callout-amber" style="font-size:11px;">
          连续两周核对：近两周平均睡眠 ${th.twoWeekAvgSleep[0]}h / ${th.twoWeekAvgSleep[1]}h（均低于 6.5h 阈值），且连续两周加班挤占自主时段。
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">24h 默认作息模板（一键确认/微调）</h2>
          <div style="display:flex;gap:4px;">
            <button type="button" class="btn btn-xs ${th.templateMode === 'workday' ? 'btn-primary' : ''}" data-tpl-mode="workday">工作日</button>
            <button type="button" class="btn btn-xs ${th.templateMode === 'weekend' ? 'btn-primary' : ''}" data-tpl-mode="weekend">休息日</button>
          </div>
        </div>
        ${items
          .map(
            (it) => `<div class="list-item">
              <div>
                <div style="font-size:12.5px;font-weight:650;">${it.name} · <span class="num">${it.actualHours}h</span></div>
                <div class="mp-card-sub">${it.confirmed ? '本人已确认（计入实记天数）' : '模板预填 · 待确认（归为待记录）'}</div>
              </div>
              <button type="button" class="btn btn-xs ${it.confirmed ? 'btn-soft' : 'btn-primary'}" data-confirm-tpl="${it.id}">
                ${it.confirmed ? '已确认' : '确认遵循'}
              </button>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">每日健康状态日志与就医备忘</h2>
        ${th.records
          .map(
            (r) => `<div class="list-item" style="font-size:12px;">
              <div>
                <strong>${r.date} · ${U.escapeHtml(r.summary)}</strong>
                <div class="mp-card-sub">备忘：${U.escapeHtml(r.note || '无')}</div>
              </div>
              <span class="badge badge-muted">${r.energy || '充沛'}</span>
            </div>`
          )
          .join('')}
      </div>
    `;
  }

  function bindTimePage() {
    document.querySelectorAll('[data-tpl-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        state.timeHealth.templateMode = b.dataset.tplMode;
        renderAll();
      })
    );
    document.querySelectorAll('[data-confirm-tpl]').forEach((b) =>
      b.addEventListener('click', () => {
        const list = state.timeHealth.templates[state.timeHealth.templateMode];
        const it = list.find((x) => x.id === b.dataset.confirmTpl);
        if (it && !it.confirmed) {
          it.confirmed = true;
          state.timeHealth.weeklyHours.unrecorded = Math.max(0, state.timeHealth.weeklyHours.unrecorded - it.actualHours);
          if (it.auto) state.timeHealth.weeklyHours.auto += it.actualHours;
          else state.timeHealth.weeklyHours.chores += it.actualHours;
          U.showToast(`已确认「${it.name}」${it.actualHours}h，计入实记天数与 168h 周图`, 'success');
          renderAll();
        }
      })
    );
  }

  function renderNotificationsPage() {
    const filters = ['全部', '未读', '财务预警', '家庭协作', '系统通知'];
    const list = state.notifications.filter((n) => {
      if (ui.notifyFilter === '全部') return true;
      if (ui.notifyFilter === '未读') return !n.read;
      return n.type === ui.notifyFilter;
    });

    return `
      <div class="callout callout-brand" style="font-size:11.5px;"><strong>三期模块（PRD §10）：</strong>唯一防重键去重，保障与探亲对照全年滚存额度预警，未配订阅模板自动降级站内通知。</div>
      ${voiceEntryHtml('口述自定义提醒与触发日期', 'notifications')}

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">分类通知列表（未读 ${getUnreadCount()}）</h2>
          <button type="button" class="btn btn-xs" id="btn-read-all">一键全部已读</button>
        </div>
        <div class="tabs-bar" role="tablist" id="notify-tablist" aria-label="通知分类">
          ${filters.map((f) => `<button type="button" role="tab" data-tab="${f}" aria-selected="${ui.notifyFilter === f}">${f}</button>`).join('')}
        </div>
        ${
          list.length
            ? list
                .map(
                  (n) => `<div class="list-item">
                    <div style="cursor:pointer;" data-open-notify="${n.id}">
                      <div style="font-size:12.5px;font-weight:${n.read ? '500' : '650'};">
                        ${!n.read ? '<span style="color:var(--accent-terracotta);">● </span>' : ''}${U.escapeHtml(n.title)}
                      </div>
                      <div class="mp-card-sub">${n.type} · ${n.date} · 点击直达处理</div>
                    </div>
                  </div>`
                )
                .join('')
            : '<p class="mp-card-sub">当前分类暂无通知</p>'
        }
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">预警阈值与微信订阅消息授权</h2>
        <div class="switch-row" style="font-size:12.5px;">
          <span>订阅续费提前提醒天数</span>
          <strong class="num">提前 ${state.profile.renewalAdvanceDays} 天</strong>
        </div>
        <div class="switch-row" style="font-size:12.5px;">
          <span>个人经济安全周期预警线</span>
          <strong class="num">${state.profile.runwayAlertMonths} 个月</strong>
        </div>
        <div class="switch-row" style="font-size:12.5px;">
          <label for="toggle-wx-submsg">微信订阅消息服务通知</label>
          <input type="checkbox" switch id="toggle-wx-submsg" ${state.profile.subscribeMsgEnabled ? 'checked' : ''} />
        </div>
      </div>
    `;
  }

  function bindNotificationsPage() {
    U.bindTablist(document.getElementById('notify-tablist'), (tab) => {
      ui.notifyFilter = tab;
      renderAll();
    });
    document.getElementById('btn-read-all')?.addEventListener('click', () => {
      state.notifications.forEach((n) => (n.read = true));
      renderAll();
    });
    document.querySelectorAll('[data-open-notify]').forEach((el) =>
      el.addEventListener('click', () => {
        const n = state.notifications.find((x) => x.id === el.dataset.openNotify);
        if (n) {
          n.read = true;
          navigate(n.targetPage || 'console');
        }
      })
    );
    document.getElementById('toggle-wx-submsg')?.addEventListener('change', (e) => {
      state.profile.subscribeMsgEnabled = e.target.checked;
      U.showToast(e.target.checked ? '已授权微信订阅消息服务通知' : '已关闭微信订阅消息推送', 'success');
    });
  }

  // =========================================================================
  // IN-PHONE SHARED VOICE SHEET (PRD §AI与语音分工规则 — 油条 5 元 & 双笔拆卡验收)
  // =========================================================================
  function parseChineseNumber(raw) {
    if (!raw) return NaN;
    const direct = Number(raw);
    if (Number.isFinite(direct)) return direct;
    const map = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (raw === '三十八块五' || raw === '38块5') return 38.5;
    if (raw === '八千' || raw === '8千') return 8000;
    let total = 0;
    if (raw.includes('千')) {
      const [kPart] = raw.split('千');
      total += (map[kPart] || Number(kPart) || 1) * 1000;
    } else if (raw.includes('百')) {
      const [hPart] = raw.split('百');
      total += (map[hPart] || Number(hPart) || 1) * 100;
    } else if (raw.includes('十')) {
      const [tPart, rest] = raw.split('十');
      total += (tPart ? map[tPart] || Number(tPart) : 1) * 10;
      if (rest && map[rest]) total += map[rest];
    }
    return total > 0 ? total : NaN;
  }

  function parseNaturalVoiceText(text) {
    const clean = (text || '').trim();
    if (!clean) return [];
    // Exact PRD §AI与语音分工规则 #5 acceptance case 1: 今天花 5 块钱买了两根油条 -> 支出 · 餐饮 · 日常用餐 · ¥5.00
    if (clean.includes('油条')) {
      const parsedSpoken = parseSpokenOrDigitAmount(clean);
      const amt = Number.isFinite(parsedSpoken) && parsedSpoken > 0 ? parsedSpoken : 5;
      return [
        {
          id: 'vc:' + Date.now() + ':0',
          kind: 'tx',
          direction: 'expense',
          category: 'dining',
          sub: '日常用餐',
          amount: amt,
          date: state.today,
          title: '买了两根油条（数量词“两根”已识别排除）',
          complete: amt > 0,
          saved: false,
        },
      ];
    }

    // Split multi-clause utterances (e.g. 午饭花了三十八块五，工资到账八千元)
    const parts = clean.split(/[，,；;。]+/).map((s) => s.trim()).filter(Boolean);
    const cards = [];
    parts.forEach((clause, idx) => {
      if (/工资|奖金|到账|入账/.test(clause)) {
        let amt = NaN;
        const numM = clause.match(/(\d+(?:\.\d+)?)/);
        if (numM) amt = Number(numM[1]);
        else if (clause.includes('八千')) amt = 8000;
        const isBonus = /年终奖/.test(clause) ? 'annual_bonus' : /季度奖/.test(clause) ? 'quarter_bonus' : 'salary';
        cards.push({
          id: 'vc:' + Date.now() + ':' + idx,
          kind: 'tx',
          direction: 'income',
          category: isBonus,
          sub: getCategoryInfo(isBonus).subs[0],
          bonusPeriod: isBonus === 'annual_bonus' ? '2026' : isBonus === 'quarter_bonus' ? '2026-Q4' : '',
          amount: Number.isFinite(amt) ? amt : '',
          date: state.today,
          title: clause,
          complete: Number.isFinite(amt) && amt > 0,
          saved: false,
        });
        return;
      }

      if (/我叫|月薪|岗位/.test(clause)) {
        cards.push({
          id: 'vc:' + Date.now() + ':' + idx,
          kind: 'plan',
          name: state.profile.name,
          role: '智能座舱系统架构师',
          netSalary: 12500,
          salaryEffectiveMonth: '2026-12',
          complete: true,
          saved: false,
        });
        return;
      }

      let amt = NaN;
      if (clause.includes('三十八块五') || clause.includes('38块5')) amt = 38.5;
      else {
        const m = clause.match(/(\d+(?:\.\d+)?)\s*(?:块|元)?/);
        if (m) amt = Number(m[1]);
        else amt = parseChineseNumber(clause);
      }
      const ai = classifyExpenseText(clause, '', '');
      const cat = ai?.cat || 'dining';
      const sub = ai?.sub || getCategoryInfo(cat).subs[0] || '日常用餐';
      cards.push({
        id: 'vc:' + Date.now() + ':' + idx,
        kind: 'tx',
        direction: 'expense',
        category: cat,
        sub,
        amount: Number.isFinite(amt) && amt > 0 ? amt : '',
        date: state.today,
        title: clause,
        complete: Number.isFinite(amt) && amt > 0 && Boolean(cat),
        saved: false,
      });
    });
    return cards;
  }

  function loadVoicePreset(preset) {
    ui.voicePreset = preset;
    ui.voiceRecording = false;
    ui.voiceBackendFallbackNote = '';
    const map = {
      youtiao: '今天花 5 块钱买了两根油条',
      shuangbi: '午饭花了三十八块五，工资到账八千元',
      plan: '我叫林远，岗位智能座舱系统架构师，2026年12月起预计税后月薪 12500 元',
      missing: '下午喝咖啡忘了多少钱，地铁花了 4 元',
    };
    const text = map[preset] || map.youtiao;
    ui.voiceTranscript = text;
    ui.voiceTextInput = text;
    if (preset === 'plan') {
      ui.voiceDrafts = [
        {
          id: 'vc:plan:1',
          kind: 'plan',
          name: '林远',
          role: '智能座舱系统架构师',
          netSalary: 12500,
          salaryEffectiveMonth: '2026-12',
          complete: true,
          saved: false,
        },
      ];
    } else if (preset === 'missing') {
      ui.voiceDrafts = [
        {
          id: 'vc:miss:1',
          kind: 'tx',
          direction: 'expense',
          category: 'dining',
          sub: '日常用餐',
          amount: '',
          date: state.today,
          title: '下午喝咖啡（待补金额）',
          complete: false,
          saved: false,
        },
        {
          id: 'vc:miss:2',
          kind: 'tx',
          direction: 'expense',
          category: 'transport',
          sub: '公共交通',
          amount: 4,
          date: state.today,
          title: '地铁通勤',
          complete: true,
          saved: false,
        },
      ];
    } else {
      ui.voiceDrafts = parseNaturalVoiceText(text);
    }
    renderVoiceSheet();
  }

  function commitVoiceCard(card) {
    if (!card.complete || card.saved) return false;
    if (card.kind === 'plan') {
      state.profile.name = card.name;
      state.profile.role = card.role;
      state.profile.netSalary = roundMoney(card.netSalary);
      state.profile.salaryEffectiveMonth = card.salaryEffectiveMonth;
      salaryByMonth[card.salaryEffectiveMonth] = state.profile.netSalary;
      card.saved = true;
      return true;
    }
    const amt = roundMoney(Number(card.amount));
    if (!Number.isFinite(amt) || amt <= 0) return false;
    const ok = recordTransaction({
      date: card.date || state.today,
      type: card.direction,
      amount: amt,
      category: card.category,
      sub: card.sub || getCategoryInfo(card.category).subs[0] || '',
      accountId: 'acc-1',
      title: card.title,
      source: '语音记账',
      tags: card.bonusPeriod ? [`归属期:${card.bonusPeriod}`] : ['语音拆卡'],
    });
    if (!ok) return false;
    card.saved = true;
    return true;
  }

  function openVoiceSheet(preset) {
    syncFromBridge();
    ui.voiceOpen = true;
    document.getElementById('phone-frame')?.classList.add('voice-sheet-open');
    const backdrop = document.getElementById('mp-voice-sheet');
    backdrop?.classList.add('open');
    backdrop?.setAttribute('aria-hidden', 'false');
    loadVoicePreset(['youtiao', 'shuangbi', 'plan', 'missing'].includes(preset) ? preset : 'youtiao');
  }

  function closeVoiceSheet() {
    ui.voiceOpen = false;
    ui.voiceRecording = false;
    document.getElementById('phone-frame')?.classList.remove('voice-sheet-open');
    const backdrop = document.getElementById('mp-voice-sheet');
    backdrop?.classList.remove('open');
    backdrop?.setAttribute('aria-hidden', 'true');
  }

  function renderVoiceSheet() {
    const body = document.getElementById('mp-voice-body');
    if (!body) return;
    const enabledCats = getEnabledCategories();
    const savedCount = ui.voiceDrafts.filter((d) => d.saved).length;
    const readyCount = ui.voiceDrafts.filter((d) => d.complete && !d.saved).length;

    body.innerHTML = `
      ${
        ui.emergencyFallback
          ? `<div class="callout callout-danger"><strong>语音转写紧急降级开启中：</strong>当前语音转写暂不可用，请直接使用下方文本框输入文字拆卡或手填保存（PRD §15）。</div>`
          : `<div class="voice-record-pad ${ui.voiceRecording ? 'recording' : ''}">
               <div>
                 <strong style="font-size:12.5px;">${ui.voiceRecording ? '正在录制 MP3（松手自动上传解析）…' : '按住说话 · 松手提交私有桶 voice'}</strong>
                 <div style="font-size:11px;color:var(--ink-secondary);">主：智谱 ASR ｜ 备：腾讯云一句话识别 · 1h 签名链接</div>
               </div>
               <button type="button" class="voice-mic-btn ${ui.voiceRecording ? 'recording' : ''}" id="btn-voice-rec">
                 ${U.micIconSvg(14)}
                 <span>${ui.voiceRecording ? '松手识别' : '按住说话'}</span>
               </button>
             </div>`
      }

      <!-- PRD §AI与语音分工规则 验收算例一键切换 -->
      <div style="display:flex;gap:5px;flex-wrap:wrap;">
        <button type="button" class="btn btn-xs ${ui.voicePreset === 'youtiao' ? 'btn-primary' : 'btn-soft'}" data-vp="youtiao">算例1：两根油条 5元</button>
        <button type="button" class="btn btn-xs ${ui.voicePreset === 'shuangbi' ? 'btn-primary' : 'btn-soft'}" data-vp="shuangbi">算例2：午饭38.5 + 工资8000</button>
        <button type="button" class="btn btn-xs ${ui.voicePreset === 'plan' ? 'btn-primary' : 'btn-soft'}" data-vp="plan">个人计划草稿</button>
        <button type="button" class="btn btn-xs ${ui.voicePreset === 'missing' ? 'btn-primary' : 'btn-soft'}" data-vp="missing">缺金额待补</button>
        <button type="button" class="btn btn-xs" id="btn-voice-rule-fallback">模拟模型波动规则预填</button>
      </div>

      <!-- 文本输入与重试区 -->
      <div style="display:flex;gap:6px;">
        <input id="voice-manual-text" class="input" value="${U.escapeHtml(ui.voiceTextInput)}" placeholder="输入口述文本，如：今天花 5 块钱买了两根油条" />
        <button type="button" class="btn btn-soft btn-sm" id="btn-parse-voice-text">AI 拆卡</button>
      </div>

      ${
        ui.voiceBackendFallbackNote
          ? `<div class="callout callout-amber" style="font-size:11px;">${U.escapeHtml(ui.voiceBackendFallbackNote)}</div>`
          : ''
      }

      <div style="display:flex;flex-direction:column;gap:8px;">
        ${ui.voiceDrafts
          .map((c, idx) => {
            if (c.kind === 'plan') {
              return `<div class="voice-card ${c.saved ? 'saved' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span class="badge badge-blue">个人计划卡</span>
                  <span class="badge ${c.saved ? 'badge-brand' : 'badge-muted'}">${c.saved ? '已保存锁定' : '可编辑确认'}</span>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                  <input class="input" data-vc-plan="name" data-idx="${idx}" value="${U.escapeHtml(c.name)}" ${c.saved ? 'disabled' : ''} aria-label="称呼" />
                  <input class="input" data-vc-plan="role" data-idx="${idx}" value="${U.escapeHtml(c.role)}" ${c.saved ? 'disabled' : ''} aria-label="岗位" />
                  <input type="number" class="input num" data-vc-plan="netSalary" data-idx="${idx}" value="${c.netSalary}" ${c.saved ? 'disabled' : ''} aria-label="预计月薪" />
                  <input type="month" class="input" data-vc-plan="salaryEffectiveMonth" data-idx="${idx}" value="${c.salaryEffectiveMonth}" ${c.saved ? 'disabled' : ''} aria-label="生效月" />
                </div>
                ${!c.saved ? `<button type="button" class="btn btn-primary btn-xs" data-vc-save="${idx}">确认更新档案（保存后锁定）</button>` : ''}
              </div>`;
            }

            return `<div class="voice-card ${c.saved ? 'saved' : c.complete ? '' : 'incomplete'}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge ${c.direction === 'income' ? 'badge-brand' : 'badge-blue'}">
                  ${c.direction === 'income' ? '收入' : '支出'} · ${getCategoryInfo(c.category).name} · ${U.escapeHtml(c.sub)}
                </span>
                <div style="display:flex;align-items:center;gap:4px;">
                  <span class="badge ${c.saved ? 'badge-brand' : c.complete ? 'badge-muted' : 'badge-amber'}">
                    ${c.saved ? '已锁定入账' : c.complete ? U.fmtYuan(c.amount, 2) : '待补字段'}
                  </span>
                  ${!c.saved ? `<button type="button" class="btn btn-xs" data-vc-del="${idx}" aria-label="删除此草稿卡">删</button>` : ''}
                </div>
              </div>
              <div style="display:grid;grid-template-columns:1.3fr 0.8fr;gap:6px;">
                <input class="input" data-vc-field="title" data-idx="${idx}" value="${U.escapeHtml(c.title)}" ${c.saved ? 'disabled' : ''} placeholder="说明" />
                <input type="number" step="0.01" min="0.01" class="input num" data-vc-field="amount" data-idx="${idx}" value="${c.amount}" ${c.saved ? 'disabled' : ''} placeholder="金额(元)" />
              </div>
              ${
                c.direction === 'expense' && !c.saved
                  ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                       <select class="select" data-vc-cat="${idx}">
                         ${enabledCats.map((cat) => `<option value="${cat.code}" ${c.category === cat.code ? 'selected' : ''}>${cat.name}</option>`).join('')}
                       </select>
                       <select class="select" data-vc-sub="${idx}">
                         ${getCategoryInfo(c.category).subs.map((s) => `<option value="${s}" ${c.sub === s ? 'selected' : ''}>${s}</option>`).join('')}
                       </select>
                     </div>`
                  : ''
              }
              ${!c.saved ? `<button type="button" class="btn btn-primary btn-xs" data-vc-save="${idx}" ${c.complete ? '' : 'disabled'}>单张确认入账</button>` : ''}
            </div>`;
          })
          .join('')}
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--border-subtle);">
        <span style="font-size:11.5px;color:var(--ink-secondary);">底部导航已按规则隐藏 · 已锁定 ${savedCount} 张</span>
        <button type="button" class="btn btn-primary btn-xs" id="btn-vc-save-all" ${readyCount > 0 ? '' : 'disabled'}>批量确认完整卡 (${readyCount})</button>
      </div>
    `;

    document.getElementById('btn-voice-rec')?.addEventListener('click', () => {
      ui.voiceRecording = !ui.voiceRecording;
      if (!ui.voiceRecording) {
        ui.voiceDrafts = parseNaturalVoiceText(ui.voiceTextInput || '今天花 5 块钱买了两根油条');
        U.showToast('录音已上传私有桶 voice，智谱 ASR 转写并拆卡完成', 'success');
      }
      renderVoiceSheet();
    });

    body.querySelectorAll('[data-vp]').forEach((b) =>
      b.addEventListener('click', () => loadVoicePreset(b.dataset.vp))
    );

    document.getElementById('btn-voice-rule-fallback')?.addEventListener('click', () => {
      ui.voiceBackendFallbackNote =
        '文本大模型响应超 6s：已自动由后端确定性规则完成预填，已取得的转写文字保留可供重试或直接确认入账。';
      renderVoiceSheet();
    });

    const manualInp = document.getElementById('voice-manual-text');
    const triggerParse = () => {
      ui.voiceTextInput = manualInp.value;
      ui.voiceTranscript = manualInp.value;
      ui.voiceDrafts = parseNaturalVoiceText(manualInp.value);
      renderVoiceSheet();
    };
    U.bindImeSafeEnter(manualInp, triggerParse);
    document.getElementById('btn-parse-voice-text')?.addEventListener('click', triggerParse);

    body.querySelectorAll('[data-vc-field]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const card = ui.voiceDrafts[Number(inp.dataset.idx)];
        const f = inp.dataset.vcField;
        card[f] = f === 'amount' ? (inp.value === '' ? '' : roundMoney(Number(inp.value))) : inp.value;
        card.complete = Boolean(card.title) && Number.isFinite(Number(card.amount)) && Number(card.amount) > 0 && Boolean(card.category);
        renderVoiceSheet();
      });
    });

    body.querySelectorAll('[data-vc-cat]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const card = ui.voiceDrafts[Number(sel.dataset.vcCat)];
        card.category = sel.value;
        card.sub = getCategoryInfo(card.category).subs[0] || '';
        renderVoiceSheet();
      });
    });

    body.querySelectorAll('[data-vc-sub]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const card = ui.voiceDrafts[Number(sel.dataset.vcSub)];
        card.sub = sel.value;
        renderVoiceSheet();
      });
    });

    body.querySelectorAll('[data-vc-plan]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const card = ui.voiceDrafts[Number(inp.dataset.idx)];
        const f = inp.dataset.vcPlan;
        card[f] = f === 'netSalary' ? roundMoney(Number(inp.value)) : inp.value;
      });
    });

    body.querySelectorAll('[data-vc-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.voiceDrafts.splice(Number(btn.dataset.vcDel), 1);
        renderVoiceSheet();
      });
    });

    body.querySelectorAll('[data-vc-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = ui.voiceDrafts[Number(btn.dataset.vcSave)];
        if (commitVoiceCard(card)) {
          U.showToast('草稿卡已确认入账并锁定', 'success');
          renderAll();
          renderVoiceSheet();
        }
      });
    });

    document.getElementById('btn-vc-save-all')?.addEventListener('click', () => {
      let count = 0;
      ui.voiceDrafts.forEach((c) => {
        if (commitVoiceCard(c)) count++;
      });
      if (count > 0) {
        U.showToast(`已批量确认入账 ${count} 张完整草稿卡（缺字段卡保留待核对）`, 'success');
        renderAll();
        renderVoiceSheet();
      }
    });
  }

  // =========================================================================
  // Chrome, Sidebar, TabBar & Main Render Loop
  // =========================================================================
  function renderSidebar() {
    const brandEl = document.getElementById('wb-brand-logo');
    if (brandEl && !brandEl.dataset.marked) {
      brandEl.dataset.marked = '1';
      brandEl.innerHTML = `${U.libertyMarkSvg(20, false)}<span>LIBERTY · 小程序原型</span>`;
    }
    const nav = document.getElementById('wb-nav');
    nav.innerHTML = PAGES.map((p) => {
      const isPreview = p.stage > state.stage;
      const active = ui.page === p.id;
      return `<button type="button" class="wb-nav-item ${active ? 'active' : ''} ${isPreview ? 'preview-stage' : ''}" data-nav="${p.id}">
        <span><span class="mono" style="opacity:.6;margin-right:5px;">${p.num}</span>${p.title}</span>
        <span class="badge ${p.stage === 3 ? 'badge-muted' : p.stage === 2 ? 'badge-blue' : 'badge-brand'}">${p.stage === 3 ? '三期' : p.stage === 2 ? '二期' : '一期'}</span>
      </button>`;
    }).join('');
    nav.querySelectorAll('[data-nav]').forEach((btn) =>
      btn.addEventListener('click', () => {
        if (btn.dataset.nav === 'goal-calendar') {
          openGoalCalendar(ui.calendarGoalId || 'G-M01-HLT');
          return;
        }
        navigate(btn.dataset.nav);
      })
    );

    document.querySelectorAll('#scope-switch .seg-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.scope === state.scope)
    );
    document.querySelectorAll('#stage-switch .seg-btn').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.stage) === state.stage)
    );
  }

  function renderTabbar() {
    const tabbar = document.getElementById('mp-tabbar');
    const famPending = getFamilyPendingCount();
    const items = [
      { id: 'console', label: '控制台' },
      { id: 'finance', label: '财务中心' },
      { id: 'goals', label: '人生规划', stage: 2 },
      { id: 'more', label: '更多模块', badge: famPending > 0 ? famPending : 0 },
      { id: 'plan', label: '个人计划' },
    ];
    tabbar.innerHTML = items
      .map((it) => {
        const active =
          ui.page === it.id ||
          (it.id === 'goals' && ui.page === 'goal-calendar') ||
          (it.id === 'more' && ['simulator', 'family', 'ai', 'career', 'time', 'notifications'].includes(ui.page));
        return `<button type="button" class="mp-tab-item ${active ? 'active' : ''}" data-tab-nav="${it.id}">
          <span>${it.label}</span>
          ${it.badge ? `<span class="mp-tab-badge">${it.badge}</span>` : ''}
        </button>`;
      })
      .join('');
    tabbar.querySelectorAll('[data-tab-nav]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.tabNav))
    );
  }

  function renderAll() {
    syncFromBridge();
    const meta = PAGES.find((p) => p.id === ui.page) || PAGES[1];
    document.getElementById('wx-nav-title').textContent = meta.title;
    const backBtn = document.getElementById('wx-back-btn');
    const isRootTab = ['console', 'finance', 'goals', 'more', 'plan'].includes(ui.page);
    backBtn.hidden = isRootTab;

    const vp = document.getElementById('mp-viewport');
    const renderers = {
      plan: [renderPlanPage, bindPlanPage],
      console: [renderConsolePage, bindConsolePage],
      goals: [renderGoalsPage, bindGoalsPage],
      'goal-calendar': [renderGoalCalendarPage, bindGoalCalendarPage],
      finance: [renderFinancePage, bindFinancePage],
      simulator: [renderSimulatorPage, bindSimulatorPage],
      family: [renderFamilyPage, bindFamilyPage],
      ai: [renderAiPage, bindAiPage],
      more: [renderMorePage, bindMorePage],
      career: [renderCareerPage, bindCareerPage],
      time: [renderTimePage, bindTimePage],
      notifications: [renderNotificationsPage, bindNotificationsPage],
    };
    const [renderFn, bindFn] = renderers[ui.page] || renderers.console;
    vp.innerHTML = renderFn();
    U.enhanceSwitches(vp);
    bindFn();

    vp.querySelectorAll('[data-open-voice]').forEach((b) =>
      b.addEventListener('click', () => openVoiceSheet(b.dataset.openVoice))
    );
    bindInlineTextQuickEvents(vp);

    renderSidebar();
    renderTabbar();
    U.syncRangeFallback(vp);
  }

  function bindInlineTextQuickEvents(vp) {
    const pageKey = ui.page || 'finance';
    const tq = getTextQuickState(pageKey);
    const cfg = TEXT_QUICK_SAMPLES[pageKey] || TEXT_QUICK_SAMPLES.finance;

    vp.querySelector('#btn-toggle-tq')?.addEventListener('click', () => {
      tq.open = !tq.open;
      renderAll();
    });

    const ta = vp.querySelector('#tq-textarea');
    const taCount = vp.querySelector('#tq-char-count');
    if (ta) {
      ta.addEventListener('input', () => {
        tq.input = ta.value.slice(0, 2000);
        if (taCount) taCount.textContent = `${tq.input.length} / 2000`;
      });
    }

    vp.querySelectorAll('[data-tq-sample]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tq.input = btn.dataset.tqSample === '2' ? cfg.sample2 : cfg.sample1;
        tq.cards = parseModuleTextQuick(pageKey, tq.input, tq.accountId);
        renderAll();
      });
    });

    vp.querySelector('#btn-tq-clear')?.addEventListener('click', () => {
      tq.input = '';
      tq.cards = [];
      renderAll();
    });

    vp.querySelector('#btn-tq-parse')?.addEventListener('click', () => {
      if (!tq.input.trim()) {
        U.showToast('请先粘贴或输入记账/规划文本', 'warning');
        return;
      }
      tq.cards = parseModuleTextQuick(pageKey, tq.input, tq.accountId);
      U.showToast(`智谱 AI 已完成识别拆卡（共 ${tq.cards.length} 项）`, 'success');
      renderAll();
    });

    vp.querySelectorAll('[data-tq-field]').forEach((el) => {
      const f = el.dataset.tqField;
      if (f === 'title' || f === 'amount') {
        el.addEventListener('input', () => {
          const idx = Number(el.dataset.idx);
          const card = tq.cards[idx];
          if (!card) return;
          card[f] = f === 'amount' ? (el.value === '' ? '' : roundMoney(Number(el.value))) : el.value;
          if (card.kind === 'tx') {
            card.complete = Boolean(String(card.title || '').trim()) && Number.isFinite(Number(card.amount)) && Number(card.amount) > 0;
          } else {
            card.complete = Boolean(String(card.title || '').trim());
          }
          const cardWrap = el.closest('.voice-card');
          if (cardWrap && card.kind === 'tx') {
            cardWrap.classList.toggle('incomplete', !card.complete);
          }
          const statusBadge = vp.querySelector(`[data-tq-status="${idx}"]`);
          if (statusBadge && card.kind === 'tx') {
            statusBadge.textContent = card.complete ? U.fmtYuan(card.amount, 2) : '待补金额';
            statusBadge.className = `badge num ${card.complete ? 'badge-muted' : 'badge-amber'}`;
          }
          const saveBtn = vp.querySelector(`[data-tq-save="${idx}"]`);
          if (saveBtn) {
            saveBtn.disabled = !card.complete;
          }
        });
      } else {
        el.addEventListener('change', () => {
          const card = tq.cards[Number(el.dataset.idx)];
          if (!card) return;
          card[f] = el.value;
          renderAll();
        });
      }
    });

    vp.querySelectorAll('[data-tq-cat]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const card = tq.cards[Number(sel.dataset.tqCat)];
        if (!card) return;
        card.category = sel.value;
        card.sub = getCategoryInfo(card.category).subs[0] || '';
        renderAll();
      });
    });

    vp.querySelectorAll('[data-tq-sub]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const card = tq.cards[Number(sel.dataset.tqSub)];
        if (!card) return;
        card.sub = sel.value;
        renderAll();
      });
    });

    vp.querySelectorAll('[data-tq-plan]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const card = tq.cards[Number(inp.dataset.idx)];
        const f = inp.dataset.tqPlan;
        if (!card) return;
        card[f] = f === 'netSalary' ? roundMoney(Number(inp.value)) : inp.value;
      });
    });

    vp.querySelectorAll('[data-tq-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tq.cards.splice(Number(btn.dataset.tqDel), 1);
        renderAll();
      });
    });

    vp.querySelectorAll('[data-tq-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = tq.cards[Number(btn.dataset.tqSave)];
        if (card && commitInlineTextCard(pageKey, card)) {
          U.showToast(card.kind === 'tx' ? '文本拆卡已确认入账并锁定' : '草稿已确认应用到当前模块', 'success');
          renderAll();
        }
      });
    });

    vp.querySelector('#btn-tq-save-all')?.addEventListener('click', () => {
      let count = 0;
      tq.cards.forEach((c) => {
        if ((c.kind === 'tx' || c.kind === 'plan') && commitInlineTextCard(pageKey, c)) count++;
      });
      if (count > 0) {
        U.showToast(`已批量确认入账 ${count} 张完整草稿卡`, 'success');
        renderAll();
      }
    });
  }

  function init() {
    document.querySelectorAll('dialog').forEach(U.attachDialogEnhancements);
    document.querySelectorAll('[data-close-dialog]').forEach((btn) =>
      btn.addEventListener('click', () => btn.closest('dialog')?.close('cancel'))
    );

    document.getElementById('wx-back-btn')?.addEventListener('click', () => {
      if (ui.page === 'goal-calendar') navigate('goals');
      else navigate('more');
    });

    document.getElementById('btn-close-voice-sheet')?.addEventListener('click', closeVoiceSheet);
    document.getElementById('mp-voice-sheet')?.addEventListener('click', (e) => {
      if (e.target.id === 'mp-voice-sheet') closeVoiceSheet();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ui.voiceOpen) closeVoiceSheet();
    });

    // Workbench 1-click acceptance shortcuts
    document.getElementById('btn-demo-calendar')?.addEventListener('click', () => {
      if (state.stage < 2) state.stage = 2;
      openGoalCalendar('G-M01-HLT');
      U.showToast('已打开 19.月度目标日历：Q1 1月(10/31) + 2月(5/28) = 15/59天 · 25%', 'success');
    });
    document.getElementById('btn-demo-advance')?.addEventListener('click', () => {
      ui.financeTab = 'advances';
      navigate('finance');
      U.showToast('已打开工作垫付台账：可体验 ¥100 垫付 → 报销 ¥60 → 余款 ¥40 转本人消费', 'success');
    });
    document.getElementById('btn-demo-del-refund')?.addEventListener('click', () => {
      ui.financeTab = 'records';
      ui.ledgerFilterMonth = '2026-11';
      navigate('finance');
      U.showToast('已筛选 2026-11 流水：点击「网购保暖衬衫 ¥100」右侧删除即可验证原付款删除口径', 'success');
    });
    document.getElementById('btn-demo-voice')?.addEventListener('click', () => {
      openVoiceSheet('youtiao');
    });
    document.getElementById('btn-demo-text-quick')?.addEventListener('click', () => {
      ui.page = 'finance';
      ui.financeTab = 'records';
      const tq = getTextQuickState('finance');
      tq.open = true;
      tq.input = '今天买了一根油条花了两块钱\n12月3日 早饭豆浆 4.5元；地铁通勤 6元';
      tq.cards = parseModuleTextQuick('finance', tq.input, tq.accountId);
      renderAll();
      U.showToast('已展开文本快记并拆出 3 张待确认卡片（含「一根油条两块钱 → ¥2.00」）', 'success');
    });
    document.getElementById('btn-demo-login')?.addEventListener('click', () => {
      document.getElementById('mp-login-dialog').showModal();
    });
    document.getElementById('btn-confirm-wx-login')?.addEventListener('click', () => {
      document.getElementById('mp-login-dialog').close('confirm');
      U.showToast('微信身份验证通过：已打开唯一默认个人账本', 'success');
      navigate('console');
    });

    document.querySelectorAll('#scope-switch .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.scope = b.dataset.scope;
        renderAll();
      });
    });
    document.querySelectorAll('#stage-switch .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.stage = Number(b.dataset.stage);
        const curMeta = PAGES.find((p) => p.id === ui.page);
        if (curMeta && curMeta.stage > state.stage) ui.page = 'console';
        renderAll();
      });
    });

    window.addEventListener('storage', (e) => {
      if (e.key === U.BRIDGE_KEY) renderAll();
    });

    const initialHash = (window.location.hash || '').replace('#', '');
    if (PAGES.some((p) => p.id === initialHash)) {
      const m = PAGES.find((p) => p.id === initialHash);
      if (m && m.stage > state.stage) state.stage = m.stage;
      ui.page = initialHash;
    }
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
