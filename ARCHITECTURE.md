# ARCHITECTURE.md — LIBERTY OS 系统架构与领域分层地图

> 本文提供 LIBERTY OS 的全局心智模型、包级单向依赖约束、领域路由映射与核心数据流，防止 Agent 做出“局部正确但破坏系统边界”的修改。业务细节请查阅 [docs/product-specs/index.md](./docs/product-specs/index.md)，数据库结构请查阅 [docs/generated/db-schema.md](./docs/generated/db-schema.md)。

## 1. 系统运行拓扑

```mermaid
flowchart LR
    subgraph Clients["客户端层（双端物理隔离）"]
        MP["微信小程序 C 端<br/>apps/miniprogram<br/>wx.cloud.callContainer / HTTPS"]
        ADMIN["Web 治理后台 B 端<br/>apps/admin (Next.js Static Export)<br/>HTTPS /api/admin/v1"]
    end

    subgraph Shared["同源纯逻辑层"]
        SH["@liberty/shared<br/>纯函数计算器 + Zod 契约"]
    end

    subgraph Backend["统一服务层 apps/api (Node 22 + Hono)"]
        MP_API["C 端路由组 /api/v1<br/>13 个领域路由模块"]
        ADM_API["B 端路由组 /api/admin/v1<br/>7 个治理路由模块"]
        SVC["领域服务层<br/>ledger / bill-parser / voice / ai / audit"]
        DBA["三模可移植 DbAdapter<br/>db.transaction 原子事务"]
    end

    subgraph Infra["基础设施与外部能力"]
        PG[("PostgreSQL 50 张 RLS 表<br/>PG Pool | CloudBase RPC | PGlite")]
        OBJ[("私有对象存储 voice 桶<br/>1h 签名访问 + 24h 清理台账")]
        GLM["智谱 AI (glm-asr-2512 / flash / plus)<br/>+ 腾讯云一句话识别备用"]
    end

    SH -.->|"tsup + sync-miniprogram.mjs"| MP
    SH --> ADMIN
    SH --> Backend
    MP --> MP_API
    ADMIN --> ADM_API
    MP_API --> SVC
    ADM_API --> SVC
    SVC --> DBA
    SVC --> OBJ
    SVC -->|"sanitizeTextForAi 脱敏后"| GLM
    DBA --> PG
```

## 2. Monorepo 分层与严格单向依赖规则

本仓库采用 `pnpm@10.33.0` + `Turborepo` 管理。`pnpm harness:check` 会扫描全仓 `import`/`require` 语句，机械拦截任何越层引用：

| 层级 | 包 / 目录 | 允许依赖的目标 | 严禁依赖 / 严禁引入的内容 |
| --- | --- | --- | --- |
| **L0 · 契约与纯计算核心** | `packages/shared` (`@liberty/shared`) | `zod`（唯一运行时依赖） | 严禁引用 `apps/*`、`node:*` 内置模块、`DOM`/`window`、`wx.*`、数据库驱动或网络 I/O |
| **L1 · 小程序同步产物** | `apps/miniprogram/miniprogram/shared/` | 由 `packages/shared/scripts/sync-miniprogram.mjs` 自动覆盖写入 | 严禁人工直接编辑该目录下的 `index.js` 或 `index.d.ts` |
| **L2 · 统一后端 API** | `apps/api` (`@liberty/api`) | `@liberty/shared`、`hono`、`pg`、`@electric-sql/pglite`、`exceljs`、`iconv-lite`、`pino`、`zod` | 严禁引用 `apps/admin` 或 `apps/miniprogram` |
| **L2 · Web 治理后台** | `apps/admin` (`@liberty/admin`) | `@liberty/shared`、`next`（仅静态导出能力）、`react`、`@tanstack/react-query`、`lucide-react` | 严禁引用 `apps/api`、`apps/miniprogram`；因 `output: 'export'`，严禁使用 Next Server Actions、Route Handlers、`cookies()`/`headers()` 动态服务端 API |
| **L2 · 微信小程序端** | `apps/miniprogram` (`@liberty/miniprogram`) | 本地同步产物 `./shared`、`tdesign-miniprogram`、微信原生 `wx.*` API | 严禁直接跨目录引用 `packages/shared/src`、`apps/api`、`apps/admin` 或任何 Node 模块 |
| **基础设施 · 数据迁移** | `cloudbase/migrations/*.sql` | PostgreSQL 15+ 标准特性、幂等 `DO $$` 块 | 严禁写入破坏 PGlite 或标准自建 PG 兼容性的私有扩展语法 |
| **隔离区（非工程目录）** | `xidong-cat-video/`、`prototype/` | 无 | `xidong-cat-video/` 为无关工程，严禁触碰；`prototype/` 为早期静态原型，只读不改 |

