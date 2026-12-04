# 活跃执行计划：三期职业事业、168h 时间健康与主动预警实施蓝图

- **状态**：Active · Blueprint（待 `stage2-gap-closure-and-acceptance` 收口后启动编码）
- **关联规格**：[stage3-roadmap-specs.md](../../product-specs/stage3-roadmap-specs.md)
- **已就绪底座**：9 张三期数据表已在 [db-schema.md](../../generated/db-schema.md)（源自 `20261202000100_portable_extensible_schema.sql`）预置完成并启用 RLS。

## 1. 目标与非目标

- **目标**：在不破坏一/二期契约的前提下，按纯函数优先原则分三个独立里程碑交付 PRD §7（职业与项目 ROI）、§8（作息模板与 168h 看板）及 §10/§16（主动预警与微信订阅消息投递）。
- **非目标**：不引入第三方任务管理 SaaS 同步；未经用户确认的作息草稿绝不自动转正。

## 2. 分阶段实施拆解

- [ ] **Milestone 3.1：职业路线与五状态个人项目看板（PRD §7）**
  - [ ] 在 `packages/shared/src/calculators/` 新增 `projects.ts`：实现项目累计收支/已确认工时聚合、净收益/ROI/估算时薪空基数保护、并行项目 WIP 上限（`project_wip_limit`）与 30 天停滞检测纯函数及单测。
  - [ ] 在 `apps/api/src/routes/mp/` 新增 `projects.routes.ts` 并在 `mp.ts` 挂载；在后台补充项目工时对账视图。
  - [ ] 新增小程序页面并开放 `pages/more` 对应入口卡片。
- [ ] **Milestone 3.2：作息模板、每周 168 小时分布与健康日志（PRD §8）**
  - [ ] 在 `packages/shared/src/calculators/` 新增 `time-health.ts`：实现单日 1440 分钟上限与时段防重叠校验、168h 自主时间占比计算、连续两周睡眠不足（`< 6.5h`）与加班挤占核对纯函数。
  - [ ] 新增 `time-health.routes.ts`，并将已确认的 `time_blocks` / `daily_health_logs` 自然日接入 `ai-reviews.routes.ts` 的 `career` 与 `health` 7 天实记门控数据源。
- [ ] **Milestone 3.3：主动预警中心与微信订阅消息治理（PRD §10 & §16）**
  - [ ] 在 `packages/shared/src/calculators/` 新增 `alerts.ts`：按桶考核周期（月度 vs 保障桶全年滚存）、续费提前天数与安全周期阈值生成确定性 `dedupe_key`。
  - [ ] 新增 `notifications.routes.ts`、定时巡检触发器与微信订阅消息投递重试日志，完善后台 `/jobs` 补偿面板。

## 3. 全局防回归红线

- 模板预填草稿（`source='template_draft' AND is_confirmed=false`）在任何统计中必须与已确认记录严格隔离，严禁污染项目工时或 AI 复盘 7 天门控。
- 删除或修改关联 `project_id` 的原付款流水时，项目累计成本、ROI 与估算时薪必须实时联动重算。
