/* ==========================================================================
   LIBERTY OS — Web Admin Management System Prototype (2026-12-06 PRD §11–17)
   - Fixed env admin + scrypt verification + 5-strike 15m lockout
   - Live syncs announcements, category status & AI emergency fallback to Mini Program
   ========================================================================== */

(function () {
  const U = window.LibertyUtils;
  const D = window.LibertyData;

  const state = JSON.parse(JSON.stringify(D.INITIAL_ADMIN_STATE));
  // Hydrate shared bridge state if previously toggled
  const initialBridge = U.readBridge();
  if (Array.isArray(initialBridge.disabledCategories)) {
    state.categories.forEach((c) => {
      c.active = !initialBridge.disabledCategories.includes(c.code);
    });
  }
  if (typeof initialBridge.emergencyFallback === 'boolean') {
    state.aiConfig.emergencyFallback = initialBridge.emergencyFallback;
  }

  const ui = {
    page: 'overview',
    usersTab: 'users',
    reconcileTab: 'check',
    selectedTemplate: 'wechat_offline',
    exportAggMonth: '2026-11',
    userStatus: '全部',
    phraseInput: '父母百万医疗险续费 380',
    phraseHandPickedCat: 'medical',
    aiTaskFilter: '全部',
    auditModuleFilter: '全部',
  };

  const NAV_ITEMS = [
    { id: 'overview', num: '11', title: '登录与后台数据总览' },
    { id: 'users', num: '12', title: '用户、账本与家庭管理' },
    { id: 'reconcile', num: '13', title: '账务核对与账单导入' },
    { id: 'configs', num: '14', title: '预算桶、字典与参数' },
    { id: 'ai', num: '15', title: 'AI、语音/文本快记与规则' },
    { id: 'jobs', num: '16', title: '预警任务、投递与公告' },
    { id: 'audit', num: '17', title: '操作审计日志' },
  ];

  const PARSER_SAMPLES = {
    wechat_offline: {
      encoding: 'UTF-8(BOM)',
      headers: ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号'],
      statuses: ['支付成功', '已关闭', '未付款'],
      validRows: 1,
    },
    alipay_offline: {
      encoding: 'GBK',
      headers: ['交易时间', '交易分类', '交易对方', '商品说明', '收/支', '金额', '收/付款方式', '交易状态', '交易订单号'],
      statuses: ['交易成功', '交易关闭', '等待付款'],
      validRows: 1,
    },
  };

  function checkParserSample(sample, draft) {
    const splitFields = (v) => v.split(/[,，\n]/).map((f) => f.trim()).filter(Boolean);
    const headers = splitFields(draft.headerMatch);
    const missing = sample.headers.filter((f) => !headers.includes(f));
    const unmatched = headers.filter((f) => !sample.headers.includes(f));
    const issues = [];
    if (missing.length) issues.push('缺少样本列：' + missing.join('、'));
    if (unmatched.length) issues.push('样本中无此列：' + unmatched.join('、'));
    if (new Set(headers).size !== headers.length) issues.push('存在重复列名');
    const encodings = splitFields(draft.encodingPriority).map((e) => e.toUpperCase());
    if (!encodings.includes(sample.encoding)) issues.push('编码列表未覆盖 ' + sample.encoding);
    const ignored = splitFields(draft.ignoredStatuses);
    if (sample.statuses.slice(sample.validRows).some((st) => !ignored.includes(st))) {
      issues.push('存在未完成交易状态未被过滤');
    }
    if (sample.statuses.slice(0, sample.validRows).some((st) => ignored.includes(st))) {
      issues.push('有效成交状态被误过滤');
    }
    return issues;
  }

  function appendAudit(moduleName, action, target, reason, beforeObj, afterObj) {
    const nextNum = 313 + state.auditLogs.length;
    state.auditLogs.unshift({
      id: 'AUD-' + nextNum,
      time: U.nowTimestamp(),
      ip: state.loginIp,
      module: moduleName,
      action,
      target,
      reason: reason || '固定管理员后台受控操作',
      before: beforeObj || {},
      after: afterObj || {},
    });
  }

  function openModal(title, bodyHtml, footHtml) {
    const dlg = document.getElementById('admin-modal');
    document.getElementById('admin-modal-title').textContent = title;
    document.getElementById('admin-modal-body').innerHTML = bodyHtml;
    document.getElementById('admin-modal-foot').innerHTML =
      footHtml || '<button type="button" class="btn btn-primary btn-sm" data-close-dialog autofocus>关闭</button>';
    U.attachDialogEnhancements(dlg);
    U.enhanceSwitches(dlg);
    dlg.querySelectorAll('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => dlg.close('cancel')));
    dlg.showModal();
    return dlg;
  }

  function openHighRiskConfirm(title, summaryHtml, onConfirm) {
    openModal(
      title,
      `${summaryHtml}
       <div class="field">
         <label for="hr-reason">登记原因 / 工单号（必填，通过 db.transaction 与业务变更同事务写入只读审计表）</label>
         <input id="hr-reason" class="input" placeholder="如：工单 #TK-2092 核对原付款删除后月度预算缓存一致性" autofocus />
       </div>`,
      `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
       <button type="button" class="btn btn-danger btn-sm" id="btn-hr-submit">确认并记录审计</button>`
    );
    document.getElementById('btn-hr-submit')?.addEventListener('click', () => {
      const reason = (document.getElementById('hr-reason').value || '').trim();
      if (!reason) {
        U.showToast('请填写操作原因后再提交', 'danger');
        return;
      }
      document.getElementById('admin-modal').close('confirm');
      onConfirm(reason);
    });
  }

  function navigate(pageId) {
    if (pageId === 'login') {
      state.authenticated = false;
      renderAuthSwitch();
      return;
    }
    if (!NAV_ITEMS.some((i) => i.id === pageId)) pageId = 'overview';
    ui.page = pageId;
    window.location.hash = pageId;
    renderAll();
  }

  function countAlerts() {
    let n = 0;
    if (state.importJobs.some((j) => j.status === '解析失败')) n++;
    if (state.reconcileResult.items.some((i) => i.status !== '通过')) n++;
    if (state.families.some((f) => f.abnormal)) n++;
    return n;
  }

  // =========================================================================
  // §11 管理员登录与后台数据总览
  // =========================================================================
  function renderOverview() {
    const normalUsers = state.users.filter((u) => u.status === '正常').length;
    return `
      <div class="panel-head">
        <div>
          <p class="panel-sub" style="margin:0;">最近刷新：<strong>${state.lastRefreshedAt}</strong> · 展示平台聚合运行指标，不读取用户私人余额或明细正文</p>
        </div>
        <button type="button" class="btn btn-soft btn-sm" id="btn-refresh-overview">↻ 刷新总览指标</button>
      </div>

      <section class="metric-grid" aria-label="系统运行聚合指标">
        <article class="metric-card">
          <span class="metric-label">累计注册用户 / 正常状态</span>
          <span class="metric-value">1,284 / 1,273</span>
          <span class="metric-foot">当前样例列表正常 ${normalUsers} / ${state.users.length} 人</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">累计记账流水总量</span>
          <span class="metric-value">24,860</span>
          <span class="metric-foot">含普通收支、账户互转与工作垫付台账</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">累计离线账单导入任务</span>
          <span class="metric-value">618</span>
          <span class="metric-foot">已完成 596 · 解析失败待排查 ${state.importJobs.filter((j) => j.status === '解析失败').length}</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">AI 与语音累计调用</span>
          <span class="metric-value">18,420</span>
          <span class="metric-foot">智谱 ASR 主路由 + 腾讯云一句话识别备路由</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">语音/模型降级聚合次数</span>
          <span class="metric-value" style="color:var(--accent-ochre);">42</span>
          <span class="metric-foot">紧急降级当前状态：${state.aiConfig.emergencyFallback ? '开启中' : '关闭（正常）'}</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">生效小程序公告</span>
          <span class="metric-value" style="color:var(--brand);">${state.announcements.filter((a) => a.status === '展示中').length} 条</span>
          <span class="metric-foot">发布或撤回后小程序刷新即刻同步</span>
        </article>
      </section>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">治理模块快捷入口（PRD §11）</h2>
              <p class="panel-sub">一键跳转对应数据核对、字典配置、AI 规则测试与不可篡改审计模块</p>
            </div>
          </div>
          <div class="grid-2" style="gap:10px;">
            ${NAV_ITEMS.filter((n) => n.id !== 'overview')
              .map(
                (n) => `<button type="button" class="btn" style="justify-content:space-between;padding:11px 13px;" data-quick-mod="${n.id}">
                  <span><span class="mono" style="opacity:.6;margin-right:6px;">${n.num}</span>${n.title}</span>
                  <span aria-hidden="true">→</span>
                </button>`
              )
              .join('')}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">当前待核对运维事项</h2>
              <p class="panel-sub">注：按时间窗口筛选与自动趋势图属于后续增强范围（PRD §11）</p>
            </div>
            <span class="badge badge-amber">${countAlerts()} 项待核对</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>账本预算已用缓存偏差（LDG-10081）</strong><br />支持核对原付款删除、补录余款并受控重建预算已用缓存</div>
              <button type="button" class="btn btn-xs btn-primary" data-drill="reconcile|check">去核对</button>
            </div>
            <div class="callout callout-danger" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>支付宝离线 CSV 表头变更失败（IMP-9038）</strong><br />可使用脱敏 CSV 样本测试并热发布新解析模板</div>
              <button type="button" class="btn btn-xs" data-drill="reconcile|templates">去测试模板</button>
            </div>
            <div class="callout callout-blue" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>归类冲突规则在线回归（§15 验收算例）</strong><br />验证「父母百万医疗险续费 380」手选医疗 → 建议「保险 · 长辈」</div>
              <button type="button" class="btn btn-xs" data-drill="ai|rules">去验证</button>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  function bindOverview() {
    document.getElementById('btn-refresh-overview')?.addEventListener('click', () => {
      state.lastRefreshedAt = U.nowTimestamp();
      U.showToast('已刷新后台总览聚合指标', 'success');
      renderAll();
    });
    document.querySelectorAll('[data-quick-mod]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.quickMod))
    );
    document.querySelectorAll('[data-drill]').forEach((b) =>
      b.addEventListener('click', () => {
        const [page, sub] = b.dataset.drill.split('|');
        if (page === 'reconcile' && sub) ui.reconcileTab = sub;
        navigate(page);
      })
    );
  }

  // =========================================================================
  // §12 用户、账本与家庭数据管理
  // =========================================================================
  function renderUsersPage() {
    const filtered = state.users.filter((u) => ui.userStatus === '全部' || u.status === ui.userStatus);

    return `
      <div class="tabs-bar" role="tablist" id="users-tablist" aria-label="用户账本与家庭诊断">
        <button type="button" role="tab" data-tab="users" aria-selected="${ui.usersTab === 'users'}">用户与默认账本列表</button>
        <button type="button" role="tab" data-tab="families" aria-selected="${ui.usersTab === 'families'}">二期家庭协作只读诊断</button>
      </div>

      ${
        ui.usersTab === 'users'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">用户与默认个人账本核对（PRD §12）</h2>
                   <p class="panel-sub">展示主账号 ID、掩码 OpenID、默认账本、账户数、流水数、月薪设置状态与创建时间；核对完整 OpenID 与冻结/解冻须登记原因</p>
                 </div>
                 <div class="filter-bar">
                   <select id="usr-status" class="select" aria-label="按账号状态筛选">
                     <option value="全部" ${ui.userStatus === '全部' ? 'selected' : ''}>全部状态</option>
                     <option value="正常" ${ui.userStatus === '正常' ? 'selected' : ''}>正常</option>
                     <option value="冻结" ${ui.userStatus === '冻结' ? 'selected' : ''}>冻结</option>
                   </select>
                 </div>
               </div>

               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="users-table-cap">
                 <table class="data-table">
                   <caption id="users-table-cap" class="visually-hidden">小程序用户与账本摘要表</caption>
                   <thead>
                     <tr>
                       <th>主账号 ID</th>
                       <th>掩码微信 OpenID</th>
                       <th>默认账本</th>
                       <th>账户数量</th>
                       <th>流水数量</th>
                       <th>月薪设置状态</th>
                       <th>创建时间</th>
                       <th>状态</th>
                       <th>受审计操作</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${filtered
                       .map(
                         (u) => `<tr>
                           <th class="mono">${u.id}</th>
                           <td data-label="掩码OpenID" class="mono">${u.openidMasked}</td>
                           <td data-label="默认账本" class="mono">${u.ledgerId}</td>
                           <td data-label="账户数量" class="num">${u.accountCount}</td>
                           <td data-label="流水数量" class="num">${u.txCount}</td>
                           <td data-label="月薪状态">${U.escapeHtml(u.salaryStatus)}</td>
                           <td data-label="创建时间" class="mono">${u.createdAt}</td>
                           <td data-label="状态"><span class="badge ${u.status === '正常' ? 'badge-brand' : 'badge-danger'}">${u.status}</span></td>
                           <td data-label="操作" style="white-space:nowrap;">
                             <button type="button" class="btn btn-xs" data-usr-unmask="${u.id}">核对OpenID</button>
                             <button type="button" class="btn btn-xs ${u.status === '正常' ? 'btn-danger-soft' : 'btn-soft'}" data-usr-freeze="${u.id}">
                               ${u.status === '正常' ? '冻结' : '解冻'}
                             </button>
                           </td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>
             </section>`
          : `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">家庭归档、改账审批与在途转账诊断（二期后台范围）</h2>
                   <p class="panel-sub">严格权限红线：<strong>管理员不得代替用户批准任何业务改账或转账收款</strong>，仅做状态诊断与退出归档残留清理</p>
                 </div>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="fam-table-cap">
                 <table class="data-table">
                   <caption id="fam-table-cap" class="visually-hidden">家庭协作诊断表</caption>
                   <thead>
                     <tr>
                       <th>家庭 ID</th>
                       <th>空间状态</th>
                       <th>成员（上限2人）</th>
                       <th>组家月 / 归档日</th>
                       <th>共同账单</th>
                       <th>待审批 / 在途转账</th>
                       <th>诊断状态</th>
                       <th>操作</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${state.families
                       .map(
                         (f) => `<tr>
                           <th class="mono">${f.id}</th>
                           <td data-label="状态"><span class="badge ${f.status === '活跃中' ? 'badge-brand' : 'badge-muted'}">${f.status}</span></td>
                           <td data-label="成员" class="mono">${f.members}</td>
                           <td data-label="时间">${f.joinedMonth} / ${f.archivedAt}</td>
                           <td data-label="共同账单" class="num">${f.jointBills} 笔</td>
                           <td data-label="待办" class="num">${f.pendingApprovals} / ${f.inTransitTransfers}</td>
                           <td data-label="诊断"><span class="badge ${f.abnormal ? 'badge-danger' : 'badge-brand'}">${f.abnormal ? '归档残留未作废' : '正常'}</span></td>
                           <td data-label="操作">
                             <button type="button" class="btn btn-xs ${f.abnormal ? 'btn-primary' : ''}" data-fam-diag="${f.id}">
                               ${f.abnormal ? '补标作废(写审计)' : '只读查看'}
                             </button>
                           </td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>
             </section>`
      }
    `;
  }

  function bindUsersPage() {
    U.bindTablist(document.getElementById('users-tablist'), (tab) => {
      ui.usersTab = tab;
      renderAll();
    });
    document.getElementById('usr-status')?.addEventListener('change', (e) => {
      ui.userStatus = e.target.value;
      renderAll();
    });
    document.querySelectorAll('[data-usr-unmask]').forEach((b) => {
      b.addEventListener('click', () => {
        const u = state.users.find((x) => x.id === b.dataset.usrUnmask);
        openHighRiskConfirm(
          `核对完整微信 OpenID · ${u.id}`,
          `<div class="callout callout-amber">将临时展示用户 ${u.id} 的完整 OpenID 用于排查登录身份映射，操作原因将永久留痕。</div>`,
          (reason) => {
            appendAudit('用户与家庭', '核对完整OpenID', u.id, reason, { openid: u.openidMasked }, { verified: true });
            openModal(
              `完整 OpenID 核对结果 · ${u.id}`,
              `<div class="callout callout-brand">完整微信 OpenID：<code class="mono">oL9xK8mV2qA90261204_${u.id.slice(-3)}</code><br />审计日志已同事务记录。</div>`
            );
            renderAll();
          }
        );
      });
    });
    document.querySelectorAll('[data-usr-freeze]').forEach((b) => {
      b.addEventListener('click', () => {
        const u = state.users.find((x) => x.id === b.dataset.usrFreeze);
        const nextStatus = u.status === '正常' ? '冻结' : '正常';
        openHighRiskConfirm(
          `确认${nextStatus}主账号 ${u.id}？`,
          `<div class="callout ${nextStatus === '冻结' ? 'callout-danger' : 'callout-brand'}">
             ${nextStatus === '冻结' ? '冻结将递增服务端令牌版本号（token_version），使已签发的小程序令牌在后续请求中立即失效。' : '解冻后恢复该用户正常小程序访问权限。'}
           </div>`,
          (reason) => {
            const prev = u.status;
            u.status = nextStatus;
            appendAudit('用户与家庭', nextStatus === '冻结' ? '冻结账号' : '解冻账号', u.id, reason, { status: prev }, { status: nextStatus, tokenVersionBumped: nextStatus === '冻结' });
            U.showToast(`已${nextStatus} ${u.id} 并记录审计日志`, 'success');
            renderAll();
          }
        );
      });
    });
    document.querySelectorAll('[data-fam-diag]').forEach((b) => {
      b.addEventListener('click', () => {
        const f = state.families.find((x) => x.id === b.dataset.famDiag);
        if (!f.abnormal) {
          openModal(
            `家庭协作只读诊断 · ${f.id}`,
            `<div class="callout callout-brand">${U.escapeHtml(f.note)}</div>`
          );
          return;
        }
        openHighRiskConfirm(
          `修复退出归档残留未决单 · ${f.id}`,
          `<div class="callout callout-amber">${U.escapeHtml(f.abnormalNote)}。将按退出家庭规则统一补标为「已作废」，绝不代批或修改历史共同账单金额。</div>`,
          (reason) => {
            f.abnormal = false;
            f.pendingApprovals = 0;
            appendAudit('用户与家庭', '归档残留补标作废', f.id, reason, { pendingApprovals: 1 }, { pendingApprovals: 0, status: 'voided' });
            U.showToast(`已将 ${f.id} 残留待审批单补标作废`, 'success');
            renderAll();
          }
        );
      });
    });
  }

  // =========================================================================
  // §13 账务核对、账单导入与数据处理中心
  // =========================================================================
  function renderReconcilePage() {
    const tpl = state.parserTemplates[ui.selectedTemplate];
    const hasDiff = state.reconcileResult.items.some((i) => i.status !== '通过');

    return `
      <div class="tabs-bar" role="tablist" id="reconcile-tablist" aria-label="账务核对与导入中心">
        <button type="button" role="tab" data-tab="check" aria-selected="${ui.reconcileTab === 'check'}">账务一致性核对与缓存重算</button>
        <button type="button" role="tab" data-tab="imports" aria-selected="${ui.reconcileTab === 'imports'}">离线导入任务列表</button>
        <button type="button" role="tab" data-tab="templates" aria-selected="${ui.reconcileTab === 'templates'}">CSV 解析模板测试与发布</button>
        <button type="button" role="tab" data-tab="exports" aria-selected="${ui.reconcileTab === 'exports'}">按月预算桶聚合 CSV 导出</button>
      </div>

      ${
        ui.reconcileTab === 'check'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">指定账本一致性核对（含原付款删除与历史退款核对 · PRD §13）</h2>
                   <p class="panel-sub">检查账户基准时点、补录余款非负性、预算已用缓存偏差、唯一约束幂等性及原付款删除一致性；受控重算仅重建预算已用缓存</p>
                 </div>
                 <div class="filter-bar">
                   <input id="rec-ledger-id" class="input mono" value="${state.reconcileResult.ledgerId}" aria-label="核对账本ID" />
                   <button type="button" class="btn btn-soft btn-sm" id="btn-run-check">执行一致性检查</button>
                   <button type="button" class="btn btn-danger btn-sm" id="btn-run-recalc" ${hasDiff ? '' : 'disabled'}>受控重建预算已用缓存</button>
                 </div>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="rec-cap">
                 <table class="data-table">
                   <caption id="rec-cap" class="visually-hidden">账务核对结果表</caption>
                   <thead>
                     <tr><th>核对项</th><th>状态</th><th>核对结论摘要（只记录结果，不改原始流水）</th></tr>
                   </thead>
                   <tbody>
                     ${state.reconcileResult.items
                       .map(
                         (it) => `<tr>
                           <th>${U.escapeHtml(it.check)}</th>
                           <td data-label="状态"><span class="badge ${it.status === '通过' ? 'badge-brand' : 'badge-danger'}">${it.status}</span></td>
                           <td data-label="摘要">${U.escapeHtml(it.detail)}</td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>
             </section>`
          : ''
      }

      ${
        ui.reconcileTab === 'imports'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">离线账单导入任务列表</h2>
                   <p class="panel-sub">展示任务状态、探测编码与各状态行数；云对象物理删除与定时生命周期待验收</p>
                 </div>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="imp-cap">
                 <table class="data-table">
                   <caption id="imp-cap" class="visually-hidden">导入任务列表</caption>
                   <thead>
                     <tr><th>任务 ID</th><th>用户 ID</th><th>来源/格式</th><th>编码</th><th>总行 / 入账 / 跳过 / 重复</th><th>状态</th><th>清理状态</th><th>操作</th></tr>
                   </thead>
                   <tbody>
                     ${state.importJobs
                       .map(
                         (j) => `<tr>
                           <th class="mono">${j.id}</th>
                           <td data-label="用户" class="mono">${j.userId}</td>
                           <td data-label="来源">${j.source} (${j.format})</td>
                           <td data-label="编码" class="mono">${j.encoding}</td>
                           <td data-label="行数" class="num">${j.total} / ${j.imported} / ${j.skipped} / ${j.dup}</td>
                           <td data-label="状态"><span class="badge ${j.status === '解析失败' ? 'badge-danger' : 'badge-brand'}">${j.status}</span></td>
                           <td data-label="清理">${j.cosStatus}</td>
                           <td data-label="操作">${j.status === '解析失败' ? `<button type="button" class="btn btn-xs btn-primary" data-jump-tpl="alipay_offline">调整模板</button>` : '—'}</td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>
             </section>`
          : ''
      }

      ${
        ui.reconcileTab === 'templates'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">解析模板脱敏 CSV 样本测试与发布</h2>
                   <p class="panel-sub">发布后新导入任务立即读取已发布模板版本</p>
                 </div>
                 <div style="display:flex;gap:6px;">
                   <button type="button" class="btn btn-sm ${ui.selectedTemplate === 'wechat_offline' ? 'btn-primary' : ''}" data-pick-tpl="wechat_offline">微信模板 (${state.parserTemplates.wechat_offline.version})</button>
                   <button type="button" class="btn btn-sm ${ui.selectedTemplate === 'alipay_offline' ? 'btn-primary' : ''}" data-pick-tpl="alipay_offline">支付宝模板 (${state.parserTemplates.alipay_offline.version})</button>
                 </div>
               </div>
               <div class="grid-2">
                 <div class="field"><label for="tpl-enc">编码探测顺序</label><input id="tpl-enc" class="input mono" value="${U.escapeHtml(tpl.encodingPriority)}" /></div>
                 <div class="field"><label for="tpl-ign">忽略交易状态</label><input id="tpl-ign" class="input" value="${U.escapeHtml(tpl.ignoredStatuses)}" /></div>
               </div>
               <div class="field">
                 <label for="tpl-head">CSV 表头映射列（逗号分隔）</label>
                 <textarea id="tpl-head" class="textarea mono">${U.escapeHtml(tpl.headerMatch)}</textarea>
               </div>
               <div style="display:flex;gap:10px;">
                 <button type="button" class="btn btn-soft btn-sm" id="btn-test-tpl">🧪 运行脱敏 CSV 样本测试</button>
                 <button type="button" class="btn btn-primary btn-sm" id="btn-publish-tpl" disabled>🚀 发布解析模板</button>
               </div>
               <div id="tpl-test-out" role="status"></div>
             </section>`
          : ''
      }

      ${
        ui.reconcileTab === 'exports'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">按月份导出预算桶级聚合 CSV（PRD §13）</h2>
                   <p class="panel-sub">仅含平台级 5 大预算桶聚合额度与使用率，不含任何单用户私人流水明细</p>
                 </div>
                 <div class="filter-bar">
                   <input id="exp-agg-month" type="month" class="input" value="${ui.exportAggMonth}" aria-label="导出月份" />
                   <button type="button" class="btn btn-primary btn-sm" id="btn-export-agg">📥 导出预算桶聚合 CSV</button>
                 </div>
               </div>
               <div class="callout callout-brand">
                 导出字段预览：<code>业务月份, 预算大桶代码, 预算大桶名称, 考核周期, 活跃账本数, 平台聚合预算额(元), 平台聚合已用额(元)</code>
               </div>
             </section>`
          : ''
      }
    `;
  }

  function bindReconcilePage() {
    U.bindTablist(document.getElementById('reconcile-tablist'), (tab) => {
      ui.reconcileTab = tab;
      renderAll();
    });
    document.getElementById('btn-run-check')?.addEventListener('click', () => {
      state.reconcileResult.ledgerId = document.getElementById('rec-ledger-id').value.trim() || 'LDG-10081';
      state.reconcileResult.checkedAt = U.nowTimestamp();
      U.showToast(`已完成 ${state.reconcileResult.ledgerId} 账务与原付款删除一致性检查`, 'success');
      renderAll();
    });
    document.getElementById('btn-run-recalc')?.addEventListener('click', () => {
      openHighRiskConfirm(
        `受控重建预算已用缓存 · ${state.reconcileResult.ledgerId}`,
        `<div class="callout callout-amber">将仅根据已确认有效流水（扣除已删除原付款）重建月度预算大桶已用缓存，不改动任何账户基准或原始流水。</div>`,
        (reason) => {
          const item = state.reconcileResult.items.find((i) => i.status !== '通过');
          if (item) {
            item.status = '通过';
            item.detail = '已受控重建预算已用缓存，与有效流水 100% 一致（偏差 ¥0）';
          }
          appendAudit('账务核对', '重建预算已用缓存', state.reconcileResult.ledgerId, reason, { cacheDiffYuan: 98 }, { cacheDiffYuan: 0 });
          U.showToast('预算已用缓存重建完成并记入审计日志', 'success');
          renderAll();
        }
      );
    });
    document.querySelectorAll('[data-jump-tpl]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.selectedTemplate = b.dataset.jumpTpl;
        ui.reconcileTab = 'templates';
        renderAll();
      })
    );
    document.querySelectorAll('[data-pick-tpl]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.selectedTemplate = b.dataset.pickTpl;
        renderAll();
      })
    );

    const out = document.getElementById('tpl-test-out');
    const pubBtn = document.getElementById('btn-publish-tpl');
    const fields = {
      encodingPriority: document.getElementById('tpl-enc'),
      ignoredStatuses: document.getElementById('tpl-ign'),
      headerMatch: document.getElementById('tpl-head'),
    };
    let testedDraft = null;
    Object.values(fields).forEach((f) =>
      f?.addEventListener('input', () => {
        testedDraft = null;
        if (pubBtn) pubBtn.disabled = true;
      })
    );
    document.getElementById('btn-test-tpl')?.addEventListener('click', () => {
      const sample = PARSER_SAMPLES[ui.selectedTemplate];
      const draft = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value.trim()]));
      const issues = checkParserSample(sample, draft);
      testedDraft = issues.length ? null : draft;
      pubBtn.disabled = !testedDraft;
      out.innerHTML = issues.length
        ? `<div class="callout callout-danger"><strong>样本测试未通过：</strong>${issues.map(U.escapeHtml).join('；')}</div>`
        : `<div class="callout callout-brand"><strong>脱敏 CSV 样本测试通过：</strong>列映射与状态过滤准确，允许发布新版本。</div>`;
    });
    pubBtn?.addEventListener('click', () => {
      if (!testedDraft) return;
      const tpl = state.parserTemplates[ui.selectedTemplate];
      const oldVer = tpl.version;
      const nextVer = 'v' + (Number(oldVer.replace('v', '')) + 0.1).toFixed(1);
      openHighRiskConfirm(
        `发布解析模板 · ${tpl.name} ${nextVer}`,
        `<div class="callout callout-brand">发布后小程序新发起的离线账单导入将立即读取 ${nextVer}。</div>`,
        (reason) => {
          Object.assign(tpl, testedDraft, { version: nextVer, updatedAt: U.nowTimestamp().slice(0, 16) });
          appendAudit('账单导入', '发布解析模板', `${ui.selectedTemplate}:${nextVer}`, reason, { version: oldVer }, { version: nextVer });
          U.showToast(`已发布 ${tpl.name} ${nextVer}`, 'success');
          renderAll();
        }
      );
    });

    document.getElementById('exp-agg-month')?.addEventListener('change', (e) => {
      ui.exportAggMonth = e.target.value;
    });
    document.getElementById('btn-export-agg')?.addEventListener('click', () => {
      const m = document.getElementById('exp-agg-month')?.value || '2026-11';
      openHighRiskConfirm(
        `导出 ${m} 预算桶级聚合 CSV`,
        `<div class="callout callout-blue">将按月导出平台 5 大预算桶聚合统计 CSV 并留存审计记录。</div>`,
        (reason) => {
          U.downloadCsv(`liberty-bucket-aggregate-${m}.csv`, [
            ['月份', '预算桶代码', '预算桶名称', '考核周期', '平台聚合预算额(元)', '平台聚合已用额(元)'],
            [m, 'essential', '基础必要生活', '按月考核', 2840000, 2410000],
            [m, 'flexible', '弹性生活与出行', '按月考核', 1340000, 1180000],
            [m, 'protection', '保障与防风险', '按年滚存考核', 3780000, 1920000],
            [m, 'growth', '成长与个人事业', '按月考核', 276000, 194000],
            [m, 'savings', '储蓄目标', '单列目标', 3116000, 0],
          ]);
          appendAudit('账务核对', '导出桶级聚合CSV', `bucket_agg:${m}`, reason, {}, { month: m, buckets: 5 });
          U.showToast(`已下载 ${m} 预算桶级聚合 CSV`, 'success');
          renderAll();
        }
      );
    });
  }

  // =========================================================================
  // §14 预算桶、分类字典与业务参数配置（分类启停实时联动小程序）
  // =========================================================================
  function renderConfigsPage() {
    const sum = Number(state.buckets.reduce((s, b) => s + Number(b.defaultRatio || 0), 0).toFixed(2));
    const valid = Math.abs(sum - 100) < 0.001;

    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">5 大预算桶默认比例配置（发布时合计须为 100%）</h2>
            <p class="panel-sub">仅供新账本默认参考，不覆盖用户已自定义保存的个人预算</p>
          </div>
          <span class="badge ${valid ? 'badge-brand' : 'badge-danger'}">当前合计：${sum}% ${valid ? '✓' : '（须等于 100%）'}</span>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="bkt-cap">
          <table class="data-table">
            <caption id="bkt-cap" class="visually-hidden">5大预算桶默认比例表</caption>
            <thead>
              <tr><th>预算大桶</th><th>考核周期</th><th>默认比例 (%)</th><th>口径说明</th></tr>
            </thead>
            <tbody>
              ${state.buckets
                .map(
                  (b) => `<tr>
                    <th>${b.name}</th>
                    <td data-label="周期">${b.cycle}</td>
                    <td data-label="默认比例"><input type="number" step="0.5" min="0" max="100" class="input num" style="width:94px;" data-cfg-bkt="${b.code}" value="${b.defaultRatio}" aria-label="${b.name}默认比例" /></td>
                    <td data-label="说明">${b.desc}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">10 项普通支出分类字典与启停控制（联动小程序候选）</h2>
            <p class="panel-sub">停用分类影响小程序新记账候选（如停用「餐饮」，小程序新建支出将提示手选其他可用分类）；历史流水保留原分类代码；工作垫付专享「交通/餐饮/用品/用工」独立台账分类</p>
          </div>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="cat-cap">
          <table class="data-table">
            <caption id="cat-cap" class="visually-hidden">10项普通支出分类表</caption>
            <thead>
              <tr><th>分类代码</th><th>主分类名称</th><th>归属预算桶</th><th>二级子类</th><th>启停状态（实时联动小程序）</th></tr>
            </thead>
            <tbody>
              ${state.categories
                .map(
                  (c) => `<tr>
                    <th class="mono">${c.code}</th>
                    <td data-label="主分类"><strong>${c.name}</strong>${c.code === 'dining' ? ' <span class="badge badge-brand">普通支出默认</span>' : ''}</td>
                    <td data-label="归属桶">${state.buckets.find((b) => b.code === c.bucket)?.name || c.bucket}</td>
                    <td data-label="子类">${c.subs.join('、')}</td>
                    <td data-label="状态">
                      <label style="display:inline-flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;">
                        <input type="checkbox" switch data-cat-active="${c.code}" ${c.active ? 'checked' : ''} />
                        <span>${c.active ? '启用中' : '已停用'}</span>
                      </label>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">提醒与复盘业务参数</h2>
            <button type="button" class="btn btn-primary btn-sm" id="btn-publish-cfg" ${valid ? '' : 'disabled'}>填写原因并发布新版本</button>
          </div>
          <div class="grid-2">
            <div class="field"><label for="p-renew">续费提前提醒天数</label><input id="p-renew" type="number" class="input num" value="${state.systemParams.renewalAdvanceDays}" /></div>
            <div class="field"><label for="p-ai7">复盘最少实记自然日</label><input id="p-ai7" type="number" class="input num" value="${state.systemParams.aiMinRecordedDays}" /></div>
            <div class="field"><label for="p-wip">并行项目默认上限 (三期)</label><input id="p-wip" type="number" class="input num" value="${state.systemParams.projectWipLimit}" /></div>
            <div class="field"><label for="p-sleep">连续两周睡眠阈值 h (三期)</label><input id="p-sleep" type="number" step="0.5" class="input num" value="${state.systemParams.sleepAlertHours}" /></div>
          </div>
        </section>

        <section class="panel">
          <h2 class="panel-title">配置版本发布记录与回滚</h2>
          ${state.configVersions
            .map(
              (v) => `<div class="callout ${v.active ? 'callout-brand' : ''}" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <div><strong>${v.version}</strong> · ${v.publishedAt}<br />${U.escapeHtml(v.diff)}</div>
                ${v.active ? '<span class="badge badge-brand">当前生效</span>' : `<button type="button" class="btn btn-xs" data-rollback-ver="${v.version}">回滚</button>`}
              </div>`
            )
            .join('')}
        </section>
      </div>
    `;
  }

  function bindConfigsPage() {
    document.querySelectorAll('[data-cfg-bkt]').forEach((inp) =>
      inp.addEventListener('change', (e) => {
        const b = state.buckets.find((x) => x.code === e.target.dataset.cfgBkt);
        if (b) b.defaultRatio = Number(e.target.value || 0);
        renderAll();
      })
    );
    document.querySelectorAll('[data-cat-active]').forEach((cb) =>
      cb.addEventListener('change', (e) => {
        const c = state.categories.find((x) => x.code === e.target.dataset.catActive);
        if (c) {
          c.active = e.target.checked;
          const disabledCategories = state.categories.filter((x) => !x.active).map((x) => x.code);
          U.writeBridge({ disabledCategories });
          U.showToast(`「${c.name}」已${c.active ? '启用' : '停用'}，小程序新建支出候选已同步更新`, 'success');
          renderAll();
        }
      })
    );
    document.getElementById('btn-publish-cfg')?.addEventListener('click', () => {
      const nextParams = {
        ...state.systemParams,
        renewalAdvanceDays: Number(document.getElementById('p-renew').value || 3),
        aiMinRecordedDays: Number(document.getElementById('p-ai7').value || 7),
        projectWipLimit: Number(document.getElementById('p-wip').value || 2),
        sleepAlertHours: Number(document.getElementById('p-sleep').value || 6.5),
      };
      const curVer = state.configVersions[0].version;
      const nextVer = 'v' + (Number(curVer.replace('v', '')) + 0.1).toFixed(1);
      openHighRiskConfirm(
        `发布业务配置版本 ${nextVer}`,
        `<div class="callout callout-brand">5 大桶默认比例合计校验为 100%，即将生成新配置版本 ${nextVer}。</div>`,
        (reason) => {
          const prev = { ...state.systemParams };
          state.systemParams = nextParams;
          state.configVersions.forEach((v) => (v.active = false));
          state.configVersions.unshift({ version: nextVer, publishedAt: U.nowTimestamp().slice(0, 16), diff: reason, active: true });
          appendAudit('字典与参数', '发布配置版本', `config_versions:${nextVer}`, reason, prev, nextParams);
          U.showToast(`配置版本 ${nextVer} 已发布`, 'success');
          renderAll();
        }
      );
    });
    document.querySelectorAll('[data-rollback-ver]').forEach((b) =>
      b.addEventListener('click', () => {
        const ver = b.dataset.rollbackVer;
        openHighRiskConfirm(
          `回滚至历史配置版本 ${ver}`,
          `<div class="callout callout-amber">确认后将切换当前生效配置版本为 ${ver} 并记录回滚原因。</div>`,
          (reason) => {
            state.configVersions.forEach((v) => (v.active = v.version === ver));
            appendAudit('字典与参数', '回滚配置版本', `config_versions:${ver}`, reason, {}, { activeVersion: ver });
            U.showToast(`已回滚至 ${ver}`, 'warn');
            renderAll();
          }
        );
      })
    );
  }

  // =========================================================================
  // §15 AI 服务、语音转写与归类规则管理（含手选医疗冲突测试 & 主备 ASR 路由）
  // =========================================================================
  function evaluateAdminPhraseTest(phrase, handCat) {
    const t = (phrase || '').trim();
    if (!t) return null;
    if (/父母.*险|长辈.*险|百万医疗险|重疾险|意外险|保费/.test(t)) {
      const sub = /父母|爸妈|长辈/.test(t) ? '长辈' : '本人';
      const conflict = Boolean(handCat && handCat !== 'insurance');
      const handName = state.categories.find((c) => c.code === handCat)?.name || handCat;
      return {
        conflict,
        suggestion: `保险 · ${sub}`,
        explanation: conflict
          ? `检测到冲突（当前手选「${handName}」）：短语含商业保险续费属性，应建议「保险 · ${sub}」，归入「保障与防风险」全年滚存考核，避免误计入日常门诊医疗。`
          : `命中确定性保费规则：建议「保险 · ${sub}」（保障与防风险大桶）。`,
      };
    }
    if (/油条|豆浆|午饭|晚餐|外卖|买菜/.test(t)) {
      const conflict = Boolean(handCat && handCat !== 'dining');
      return {
        conflict,
        suggestion: '餐饮 · 日常用餐',
        explanation: '识别日常餐饮短语，数量词（如“两根”）自动排除不误判为金额。',
      };
    }
    return {
      conflict: false,
      suggestion: `交由快模型 ${state.aiConfig.fastModel} 推理`,
      explanation: '未命中本地确定性规则，脱敏手机号/卡号/长单号后交由文本快模型分类。',
    };
  }

  function renderAiAdminPage() {
    const testRes = evaluateAdminPhraseTest(ui.phraseInput, ui.phraseHandPickedCat);
    const logs = state.aiLogs.filter((l) => ui.aiTaskFilter === '全部' || l.task === ui.aiTaskFilter);

    return `
      <div class="grid-2">
        <!-- 消费短语在线测试与归类规则表 -->
        <section class="panel">
          <div>
            <h2 class="panel-title">消费短语在线测试与冲突纠错验证（PRD §15）</h2>
            <p class="panel-sub">验收算例：「父母百万医疗险续费 380」手选医疗时，应建议「保险 · 长辈」</p>
          </div>

          <div style="display:grid;grid-template-columns:1.4fr 1fr auto;gap:8px;align-items:end;">
            <div class="field">
              <label for="phrase-test-in">测试消费短语</label>
              <input id="phrase-test-in" class="input" value="${U.escapeHtml(ui.phraseInput)}" />
            </div>
            <div class="field">
              <label for="phrase-hand-cat">模拟用户手选分类</label>
              <select id="phrase-hand-cat" class="select">
                <option value="">未手选</option>
                ${state.categories.map((c) => `<option value="${c.code}" ${ui.phraseHandPickedCat === c.code ? 'selected' : ''}>${c.name}</option>`).join('')}
              </select>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-run-phrase-test">在线测试</button>
          </div>

          ${
            testRes
              ? `<div class="callout ${testRes.conflict ? 'callout-danger' : 'callout-brand'}">
                   <strong>分类建议：${U.escapeHtml(testRes.suggestion)}</strong>
                   ${testRes.conflict ? '<span class="badge badge-danger" style="margin-left:6px;">冲突纠错命中</span>' : '<span class="badge badge-brand" style="margin-left:6px;">归类一致</span>'}<br />
                   ${U.escapeHtml(testRes.explanation)}
                 </div>`
              : ''
          }

          <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="rule-cap">
            <table class="data-table">
              <caption id="rule-cap" class="visually-hidden">确定性归类与冲突规则表</caption>
              <thead>
                <tr><th>规则 ID</th><th>类型</th><th>匹配关键词</th><th>建议目标分类</th></tr>
              </thead>
              <tbody>
                ${state.aiRules
                  .map(
                    (r) => `<tr>
                      <th class="mono">${r.id}</th>
                      <td data-label="类型"><span class="badge ${r.kind === '冲突纠错' ? 'badge-terracotta' : 'badge-brand'}">${r.kind}</span></td>
                      <td data-label="关键词" style="font-size:11.5px;">${U.escapeHtml(r.keywords)}</td>
                      <td data-label="建议分类"><strong>${U.escapeHtml(r.target)}</strong></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>

        <!-- 主备 ASR 模型路由、热词与紧急降级开关 -->
        <section class="panel">
          <div>
            <h2 class="panel-title">主备 ASR 路由状态、模型参数与紧急降级</h2>
            <p class="panel-sub">实时展示服务端主备语音识别路由与私有语音桶策略；快模型与紧急降级开关实时同步小程序全站 10 模块语音与文本快记</p>
          </div>

          <div class="callout callout-brand" style="font-size:12px;">
            • <strong>主 ASR 路由：</strong>${U.escapeHtml(state.aiConfig.primaryAsr)}<br />
            • <strong>备 ASR 路由：</strong>${U.escapeHtml(state.aiConfig.backupAsr)}<br />
            • <strong>音频存储边界：</strong>${U.escapeHtml(state.aiConfig.voiceBucket)}
          </div>

          <div class="grid-2">
            <div class="field"><label for="ai-fast-model">语音/文本快记拆卡快模型</label><input id="ai-fast-model" class="input mono" value="${U.escapeHtml(state.aiConfig.fastModel)}" /></div>
            <div class="field"><label for="ai-pro-model">高阶月度复盘模型（7天门控）</label><input id="ai-pro-model" class="input mono" value="${U.escapeHtml(state.aiConfig.proModel)}" /></div>
            <div class="field"><label for="ai-timeout">超时阈值（秒）</label><input id="ai-timeout" type="number" class="input num" value="${state.aiConfig.timeoutSec}" /></div>
            <div class="field"><label for="ai-quota">单用户日配额</label><input id="ai-quota" type="number" class="input num" value="${state.aiConfig.dailyUserQuota}" /></div>
          </div>

          <div class="field">
            <label>ASR 专有热词列表</label>
            <div class="hotword-list">
              ${state.asrHotwords
                .map(
                  (w) => `<span class="hotword-pill">${U.escapeHtml(w)} <button type="button" data-rm-hw="${U.escapeHtml(w)}" aria-label="移除热词 ${U.escapeHtml(w)}">×</button></span>`
                )
                .join('')}
            </div>
            <div style="display:flex;gap:8px;margin-top:4px;">
              <input id="hw-new-input" class="input" placeholder="新增热词，如：原付款删除" />
              <button type="button" class="btn btn-soft btn-sm" id="btn-add-hw">添加热词</button>
            </div>
          </div>

          <div class="switch-row" style="padding:10px 12px;background:var(--bg-canvas);border:1px solid var(--border-subtle);border-radius:8px;">
            <label for="ai-emg-fallback" style="font-size:12.5px;font-weight:600;cursor:pointer;">
              开启紧急降级开关
              <small style="display:block;font-weight:400;color:var(--ink-tertiary);">开启后小程序语音转写提示暂不可用，语音与文本快记自动切换本地确定性规则与手填模式（实时联动）</small>
            </label>
            <input id="ai-emg-fallback" type="checkbox" switch ${state.aiConfig.emergencyFallback ? 'checked' : ''} />
          </div>

          <button type="button" class="btn btn-primary btn-sm" id="btn-save-ai-cfg">保存 AI 与语音配置</button>
        </section>
      </div>

      <!-- AI 调用日志 -->
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">AI 与语音调用脱敏日志（记录单次实际调用模型与脱敏命中数）</h2>
          </div>
          <select id="ai-task-filter" class="select" style="width:auto;" aria-label="按任务筛选日志">
            <option value="全部" ${ui.aiTaskFilter === '全部' ? 'selected' : ''}>全部任务</option>
            <option value="文本快记拆卡" ${ui.aiTaskFilter === '文本快记拆卡' ? 'selected' : ''}>文本快记拆卡</option>
            <option value="语音转写+拆卡合并" ${ui.aiTaskFilter === '语音转写+拆卡合并' ? 'selected' : ''}>语音转写+拆卡合并</option>
            <option value="语音转写主备切换" ${ui.aiTaskFilter === '语音转写主备切换' ? 'selected' : ''}>语音转写主备切换</option>
            <option value="实时分类/冲突纠错" ${ui.aiTaskFilter === '实时分类/冲突纠错' ? 'selected' : ''}>实时分类/冲突纠错</option>
            <option value="月度复盘" ${ui.aiTaskFilter === '月度复盘' ? 'selected' : ''}>月度复盘</option>
          </select>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="ai-log-cap">
          <table class="data-table">
            <caption id="ai-log-cap" class="visually-hidden">AI调用日志表</caption>
            <thead>
              <tr><th>请求 ID</th><th>任务</th><th>实际调用模型</th><th>耗时</th><th>脱敏命中数</th><th>执行状态</th><th>说明</th></tr>
            </thead>
            <tbody>
              ${logs
                .map(
                  (l) => `<tr>
                    <th class="mono">${l.reqId}</th>
                    <td data-label="任务">${l.task}</td>
                    <td data-label="模型" class="mono">${l.model}</td>
                    <td data-label="耗时" class="num">${l.latencyMs}ms</td>
                    <td data-label="脱敏命中" class="num">${l.redactHits}</td>
                    <td data-label="状态"><span class="badge ${l.status === '成功' ? 'badge-brand' : 'badge-amber'}">${l.status}</span></td>
                    <td data-label="说明">${U.escapeHtml(l.note)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function bindAiAdminPage() {
    const runPhrase = () => {
      ui.phraseInput = document.getElementById('phrase-test-in').value;
      ui.phraseHandPickedCat = document.getElementById('phrase-hand-cat').value;
      renderAll();
    };
    U.bindImeSafeEnter(document.getElementById('phrase-test-in'), runPhrase);
    document.getElementById('phrase-hand-cat')?.addEventListener('change', runPhrase);
    document.getElementById('btn-run-phrase-test')?.addEventListener('click', runPhrase);

    document.querySelectorAll('[data-rm-hw]').forEach((b) =>
      b.addEventListener('click', () => {
        state.asrHotwords = state.asrHotwords.filter((w) => w !== b.dataset.rmHw);
        renderAll();
      })
    );
    const addHw = () => {
      const v = (document.getElementById('hw-new-input').value || '').trim();
      if (v && !state.asrHotwords.includes(v)) {
        state.asrHotwords.push(v);
        U.showToast(`已新增 ASR 热词「${v}」`, 'success');
        renderAll();
      }
    };
    U.bindImeSafeEnter(document.getElementById('hw-new-input'), addHw);
    document.getElementById('btn-add-hw')?.addEventListener('click', addHw);

    document.getElementById('btn-save-ai-cfg')?.addEventListener('click', () => {
      const prev = { ...state.aiConfig };
      state.aiConfig.fastModel = document.getElementById('ai-fast-model').value.trim() || 'glm-4-flash';
      state.aiConfig.proModel = document.getElementById('ai-pro-model').value.trim() || 'glm-4-plus';
      state.aiConfig.timeoutSec = Number(document.getElementById('ai-timeout').value || 6);
      state.aiConfig.dailyUserQuota = Number(document.getElementById('ai-quota').value || 100);
      state.aiConfig.emergencyFallback = Boolean(document.getElementById('ai-emg-fallback').checked);
      U.writeBridge({ emergencyFallback: state.aiConfig.emergencyFallback });
      appendAudit('AI与语音', '保存AI与语音设置', 'ai_runtime_configs', '更新模型参数与紧急降级开关', prev, state.aiConfig);
      U.showToast('AI 与语音设置已保存并同步至小程序端', 'success');
      renderAll();
    });

    document.getElementById('ai-task-filter')?.addEventListener('change', (e) => {
      ui.aiTaskFilter = e.target.value;
      renderAll();
    });
  }

  // =========================================================================
  // §16 预警定时任务、消息投递与系统公告（公告实时同步小程序控制台）
  // =========================================================================
  function renderJobsPage() {
    return `
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">小程序系统公告发布与撤回（PRD §16）</h2>
              <p class="panel-sub">发布或撤回后，小程序端刷新立即展示最新生效公告</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-new-ann">＋ 发布新公告</button>
          </div>
          ${state.announcements
            .map(
              (a) => `<div class="callout ${a.status === '展示中' ? 'callout-brand' : ''}" style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                <div>
                  <span class="badge ${a.status === '展示中' ? 'badge-brand' : 'badge-muted'}">${a.status}</span>
                  <span class="badge badge-muted">${a.type}</span>
                  <div style="margin-top:4px;font-weight:650;color:var(--ink-primary);">${U.escapeHtml(a.title)}</div>
                  <div class="panel-sub">${a.window}</div>
                </div>
                ${a.status === '展示中' ? `<button type="button" class="btn btn-xs btn-danger-soft" data-withdraw-ann="${a.id}">撤回</button>` : ''}
              </div>`
            )
            .join('')}
        </section>

        <section class="panel">
          <div>
            <h2 class="panel-title">任务执行、导入清理补偿与投递记录</h2>
            <p class="panel-sub">手动清理补偿更新导入任务记录并留审计；定时自动清理与微信订阅消息投递随三期验收</p>
          </div>
          ${state.cronJobs
            .map(
              (c) => `<div class="callout" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <div>
                  <strong>${c.name}</strong>（<span class="mono">${c.schedule}</span>）<br />
                  最近：${c.lastRun} · ${U.escapeHtml(c.result)}
                </div>
                <button type="button" class="btn btn-soft btn-xs" data-comp-job="${c.id}">手动清理补偿</button>
              </div>`
            )
            .join('')}

          <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="deliv-cap">
            <table class="data-table">
              <caption id="deliv-cap" class="visually-hidden">消息投递记录表</caption>
              <thead><tr><th>记录 ID</th><th>类型 / 通道</th><th>防重键</th><th>状态</th></tr></thead>
              <tbody>
                ${state.deliveries
                  .map(
                    (d) => `<tr>
                      <th class="mono">${d.id}</th>
                      <td data-label="通道">${d.type} · ${d.channel}</td>
                      <td data-label="防重键" class="mono">${d.dedupeKey}</td>
                      <td data-label="状态"><span class="badge badge-brand">${d.status}</span></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  function syncActiveAnnouncementToBridge() {
    const active = state.announcements.find((a) => a.status === '展示中') || null;
    U.writeBridge({
      activeAnnouncement: active ? { id: active.id, type: active.type, title: active.title } : null,
    });
  }

  function bindJobsPage() {
    document.querySelectorAll('[data-withdraw-ann]').forEach((b) =>
      b.addEventListener('click', () => {
        const a = state.announcements.find((x) => x.id === b.dataset.withdrawAnn);
        if (!a) return;
        a.status = '已撤回';
        syncActiveAnnouncementToBridge();
        appendAudit('预警与公告', '撤回公告', a.id, '撤回小程序展示公告', { status: '展示中' }, { status: '已撤回' });
        U.showToast('公告已撤回，小程序控制台顶条已同步更新', 'warn');
        renderAll();
      })
    );
    document.getElementById('btn-new-ann')?.addEventListener('click', () => {
      openModal(
        '发布小程序公告',
        `<div class="field"><label for="ann-title">公告标题正文</label><input id="ann-title" class="input" value="系统提示：月底全额/差额补录后请核对储蓄卡余额校准" autofocus /></div>
         <div class="field"><label for="ann-type">公告分类</label><select id="ann-type" class="select"><option>版本更新</option><option>导入提示</option><option>维护通知</option></select></div>`,
        `<button type="button" class="btn btn-sm" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-ann">发布并同步小程序</button>`
      );
      document.getElementById('btn-confirm-ann')?.addEventListener('click', () => {
        const title = document.getElementById('ann-title').value.trim();
        if (!title) return;
        const id = 'ANN-' + Date.now().toString().slice(-5);
        state.announcements.unshift({
          id,
          title,
          type: document.getElementById('ann-type').value,
          window: '2026-12-04 ~ 2026-12-31',
          status: '展示中',
        });
        syncActiveAnnouncementToBridge();
        appendAudit('预警与公告', '发布公告', id, title, {}, { status: '展示中' });
        document.getElementById('admin-modal').close('confirm');
        U.showToast('公告已发布，切换至小程序端即可看到最新顶条公告', 'success');
        renderAll();
      });
    });
    document.querySelectorAll('[data-comp-job]').forEach((b) =>
      b.addEventListener('click', () => {
        const c = state.cronJobs.find((x) => x.id === b.dataset.compJob);
        openHighRiskConfirm(
          `执行手动清理补偿 · ${c.id}`,
          `<div class="callout callout-amber">将更新超时滞留的导入任务清理状态并写入审计日志。</div>`,
          (reason) => {
            c.lastRun = U.nowTimestamp();
            state.importJobs.forEach((j) => {
              if (j.cosStatus.includes('待手动')) j.cosStatus = '已手动补偿清理';
            });
            appendAudit('预警与公告', '手动清理补偿', c.id, reason, {}, { compensatedAt: c.lastRun });
            U.showToast('手动清理补偿已完成并记录审计日志', 'success');
            renderAll();
          }
        );
      })
    );
  }

  // =========================================================================
  // §17 操作审计日志（只读不可篡改 + 前后脱敏快照对比 + CSV 导出）
  // =========================================================================
  function renderAuditPage() {
    const modules = ['全部', '认证会话', '用户与家庭', '账务核对', '账单导入', '字典与参数', 'AI与语音', '预警与公告'];
    const logs = state.auditLogs.filter((l) => ui.auditModuleFilter === '全部' || l.module === ui.auditModuleFilter);

    return `
      <section class="panel">
        <div class="callout callout-brand" style="font-size:12px;">
          <strong>数据库不可篡改审计保障（PRD §17）：</strong>迁移脚本通过 PostgreSQL 触发器强制拒绝审计表 <code>UPDATE</code> / <code>DELETE</code> 并收敛服务角色改删权限；后台所有高危业务变更与审计写入均通过 <code>db.transaction</code> 同事务原子提交。
        </div>

        <div class="panel-head">
          <div>
            <h2 class="panel-title">操作审计日志检索（共 ${logs.length} 条）</h2>
            <p class="panel-sub">支持按模块筛选、查看前后脱敏快照对比与导出 CSV</p>
          </div>
          <div class="filter-bar">
            <select id="aud-mod-filter" class="select" aria-label="选择操作模块">
              ${modules.map((m) => `<option value="${m}" ${ui.auditModuleFilter === m ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-soft btn-sm" id="btn-export-audit">📥 导出审计日志 CSV</button>
          </div>
        </div>

        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="aud-cap">
          <table class="data-table">
            <caption id="aud-cap" class="visually-hidden">操作审计日志表</caption>
            <thead>
              <tr><th>审计 ID</th><th>时间</th><th>IP</th><th>模块</th><th>动作</th><th>目标对象</th><th>登记原因</th><th>脱敏快照</th></tr>
            </thead>
            <tbody>
              ${logs
                .map(
                  (l) => `<tr>
                    <th class="mono">${l.id}</th>
                    <td data-label="时间" class="mono">${l.time}</td>
                    <td data-label="IP" class="mono">${l.ip}</td>
                    <td data-label="模块">${l.module}</td>
                    <td data-label="动作"><span class="badge badge-blue">${l.action}</span></td>
                    <td data-label="目标" class="mono">${U.escapeHtml(l.target)}</td>
                    <td data-label="原因">${U.escapeHtml(l.reason)}</td>
                    <td data-label="快照"><button type="button" class="btn btn-xs" data-view-diff="${l.id}">前后快照</button></td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function bindAuditPage() {
    document.getElementById('aud-mod-filter')?.addEventListener('change', (e) => {
      ui.auditModuleFilter = e.target.value;
      renderAll();
    });
    document.querySelectorAll('[data-view-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        const l = state.auditLogs.find((x) => x.id === b.dataset.viewDiff);
        openModal(
          `脱敏前后快照对比 · ${l.id}（${l.action}）`,
          `<div style="font-size:12px;color:var(--ink-secondary);">时间：${l.time} · 模块：${l.module} · 目标：<code>${U.escapeHtml(l.target)}</code><br />登记原因：${U.escapeHtml(l.reason)}</div>
           <div class="diff-grid">
             <div><div class="panel-sub">变更前脱敏快照</div><pre class="code-box">${U.escapeHtml(JSON.stringify(l.before, null, 2))}</pre></div>
             <div><div class="panel-sub">变更后脱敏快照</div><pre class="code-box">${U.escapeHtml(JSON.stringify(l.after, null, 2))}</pre></div>
           </div>`
        );
      })
    );
    document.getElementById('btn-export-audit')?.addEventListener('click', () => {
      U.downloadCsv('liberty-admin-audit-logs-20261204.csv', [
        ['审计ID', '时间', 'IP', '模块', '动作', '目标', '登记原因'],
        ...state.auditLogs.map((l) => [l.id, l.time, l.ip, l.module, l.action, l.target, l.reason]),
      ]);
      U.showToast('已导出审计日志 CSV', 'success');
    });
  }

  // =========================================================================
  // Auth & Shell Lifecycle
  // =========================================================================
  function renderAuthSwitch() {
    document.getElementById('admin-login-view').hidden = state.authenticated;
    document.getElementById('admin-shell-view').hidden = !state.authenticated;
  }

  function renderAll() {
    renderAuthSwitch();
    if (!state.authenticated) return;

    const nav = document.getElementById('admin-nav');
    nav.innerHTML = NAV_ITEMS.map(
      (it) => `<button type="button" class="admin-nav-btn ${ui.page === it.id ? 'active' : ''}" data-admin-nav="${it.id}">
        <span><span class="mono" style="opacity:.65;margin-right:6px;">${it.num}</span>${it.title}</span>
      </button>`
    ).join('');
    nav.querySelectorAll('[data-admin-nav]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.adminNav))
    );

    const cur = NAV_ITEMS.find((i) => i.id === ui.page) || NAV_ITEMS[0];
    document.getElementById('admin-page-title').textContent = cur.title;
    const alerts = countAlerts();
    const pill = document.getElementById('admin-alert-pill');
    pill.textContent = alerts > 0 ? `待核对项 ${alerts}` : '一致性正常';
    pill.className = 'badge ' + (alerts > 0 ? 'badge-amber' : 'badge-brand');

    const map = {
      overview: [renderOverview, bindOverview],
      users: [renderUsersPage, bindUsersPage],
      reconcile: [renderReconcilePage, bindReconcilePage],
      configs: [renderConfigsPage, bindConfigsPage],
      ai: [renderAiAdminPage, bindAiAdminPage],
      jobs: [renderJobsPage, bindJobsPage],
      audit: [renderAuditPage, bindAuditPage],
    };
    const [renderFn, bindFn] = map[ui.page] || map.overview;
    const contentEl = document.getElementById('admin-content');
    contentEl.innerHTML = renderFn();
    U.enhanceSwitches(contentEl);
    bindFn();
  }

  function init() {
    document.getElementById('login-brand-mark').innerHTML = U.libertyMarkSvg(30, false);
    document.getElementById('sidebar-brand-mark').innerHTML = U.libertyMarkSvg(26, true);
    document.querySelectorAll('dialog').forEach(U.attachDialogEnhancements);

    document.getElementById('btn-admin-logout')?.addEventListener('click', () => {
      appendAudit('认证会话', '退出登录', 'ENV:ADMIN_USERNAME', '固定管理员主动结束管理会话', { session: 'active' }, { session: 'closed' });
      state.authenticated = false;
      renderAuthSwitch();
      U.showToast('已退出管理员会话', 'success');
    });

    const fb = document.getElementById('login-feedback');
    document.getElementById('admin-login-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.lockedUntil && Date.now() < state.lockedUntil) {
        fb.innerHTML = `<div class="callout callout-danger">已连续 5 次失败，处于 15 分钟锁定期（刷新页面可重置演示状态）。</div>`;
        return;
      }
      const u = document.getElementById('adm-user').value.trim();
      const p = document.getElementById('adm-pass').value;
      if (u === 'admin' && p === 'liberty-admin') {
        state.authenticated = true;
        state.failedAttempts = 0;
        state.loginTime = U.nowTimestamp();
        appendAudit('认证会话', '登录成功', 'ENV:ADMIN_USERNAME', 'scrypt 口令哈希比对通过', { session: 'none' }, { session: 'active' });
        fb.innerHTML = '';
        U.showToast('管理员身份验证通过', 'success');
        navigate(ui.page);
      } else {
        state.failedAttempts++;
        appendAudit('认证会话', '登录失败', 'ENV:ADMIN_USERNAME', `口令验证失败 (${state.failedAttempts}/5)`, {}, { failedAttempts: state.failedAttempts });
        if (state.failedAttempts >= 5) {
          state.lockedUntil = Date.now() + 15 * 60 * 1000;
          fb.innerHTML = `<div class="callout callout-danger">连续 5 次验证失败，已锁定 15 分钟并写入审计表！</div>`;
        } else {
          fb.innerHTML = `<div class="callout callout-amber">账号或口令错误（第 ${state.failedAttempts}/5 次；演示口令 liberty-admin）。</div>`;
        }
      }
    });

    document.getElementById('btn-test-wrong-pass')?.addEventListener('click', () => {
      document.getElementById('adm-pass').value = 'wrong-pass';
      document.getElementById('admin-login-form').requestSubmit();
    });

    const toggleBtn = document.getElementById('btn-toggle-pass-vis');
    toggleBtn?.addEventListener('click', () => {
      const inp = document.getElementById('adm-pass');
      const showing = inp.type === 'text';
      inp.type = showing ? 'password' : 'text';
      toggleBtn.setAttribute('aria-pressed', showing ? 'false' : 'true');
      toggleBtn.textContent = showing ? '显示口令' : '隐藏口令';
    });

    const h = (window.location.hash || '').replace('#', '');
    if (h === 'login') {
      state.authenticated = false;
    } else if (NAV_ITEMS.some((i) => i.id === h)) {
      state.authenticated = true; // Direct deep-link from hub opens target admin module smoothly!
      ui.page = h;
    }
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
