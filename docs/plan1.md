# LIBERTY OS 第一阶段产品开发计划（个人记账与后台基础运维）

> **文档状态**：已审核确认（v2.0 · 对齐最新 PRD、技术方案、交互原型与 CloudBase 实测环境）  
> **参考需求**：[LIBERTY产品需求文档.md](./LIBERTY产品需求文档.md)  
> **参考技术方案**：[技术方案.md](./技术方案.md)  
> **参考交互原型**：[prototype/index.html](../prototype/index.html)（[小程序端](../prototype/miniprogram.html) · [Web 后台](../prototype/admin.html)）  
> **更新日期**：2026-11-30

---

## 一、阶段目标与交付总览

本计划面向 **LIBERTY OS 第一阶段（P0 基建 + 第一阶段核心闭环）**，基于「**微信小程序单端（C 端用户产品） + Web 端后台管理系统（B 端数据与运维平台）**」架构分工，交付两套认证与权限硬隔离、共享同一套后端财务裁定口径的可运行应用：

1. **微信小程序端（C 端用户产品）**：仅保留微信原生一键登录（无手机号／短信验证码、**不引入微信支付及任何在线收付款能力**）。打通首次登录极简建账与三大引导入口、个人详情与工资生效月、方案 A「5 大预算桶 + 11 细分类解耦」（支持比例⇄目标金额双向反算、游戏子类预算、保障桶全年滚存防误报、「养猫」可选场景开关）、储蓄卡／现金账户与待补期初／余额校准、手动记账 + 季度奖／年终奖归属期入账 + 语音跨模块拆卡 + AI 实时分类纠错、月度补录防重三选一、微信会话离线账单（CSV／XLSX）导入、人生控制台核心 KPI（含待计算缺项溯源）、全量流水 CSV 导出与个人账本幂等重置。
2. **Web 端后台管理系统（B 端数据与运维平台）**：仅采用服务端环境变量读取的内置固定管理员账号（**不建多管理员账号表、不建 RBAC 角色权限系统、不对接外部管理员系统**）。交付后台数据总览、用户与默认账本脱敏治理（冻结即刻踢下线）、离线账单导入任务监控与解析模板在线测试热发布、第一阶段 **4 项核心账务只读一致性校验**与受控汇总重算（预留二／三期校验槽位）、5 大预算桶与 11 细分类字典软停用配置及版本一键回滚、AI／ASR 脱敏调用监控与关键词纠错／热词维护、轻量系统公告发布撤回与 COS 24h 滞留清理巡检、全量只读操作审计日志。

```mermaid
flowchart LR
    P0["P0 · Monorepo 基建与远端空白 PG 首迁"] --> M1["M1 · 共享计算层与 C/B 双域鉴权底座"]
    M1 --> M2["M2 · 核心财务闭环（账户/预算桶/记账/补录/离线导入）"]
    M1 --> M3["M3 · 后台数据治理（总览/脱敏用户/模板热发/对账重算/字典/审计）"]
    M2 --> M4["M4 · 语音拆卡与 AI 实时分类纠错闭环"]
    M3 --> M4
    M4 --> M5["M5 · 微信小程序 + Web 后台全量联调与 CloudBase 生产验收"]
```

---

## 二、架构红线与 CloudBase 实测环境基线

### 2.1 架构与安全合规硬边界

- **C 端纯微信登录、零支付边界**：小程序仅通过微信云托管私有链路 `X-WX-OPENID`（或 `wx.login` `code` 换取 `openid`）关联唯一主账号与默认个人账本；严禁引入微信支付 SDK、会员充值、打赏或真实资金划转接口。所有账户余额、同人互转与离线账单导入均纯属账务统计记录。
- **B 端单一环境变量管理员**：管理员凭证仅从服务端环境变量 `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH` 读取，采用 `scrypt` 哈希常量时间比对，连续 5 次输错锁定 15 分钟；修改凭证通过更新环境变量并重启服务生效。
- **后台隐私脱敏与只读审计红线**：Web 后台接口 DTO 默认不返回用户私人流水正文、备注、账户卡号与余额明文；高危数据修复仅允许通过幂等事务基于原始已确认流水执行**受控派生汇总重算**，严禁后台直接修改原始流水金额；`admin_audit_logs` 在数据库层禁止 `UPDATE` 与 `DELETE`。

### 2.2 CloudBase 远端实测环境现状（已连入核实）

当前会话已连接并核实目标环境 **`liberty-d7gdoydpg92d5d766`**（国内站 · `ap-shanghai` · 个人版 `baas_personal` · AppID `1317601323`）：

