/* ==========================================================================
   LIBERTY OS — Web Admin Management System Prototype Logic (PRD §11–17)
   - Built-in fixed env admin account (no multi-admin / no RBAC)
   - Every sensitive / write operation dynamically appends immutable audit log
   ========================================================================== */

(function () {
  const U = window.LibertyUtils;
  const D = window.LibertyData;

  const state = JSON.parse(JSON.stringify(D.INITIAL_ADMIN_STATE));
  const ui = {
    page: 'overview',
    usersTab: 'users',
    reconcileTab: 'imports',
    selectedTemplate: 'wechat_offline',
    userKeyword: '',
    userStatus: '全部',
    aiTaskFilter: '全部',
    auditModuleFilter: '全部',
  };

  const NAV_ITEMS = [
    { id: 'overview', num: '11', title: '后台数据总览' },
    { id: 'users', num: '12', title: '用户、账本与家庭' },
    { id: 'reconcile', num: '13', title: '账务核对与账单导入' },
    { id: 'configs', num: '14', title: '预算桶、字典与参数' },
    { id: 'ai', num: '15', title: 'AI、语音与归类规则' },
    { id: 'jobs', num: '16', title: '预警任务、推送与公告' },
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
    const splitFields = (value) => value.split(/[,，\n]/).map((field) => field.trim()).filter(Boolean);
    const headers = splitFields(draft.headerMatch);
    const missing = sample.headers.filter((field) => !headers.includes(field));
    const unmatched = headers.filter((field) => !sample.headers.includes(field));
    const issues = [];
    if (missing.length) issues.push('缺少样本列：' + missing.join('、'));
    if (unmatched.length) issues.push('样本中找不到列：' + unmatched.join('、'));
    if (new Set(headers).size !== headers.length) issues.push('映射中存在重复列');
    const encodings = splitFields(draft.encodingPriority).map((encoding) => encoding.toUpperCase());
    if (!encodings.includes(sample.encoding)) issues.push('编码探测列表未包含 ' + sample.encoding);
    const ignoredStatuses = splitFields(draft.ignoredStatuses);
    const invalidStatuses = sample.statuses.slice(sample.validRows);
    if (invalidStatuses.some((status) => !ignoredStatuses.includes(status))) issues.push('部分未完成交易未被过滤');
    if (sample.statuses.slice(0, sample.validRows).some((status) => ignoredStatuses.includes(status))) issues.push('已完成交易被误过滤');
    return issues;
  }

  function appendAudit(moduleName, action, target, reason, beforeObj, afterObj) {
    const nextNum = 310 + state.auditLogs.length;
    state.auditLogs.unshift({
      id: 'AUD-' + nextNum,
      time: U.nowTimestamp(),
      ip: state.loginIp,
      module: moduleName,
      action,
      target,
      reason: reason || '内置固定管理员后台操作',
      before: beforeObj || {},
      after: afterObj || {},
    });
  }

  function openModal(title, bodyHtml, footHtml) {
    const dlg = document.getElementById('admin-modal');
    document.getElementById('admin-modal-title').textContent = title;
    document.getElementById('admin-modal-body').innerHTML = bodyHtml;
    document.getElementById('admin-modal-foot').innerHTML =
      footHtml || '<button type="button" class="btn btn-primary" data-close-dialog>关闭</button>';
    U.attachDialogEnhancements(dlg);
    dlg.querySelectorAll('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => dlg.close('cancel')));
    dlg.showModal();
    return dlg;
  }

  function openHighRiskConfirm(title, summaryHtml, onConfirm) {
    openModal(
      title,
      `${summaryHtml}
       <div class="field">
         <label for="hr-reason">操作原因 / 关联工单号（必填，将永久记入只读操作审计日志）</label>
         <input id="hr-reason" class="input" placeholder="如：工单 #TK-2088 用户反馈预算缓存差异，执行受控汇总重算" autofocus />
       </div>`,
      `<button type="button" class="btn" data-close-dialog>取消</button>
       <button type="button" class="btn btn-danger" id="btn-hr-submit">二次确认执行</button>`
    );
    document.getElementById('btn-hr-submit')?.addEventListener('click', () => {
      const reason = (document.getElementById('hr-reason').value || '').trim();
      if (!reason) {
        U.showToast('高危操作必须填写操作原因或工单编号', 'danger');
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
    if (state.cronJobs.some((c) => c.status !== '成功')) n++;
    return n;
  }

  // =========================================================================
  // PAGE 11: 后台数据总览 (PRD §11)
  // =========================================================================
  function renderOverview() {
    const mult = state.range === '1d' ? 0.16 : state.range === '30d' ? 3.8 : 1;
    const activeUsers = Math.round(186 * mult);
    const txTotal = Math.round(4280 * mult);
    return `
      <div class="panel-head">
        <div>
          <p class="panel-sub" style="margin:0;">口径更新：${U.nowTimestamp()} · C 端数据源仅含小程序端，隐私流水明细默认屏蔽</p>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-sm ${state.range === '1d' ? 'btn-primary' : ''}" data-range="1d">今日</button>
          <button type="button" class="btn btn-sm ${state.range === '7d' ? 'btn-primary' : ''}" data-range="7d">近 7 日</button>
          <button type="button" class="btn btn-sm ${state.range === '30d' ? 'btn-primary' : ''}" data-range="30d">近 30 日</button>
        </div>
      </div>

      <section class="metric-grid" aria-label="核心运行指标">
        <article class="metric-card">
          <span class="metric-label">总注册用户（微信 OpenID）</span>
          <span class="metric-value">1,248</span>
          <span class="metric-foot">活跃用户 ${activeUsers} · 正常率 99.2%</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">家庭协作组队</span>
          <span class="metric-value">164 / 21</span>
          <span class="metric-foot">活跃家庭 164 · 只读归档 21</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">区间记账流水总量</span>
          <span class="metric-value">${txTotal.toLocaleString('zh-CN')}</span>
          <span class="metric-foot">手动 52% · 语音 31% · 离线导入 17%</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">离线账单导入成功率</span>
          <span class="metric-value" style="color:var(--brand);">96.4%</span>
          <span class="metric-foot">微信 v2.4 / 支付宝 v2.1 解析模板</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">AI 与语音调用成功率</span>
          <span class="metric-value">98.7%</span>
          <span class="metric-foot">6s 超时降级率 1.3%（已自动回退手填）</span>
        </article>
        <article class="metric-card">
          <span class="metric-label">7 天硬门控拦截次数</span>
          <span class="metric-value" style="color:var(--accent-blue);">37</span>
          <span class="metric-foot">脱敏白名单拦截 100% 生效</span>
        </article>
      </section>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">每日记账与离线导入趋势</h2>
              <p class="panel-sub">展示小程序高频记账与离线导入波动</p>
            </div>
            <span class="badge badge-brand">健康稳定</span>
          </div>
          <svg class="admin-chart" viewBox="0 0 420 160" role="img" aria-label="每日记账与离线导入趋势图">
            <polyline fill="none" stroke="#1d6b52" stroke-width="2.5" points="20,120 85,104 150,90 215,96 280,68 345,52 400,38" />
            <polyline fill="none" stroke="#2f5b8a" stroke-width="2" stroke-dasharray="4 3" points="20,136 85,130 150,124 215,112 280,118 345,102 400,92" />
            <text x="20" y="154" font-size="10" fill="#7d8983">D-6</text>
            <text x="150" y="154" font-size="10" fill="#7d8983">D-4</text>
            <text x="280" y="154" font-size="10" fill="#7d8983">D-2</text>
            <text x="385" y="154" font-size="10" fill="#7d8983">今日</text>
          </svg>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">待处理异常待办面板（一键下钻）</h2>
              <p class="panel-sub">实时汇集解析失败、对账偏差、卡滞归档与定时任务告警</p>
            </div>
            <span class="badge badge-danger">${countAlerts()} 项待处理</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="callout callout-danger" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>离线账单解析失败（IMP-9038）</strong><br />支付宝表头变更导致解析报错，且 COS 临时文件滞留超 24h</div>
              <button type="button" class="btn btn-sm" data-drill="reconcile|imports">下钻处理</button>
            </div>
            <div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>账本缓存对账偏差（LDG-10081）</strong><br />弹性生活与出行大桶缓存差额 ¥98，可执行受控汇总重算</div>
              <button type="button" class="btn btn-sm" data-drill="reconcile|check">去对账</button>
            </div>
            <div class="callout callout-amber" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>归档家庭残留待审单（FAM-188）</strong><br />退出只读归档后遗留 1 条待审批单未标「已作废」</div>
              <button type="button" class="btn btn-sm" data-drill="users|families">去诊断</button>
            </div>
            <div class="callout callout-blue" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div><strong>COS 24h 清理定时任务部分失败（CRON-03）</strong><br />支持按业务日期执行幂等补偿清理</div>
              <button type="button" class="btn btn-sm" data-drill="jobs|cron">去补跑</button>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  function bindOverview() {
    document.querySelectorAll('[data-range]').forEach((b) => {
      b.addEventListener('click', () => {
        state.range = b.dataset.range;
        renderAll();
      });
    });
    document.querySelectorAll('[data-drill]').forEach((b) => {
      b.addEventListener('click', () => {
        const [page, sub] = b.dataset.drill.split('|');
        if (page === 'users' && sub) ui.usersTab = sub;
        if (page === 'reconcile' && sub) ui.reconcileTab = sub;
        navigate(page);
      });
    });
  }

  // =========================================================================
  // PAGE 12: 用户、账本与家庭数据管理 (PRD §12)
  // =========================================================================
  function renderUsersPage() {
    const filteredUsers = state.users.filter((u) => {
      const kw = ui.userKeyword.trim().toLowerCase();
      const matchKw = !kw || u.id.toLowerCase().includes(kw) || u.openidMasked.toLowerCase().includes(kw) || u.ledgerId.toLowerCase().includes(kw);
      const matchSt = ui.userStatus === '全部' || u.status === ui.userStatus;
      return matchKw && matchSt;
    });

    return `
      <div class="tabs-bar" role="tablist" id="users-tablist" aria-label="用户与家庭管理切换">
        <button type="button" role="tab" data-tab="users" aria-selected="${ui.usersTab === 'users'}">用户与默认账本元数据</button>
        <button type="button" role="tab" data-tab="families" aria-selected="${ui.usersTab === 'families'}">家庭关系与只读归档诊断</button>
      </div>

      ${
        ui.usersTab === 'users'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">小程序用户与主账本检索</h2>
                   <p class="panel-sub">C 端仅保留微信登录（无手机号字段）；默认不展示任何私人余额、私人流水备注或私人愿望明文。</p>
                 </div>
               </div>
               <div class="filter-bar">
                 <input id="usr-search" class="input" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="按用户 ID / OpenID / 账本 ID 检索" value="${U.escapeHtml(ui.userKeyword)}" aria-label="检索用户" />
                 <select id="usr-status" class="select" aria-label="账号状态筛选">
                   <option value="全部" ${ui.userStatus === '全部' ? 'selected' : ''}>全部状态</option>
                   <option value="正常" ${ui.userStatus === '正常' ? 'selected' : ''}>正常</option>
                   <option value="冻结" ${ui.userStatus === '冻结' ? 'selected' : ''}>冻结</option>
                 </select>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="users-table-cap">
                 <table class="data-table">
                   <caption id="users-table-cap" class="visually-hidden">小程序用户与默认账本元数据表</caption>
                   <thead>
                     <tr>
                       <th>用户 ID</th>
                       <th>微信 OpenID（脱敏）</th>
                       <th>默认账本</th>
                       <th>基础配置状态</th>
                       <th>家庭状态</th>
                       <th>AI 配额</th>
                       <th>状态</th>
                       <th>操作</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${filteredUsers
                       .map(
                         (u) => `<tr>
                           <th>${u.id}</th>
                           <td data-label="OpenID" class="mono">${u.openidMasked}</td>
                           <td data-label="默认账本" class="mono">${u.ledgerId}（${u.txCount} 笔）</td>
                           <td data-label="配置状态">${u.setup}</td>
                           <td data-label="家庭状态">${u.familyStatus}</td>
                           <td data-label="AI配额" class="num">${u.aiQuotaUsed}</td>
                           <td data-label="状态"><span class="badge ${u.status === '正常' ? 'badge-brand' : 'badge-danger'}">${u.status}</span></td>
                           <td data-label="操作" style="white-space:nowrap;">
                             <button type="button" class="btn btn-sm" data-usr-detail="${u.id}">详情摘要</button>
                             <button type="button" class="btn btn-sm ${u.status === '正常' ? 'btn-danger-soft' : 'btn-soft'}" data-usr-freeze="${u.id}">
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
                   <h2 class="panel-title">双人家庭协作与只读归档排查</h2>
                   <p class="panel-sub">仅展示审批状态与归档锁元数据；严禁展示私人账户卡号、篡改已确认金额或代为批准改账。</p>
                 </div>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="fam-table-cap">
                 <table class="data-table">
                   <caption id="fam-table-cap" class="visually-hidden">家庭协作关系与状态表</caption>
                   <thead>
                     <tr>
                       <th>家庭 ID</th>
                       <th>状态</th>
                       <th>成员（上限 2）</th>
                       <th>组家月 / 归档日</th>
                       <th>共同账单</th>
                       <th>待审批 / 在途转账</th>
                       <th>一致性诊断</th>
                       <th>操作</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${state.families
                       .map(
                         (f) => `<tr>
                           <th>${f.id}</th>
                           <td data-label="状态"><span class="badge ${f.status === '活跃中' ? 'badge-brand' : 'badge-muted'}">${f.status}</span></td>
                           <td data-label="成员" class="mono">${f.members}</td>
                           <td data-label="时间">${f.joinedMonth} / ${f.archivedAt}</td>
                           <td data-label="共同账单" class="num">${f.jointBills} 笔</td>
                           <td data-label="待办" class="num">${f.pendingApprovals} / ${f.inTransitTransfers}</td>
                           <td data-label="诊断"><span class="badge ${f.abnormal ? 'badge-danger' : 'badge-brand'}">${f.abnormal ? '发现异常卡单' : '正常'}</span></td>
                           <td data-label="操作">
                             <button type="button" class="btn btn-sm ${f.abnormal ? 'btn-primary' : ''}" data-fam-diag="${f.id}">
                               ${f.abnormal ? '诊断并受控解锁' : '只读诊断'}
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
    const search = document.getElementById('usr-search');
    search?.addEventListener('input', (e) => {
      ui.userKeyword = e.target.value;
      renderAll();
      document.getElementById('usr-search')?.focus();
    });
    document.getElementById('usr-status')?.addEventListener('change', (e) => {
      ui.userStatus = e.target.value;
      renderAll();
    });

    document.querySelectorAll('[data-usr-detail]').forEach((b) => {
      b.addEventListener('click', () => {
        const u = state.users.find((x) => x.id === b.dataset.usrDetail);
        openModal(
          `用户与默认账本详情摘要 · ${u.id}`,
          `<div class="callout callout-brand">隐私红线保护：本视图仅含元数据摘要，不展示私人流水正文、余额明文及私人愿望内容。</div>
           <div class="grid-2" style="font-size:13px;">
             <div><strong>用户 ID：</strong><span class="mono">${u.id}</span></div>
             <div><strong>脱敏 OpenID：</strong><span class="mono">${u.openidMasked}</span></div>
             <div><strong>默认账本 ID：</strong><span class="mono">${u.ledgerId}</span></div>
             <div><strong>资金账户数：</strong>${u.accountCount} 个（储蓄卡/现金）</div>
             <div><strong>基础配置进度：</strong>${u.setup}</div>
             <div><strong>累计流水笔数：</strong>${u.txCount} 笔</div>
             <div><strong>AI 日配额使用：</strong>${u.aiQuotaUsed}</div>
             <div><strong>最近活跃：</strong>${u.lastActive}</div>
           </div>`,
          `<button type="button" class="btn btn-soft" id="btn-temp-unmask">临时敏感字段核对（写审计）</button>
           <button type="button" class="btn btn-primary" data-close-dialog>关闭</button>`
        );
        document.getElementById('btn-temp-unmask')?.addEventListener('click', () => {
          openHighRiskConfirm(
            `临时敏感字段核对 · ${u.id}`,
            `<div class="callout callout-amber">将临时展示用户 ${u.id} 的完整 OpenID 以便排查微信登录异常，该次查看行为将永久写入操作审计日志。</div>`,
            (reason) => {
              appendAudit('用户与家庭', '敏感查询', u.id, reason, { openid: u.openidMasked }, { viewed: 'full_openid_masked_in_log' });
              U.showToast(`已记录审计日志，临时核对 OpenID：oL9xK8mV2qA98dF2a`, 'success');
              renderAll();
            }
          );
        });
      });
    });

    document.querySelectorAll('[data-usr-freeze]').forEach((b) => {
      b.addEventListener('click', () => {
        const u = state.users.find((x) => x.id === b.dataset.usrFreeze);
        const nextStatus = u.status === '正常' ? '冻结' : '正常';
        openHighRiskConfirm(
          `确认${nextStatus}账号 ${u.id}？`,
          `<div class="callout ${nextStatus === '冻结' ? 'callout-danger' : 'callout-brand'}">
             ${nextStatus === '冻结' ? '冻结后将立即递增 token_version 吊销该用户在小程序端的全部活跃会话并阻断新请求。' : '解冻后用户可重新通过微信一键登录进入原默认账本。'}
           </div>`,
          (reason) => {
            const old = u.status;
            u.status = nextStatus;
            appendAudit('用户与家庭', nextStatus === '冻结' ? '账号冻结' : '账号解冻', u.id, reason, { status: old }, { status: nextStatus });
            U.showToast(`已${nextStatus}账号 ${u.id} 并写入操作审计日志`, 'success');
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
            `家庭只读诊断 · ${f.id}`,
            `<div class="callout callout-brand">只读一致性校验通过：共同账单、改账审批锁及内部转账双侧状态均正常，无卡滞项。</div>`
          );
          return;
        }
        openHighRiskConfirm(
          `家庭异常卡单受控解锁 · ${f.id}`,
          `<div class="callout callout-amber">
             <strong>诊断异常：</strong>${f.abnormalNote}<br />
             <strong>受控修复动作：</strong>按 PRD 退出归档业务规则将该条残留待审批单补标为「已作废」（绝不篡改任何共同账单金额或伪造批准）。
           </div>`,
          (reason) => {
            f.abnormal = false;
            f.pendingApprovals = 0;
            appendAudit('用户与家庭', '受控解锁', f.id, reason, { pendingApprovals: 1, abnormal: true }, { pendingApprovals: 0, status: 'voided' });
            U.showToast(`已按业务规则将 ${f.id} 残留待审单补标「已作废」并记入审计日志`, 'success');
            renderAll();
          }
        );
      });
    });
  }

  // =========================================================================
  // PAGE 13: 账务核对、账单导入与数据处理中心 (PRD §13)
  // =========================================================================
  function renderReconcilePage() {
    const tpl = state.parserTemplates[ui.selectedTemplate];
    const hasDiff = state.reconcileResult.items.some((i) => i.status !== '通过');
    return `
      <div class="tabs-bar" role="tablist" id="reconcile-tablist" aria-label="账务与导入处理">
        <button type="button" role="tab" data-tab="imports" aria-selected="${ui.reconcileTab === 'imports'}">离线账单导入任务</button>
        <button type="button" role="tab" data-tab="templates" aria-selected="${ui.reconcileTab === 'templates'}">解析模板热更新</button>
        <button type="button" role="tab" data-tab="check" aria-selected="${ui.reconcileTab === 'check'}">账务一致性校验与重算</button>
        <button type="button" role="tab" data-tab="exports" aria-selected="${ui.reconcileTab === 'exports'}">聚合导出与存储巡检</button>
      </div>

      ${
        ui.reconcileTab === 'imports'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">全平台离线账单导入任务监控</h2>
                   <p class="panel-sub">监控微信／支付宝离线 CSV／XLSX 导入状态与 COS 临时文件 24 小时清理情况</p>
                 </div>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="imp-cap">
                 <table class="data-table">
                   <caption id="imp-cap" class="visually-hidden">离线账单导入任务表</caption>
                   <thead>
                     <tr>
                       <th>任务 ID</th>
                       <th>用户 ID</th>
                       <th>来源 / 格式</th>
                       <th>识别编码</th>
                       <th>总行 / 成功 / 跳过 / 重复</th>
                       <th>状态</th>
                       <th>COS 24h 清理</th>
                       <th>操作</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${state.importJobs
                       .map(
                         (j) => `<tr>
                           <th>${j.id}</th>
                           <td data-label="用户" class="mono">${j.userId}</td>
                           <td data-label="来源">${j.source} (${j.format})</td>
                           <td data-label="编码" class="mono">${j.encoding}</td>
                           <td data-label="统计" class="num">${j.total} / ${j.imported} / ${j.skipped} / ${j.dup}</td>
                           <td data-label="状态"><span class="badge ${j.status === '解析失败' ? 'badge-danger' : 'badge-brand'}">${j.status}</span></td>
                           <td data-label="COS清理">${j.cosStatus}</td>
                           <td data-label="操作" style="white-space:nowrap;">
                             ${j.status === '解析失败' ? `<button type="button" class="btn btn-sm btn-primary" data-jump-tpl="alipay_offline">去调模板</button>` : ''}
                             ${j.cosStatus.includes('滞留') ? `<button type="button" class="btn btn-sm btn-danger-soft" data-clean-cos="${j.id}">强制清理</button>` : '<span class="panel-sub">—</span>'}
                           </td>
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
                   <h2 class="panel-title">微信／支付宝离线账单解析模板热更新</h2>
                   <p class="panel-sub">使用内置脱敏样本核对表头、编码和交易状态，测试通过后可演示发布新版本。</p>
                 </div>
                 <div style="display:flex;gap:6px;">
                   <button type="button" class="btn btn-sm ${ui.selectedTemplate === 'wechat_offline' ? 'btn-primary' : ''}" data-pick-tpl="wechat_offline">微信离线模板 (${state.parserTemplates.wechat_offline.version})</button>
                   <button type="button" class="btn btn-sm ${ui.selectedTemplate === 'alipay_offline' ? 'btn-primary' : ''}" data-pick-tpl="alipay_offline">支付宝离线模板 (${state.parserTemplates.alipay_offline.version})</button>
                 </div>
               </div>
               <div class="grid-2">
                 <div class="field">
                   <label for="tpl-enc">编码探测优先级</label>
                   <input id="tpl-enc" class="input mono" value="${U.escapeHtml(tpl.encodingPriority)}" />
                 </div>
                 <div class="field">
                   <label for="tpl-ign">忽略无效交易状态</label>
                   <input id="tpl-ign" class="input" value="${U.escapeHtml(tpl.ignoredStatuses)}" />
                 </div>
               </div>
               <div class="field">
                 <label for="tpl-head">表头字段映射规则（逗号分隔）</label>
                 <textarea id="tpl-head" class="textarea mono">${U.escapeHtml(tpl.headerMatch)}</textarea>
               </div>
               <div style="display:flex;gap:10px;flex-wrap:wrap;">
                 <button type="button" class="btn btn-soft" id="btn-test-tpl">🧪 使用脱敏样本在线回归测试</button>
                 <button type="button" class="btn btn-primary" id="btn-publish-tpl" disabled>🚀 热发布新版本模板</button>
               </div>
               <div id="tpl-test-out" role="status"></div>
             </section>`
          : ''
      }

      ${
        ui.reconcileTab === 'check'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">账务一致性只读校验与受控汇总重算</h2>
                   <p class="panel-sub">严格红线：仅允许依据原始已确认流水重算派生缓存/汇总，严禁后台直接篡改原始流水金额</p>
                 </div>
                 <div class="filter-bar">
                   <input id="rec-ledger-id" class="input mono" autocorrect="off" autocapitalize="none" spellcheck="false" value="${state.reconcileResult.ledgerId}" aria-label="目标账本ID" />
                   <button type="button" class="btn btn-soft" id="btn-run-check">发起只读校验</button>
                   <button type="button" class="btn btn-danger" id="btn-run-recalc" ${hasDiff ? '' : 'disabled'}>执行受控汇总重算</button>
                 </div>
               </div>
               <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="rec-cap">
                 <table class="data-table">
                   <caption id="rec-cap" class="visually-hidden">账本一致性校验结果表</caption>
                   <thead>
                     <tr>
                       <th>校验项目</th>
                       <th>校验结果</th>
                       <th>脱敏差异摘要（不含私人明细正文）</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${state.reconcileResult.items
                       .map(
                         (it) => `<tr>
                           <th>${it.check}</th>
                           <td data-label="结果"><span class="badge ${it.status === '通过' ? 'badge-brand' : 'badge-danger'}">${it.status}</span></td>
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
        ui.reconcileTab === 'exports'
          ? `<section class="panel">
               <div class="panel-head">
                 <div>
                   <h2 class="panel-title">合规脱敏聚合报表导出与数据库备份巡检</h2>
                   <p class="panel-sub">仅支持平台级聚合统计指标导出，绝不含任何单用户明文流水</p>
                 </div>
                 <button type="button" class="btn btn-primary btn-sm" id="btn-export-agg">📥 导出月度脱敏运营汇总 CSV</button>
               </div>
               <div class="grid-2">
                 <div class="callout callout-brand">
                   <strong>CloudBase PG 每日全量备份状态：正常</strong><br />
                   最近一次自动备份：2026-11-30 02:15:08 · 版本化迁移 <code>cloudbase/migrations/0012</code> 已同步
                 </div>
                 <div class="callout callout-amber">
                   <strong>COS 24h 临时存储桶巡检：</strong><br />
                   当前存在 ${state.importJobs.filter((j) => j.cosStatus.includes('滞留')).length} 个滞留超时对象，可在「离线账单导入任务」页签一键强制清理。
                 </div>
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
    document.querySelectorAll('[data-jump-tpl]').forEach((b) => {
      b.addEventListener('click', () => {
        ui.selectedTemplate = b.dataset.jumpTpl;
        ui.reconcileTab = 'templates';
        renderAll();
      });
    });
    document.querySelectorAll('[data-clean-cos]').forEach((b) => {
      b.addEventListener('click', () => {
        const job = state.importJobs.find((x) => x.id === b.dataset.cleanCos);
        openHighRiskConfirm(
          `强制清理滞留临时文件 · ${job.id}`,
          `<div class="callout callout-amber">将立即删除 COS 临时桶中滞留超过 24 小时的原始账单文件对象，并记录清理审计。</div>`,
          (reason) => {
            job.cosStatus = '已手动强制销毁';
            appendAudit('账单导入', '强制清理COS', job.id, reason, { cosStatus: '滞留超24h' }, { cosStatus: '已销毁' });
            U.showToast(`已销毁 ${job.id} 临时文件并写入审计日志`, 'success');
            renderAll();
          }
        );
      });
    });
    document.querySelectorAll('[data-pick-tpl]').forEach((b) => {
      b.addEventListener('click', () => {
        ui.selectedTemplate = b.dataset.pickTpl;
        renderAll();
      });
    });
    const templateOutput = document.getElementById('tpl-test-out');
    const publishTemplate = document.getElementById('btn-publish-tpl');
    const templateFields = {
      encodingPriority: document.getElementById('tpl-enc'),
      ignoredStatuses: document.getElementById('tpl-ign'),
      headerMatch: document.getElementById('tpl-head'),
    };
    let testedTemplate = null;
    Object.values(templateFields).forEach((field) => field?.addEventListener('input', () => {
      testedTemplate = null;
      publishTemplate.disabled = true;
      templateOutput.textContent = '模板已修改，请重新测试。';
    }));
    document.getElementById('btn-test-tpl')?.addEventListener('click', () => {
      const sample = PARSER_SAMPLES[ui.selectedTemplate];
      const draft = Object.fromEntries(Object.entries(templateFields).map(([key, field]) => [key, field.value.trim()]));
      const issues = checkParserSample(sample, draft);
      testedTemplate = issues.length ? null : draft;
      publishTemplate.disabled = !testedTemplate;
      templateOutput.innerHTML = issues.length
        ? `<div class="callout callout-danger"><strong>样本测试未通过</strong><ul>${issues.map((issue) => `<li>${U.escapeHtml(issue)}</li>`).join('')}</ul></div>`
        : `<div class="callout callout-brand"><strong>样本测试通过</strong> · ${sample.headers.length} 列匹配，${sample.validRows} 笔可导入，${sample.statuses.length - sample.validRows} 笔无效交易已跳过。</div>`;
    });
    publishTemplate?.addEventListener('click', () => {
      if (!testedTemplate) return;
      const validatedDraft = testedTemplate;
      const tpl = state.parserTemplates[ui.selectedTemplate];
      const oldVer = tpl.version;
      const num = (Number(oldVer.replace('v', '')) + 0.1).toFixed(1);
      const nextVer = 'v' + num;
      openHighRiskConfirm(
        `热发布 ${tpl.name} ${nextVer}`,
        `<div class="callout callout-blue">将发布刚通过样本测试的配置，并记录版本变更。</div>`,
        (reason) => {
          Object.assign(tpl, validatedDraft);
          tpl.version = nextVer;
          tpl.updatedAt = U.nowTimestamp().slice(0, 16);
          appendAudit('账单导入', '热发布模板', `${ui.selectedTemplate}:${nextVer}`, reason, { version: oldVer }, { version: nextVer });
          U.showToast(`已热发布 ${tpl.name} ${nextVer} 并写入审计日志`, 'success');
          renderAll();
        }
      );
    });
    document.getElementById('btn-run-check')?.addEventListener('click', () => {
      state.reconcileResult.ledgerId = document.getElementById('rec-ledger-id').value.trim() || 'LDG-10081';
      state.reconcileResult.checkedAt = U.nowTimestamp();
      U.showToast(`已完成账本 ${state.reconcileResult.ledgerId} 6 项只读一致性校验`, 'success');
      renderAll();
    });
    document.getElementById('btn-run-recalc')?.addEventListener('click', () => {
      openHighRiskConfirm(
        `受控汇总重算 · ${state.reconcileResult.ledgerId}`,
        `<div class="callout callout-danger">将通过幂等事务依据原始已确认流水重新计算该账本「弹性生活与出行」月度预算已用缓存，<strong>不修改任何原始流水金额</strong>。</div>`,
        (reason) => {
          const item = state.reconcileResult.items.find((i) => i.status !== '通过');
          if (item) {
            item.status = '通过';
            item.detail = '已受控重算完成，当前缓存与原始流水 100% 一致（偏差 ¥0）';
          }
          appendAudit('账务核对', '汇总重算', state.reconcileResult.ledgerId, reason, { flexibleBucketDiffYuan: 98 }, { flexibleBucketDiffYuan: 0 });
          U.showToast('受控汇总重算成功，偏差已清零并写入只读审计日志', 'success');
          renderAll();
        }
      );
    });
    document.getElementById('btn-export-agg')?.addEventListener('click', () => {
      openHighRiskConfirm(
        '导出月度脱敏运营汇总报表',
        `<div class="callout callout-blue">导出文件仅含日/月维度聚合计数与大桶占比，不包含任何用户私人明细。</div>`,
        (reason) => {
          U.downloadCsv('liberty-admin-aggregated-report-202611.csv', [
            ['月份', '活跃用户数', '总记账笔数', '离线导入成功率', 'AI超时降级率', '7天门控拦截数'],
            ['2026-11', 712, 16240, '96.4%', '1.3%', 37],
          ]);
          appendAudit('账务核对', '导出聚合报表', 'report:2026-11', reason, {}, { rows: 1, masked: true });
          U.showToast('已下载脱敏运营汇总 CSV 并记录审计日志', 'success');
          renderAll();
        }
      );
    });
  }

  // =========================================================================
  // PAGE 14: 预算桶、分类字典与业务参数配置 (PRD §14)
  // =========================================================================
  function renderConfigsPage() {
    const sum = Number(state.buckets.reduce((s, b) => s + Number(b.defaultRatio || 0), 0).toFixed(2));
    const valid = Math.abs(sum - 100) < 0.001;
    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">5 大预算桶默认配置（方案 A）</h2>
            <p class="panel-sub">变更仅作用于新注册用户默认参考，不覆盖老用户已保存的个人年度／月度预算</p>
          </div>
          <span class="badge ${valid ? 'badge-brand' : 'badge-danger'}">合计：${sum}%（须等于 100%）</span>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="bkt-cap">
          <table class="data-table">
            <caption id="bkt-cap" class="visually-hidden">5大预算桶配置表</caption>
            <thead>
              <tr><th>预算大桶</th><th>考核周期</th><th>默认参考比例（%）</th><th>口径说明</th></tr>
            </thead>
            <tbody>
              ${state.buckets
                .map(
                  (b) => `<tr>
                    <th>${b.name}</th>
                    <td data-label="考核周期">${b.cycle}</td>
                    <td data-label="默认比例"><input type="number" step="0.5" min="0" max="100" class="input num" style="width:92px;" data-cfg-bkt="${b.code}" value="${b.defaultRatio}" aria-label="${b.name}默认比例" /></td>
                    <td data-label="口径说明">${b.desc}</td>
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
            <h2 class="panel-title">10 大记账细分类与二级子类字典（向后兼容软停用）</h2>
            <p class="panel-sub">停用分类仅隐藏新建入口，历史流水、月报与复盘快照仍保留原分类名称，禁止物理删除</p>
          </div>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="cat-cap">
          <table class="data-table">
            <caption id="cat-cap" class="visually-hidden">记账细分类字典表</caption>
            <thead>
              <tr><th>细分类</th><th>归属大桶</th><th>启用策略</th><th>二级子类</th><th>状态控制</th></tr>
            </thead>
            <tbody>
              ${state.categories
                .map(
                  (c) => `<tr>
                    <th>${c.name}</th>
                    <td data-label="归属大桶">${state.buckets.find((b) => b.code === c.bucket)?.name || c.bucket}</td>
                    <td data-label="启用策略"><span class="badge badge-muted">标准内置分类</span></td>
                    <td data-label="子类">${c.subs.join('、')}</td>
                    <td data-label="状态"><label style="font-size:12px;"><input type="checkbox" data-cat-active="${c.code}" ${c.active ? 'checked' : ''} /> ${c.active ? '启用中' : '已软停用'}</label></td>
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
            <h2 class="panel-title">全局业务阈值参数</h2>
            <button type="button" class="btn btn-primary btn-sm" id="btn-publish-cfg" ${valid ? '' : 'disabled'}>发布新配置版本</button>
          </div>
          <div class="grid-2">
            <div class="field"><label for="p-wip">并行项目上限默认</label><input id="p-wip" type="number" class="input num" value="${state.systemParams.projectWipLimit}" /></div>
            <div class="field"><label for="p-stale">项目无活动提醒天数</label><input id="p-stale" type="number" class="input num" value="${state.systemParams.projectStaleDays}" /></div>
            <div class="field"><label for="p-ai7">AI 复盘最低实记天数</label><input id="p-ai7" type="number" class="input num" value="${state.systemParams.aiMinRecordedDays}" /></div>
            <div class="field"><label for="p-sleep">连续两周睡眠预警(h)</label><input id="p-sleep" type="number" step="0.5" class="input num" value="${state.systemParams.sleepAlertHours}" /></div>
          </div>
        </section>

        <section class="panel">
          <h2 class="panel-title">配置版本历史与一键回滚</h2>
          ${state.configVersions
            .map(
              (v) => `<div class="callout ${v.active ? 'callout-brand' : ''}" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <div><strong>${v.version}</strong> · ${v.publishedAt}<br />${U.escapeHtml(v.diff)}</div>
                ${v.active ? '<span class="badge badge-brand">当前生效</span>' : `<button type="button" class="btn btn-sm" data-rollback-ver="${v.version}">回滚到此版本</button>`}
              </div>`
            )
            .join('')}
        </section>
      </div>
    `;
  }

  function bindConfigsPage() {
    document.querySelectorAll('[data-cfg-bkt]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const b = state.buckets.find((x) => x.code === e.target.dataset.cfgBkt);
        if (b) b.defaultRatio = Number(e.target.value || 0);
        renderAll();
      });
    });
    document.querySelectorAll('[data-cat-active]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const c = state.categories.find((x) => x.code === e.target.dataset.catActive);
        if (c) c.active = e.target.checked;
        U.showToast(`已更新「${c.name}」启用状态（历史流水向后兼容）`, 'success');
        renderAll();
      });
    });
    document.getElementById('btn-publish-cfg')?.addEventListener('click', () => {
      const nextParams = {
        ...state.systemParams,
        projectWipLimit: Number(document.getElementById('p-wip').value || 2),
        projectStaleDays: Number(document.getElementById('p-stale').value || 30),
        aiMinRecordedDays: Number(document.getElementById('p-ai7').value || 7),
        sleepAlertHours: Number(document.getElementById('p-sleep').value || 6.5),
      };
      const curVer = state.configVersions[0].version;
      const nextVer = 'v' + (Number(curVer.replace('v', '')) + 0.1).toFixed(1);
      openHighRiskConfirm(
        `发布全局配置 ${nextVer}`,
        `<div class="diff-grid">
           <div><div class="panel-sub">变更前 (${curVer})</div><pre class="code-box">${JSON.stringify(state.systemParams, null, 2)}</pre></div>
           <div><div class="panel-sub">变更后 (${nextVer})</div><pre class="code-box">${JSON.stringify(nextParams, null, 2)}</pre></div>
         </div>`,
        (reason) => {
          const old = { ...state.systemParams };
          state.systemParams = nextParams;
          state.configVersions.forEach((v) => (v.active = false));
          state.configVersions.unshift({ version: nextVer, publishedAt: U.nowTimestamp().slice(0, 16), diff: reason, active: true });
          appendAudit('字典与参数', '发布配置', `config_versions:${nextVer}`, reason, old, nextParams);
          U.showToast(`已发布配置 ${nextVer}，小程序端将按 config_version 自动同步`, 'success');
          renderAll();
        }
      );
    });
    document.querySelectorAll('[data-rollback-ver]').forEach((b) => {
      b.addEventListener('click', () => {
        const ver = b.dataset.rollbackVer;
        openHighRiskConfirm(
          `一键回滚至历史配置 ${ver}`,
          `<div class="callout callout-amber">将立即切换生效版本为 ${ver} 并广播刷新服务端配置缓存。</div>`,
          (reason) => {
            state.configVersions.forEach((v) => (v.active = v.version === ver));
            appendAudit('字典与参数', '配置回滚', `config_versions:${ver}`, reason, {}, { activeVersion: ver });
            U.showToast(`已回滚至 ${ver} 并记入审计日志`, 'warn');
            renderAll();
          }
        );
      });
    });
  }

  // =========================================================================
  // PAGE 15: AI 服务、语音转写与归类规则管理 (PRD §15)
  // =========================================================================
  function renderAiAdminPage() {
    const logs = state.aiLogs.filter((l) => ui.aiTaskFilter === '全部' || l.task === ui.aiTaskFilter);
    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Gemini 语音识别与智谱 GLM 调用监控（仅脱敏元数据）</h2>
            <p class="panel-sub">语音识别采用 Google Gemini（<code>${U.escapeHtml(state.aiConfig.asrModel)}</code>），实时分类拆卡与复盘采用智谱 GLM（<code>${U.escapeHtml(state.aiConfig.fastModel)}</code> / <code>${U.escapeHtml(state.aiConfig.proModel)}</code>）；严禁落盘原始录音</p>
          </div>
          <select id="ai-task-filter" class="select" style="width:auto;" aria-label="任务类型筛选">
            <option value="全部" ${ui.aiTaskFilter === '全部' ? 'selected' : ''}>全部任务类型</option>
            <option value="Gemini 语音转写" ${ui.aiTaskFilter === 'Gemini 语音转写' ? 'selected' : ''}>Gemini 语音转写</option>
            <option value="实时分类/纠错" ${ui.aiTaskFilter === '实时分类/纠错' ? 'selected' : ''}>实时分类/纠错</option>
            <option value="语音语义拆卡" ${ui.aiTaskFilter === '语音语义拆卡' ? 'selected' : ''}>语音语义拆卡</option>
            <option value="月度复盘" ${ui.aiTaskFilter === '月度复盘' ? 'selected' : ''}>月度复盘</option>
          </select>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="ai-log-cap">
          <table class="data-table">
            <caption id="ai-log-cap" class="visually-hidden">AI 与语音调用监控日志</caption>
            <thead>
              <tr><th>请求 ID</th><th>用户 ID</th><th>任务类型</th><th>模型</th><th>耗时 / Token</th><th>状态</th><th>合规与降级说明</th></tr>
            </thead>
            <tbody>
              ${logs
                .map(
                  (l) => `<tr>
                    <th class="mono">${l.reqId}</th>
                    <td data-label="用户" class="mono">${l.userId}</td>
                    <td data-label="任务">${l.task}</td>
                    <td data-label="模型" class="mono">${l.model}</td>
                    <td data-label="耗时/Token" class="num">${l.latencyMs}ms / ${l.tokens}</td>
                    <td data-label="状态"><span class="badge ${l.status === '成功' ? 'badge-brand' : l.status === '超时降级' ? 'badge-danger' : 'badge-amber'}">${l.status}</span></td>
                    <td data-label="说明">${U.escapeHtml(l.note)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <div class="grid-2">
        <section class="panel">
          <h2 class="panel-title">智谱智能分类与纠错规则库 + 在线模拟测试</h2>
          ${state.aiRules
            .map(
              (r) => `<div class="callout" style="font-size:12px;">
                <strong>${r.id} · ${r.kind}</strong> → <span class="badge badge-brand">${r.target}</span><br />
                关键词：<code>${r.keywords}</code> · ${r.reason}
              </div>`
            )
            .join('')}
          <div style="display:flex;gap:8px;">
            <input id="ai-rule-test-input" class="input" placeholder="输入脱敏测试文本，如：父母医疗险续费 380 元（支持回车）" />
            <button type="button" class="btn btn-primary btn-sm" id="btn-test-ai-rule">测试命中</button>
          </div>
          <div id="ai-rule-test-result"></div>
        </section>

        <section class="panel">
          <h2 class="panel-title">Gemini 语音热词提示与双通道熔断配置</h2>
          <div class="hotword-list">
            ${state.asrHotwords
              .map(
                (w) => `<span class="hotword-pill">${U.escapeHtml(w)} <button type="button" data-rm-hw="${U.escapeHtml(w)}" aria-label="移除热词 ${U.escapeHtml(w)}">×</button></span>`
              )
              .join('')}
          </div>
          <div style="display:flex;gap:8px;">
            <input id="hw-new-input" class="input" placeholder="新增 Gemini 语音热词，如：年终奖金" />
            <button type="button" class="btn btn-soft btn-sm" id="btn-add-hw">添加热词</button>
          </div>
          <div class="grid-2" style="padding-top:8px;border-top:1px solid var(--border-subtle);">
            <div class="field"><label for="ai-asr-model">Gemini 语音识别模型</label><input id="ai-asr-model" class="input mono" autocorrect="off" autocapitalize="none" spellcheck="false" value="${U.escapeHtml(state.aiConfig.asrModel)}" /></div>
            <div class="field"><label for="ai-fast-model">智谱实时分类/拆卡模型</label><input id="ai-fast-model" class="input mono" autocorrect="off" autocapitalize="none" spellcheck="false" value="${U.escapeHtml(state.aiConfig.fastModel)}" /></div>
            <div class="field"><label for="ai-timeout">实时熔断超时（秒）</label><input id="ai-timeout" type="number" class="input num" value="${state.aiConfig.timeoutSec}" /></div>
            <div class="field"><label for="ai-quota">单用户日配额上限</label><input id="ai-quota" type="number" class="input num" value="${state.aiConfig.dailyUserQuota}" /></div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <label style="font-size:12.5px;"><input type="checkbox" id="ai-emg-fallback" ${state.aiConfig.emergencyFallback ? 'checked' : ''} /> 开启全局紧急降级（小程序直接走手动填写）</label>
            <button type="button" class="btn btn-primary btn-sm" id="btn-save-ai-cfg">保存配置</button>
          </div>
        </section>
      </div>
    `;
  }

  function bindAiAdminPage() {
    document.getElementById('ai-task-filter')?.addEventListener('change', (e) => {
      ui.aiTaskFilter = e.target.value;
      renderAll();
    });
    const testInp = document.getElementById('ai-rule-test-input');
    const runRuleTest = () => {
      const txt = (testInp.value || '').trim();
      const box = document.getElementById('ai-rule-test-result');
      if (!txt) return;
      const hit = state.aiRules.find((r) => r.keywords.split(',').some((k) => txt.includes(k.trim())));
      box.innerHTML = hit
        ? `<div class="callout callout-brand">命中 <strong>${hit.id}（${hit.kind}）</strong>：建议归入 <strong>${hit.target}</strong>；理由：${hit.reason}</div>`
        : `<div class="callout">未命中本地高频规则，将交由智谱轻量模型 <code>${state.aiConfig.fastModel}</code> 脱敏推理（${state.aiConfig.timeoutSec}s 熔断）。</div>`;
    };
    U.bindImeSafeEnter(testInp, runRuleTest);
    document.getElementById('btn-test-ai-rule')?.addEventListener('click', runRuleTest);

    document.querySelectorAll('[data-rm-hw]').forEach((b) => {
      b.addEventListener('click', () => {
        state.asrHotwords = state.asrHotwords.filter((w) => w !== b.dataset.rmHw);
        renderAll();
      });
    });
    const addHw = () => {
      const v = (document.getElementById('hw-new-input').value || '').trim();
      if (v && !state.asrHotwords.includes(v)) {
        state.asrHotwords.push(v);
        U.showToast(`已添加热词「${v}」，将自动注入 Gemini 语音识别提示上下文`, 'success');
        renderAll();
      }
    };
    U.bindImeSafeEnter(document.getElementById('hw-new-input'), addHw);
    document.getElementById('btn-add-hw')?.addEventListener('click', addHw);

    document.getElementById('btn-save-ai-cfg')?.addEventListener('click', () => {
      const prev = { ...state.aiConfig };
      state.aiConfig.asrModel = (document.getElementById('ai-asr-model').value || 'gemini-2.5-flash').trim();
      state.aiConfig.fastModel = (document.getElementById('ai-fast-model').value || 'glm-4-flash').trim();
      state.aiConfig.timeoutSec = Number(document.getElementById('ai-timeout').value || 6);
      state.aiConfig.dailyUserQuota = Number(document.getElementById('ai-quota').value || 100);
      state.aiConfig.emergencyFallback = document.getElementById('ai-emg-fallback').checked;
      appendAudit('AI与语音', '更新运行时配置', 'ai_runtime_configs', '更新 Gemini 语音识别与智谱模型路由及熔断开关', prev, state.aiConfig);
      U.showToast('Gemini / 智谱运行时配置已生效并记录审计日志', 'success');
      renderAll();
    });
  }

  // =========================================================================
  // PAGE 16: 预警定时任务、消息投递与系统公告 (PRD §16)
  // =========================================================================
  function renderJobsPage() {
    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">定时调度任务看板（支持按业务日期幂等补偿）</h2>
            <p class="panel-sub">补跑沿用同一事件防重键 dedupe_key，确保已触达用户不重复收到预警</p>
          </div>
        </div>
        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="cron-cap">
          <table class="data-table">
            <caption id="cron-cap" class="visually-hidden">后台定时调度任务表</caption>
            <thead>
              <tr><th>任务 ID</th><th>任务名称</th><th>Cron</th><th>最近执行</th><th>扫描 / 触发</th><th>状态</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${state.cronJobs
                .map(
                  (c) => `<tr>
                    <th class="mono">${c.id}</th>
                    <td data-label="任务">${c.name}</td>
                    <td data-label="Cron" class="mono">${c.cron}</td>
                    <td data-label="最近执行">${c.lastRun} (${c.duration})</td>
                    <td data-label="统计" class="num">${c.scanned} / ${c.triggered}</td>
                    <td data-label="状态"><span class="badge ${c.status === '成功' ? 'badge-brand' : 'badge-danger'}">${c.status}</span></td>
                    <td data-label="操作"><button type="button" class="btn btn-sm btn-soft" data-rerun-cron="${c.id}">手动补偿执行</button></td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <div class="grid-2">
        <section class="panel">
          <h2 class="panel-title">通知与微信订阅消息投递日志</h2>
          <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="deliv-cap">
            <table class="data-table">
              <caption id="deliv-cap" class="visually-hidden">消息投递日志表</caption>
              <thead><tr><th>ID</th><th>类型 / 通道</th><th>状态 / 错误码</th><th>操作</th></tr></thead>
              <tbody>
                ${state.deliveries
                  .map(
                    (d) => `<tr>
                      <th class="mono">${d.id}</th>
                      <td data-label="类型">${d.type} · ${d.channel}<br /><small class="mono" style="color:var(--ink-tertiary);">${d.dedupeKey}</small></td>
                      <td data-label="状态"><span class="badge ${d.status === '已送达' ? 'badge-brand' : 'badge-danger'}">${d.status}</span><br /><small>${d.errCode}</small></td>
                      <td data-label="操作">${d.status === '发送失败' ? `<button type="button" class="btn btn-sm" data-retry-msg="${d.id}">重试</button>` : '—'}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">小程序系统公告与维护通知</h2>
            <button type="button" class="btn btn-primary btn-sm" id="btn-new-ann">＋ 发布新公告</button>
          </div>
          ${state.announcements
            .map(
              (a) => `<div class="callout ${a.status === '展示中' ? 'callout-blue' : ''}" style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                <div>
                  <span class="badge badge-muted">${a.type} · ${a.position}</span>
                  <span class="badge ${a.status === '展示中' ? 'badge-brand' : 'badge-amber'}">${a.status}</span>
                  <div style="margin-top:4px;font-weight:600;color:var(--ink-primary);">${U.escapeHtml(a.title)}</div>
                  <div class="panel-sub">${a.window}</div>
                </div>
                ${a.status === '展示中' ? `<button type="button" class="btn btn-sm btn-danger-soft" data-offline-ann="${a.id}">撤回</button>` : ''}
              </div>`
            )
            .join('')}
        </section>
      </div>
    `;
  }

  function bindJobsPage() {
    document.querySelectorAll('[data-rerun-cron]').forEach((b) => {
      b.addEventListener('click', () => {
        const c = state.cronJobs.find((x) => x.id === b.dataset.rerunCron);
        c.status = '成功';
        c.lastRun = U.nowTimestamp();
        appendAudit('预警与公告', '补偿执行定时任务', c.id, `手动幂等补跑 ${c.name}`, { status: '部分失败' }, { status: '成功' });
        U.showToast(`已完成 ${c.name} 幂等补偿执行（防重键去重保护）`, 'success');
        renderAll();
      });
    });
    document.querySelectorAll('[data-retry-msg]').forEach((b) => {
      b.addEventListener('click', () => {
        const d = state.deliveries.find((x) => x.id === b.dataset.retryMsg);
        d.status = '已送达';
        d.errCode = '0 (retry ok)';
        U.showToast(`消息 ${d.id} 重试投递成功`, 'success');
        renderAll();
      });
    });
    document.querySelectorAll('[data-offline-ann]').forEach((b) => {
      b.addEventListener('click', () => {
        const a = state.announcements.find((x) => x.id === b.dataset.offlineAnn);
        a.status = '已下线';
        appendAudit('预警与公告', '撤回公告', a.id, '后台一键下线小程序端系统公告', { status: '展示中' }, { status: '已下线' });
        U.showToast('公告已立即撤回下线', 'warn');
        renderAll();
      });
    });
    document.getElementById('btn-new-ann')?.addEventListener('click', () => {
      openModal(
        '新建面向小程序端的系统公告',
        `<div class="field"><label for="ann-title">公告内容</label><input id="ann-title" class="input" value="支付宝离线账单解析模板已升级至 v2.2，欢迎体验" /></div>
         <div class="grid-2">
           <div class="field"><label for="ann-type">公告类型</label><select id="ann-type" class="select"><option>账单导入提示</option><option>功能更新</option><option>停服维护</option></select></div>
           <div class="field"><label for="ann-pos">小程序展示位置</label><select id="ann-pos" class="select"><option>首页顶条</option><option>弹窗提醒</option></select></div>
         </div>`,
        `<button type="button" class="btn" data-close-dialog>取消</button>
         <button type="button" class="btn btn-primary" id="btn-confirm-ann">立即发布</button>`
      );
      document.getElementById('btn-confirm-ann')?.addEventListener('click', () => {
        const title = document.getElementById('ann-title').value.trim();
        if (!title) return;
        const id = 'ANN-' + Date.now().toString().slice(-6);
        state.announcements.unshift({
          id,
          title,
          type: document.getElementById('ann-type').value,
          position: document.getElementById('ann-pos').value,
          window: '2026-11-30 ~ 2026-12-15',
          status: '展示中',
        });
        appendAudit('预警与公告', '发布系统公告', id, title, {}, { status: '展示中' });
        document.getElementById('admin-modal').close('confirm');
        U.showToast('新公告已发布并同步至小程序端', 'success');
        renderAll();
      });
    });
  }

  // =========================================================================
  // PAGE 17: 操作审计日志 (PRD §17 — 无多管理员 / 无 RBAC)
  // =========================================================================
  function renderAuditPage() {
    const modules = ['全部', '认证会话', '用户与家庭', '账务核对', '账单导入', '字典与参数', 'AI与语音', '预警与公告'];
    const logs = state.auditLogs.filter((l) => ui.auditModuleFilter === '全部' || l.module === ui.auditModuleFilter);
    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">内置管理员会话状态（只读）</h2>
            <p class="panel-sub">当前仅使用服务端环境变量读取的内置固定管理员账号，暂不建设多管理员账号、RBAC 角色权限或接入外部管理系统</p>
          </div>
          <span class="badge badge-brand">单内置管理员模式</span>
        </div>
        <div class="callout callout-brand" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;font-size:12.5px;">
          <div><strong>内置账号：</strong><code>${state.adminAccountLabel}</code></div>
          <div><strong>本次登录时间：</strong>${state.loginTime}</div>
          <div><strong>来源 IP：</strong><span class="mono">${state.loginIp}</span></div>
          <div><strong>会话策略：</strong>空闲 ${state.sessionIdleMinutes} 分钟自动登出（改密请更新环境变量）</div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">全量操作审计日志（共 ${logs.length} 条 · 只读不可篡改）</h2>
            <p class="panel-sub">数据库层面仅开放 INSERT / SELECT，系统不提供任何编辑或删除审计日志入口</p>
          </div>
          <div class="filter-bar">
            <select id="aud-mod-filter" class="select" aria-label="按模块筛选审计日志">
              ${modules.map((m) => `<option value="${m}" ${ui.auditModuleFilter === m ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-soft btn-sm" id="btn-export-audit">📥 导出合规审计 CSV</button>
          </div>
        </div>

        <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="aud-cap">
          <table class="data-table">
            <caption id="aud-cap" class="visually-hidden">后台全量操作审计日志表</caption>
            <thead>
              <tr><th>日志 ID</th><th>操作时间</th><th>来源 IP</th><th>模块</th><th>动作</th><th>目标对象</th><th>操作原因</th><th>快照</th></tr>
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
                    <td data-label="快照"><button type="button" class="btn btn-sm" data-view-diff="${l.id}">查看变更对比</button></td>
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
    document.querySelectorAll('[data-view-diff]').forEach((b) => {
      b.addEventListener('click', () => {
        const l = state.auditLogs.find((x) => x.id === b.dataset.viewDiff);
        openModal(
          `审计变更快照对比 · ${l.id}（${l.action}）`,
          `<div style="font-size:12.5px;color:var(--ink-secondary);">操作时间：${l.time} · 来源 IP：${l.ip} · 目标：<code>${U.escapeHtml(l.target)}</code><br />原因：${U.escapeHtml(l.reason)}</div>
           <div class="diff-grid">
             <div><div class="panel-sub">变更前（脱敏快照）</div><pre class="code-box">${U.escapeHtml(JSON.stringify(l.before, null, 2))}</pre></div>
             <div><div class="panel-sub">变更后（脱敏快照）</div><pre class="code-box">${U.escapeHtml(JSON.stringify(l.after, null, 2))}</pre></div>
           </div>`
        );
      });
    });
    document.getElementById('btn-export-audit')?.addEventListener('click', () => {
      U.downloadCsv('liberty-admin-audit-logs.csv', [
        ['日志ID', '时间', 'IP', '模块', '动作', '目标', '原因'],
        ...state.auditLogs.map((l) => [l.id, l.time, l.ip, l.module, l.action, l.target, l.reason]),
      ]);
      U.showToast('已导出只读操作审计清单 CSV', 'success');
    });
  }

  // =========================================================================
  // MAIN SHELL & LOGIN HANDLERS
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
        <span><span class="mono" style="opacity:.6;margin-right:6px;">${it.num}</span>${it.title}</span>
      </button>`
    ).join('');
    nav.querySelectorAll('[data-admin-nav]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.adminNav)));

    const cur = NAV_ITEMS.find((i) => i.id === ui.page) || NAV_ITEMS[0];
    document.getElementById('admin-page-title').textContent = cur.title;
    const alerts = countAlerts();
    const pill = document.getElementById('admin-alert-pill');
    pill.textContent = alerts > 0 ? `待处理告警 ${alerts}` : '运行正常';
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
    document.getElementById('admin-content').innerHTML = renderFn();
    bindFn();
  }

  function init() {
    document.querySelectorAll('dialog').forEach(U.attachDialogEnhancements);
    document.getElementById('btn-admin-logout')?.addEventListener('click', () => {
      appendAudit('认证会话', '安全登出', 'ENV:ADMIN_USERNAME', '内置固定管理员主动退出登录', { session: 'active' }, { session: 'closed' });
      state.authenticated = false;
      state.failedAttempts = 0;
      state.lockedUntil = null;
      document.getElementById('login-feedback').innerHTML = '';
      renderAuthSwitch();
      document.getElementById('adm-user').focus();
      U.showToast('已安全退出管理会话', 'success');
    });

    const fb = document.getElementById('login-feedback');
    document.getElementById('admin-login-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.lockedUntil && Date.now() < state.lockedUntil) {
        fb.innerHTML = `<div class="callout callout-danger">连续输错密码已达 5 次，账号处于 15 分钟冷却锁定状态（演示可刷新重置）。</div>`;
        return;
      }
      const u = document.getElementById('adm-user').value.trim();
      const p = document.getElementById('adm-pass').value;
      if (u === 'admin' && p === 'liberty-admin') {
        state.authenticated = true;
        state.failedAttempts = 0;
        state.loginTime = U.nowTimestamp();
        appendAudit('认证会话', '登录成功', 'ENV:ADMIN_USERNAME', '环境变量内置固定账号登录验证通过', { session: 'none' }, { session: 'active' });
        fb.innerHTML = '';
        U.showToast('内置固定管理员登录成功', 'success');
        navigate(ui.page);
      } else {
        state.failedAttempts++;
        appendAudit('认证会话', '登录失败', 'ENV:ADMIN_USERNAME', `密码比对失败（第 ${state.failedAttempts} 次）`, {}, { failedAttempts: state.failedAttempts });
        if (state.failedAttempts >= 5) {
          state.lockedUntil = Date.now() + 15 * 60 * 1000;
          fb.innerHTML = `<div class="callout callout-danger">连续输错 5 次，已触发 15 分钟冷却锁定并写入审计日志！</div>`;
        } else {
          fb.innerHTML = `<div class="callout callout-amber">账号或密码不匹配（已失败 ${state.failedAttempts}/5 次，演示账号 admin / liberty-admin）。</div>`;
        }
      }
    });

    document.getElementById('btn-test-wrong-pass')?.addEventListener('click', () => {
      document.getElementById('adm-pass').value = 'wrong-pass';
      document.getElementById('admin-login-form').requestSubmit();
    });

    const togglePassBtn = document.getElementById('btn-toggle-pass-vis');
    togglePassBtn?.addEventListener('click', () => {
      const passInput = document.getElementById('adm-pass');
      const showing = passInput.type === 'text';
      passInput.type = showing ? 'password' : 'text';
      togglePassBtn.setAttribute('aria-pressed', showing ? 'false' : 'true');
      togglePassBtn.textContent = showing ? '显示密码' : '隐藏密码';
    });

    const h = (window.location.hash || '').replace('#', '');
    if (h === 'login') {
      state.authenticated = false;
    } else if (NAV_ITEMS.some((i) => i.id === h)) {
      ui.page = h;
    }
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
