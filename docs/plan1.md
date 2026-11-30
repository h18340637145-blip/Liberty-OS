# LIBERTY OS 第一阶段产品开发计划（个人记账与后台基础运维）

> **文档状态**：第一阶段开发计划  
> **参考需求**：[LIBERTY产品需求文档.md](./LIBERTY产品需求文档.md)  
> **参考技术方案**：[技术方案.md](./技术方案.md)  
> **参考交互原型**：[prototype/index.html](../prototype/index.html)（[小程序端](../prototype/miniprogram.html) · [Web 后台](../prototype/admin.html)）  
> **更新日期**：2026-11-30

---

## 一、阶段目标与交付范围

基于最新确认的产品需求、技术方案与交互原型，本计划覆盖 **LIBERTY OS 第一阶段（P0 基建 + 第一阶段核心闭环）** 的完整研发与验收工作，交付两套权限硬隔离、共享单一后端裁定口径的应用：

1. **微信小程序端（C 端用户产品）**：纯微信原生一键登录自动建默认账本（无手机号／短信、**不接入微信支付**），打通个人详情、5 大预算桶双向反算与「养猫」场景开关、储蓄卡／现金账户与余额校准、手动记账 + 语音跨模块拆卡 + AI 分类纠错、月度补录防重、微信会话离线账单（CSV／XLSX）导入、人生控制台核心 KPI、全量 CSV 导出及个人账本重置。
2. **Web 端后台管理系统（B 端数据与运维平台）**：采用服务端环境变量读取的内置固定管理员账号（**无多管理员与 RBAC**），交付后台数据总览、用户与默认账本脱敏治理（冻结即踢下线）、离线账单导入监控与解析模板热更新、6 项账务只读一致性校验与受控汇总重算、5 大预算桶与 11 细分类字典配置及版本回滚、AI／ASR 监控与热词规则管理、全量不可篡改操作审计日志。

```mermaid
flowchart LR
    P0["P0 · Monorepo 与迁移基建"] --> M1["M1 · 共享计算层与双域鉴权后端"]
    M1 --> M2["M2 · 财务核心引擎（记账/校准/补录/离线导入/AI）"]
    M1 --> M3["M3 · B 端治理接口（对账/模板/字典/审计）"]
    M2 --> M4["M4 · 微信小程序第一阶段页面（TS + TDesign）"]
    M3 --> M5["M5 · Web 后台管理系统（Next.js + shadcn/ui）"]
    M4 --> M6["M6 · 联调回归与 CloudBase 上云验收"]
    M5 --> M6
```

---

## 二、架构红线与前置确认事项

### 2.1 架构与合规硬边界
- **C 端仅微信登录，不接入微信支付**：小程序仅使用 `X-WX-OPENID` / `wx.login` 换取 `openid` 映射唯一主账号与默认账本；所有「离线账单导入」仅通过 `wx.chooseMessageFile` 上传本地解压的 CSV／XLSX 文件，不涉及任何在线收付款或真实资金划转。
- **B 端仅内置固定管理员账号**：登录凭证由服务端环境变量 `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH` 读取，采用 `scrypt` 哈希常量时间比对，连续 5 次输错锁定 15 分钟；不建管理员账号表与 RBAC 角色表，不对接其他管理员系统。
- **后台数据脱敏与只读审计红线**：Web 后台接口默认不返回用户私人流水正文、余额明文与私人愿望；高危修复仅支持基于已确认流水的受控汇总重算，严禁后台直接修改原始流水金额；`admin_audit_logs` 仅开放追加写入与查询。

### 2.2 当前环境缺口与前置处理策略
1. **环境变量待补项**：[`.env`](../.env) 中 `ADMIN_PASSWORD_HASH` 与 `TENCENT_COS_BUCKET` 当前为空。后端将提供密码哈希生成脚本（`pnpm --filter @liberty/api admin:hash-password`）生成 `scrypt` 哈希；临时文件存储提供 COS 抽象层与本地安全临时目录降级（自动 24h 清理），补填 `TENCENT_COS_BUCKET` 后自动切至腾讯云 COS。
2. **本地联调与 CloudBase 上云节奏**：本地开发与自动化集成测试优先基于真实 PostgreSQL 引擎 **PGlite** 顺序执行 `cloudbase/migrations/`，并在 `NODE_ENV=development` 下提供演示 OpenID 登录模式（生产环境强制禁用）；完成 CloudBase 认证后，先通过只读查询确认 `liberty-d7gdoydpg92d5d766` 已有表结构无冲突，再统一推送版本化 SQL 迁移与 CloudRun／Web 部署。