| 资源维度 | 实测现状 | 第一阶段工程策略 |
| :--- | :--- | :--- |
| **PostgreSQL 实例** | `postgres-5g70a5j8`，**`TenantType: SHARED`（共享型 PG）**；旧 44 张表、1 个历史函数与 2 条旧迁移已彻底清空，当前为 **0 表／0 函数／0 迁移空白基线** | 1. 共享型 PG **无 VPC TCP 直连**（不使用生产 `DATABASE_URL` TCP 连接），生产统一由 `apps/api` 持 `CLOUDBASE_ENV_ID` + `CLOUDBASE_API_KEY`（`service_role`）经 CloudBase PG 网关与专用 RPC 函数访问；本地开发与自动化测试自动启用真实 PostgreSQL 引擎 **PGlite**。<br/>2. 全部业务表执行 `REVOKE ALL FROM PUBLIC, anon, authenticated` 并开启 `ENABLE ROW LEVEL SECURITY`（不配置客户端直连 Policy），杜绝绕过 Hono API 直连数据库。<br/>3. 迁移文件名严格遵守 CloudBase 服务端正则 `^[a-z][a-z_]*$`（**`migrationName` 严禁包含数字**）。 |
| **云托管（CloudRun）** | 已存在容器服务 `liberty-api`（状态 `normal`，已开 `PUBLIC` + `MINIAPP` 访问，公网域名见 [`.env`](../.env)） | 第一阶段后端容器构建完成后直接复用 `liberty-api` 服务名发布新版本，严禁在任何接口回显 `x-cloudbase-context` 或 `process.env`。 |
| **Web 托管与跨域会话** | Web 域名（`webapps.tcloudbase.com`）与 API 域名（`sh.run.tcloudbase.com`）分属不同站点，跨站直接发请求会导致 `SameSite=Strict` Cookie 被浏览器拦截 | **默认主方案**：`apps/admin` 通过 Next.js 服务端同源 Route Handler（`/api/admin/*` BFF 反向代理转发至 CloudRun `liberty-api`）或绑定同一自定义根域名，使管理端浏览器请求保持**同源 `HttpOnly + Secure + SameSite=Strict` Cookie**。<br/>**纯静态导出备选**：若部署至纯静态桶无同源代理，则降级为仅存内存（严禁存 `localStorage`）的短效 `Bearer` Token + 30 分钟空闲自动销毁。 |
| **小程序 AppID 已确认** | 已确认统一采用环境绑定的 `WECHAT_MINIAPP_APP_ID=wxadb53ec0d8e81759` | 小程序 `project.config.json` 与后端配置统一使用 `wxadb53ec0d8e81759`，确保微信云托管私有链路 `wx.cloud.callContainer` 免鉴权注入 `X-WX-OPENID` 与同一主体匹配（若后续使用 `wx.login` 直连换票，需同步核对该 AppID 对应的 `WECHAT_MINIAPP_APP_SECRET`）。 |
| **待补运行配置** | [`.env`](../.env) 中 `ADMIN_PASSWORD_HASH` 与 `TENCENT_COS_BUCKET` 暂空 | 提供 `pnpm --filter @liberty/api admin:hash-password` 一键生成 `scrypt` 密码哈希；文件上传封装统一存储接口，本地／未配桶时走服务端安全临时目录（带 24h 自动清理），填入 `TENCENT_COS_BUCKET` 后无缝切至腾讯云 COS 私有桶。 |

---

## 三、交互原型页面与第一阶段工程映射矩阵

严格对照 [prototype/index.html](../prototype/index.html) 中的 17 节页面，明确第一阶段交付范围与二／三期边界，防止范围蔓延或前后端脱节：

### 3.1 微信小程序端（对应 [prototype/miniprogram.html](../prototype/miniprogram.html)）

| PRD 章节 | 原型锚点 | 第一阶段交付策略 | 正式工程目标路径（`apps/miniprogram/miniprogram/`） |
| :--- | :--- | :--- | :--- |
| **01 登录与个人计划** | `#plan` | **完整交付**：微信一键登录弹层、首次三入口、个人详情（自动算周岁）、工资与生效月、5 大预算桶比例⇄目标金额双向反算、「剩余配给储蓄」、「应用到全年（含覆盖历史二次确认）」、「养猫」场景开关 | `pages/login/`、`pages/plan/` |
| **02 人生控制台** | `#console` | **一期核心闭环**：展示当前储蓄、预计月剩余、经济安全周期 KPI 卡与取数依据／「待计算」缺项弹窗、系统公告顶条、跨模块语音入口（一期拆收支与个人计划草稿）、快捷记账／导入入口（愿景／目标／168h 卡片随二三期解锁） | `pages/console/`、`components/voice-drawer/` |
| **03 人生规划中心** | `#goals` | 二期交付（一期不在底部主导航暴露，仅在数据库预留扩展位） | *（第二阶段实现）* |
| **04 财务管理中心** | `#finance` | **一期核心闭环**：① 资金账户（储蓄卡／现金）、待补期初、余额校准、同人互转、经济安全周期确认；② 手动记账 + 季度奖／年终奖归属期入账 + 实时 AI 分类与冲突纠错 + 订阅标记；③ 5 大预算桶进度（含保障桶年滚存防误报、回家探亲年累计对照、游戏子类独立预算）+ 月度补录与防重三选一冲减；④ 微信会话离线 CSV／XLSX 账单导入向导；⑤ 全量 CSV 导出与个人账本重置二次确认（*注：「跨月退款」与「垫付报销」子页签按 PRD 归入第二阶段*） | `pages/finance/`（含账户、记账、预算补录、离线导入、导出重置子模块） |
| **05–10 模拟／家庭／事业／时间／AI 复盘／预警** | `#simulator` ~ `#notifications` | 二、三期交付（一期仅落地语音与实时分类纠错所需的 `/api/v1/ai/*` 实时轻量能力） | *（第二、三阶段实现）* |