## 3. 领域模块全息映射表（C 端 & B 端）

### 3.1 小程序 C 端领域（`/api/v1`）

| 领域编号与名称 | 交付阶段 | 共享纯计算器 (`packages/shared/src/calculators/`) | API 路由 (`apps/api/src/routes/mp/`) | 小程序页面 / 组件 (`apps/miniprogram/miniprogram/`) | 核心数据表 (`public.*`) |
| --- | --- | --- | --- | --- | --- |
| **C1 · 登录、档案与预算配置** | 一期已上线 | `budget.ts` | `auth-bootstrap.routes.ts`、`profile-budget.routes.ts` | `pages/login`、`pages/plan` | `master_users`、`user_profiles`、`salary_histories`、`annual_budget_ratios`、`monthly_budgets` |
| **C2 · 人生控制台与安全周期** | 一期已上线 | `ledger.ts` (`computeRunway`, `computeTotalSavingsCents`) | `console.routes.ts`、`accounts.routes.ts` | `pages/console` | `ledgers`、`accounts`、`account_calibrations`、`system_announcements` |
| **C3 · 账务、垫付、删除原付款与补录** | 一/二期已上线（`2026-12-04` 重构） | `ledger.ts` (`computeMonthEndSupplement`, `computeAdvanceSettlementUpdate`, `evaluateOriginalPaymentDeletionImpact`) | `transactions.routes.ts`、`imports.routes.ts` | `pages/finance` | `transactions`、`monthly_lump_sums`、`subscriptions`、`import_jobs`、`import_job_rows` |
| **C4 · 人生愿景、目标树与月度日历** | 二期已上线（`2026-12-04` 重构） | `goals.ts` (`computeGoalTreeWithCalendar`, `validateGoalHierarchyAndBounds`) | `goals.routes.ts` | `pages/goals`、`pages/goal-calendar` | `life_visions`、`life_goals`、`goal_daily_marks`（`goal_actions` 仅历史保留） |
| **C5 · 未来资产情景模拟器** | 二期已上线 | `simulator.ts` | 纯前端/沙盒计算（零写库接口） | `pages/simulator` | 无写库（只读引用已确认储备与计划基线） |
| **C6 · 双人家庭共同规划** | 二期已上线 | `family.ts` (`computeFamilyMonthlyOverview`, `buildPairFingerprint`) | `family.routes.ts` | `pages/family`、`pages/more` | `family_spaces`、`family_members`、`family_internal_transfers`、`family_change_requests`、`family_wishes_notes` |
| **C7 · 语音/文本快记与 AI 月度复盘** | 一/二期已上线 | `ai-gate.ts` (`evaluateAiReviewGate`)、`memo-parse.ts` (`splitMemoTranscriptLines`) | `voice-ai.routes.ts`、`ai-reviews.routes.ts` | `components/voice-drawer`、`components/text-quick-card`、`pages/ai-review` | `storage_objects`、`ai_usage_logs`、`ai_monthly_reviews` |
| **C8 · 职业项目、168h 时间与主动预警** | **三期已上线（v1.4）** | `career-projects.ts`、`time-health.ts`、`alerts.ts` | `career.routes.ts`、`time-health.routes.ts`、`notifications.routes.ts` | `pages/career`、`pages/time-health`、`pages/notifications` | `career_skills`、`learning_outputs`、`personal_projects`、`schedule_templates`、`time_blocks`、`daily_health_logs`、`user_alert_settings`、`user_notifications`、`message_delivery_logs` |