---

## 三、组件化研发方案（按依赖自底向上）

### 1. Monorepo 基建与共享领域层（`packages/shared`）

建立可重复执行的 `pnpm` + `Turborepo` 工程骨架，将 PRD 中所有金融精度口径、5 大预算桶计算与 Zod 契约沉淀为纯 TypeScript 共享包，并自动同步扁平产物至原生小程序。

- **根目录工程配置**：
  - 新增 `package.json`、`pnpm-workspace.yaml`、`turbo.json`、`tsconfig.base.json`、`.dockerignore`，统一定义 `dev`、`build`、`typecheck`、`test`、`lint` 脚本。
  - 更新 [`.gitignore`](../.gitignore)（将旧 `apps/web/out/` 调整为 `apps/admin/out/`）。
- **`packages/shared` 核心内容**：
  - `src/constants/budget.ts`：定义方案 A 5 大预算桶（`essential` 36% / `flexible` 17% / `protection` 4% 年滚存 / `growth` 3.5% / `savings` 39.5%）、11 大记账细分类与二级子类、可选场景开关（`cat` 默认关闭）。
  - `src/calculators/budget.ts`：全整数（金额分值 `_cents` + 万分比 `ratioBp`）实现改比例算月金额与年滚存、填目标月金额反算两位小数比例、「剩余比例配给储蓄目标」、总比例 `≤ 10000 bp` 校验及工资生效月查找。
  - `src/calculators/ledger.ts`：实现账面当前余额（`baseline_balance_cents + SUM(occurred_at > baseline_at)`，`pending_initial` 排除储蓄汇总）、经济安全周期（年缴 `÷12`、季缴 `÷3` 摊销与 `可用储备 ÷ 月必要生活成本`）、月度补录差额（`totalInput - itemizedSum`，`< 0` 阻断）与冲减扣款校验。
  - `src/schemas/`：C 端 `/api/v1/*` 与 B 端 `/api/admin/v1/*` 全套 Zod 请求／响应 Schema 与统一错误码枚举。
  - `tsup.config.ts`：同时构建 ESM（给 `api` / `admin`）与单文件 CJS + `.d.ts` 自动同步至 `apps/miniprogram/miniprogram/shared/`。

---

### 2. CloudBase PostgreSQL 版本化迁移与数据访问层

严格遵守 CloudBase PostgreSQL 迁移规范（`cloudbase/migrations/<YYYYMMDDHHMMSS>_<name>.sql`），确保本地 PGlite 与远端 CloudBase PG 共用同一套 SQL Schema 与原子事务函数。

- **版本化迁移文件**：`cloudbase/migrations/20261130000001_stage1_core.sql`
  - **C 端业务表**：`master_users`（`wechat_openid UNIQUE`、`status`、`token_version`）、`user_profiles`、`salary_histories`、`user_scene_switches`、`ledgers`（`UNIQUE(owner_user_id) WHERE type = 'personal_default'`）、`accounts`（仅 `debit_card`/`cash`）、`account_calibrations`、`annual_budget_ratios`、`monthly_budgets`、`transactions`（`idempotency_key UNIQUE` + `UNIQUE(ledger_id, import_source, external_tx_id)`）、`monthly_lump_sums`、`subscriptions`、`import_jobs`、`import_job_rows`、`ai_usage_logs`。
  - **B 端运维与配置表**：`budget_bucket_dicts`、`category_dicts`、`system_params`、`config_versions`、`import_parser_templates`（预置微信／支付宝离线账单初始解析模板）、`ai_classification_rules`（预置 PRD 纠错规则如「猫保险续费 → 保险·猫」）、`asr_hotwords`、`ai_runtime_configs`、`reconciliation_runs`、`admin_export_jobs`、`system_announcements`、`admin_login_attempts`、`admin_audit_logs`（约束禁止 `UPDATE`/`DELETE`）。
  - **原子数据库函数**：封装并发建账（`fn_ensure_user_default_ledger`）、月度补录冲减入账、个人账本幂等重置与受控汇总重算，兼容 CloudBase PG 网关 RPC 调用。