### 3.2 Web 端后台管理系统（对应 [prototype/admin.html](../prototype/admin.html)）

| PRD 章节 | 原型锚点 | 第一阶段交付策略 | 正式工程目标路径（`apps/admin/src/app/`） |
| :--- | :--- | :--- | :--- |
| **11 登录与后台数据总览** | `#login` / `#overview` | **完整交付**：环境变量固定账号登录页（5 次输错锁 15 分钟）、今日／7 日／30 日／自定义区间指标卡、记账与导入趋势图、异常待办一键下钻 | `login/page.tsx`、`(dashboard)/overview/page.tsx` |
| **12 用户、账本与家庭** | `#users` | **交付用户与默认账本页签**：按用户 ID／脱敏 OpenID／状态检索、元数据摘要抽屉、受审计临时敏感核对、账号冻结／解冻（即时踢下线）；「家庭关系与归档」页签展示「第二阶段开放」占位 | `(dashboard)/users/page.tsx` |
| **13 账务核对与账单导入** | `#reconcile` | **完整交付一期范围**：离线导入任务监控、COS 滞留文件强制清理、微信／支付宝解析模板编辑 + 脱敏样本测试 + 热发布、**4 项一期只读一致性校验**（基准余额、月度补录非负、防重键冲突、预算大桶已用缓存；退款报销与项目聚合预留二三期槽位）+ 受控汇总重算、平台脱敏聚合 CSV 导出 | `(dashboard)/reconcile/page.tsx` |
| **14 预算桶、字典与参数** | `#configs` | **完整交付**：5 大预算桶默认比例（100% 校验）、11 大记账细分类与二级子类软停用字典、全局业务参数 Diff 弹窗发布与历史版本一键回滚 | `(dashboard)/configs/page.tsx` |
| **15 AI、语音与归类规则** | `#ai` | **完整交付**：AI／ASR 脱敏调用监控日志、本地关键词／澄清／冲突纠错规则库与 IME 安全在线模拟测试、ASR 热词词库维护、模型路由／6s 熔断／紧急降级总开关／单用户日配额配置 | `(dashboard)/ai/page.tsx` |
| **16 预警任务、推送与公告** | `#jobs` | **一期轻量子集**：交付「COS 24h 临时文件清理巡检任务」与「小程序系统公告发布／撤回」（支撑小程序控制台顶条公告闭环）；每日续费／超支／安全周期扫描与微信订阅消息投递日志按 PRD 留至第三阶段开放 | `(dashboard)/jobs/page.tsx` |
| **17 操作审计日志** | `#audit` | **完整交付**：内置管理员只读会话状态卡 + 全量不可篡改操作审计日志检索、Before/After 脱敏 JSON 快照对比弹窗与合规 CSV 导出 | `(dashboard)/audit/page.tsx` |

---

## 四、组件化研发方案（按依赖自底向上）

### 1. Monorepo 基建与共享领域层（`packages/shared`）

- **根目录工程配置**：
  - 新建 `package.json`、`pnpm-workspace.yaml`、`turbo.json`、`tsconfig.base.json`、`.dockerignore`，统一提供 `dev`、`build`、`typecheck`、`test`、`lint` 命令。
  - 更新 [`.gitignore`](../.gitignore)：将旧 `apps/web/out/` 修正为 `apps/admin/out/`，忽略 `.cloudbase/` 临时凭据缓存与 `.data/pglite`。
