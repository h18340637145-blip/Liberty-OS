/* ==========================================================================
   LIBERTY OS — WeChat Mini Program Interactive Prototype Logic (PRD §1–10)
   ========================================================================== */

(function () {
  const U = window.LibertyUtils;
  const D = window.LibertyData;

  const state = JSON.parse(JSON.stringify(D.INITIAL_MP_STATE));
  const currentMonth = state.today.slice(0, 7);
  const budgetMonths = Array.from({ length: 12 }, (_, index) => currentMonth.slice(0, 5) + String(index + 1).padStart(2, '0'));
  const budgetRatios = () => Object.fromEntries(state.buckets.map((bucket) => [bucket.code, bucket.ratio]));
  const monthlyBudgets = Object.fromEntries(budgetMonths.map((month) => [month, budgetRatios()]));
  const salaryByMonth = { [budgetMonths[0]]: state.profile.netSalary };
  let nextTransactionId = Math.max(...state.transactions.map((item) => Number(item.id.slice(3)))) + 1;
  const ui = {
    page: 'console',
    financeTab: 'accounts',
    budgetMonth: currentMonth,
    careerTab: '运行中',
    notifyFilter: '全部',
    sim: {
      salary: 18900,
      extraAnnual: 24000,
      monthlyExpense: 6655,
      years: 5,
      oneOffs: [{ id: 'O-1', year: 2, amount: 30000, name: '家庭应急医疗/探亲储备' }],
    },
    voiceDrafts: [],
    voiceSamples: {},
    voiceTranscript: '',
    voiceDegraded: false,
    voiceRecording: false,
    voicePreset: 'default',
    importRows: [],
  };

  const PAGES = [
    { id: 'plan', num: '01', title: '登录与个人计划', short: '计划', stage: 1 },
    { id: 'console', num: '02', title: '人生控制台', short: '控制台', stage: 1 },
    { id: 'goals', num: '03', title: '人生规划中心', short: '规划', stage: 2 },
    { id: 'finance', num: '04', title: '财务管理中心', short: '财务', stage: 1 },
    { id: 'simulator', num: '05', title: '情景模拟器', short: '模拟', stage: 2 },
    { id: 'family', num: '06', title: '家庭共同规划', short: '家庭', stage: 2 },
    { id: 'career', num: '07', title: '职业与个人事业', short: '事业', stage: 3 },
    { id: 'time', num: '08', title: '健康与时间管理', short: '时间', stage: 3 },
    { id: 'ai', num: '09', title: 'Liberty AI 助手', short: 'AI', stage: 2 },
    { id: 'notifications', num: '10', title: '预警与通知中心', short: '通知', stage: 3 },
    { id: 'more', num: '++', title: '全部模块入口', short: '更多', stage: 1, hiddenInNav: true },
  ];

  // Computed metrics strictly aligned with PRD formulas
  function getPersonalSavings() {
    return state.accounts
      .filter((a) => a.includeInSavings && !a.pendingInitial)
      .reduce((sum, a) => sum + a.balance, 0);
  }

  function getRunwayReserve() {
    if (state.scope === 'family') return state.family.familySavingsDemo;
    return state.accounts
      .filter((a) => a.includeInRunway && !a.pendingInitial)
      .reduce((sum, a) => sum + a.balance, 0);
  }

  function salaryForMonth(month) {
    const effectiveMonth = Object.keys(salaryByMonth).filter((key) => key <= month).sort().at(-1);
    return salaryByMonth[effectiveMonth] ?? 0;
  }

  function getBucketStats(month, annualDraft = false) {
    const sal = salaryForMonth(month);
    const ratios = annualDraft ? budgetRatios() : monthlyBudgets[month];
    let expensePct = 0;
    let savingsPct = 0;
    const rows = state.buckets.map((b) => {
      const ratio = ratios?.[b.code] ?? 0;
      const amount = roundMoney(sal * ratio / 100);
      if (b.isSavings) savingsPct += ratio;
      else expensePct += ratio;
      const annualRollover = budgetMonths.reduce((sum, key) => {
        const monthRatio = annualDraft ? ratio : (monthlyBudgets[key]?.[b.code] ?? 0);
        return sum + roundMoney(salaryForMonth(key) * monthRatio / 100);
      }, 0);
      return { ...b, ratio, amount, annualRollover: roundMoney(annualRollover) };
    });
    const totalPct = Number((expensePct + savingsPct).toFixed(2));
    const expenseBudget = roundMoney(rows.filter((row) => !row.isSavings).reduce((sum, row) => sum + row.amount, 0));
    const savingsTarget = rows.find((row) => row.isSavings).amount;
    const unallocated = roundMoney(sal - expenseBudget - savingsTarget);
    return { rows, expensePct, savingsPct, totalPct, expenseBudget, savingsTarget, unallocated };
  }

  function roundMoney(amount) {
    return Math.round(amount * 100) / 100;
  }

  function getItemizedExpenses(month) {
    return roundMoney(state.transactions
      .filter((item) => item.scope === 'personal' && item.type === 'expense' && item.budgetMonth === month)
      .reduce((sum, item) => sum + item.amount, 0));
  }

  function findTransaction(sourceKey) {
    return state.transactions.find((item) => item.sourceKey === sourceKey);
  }

  function recordTransaction(transaction, { reflectedInBalance = false, reduceLumpSum = false } = {}) {
    if (transaction.sourceKey && findTransaction(transaction.sourceKey)) return false;
    const account = state.accounts.find((item) => item.id === transaction.accountId);
    const { amount } = transaction;
    if (!account || !Number.isFinite(amount) || amount <= 0) return false;
    if (reduceLumpSum && state.monthlyLumpSum.residual < amount) return false;

    state.transactions.unshift({
      id: 'TX-' + nextTransactionId++,
      scope: 'personal',
      budgetMonth: transaction.date.slice(0, 7),
      bucket: transaction.type === 'income' ? 'income' : getCategoryInfo(transaction.category).bucket,
      ...transaction,
    });
    if (!reflectedInBalance) account.balance = roundMoney(account.balance + (transaction.type === 'income' ? amount : -amount));
    if (reduceLumpSum) state.monthlyLumpSum.residual = roundMoney(state.monthlyLumpSum.residual - amount);
    return true;
  }

  function getAge(birthday) {
    if (!birthday) return '待补录';
    const b = new Date(birthday);
    const now = new Date('2026-11-26');
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
    return age + ' 周岁';
  }

  function getCategoryInfo(code) {
    return D.EXPENSE_CATEGORIES.find((c) => c.code === code) || { name: code, bucket: 'essential', subs: [] };
  }

  function getEnabledCategories() {
    return D.EXPENSE_CATEGORIES.filter((c) => c.active !== false);
  }

  // Automatic monthly necessary living baseline = Essential bucket monthly budget + amortized periodic necessary costs
  function getAutoNecessaryCost(month) {
    if (state.scope === 'family') return 5400;
    const stats = getBucketStats(month || currentMonth);
    const essentialAmt = stats.rows.find((r) => r.code === 'essential')?.amount || 0;
    return Math.max(100, roundMoney(essentialAmt + (state.profile.annualInsuranceAmortized || 0)));
  }

  function getUnreadCount() {
    return state.notifications.filter((n) => !n.read).length;
  }

  // Zhipu GLM real-time classification & conflict hint engine (matches latest 10-category PRD §4)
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
          ? `描述含商业保费属性，建议改选「保险 → ${targetSub}」（归入「保障与防风险」全年滚存考核，勿计入普通门诊医疗）`
          : `识别为商业保费支出，归入「保险 → ${targetSub}」并按全年滚存额度考核`,
      };
    }
    if (/买书|买资料|学习资料|技术专栏/.test(t)) {
      return {
        status: 'ambiguous',
        cat: 'learning',
        sub: '学习工具',
        reason: '请核对分类：请确认属于职业进阶投入（个人提升 → 学习工具）还是日常休闲阅读（生活与娱乐 → 数字内容）',
      };
    }
    if (/GPT|Gemini|云服务器|服务器|域名|SaaS/i.test(t)) {
      const sub = /服务器/.test(t) ? '服务器' : /域名/.test(t) ? '域名' : 'SaaS 与工具';
      return {
        status: 'clear',
        cat: 'startup',
        sub,
        reason: `创业与开发工具投入归入「个人创业 → ${sub}」（可勾选订阅并关联个人项目）`,
      };
    }
    if (/午饭|晚餐|外卖|买菜|聚餐|咖啡/.test(t)) {
      return {
        status: 'clear',
        cat: 'dining',
        sub: '日常用餐',
        reason: '日常餐饮支出，建议归入「餐饮 → 日常用餐」',
      };
    }
    if (/游戏|Steam|充值/i.test(t)) {
      return {
        status: 'clear',
        cat: 'lifestyle',
        sub: '游戏',
        reason: '游戏单列子类，归入「生活与娱乐 → 游戏」独立子预算',
      };
    }
    return null;
  }

  // Modal helpers
  function openModal(title, bodyHtml, footHtml) {
    const dlg = document.getElementById('mp-modal-dialog');
    document.getElementById('mp-modal-title').textContent = title;
    document.getElementById('mp-modal-body').innerHTML = bodyHtml;
    document.getElementById('mp-modal-foot').innerHTML = footHtml || '<button type="button" class="btn btn-primary" data-close-dialog>知道了</button>';
    U.attachDialogEnhancements(dlg);
    dlg.querySelectorAll('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => dlg.close('cancel')));
    dlg.showModal();
    return dlg;
  }

  // Navigation & Top/Bottom chrome
  function navigate(pageId) {
    const meta = PAGES.find((p) => p.id === pageId) || PAGES[1];
    if (meta.stage > state.stage) {
      U.showToast(`「${meta.title}」将在第 ${meta.stage} 阶段开放，可在左侧切换交付阶段预览`, 'warn');
      return;
    }
    ui.page = meta.id;
    window.location.hash = meta.id;
    renderAll();
    document.getElementById('mp-viewport').scrollTop = 0;
  }

  function renderSidebar() {
    const nav = document.getElementById('wb-nav');
    nav.innerHTML = PAGES.filter((p) => !p.hiddenInNav)
      .map((p) => {
        const locked = p.stage > state.stage;
        const active = ui.page === p.id;
        return `<button type="button" class="wb-nav-item ${active ? 'active' : ''} ${locked ? 'locked' : ''}" data-nav="${p.id}">
          <span><span class="mono" style="opacity:.6;margin-right:6px;">${p.num}</span>${p.title}</span>
          <span class="badge ${locked ? 'badge-muted' : 'badge-brand'}">P${p.stage}</span>
        </button>`;
      })
      .join('');
    nav.querySelectorAll('[data-nav]').forEach((btn) => btn.addEventListener('click', () => navigate(btn.dataset.nav)));

    document.querySelectorAll('#scope-switch .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.scope === state.scope));
    document.querySelectorAll('#stage-switch .seg-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.stage) === state.stage));
  }

  function renderTabbar() {
    const tabbar = document.getElementById('mp-tabbar');
    const unread = getUnreadCount();
    const items = [
      { id: 'console', label: '控制台' },
      { id: 'finance', label: '财务中心' },
      { id: 'goals', label: '人生规划', stage: 2 },
      { id: 'more', label: '更多模块', badge: unread > 0 ? unread : 0 },
      { id: 'plan', label: '个人计划' },
    ];
    tabbar.innerHTML = items
      .map((it) => {
        const active =
          ui.page === it.id ||
          (it.id === 'more' && ['simulator', 'family', 'career', 'time', 'ai', 'notifications'].includes(ui.page));
        const locked = it.stage && it.stage > state.stage;
        return `<button type="button" class="mp-tab-item ${active ? 'active' : ''}" data-tab-nav="${it.id}" style="${locked ? 'opacity:.45' : ''}">
          <span>${it.label}</span>
          ${it.badge ? `<span class="mp-tab-badge">${it.badge}</span>` : ''}
        </button>`;
      })
      .join('');
    tabbar.querySelectorAll('[data-tab-nav]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.tabNav)));
  }

  function voiceEntryHtml(moduleLabel, presetKey) {
    return `<button type="button" class="voice-bar" data-open-voice="${presetKey || 'console'}">
      <div class="voice-bar-main">
        <span class="voice-icon-wrap" aria-hidden="true">
          <img src="../images/voice/yuyin.png" alt="" width="18" height="18" />
        </span>
        <div>
          <strong style="font-size:13px;">语音录入 · ${moduleLabel}</strong>
          <small>Gemini 语音识别转写 → 智谱拆卡 → 人工核对入账</small>
        </div>
      </div>
      <span class="badge badge-brand">按住说</span>
    </button>`;
  }

  // =========================================================================
  // PAGE 1: 首次登录、个人详情与个人计划 (PRD §1)
  // =========================================================================
  function renderPlanPage() {
    const stats = getBucketStats(currentMonth, true);
    const isOver = stats.totalPct > 100;
    return `
      ${voiceEntryHtml('个人计划草稿', 'plan')}
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">首次使用快捷入口</h2>
          <span class="badge badge-brand">微信已登录</span>
        </div>
        <p class="mp-card-sub">首次微信登录已自动建默认账本，资料与预算均可稍后补录；不引入微信支付。</p>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;">
          <button type="button" class="btn btn-primary btn-sm" data-goto-fin="records">记一笔</button>
          <button type="button" class="btn btn-soft btn-sm" data-goto-fin="import">导入账单</button>
          <button type="button" class="btn btn-sm" id="btn-trigger-login-card">登录说明</button>
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">个人信息与工作收入</h2>
          <span class="badge badge-muted">${getAge(state.profile.birthday)}</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="field">
            <label for="pf-name">姓名</label>
            <input id="pf-name" class="input" value="${U.escapeHtml(state.profile.name)}" />
          </div>
          <div class="field">
            <label for="pf-birth">出生日期</label>
            <input id="pf-birth" type="date" class="input" max="2026-11-26" value="${state.profile.birthday}" />
          </div>
        </div>
        <div class="field">
          <label for="pf-role">当前岗位（职业中心自动引用）</label>
          <input id="pf-role" class="input" value="${U.escapeHtml(state.profile.role)}" />
        </div>
        <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:8px;">
          <div class="field">
            <label for="pf-salary">预计月到手工资（税后）</label>
            <input id="pf-salary" type="number" min="0" step="100" class="input num" value="${state.profile.netSalary}" />
          </div>
          <div class="field">
            <label for="pf-eff">工资生效月份</label>
            <input id="pf-eff" type="month" class="input" value="${state.profile.salaryEffectiveMonth}" />
          </div>
        </div>
        <button type="button" class="btn btn-sm" id="btn-save-salary">保存个人档案与生效月薪</button>
        <div class="callout" style="font-size:11.5px;">
          • 当前账本已纳入储蓄合计：<strong class="num">${U.fmtYuan(getPersonalSavings())}</strong>（发薪日不凭计划工资自动加余额，以实际入账为准）<br />
          • 经济安全周期自动按当月「基础必要生活」预算额与周期必要订阅月摊值测算，暂无需手动填写必要生活成本。
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">2026 年度 5 大预算桶比例</h2>
            <p class="mp-card-sub">支持「改比例算金额」与「填目标金额反算两位小数比例」</p>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;background:var(--bg-canvas);padding:8px;border-radius:10px;">
          <div><div class="kpi-label">月支出预算</div><div class="num" style="font-weight:700;font-size:13.5px;">${U.fmtYuan(stats.expenseBudget)}</div></div>
          <div><div class="kpi-label">月储蓄目标</div><div class="num" style="font-weight:700;font-size:13.5px;color:var(--brand);">${U.fmtYuan(stats.savingsTarget)}</div></div>
          <div><div class="kpi-label">未分配结余</div><div class="num" style="font-weight:700;font-size:13.5px;color:${isOver ? 'var(--accent-danger)' : 'var(--ink-primary)'};">${U.fmtYuan(stats.unallocated)}</div></div>
        </div>
        ${isOver ? `<div class="callout callout-danger">当前 5 桶比例合计 ${stats.totalPct}%，超过 100%，请调整后再保存或应用。</div>` : ''}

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
                  <input type="number" step="10" min="0" class="num" data-bucket-amt="${b.code}" value="${b.amount}" aria-label="${b.name}月目标金额" />
                </div>
              </div>
            </div>`
          )
          .join('')}

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-soft btn-sm" id="btn-alloc-savings" style="flex:1;">剩余比例配给储蓄目标</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-apply-year" style="flex:1;" ${isOver ? 'disabled' : ''}>应用到全年…</button>
        </div>
      </div>
    `;
  }

  function bindPlanPage() {
    document.querySelector('[data-goto-fin="records"]')?.addEventListener('click', () => {
      ui.financeTab = 'records';
      navigate('finance');
    });
    document.querySelector('[data-goto-fin="import"]')?.addEventListener('click', () => {
      ui.financeTab = 'import';
      navigate('finance');
    });
    document.getElementById('btn-trigger-login-card')?.addEventListener('click', () => {
      document.getElementById('mp-login-dialog').showModal();
    });

    document.getElementById('pf-name')?.addEventListener('change', (e) => {
      state.profile.name = e.target.value;
    });
    document.getElementById('pf-birth')?.addEventListener('change', (e) => {
      state.profile.birthday = e.target.value;
      renderAll();
    });
    document.getElementById('pf-role')?.addEventListener('change', (e) => {
      state.profile.role = e.target.value;
    });
    document.getElementById('btn-save-salary')?.addEventListener('click', () => {
      const salaryInput = document.getElementById('pf-salary');
      const month = document.getElementById('pf-eff').value;
      if (salaryInput.value === '' || !Number.isFinite(salaryInput.valueAsNumber) || salaryInput.valueAsNumber < 0 || !month) {
        U.showToast('请填写非负的工资金额及生效月份', 'warn');
        return;
      }
      state.profile.netSalary = roundMoney(salaryInput.valueAsNumber);
      state.profile.salaryEffectiveMonth = month;
      salaryByMonth[month] = state.profile.netSalary;
      U.showToast('预计月到手工资已更新，生效月及之后预算已重算', 'success');
      renderAll();
    });

    document.querySelectorAll('[data-bucket-ratio]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const code = e.target.dataset.bucketRatio;
        const val = Math.max(0, Math.min(100, Number(e.target.value || 0)));
        const bucket = state.buckets.find((b) => b.code === code);
        if (bucket) bucket.ratio = Number(val.toFixed(2));
        renderAll();
      });
    });

    document.querySelectorAll('[data-bucket-amt]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const code = e.target.dataset.bucketAmt;
        const amt = Math.max(0, Number(e.target.value || 0));
        const sal = salaryForMonth(currentMonth);
        if (sal <= 0) {
          U.showToast('请先填写预计月到手工资再反算比例', 'warn');
          return;
        }
        const bucket = state.buckets.find((b) => b.code === code);
        if (bucket) bucket.ratio = Number(((amt / sal) * 100).toFixed(2));
        U.showToast(`已按 ${U.fmtYuan(amt)} 反算两位小数比例为 ${bucket.ratio}%`, 'success');
        renderAll();
      });
    });

    document.getElementById('btn-alloc-savings')?.addEventListener('click', () => {
      const others = state.buckets.filter((b) => !b.isSavings).reduce((s, b) => s + b.ratio, 0);
      const rem = Math.max(0, Number((100 - others).toFixed(2)));
      const sav = state.buckets.find((b) => b.isSavings);
      if (sav) sav.ratio = rem;
      U.showToast(`已将剩余比例 ${rem}% 分配给储蓄目标`, 'success');
      renderAll();
    });

    document.getElementById('btn-apply-year')?.addEventListener('click', () => {
      const upcomingMonths = budgetMonths.filter((month) => month >= currentMonth);
      openModal(
        '应用年度比例到 2026 年',
        `<div class="callout">确认后将覆盖所选月份已保存的预算比例。各月按当月生效的工资计算金额。</div>
         <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
           <input type="radio" name="applyScope" value="future" checked />
           <span>本月及后续月份（${upcomingMonths.join('、')}）</span>
         </label>
         <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
           <input type="radio" name="applyScope" value="all" />
           <span>全年 12 个月（含历史月份）</span>
         </label>`,
        `<button type="button" class="btn" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary" id="confirm-apply-year">确认应用</button>`
      );
      document.getElementById('confirm-apply-year')?.addEventListener('click', () => {
        const scope = document.querySelector('input[name="applyScope"]:checked')?.value;
        const months = scope === 'all' ? budgetMonths : upcomingMonths;
        months.forEach((month) => { monthlyBudgets[month] = budgetRatios(); });
        document.getElementById('mp-modal-dialog').close('confirm');
        ui.budgetMonth = currentMonth;
        ui.financeTab = 'budget';
        navigate('finance');
        U.showToast(`已应用到 ${months[0]} 至 ${months.at(-1)} 月度预算`, 'success');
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
    const salary = isFam ? state.family.familySalaryDemo : salaryForMonth(currentMonth);
    const estExpense = isFam ? 9800 : stats.expenseBudget;
    const estSurplus = salary - estExpense;
    const autoNecCost = getAutoNecessaryCost(currentMonth);
    const runway = (getRunwayReserve() / autoNecCost).toFixed(1);
    const lumpPending = !isFam && state.monthlyLumpSum.pendingCalibration && state.monthlyLumpSum.residual > 0;
    const pendingCount =
      (state.family.pendingApproval.status === 'pending' ? 1 : 0) +
      (state.family.pendingTransfer.status === 'pending' ? 1 : 0);

    return `
      ${
        state.activeAnnouncement
          ? `<div class="announcement-strip" role="status">
               <span class="badge badge-blue">公告</span>
               <span>${U.escapeHtml(state.activeAnnouncement.title)}</span>
             </div>`
          : ''
      }
      <div style="display:flex;align-items:center;justify-content:space-between;padding:0 2px;">
        <div>
          <div style="font-size:11px;color:var(--ink-tertiary);">${state.today} · ${isFam ? '家庭视图（含估算演示值）' : '个人默认账本'}</div>
          <div style="font-size:18px;font-weight:700;">LIBERTY 人生控制台</div>
        </div>
        <div style="display:flex;gap:6px;">
          ${
            state.stage >= 3
              ? `<button type="button" class="btn btn-sm" data-goto="notifications">通知 ${getUnreadCount()}</button>`
              : ''
          }
          ${
            state.stage >= 2
              ? `<button type="button" class="btn btn-soft btn-sm" id="btn-toggle-scope-inline">${isFam ? '切回个人' : '切换家庭'}</button>`
              : ''
          }
        </div>
      </div>

      ${voiceEntryHtml('跨模块语音录入', 'console')}

      ${
        lumpPending
          ? `<div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
               <div><strong>月底补录待校准账户</strong><br />${state.monthlyLumpSum.month} 尚有 ${U.fmtYuan(state.monthlyLumpSum.residual)} 未记补录额，请核对储蓄卡／现金真实余额</div>
               <button type="button" class="btn btn-primary btn-sm" id="btn-console-go-cal">去校准</button>
             </div>`
          : ''
      }

      ${
        state.stage >= 2 && pendingCount > 0 && state.family.status === 'active'
          ? `<div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
               <div><strong>家庭待办（${pendingCount}）</strong><br />共同改账申请与待确认收款待处理</div>
               <button type="button" class="btn btn-sm" data-goto="family">去处理</button>
             </div>`
          : ''
      }

      ${
        state.stage >= 2
          ? `<div class="mp-card" style="background:linear-gradient(135deg,#fff 0%,#edf5f1 100%);">
               <div class="mp-card-head">
                 <h2 class="mp-card-title">我的人生愿景</h2>
                 <button type="button" class="btn btn-sm" data-goto="goals">规划中心</button>
               </div>
               <div style="font-size:15px;font-weight:600;color:var(--brand);">“${U.escapeHtml(state.profile.vision)}”</div>
             </div>`
          : ''
      }

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">资源概览</h2>
          <span class="mp-card-sub">点选卡片查看取数依据</span>
        </div>
        <div class="kpi-grid">
          <button type="button" class="kpi-tile" data-kpi="savings">
            <span class="kpi-label">当前储蓄${isFam ? '（演示）' : ''}</span>
            <span class="kpi-val">${U.fmtYuan(savings)}</span>
            <span class="kpi-meta">${isFam ? '家庭汇总口径' : lumpPending ? '待校准补录 ' + U.fmtYuan(state.monthlyLumpSum.residual) : '1 个账户待补期初'}</span>
          </button>
          <button type="button" class="kpi-tile" data-kpi="surplus">
            <span class="kpi-label">预计月剩余</span>
            <span class="kpi-val" style="color:var(--brand);">${U.fmtYuan(estSurplus)}</span>
            <span class="kpi-meta">月薪 ${U.fmtYuan(salary)} − 花销 ${U.fmtYuan(estExpense)}</span>
          </button>
          <button type="button" class="kpi-tile" data-kpi="runway">
            <span class="kpi-label">经济安全周期</span>
            <span class="kpi-val">${runway} 个月</span>
            <span class="kpi-meta">自动基线 ${U.fmtYuan(autoNecCost)}/月</span>
          </button>
          <button type="button" class="kpi-tile" data-kpi="time">
            <span class="kpi-label">每周自主时间</span>
            <span class="kpi-val">${state.stage >= 3 ? state.timeHealth.weeklyHours.auto + ' h' : 'P3 开放'}</span>
            <span class="kpi-meta">${state.stage >= 3 ? '期望 30h · 差 4h' : '健康与时间模块'}</span>
          </button>
        </div>
      </div>

      ${
        state.stage >= 2
          ? `<div class="mp-card">
               <div class="mp-card-head">
                 <h2 class="mp-card-title">人生目标与本周行动</h2>
                 <button type="button" class="btn btn-sm" data-goto="goals">全部目标</button>
               </div>
               <div>
                 <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
                   <span>2026 期间新增储蓄目标</span>
                   <strong class="num">¥22,400 / ¥30,000</strong>
                 </div>
                 <div class="progress-track"><div class="progress-fill" style="width:74.7%"></div></div>
               </div>
               <div>
                 ${state.weeklyActions
                   .map(
                     (a) => `<div class="list-item">
                       <label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px;cursor:pointer;">
                         <input type="checkbox" data-act-toggle="${a.id}" ${a.done ? 'checked' : ''} style="margin-top:3px;" />
                         <span>
                           <span style="${a.done ? 'text-decoration:line-through;color:var(--ink-tertiary);' : ''}">${U.escapeHtml(a.title)}</span>
                           <small style="display:block;color:var(--ink-tertiary);font-size:11px;">${U.escapeHtml(a.goalPath)}</small>
                         </span>
                       </label>
                     </div>`
                   )
                   .join('')}
               </div>
             </div>`
          : ''
      }

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">快捷功能直达</h2>
          <span class="badge badge-muted">阶段 ${state.stage}</span>
        </div>
        <div class="module-grid-2">
          <button type="button" class="module-chip-btn" data-goto="finance"><strong>📒 财务中心</strong><span class="mp-card-sub">记账 / 5 桶预算 / 导入</span></button>
          <button type="button" class="module-chip-btn" data-goto="simulator"><strong>📈 情景模拟</strong><span class="mp-card-sub">1–10 年现金储备试算</span></button>
          <button type="button" class="module-chip-btn" data-goto="ai"><strong>✨ Liberty AI</strong><span class="mp-card-sub">7 天门槛月度复盘</span></button>
          <button type="button" class="module-chip-btn" data-goto="career"><strong>🚀 职业与事业</strong><span class="mp-card-sub">技能树与项目 ROI</span></button>
        </div>
      </div>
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
    document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.goto)));
    document.querySelectorAll('[data-act-toggle]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const act = state.weeklyActions.find((a) => a.id === cb.dataset.actToggle);
        if (act) act.done = cb.checked;
        renderAll();
      });
    });
    document.querySelectorAll('[data-kpi]').forEach((tile) => {
      tile.addEventListener('click', () => {
        const k = tile.dataset.kpi;
        const autoNec = getAutoNecessaryCost(currentMonth);
        const essentialAmt = getBucketStats(currentMonth).rows.find((r) => r.code === 'essential')?.amount || 0;
        const map = {
          savings: {
            title: '当前储蓄取数依据与待校准提示',
            body: `<p style="margin:0;font-size:13px;">汇总勾选「纳入储蓄统计」且已完成期初或余额校准的账户：招商银行储蓄卡 ${U.fmtYuan(state.accounts[0].balance)} + 日常现金钱包 ${U.fmtYuan(state.accounts[1].balance)} = <strong>${U.fmtYuan(getPersonalSavings())}</strong>。</p>
                   ${state.monthlyLumpSum.pendingCalibration && state.monthlyLumpSum.residual > 0 ? `<div class="callout callout-amber"><strong>待校准提醒：</strong>本月已登记月底补录余款 ${U.fmtYuan(state.monthlyLumpSum.residual)}（未自动扣减银行卡），建议前往财务中心执行余额校准。</div>` : ''}
                   <div class="callout">待补项：工商银行备用卡当前标记「待补期初」，建立基准前暂不计入总储蓄。</div>`,
            go: 'finance',
          },
          surplus: {
            title: '预计月剩余计算依据',
            body: `<p style="margin:0;font-size:13px;">预计月剩余 = 当月生效预计到手工资 − 4 个支出预算桶合计。<br />个人示例：¥11,000 − ¥6,655 = <strong>¥4,345</strong>（与储蓄目标 39.5% 对应）。</p>`,
            go: 'plan',
          },
          runway: {
            title: '经济安全周期自动测算依据',
            body: `<p style="margin:0;font-size:13px;">安全周期 = 可用流动储备 ÷ 自动生成的月必要生活基线（个人详情页无需额外手填）。<br />当前基线 = 当月「基础必要生活」预算 <strong>${U.fmtYuan(essentialAmt)}</strong> + 年缴必要保费月摊额 <strong>${U.fmtYuan(state.profile.annualInsuranceAmortized)}</strong> = <strong>${U.fmtYuan(autoNec)}/月</strong>。</p>`,
            go: 'finance',
          },
          time: {
            title: '每周自主时间依据',
            body: `<p style="margin:0;font-size:13px;">仅统计用户主动确认的实际自主时段（纯模板预填归入「待记录」），按每周 168 小时核对占比。</p>`,
            go: 'time',
          },
        };
        const info = map[k];
        openModal(
          info.title,
          info.body,
          `<button type="button" class="btn" data-close-dialog>关闭</button>
           <button type="button" class="btn btn-primary" id="kpi-jump-btn">前往对应模块</button>`
        );
        document.getElementById('kpi-jump-btn')?.addEventListener('click', () => {
          document.getElementById('mp-modal-dialog').close();
          if (info.go === 'finance') ui.financeTab = 'accounts';
          navigate(info.go);
        });
      });
    });
  }

  // =========================================================================
  // PAGE 3: 人生规划中心 (PRD §3)
  // =========================================================================
  function renderGoalsPage() {
    return `
      ${voiceEntryHtml('愿景与目标拆解', 'goals')}
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">储蓄目标两种取数口径演示</h2>
          <span class="badge badge-brand">防重汇总</span>
        </div>
        <p class="mp-card-sub">验证同人账户互转 ¥3,000 时，总储蓄存量与期间新增储蓄增量均为 ¥0。</p>
        <div class="kpi-grid">
          <div class="kpi-tile">
            <span class="kpi-label">总储蓄存量目标</span>
            <span class="kpi-val">${U.fmtYuan(getPersonalSavings())}</span>
            <span class="kpi-meta">目标 ¥200,000 · 进度 45%</span>
          </div>
          <div class="kpi-tile">
            <span class="kpi-label">2026 期间新增储蓄</span>
            <span class="kpi-val">¥22,400</span>
            <span class="kpi-meta">目标 ¥30,000 · 进度 74.7%</span>
          </div>
        </div>
        <button type="button" class="btn btn-soft btn-sm" id="btn-sim-self-transfer">模拟：本人招行卡 → 现金互转 ¥3,000</button>
      </div>

      ${state.goals
        .map(
          (g) => `<div class="mp-card">
            <div class="mp-card-head">
              <span class="badge badge-brand">${g.level} · ${g.domain}</span>
              <span class="mp-card-sub">截止 ${g.deadline}</span>
            </div>
            <strong style="font-size:14px;">${U.escapeHtml(g.title)}</strong>
            <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.round((g.current / g.target) * 100))}%"></div></div>
            <div style="font-size:11.5px;color:var(--ink-secondary);display:flex;justify-content:space-between;">
              <span>当前 ${U.fmtYuan(g.current)}</span><span>期望 ${U.fmtYuan(g.target)}</span>
            </div>
            ${(g.children || [])
              .map(
                (y) => `<div style="border-left:2px solid var(--brand-border);padding-left:10px;margin-top:4px;display:flex;flex-direction:column;gap:6px;">
                  <div style="font-size:12.5px;font-weight:600;">↳ ${y.level}：${U.escapeHtml(y.title)}</div>
                  ${(y.children || [])
                    .map(
                      (sub) => `<div style="font-size:11.5px;color:var(--ink-secondary);padding-left:10px;">
                        • ${sub.level}：${U.escapeHtml(sub.title)}（${U.fmtYuan(sub.current)} / ${U.fmtYuan(sub.target)}）
                      </div>`
                    )
                    .join('')}
                </div>`
              )
              .join('')}
          </div>`
        )
        .join('')}
    `;
  }

  function bindGoalsPage() {
    document.getElementById('btn-sim-self-transfer')?.addEventListener('click', () => {
      openModal(
        '同人账户互转 ¥3,000 校验结果',
        `<div class="callout callout-brand">
          <strong>两个已纳入储蓄统计账户互转 ¥3,000：</strong><br />
          • 总储蓄存量目标：一减一增，总额变化 <strong>¥0</strong><br />
          • 期间新增储蓄目标：同人互转净增量为 <strong>¥0</strong><br />
          • 家庭内部转入同样不推进本人年度个人收入目标
        </div>`
      );
    });
  }

  // =========================================================================
  // PAGE 4: 财务管理中心 (PRD §4)
  // =========================================================================
  function renderFinancePage() {
    const fTabs = [
      { id: 'accounts', label: '账户与校准' },
      { id: 'records', label: '记账与流水' },
      { id: 'budget', label: '预算与补录' },
      { id: 'import', label: '离线导入' },
      { id: 'refund', label: '退款与报销' },
      { id: 'settings', label: '导出与重置' },
    ];
    let panel = '';
    if (ui.financeTab === 'accounts') panel = renderFinanceAccounts();
    if (ui.financeTab === 'records') panel = renderFinanceRecords();
    if (ui.financeTab === 'budget') panel = renderFinanceBudget();
    if (ui.financeTab === 'import') panel = renderFinanceImport();
    if (ui.financeTab === 'refund') panel = renderFinanceRefund();
    if (ui.financeTab === 'settings') panel = renderFinanceSettings();

    return `
      ${voiceEntryHtml('语音记账', 'finance')}
      <div class="tabs-bar" role="tablist" id="finance-tablist" aria-label="财务中心功能切换">
        ${fTabs
          .map(
            (t) => `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${ui.financeTab === t.id}">${t.label}</button>`
          )
          .join('')}
      </div>
      ${panel}
    `;
  }

  function renderFinanceAccounts() {
    const autoNecCost = getAutoNecessaryCost(currentMonth);
    const essentialAmt = getBucketStats(currentMonth).rows.find((r) => r.code === 'essential')?.amount || 0;
    const runwayMonths = (getRunwayReserve() / autoNecCost).toFixed(1);
    const lumpPending = state.monthlyLumpSum.pendingCalibration && state.monthlyLumpSum.residual > 0;
    return `
      ${
        lumpPending
          ? `<div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
               <div>
                 <strong>月底补录待核对校准</strong><br />
                 ${state.monthlyLumpSum.month} 已登记未记补录余款 <strong>${U.fmtYuan(state.monthlyLumpSum.residual)}</strong>（未盲扣具体账户），请核对并校准常用卡／现金真实余额。
               </div>
               <button type="button" class="btn btn-primary btn-sm" id="btn-banner-calibrate">立即去校准</button>
             </div>`
          : ''
      }
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">资金账户（仅储蓄卡与现金）</h2>
            <p class="mp-card-sub">当前已纳入储蓄汇总：<strong class="num">${U.fmtYuan(getPersonalSavings())}</strong></p>
          </div>
          <span class="badge badge-muted">不接入微信支付</span>
        </div>
        ${state.accounts
          .map(
            (a) => `<div class="list-item">
              <div>
                <div style="font-size:13px;font-weight:600;">${U.escapeHtml(a.name)}
                  ${a.pendingInitial ? '<span class="badge badge-amber">待补期初</span>' : `<span class="badge badge-muted">${a.type}</span>`}
                </div>
                <div class="mp-card-sub">${a.pendingInitial ? '建立余额基准前暂不纳入储蓄汇总' : '最近校准：' + a.lastCalibrated}</div>
              </div>
              <div style="text-align:right;">
                <div class="num" style="font-weight:700;font-size:14px;">${a.pendingInitial ? '待补基准' : U.fmtYuan(a.balance)}</div>
                <button type="button" class="btn btn-sm" data-calibrate="${a.id}" style="margin-top:4px;">${a.pendingInitial ? '补期初/校准' : '余额校准'}</button>
              </div>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">经济安全周期（自动测算）</h2>
          <span class="badge badge-brand">${runwayMonths} 个月</span>
        </div>
        <div class="callout callout-brand" style="font-size:11.5px;">
          <strong>自动月必要生活基线：${U.fmtYuan(autoNecCost)}/月</strong>（无需手动填写必要生活成本）<br />
          构成：当月「基础必要生活」预算 <strong>${U.fmtYuan(essentialAmt)}</strong> ＋ 年缴必要保费 ¥1,200 按月摊销 <strong>${U.fmtYuan(state.profile.annualInsuranceAmortized)}</strong>。
        </div>
      </div>
    `;
  }

  function renderFinanceRecords() {
    const enabledCats = getEnabledCategories();
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">手动记一笔（智谱 AI 实时分类与纠错）</h2>
          <span class="badge badge-purple">10 大标准分类</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" data-fill-tx="云服务器续费|120|startup">例：云服务器续费</button>
          <button type="button" class="btn btn-sm" data-fill-tx="买学习资料|80|learning">例：买资料 80 元</button>
          <button type="button" class="btn btn-sm" data-fill-tx="父母百万医疗险续费|380|medical" data-demo-conflict>例：父母医疗险冲突纠错</button>
        </div>
        <div class="field">
          <label for="tx-title">支出说明／用途</label>
          <input id="tx-title" class="input" placeholder="如：午饭、父母百万医疗险续费、云服务器租费" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="field">
            <label for="tx-amount">金额（元）</label>
            <input id="tx-amount" type="number" min="0.01" step="0.01" class="input num" placeholder="0.00" />
          </div>
          <div class="field">
            <label for="tx-cat">记账细分类</label>
            <select id="tx-cat" class="select">
              <option value="">请选择类别</option>
              ${enabledCats.map((c) => `<option value="${c.code}">${c.name}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="tx-sub">子类</label>
            <select id="tx-sub" class="select"><option value="">请选择子类</option></select>
          </div>
          <div class="field">
            <label for="tx-account">支付账户</label>
            <select id="tx-account" class="select">
              ${state.accounts.map((account) => `<option value="${account.id}">${U.escapeHtml(account.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div id="ai-classify-hint"></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;">
            <input type="checkbox" id="tx-sub-flag" />
            <span>标记「订阅」</span>
          </label>
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-tx">确认入账</button>
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">近期流水明细（${state.transactions.length} 笔）</h2>
          <span class="mp-card-sub">仅记账统计</span>
        </div>
        ${state.transactions
          .map((tx) => {
            const c = getCategoryInfo(tx.category);
            return `<div class="list-item">
              <div>
                <div style="font-size:13px;font-weight:600;">${U.escapeHtml(tx.title)}</div>
                <div class="mp-card-sub">${tx.date} · ${tx.type === 'income' ? '收入' : c.name + ' → ' + tx.sub} · ${tx.source}</div>
                ${(tx.tags || []).map((tg) => `<span class="badge badge-muted" style="margin-top:3px;margin-right:4px;">${U.escapeHtml(tg)}</span>`).join('')}
              </div>
              <div class="num" style="font-weight:700;font-size:13.5px;color:${tx.type === 'income' ? 'var(--brand)' : 'var(--ink-primary)'};">
                ${tx.type === 'income' ? '＋' + U.fmtYuan(tx.amount) : '−' + U.fmtYuan(tx.amount)}
              </div>
            </div>`;
          })
          .join('')}
      </div>
    `;
  }

  function renderFinanceBudget() {
    const month = ui.budgetMonth;
    const stats = getBucketStats(month);
    const lump = state.monthlyLumpSum;
    const itemized = getItemizedExpenses(lump.month);
    const total = roundMoney(itemized + lump.residual);
    const isFullMode = lump.mode !== 'diff';
    const defaultInputVal = isFullMode ? total : lump.residual;
    const spentByBucket = { essential: 0, flexible: 0, protection: 0, growth: 0 };
    state.transactions
      .filter((t) => t.scope === 'personal' && t.type === 'expense')
      .forEach((t) => {
        const inPeriod = t.bucket === 'protection' ? t.budgetMonth.slice(0, 4) === month.slice(0, 4) : t.budgetMonth === month;
        if (inPeriod && t.bucket in spentByBucket) spentByBucket[t.bucket] += t.amount;
      });

    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">个人预算执行进度</h2>
          <select id="budget-view-month" class="select" aria-label="查看预算月份">
            ${budgetMonths.map((key) => `<option value="${key}" ${key === month ? 'selected' : ''}>${key}</option>`).join('')}
          </select>
        </div>
        ${monthlyBudgets[month] ? '' : '<div class="callout">本月预算待分配。可在个人计划中应用年度比例。</div>'}
        ${stats.rows
          .filter((r) => !r.isSavings)
          .map((r) => {
            const spent = spentByBucket[r.code] || 0;
            const denom = r.code === 'protection' ? r.annualRollover : r.amount;
            const pct = denom > 0 ? Math.min(100, Math.round((spent / denom) * 100)) : 0;
            return `<div style="display:flex;flex-direction:column;gap:4px;">
              <div style="display:flex;justify-content:space-between;font-size:12px;">
                <strong>${r.name} ${r.code === 'protection' ? '（按年滚存考核）' : ''}</strong>
                <span class="num">${U.fmtYuan(roundMoney(spent))} / ${U.fmtYuan(denom)}</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${spent > denom ? 'var(--accent-danger)' : r.color};"></div></div>
            </div>`;
          })
          .join('')}
        <div class="callout" style="font-size:11.5px;">${month} 储蓄目标 <strong>${U.fmtYuan(stats.savingsTarget)}</strong> · 月支出预算 ${U.fmtYuan(stats.expenseBudget)}</div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">月底预算补录 → 提示 → 账户校准</h2>
            <p class="mp-card-sub">月底实际花销多于日常已记录时补录，两种方式最终报表总花销一致</p>
          </div>
          <span class="badge ${lump.pendingCalibration && lump.residual > 0 ? 'badge-amber' : 'badge-brand'}">${lump.pendingCalibration && lump.residual > 0 ? '待校准账户' : lump.month}</span>
        </div>

        <fieldset class="lump-mode-fieldset">
          <legend>选择月底补录方式</legend>
          <div class="lump-mode-options">
            <label class="lump-mode-option" for="lump-mode-full">
              <input type="radio" id="lump-mode-full" name="lump-mode" value="full" ${isFullMode ? 'checked' : ''} />
              <span>
                <strong>月度全额补录</strong>
                <small style="display:block;color:var(--ink-tertiary);font-size:10.5px;">填月花销汇总（如 3000，自动折算未记 1000）</small>
              </span>
            </label>
            <label class="lump-mode-option" for="lump-mode-diff">
              <input type="radio" id="lump-mode-diff" name="lump-mode" value="diff" ${!isFullMode ? 'checked' : ''} />
              <span>
                <strong>差额补录</strong>
                <small style="display:block;color:var(--ink-tertiary);font-size:10.5px;">仅填漏记差额（如直接填 1000 累加在已记之上）</small>
              </span>
            </label>
          </div>
        </fieldset>

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;background:var(--bg-canvas);padding:8px;border-radius:8px;font-size:11.5px;">
          <div><div class="kpi-label">已逐笔记录</div><strong class="num" id="lump-prev-itemized">${U.fmtYuan(itemized)}</strong></div>
          <div><div class="kpi-label">${isFullMode ? '折算未记补录' : '本次补录差额'}</div><strong class="num" id="lump-prev-residual" style="color:var(--accent-amber);">${U.fmtYuan(lump.residual)}</strong></div>
          <div><div class="kpi-label">本月报表总花销</div><strong class="num" id="lump-prev-total" style="color:var(--brand);">${U.fmtYuan(total)}</strong></div>
        </div>

        <div style="display:flex;gap:8px;align-items:flex-end;">
          <div class="field" style="flex:1;">
            <label for="lump-amount-input" id="lump-amount-label">${isFullMode ? '输入本月实际全额花销（元，如 3000）' : '输入本月未记差额花销（元，如 1000）'}</label>
            <input id="lump-amount-input" type="number" min="0" step="0.01" class="input num" value="${defaultInputVal}" />
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-save-lump">保存月底补录</button>
        </div>

        <button type="button" class="btn btn-soft btn-sm" id="btn-demo-lump-deduct">演示：事后补记校准前餐费 ¥100（三选一防重冲减）</button>
      </div>
    `;
  }

  function renderFinanceImport() {
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">微信／支付宝离线账单导入</h2>
          <span class="badge badge-blue">CSV / XLSX</span>
        </div>
        <div class="callout callout-blue">
          <strong>小程序微信会话选文件引导：</strong><br />
          请先将解压后的账单文件发送至微信「文件传输助手」，再点击选择文件。（仅解析离线导出文件，不接入微信支付接口；临时文件 24 小时后自动销毁）
        </div>
        <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-primary btn-sm" id="btn-load-sample-import" style="flex:1;">加载脱敏样例账单</button>
        </div>
        ${
          ui.importRows.length
            ? `<div style="border-top:1px solid var(--border-subtle);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
                 <div style="font-size:12px;">已识别编码：<strong>UTF-8 (BOM)</strong> · 匹配模板 <code>wechat_offline v2.4</code></div>
                 ${ui.importRows
                   .map(
                     (r, idx) => `<div class="list-item">
                       <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;">
                         <input type="checkbox" data-imp-idx="${idx}" ${r.checked ? 'checked' : ''} ${r.disabled ? 'disabled' : ''} />
                         <span>
                           <strong>${U.escapeHtml(r.title)}</strong>（${U.fmtYuan(r.amount)}）
                           <small style="display:block;color:var(--ink-tertiary);">${r.date} · ${r.type === 'income' ? '收入' : '支出'} · ${getCategoryInfo(r.category).name} → ${r.sub} · ${r.statusNote}</small>
                         </span>
                       </label>
                       <span class="badge ${r.badgeClass}">${r.tag}</span>
                     </div>`
                   )
                   .join('')}
                 <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-import">确认勾选行入账</button>
               </div>`
            : ''
        }
      </div>
    `;
  }

  function renderFinanceRefund() {
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">跨月／跨年退款（PRD §4）</h2>
          <span class="badge ${state.refundDemoDone ? 'badge-brand' : 'badge-muted'}">${state.refundDemoDone ? '已演示入账' : '待演示'}</span>
        </div>
        <p class="mp-card-sub">示例：12 月买鞋 ¥500，次年 1 月原卡收到全额退款 → 1 月余额与现金流 ＋¥500，默认冲减上年 12 月鞋类支出并恢复原期预算 ¥500。</p>
        <button type="button" class="btn btn-soft btn-sm" id="btn-demo-refund" ${state.refundDemoDone ? 'disabled' : ''}>
          ${state.refundDemoDone ? '✓ 已登记跨月退款（1 月到账，冲减原消费月）' : '登记关联退款 ¥500（默认冲减原消费月）'}
        </button>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">垫付与报销</h2>
          <span class="badge badge-amber">单列现金流</span>
        </div>
        ${state.reimbursements
          .map((rb) => {
            const pending = rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount;
            return `<div style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="font-size:13px;">${U.escapeHtml(rb.title)}</strong>
                <span class="badge ${pending === 0 ? 'badge-brand' : 'badge-amber'}">${rb.status}</span>
              </div>
              <div style="font-size:12px;color:var(--ink-secondary);">
                原垫付 ${U.fmtYuan(rb.originalAmount)} · 已报销 ${U.fmtYuan(rb.reimbursedAmount)} · 已转自付 ${U.fmtYuan(rb.selfPaidAmount)} · <strong>待报销 ${U.fmtYuan(pending)}</strong>
              </div>
              <div class="callout" style="font-size:11.5px;">${rb.events.join('<br />')}</div>
              ${
                pending > 0
                  ? `<div style="display:flex;gap:8px;">
                       <button type="button" class="btn btn-primary btn-sm" data-rb-full="${rb.id}" style="flex:1;">全部报销 ¥${pending}</button>
                       <button type="button" class="btn btn-soft btn-sm" data-rb-self="${rb.id}" style="flex:1;">余款转为本人消费</button>
                     </div>`
                  : ''
              }
            </div>`;
          })
          .join('')}
      </div>
    `;
  }

  function renderFinanceSettings() {
    return `
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">个人账本导出与重置（第一阶段）</h2>
          <span class="badge badge-muted">幂等保护</span>
        </div>
        <p class="mp-card-sub">导出当前个人账本全期间、全部类别流水（CSV），仅包含本人有权查看的字段。</p>
        <button type="button" class="btn btn-soft" id="btn-export-csv">📥 导出全量流水（CSV）</button>
        <hr style="border:0;border-top:1px solid var(--border-subtle);width:100%;" />
        <p class="mp-card-sub">重置前将预览受影响私人流水数；共同账单、关联家庭转账与只读归档将严格保留。</p>
        <button type="button" class="btn btn-danger-soft" id="btn-reset-ledger">⚠️ 重置当前个人账本…</button>
      </div>
    `;
  }

  function bindFinancePage() {
    U.bindTablist(document.getElementById('finance-tablist'), (tabId) => {
      ui.financeTab = tabId;
      renderAll();
    });
    document.getElementById('budget-view-month')?.addEventListener('change', (event) => {
      ui.budgetMonth = event.target.value;
      renderAll();
      document.getElementById('budget-view-month')?.focus();
    });

    // Accounts & Calibration (supports anti-double-count gate with month-end supplement)
    function openAccountCalibrationModal(accountId) {
      const acc = state.accounts.find((a) => a.id === accountId) || state.accounts[0];
      if (!acc) return;
      const suggestedVal = acc.pendingInitial
        ? 2000
        : state.monthlyLumpSum.pendingCalibration && state.monthlyLumpSum.residual > 0 && acc.id === 'acc-1'
          ? roundMoney(acc.balance - state.monthlyLumpSum.residual)
          : acc.balance;

      openModal(
        `余额校准 · ${acc.name}`,
        `<div class="callout">
           当前账面余额：<strong>${acc.pendingInitial ? '待补期初' : U.fmtYuan(acc.balance)}</strong><br />
           校准差额默认仅修正账户余额基准，不重复计入月度支出报表。
         </div>
         <div class="field">
           <label for="cal-actual">输入当前真实余额（元）</label>
           <input id="cal-actual" type="number" step="0.01" class="input num" value="${suggestedVal}" autofocus />
         </div>
         <div id="cal-diff-preview" class="mp-card-sub"></div>
         <label style="display:flex;align-items:flex-start;gap:8px;font-size:12px;cursor:pointer;">
           <input type="checkbox" id="cal-include-uncat" style="margin-top:2px;" />
           <span>将校准差额同时计入当月未分类收支（若当月已有月底补录，系统将执行防重核对）</span>
         </label>`,
        `<button type="button" class="btn" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary" id="btn-confirm-cal">保存校准基准</button>`
      );

      const calInp = document.getElementById('cal-actual');
      const diffEl = document.getElementById('cal-diff-preview');
      const syncDiff = () => {
        if (acc.pendingInitial) {
          diffEl.textContent = '本次将直接确立建账期初与余额基准，解除「待补期初」状态。';
          return;
        }
        const diff = roundMoney(Number(calInp.value || 0) - acc.balance);
        diffEl.innerHTML = `实时校准差额：<strong class="num">${U.fmtSignedYuan(diff)}</strong>`;
      };
      syncDiff();
      calInp?.addEventListener('input', syncDiff);

      function applyCalibration(v, includeUncat) {
        const diff = acc.pendingInitial ? 0 : roundMoney(v - acc.balance);
        acc.balance = v;
        acc.pendingInitial = false;
        acc.lastCalibrated = U.nowTimestamp().slice(0, 16);
        state.monthlyLumpSum.pendingCalibration = false;
        const n0 = state.notifications.find((n) => n.id === 'N-0');
        if (n0) n0.read = true;
        if (includeUncat && diff < 0) {
          recordTransaction(
            {
              date: state.today,
              type: 'expense',
              amount: Math.abs(diff),
              category: 'lifestyle',
              sub: '兴趣体验',
              accountId: acc.id,
              title: '账户余额校准差额计入未分类',
              source: '手动记账',
              tags: ['校准差额入账'],
            },
            { reflectedInBalance: true }
          );
        }
        document.getElementById('mp-modal-dialog').close('confirm');
        U.showToast(`已完成 ${acc.name} 校准（新基准 ${U.fmtYuan(v)}），月底补录待校准状态已解除`, 'success');
        renderAll();
      }

      document.getElementById('btn-confirm-cal')?.addEventListener('click', () => {
        const v = roundMoney(Number(calInp.value || 0));
        const includeUncat = Boolean(document.getElementById('cal-include-uncat')?.checked);
        const diff = acc.pendingInitial ? 0 : roundMoney(v - acc.balance);
        if (includeUncat && diff < 0 && state.monthlyLumpSum.residual > 0) {
          openModal(
            '防重复统计核对（409 门控）',
            `<div class="callout callout-danger">
               <strong>检测到当月已存在月底补录余款 ${U.fmtYuan(state.monthlyLumpSum.residual)}！</strong><br />
               若再将本次校准差额（${U.fmtSignedYuan(diff)}）计入当月未分类支出，可能导致月度支出报表重复统计。建议仅更新账户校准基准。
             </div>`,
            `<button type="button" class="btn btn-primary btn-sm" id="btn-cal-only-base" autofocus>仅更新账户基准（推荐）</button>
             <button type="button" class="btn btn-danger-soft btn-sm" id="btn-cal-force-both">确认继续计入月报</button>`
          );
          document.getElementById('btn-cal-only-base')?.addEventListener('click', () => applyCalibration(v, false));
          document.getElementById('btn-cal-force-both')?.addEventListener('click', () => applyCalibration(v, true));
          return;
        }
        applyCalibration(v, includeUncat);
      });
    }

    document.getElementById('btn-banner-calibrate')?.addEventListener('click', () => openAccountCalibrationModal('acc-1'));
    document.querySelectorAll('[data-calibrate]').forEach((btn) => {
      btn.addEventListener('click', () => openAccountCalibrationModal(btn.dataset.calibrate));
    });

    // Records + AI Classification
    const txTitle = document.getElementById('tx-title');
    const txCat = document.getElementById('tx-cat');
    const txSub = document.getElementById('tx-sub');
    const hintBox = document.getElementById('ai-classify-hint');
    let allowPrefill = true;
    function setCategory(category, sub = '') {
      txCat.value = category;
      txSub.replaceChildren(
        new Option('请选择子类', ''),
        ...getCategoryInfo(txCat.value).subs.map((name) => new Option(name, name))
      );
      txSub.value = sub;
      if (txSub.selectedIndex < 0) txSub.value = '';
    }
    function updateAiHint(prefill = false) {
      let res = classifyExpenseText(txTitle.value, txCat.value, txSub.value);
      if (!res) {
        hintBox.innerHTML = '';
        if (prefill) setCategory('');
        return;
      }
      const available = Array.from(txCat.options).some((option) => option.value === res.cat);
      if (prefill) {
        if (available && res.status !== 'ambiguous') {
          setCategory(res.cat, res.sub);
          res = classifyExpenseText(txTitle.value, txCat.value, txSub.value);
        } else {
          setCategory('');
        }
      }
      const cls = res.status === 'conflict' ? 'callout-danger' : res.status === 'ambiguous' ? 'callout-amber' : 'callout-brand';
      const cInfo = getCategoryInfo(res.cat);
      hintBox.innerHTML = `<div class="callout ${cls}">
        <strong>智谱 AI 归类建议：${cInfo.name} → ${res.sub}</strong><br />${U.escapeHtml(res.reason)}
        ${available && res.status !== 'ambiguous' ? `<div style="margin-top:6px;"><button type="button" class="btn btn-primary btn-sm" id="btn-accept-ai-cat">一键采纳：${cInfo.name} → ${res.sub}</button></div>` : ''}
      </div>`;
      document.getElementById('btn-accept-ai-cat')?.addEventListener('click', () => {
        allowPrefill = false;
        setCategory(res.cat, res.sub);
        updateAiHint();
      });
    }
    txTitle?.addEventListener('input', () => updateAiHint(allowPrefill));
    txCat?.addEventListener('change', () => {
      allowPrefill = false;
      setCategory(txCat.value);
      updateAiHint();
    });
    txSub?.addEventListener('change', () => {
      allowPrefill = false;
      updateAiHint();
    });

    document.querySelectorAll('[data-fill-tx]').forEach((b) => {
      b.addEventListener('click', () => {
        const [title, amt, cat] = b.dataset.fillTx.split('|');
        txTitle.value = title;
        document.getElementById('tx-amount').value = amt;
        const firstSub = getCategoryInfo(cat).subs[0] || '';
        setCategory(cat, b.hasAttribute('data-demo-conflict') ? firstSub : '');
        allowPrefill = !b.hasAttribute('data-demo-conflict');
        updateAiHint(allowPrefill);
      });
    });

    document.getElementById('btn-add-tx')?.addEventListener('click', () => {
      const title = (txTitle.value || '').trim();
      const amount = roundMoney(document.getElementById('tx-amount').valueAsNumber);
      if (!title || !Number.isFinite(amount) || amount <= 0) {
        U.showToast('请填写完整的支出说明和大于 0 的金额', 'warn');
        return;
      }
      if (!txCat.value || !txSub.value) {
        U.showToast('请确认记账类别与子类', 'warn');
        return;
      }
      const isSub = document.getElementById('tx-sub-flag').checked;
      const tags = isSub ? ['订阅·月付'] : [];
      if (txCat.value === 'insurance') tags.push('保障对象：' + txSub.value);
      const recorded = recordTransaction({
        date: state.today,
        type: 'expense',
        amount,
        category: txCat.value,
        sub: txSub.value,
        accountId: document.getElementById('tx-account').value,
        title,
        source: '手动记账',
        tags,
      });
      if (!recorded) {
        U.showToast('请核对金额和支付账户后再入账', 'warn');
        return;
      }
      U.showToast(`已入账 ${title} −${U.fmtYuan(amount)}，并更新账户余额与预算桶`, 'success');
      renderAll();
    });

    // Month-end Supplement: Dual-mode (full / diff) -> Prompt -> Account Calibration
    const lump = state.monthlyLumpSum;
    const lumpInput = document.getElementById('lump-amount-input');
    document.querySelectorAll('input[name="lump-mode"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        lump.mode = e.target.value;
        renderAll();
      });
    });

    lumpInput?.addEventListener('input', () => {
      const val = Math.max(0, roundMoney(Number(lumpInput.value || 0)));
      const itemized = getItemizedExpenses(lump.month);
      const isFull = lump.mode !== 'diff';
      const nextRes = isFull ? Math.max(0, roundMoney(val - itemized)) : val;
      const nextTotal = roundMoney(itemized + nextRes);
      const resEl = document.getElementById('lump-prev-residual');
      const totEl = document.getElementById('lump-prev-total');
      if (resEl) resEl.textContent = U.fmtYuan(nextRes);
      if (totEl) totEl.textContent = U.fmtYuan(nextTotal);
    });

    document.getElementById('btn-save-lump')?.addEventListener('click', () => {
      const rawVal = roundMoney(Number(lumpInput.value));
      const itemized = getItemizedExpenses(lump.month);
      const isFull = lump.mode !== 'diff';
      if (!Number.isFinite(rawVal) || rawVal < 0) {
        U.showToast('请输入有效的非负金额', 'danger');
        return;
      }
      if (isFull && rawVal < itemized) {
        U.showToast(`月度全额花销不能低于本月已逐笔记录金额 ${U.fmtYuan(itemized)}`, 'danger');
        return;
      }
      if (!isFull && rawVal <= 0) {
        U.showToast('差额补录金额须大于 0 元', 'warn');
        return;
      }

      const nextResidual = isFull ? roundMoney(rawVal - itemized) : rawVal;
      const reportTotal = roundMoney(itemized + nextResidual);
      lump.inputAmount = rawVal;
      lump.residual = nextResidual;
      lump.pendingCalibration = nextResidual > 0;
      renderAll();

      if (nextResidual > 0) {
        openModal(
          '月底补录已生效 → 立即校准账户余额',
          `<div class="callout callout-brand">
             <strong>${isFull ? '月度全额补录' : '差额补录'}已保存！</strong><br />
             • 本月已逐笔记录：<strong>${U.fmtYuan(itemized)}</strong><br />
             • 本次未记补录额：<strong>${U.fmtYuan(nextResidual)}</strong><br />
             • 本月报表总花销：<strong>${U.fmtYuan(reportTotal)}</strong>
           </div>
           <div class="callout callout-amber">
             因月底补录未指定具体扣款卡，系统未自动倒扣任何储蓄卡／现金余额。请核对并校准常用账户真实余额，确保首页储蓄与安全周期准确。
           </div>`,
          `<button type="button" class="btn btn-sm" data-close-dialog>稍后处理</button>
           <button type="button" class="btn btn-primary btn-sm" id="btn-prompt-go-cal" autofocus>立即去校准账户</button>`
        );
        document.getElementById('btn-prompt-go-cal')?.addEventListener('click', () => {
          document.getElementById('mp-modal-dialog').close('confirm');
          ui.financeTab = 'accounts';
          renderAll();
          openAccountCalibrationModal('acc-1');
        });
      } else {
        U.showToast('月度全额与已逐笔支出一致，补录差额为 ¥0', 'success');
      }
    });

    document.getElementById('btn-demo-lump-deduct')?.addEventListener('click', () => {
      const sourceKey = 'lump-demo:' + lump.month;
      if (findTransaction(sourceKey)) {
        U.showToast('这笔示例餐费已入账，可在流水明细中核对', 'warn');
        return;
      }
      openModal(
        '补记校准前历史餐费 ¥100（三选一防重）',
        `<div class="callout callout-amber">
           检测到该笔消费发生于账户校准时点之前，且当月存在月底补录余款 <strong>${U.fmtYuan(lump.residual)}</strong>。请确认该笔消费的归属关系：
         </div>`,
        `<div style="display:flex;flex-direction:column;gap:6px;width:100%;">
           <button type="button" class="btn btn-primary btn-sm" id="opt-in-lump" ${lump.residual < 100 ? 'disabled' : ''} autofocus>1. 已包含在月底补录里（冲减补录余款 ¥100，不扣卡余额）</button>
           <button type="button" class="btn btn-soft btn-sm" id="opt-already-itemized">2. 已逐笔记录（取消本次重复保存）</button>
           <button type="button" class="btn btn-sm" id="opt-new-tx">3. 这是一笔新流水（正常累加月报并扣减账户）</button>
         </div>`
      );
      function saveDemoExpense(included) {
        const recorded = recordTransaction(
          {
            sourceKey,
            date: lump.month + '-19',
            type: 'expense',
            amount: 100,
            category: 'dining',
            sub: '日常用餐',
            accountId: 'acc-1',
            title: '补记历史餐费',
            source: '手动记账',
            tags: included ? ['冲减月底补录', '已反映在校准基准'] : [],
          },
          { reflectedInBalance: included, reduceLumpSum: included }
        );
        if (!recorded) return;
        document.getElementById('mp-modal-dialog').close();
        U.showToast(
          included
            ? '已保存 ¥100 餐费并等额冲减补录余款：月报总花销与银行卡余额均保持不变！'
            : '已按新流水保存 ¥100，同步更新月报总花销与账户余额',
          'success'
        );
        renderAll();
      }
      document.getElementById('opt-in-lump')?.addEventListener('click', () => saveDemoExpense(true));
      document.getElementById('opt-already-itemized')?.addEventListener('click', () => {
        document.getElementById('mp-modal-dialog').close('cancel');
        U.showToast('已放弃重复保存，账本保持不变', 'warn');
      });
      document.getElementById('opt-new-tx')?.addEventListener('click', () => saveDemoExpense(false));
    });

    document.getElementById('btn-load-sample-import')?.addEventListener('click', () => {
      ui.importRows = D.IMPORT_SAMPLE.map((row) => {
        const sourceKey = 'wechat_offline:' + row.externalId;
        const existing = findTransaction(sourceKey);
        const stage = !row.settled
          ? { tag: '未完成', badgeClass: 'badge-muted', statusNote: '仅已发生交易允许入账' }
          : existing
            ? { tag: '已导入', badgeClass: 'badge-amber', statusNote: `与 ${existing.id} 的交易单号一致` }
            : { tag: '可导入', badgeClass: 'badge-brand', statusNote: '账户：' + state.accounts.find((item) => item.id === row.accountId).name };
        const disabled = !row.settled || Boolean(existing);
        return { ...row, ...stage, sourceKey, disabled, checked: !disabled };
      });
      renderAll();
    });
    document.querySelectorAll('[data-imp-idx]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        ui.importRows[Number(checkbox.dataset.impIdx)].checked = checkbox.checked;
      });
    });
    document.getElementById('btn-confirm-import')?.addEventListener('click', () => {
      let saved = 0;
      ui.importRows.filter((row) => row.checked && !row.disabled).forEach((row) => {
        const { sourceKey, date, type, amount, category, sub, title, accountId } = row;
        if (recordTransaction({ sourceKey, date, type, amount, category, sub, title, accountId, source: '离线账单导入', tags: ['微信离线账单'] })) saved++;
      });
      if (saved === 0) {
        U.showToast('没有勾选可导入的新交易', 'warn');
        return;
      }
      const skipped = ui.importRows.length - saved;
      ui.importRows = [];
      ui.financeTab = 'records';
      renderAll();
      U.showToast(`导入完成：已导入 ${saved} 行，已跳过 ${skipped} 行`, 'success');
    });

    // Refund & Reimburse
    document.getElementById('btn-demo-refund')?.addEventListener('click', () => {
      state.refundDemoDone = true;
      state.accounts[0].balance += 500;
      U.showToast('已登记跨月退款 ＋¥500：1 月现金流增加，冲减原消费月鞋类预算 ¥500', 'success');
      renderAll();
    });

    document.querySelectorAll('[data-rb-full]').forEach((b) => {
      b.addEventListener('click', () => {
        const rb = state.reimbursements.find((r) => r.id === b.dataset.rbFull);
        const pending = rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount;
        rb.reimbursedAmount += pending;
        rb.status = '已报销';
        rb.events.push(`${state.today} 全部报销 ＋${U.fmtYuan(pending)}`);
        state.accounts[0].balance += pending;
        U.showToast(`已收回剩余报销款 ＋${U.fmtYuan(pending)}`, 'success');
        renderAll();
      });
    });

    document.querySelectorAll('[data-rb-self]').forEach((b) => {
      b.addEventListener('click', () => {
        const rb = state.reimbursements.find((r) => r.id === b.dataset.rbSelf);
        const pending = rb.originalAmount - rb.reimbursedAmount - rb.selfPaidAmount;
        rb.selfPaidAmount += pending;
        rb.status = '已结清（含自付）';
        rb.events.push(`${state.today} 转为本人消费 ${U.fmtYuan(pending)}（沿用原资金流出，新增现金流出 ¥0）`);
        U.showToast(`已将 ¥${pending} 转为本人消费计入当月分类预算`, 'success');
        renderAll();
      });
    });

    // Export & Reset
    document.getElementById('btn-export-csv')?.addEventListener('click', () => {
      const rows = [
        ['流水ID', '日期', '归属月', '方向', '金额(元)', '主类', '子类', '说明', '来源', '归属'],
        ...state.transactions.map((t) => [t.id, t.date, t.budgetMonth, t.type, t.amount, getCategoryInfo(t.category).name, t.sub, t.title, t.source, t.scope]),
      ];
      U.downloadCsv('liberty-personal-ledger-202611.csv', rows);
      U.showToast('已生成个人全量流水 CSV（小程序内可转发至文件传输助手）', 'success');
    });

    document.getElementById('btn-reset-ledger')?.addEventListener('click', () => {
      const privateCount = state.transactions.filter((t) => t.scope === 'personal').length;
      openModal(
        '确认重置当前个人账本？',
        `<div class="callout callout-danger">
          <strong>影响范围预览：</strong><br />
          • 将清除 <strong>${privateCount} 笔</strong>个人私人流水、期初与校准记录及私人导入去重键<br />
          • <strong>严格保留</strong>家庭共同账单、关联内部转账与只读归档
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;">
          <input type="checkbox" id="reset-clear-budgets" />
          <span>同时清除个人年度／月度预算比例（默认保留）</span>
        </label>`,
        `<button type="button" class="btn" data-close-dialog autofocus>取消</button>
         <button type="button" class="btn btn-danger" id="btn-confirm-reset">二次确认重置</button>`
      );
      document.getElementById('btn-confirm-reset')?.addEventListener('click', () => {
        const clearBudgets = document.getElementById('reset-clear-budgets').checked;
        state.transactions = state.transactions.filter((t) => t.scope !== 'personal');
        state.accounts.forEach((a) => {
          a.balance = 0;
          a.initial = null;
          a.lastCalibrated = null;
          a.pendingInitial = true;
        });
        state.monthlyLumpSum.residual = 0;
        state.monthlyLumpSum.inputAmount = 0;
        state.monthlyLumpSum.pendingCalibration = false;
        state.notifications = state.notifications.filter((item) => item.type !== '财务预警');
        ui.importRows = [];
        if (clearBudgets) {
          state.buckets.forEach((bucket) => { bucket.ratio = 0; });
          budgetMonths.forEach((month) => { delete monthlyBudgets[month]; });
        }
        document.getElementById('mp-modal-dialog').close('confirm');
        U.showToast(`个人账本已重置，个人预算已${clearBudgets ? '清除' : '保留'}`, 'warn');
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 5: 未来资产情景模拟器 (PRD §5)
  // =========================================================================
  function renderSimulatorPage() {
    const startCash = state.scope === 'family' ? 440000 : getPersonalSavings();
    const s = ui.sim;
    const points = [{ year: 0, balance: startCash, delta: 0 }];
    let cur = startCash;
    for (let y = 1; y <= s.years; y++) {
      const oneOffSum = s.oneOffs.filter((o) => Number(o.year) === y).reduce((acc, o) => acc + Number(o.amount || 0), 0);
      const delta = (s.salary - s.monthlyExpense) * 12 + s.extraAnnual - oneOffSum;
      cur += delta;
      points.push({ year: y, balance: cur, delta });
    }
    const maxVal = Math.max(100000, ...points.map((p) => p.balance));
    const minVal = Math.min(0, ...points.map((p) => p.balance));
    const range = Math.max(1, maxVal - minVal);
    const svgW = 320;
    const svgH = 145;
    const padX = 24;
    const padY = 16;
    const coords = points.map((p, i) => {
      const x = padX + (i / Math.max(1, s.years)) * (svgW - padX * 2);
      const y = svgH - padY - ((p.balance - minVal) / range) * (svgH - padY * 2);
      return { x, y, ...p };
    });
    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const endWan = (points[points.length - 1].balance / 10000).toFixed(2);

    return `
      ${voiceEntryHtml('语音调整情景参数', 'simulator')}
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">规划期末可用现金储备</h2>
            <p class="mp-card-sub">期初取${state.scope === 'family' ? '家庭演示储备 ¥440,000' : '个人可用现金储备 ' + U.fmtYuan(startCash)}</p>
          </div>
          <div class="num" style="font-size:20px;font-weight:700;color:${cur < 0 ? 'var(--accent-danger)' : 'var(--brand)'};">${endWan} 万</div>
        </div>
        <svg class="sim-chart" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="未来现金储备变化折线图">
          <polyline fill="none" stroke="#1d6b52" stroke-width="2.5" points="${polyline}" />
          ${coords
            .map(
              (c) => `<g>
                <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="${c.balance < 0 ? '#bd3b32' : '#1d6b52'}" />
                <text x="${c.x.toFixed(1)}" y="${svgH - 2}" text-anchor="middle" font-size="9" fill="#7d8983">Y${c.year}</text>
              </g>`
            )
            .join('')}
        </svg>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="btn-sim-unemp">模拟失业（工资=0）</button>
          <button type="button" class="btn btn-sm" id="btn-sim-2500">精确带入支出 ¥2,500</button>
          <button type="button" class="btn btn-soft btn-sm" id="btn-sim-reset">恢复初始参数</button>
        </div>
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">收支与年限假设</h2>
        <div class="field">
          <label for="sim-salary">月工资收入（0–40,000，步长 100）：<strong class="num">${U.fmtYuan(s.salary)}</strong></label>
          <input id="sim-salary" type="range" min="0" max="40000" step="100" value="${s.salary}" />
        </div>
        <div class="field">
          <label for="sim-extra">年度额外收入（0–200,000，步长 5,000）：<strong class="num">${U.fmtYuan(s.extraAnnual)}</strong></label>
          <input id="sim-extra" type="range" min="0" max="200000" step="5000" value="${s.extraAnnual}" />
        </div>
        <div class="field">
          <label for="sim-exp-range">月均总支出（滑块 0–30,000 步长 500，下方可精确手输）：</label>
          <input id="sim-exp-range" type="range" min="0" max="30000" step="500" value="${Math.min(30000, s.monthlyExpense)}" />
          <input id="sim-exp-exact" type="number" min="0" step="1" class="input num" value="${s.monthlyExpense}" aria-label="精确月均总支出" />
        </div>
        <div class="field">
          <label for="sim-years">规划年限（1–10 年）：<strong class="num">${s.years} 年</strong></label>
          <input id="sim-years" type="range" min="1" max="10" step="1" value="${s.years}" />
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">一次性意外／大额开支</h2>
          <button type="button" class="btn btn-soft btn-sm" id="btn-add-oneoff">＋ 添加</button>
        </div>
        ${
          s.oneOffs.length
            ? s.oneOffs
                .map(
                  (o) => `<div class="list-item">
                    <div style="font-size:12.5px;"><strong>第 ${o.year} 年</strong> · ${U.escapeHtml(o.name || '一次性开支')}</div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <strong class="num">−${U.fmtYuan(o.amount)}</strong>
                      <button type="button" class="btn btn-sm" data-rm-oneoff="${o.id}">删除</button>
                    </div>
                  </div>`
                )
                .join('')
            : '<p class="mp-card-sub">暂无一次性开支事件</p>'
        }
        <p class="mp-card-sub">注：试算基于输入的收支假设，不修改账本真实数据；支出和奖金税后金额待核实。</p>
      </div>
    `;
  }

  function bindSimulatorPage() {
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
      ui.sim.monthlyExpense = Math.max(0, Number(e.target.value || 0));
      renderAll();
    });
    document.getElementById('sim-years')?.addEventListener('input', (e) => {
      ui.sim.years = Number(e.target.value);
      renderAll();
    });
    document.getElementById('btn-sim-unemp')?.addEventListener('click', () => {
      ui.sim.salary = 0;
      U.showToast('已切换为工资收入中断（¥0）情景', 'warn');
      renderAll();
    });
    document.getElementById('btn-sim-2500')?.addEventListener('click', () => {
      ui.sim.monthlyExpense = 2500;
      U.showToast('已保留精确月均支出 ¥2,500（无需对齐 500 步长）', 'success');
      renderAll();
    });
    document.getElementById('btn-sim-reset')?.addEventListener('click', () => {
      ui.sim = { salary: 18900, extraAnnual: 24000, monthlyExpense: 6655, years: 5, oneOffs: [{ id: 'O-1', year: 2, amount: 30000, name: '家庭应急医疗/探亲储备' }] };
      renderAll();
    });
    document.getElementById('btn-add-oneoff')?.addEventListener('click', () => {
      ui.sim.oneOffs.push({ id: 'O-' + Date.now(), year: Math.min(3, ui.sim.years), amount: 50000, name: '家庭购车/装修预留' });
      renderAll();
    });
    document.querySelectorAll('[data-rm-oneoff]').forEach((b) => {
      b.addEventListener('click', () => {
        ui.sim.oneOffs = ui.sim.oneOffs.filter((o) => o.id !== b.dataset.rmOneoff);
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 6: 家庭共同规划 (PRD §6)
  // =========================================================================
  function renderFamilyPage() {
    const fam = state.family;
    const isArchived = fam.status === 'archived';
    return `
      ${voiceEntryHtml('愿望或家庭沟通事项', 'family')}
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">家庭成员（最多 2 人）</h2>
            <p class="mp-card-sub">${state.profile.name} & ${fam.partnerName} · ${fam.joinedMonth} 组家生效</p>
          </div>
          <span class="badge ${isArchived ? 'badge-amber' : 'badge-brand'}">${isArchived ? '已退出·只读归档' : '活跃中'}</span>
        </div>
        <div class="callout" style="font-size:11.5px;">
          家庭房租预算（自 ${fam.joinedMonth} 起生效）：<strong>${U.fmtYuan(fam.rentBudgetConfirmed)}/月</strong>（替代双方原个人房租预算，1–7 月历史留各自账本）
        </div>
        <div style="display:flex;gap:8px;">
          ${
            isArchived
              ? `<button type="button" class="btn btn-primary btn-sm" id="btn-fam-rejoin" style="flex:1;">原成员重新组家（恢复历史）</button>`
              : `<button type="button" class="btn btn-danger-soft btn-sm" id="btn-fam-exit" style="flex:1;">演示退出家庭（转只读归档）</button>`
          }
        </div>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">待确认收款（家庭内部转账）</h2>
          <span class="badge ${fam.pendingTransfer.status === 'confirmed' ? 'badge-brand' : 'badge-amber'}">${fam.pendingTransfer.status === 'confirmed' ? '已双侧确认' : fam.pendingTransfer.status === 'pending' ? '在途待确认' : '已关闭'}</span>
        </div>
        <p class="mp-card-sub">${fam.pendingTransfer.from} 转出 ${U.fmtYuan(fam.pendingTransfer.amount)}（${fam.pendingTransfer.linkedBill}）· 双方私人账户卡号互不可见，A 个人收入目标增量为 ¥0。</p>
        ${
          fam.pendingTransfer.status === 'pending' && !isArchived
            ? `<div style="display:flex;gap:8px;">
                 <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-transfer" style="flex:1;">选择招行卡确认收款</button>
                 <button type="button" class="btn btn-sm" id="btn-reject-transfer">退回核对</button>
               </div>`
            : ''
        }
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">共同账单改删申请（小程序内审批）</h2>
          <span class="badge ${fam.pendingApproval.status === 'approved' ? 'badge-brand' : fam.pendingApproval.status === 'voided' ? 'badge-muted' : 'badge-amber'}">
            ${fam.pendingApproval.status === 'pending' ? '待我审批' : fam.pendingApproval.status === 'approved' ? '已批准' : fam.pendingApproval.status === 'voided' ? '已作废（退出归档）' : '已拒绝'}
          </span>
        </div>
        <div style="font-size:12.5px;">
          ${fam.pendingApproval.proposer} 申请修改「${fam.pendingApproval.billTitle}」：
          <span class="num">${U.fmtYuan(fam.pendingApproval.oldAmount)} → <strong>${U.fmtYuan(fam.pendingApproval.newAmount)}</strong></span>
          <div class="mp-card-sub">原因：${fam.pendingApproval.reason}</div>
        </div>
        ${
          fam.pendingApproval.status === 'pending' && !isArchived
            ? `<div style="display:flex;gap:8px;">
                 <button type="button" class="btn btn-primary btn-sm" id="btn-approve-bill" style="flex:1;">批准变更</button>
                 <button type="button" class="btn btn-sm" id="btn-reject-bill">拒绝</button>
               </div>`
            : ''
        }
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">共同账单明细</h2>
          <span class="mp-card-sub">${isArchived ? '只读不可改删' : '仅计对外收支'}</span>
        </div>
        ${fam.jointBills
          .map(
            (b) => `<div class="list-item">
              <div>
                <div style="font-size:12.5px;font-weight:600;">${b.month} · ${b.payer} 支付 ${b.category}</div>
                <div class="mp-card-sub">${b.note}</div>
              </div>
              <strong class="num">${U.fmtYuan(b.amount)}</strong>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">愿望清单与每月沟通纪要</h2>
        ${fam.wishes
          .map(
            (w) => `<div class="list-item">
              <div style="font-size:12.5px;">${U.escapeHtml(w.title)} <span class="badge ${w.shared ? 'badge-blue' : 'badge-muted'}">${w.shared ? '已分享伴侣' : '仅本人可见'}</span></div>
              <button type="button" class="btn btn-sm" data-toggle-wish="${w.id}">${w.shared ? '撤回' : '分享'}</button>
            </div>`
          )
          .join('')}
        <div class="callout" style="font-size:11.5px;">
          <strong>2026-11 沟通共识：</strong>${fam.commLogs[0].consensus}<br />
          <strong>待讨论：</strong>${fam.commLogs[0].openTopic}
        </div>
      </div>
    `;
  }

  function bindFamilyPage() {
    document.getElementById('btn-confirm-transfer')?.addEventListener('click', () => {
      state.family.pendingTransfer.status = 'confirmed';
      state.accounts[0].balance += state.family.pendingTransfer.amount;
      U.showToast('已确认家庭内部转入 ＋¥2,000（个人收入目标增量为 ¥0，不产生真实微信支付划转）', 'success');
      renderAll();
    });
    document.getElementById('btn-reject-transfer')?.addEventListener('click', () => {
      U.showToast('已退回核对，对方已确认的转出流水保持保留', 'warn');
    });
    document.getElementById('btn-approve-bill')?.addEventListener('click', () => {
      state.family.pendingApproval.status = 'approved';
      state.family.jointBills[1].amount = state.family.pendingApproval.newAmount;
      U.showToast('已批准共同账单变更，相关余额与家庭报表已同步重算', 'success');
      renderAll();
    });
    document.getElementById('btn-reject-bill')?.addEventListener('click', () => {
      state.family.pendingApproval.status = 'rejected';
      U.showToast('已拒绝变更，继续按原账单 ¥360 统计', 'warn');
      renderAll();
    });
    document.getElementById('btn-fam-exit')?.addEventListener('click', () => {
      state.family.status = 'archived';
      if (state.family.pendingApproval.status === 'pending') state.family.pendingApproval.status = 'voided';
      if (state.family.pendingTransfer.status === 'pending') state.family.pendingTransfer.status = 'closed';
      U.showToast('已退出家庭：待审批单标「已作废」，历史共同账单进入只读归档', 'warn');
      renderAll();
    });
    document.getElementById('btn-fam-rejoin')?.addEventListener('click', () => {
      state.family.status = 'active';
      U.showToast('原两位成员重新组家成功：历史共同账单与汇总已恢复且仅计一次', 'success');
      renderAll();
    });
    document.querySelectorAll('[data-toggle-wish]').forEach((b) => {
      b.addEventListener('click', () => {
        const w = state.family.wishes.find((x) => x.id === b.dataset.toggleWish);
        if (w) w.shared = !w.shared;
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 7: 职业与个人事业中心 (PRD §7)
  // =========================================================================
  function renderCareerPage() {
    const statuses = ['构想中', '验证中', '运行中', '已暂停', '已归档'];
    const filtered = state.career.projects.filter((p) => p.status === ui.careerTab);
    const activeParallel = state.career.projects.filter((p) => p.status === '验证中' || p.status === '运行中').length;

    return `
      ${voiceEntryHtml('学习主题与项目工时', 'career')}
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">职业路线与技能树</h2>
          <span class="badge badge-blue">${state.career.transitionPeriod}</span>
        </div>
        <div class="mp-card-sub">当前岗位（引用个人详情）：<strong>${U.escapeHtml(state.profile.role)}</strong></div>
        <div class="mp-card-sub">目标方向：${U.escapeHtml(state.career.targetRole)}</div>
        ${state.career.skills
          .map(
            (sk) => `<div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;gap:8px;">
              <strong style="width:62px;">${sk.name}</strong>
              <div class="progress-track" style="flex:1;"><div class="progress-fill" style="width:${(sk.current / 5) * 100}%"></div></div>
              <span class="num" style="color:var(--ink-secondary);">Lv.${sk.current} → ${sk.target}</span>
            </div>`
          )
          .join('')}
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">五栏项目看板</h2>
          <span class="badge ${activeParallel >= state.career.wipLimit ? 'badge-amber' : 'badge-brand'}">并行 ${activeParallel}/${state.career.wipLimit}</span>
        </div>
        <div class="tabs-bar" role="tablist" id="career-tablist" aria-label="项目状态分栏">
          ${statuses
            .map(
              (st) => `<button type="button" role="tab" data-tab="${st}" aria-selected="${ui.careerTab === st}">${st}</button>`
            )
            .join('')}
        </div>
        ${
          filtered.length
            ? filtered
                .map((p) => {
                  const net = p.revenue - p.cost;
                  const roi = p.cost > 0 ? Math.round((net / p.cost) * 100) + '%' : '暂无成本基数';
                  const hourly = p.hours > 0 ? U.fmtYuan(Math.round(net / p.hours)) + '/时' : '待记录工时';
                  const stale = (p.status === '验证中' || p.status === '运行中') && p.lastActiveDays >= 30;
                  return `<div class="bucket-row">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <strong style="font-size:13px;">${U.escapeHtml(p.name)}</strong>
                      <span class="badge badge-muted">${p.status}</span>
                    </div>
                    <div class="mp-card-sub">假设：${U.escapeHtml(p.hypothesis)}</div>
                    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:11px;text-align:center;background:#fff;padding:6px;border-radius:6px;">
                      <div>成本 <strong class="num">${U.fmtYuan(p.cost)}</strong></div>
                      <div>收入 <strong class="num">${U.fmtYuan(p.revenue)}</strong></div>
                      <div>工时 <strong class="num">${p.hours}h</strong></div>
                      <div>净收益 <strong class="num" style="color:var(--brand);">${U.fmtYuan(net)}</strong></div>
                      <div>ROI <strong class="num">${roi}</strong></div>
                      <div>时薪 <strong class="num">${hourly}</strong></div>
                    </div>
                    ${stale ? `<div class="callout callout-amber" style="font-size:11px;">已连续 ${p.lastActiveDays} 天无新增工时或产出更新，请选择推进、暂停或归档。</div>` : ''}
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${p.status !== '运行中' ? `<button type="button" class="btn btn-soft btn-sm" data-move-prj="${p.id}|运行中">移入运行中</button>` : ''}
                      ${p.status !== '已暂停' ? `<button type="button" class="btn btn-sm" data-move-prj="${p.id}|已暂停">暂停</button>` : ''}
                      ${p.status !== '已归档' ? `<button type="button" class="btn btn-sm" data-move-prj="${p.id}|已归档">归档</button>` : ''}
                    </div>
                  </div>`;
                })
                .join('')
            : '<p class="mp-card-sub">当前分栏暂无项目</p>'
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
        const activeCount = state.career.projects.filter((p) => p.id !== id && (p.status === '验证中' || p.status === '运行中')).length;
        if ((nextStatus === '运行中' || nextStatus === '验证中') && activeCount >= state.career.wipLimit) {
          openModal(
            '触发并行项目上限提醒（默认 2 个）',
            `<div class="callout callout-amber">当前「验证中 + 运行中」已有 ${activeCount} 个并行项目。移入「${U.escapeHtml(prj.name)}」将达到第 3 个并行项目，请确认是否继续推进或先暂停一个项目。</div>`,
            `<button type="button" class="btn" data-close-dialog autofocus>先延后</button>
             <button type="button" class="btn btn-primary" id="force-move-prj">确认继续推进</button>`
          );
          document.getElementById('force-move-prj')?.addEventListener('click', () => {
            prj.status = nextStatus;
            ui.careerTab = nextStatus;
            document.getElementById('mp-modal-dialog').close();
            U.showToast(`已移入「${nextStatus}」`, 'success');
            renderAll();
          });
          return;
        }
        prj.status = nextStatus;
        ui.careerTab = nextStatus;
        U.showToast(`已将「${prj.name}」移动至「${nextStatus}」`, 'success');
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 8: 健康与时间管理 (PRD §8)
  // =========================================================================
  function renderTimePage() {
    const th = state.timeHealth;
    const w = th.weeklyHours;
    const items = th.templates[th.templateMode];
    const autoPct = ((w.auto / 168) * 100).toFixed(1);

    return `
      ${voiceEntryHtml('睡眠、运动与项目工时', 'time')}
      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">每周 168 小时分布</h2>
            <p class="mp-card-sub">已确认自主时间 <strong class="num">${w.auto}h（${autoPct}%）</strong> · 距 30h 差 ${Math.max(0, 30 - w.auto)}h</p>
          </div>
          <span class="badge badge-amber">健康：${th.healthTag}</span>
        </div>
        <div class="stacked-bar" aria-label="168 小时堆叠分布">
          <span style="width:${(w.sleep / 168) * 100}%;background:#4a6b8a;" title="睡眠"></span>
          <span style="width:${(w.work / 168) * 100}%;background:#8e7c68;" title="工作通勤"></span>
          <span style="width:${(w.family / 168) * 100}%;background:#c48a47;" title="家庭社交"></span>
          <span style="width:${(w.chores / 168) * 100}%;background:#a8aba6;" title="日常杂务"></span>
          <span style="width:${(w.auto / 168) * 100}%;background:#1d6b52;" title="自主时间"></span>
          <span style="width:${(w.unrecorded / 168) * 100}%;background:#dedbd2;" title="待记录"></span>
        </div>
        <div class="legend-grid">
          <div><span class="legend-dot" style="background:#4a6b8a"></span>睡眠 ${w.sleep}h</div>
          <div><span class="legend-dot" style="background:#8e7c68"></span>工作通勤 ${w.work}h</div>
          <div><span class="legend-dot" style="background:#c48a47"></span>家庭社交 ${w.family}h</div>
          <div><span class="legend-dot" style="background:#a8aba6"></span>杂务 ${w.chores}h</div>
          <div><span class="legend-dot" style="background:#1d6b52"></span>自主 ${w.auto}h</div>
          <div><span class="legend-dot" style="background:#dedbd2"></span>待记录 ${w.unrecorded}h</div>
        </div>
        <div class="callout callout-amber" style="font-size:11.5px;">
          <strong>连续两周核对信号：</strong>近两周日均睡眠 ${th.twoWeekAvgSleep[0]}h / ${th.twoWeekAvgSleep[1]}h（均 &lt; 6.5h），且连续 2 周工作占用自主时段，已作为依据供给 Liberty AI 月度复盘。
        </div>
      </div>

      ${th.records.length ? `<div class="mp-card">
        <h2 class="mp-card-title">已确认的语音记录</h2>
        ${th.records.map((record) => `<div class="list-item">
          <strong>${U.escapeHtml(record.summary)}</strong>
          <span class="mp-card-sub">${record.date}</span>
        </div>`).join('')}
      </div>` : ''}

      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">默认作息模板（确认后计入实记）</h2>
          <div style="display:flex;gap:4px;">
            <button type="button" class="btn btn-sm ${th.templateMode === 'workday' ? 'btn-primary' : ''}" data-tpl-mode="workday">工作日</button>
            <button type="button" class="btn btn-sm ${th.templateMode === 'weekend' ? 'btn-primary' : ''}" data-tpl-mode="weekend">休息日</button>
          </div>
        </div>
        ${items
          .map(
            (it) => `<div class="list-item">
              <div>
                <div style="font-size:12.5px;font-weight:600;">${it.name} · <span class="num">${it.actualHours}h</span></div>
                <div class="mp-card-sub">${it.confirmed ? '已确认实际发生（计入 7 天门槛）' : '模板预填 · 待确认（不计入门槛与工时）'}</div>
              </div>
              <button type="button" class="btn btn-sm ${it.confirmed ? 'btn-soft' : 'btn-primary'}" data-confirm-tpl="${it.id}">
                ${it.confirmed ? '已确认' : '确认实际'}
              </button>
            </div>`
          )
          .join('')}
      </div>
    `;
  }

  function bindTimePage() {
    document.querySelectorAll('[data-tpl-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        state.timeHealth.templateMode = b.dataset.tplMode;
        renderAll();
      });
    });
    document.querySelectorAll('[data-confirm-tpl]').forEach((b) => {
      b.addEventListener('click', () => {
        const list = state.timeHealth.templates[state.timeHealth.templateMode];
        const it = list.find((x) => x.id === b.dataset.confirmTpl);
        if (it && !it.confirmed) {
          it.confirmed = true;
          state.timeHealth.weeklyHours.unrecorded = Math.max(0, state.timeHealth.weeklyHours.unrecorded - it.actualHours);
          if (it.auto) state.timeHealth.weeklyHours.auto += it.actualHours;
          else state.timeHealth.weeklyHours.chores += it.actualHours;
          U.showToast(`已确认「${it.name}」${it.actualHours}h，已更新 168h 周图与实记天数`, 'success');
          renderAll();
        }
      });
    });
  }

  // =========================================================================
  // PAGE 9: Liberty AI 人生助手 (PRD §9)
  // =========================================================================
  function renderAiPage() {
    const rev = state.aiReview;
    const latest = rev.versions[0];
    const insuff = rev.mode === 'insufficient';
    return `
      ${voiceEntryHtml('口述复盘问题', 'ai')}
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">授权范围与 7 天门槛演示</h2>
          <button type="button" class="btn btn-sm ${insuff ? 'btn-danger-soft' : 'btn-soft'}" id="btn-toggle-7day">
            ${insuff ? '当前：记录不足(5天)' : '当前：已达标(≥7天)'}
          </button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;font-size:12px;">
          <label><input type="checkbox" checked /> 个人财务</label>
          <label><input type="checkbox" checked /> 职业项目</label>
          <label><input type="checkbox" checked /> 健康与时间</label>
          <label><input type="checkbox" checked /> 伴侣获授权汇总</label>
        </div>
        <div class="callout" style="font-size:11px;">
          隐私硬隔离：仅读取伴侣获授权的汇总额与共同账单，严禁读取或反推对方未授权私人明细；不作医疗诊断或婚姻评价。
        </div>
        <div class="field">
          <label for="ai-prompt-input">向 Liberty AI 提问（支持中文输入法安全回车）</label>
          <textarea id="ai-prompt-input" class="textarea" rows="2" placeholder="帮我分析一下本月的生活状态，看看我是否正在接近自己的人生目标。"></textarea>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-ask-ai">发送分析请求</button>
      </div>

      <div class="mp-card">
        <div class="mp-card-head">
          <div>
            <h2 class="mp-card-title">2026-11 月度复盘（${latest.id}）</h2>
            <p class="mp-card-sub">生成时间：${latest.generatedAt} · 历史版本 ${rev.versions.length} 个</p>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="btn-regen-review">重新生成</button>
        </div>
        <div class="callout" style="font-size:11px;"><strong>固化预算快照：</strong>${latest.budgetSnapshot}</div>
        ${
          insuff
            ? `<div class="callout callout-danger">
                 <strong>信息缺口 · 记录不足（本月财务仅记录 5 天）</strong><br />
                 未达到 7 天实际记录硬门槛（纯模板预填不计入天数），系统已截断趋势分析数据，<strong>不得输出改善或恶化判断</strong>。请补齐实际记录后再重新生成。
               </div>`
            : `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                 <span class="badge badge-brand">财务实记 ${latest.days.finance} 天</span>
                 <span class="badge badge-blue">职业实记 ${latest.days.career} 天</span>
                 <span class="badge badge-amber">健康实记 ${latest.days.health} 天</span>
               </div>
               <p style="margin:0;font-size:12.5px;line-height:1.6;">${U.escapeHtml(latest.summary)}</p>
               <div class="callout callout-brand" style="font-size:11.5px;">
                 <strong>下月可选建议（采纳权归用户）：</strong><br />
                 1. 暂缓开启第 3 个并行项目，先处理停滞 34 天的车载日志工具。<br />
                 2. 固定每周二、周五 21:00 后不排加班，保障日均睡眠回到 7 小时。
               </div>`
        }
      </div>
    `;
  }

  function bindAiPage() {
    document.getElementById('btn-toggle-7day')?.addEventListener('click', () => {
      state.aiReview.mode = state.aiReview.mode === 'qualified' ? 'insufficient' : 'qualified';
      renderAll();
    });
    const input = document.getElementById('ai-prompt-input');
    const submitAsk = () => {
      const q = (input.value || '').trim() || '帮我分析一下本月的生活状态';
      U.showToast(`已按当前授权范围完成脱敏分析：「${q.slice(0, 16)}…」`, 'success');
      input.value = '';
    };
    U.bindImeSafeEnter(input, submitAsk, { multiline: true });
    document.getElementById('btn-ask-ai')?.addEventListener('click', submitAsk);
    document.getElementById('btn-regen-review')?.addEventListener('click', () => {
      const verNum = state.aiReview.versions.length + 1;
      state.aiReview.versions.unshift({
        id: 'REV-v' + verNum,
        generatedAt: U.nowTimestamp().slice(0, 16),
        budgetSnapshot: `最新预算快照 · 月薪 ${U.fmtYuan(salaryForMonth(currentMonth))} · 5 桶比例 ${getBucketStats(currentMonth).rows.map((b) => b.ratio + '%').join('/')}`,
        days: { finance: 17, career: 9, health: 13 },
        summary: '已基于最新预算配置与当前授权的实际记录重新生成复盘版本，原版本快照已只读保留。',
      });
      U.showToast(`已生成新版本 REV-v${verNum}，旧版本仍按原快照只读保留`, 'success');
      renderAll();
    });
  }

  // =========================================================================
  // PAGE 10: 主动预警与通知中心 (PRD §10)
  // =========================================================================
  function renderNotificationsPage() {
    const filters = ['全部', '未读', '财务预警', '家庭协作', '系统通知'];
    const list = state.notifications.filter((n) => {
      if (ui.notifyFilter === '全部') return true;
      if (ui.notifyFilter === '未读') return !n.read;
      return n.type === ui.notifyFilter;
    });
    return `
      ${voiceEntryHtml('口述自定义提醒', 'notifications')}
      <div class="mp-card">
        <div class="mp-card-head">
          <h2 class="mp-card-title">提醒列表（未读 ${getUnreadCount()}）</h2>
          <button type="button" class="btn btn-sm" id="btn-read-all">全部已读</button>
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
                      <div style="font-size:12.5px;font-weight:${n.read ? '500' : '700'};">
                        ${!n.read ? '<span style="color:var(--accent-danger);">● </span>' : ''}${U.escapeHtml(n.title)}
                      </div>
                      <div class="mp-card-sub">${n.type} · ${n.date}（点击直达明细）</div>
                    </div>
                  </div>`
                )
                .join('')
            : '<p class="mp-card-sub">当前筛选下暂无提醒</p>'
        }
      </div>

      <div class="mp-card">
        <h2 class="mp-card-title">预警与微信订阅消息设置</h2>
        <div class="switch-row" style="font-size:12.5px;">
          <span>续费提前提醒天数</span>
          <strong class="num">提前 ${state.profile.renewalAdvanceDays} 天</strong>
        </div>
        <div class="switch-row" style="font-size:12.5px;">
          <span>经济安全周期提醒线</span>
          <strong class="num">低于 ${state.profile.runwayAlertMonths} 个月</strong>
        </div>
        <div class="switch-row" style="font-size:12.5px;">
          <span>微信订阅消息同步推送</span>
          <label><input type="checkbox" id="toggle-wx-submsg" ${state.profile.subscribeMsgEnabled ? 'checked' : ''} /> ${state.profile.subscribeMsgEnabled ? '已授权' : '未授权'}</label>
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
      U.showToast('已全部标记已读', 'success');
      renderAll();
    });
    document.querySelectorAll('[data-open-notify]').forEach((el) => {
      el.addEventListener('click', () => {
        const n = state.notifications.find((x) => x.id === el.dataset.openNotify);
        if (n) {
          n.read = true;
          navigate(n.targetPage || 'console');
        }
      });
    });
    document.getElementById('toggle-wx-submsg')?.addEventListener('change', (e) => {
      state.profile.subscribeMsgEnabled = e.target.checked;
      U.showToast(e.target.checked ? '已授权微信订阅消息推送' : '已关闭订阅消息，仅保留站内通知', 'success');
      renderAll();
    });
  }

  // =========================================================================
  // MORE HUB INSIDE PHONE
  // =========================================================================
  function renderMorePage() {
    const cards = [
      { id: 'simulator', icon: '📈', name: '未来资产情景模拟', sub: 'PRD §5 · 1–10 年现金储备试算', stage: 2 },
      { id: 'family', icon: '🏡', name: '家庭共同规划', sub: 'PRD §6 · 审批 / 内部转账 / 归档', stage: 2 },
      { id: 'career', icon: '🚀', name: '职业与个人事业', sub: 'PRD §7 · 技能树与五栏项目看板', stage: 3 },
      { id: 'time', icon: '⏱️', name: '健康与时间管理', sub: 'PRD §8 · 168h 分布与作息模板', stage: 3 },
      { id: 'ai', icon: '✨', name: 'Liberty AI 助手', sub: 'PRD §9 · 7 天门槛月度复盘', stage: 2 },
      { id: 'notifications', icon: '🔔', name: '主动预警与通知', sub: `PRD §10 · 未读 ${getUnreadCount()} 条`, stage: 3 },
    ];
    return `
      <div class="mp-card">
        <h2 class="mp-card-title">全部业务模块</h2>
        <div class="module-grid-2">
          ${cards
            .map(
              (c) => `<button type="button" class="module-chip-btn" data-more-go="${c.id}" style="${c.stage > state.stage ? 'opacity:.45' : ''}">
                <strong>${c.icon} ${c.name}</strong>
                <span class="mp-card-sub">${c.sub}</span>
              </button>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function bindMorePage() {
    document.querySelectorAll('[data-more-go]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.moreGo)));
  }

  // =========================================================================
  // GLOBAL VOICE RECORDING & MULTI-CARD DRAWER (Gemini ASR + Zhipu GLM)
  // =========================================================================
  function loadVoicePreset(preset) {
    const key = ['time', 'missing', 'plan', 'default'].includes(preset) ? preset : 'default';
    ui.voicePreset = key;
    ui.voiceDegraded = false;
    ui.voiceRecording = false;
    ui.voiceTranscript = {
      time: '今天睡了 6 小时，晚上写个人项目 2 小时，跑步 30 分钟',
      missing: '今天跑步 30 分钟，午饭忘了多少钱',
      plan: '我叫林远，岗位智能座舱架构师，2026年8月起预计到手月薪 12500 元',
      default: '今天跑步 30 分钟，午饭花了 28 元',
    }[key];

    if (!ui.voiceSamples[key]) {
      const run = { module: '健康与时间管理', type: '运动记录', summary: '跑步 30 分钟（自主时间）', hours: 0.5, bucket: 'auto', complete: true };
      const lunch = { module: '财务管理中心', type: '支出 · 餐饮 → 日常用餐', summary: '午饭 ¥28（招商银行储蓄卡）', amount: 28, complete: true };
      const planDraft = {
        module: '个人详情与个人计划',
        type: '个人计划草稿',
        summary: '林远 · 智能座舱架构师 · 2026-08 起月薪 ¥12,500',
        profileUpdate: { name: '林远', role: '智能座舱架构师', netSalary: 12500, salaryEffectiveMonth: '2026-08' },
        complete: true,
      };
      const cards = {
        time: [
          { module: '健康与时间管理', type: '睡眠记录', summary: '睡眠 6.0 小时', hours: 6, bucket: 'sleep', complete: true },
          { module: '职业与个人事业', type: '项目工时', summary: '项目开发 2.0 小时', hours: 2, bucket: 'auto', needsProject: true, complete: false },
          run,
        ],
        missing: [run, { ...lunch, amount: undefined, complete: false, summary: '午饭（缺少金额）' }],
        plan: [planDraft],
        default: [run, lunch],
      };
      ui.voiceSamples[key] = cards[key].map((card, index) => ({
        ...card,
        id: 'voice:' + key + ':' + index,
      }));
    }
    ui.voiceDrafts = ui.voiceSamples[key];
    ui.voiceDrafts.forEach((draft) => {
      if (draft.profileUpdate) return;
      draft.saved = draft.hours
        ? state.timeHealth.records.some((record) => record.id === draft.id)
        : Boolean(findTransaction(draft.id));
    });
    renderVoiceDialog();
  }

  function saveVoiceDraft(draft) {
    if (!draft.complete || draft.saved) return false;
    if (draft.profileUpdate) {
      state.profile.name = draft.profileUpdate.name;
      state.profile.role = draft.profileUpdate.role;
      state.profile.netSalary = draft.profileUpdate.netSalary;
      state.profile.salaryEffectiveMonth = draft.profileUpdate.salaryEffectiveMonth;
      salaryByMonth[draft.profileUpdate.salaryEffectiveMonth] = draft.profileUpdate.netSalary;
      draft.saved = true;
      return true;
    }
    if (draft.hours) {
      const week = state.timeHealth.weeklyHours;
      if (draft.hours > week.unrecorded) {
        U.showToast('本周可分配时长不足，请先核对时间记录', 'warn');
        return false;
      }
      const project = state.career.projects.find((item) => item.id === draft.projectId);
      week.unrecorded -= draft.hours;
      week[draft.bucket] += draft.hours;
      if (project) project.hours += draft.hours;
      state.timeHealth.records.unshift({
        id: draft.id, date: state.today, type: draft.type, hours: draft.hours, summary: draft.summary,
      });
    } else {
      const recorded = recordTransaction({
        sourceKey: draft.id,
        date: state.today,
        type: 'expense',
        amount: draft.amount,
        category: 'dining',
        sub: '日常用餐',
        accountId: 'acc-1',
        title: '午饭（语音记账）',
        source: '语音记账',
        tags: [],
      });
      if (!recorded) return false;
    }
    draft.saved = true;
    return true;
  }

  function renderVoiceDialog() {
    const body = document.getElementById('mp-voice-body');
    const savedCount = ui.voiceDrafts.filter((d) => d.saved).length;
    const pendingCount = ui.voiceDrafts.filter((d) => !d.saved).length;
    const micImg = ui.voiceRecording ? '../images/voice/yuyin_1.png' : '../images/voice/yuyin.png';
    body.innerHTML = `
      <div class="voice-record-pad ${ui.voiceRecording ? 'recording' : ''}">
        <div>
          <strong style="font-size:13px;">${ui.voiceRecording ? '正在录音（单次上限 30s）…' : 'Gemini 语音识别 + 智谱快模型拆卡'}</strong>
          <div style="font-size:11.5px;color:var(--ink-secondary);">
            ${ui.voiceRecording ? '再次点击结束录音并送入 Gemini 识别转写' : '录音由 Google Gemini 识别文字（零录音落盘），再由智谱 glm-4-flash 拆为多张草稿卡'}
          </div>
        </div>
        <button type="button" class="voice-mic-btn ${ui.voiceRecording ? 'recording' : ''}" id="btn-toggle-voice-rec">
          <img src="${micImg}" alt="" width="18" height="18" />
          <span>${ui.voiceRecording ? '松开识别' : '模拟录音'}</span>
        </button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm ${ui.voicePreset === 'default' ? 'btn-primary' : 'btn-soft'}" data-vp="default">示例 1：跑步 + 午饭 28 元</button>
        <button type="button" class="btn btn-sm ${ui.voicePreset === 'plan' ? 'btn-primary' : 'btn-soft'}" data-vp="plan">示例 2：个人计划月薪草稿</button>
        <button type="button" class="btn btn-sm ${ui.voicePreset === 'time' ? 'btn-primary' : 'btn-soft'}" data-vp="time">示例 3：睡眠 + 项目 2h</button>
        <button type="button" class="btn btn-sm ${ui.voicePreset === 'missing' ? 'btn-primary' : 'btn-soft'}" data-vp="missing">示例 4：缺金额补填</button>
        <button type="button" class="btn btn-sm btn-danger-soft" id="btn-sim-ai-timeout">模拟 6s 超时降级</button>
      </div>
      <div class="callout ${ui.voiceDegraded ? 'callout-amber' : ''}">
        <strong>Gemini 语音识别转写结果：</strong><br />
        ${U.escapeHtml(ui.voiceTranscript)}
        ${ui.voiceDegraded ? '<br /><strong>拆卡超过 6s 熔断降级：</strong>Gemini 转写文字与预填草稿已完整保留，可继续手填保存。' : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${ui.voiceDrafts
          .map(
            (d) => `<div class="voice-card ${d.saved ? 'saved' : d.complete ? '' : 'incomplete'}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge ${d.saved ? 'badge-brand' : 'badge-blue'}">${d.module}</span>
                <span class="badge ${d.saved ? 'badge-brand' : d.complete ? 'badge-muted' : 'badge-amber'}">
                  ${d.saved ? '已保存（锁定）' : d.complete ? '字段完整' : '待补充'}
                </span>
              </div>
              <div style="font-size:13px;font-weight:600;">${d.type} · ${U.escapeHtml(d.summary)}</div>
              ${!d.complete && !d.saved ? `<div class="field">
                ${d.needsProject
                  ? `<label for="${d.id}-value">关联项目</label><select class="select" id="${d.id}-value">
                    <option value="">请选择项目</option>
                    ${state.career.projects.map((project) => `<option value="${project.id}" ${d.pendingValue === project.id ? 'selected' : ''}>${U.escapeHtml(project.name)}</option>`).join('')}
                  </select>`
                  : `<label for="${d.id}-value">午饭金额（元）</label><input type="number" min="0.01" step="0.01" class="input num" id="${d.id}-value" value="${U.escapeHtml(d.pendingValue ?? '')}" />`}
                <button type="button" class="btn btn-sm" data-vc-fix="${d.id}">补齐字段</button>
              </div>` : ''}
              ${!d.saved && d.complete ? `<div><button type="button" class="btn btn-primary btn-sm" data-vc-save="${d.id}">确认录入此卡</button></div>` : ''}
            </div>`
          )
          .join('')}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--border-subtle);">
        <span style="font-size:12px;color:var(--ink-secondary);">已保存 ${savedCount} 项，待处理 ${pendingCount} 项</span>
        <button type="button" class="btn btn-primary btn-sm" id="btn-vc-save-all" ${ui.voiceDrafts.some((d) => d.complete && !d.saved) ? '' : 'disabled'}>全部确认完整项</button>
      </div>
    `;

    document.getElementById('btn-toggle-voice-rec')?.addEventListener('click', () => {
      ui.voiceRecording = !ui.voiceRecording;
      if (!ui.voiceRecording) {
        U.showToast('Gemini 语音识别完成，智谱快模型已生成拆分草稿卡片', 'success');
      }
      renderVoiceDialog();
    });
    body.querySelectorAll('[data-vp]').forEach((b) => b.addEventListener('click', () => loadVoicePreset(b.dataset.vp)));
    document.getElementById('btn-sim-ai-timeout')?.addEventListener('click', () => {
      ui.voiceDegraded = true;
      renderVoiceDialog();
    });
    body.querySelectorAll('[data-vc-fix]').forEach((button) => {
      const draft = ui.voiceDrafts.find((item) => item.id === button.dataset.vcFix);
      const field = document.getElementById(draft.id + '-value');
      field.addEventListener('input', () => { draft.pendingValue = field.value; });
      button.addEventListener('click', () => {
        if (draft.needsProject) {
          const project = state.career.projects.find((item) => item.id === field.value);
          if (!project) {
            U.showToast('请选择关联项目', 'warn');
            return;
          }
          draft.projectId = project.id;
          draft.summary = `项目开发 2.0 小时（${project.name}）`;
        } else {
          const amount = roundMoney(field.valueAsNumber);
          if (!Number.isFinite(amount) || amount <= 0) {
            U.showToast('请输入大于 0 的金额', 'warn');
            return;
          }
          draft.amount = amount;
          draft.summary = `午饭 ${U.fmtYuan(amount)}（招商银行储蓄卡）`;
        }
        draft.complete = true;
        renderVoiceDialog();
      });
    });
    body.querySelectorAll('[data-vc-save]').forEach((button) => {
      button.addEventListener('click', () => {
        const draft = ui.voiceDrafts.find((item) => item.id === button.dataset.vcSave);
        if (saveVoiceDraft(draft)) {
          renderAll();
          renderVoiceDialog();
          U.showToast(`已保存：${draft.type}`, 'success');
        }
      });
    });
    document.getElementById('btn-vc-save-all')?.addEventListener('click', () => {
      const saved = ui.voiceDrafts.filter(saveVoiceDraft).length;
      const pending = ui.voiceDrafts.filter((draft) => !draft.saved).length;
      if (saved > 0) {
        renderAll();
        renderVoiceDialog();
        U.showToast(`已保存 ${saved} 项${pending ? `，${pending} 项待处理` : ''}`, pending ? 'warn' : 'success');
      }
    });
  }

  function openVoiceDrawer(preset) {
    const dlg = document.getElementById('mp-voice-dialog');
    U.attachDialogEnhancements(dlg);
    loadVoicePreset(preset === 'time' ? 'time' : preset === 'plan' ? 'plan' : 'default');
    dlg.showModal();
  }

  // =========================================================================
  // MAIN RENDER LOOP
  // =========================================================================
  function renderAll() {
    const meta = PAGES.find((p) => p.id === ui.page) || PAGES[1];
    document.getElementById('wx-nav-title').textContent = meta.title;
    const backBtn = document.getElementById('wx-back-btn');
    backBtn.hidden = ['console', 'finance', 'goals', 'more', 'plan'].includes(ui.page);

    const vp = document.getElementById('mp-viewport');
    const renderers = {
      plan: [renderPlanPage, bindPlanPage],
      console: [renderConsolePage, bindConsolePage],
      goals: [renderGoalsPage, bindGoalsPage],
      finance: [renderFinancePage, bindFinancePage],
      simulator: [renderSimulatorPage, bindSimulatorPage],
      family: [renderFamilyPage, bindFamilyPage],
      career: [renderCareerPage, bindCareerPage],
      time: [renderTimePage, bindTimePage],
      ai: [renderAiPage, bindAiPage],
      notifications: [renderNotificationsPage, bindNotificationsPage],
      more: [renderMorePage, bindMorePage],
    };
    const [renderFn, bindFn] = renderers[ui.page] || renderers.console;
    vp.innerHTML = renderFn();
    bindFn();

    vp.querySelectorAll('[data-open-voice]').forEach((b) =>
      b.addEventListener('click', () => openVoiceDrawer(b.dataset.openVoice))
    );

    renderSidebar();
    renderTabbar();
    U.syncRangeFallback(vp);
  }

  function init() {
    document.querySelectorAll('dialog').forEach(U.attachDialogEnhancements);
    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => btn.closest('dialog')?.close('cancel'));
    });

    document.getElementById('wx-back-btn')?.addEventListener('click', () => navigate('more'));
    document.getElementById('btn-demo-voice')?.addEventListener('click', () => openVoiceDrawer('default'));
    document.getElementById('btn-demo-supplement')?.addEventListener('click', () => {
      ui.financeTab = 'budget';
      navigate('finance');
      U.showToast('已打开财务中心 · 月底全额／差额补录卡片', 'success');
    });
    document.getElementById('btn-demo-login')?.addEventListener('click', () => document.getElementById('mp-login-dialog').showModal());
    document.getElementById('btn-confirm-wx-login')?.addEventListener('click', () => {
      document.getElementById('mp-login-dialog').close('confirm');
      U.showToast('微信登录成功：已识别唯一主账号并打开默认个人账本', 'success');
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

    const initialHash = (window.location.hash || '').replace('#', '');
    if (PAGES.some((p) => p.id === initialHash)) {
      ui.page = initialHash;
    }
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