- **双模式数据层 (`apps/api/src/db/`)**：
  - `schema.ts`：与迁移 SQL 1:1 对应的 Drizzle PostgreSQL Schema 定义。
  - `client.ts`：支持 `DATABASE_URL` 直连 PG、CloudBase PG 网关（`CLOUDBASE_ENV_ID` + `CLOUDBASE_API_KEY`）以及本地零配置 PGlite（`.data/pglite`）自动执行 `cloudbase/migrations/*.sql`。

---

### 3. 统一后端服务（`apps/api` — Hono + Zod OpenAPI）

实现 C／B 端双域硬隔离鉴权、第一阶段全部财务／AI／离线账单导入接口与后台基础运维治理接口。

```mermaid
sequenceDiagram
    participant C as 微信小程序 (/api/v1/*)
    participant B as Web 后台 (/api/admin/v1/*)
    participant API as Hono API + 双域鉴权中间件
    participant DB as PostgreSQL (PGlite / CloudBase PG)

    C->>API: X-WX-OPENID / wx.login code → JWT_SECRET (aud:miniprogram)
    API->>DB: 校验 status='active' & token_version
    B->>API: ADMIN_USERNAME + ADMIN_PASSWORD_HASH → ADMIN_JWT_SECRET (aud:admin)
    API->>DB: 校验冷却锁定(5次/15分) + 写 admin_audit_logs
```

- **中间件与基础设施 (`apps/api/src/middleware/`)**：
  - `auth-mp.ts`：校验 C 端 JWT（`JWT_SECRET` + `aud: "miniprogram"` + 实时校验 `token_version` 与非冻结状态）。
  - `auth-admin.ts`：校验 `HttpOnly; Secure; SameSite=Strict` 管理 Cookie（`ADMIN_JWT_SECRET` + `aud: "admin"` + 空闲超时 `ADMIN_SESSION_IDLE_MINUTES`）与防爆破冷却；提供 `scripts/hash-admin-password.ts`。
  - `audit.ts` & `sanitize.ts`：高危管理写接口强制校验 `reason` 并在同事务写入 `admin_audit_logs`；AI 请求前置脱敏白名单（移除卡号、手机号、姓名、交易单号）；禁止回显 `x-cloudbase-context` 或环境变量。
- **C 端第一阶段路由 (`apps/api/src/modules/`)**：
  - `auth.ts`：微信一键登录并发防重默认建账、Token 刷新、登出。
  - `config.ts`：下发当前生效版本的 5 大预算桶、11 细分类、全局参数与生效公告（带 `config_version`）。
  - `profile.ts`：个人详情、工作岗位、工资生效月历史、年度／月度 5 桶比例及「应用到全年」、「养猫」场景启停开关。
  - `accounts.ts`：储蓄卡／现金账户管理、待补期初补录、余额校准、同人账户互转。
  - `transactions.ts`：手动记账（同步返回 AI 分类建议／纠错提醒）、语音草稿逐卡／批量幂等确认、月度补录差额与重复提醒三选一冲减、订阅标记、流水改删重算、全量 CSV 导出、个人账本重置预览（`GET /ledger/reset-preview`）与幂等重置（`POST /ledger/reset`）。
  - `imports.ts`：临时文件上传、动态读取 `import_parser_templates` 解析微信／支付宝离线 `.csv`（`iconv-lite` 自动识别 UTF-8 BOM／GBK）与 `.xlsx`（`exceljs`）、防重标重与手记候选核对、勾选入账与补录冲减。
  - `console.ts`：第一阶段人生控制台 KPI 聚合（当前储蓄、预计月剩余、经济安全周期及统计依据／缺项）。
  - `ai.ts`：语音音频转写（腾讯云 ASR + 后台热词）、本地规则库命中 + 智谱 `glm-4-flash` 结构化拆卡／纠错（`6s` 超时熔断降级手动输入），写入脱敏 `ai_usage_logs`。