- **`packages/shared` 核心模块**：
  - `src/constants/budget.ts`：定义方案 A 5 大预算桶（`essential` 36% / `flexible` 17% / `protection` 4% 年滚存 / `growth` 3.5% / `savings` 39.5%）、11 大记账细分类与二级子类、可选场景（`cat` 默认关闭）及默认业务参数。
  - `src/calculators/budget.ts`：全整数运算（金额分 `_cents` + 万分比 `ratioBp`，`1% = 100 bp`）：
    - 改比例实时计算月度预算分值与「保障与防风险」全年滚存总额（`×12`）；
    - 输入目标月金额反算两位小数比例（`Math.round((amountCents * 10000) / salaryCents)`）与合计 `≤ 10000 bp` 校验；
    - 「剩余比例配给储蓄目标」一键补齐；
    - 工资生效月时间轴解析（查询任意 `YYYY-MM` 当月适用的税后工资，不回溯篡改生效前月份）；
    - 「保障与防风险」按全年滚存额度判断超支、「回家探亲」全年累计对照与「生活与娱乐 → 游戏」子类独立预算校验。
  - `src/calculators/ledger.ts`：
    - 账面当前余额计算（`baseline_balance_cents + SUM(occurred_at > baseline_at)`；`pending_initial = true` 的账户正常记流水但不纳入储蓄与安全周期汇总）；
    - 经济安全周期计算（月缴直计、季缴 `÷3`、年缴 `÷12` 按月摊销生成必要生活成本建议值，`可用流动储备 ÷ 已确认月必要生活成本`；缺少储备或成本时返回 `pending_items` 缺项列表，严禁当零计算）；
    - 奖金归属期汇总规则（季度奖归属指定 `YYYY-Qn` 及年度收入报表，年终奖归属指定 `YYYY` 年度报表，实际到账日更新收款账户余额与到账月现金流）；
    - 月度补录差额（`residual = totalInput - itemizedSum`，`< 0` 抛校验错误）与新增逐笔选择「已包含在月度补录里」时的差额冲减计算。
  - `src/schemas/`：沉淀 C 端 `/api/v1/*` 与 B 端 `/api/admin/v1/*` 全套 Zod Schema 与错误码契约。
  - `tsup.config.ts`：输出 ESM 给 `apps/api` 与 `apps/admin`，同时输出扁平单文件 CJS + `.d.ts` 至 `apps/miniprogram/miniprogram/shared/`。

---

### 2. CloudBase PostgreSQL 版本化迁移与双模式数据层

严格遵守 CloudBase PG 迁移规则（路径 `cloudbase/migrations/<14位时间戳>_<仅小写字母与下划线>.sql`）：

- **迁移文件 1：`cloudbase/migrations/20261130000100_liberty_stage_one_schema.sql`**
  - **C 端第一阶段核心表**（预留二／三期外键扩展位）：
    - `master_users`（`id`、`wechat_openid UNIQUE NOT NULL`、`status IN ('active','frozen','deleting')`、`frozen_reason`、`token_version INT NOT NULL DEFAULT 1`、时间戳）；
    - `user_profiles`（`user_id PK`、姓名、性别、出生日期、工作状态、岗位、`confirmed_necessary_cost_cents`）；
    - `salary_histories`（`UNIQUE(user_id, effective_month)`、`net_salary_cents BIGINT`）；
    - `user_scene_switches`（`UNIQUE(user_id, scene_code)`，默认 `cat = false`）；
    - `ledgers`（部分唯一索引 `UNIQUE(owner_user_id) WHERE type = 'personal_default'` 防并发重复建账）；
    - `accounts`（约束 `account_type IN ('debit_card','cash')`、`pending_initial`、`include_in_savings`、`include_in_runway`、`baseline_balance_cents`、`baseline_at`）；
    - `account_calibrations`（账面值、实际值、差额、`include_diff_in_uncategorized`、`calibrated_at`）；
    - `annual_budget_ratios`、`monthly_budgets`、`sub_category_budgets`（支持 5 大预算桶 `bucket_code`、`ratio_bp`、`effective_salary_cents` 及游戏子类独立预算）；
    - `transactions`（`amount_cents BIGINT`、`direction IN ('income','expense','self_transfer')`、`category_code`、`sub_category_code`、`bucket_code`、`occurred_on`、`budget_month`、`bonus_period`、`account_id`、`counterparty_account_id`、`scope`、`project_id`、`beneficiary`、`tags JSONB`、`idempotency_key UNIQUE`、`UNIQUE(ledger_id, import_source, external_tx_id)`）；
    - `monthly_lump_sums`（`UNIQUE(ledger_id, year_month, category_scope)`，`input_total_cents`、`residual_cents`）；
    - `subscriptions`（关联流水／类别、周期 `monthly`/`quarterly`/`yearly`、下次续费日、`status IN ('active','cancelled')`）；
    - `import_jobs` & `import_job_rows`（`source IN ('wechat_offline','alipay_offline')`、`parser_template_version`、`storage_key`、编码识别、行状态 `ready`/`duplicate`/`incomplete`/`imported`/`skipped`、账户映射、`cleaned_at`）；
    - `ai_usage_logs`（脱敏请求元数据、任务类型、模型、耗时、Token、状态、降级／拦截原因）。
  - **B 端第一阶段运维与配置表**：
    - `budget_bucket_dicts`、`category_dicts`、`system_params`、`config_versions`（软停用 `is_active` 保障历史向后兼容 + JSONB 快照一键回滚）；
    - `import_parser_templates`（预置 `wechat_offline` 与 `alipay_offline` 初始已发布模板）；
    - `ai_classification_rules`（预置 PRD 样本：猫保险冲突纠错、养猫驱虫精准建议、买药人用／猫用澄清）、`asr_hotwords`、`ai_runtime_configs`；
    - `reconciliation_runs`、`admin_export_jobs`、`cron_job_runs`、`system_announcements`；
    - `admin_login_attempts`（记录连续失败次数与 `locked_until`）；
    - `admin_audit_logs`（附数据库触发器阻止 `UPDATE`／`DELETE`，强制只读不可篡改）。
  - **表级安全锁死**：对所有业务表统一执行 `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;` 并 `ENABLE ROW LEVEL SECURITY`。
