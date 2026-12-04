# 活跃执行计划：二期云端发布验收与细粒度交互补齐

- **状态**：Active（进行中）
- **优先级**：P1（先于三期新功能开发）
- **关联规格**：[finance-ledger-and-advances.md](../../product-specs/finance-ledger-and-advances.md)、[new-user-onboarding.md](../../product-specs/new-user-onboarding.md)、[PRD §现有功能验收边界](../../LIBERTY产品需求文档.md#现有功能验收边界)

## 1. 目标与非目标

- **目标**：完成 `2026-12-04` 重构版本在远端 CloudBase PostgreSQL 与微信真机上的端到端闭环验收，并按优先级补齐一/二期遗留的 4 项客户端细粒度体验缺口。
- **非目标**：不在本计划内引入三期职业、168h 时间或微信订阅消息能力。

## 2. 涉及架构层与文件

- 数据库远端迁移：`cloudbase/migrations/20261203000100_*.sql`、`20261204000100_*.sql`
- 后端路由：`apps/api/src/routes/mp/voice-ai.routes.ts`、`apps/api/src/routes/mp/imports.routes.ts`
- 小程序页面：`apps/miniprogram/miniprogram/pages/plan/`、`pages/finance/`、`components/voice-drawer/`

## 3. 分步任务清单

- [ ] **Task 1：远端迁移与二期重构真机验收**
  - [ ] 在生产/预发环境执行 `pnpm db:migrate` 确认第 6、7 号迁移落库并复核 RLS 权限。
  - [ ] 在微信真机逐条执行 PRD「本次变更验收」7 大场景（默认餐饮、4 类工作垫付结算、跨月原付款删除、Q1 15/59 天日历汇总、未来日期禁用与失败回滚、同日去重与待拆解空态、金额量化开关）。
- [ ] **Task 2：补齐语音与批量导入的月底补录余款冲减（对应 `TD-01`）**
  - [ ] 当目标月份存在 `monthly_lump_sums.residual_cents > 0` 时，支持在语音草稿确认入账与离线账单导入确认时选择冲减补录余款，并写入 `transactions.deducted_lump_sum_cents`。
  - [ ] 在 `apps/api/tests/` 补充语音/导入冲减余款与删除回补集成测试。
- [ ] **Task 3：补齐小程序独立单月预算与游戏子预算编辑 UI（对应 `TD-02`）**
  - [ ] 在 `pages/plan` 或 `pages/finance` 接入已有 `PUT /api/v1/profile/monthly-budget` 接口，支持单月微调比例及设置 `game_sub_budget_cents`。
- [ ] **Task 4：完善离线账单导入逐行核对与账户映射（对应 `TD-03`）**
  - [ ] 在预览态支持逐行勾选入账/跳过、按支付方式字符串映射不同资金账户，并高亮展示同日期+同金额+同方向的疑似手工已记候选。

## 4. 验收判据

1. 全部新增代码通过 `pnpm harness:check && pnpm test && pnpm typecheck && pnpm build`。
2. 留存云托管版本号、小程序体验版构建号、真机机型与逐项实测结果后，将本计划移入 `completed/` 并关闭 `tech-debt-tracker.md` 对应条目。
