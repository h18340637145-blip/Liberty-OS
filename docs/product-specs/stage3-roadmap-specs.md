# 三期模块规格（职业事业、168h 时间健康与主动预警 · v1.4 已上线）

> **阶段声明**：本文对应 [PRD §7](../LIBERTY产品需求文档.md#7-职业与个人事业中心小程序端)、[PRD §8](../LIBERTY产品需求文档.md#8-健康与时间管理小程序端)、[PRD §10](../LIBERTY产品需求文档.md#10-主动预警与通知中心小程序端)。已在 `v1.4` 完整交付共享纯计算器（`career-projects.ts`、`time-health.ts`、`alerts.ts`）、后端路由（`/api/v1/career*`、`/api/v1/time-health*`、`/api/v1/notifications*`）与小程序/管理后台页面。

## 1. 职业与个人事业中心（PRD §7 · 预置表：`career_skills`、`learning_outputs`、`personal_projects`）

- **能力与学习追踪**：引用个人档案当前岗位，维护目标岗位、预计转型月数与 `1~5` 级技能对照条，关联学习课题与作品产出链接；页首支持语音口述及正下方文本快记多行粘贴学习主题与投入时长草稿预填。
- **五状态个人项目看板**：按 `ideation`（构想中）/ `validating`（验证中）/ `running`（运行中）/ `paused`（已暂停）/ `archived`（已归档）切换。
- **经营指标联动与空基数保护**：
  - 自动去重汇总关联该 `project_id` 的已确认「个人创业/个人提升」支出、副业收入及已确认 `time_blocks` 工时（未确认模板预填不计工时；原付款删除后联动重算）。
  - $\text{净收益} = \text{累计收入} - \text{累计成本}$；成本 `> 0` 时 $\text{ROI} = \text{净收益} \div \text{累计成本} \times 100\%$（成本为 `0` 显示「暂无成本基数」）；工时 `> 0` 时 $\text{估算时薪} = \text{净收益} \div \text{累计工时}$（工时为 `0` 显示「待记录工时」）。
- **WIP 上限与停滞治理**：`validating` + `running` 并行项目默认上限 `2` 个（读取 `system_params.project_wip_limit`）；超出上限或连续 `30` 天（`project_stale_days`）无新增工时/产出时触发推进、暂停或归档决策提醒。

## 2. 健康与每周 168 小时时间管理（PRD §8 · 预置表：`schedule_templates`、`time_blocks`、`daily_health_logs`）
- 作息时段可以逐行移除或将时长设为零。确认空白日后保留清空状态，重新进入时不再自动预填，也不计入实记工时。

- **双作息参考模板与快记预填**：配置 `workday` 与 `restday` 两套 24 小时模板，每日生成 `source = 'template_draft'`、`is_confirmed = false` 的待确认草稿；页首同步支持语音与正下方文本快记粘贴当日睡眠时长、运动项目与分钟数（含 `0` 分钟运动精确保留）预填健康日志。
- **一键确认、防重叠与 7 天门控衔接**：
  - 单日累计上限 `1440 分钟（24h）`，时段重叠时提示核对；
  - **未经本人确认的纯模板草稿归为「待记录」，严禁计入项目工时，也严禁计入 AI 复盘的 7 天实记门槛**。
- **连续两周客观减负依据**：按连续两个完整自然周核对已确认记录；若两周日均睡眠均 `< 6.5 小时`（`sleep_alert_hours`）或连续两周加班挤占自主时段，在满足当月实记门槛后向 Liberty AI 提供客观统计依据。

## 3. 主动预警与通知中心（PRD §10 · 预置表：`user_alert_settings`、`user_notifications`、`message_delivery_logs`）

- **按考核周期精准触发与自动撤销**：
  - 订阅续费：仅针对 `status = 'active'` 且有 `next_renewal_date` 的订阅提前 `renewal_advance_days` 天提醒，退订或改期立即撤销待发任务；
  - 预算超支：`essential` / `flexible` / `growth` 对照**当月额度**预警，`protection` 对照**全年 12 个月滚存额度**预警；
  - 安全周期：低于用户设定的 `runway_warn_months` 时触发预警。
- **幂等防重、文本快记提醒与双通道触达**：页首支持语音及正下方文本快记多行粘贴自定义备忘提醒与触发日期（自动校验并换算相对日期）带入提醒表单；所有预警通过唯一 `dedupe_key` 保证同一事件只生成一条站内通知，点击卡片直达对应业务页；已开启 `wechat_sub_enabled` 的用户同步投递微信订阅消息（未配置模板时自动降级站内通知）并记录 `message_delivery_logs`。