- **迁移文件 2：`cloudbase/migrations/20261130000200_liberty_stage_one_rpc.sql`**
  - 创建仅授予 `service_role` 执行权限（校验 `current_user = 'service_role'` 且 JWT `role = 'service_role'`）的后端专用网关 RPC 函数集，覆盖：通用参数化后端事务执行器、并发安全建账 `fn_ensure_default_ledger`、月度补录冲减入账、离线账单批量确认入账、个人账本幂等重置与后台受控汇总重算（原子写入 `admin_audit_logs`）。
- **双模式数据库访问层 (`apps/api/src/db/`)**：
  - 统一封装 Repository／Query Runner 接口：生产环境（配置 `CLOUDBASE_ENV_ID` + `CLOUDBASE_API_KEY`）通过 CloudBase PG 网关 RPC 执行；本地开发与 CI 单测自动拉起 **PGlite** 内存／本地目录实例并顺序回放 `cloudbase/migrations/*.sql`，实现零外部网络依赖的 100% 真实 PostgreSQL SQL 验证。

---

### 3. 统一后端服务（`apps/api` — Hono + Zod OpenAPI）

```mermaid
sequenceDiagram
    participant MP as 微信小程序 (/api/v1/*)
    participant ADM as Web 后台 BFF (/api/admin/v1/*)
    participant API as Hono API (liberty-api)
    participant PG as CloudBase SHARED PG (service_role RPC) / 本地 PGlite

    MP->>API: X-WX-OPENID / wx.login code → C 端 JWT (JWT_SECRET, aud:miniprogram)
    API->>PG: 校验 status='active' & token_version 匹配
    ADM->>API: 同源转发 + 固定账号密码 → 管理 Cookie (ADMIN_JWT_SECRET, aud:admin)
    API->>PG: 校验 5次/15分钟冷却 + 高危写操作同事务落盘 admin_audit_logs
```

- **核心中间件 (`apps/api/src/middleware/`)**：
  - `auth-mp.ts`：签发并校验 C 端 JWT（`aud: "miniprogram"`），每次请求核对用户非冻结且 `token_version` 一致；`NODE_ENV=development` 下提供显式开关支持本地模拟器调试 `openid`，生产构建硬编码关闭。
  - `auth-admin.ts`：常量时间校验 `ADMIN_USERNAME` 与 `ADMIN_PASSWORD_HASH`（`scrypt`），维护 `admin_login_attempts`（5 次失败锁 15 分钟），签发独立 `ADMIN_JWT_SECRET`（`aud: "admin"`）会话并校验 `ADMIN_SESSION_IDLE_MINUTES` 空闲超时；配套 `scripts/hash-admin-password.ts`。
  - `audit.ts` & `sanitize.ts`：高危管理接口强制校验非空 `reason` 并在同事务记录变更前后脱敏快照；AI 调用前置正则与字段白名单脱敏（剔除卡号、手机号、姓名、单号）；全局响应过滤杜绝回显 `x-cloudbase-context`。
- **C 端第一阶段路由 (`apps/api/src/modules/`)**：
  - `auth.ts`：微信登录换票与并发安全默认建账、Token 刷新、登出。
  - `config.ts`：按 `config_version` 下发最新 5 大预算桶、11 细分类、全局参数与当前生效系统公告。
  - `profile.ts`：个人详情、工作岗位、工资生效月历史、年度／月度 5 桶比例保存、「应用到全年」（默认本月及后续，勾选覆盖历史返回受影响月份预览并需确认）、「养猫」场景开关。
  - `accounts.ts`：储蓄卡／现金账户创建与列表、补填期初余额、直接余额校准（记录账面值／实际值／差额，可选差额是否入当月未分类并走防重核对）、同人账户互转。
  - `transactions.ts`：手动记账（实时返回 AI 分类建议／澄清／冲突纠错）、季度奖与年终奖归属期入账、语音草稿逐卡／全部确认（`idempotency_key` 锁卡防重）、月度补录差额保存与新增流水重复三选一（「已包含在月度补录里」自动扣减补录余款）、订阅状态与续费日推进、个人流水改删与关联余额／预算重算、全量流水 CSV 导出、个人账本重置预览与二次确认幂等重置（严格保留共同记录扩展位）。
  - `imports.ts`：生成临时上传凭证（COS 24h 私有桶／本地安全临时区）、读取最新已发布 `import_parser_templates` 解析 `.csv`（`iconv-lite` 自动探测 UTF-8 BOM／GBK，失败保留原文件允许指定编码重试）与 `.xlsx`（`exceljs`），执行交易单号防重、手记／语音相似候选提示、同人划转双账户关联、勾选确认入账及已覆盖月度补录自动冲减。
  - `console.ts`：人生控制台核心指标聚合（当前储蓄、预计月到手工资、预计月花销、预计月剩余、经济安全周期、待补期初账户提示与缺项明细）。
  - `ai.ts`：小程序音频转写（Gemini 3.5 Transcribe 与后台热词）、本地关键词与纠错规则匹配 + 智谱 `glm-4-flash` JSON Schema 拆卡／分类（`6s` 超时熔断或后台开启紧急降级时立即返回已有转写供前端无缝手填），记录脱敏 `ai_usage_logs`。