- **B 端第一阶段治理路由 (`apps/api/src/admin/`)**：
  - `auth.ts`：内置固定账号登录、只读会话信息、登出。
  - `overview.ts`：按今日／7 日／30 日／自定义区间汇总核心指标卡、趋势序列与异常待办。
  - `users.ts`：用户与默认账本脱敏检索、元数据详情摘要、受审计临时敏感字段核对、冻结／解冻（递增 `token_version` 踢下线）。
  - `imports.ts`：离线导入任务监控、滞留临时文件强制清理、解析模板 CRUD + 脱敏样本回归测试 + 热发布。
  - `reconcile.ts`：6 项只读账务一致性校验、受控汇总重算（绝不改原始流水金额）、平台脱敏聚合运营报表导出。
  - `configs.ts`：5 大预算桶（校验合计 100%）、11 细分类软停用、全局参数 Diff 对比发布与版本一键回滚。
  - `ai.ts`：AI／ASR 脱敏调用日志查询、关键词／纠错规则库管理与在线测试、ASR 热词管理、模型路由／熔断／紧急降级／配额设置。
  - `audit.ts`：只读全量操作审计日志检索、Before/After 脱敏快照对比与合规 CSV 导出。
- **容器构建**：`apps/api/Dockerfile`（Node 22 多阶段构建，监听平台 `PORT` 并处理 `SIGTERM` 优雅退出）。

---

### 4. 微信小程序端第一阶段实现（`apps/miniprogram`）

视觉风格对齐 [miniprogram.html](../prototype/miniprogram.html)（暖米白 `#F5F4EF` + 森林绿 `#1D6B52` + 等宽数字），基于原生 TypeScript + `tdesign-miniprogram` 实现：

- **工程与网络层**：`project.config.json`、`miniprogram/app.json`、`miniprogram/app.ts`、`miniprogram/services/api.ts`（支持 `wx.cloud.callContainer` 私有链路与本地联调双模式、JWT 无感刷新与 `config_version` 增量同步）。
- **页面与核心组件**：
  - `pages/login/`：微信原生一键登录极简欢迎页（明确展示无手机号、不接入微信支付）。
  - `pages/console/`：人生控制台（当前储蓄、预计月剩余、经济安全周期 KPI 卡及依据溯源、系统公告顶条、语音入口与快捷记账／导入入口）。
  - `pages/plan/`：个人详情与个人计划（周岁自动计算、工资生效月、5 大预算桶比例⇄目标金额双向反算、「剩余配给储蓄」、「应用到全年」确认弹窗、「养猫」场景开关）。
  - `pages/finance/`：财务管理中心（资金账户与待补期初／余额校准、手动记账 + 实时 AI 分类与冲突纠错条、流水明细筛选、5 大预算桶进度与月度补录防重三选一、微信会话 `wx.chooseMessageFile` 离线 CSV／XLSX 导入向导、设置页全量 CSV 导出与个人账本重置二次确认）。
  - `components/voice-drawer/`：原生 `wx.getRecorderManager` 录音与跨卡草稿确认抽屉（单卡／全部确认锁定、缺字段高亮留页、6s 超时无缝降级手填）。

---

### 5. Web 端后台管理系统第一阶段实现（`apps/admin`）

视觉与交互对齐 [admin.html](../prototype/admin.html) 与 Modern Web Guidance（原生 `<dialog>` 滚动锁定、容器查询响应式表格、IME 安全回车），基于 Next.js App Router + Tailwind CSS + shadcn/ui + TanStack Query + TanStack Table 实现：

