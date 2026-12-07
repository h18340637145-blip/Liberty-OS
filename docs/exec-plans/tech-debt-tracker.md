# 技术债与验收缺口跟踪台账（Tech Debt Tracker）

> 本文件如实登记当前代码库中已解决项与剩余的线上运维/测试增强待办。修复任一条目后，必须同步更新本表与 [QUALITY_SCORE.md](../QUALITY_SCORE.md)。

## 1. 当前活跃待办（Open Items）

| 编号 | 优先级 | 所属领域 / 包 | 缺口与债务描述 | 当前兜底或保护措施 | 解决标准（Definition of Done） |
| --- | --- | --- | --- | --- | --- |
| **TD-04** | **P1** | 全端运维 · CloudBase & 微信真机 | 一至三期及全站 10 模块语音/文本快记已在本地 58 项单测与 PGlite 集成测试闭环，仍需在**最新云托管容器 + 多型号微信真机**完成录音、剪贴板读取、文件选取分享与正式微信订阅消息模板绑定复测 | 本地 58 项测试全绿；服务端内置双 ASR、确定性规则回退与订阅消息站内自动降级 | 完成 [stage2-gap-closure-and-acceptance.md](./active/stage2-gap-closure-and-acceptance.md) 线上真机验收记录 |
| **TD-05** | **P2** | B6 运维 · `apps/api` & CloudBase | 已提供 `/api/v1/notifications/cron-scan`（密钥鉴权）及后台手动清理/预警扫描入口，仍需在云端配置每日定时触发器持续巡检 | 私有桶签名 URL 仅 1 小时有效；后台 `/jobs` 提供一键物理清理与全量预警补偿并写审计 | 配置云端每日定时触发器并连续 7 天写入 `cron_job_runs` 成功记录 |
| **TD-06** | **P2** | 测试基础设施 · `miniprogram` & `admin` | `@liberty/miniprogram` 与 `@liberty/admin` 的 `test` 脚本目前依赖严格 `tsc --noEmit` 与 `next build` 编译校验，尚未引入前端 DOM/组件渲染单测 | 全部核心计算已抽离至 `@liberty/shared` 获 32 项单测覆盖；API 获 26 项 PGlite 集成测试覆盖 | 为管理后台关键交互组件与小程序页面状态机引入组件级单测 |
| **TD-07** | **P3** | 工作区卫生 · 根目录 | 仓库根目录存在与 LIBERTY 业务无关的独立目录 `xidong-cat-video/` 及历史静态原型 `prototype/` | 已在 `AGENTS.md`、`ARCHITECTURE.md` 与 `pnpm harness:check` 中建立隔离边界 | 后续视仓库整理计划将 `xidong-cat-video/` 迁出至独立 Git 仓库 |

## 2. 已解决归档（Resolved in v1.4）

- **TD-01（已解决）**：语音草稿与离线批量导入冲减当月月底补录余款（删除导入流水自动恢复余款）。
- **TD-02（已解决）**：小程序独立单月预算与游戏子预算读取回显及解耦编辑界面。
- **TD-03（已解决）**：离线微信/支付宝账单导入逐行勾选、按支付方式映射多账户及相似手工流水高亮提醒。