- **B 端第一阶段治理路由 (`apps/api/src/admin/`)**：
  - `auth.ts`、`overview.ts`、`users.ts`、`imports.ts`、`reconcile.ts`（一期激活 4 项账务只读校验 + 受控汇总重算 + 脱敏聚合 CSV 导出）、`configs.ts`、`ai.ts`、`jobs.ts`（一期含 COS 24h 滞留清理巡检与手动触发）、`announcements.ts`（一期轻量公告发布／撤回）、`audit.ts`。

---

### 4. 微信小程序端第一阶段实现（`apps/miniprogram`）

对齐 [miniprogram.html](../prototype/miniprogram.html) 的暖米白 `#F5F4EF` + 森林绿 `#1D6B52` 视觉体系，采用原生 TypeScript + `tdesign-miniprogram`：

- **基础设施**：`project.config.json`、`miniprogram/app.json`、`miniprogram/services/api.ts`（生产走 `wx.cloud.callContainer({ config: { env: 'liberty-d7gdoydpg92d5d766' }, path: '/api/v1/...', header: { 'X-WX-SERVICE': 'liberty-api' } })`，本地开发走 `http://localhost:3001`；内置 Token 刷新与 `config_version` 字典同步）。
- **核心业务页面与组件**：
  - `pages/login/`：微信一键登录页（清晰呈现纯微信登录、无手机号绑定、零微信支付边界）。
  - `pages/console/`：人生控制台（系统公告顶条、跨模块语音录入按钮、首次三大快捷入口、储蓄／月剩余／安全周期卡片及统计依据与缺项弹窗）。
  - `pages/plan/`：个人详情与个人计划（生日自动周岁、岗位与税后月薪生效月、5 大预算桶比例与目标金额双向实时输入、「剩余比例配给储蓄目标」、「应用到全年」月份预览确认弹窗、「养猫」场景开关）。
  - `pages/finance/`：财务管理中心（账户列表与待补期初／余额校准弹窗；手动记账含季度／年度奖金归属期选择、订阅勾选及 AI 实时分类／冲突纠错条；5 大预算桶月度／全年滚存进度、游戏子类预算与月度补录防重三选一弹窗；微信会话选文件向导——显式展示标准引导文案「请先将解压后的账单文件发送至微信『文件传输助手』，再点击选择文件」及加密 ZIP 本机解压提示、编码切换重试、支付方式映射与标重预览；个人全量流水 CSV 生成并转发文件传输助手、个人账本重置影响预览与二次确认）。
  - `components/voice-drawer/`：`wx.getRecorderManager`（`mp3`/`aac`）录音抽屉，展示识别文本与拆分草稿卡，支持单卡编辑／删除／确认锁定「已保存（锁定）」、全部确认完整卡并高亮缺字段卡、AI 超时无缝降级手填与幂等重试。

---

### 5. Web 端后台管理系统第一阶段实现（`apps/admin`）

对齐 [admin.html](../prototype/admin.html) 与 Modern Web Guidance（原生 `<dialog>` + CSS 滚动遏制、容器查询语义化响应式表格、中文输入法 `isComposing || keyCode === 229` 安全回车），采用 Next.js App Router + Tailwind CSS + shadcn/ui + TanStack Query + TanStack Table：

- **同源安全代理层**：`src/app/api/admin/[...path]/route.ts` 将管理端请求服务端同源转发至 `liberty-api`，彻底规避跨域名 `SameSite=Strict` Cookie 丢失问题。
- **7 大管理模块页面**：
  - `/login`：内置固定管理员登录页（展示环境变量单管理员说明、输错 5 次 15 分钟冷却提示）。
  - `/overview`：后台数据总览（今日／7 日／30 日切换、6 项核心指标卡、记账与导入趋势图、异常待办一键下钻）。
  - `/users`：用户与默认账本脱敏检索表、元数据摘要抽屉、必填原因的临时敏感字段核对、冻结／解冻高危二次确认弹窗（家庭页签提供二期占位说明）。
  - `/reconcile`：离线账单导入任务监控表、滞留临时对象强制清理、微信／支付宝解析模板编辑器 + 脱敏样本在线回归测试 + 热发布、一期 4 项只读一致性校验与受控汇总重算弹窗、平台脱敏聚合 CSV 导出。
  - `/configs`：5 大预算桶默认比例（合计 100% 实时校验）、11 细分类与子类软停用字典树、全局业务阈值 Diff 对比发布与历史版本一键回滚。
  - `/ai`：AI／ASR 脱敏调用日志检索、关键词／纠错规则库与 IME 安全在线测试框、ASR 热词标签增删、模型路由／6s 熔断／全局紧急降级开关／单用户日配额保存。
  - `/jobs` & `/audit`：COS 24h 清理巡检与小程序系统公告发布／撤回；内置管理员只读会话卡 + 全量不可篡改操作审计日志表、Before/After 脱敏快照对比弹窗与合规 CSV 导出。

