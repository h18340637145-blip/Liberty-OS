# AGENTS.md — LIBERTY OS Agent Operating Map

> **LIBERTY · Design Your Life, Own Your Time.**
> 面向个人及双人伴侣家庭的人生规划与现金流管理系统（微信小程序 C 端 + Next.js 15 静态管理后台 B 端 + Hono 统一 API + 可移植 PostgreSQL）。
> 本文件是 **目录地图（Table of Contents）** 而非百科全书（硬性上限 120 行，由 `pnpm harness:check` 守护）。动手前请按需读取对应深层文档。

## 1. 仓库工作区与禁区边界

- **有效工程范围**：`packages/shared`（同源纯计算与 Zod 契约）、`apps/api`（Hono 双域后端）、`apps/miniprogram`（原生微信小程序）、`apps/admin`（Next.js 静态导出后台）、`cloudbase/migrations`（SQL 迁移）、`scripts/`（Harness 工具链）。
- **严禁直接手改的生成产物**：
  - `apps/miniprogram/miniprogram/shared/*` — 由 `pnpm --filter @liberty/shared build` 自动同步。
  - `docs/generated/db-schema.md` — 由 `pnpm docs:gen-schema` 从 SQL 迁移自动生成。
- **工作区物理隔离目录**：
  - `xidong-cat-video/` — 无关独立视频项目，**任何 LIBERTY 任务严禁读写或纳入构建**。
  - `prototype/` — 静态高保真历史原型，仅供只读对照，严禁当作生产前端代码修改。

## 2. 渐进式披露导航（按任务类型按需加载）

| 任务场景 | 必读事实源文档 |
| --- | --- |
| 全局分层、模块映射与包间依赖方向 | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| 不可妥协的工程公理与第一性原则 | [docs/design-docs/core-beliefs.md](./docs/design-docs/core-beliefs.md) |
| 产品直觉、用户心智与阶段边界（一/二期 vs 三期） | [docs/PRODUCT_SENSE.md](./docs/PRODUCT_SENSE.md)、[PRD 主文档](./docs/LIBERTY产品需求文档.md) |
| 模块化产品验收规格与算例（C-01~C-10 及二期变更） | [docs/product-specs/index.md](./docs/product-specs/index.md) |
| 核心子系统技术设计（账务、可移植 DB、语音 AI、家庭隔离） | [docs/design-docs/index.md](./docs/design-docs/index.md) |
| 数据库 50 张表、字段、外键、索引与网关 RPC 手册 | [docs/generated/db-schema.md](./docs/generated/db-schema.md) |
| 暖纸墨色设计系统、排版对比度与动效曲线红线 | [docs/DESIGN.md](./docs/DESIGN.md)、[design-system-reference-llms.txt](./docs/references/design-system-reference-llms.txt) |
| 小程序与 Next.js 静态后台前端工程规范 | [docs/FRONTEND.md](./docs/FRONTEND.md) |
| 双域鉴权、RLS 锁死、PII 脱敏与不可篡改审计 | [docs/SECURITY.md](./docs/SECURITY.md) |
| 事务一致性、ASR/LLM 多级降级、幂等与对账巡检 | [docs/RELIABILITY.md](./docs/RELIABILITY.md) |
| 执行计划制度、在途任务、已完成归档与技术债台账 | [docs/PLANS.md](./docs/PLANS.md)、[tech-debt-tracker.md](./docs/exec-plans/tech-debt-tracker.md) |
| 各领域当前质量评分、测试覆盖与验收缺口 | [docs/QUALITY_SCORE.md](./docs/QUALITY_SCORE.md) |
| 框架与云服务速查（CloudBase / Hono / 小程序 / GLM） | [cloudbase](./docs/references/cloudbase-postgres-storage-llms.txt) · [hono-zod](./docs/references/hono-zod-monorepo-llms.txt) · [miniprogram](./docs/references/wechat-miniprogram-llms.txt) · [zhipu-glm](./docs/references/zhipu-glm-asr-llms.txt) |

## 3. 8 条硬性业务与工程不变量（Redlines）

1. **整数精度**：一切金额使用整型分（`*_cents`，PostgreSQL `bigint`），一切比例使用整型基点（`*_bp`，`10000 = 100%`），严禁浮点金额持久化或直接累加。
2. **零支付与纯微信登录**：小程序仅用 `wx.login` 获取 `OpenID`；**严禁引入手机号绑定、短信验证码、微信支付 SDK 或任何真实资金划扣**。
3. **双域鉴权隔离**：C 端（`aud='miniprogram'` + `token_version` 冻结即时失效）与 B 端（独立 `ADMIN_JWT_SECRET`、`aud='admin'`、内置单管理员 `scrypt` 校验、5 次失败锁 15 分钟）完全隔离。
4. **原子事务与只增审计**：涉及多表写、预算缓存更新或后台治理写操作，必须包裹在 `db.transaction` 内；后台敏感操作强制非空 `reason` 并同事务写入防删改触发器保护的 `admin_audit_logs`。
5. **最新账务口径（2026-12-04）**：普通支出新建默认选中 `dining`（餐饮）；工作垫付仅限 4 专类（`adv_transport`/`adv_dining`/`adv_supplies`/`adv_labor`）；跨月全额退款统一走**删除原付款**（拦截已关联旧退款记录，保留已确认校准基准），严禁恢复已下线的独立退款入口。
6. **目标树双轨独立计算**：季度/年度/五年日历进度按**下属月度目标有效自然日并集**去重计算（严禁对子目标百分比取算术平均）；`quantify_by_amount` 默认关闭，开启时独立计算账本实绩且不干扰日历天数。
7. **AI 防幻觉、模板草稿隔离与伴侣隐私墙**：外发智谱前必经 `sanitizeTextForAi` 脱敏；未经用户确认的作息草稿（`is_confirmed=false`）严禁计入项目工时或月度复盘 **7 个实记自然日硬门控**；严禁读取或差额还原伴侣未授权的私人消费明细；AI 仅生成待确认草案。
8. **三端 SQL 兼容与零厂商锁定**：新增 SQL 迁移必须同时兼容 PostgreSQL 15+、CloudBase PG（开启 RLS 且仅授权 `service_role`）与 PGlite；微信订阅消息在未配置模板 ID 时必须自动优雅降级为站内通知。

## 4. 标准开发与门禁命令（交付前必须全绿）

```bash
pnpm --filter @liberty/shared build   # 编译共享包并自动同步 CJS/d.ts 至小程序
pnpm docs:gen-schema                  # 修改 cloudbase/migrations/*.sql 后重新生成 db-schema.md
pnpm harness:check                    # 机械校验：目录完整性、行数预算、死链、Schema 漂移、分层依赖边界
pnpm test                             # 运行 @liberty/shared 纯函数单测 + @liberty/api PGlite 全链路集成测试
pnpm typecheck                        # 全仓严格 TypeScript 类型检查
pnpm build                            # 全仓生产构建（含 Next.js 静态导出 out/）
```

> **完成定义（Definition of Done）**：任何代码、SQL 或文档变更提交前，必须在当前会话实跑并通过 `pnpm harness:check && pnpm test && pnpm typecheck && pnpm build`（退出码 `0`）。