- `/login`：内置固定管理员登录页（环境变量凭证、无注册／无多管理员与 RBAC、输错 5 次 15 分钟冷却提示）。
- `/overview`：后台数据总览（周期切换、6 项核心指标卡、趋势图与异常待办一键下钻）。
- `/users`：用户与默认账本脱敏列表、详情抽屉、受审计临时敏感核对、冻结／解冻高危二次确认弹窗。
- `/reconcile`：离线账单导入任务监控、微信／支付宝解析模板在线测试与热发布、6 项只读一致性校验与受控汇总重算、脱敏聚合报表导出与 COS 滞留清理。
- `/configs`：5 大预算桶（100% 实时校验）、11 细分类软停用字典、全局业务参数 Diff 弹窗发布与一键回滚。
- `/ai`：AI／ASR 脱敏调用日志、关键词纠错规则库与 IME 安全在线测试、ASR 热词维护、模型路由／6s 熔断／紧急降级／配额控制。
- `/audit`：内置管理员只读会话状态卡 + 全量不可篡改操作审计日志表、Before/After 差异弹窗与合规 CSV 导出。

---

## 四、第一阶段里程碑与工作项排期

| 里程碑 | 顺序 | 核心工作项 | 交付与验收标准 |
| :--- | :--- | :--- | :--- |
| **P0 · 基建与迁移** | 0.1 | Monorepo 与共享包脚手架 | `pnpm` + `Turborepo` + `tsup` 跑通，`packages/shared` 自动同步扁平产物至 `apps/miniprogram/miniprogram/shared/` |
| **P0 · 基建与迁移** | 0.2 | 版本化 SQL 迁移与双模式 DB 层 | `cloudbase/migrations/20261130000001_stage1_core.sql` 在 PGlite 自动建表并注入初始字典／模板／规则 Seed |
| **M1 · 双域鉴权与基础配置** | 1.1 | C 端微信登录与并发防重建账 | 并发多次同一 `openid` 首次登录仅建 1 本 `personal_default` 账本；无手机号／短信；零微信支付依赖 |
| **M1 · 双域鉴权与基础配置** | 1.2 | B 端内置固定账号登录与审计底座 | 读取 `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH`，连续 5 次输错锁 15 分钟；C 端 JWT 访问 `/api/admin/v1/*` 强制拒绝；操作落盘只读 `admin_audit_logs` |
| **M1 · 双域鉴权与基础配置** | 1.3 | 个人计划、5 桶预算与后台字典配置 | 支持月薪 ¥11,000 5 桶比例⇄金额双向反算、「应用到全年」默认仅本月及后续、「养猫」开关；后台发布字典版本与一键回滚后小程序按 `config_version` 同步 |
| **M2 · 核心记账与后台对账** | 2.1 | 资金账户、待补期初与余额校准 | 仅储蓄卡与现金；待补期初不计入储蓄汇总；补填期初或校准后确立基准时间点并重算 |
| **M2 · 核心记账与后台对账** | 2.2 | 手动记账、月度补录防重与控制台 KPI | 通过 PRD 经典算例：期初 ¥10,000 → 买鞋 ¥500 → 补录 ¥3,000（余额 ¥9,500）→ 校准 ¥7,000 → 补记冲减餐费 ¥100（月报 ¥3,000，余额 ¥7,000）；年缴保费 ¥1,200 折算 ¥100/月算安全周期 |
| **M2 · 核心记账与后台对账** | 2.3 | 离线账单导入与后台解析模板热更新 | 小程序微信会话选 CSV(UTF-8/GBK)／XLSX 预览标重入账；后台监控导入任务、在线样本测试并热发布微信／支付宝解析模板、强制清理滞留临时文件 |
| **M2 · 核心记账与后台对账** | 2.4 | 全量 CSV 导出、账本重置与后台对账重算 | 小程序导出本人可见全量 CSV、二次确认幂等重置个人账本；后台执行 6 项只读一致性校验与受控汇总重算（不改原始流水金额）并写审计 |
| **M3 · 语音拆卡与 AI 纠错** | 3.1 | 语音录入拆卡、AI 实时分类与超时降级 | 原生录音 → ASR（热词）→ 脱敏白名单 → 规则库 + 智谱 `glm-4-flash` 拆卡与冲突纠错（如“猫保险续费”）；缺字段部分锁卡；6s 超时降级手填 |
| **M3 · 语音拆卡与 AI 纠错** | 3.2 | 后台 AI 监控、规则测试与热词配置 | 后台仅展示脱敏元数据与耗时／Token／降级统计；在线测试关键词纠错规则、管理 ASR 热词及紧急降级总开关 |
| **M4 · 联调回归与上云验收** | 4.1 | 全链路自动化测试与双端实机验收 | `shared` 单测 + `api` 集成测试 + `typecheck` + `build` 全绿；Web 后台浏览器 E2E 与微信开发者工具全闭环回归 |
| **M4 · 联调回归与上云验收** | 4.2 | CloudBase PG 上云迁移与部署验收 | 核对远端环境 `liberty-d7gdoydpg92d5d766` 已有表后执行 `applyMigration`，部署 CloudRun API 与 Web 后台并验证健康检查与核心链路 |