---

## 五、第一阶段里程碑与工作项排期

| 里程碑 | 顺序 | 核心工作项 | 交付与退出标准 |
| :--- | :---: | :--- | :--- |
| **P0 · 基建与首迁** | 0.1 | 核对小程序 AppID 并搭建 Monorepo 与 `packages/shared` | 确认小程序 AppID；跑通 `pnpm` + `Turborepo` + `tsup`，`packages/shared` 纯计算单测全绿并自动产出小程序 `shared/` 扁平文件 |
| **P0 · 基建与首迁** | 0.2 | 编写两份合规迁移 SQL 并完成本地 PGlite + 远端空白 PG 首迁 | `20261130000100_liberty_stage_one_schema.sql` 与 `20261130000200_liberty_stage_one_rpc.sql` 在本地 PGlite 及远端 `liberty-d7gdoydpg92d5d766` 通过 `applyMigration` 落地，验证 RLS 开启且 `anon`/`authenticated` 无直连表权限 |
| **M1 · 双域鉴权与配置** | 1.1 | C 端纯微信登录、并发防重建账与配置引导下发 | 并发同一 `openid` 首次登录仅建 1 本默认账本；`/api/v1/config` 按版本下发 5 大预算桶、11 细分类与生效公告 |
| **M1 · 双域鉴权与配置** | 1.2 | B 端环境变量固定账号登录、同源代理与只读审计底座 | `scrypt` 哈希校验 + 5 次输错锁 15 分钟；C 端令牌访问 `/api/admin/v1/*` 拒绝；高危操作同事务写入不可删改 `admin_audit_logs` |
| **M1 · 双域鉴权与配置** | 1.3 | 个人详情、5 桶双向预算与后台字典／参数版本发布 | 打通月薪生效月、5 桶双向反算、覆盖历史二次确认、「养猫」开关，以及后台字典软停用、参数 Diff 发布与一键回滚 |
| **M2 · 核心财务与对账** | 2.1 | 储蓄卡／现金账户、待补期初、余额校准与安全周期 | 待补期初正常记账但不计入储蓄汇总；补期初或直接校准确立基准时点；年缴保费 ¥1,200 折算 ¥100/月计算安全周期 |
| **M2 · 核心财务与对账** | 2.2 | 手动记账、奖金归属期、月度补录防重与控制台 KPI | 通过 PRD 全部财务算例（含 4 月收 Q1 奖金、鞋款 ¥500 + 补录 ¥3,000 + 校准 ¥7,000 + 餐费 ¥100、保障桶年滚存防误报） |
| **M2 · 核心财务与对账** | 2.3 | 微信会话离线账单导入与后台解析模板热更新 | 完成 CSV(UTF-8 BOM／GBK 切换重试) & XLSX 解析、单号标重与相似候选提示、补录冲减；后台支持脱敏样本测试并热发布新模板、强制清理滞留临时文件 |
| **M2 · 核心财务与对账** | 2.4 | 全量 CSV 导出、个人账本重置与后台只读对账重算 | 小程序导出本人可见全量 CSV、二次确认幂等重置个人账本；后台执行 4 项一期只读一致性校验与受控汇总重算并留痕 |
| **M3 · 语音与 AI 纠错** | 3.1 | 小程序语音拆卡、AI 实时分类纠错与 6s 超时降级 | 打通录音 → ASR（后台热词）→ 脱敏 → 规则库 + `glm-4-flash` 拆卡／纠错；完整卡先锁、缺字段卡高亮留页、超时无缝切手填 |
| **M3 · 语音与 AI 纠错** | 3.2 | 后台 AI 脱敏日志、关键词纠错在线测试与热词配置 | 后台日志零原文／零音频落盘；在线测试“猫保险续费／买药／驱虫药”即时返回命中规则；支持一键开启紧急降级总开关 |
| **M4 · 双端交付与上云** | 4.1 | 微信小程序与 Web 后台全页面联调及自动化回归 | `pnpm test`、`pnpm typecheck`、`pnpm build` 全部通过；微信开发者工具与桌面浏览器完成端到端交互验收 |
| **M4 · 双端交付与上云** | 4.2 | CloudRun `liberty-api` 与 Web 后台生产部署验收 | 更新部署 `liberty-api` 容器与 `apps/admin`，验证线上接口健康、真机 `callContainer` 连通、后台同源会话与审计闭环，输出一期 Walkthrough |

---

## 六、第一阶段核心数值与安全验收算例表

所有算例同时写入自动化测试（Vitest + PGlite）与手工验收清单，必须 100% 精确一致：

