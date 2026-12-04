# 技术债与验收缺口跟踪台账（Tech Debt Tracker）

> 本文件如实登记当前代码库中已知的产品体验缺口、测试盲区与运维巡检待办。修复任一条目后，必须同步更新本表与 [QUALITY_SCORE.md](../QUALITY_SCORE.md)。

| 编号 | 优先级 | 所属领域 / 包 | 缺口与债务描述 | 当前兜底或保护措施 | 解决标准（Definition of Done） |
| --- | --- | --- | --- | --- | --- |
| **TD-01** | **P1** | C3 财务 · `apps/api` & `miniprogram` | 手动记账已支持冲减当月月底补录余款，但**语音草稿入账**与**离线账单批量导入**尚未提供“冲减当月月底补录余款”联动选项 | 用户可通过手记补录冲减，或导入后重新保存当月月底补录覆盖 | 语音确认与导入确认接口/界面支持补录余款冲减并写入 `deducted_lump_sum_cents`，附 PGlite 集成测试 |
| **TD-02** | **P1** | C1 预算 · `apps/miniprogram` | 后端 `PUT /api/v1/profile/monthly-budget` 及 `game_sub_budget_cents` 统计已就绪，但小程序目前仅开放年度预算编辑页，缺少**单月独立预算与游戏子预算编辑表单** | 年度预算应用可正常生成各月预算；已有月度/游戏配置时汇总正常展示 | 小程序补齐单月预算与游戏子预算编辑交互并通过真机验证 |
| **TD-03** | **P2** | C3 导入 · `apps/miniprogram` & `api` | 离线微信/支付宝账单导入目前已支持编码自动探测与外部单号防重预览，但缺少**逐行勾选入账、按支付方式映射多账户、同日期同金额相似手工流水核对** UI | 默认指定单一目标账户导入全部 `ready` 行，同源外部单号严格唯一约束防重 | 预览列表支持逐行勾选、账户映射与 `candidate_tx_id` 相似提醒核对 |
| **TD-04** | **P1** | 全端运维 · CloudBase & 微信真机 | `2026-12-04` 二期重构与语音/导入链路已在本地 PGlite 集成测试闭环，仍需在**最新云托管容器 + 多型号微信真机**完成录音、文件选取分享与跨源后台会话过期复测 | 本地 32 项单测与集成测试全绿；服务端内置双 ASR 与确定性规则回退 | 完成 [stage2-gap-closure-and-acceptance.md](./active/stage2-gap-closure-and-acceptance.md) Task 1 真机验收记录 |
| **TD-05** | **P2** | B6 运维 · `apps/api` & CloudBase | `storage_objects` 已支持后台手动触发远端物理 `DELETE` 清理，但**云端每日定时自动触发器（Cron）与对象桶原生生命周期规则**尚待现网长期巡检确认 | 私有桶签名 URL 仅 1 小时有效；后台 `/jobs` 提供一键物理清理补偿并写审计 | 配置并验证每日 `0 3 * * *` 自动清理任务连续 7 天写入 `cron_job_runs` 成功记录 |
| **TD-06** | **P2** | 测试基础设施 · `miniprogram` & `admin` | `@liberty/miniprogram` 与 `@liberty/admin` 的 `test` 脚本目前仅输出提示并依赖 `tsc` / `next build`，缺乏前端组件级单测（如 `goal-calendar` 保存失败回滚、`HighRiskConfirmDialog` 必填 `reason` 门控） | 核心计算逻辑已抽离至 `@liberty/shared` 获 100% 单测覆盖；全仓开启严格 `tsc --noEmit` | 为管理后台关键交互组件与小程序页面纯状态机引入 Vitest / Testing Library 单测 |
| **TD-07** | **P3** | 工作区卫生 · 根目录 | 仓库根目录存在与 LIBERTY 业务无关的独立目录 `xidong-cat-video/` 及历史静态原型 `prototype/` | 已在 `AGENTS.md`、`ARCHITECTURE.md` 与 `pnpm harness:check` 中建立隔离边界 | 后续视仓库整理计划将 `xidong-cat-video/` 迁出至独立 Git 仓库 |
