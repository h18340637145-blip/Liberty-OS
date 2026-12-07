# FRONTEND.md — 双端前端工程架构与实现规范

> 本文约束微信小程序（`apps/miniprogram`）与 Next.js 15 管理后台（`apps/admin`）的代码组织、状态管理、契约复用与交互边界。视觉 Token 见 [DESIGN.md](./DESIGN.md)。

## 1. 同源共享层接入规范（`@liberty/shared`）

- **禁止重复手写业务公式**：预算比例正反算、保障桶年滚存超支判断、账户基准后余额派生、月底双模式补录、工作垫付结算、原付款删除影响评估、目标树月度日历并集去重、家庭月度房租替代、AI 7 天实记门控，**必须**调用 `@liberty/shared` 纯函数，严禁在页面 `.ts`/`.tsx` 中私自拼写第二套算术逻辑。
- **小程序同步机制**：
  - 小程序不直接跨包读取 `packages/shared/src`，而是引用 `apps/miniprogram/miniprogram/shared/index.js`（及 `index.d.ts`）。
  - 修改 `packages/shared/src/**` 后，必须执行 `pnpm --filter @liberty/shared build` 触发 `scripts/sync-miniprogram.mjs` 自动同步，且严禁手动修改 `miniprogram/shared/*`。

## 2. 微信小程序端规范（`apps/miniprogram`）

### 2.1 目录与路由契约
- **5 个主底栏页面**（`custom-tab-bar` 管理高亮态）：
  - `pages/console/index`（人生控制台）
  - `pages/finance/index`（财务中心）
  - `pages/goals/index`（人生规划目标树）
  - `pages/more/index`（更多模块与通知入口）
  - `pages/plan/index`（个人档案与年度预算）
- **主包登录页**：`pages/login/index`（微信身份登录与家庭邀请回跳）。
- **7 个二级功能分包**（保留原页面路径）：
  - `pages/goal-calendar/index`（月度目标日历）
  - `pages/simulator/index`（未来资产情景模拟器）
  - `pages/family/index`（双人家庭共同规划）
  - `pages/ai-review/index`（AI 月度复盘）
  - `pages/career/index`（职业项目与学习产出）
  - `pages/time-health/index`（作息记录与每周 168 小时）
  - `pages/notifications/index`（预警与自定义备忘）
- 在 Wi-Fi 下，控制台预加载家庭、模拟器、复盘、目标日历和通知分包，更多模块页预加载职业、作息和通知分包。
- 控制台、财务中心、目标树、双人家庭和通知中心支持原生下拉刷新，请求结束后关闭刷新动画。

### 2.2 网络通信与会话层（`miniprogram/services/api.ts` & `config/env.ts`）
- 所有请求统一经由 `services/api.ts` 发出，由 `MP_ENV_CONFIG.transportMode`（`auto` / `cloudrun` / `https` / `local`）路由，页面层严禁裸调 `wx.request` 或写死云托管环境 ID。
- 超时配置基线：录音上传 `25s`、合并语音转写拆卡 `45s`、纯文本/备忘录粘贴解析 `25s`、常规业务请求 `15s`、月度复盘生成 `35s`。
- 收到 `401`（含 `ACCOUNT_FROZEN_OR_REVOKED`）时仅处理当前会话并合并重复登录跳转。自动模式下，已发出的写请求遇到传输错误时不重放。
- 录音、读取剪贴板和选择账单文件按用户操作触发隐私授权。仅在用户按住录音键后申请麦克风权限。

### 2.3 页面级关键交互不变量
1. **财务中心表单重置与默认分类（`pages/finance`）**：
   - 记账入口严格固定为 4 项：「支出」「收入」「互转」「工作垫付」（**严禁恢复已下线的独立退款入口**）。
   - 首次进入、从其他类型切回「支出」、以及保存一笔普通支出后重置表单时，主分类默认选中代码 `'dining'`（餐饮）；分类字典异步加载完成后按代码定位 `'dining'`，但**绝不覆盖用户在当前表单中已主动手动改选的分类**；若后台已停用 `'dining'`，置空并提示用户手动选择可用分类。
   - 切至「工作垫付」时，分类选择器仅展示且必选 4 项专用垫付分类（`adv_transport` 交通、`adv_dining` 餐饮、`adv_supplies` 用品、`adv_labor` 用工）。
   - 原付款全额退款走流水行「删除」：先调 `GET /transactions/:id/delete-preview` 展示原付款金额、账户、归属月及余额/补录联动说明，用户二次确认后再调 `DELETE /transactions/:id`。
   - 顶部语音快记横幅正下方紧接共用内联组件 `components/text-quick-card`（「文本快记 · 粘贴备忘录拆卡」，全站 10 个具备语音快记的模块统一挂载，上限 `2000` 字，支持剪贴板一键粘贴与跨天日期提取）；在财务中心仅拆普通支出与收入草稿卡（上限 `30` 张），核对后以幂等键 `ai_text_<cardId>` 单笔或批量入账，在规划/模拟/家庭/事业/作息/复盘/通知模块确认后通过 `bind:draftconfirmed` 带入页面表单。
2. **月度目标日历保存原子性（`pages/goal-calendar`）**：
   - 每个日期格严格区分三态：`achieved`（`✓ 已达成`）、`missed`（`× 未达成`）、`unmarked`（未标记）。
   - 未来日期（`> today`）与目标 `[startDate, endDate]` 范围外日期在 UI 层禁用点击。
   - **失败回滚红线**：点击切换状态触发 `PUT /goals/:id/calendar` 失败时，必须立即回滚单元格与顶部达成天数至上次已成功保存的状态并给出重试提示，严禁保留未落库的乐观假状态。
3. **资产情景模拟器纯沙盒保护（`pages/simulator`）**：
   - 所有滑块、精确月支出手输框（优先级高于滑块步长且允许超滑块上限）及一次性大额事件仅保存在页面内存态，**绝不发起任何修改真实账本或预算的写请求**。

## 3. Web 管理后台规范（`apps/admin`）

### 3.1 Next.js 静态导出硬边界（`next.config.ts`）
- `apps/admin` 配置了 `output: 'export'` 与 `trailingSlash: true`，构建产物为纯静态 `apps/admin/out/`（部署于 CloudBase 静态网站托管或任意 CDN/Nginx）。
- **严禁引入服务端运行时特性**：禁止编写 `app/api/**` Route Handlers、`'use server'` Server Actions、`middleware.ts`、动态 `headers()`/`cookies()` 或依赖请求时 SSR 的动态路由段。
- 公开环境变量仅限 `NEXT_PUBLIC_API_BASE_URL`；严禁在 `apps/admin` 任何文件中引用后端密钥。

### 3.2 数据获取、表格与无障碍组件
- 客户端请求统一通过 `src/lib/admin-api.ts` 封装（携带 `credentials: 'include'` 与 `sessionStorage` 中的管理员 Bearer 令牌），配合 `@tanstack/react-query`（`QueryProvider`）管理缓存与变更后精准 `invalidateQueries`。
- 7 大治理页面（`/overview`、`/users`、`/reconcile`、`/configs`、`/ai`、`/jobs`、`/audit`）统一复用：
  - `ResponsiveDataTable.tsx`：语义化 `<table>`、`<thead>`、`scope="col"`、空状态与加载态对齐、数字列 `.tabular-nums`。
  - `AccessibleTabs.tsx`：完整 `role="tablist"` / `role="tab"` / `aria-selected` 与方向键导航支持。
  - `HighRiskConfirmDialog.tsx`：高危治理动作统一确认框，未填写 `reason`（去空格后非空）前禁用确认按钮。
