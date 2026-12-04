# 已完成计划归档：二期目标日历、家庭空间、AI 复盘与 2026-12-04 账务重构

- **状态**：Completed（代码落地并通过自动化门禁；线上真机验收见活跃计划）
- **关联规格**：[finance-ledger-and-advances.md](../../product-specs/finance-ledger-and-advances.md)、[goals-and-monthly-calendar.md](../../product-specs/goals-and-monthly-calendar.md)、[family-collaboration-and-simulator.md](../../product-specs/family-collaboration-and-simulator.md)、[ai-voice-and-monthly-review.md](../../product-specs/ai-voice-and-monthly-review.md)

## 1. 目标与非目标

- **目标**：落地二期四大新模块（目标树、双人家庭、资产情景模拟器、7 天门控 AI 月度复盘），并完成 `2026-12-04` PRD 反馈重构（普通支出默认餐饮、4 类工作垫付、原付款删除替代独立退款、月度目标日历三态打勾及自然日并集汇总、可选金额量化开关）。
- **非目标**：不自动把历史 `goal_actions` 转换为日历打勾；不支持部分退款独立拆单；不开启三期模块。

## 2. 已交付任务清单

- [x] 新增迁移 `20261203000100_stage_two_workflows.sql` 与 `20261204000100_goal_calendar_and_finance_refactor.sql`（建立 `goal_daily_marks`、`quantify_by_amount` 历史回填、`advance_category_code` 四分类约束及 `linked_tx_id` 防重索引）。
- [x] 在 `@liberty/shared` 实现 `computeGoalTreeWithCalendar`（UTC 日期并集去重）、`computeAdvanceSettlementUpdate`、`evaluateOriginalPaymentDeletionImpact`、`computeFamilyMonthlyOverview`、`evaluateAiReviewGate`。
- [x] 完成 `/api/v1/goals*`、`/api/v1/family*`、`/api/v1/ai/reviews*` 及 `/api/v1/transactions*`（下线独立退款，上线 `delete-preview` 与防重删除）路由及后台对应监控视图。
- [x] 交付小程序 `pages/goals`、`pages/goal-calendar`、`pages/family`、`pages/simulator`、`pages/ai-review` 页面与失败状态回滚。

## 3. 关键决策记录

1. **下线独立退款流水，统一走原付款删除**：消除跨月退款虚增次月收入和保留原月假支出的双重失真；对已关联旧 `tx_kind='refund'` 的历史记录用 `HISTORICAL_REFUND_ALREADY_APPLIED` 硬拦截防止二次冲减。
2. **日历并集与金额量化双轨解耦**：`quantify_by_amount` 开关仅控制是否展示账本金额进度，绝不清空或修改 `goal_daily_marks` 中的每日打勾记录。

## 4. 验证证据

- `packages/shared/tests/stage2-calculators.test.ts`：10 项二期纯函数算例（含 15/59 天并集、同日多目标去重、垫付 ¥100 报销 ¥60 转消费 ¥40、原付款删除基准保护、7 天门控）全部通过。
- `apps/api/tests/stage2-api.test.ts`：4 组端到端多用户 API 集成测试全部通过。