---

## 五、验收与测试方案

### 5.1 自动化测试（基于本地真实 PG 引擎 PGlite）

1. **共享领域纯计算单测**（`pnpm --filter @liberty/shared test`）：
   - 覆盖 5 大预算桶比例⇄目标金额双向反算（¥11,000 算例、填 ¥4,000 反算两位小数、总和超 100% 拦阻、保障桶年滚存 ¥5,280）。
   - 覆盖账户余额基准点计算、待补期初隔离、年缴保费 ¥1,200 折算 ¥100/月安全周期与月度补录差额公式。
2. **后端 API 集成与安全红线测试**（`pnpm --filter @liberty/api test`）：
   - 并发建账防重：并发多次同一 `openid` 首次登录仅创建 1 本默认账本。
   - 财务核心回归：自动化验证鞋款 ¥500 / 补录 ¥3,000 / 校准 ¥7,000 / 冲减餐费 ¥100、离线 CSV(GBK/UTF-8)／XLSX 重复导入防重与个人账本重置。
   - 安全与隐私红线：C 端 JWT 访问 `/api/admin/v1/*` 拒绝；内置管理员连续输错 5 次锁定；冻结用户后原 C 端 JWT 立即失效；高危写接口缺 `reason` 报错，成功后 `admin_audit_logs` 自动新增不可篡改记录；后台接口响应绝不含私人流水明文字段。
3. **全仓类型检查与构建**：
   - `pnpm typecheck` 与 `pnpm build`（覆盖 `shared`、`api`、`admin`、`miniprogram`）。

### 5.2 手工端到端验收

1. **Web 后台管理系统**：启动本地 `api` 与 `admin`，走通内置固定账号登录与输错冷却、总览下钻、用户冻结／解冻与临时敏感核对、离线账单解析模板样例测试与热发布、6 项只读一致性校验与受控重算、字典发布与一键回滚、AI 规则测试，最终在「操作审计日志」确认每一步变更快照均完整留痕。
2. **微信小程序端**（微信开发者工具导入 `apps/miniprogram`）：从空账本开始走通微信一键登录 → 完善个人计划与 5 桶比例 → 手动记一笔触发「猫保险续费」AI 纠错 → 余额校准与月度补录防重 → 微信会话离线账单导入 → 语音拆卡与超时降级 → 全量 CSV 导出与账本重置。
3. **CloudBase 生产环境验证**：登录 CloudBase 后先只读核验远端表 → 应用 `cloudbase/migrations/20261130000001_stage1_core.sql` → 验证 CloudRun `/api/v1/health` 与 `/api/admin/v1/auth/session`。

---

## 六、与后续阶段的衔接预留

第一阶段在数据库和共享契约层预留二、三期平滑扩展位，避免后期重构：
- `ledgers` 与 `transactions` 保留 `scope`／`project_id`／`beneficiary` 与归属期字段，二期直接挂载家庭共同账单、跨月退款与垫付报销，三期直连项目成本汇总；
- `system_params` 与 `config_versions` 从一期起即托管并行项目上限、30 天无活动提醒与 AI 7 天门槛参数；
- Web 后台侧边栏与路由按 PRD 第 11–17 节完整布局，二、三期直接开启家庭归档诊断、AI 复盘门槛审计与定时预警看板。