| 编号 | 验收场景 | 输入条件 | 期望精确结果 |
| :---: | :--- | :--- | :--- |
| **C-01** | 5 大预算桶分配与反算 | 预计月薪 ¥11,000；默认 36% / 17% / 4% / 3.5% / 39.5%；再手输某桶 ¥4,000 | 月支出预算 ¥6,655，月储蓄目标 ¥4,345，未分配 ¥0，保障桶年滚存 ¥5,280；输入 ¥4,000 反算为 `36.36%`（`3636 bp`），总和 `>100%` 阻断保存 |
| **C-02** | 工资生效月隔离 | 1–6 月月薪 ¥10,000，7 月调薪至 ¥11,000，点「应用到全年（默认本月及后续）」 | 仅更新当月及后续月份预算金额，1–6 月历史预算与历史复盘快照保持原 ¥10,000 基准不变 |
| **C-03** | 期初分配与待补期初 | 期初储蓄 ¥20,000（招行卡 ¥15,000 + 现金 ¥5,000），另建工行卡未填期初记支出 ¥320 | 控制台当前储蓄显示 **¥20,000**，工行卡标「待补期初」不计入汇总；直接校准工行卡为 ¥2,000 后移除待补标记，储蓄汇总变为 **¥22,000** |
| **C-04** | 月度补录 + 校准 + 冲减防重 | 银行卡期初 ¥10,000 → 3 月逐笔记买鞋 ¥500 → 月底填总支出 ¥3,000 → 校准银行卡至真实余额 ¥7,000 → 补记校准前已含在补录内的餐费 ¥100 | 填总支出后：银行卡余额 **¥9,500**，补录差额 **¥2,500**，月报支出 **¥3,000**；校准并补记 ¥100 选「已包含在月度补录里」后：逐笔 **¥600**、补录余款 **¥2,400**、3 月月报仍为 **¥3,000**、银行卡余额仍为 **¥7,000** |
| **C-05** | 季度奖归属期与现金流 | 4 月 15 日收到第一季度奖金 ¥2,000 入招行卡 | 4 月招行卡余额 ＋¥2,000 且 4 月现金流单列展示；收入报表归入 **Q1 季度收入**与**本年度收入**（不虚增 4 月常规月度工资预算） |
| **C-06** | 保障桶年滚存 & 安全周期摊销 | 11 月支付百万医疗险年缴保费 ¥1,200；确认月必要生活成本 ¥4,200，可用储备 ¥90,000 | 11 月实际记账 ¥1,200，对照「保障与防风险」全年滚存 ¥5,280 **不触发超支误报**；安全周期建议成本含摊销 **¥100/月**，安全周期 = `90000 ÷ 4200 = 21.4 个月` |
| **C-07** | AI 分类冲突纠错与超时降级 | 手记输入“猫保险续费 380”但手选「养猫 → 就诊」；语音录入模拟 6s 超时 | 前端展示冲突提醒建议改选「保险 → 猫」；语音超时保留已有转写文字与草稿卡片，无缝切换手填且已确认卡片幂等只写一次 |
| **C-08** | 双域安全、冻结踢下线与只读审计 | C 端 JWT 请求 `/api/admin/v1/users`；管理员冻结 `U-10081`；管理员无 `reason` 调重算；尝试 `DELETE FROM admin_audit_logs` | C 端越权返回 `401/403`；冻结后该用户原 C 端 JWT 立即返回 `401`；缺 `reason` 返回 `400`；有效重算自动新增审计快照；`DELETE` 审计日志被数据库直接拒绝 |

---

## 七、验收命令清单

1. **自动化验证**：
   ```bash
   pnpm --filter @liberty/shared test
   pnpm --filter @liberty/api test
   pnpm typecheck
   pnpm build
   ```
2. **远端 CloudBase PG 迁移与权限验证（P0.2 执行）**：
   - 使用 `managePgDatabase(action="planMigration")` 预检 → `managePgDatabase(action="applyMigration")` 依次推送 `20261130000100_liberty_stage_one_schema` 与 `20261130000200_liberty_stage_one_rpc` → `managePgDatabase(action="listMigrations")` 确认版本落库 → `queryPgDatabase(action="sql")` 核验全部表 `rowsecurity = true` 且无匿名客户端权限。

---

## 八、二／三期平滑演进预留

- **第二阶段无缝挂载**：`transactions` 已预留 `budget_month`（跨月退款默认冲减原消费月）、`scope` 与 `beneficiary`，二期直接增量添加迁移脚本扩展四层目标树、双人家庭共同账单／小程序内改删审批／内部转账／只读归档、垫付报销、未来资产情景模拟器与 7 天硬门控 Liberty AI 月度复盘，并解锁后台「家庭诊断」及「退款报销对账」槽位。
- **第三阶段无缝挂载**：启用职业技能树与五栏项目看板（直连 `transactions.project_id` 与已确认工时）、168h 作息模板与连续两周睡眠／加班核对，以及云托管定时触发器驱动的续费／超支／安全周期主动预警与微信订阅消息投递看板。
