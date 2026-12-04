# 技术设计文档索引（Design Docs Index）

> `docs/design-docs/` 存放 LIBERTY OS 核心子系统的工程原理、取舍依据与实现不变量。开始修改任一底层机制前，请先阅读对应的设计文档。早期总体架构概述仍可参阅 [docs/技术方案.md](../技术方案.md)。

| 文档 | 状态 | 覆盖范围与何时阅读 |
| --- | --- | --- |
| [core-beliefs.md](./core-beliefs.md) | **Active · 基石** | Agent-First 六大工程公理：单一事实源、纯函数内核、整数精度與显式空态、零云锁定、隐私内生、机械门禁 |
| [portable-db-and-rls.md](./portable-db-and-rls.md) | **Verified** | 三驱动 `DbAdapter`（`pg.Pool` / CloudBase 批量事务 RPC / `PGlite`）、参数安全插值、49 表 RLS 锁死与自建迁移 |
| [ledger-and-budget-engine.md](./ledger-and-budget-engine.md) | **Verified (2026-12-04)** | 5 大桶 × 10 细分类、基准快照余额模型、月底双模式补录与冲减、4 类工作垫付结算、原付款删除规则 |
| [goals-and-family-engine.md](./goals-and-family-engine.md) | **Verified (2026-12-04)** | 四层目标树与 UTC 日历并集去重算法、独立金额量化双轨制、双人家庭空间隐私隔离与双向审批归档状态机 |
| [voice-and-ai-pipeline.md](./voice-and-ai-pipeline.md) | **Verified** | 录音上传与双通道转写（智谱 ASR + `ffmpeg` + 腾讯云备用）、多卡拆分与规则兜底、PII 脱敏、7 天实记门控复盘 |