### 3.2 Web 管理后台 B 端领域（`/api/admin/v1`）

| 治理模块（对应 PRD §11–§17） | API 路由 (`apps/api/src/routes/admin/`) | 后台页面 (`apps/admin/src/app/(dashboard)/`) | 核心治理表 |
| --- | --- | --- | --- |
| **B1 · 管理员会话与数据总览** | `auth-overview.routes.ts` | `/login`、`/overview` | `admin_login_attempts` + 聚合只读统计 |
| **B2 · 用户、账本与家庭协作诊断** | `users.routes.ts` | `/users` | `master_users`、`ledgers`、`family_spaces`（全量脱敏，禁止代批业务改账） |
| **B3 · 账务核对、导入模板与受控重算** | `reconcile-imports.routes.ts` | `/reconcile` | `import_jobs`、`import_parser_templates`、`reconciliation_runs`、`admin_export_jobs` |
| **B4 · 预算桶、10 细分类字典与业务参数** | `configs.routes.ts` | `/configs` | `budget_bucket_dicts`、`category_dicts`、`system_params`、`config_versions` |
| **B5 · AI 治理、ASR 热词与归类规则** | `ai-governance.routes.ts` | `/ai` | `ai_runtime_configs`、`ai_classification_rules`、`asr_hotwords`、`ai_usage_logs`、`ai_monthly_reviews` |
| **B6 · 定时清理巡检与系统公告** | `jobs-announcements.routes.ts` | `/jobs` | `cron_job_runs`、`storage_objects`、`system_announcements` |
| **B7 · 只增不可篡改操作审计** | `audit.routes.ts` | `/audit` | `admin_audit_logs`（`trg_prevent_admin_audit_mutation` 触发器锁死） |

## 4. 四大关键架构机制

1. **三驱动零锁定数据库适配（`apps/api/src/db/client.ts`）**
   - 自动按优先级探测：`LIBERTY_FORCE_PGLITE=1` → 嵌入式 `PGlite`；存在 `DATABASE_URL` → 标准 `pg.Pool`；存在 `CLOUDBASE_ENV_ID` + `CLOUDBASE_API_KEY` → CloudBase HTTP 网关 RPC（单语句 `liberty_backend_exec`，多语句事务 `liberty_backend_batch_exec`）。
   - 业务代码只面向 `DbAdapter` 接口编程，严禁在路由层写死特定驱动分支。
2. **账户“基准快照 + 基准后净现金流”模型**
   - 账户当前余额永远由 `baseline_balance_cents + SUM(occurred_at > baseline_at 的已确认净收支/互转)` 动态派生，避免余额字段并发漂移；月底补录（`monthly_lump_sums`）只进入月报支出与预算进度，绝不直接扣减账户余额。
3. **API 应用工厂解耦（`createApp(db)`）**
   - `apps/api/src/app.ts` 导出纯内存可注入 `DbAdapter` 的 `createApp(db)`，使 `apps/api/tests/*.test.ts` 可直接通过 `app.request(...)` + 内存 `PGlite` 在毫秒级跑完端到端 HTTP + SQL 真实事务回归，无需启动端口监听。
4. **跨端可移植网关（`MP_ENV_CONFIG`）**
   - 小程序通信层集中在 `apps/miniprogram/miniprogram/config/env.ts`，支持 `auto`（优先 `wx.cloud.callContainer` 内网免域名调用，仅查询可在传输失败后回退 HTTPS）、`cloudrun`、`https`（迁出云托管零改造）与 `local`。
