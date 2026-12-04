# 已完成计划归档：v1.4 二期缺口收口与三期（事业/168h时间/主动预警）全量闭环

- **状态**：Completed（M1～M4 全部代码、单测、PGlite 集成测试、类型检查与静态构建通过）
- **关联规格**：[stage3-roadmap-specs.md](../../product-specs/stage3-roadmap-specs.md)、[finance-ledger-and-advances.md](../../product-specs/finance-ledger-and-advances.md)、[new-user-onboarding.md](../../product-specs/new-user-onboarding.md)

## 1. 已交付里程碑清单

- [x] **M1 · 一/二期遗留缺口完整收口**：
  - `GET /api/v1/profile/monthly-budget` + 小程序独立单月预算与游戏子预算回显编辑；
  - 语音抽屉自动探测当月补录余款 + 离线导入确认冲减补录余款（删除导入流水自动回补余款）；
  - 离线导入逐行勾选、按支付方式映射多账户、疑似手工已记候选高亮提醒；
  - 记账支持 `projectId` 关联个人项目，新增订阅列表退订与改期接口（同事务撤销待发提醒）。
- [x] **M2 · 职业与个人事业中心（PRD §7）**：
  - `@liberty/shared` `career-projects.ts` + `/api/v1/career/*` + 小程序 `pages/career`；
  - 1～5 级技能矩阵、学习产出、五状态项目看板（净收益/ROI/估算时薪、零基数保护、并行 WIP<=2 拦截提醒、30 天停滞提示）；
  - 后台 `/reconcile/check` 新增第 7 项 `PROJECT_COST_HOURS_CONSISTENCY` 核对。
- [x] **M3 · 健康与每周 168 小时时间管理（PRD §8）**：
  - `@liberty/shared` `time-health.ts` + `/api/v1/time-health/*` + 小程序 `pages/time-health`；
  - 工作日/休息日 24h 作息模板、单日 1440 分钟上限与时段防重叠、未确认模板草稿严格隔离（对项目工时与 AI 7 天门控计 0）；
  - 连续两周日均睡眠 `< 6.5h` 与加班挤占自主时段客观统计接入 `POST /api/v1/ai/reviews/generate`。
- [x] **M4 · 主动预警通知中心与后台投递治理（PRD §10 & §16）**：
  - 迁移 `20261205000100_stage_three_enhancements.sql` + `@liberty/shared` `alerts.ts` + `/api/v1/notifications/*` + 小程序 `pages/notifications`；
  - 续费临期（退订/改期即撤）、5 大桶按考核周期（保障桶按全年滚存）精准预警、安全周期阈值提醒、`dedupe_key` 幂等防重；
  - `wechat-subscribe.ts` 可移植微信订阅消息网关适配层（未配模板 ID 自动优雅降级站内通知）+ 后台 `/jobs` 全量预警补偿扫描与失败投递重试审计闭环。

## 2. 验证证据

- `packages/shared/tests/stage3-calculators.test.ts`：8 项纯函数与契约测试通过（累计 25 项共享单测全绿）。
- `apps/api/tests/stage3-api.test.ts`：5 组 M1～M4 端到端 PGlite 集成测试通过（累计 20 项 API 集成测试全绿）。
