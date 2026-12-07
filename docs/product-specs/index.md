# 模块化产品规格索引（Product Specs Index）

> `docs/product-specs/` 将主需求文档 [LIBERTY产品需求文档.md](../LIBERTY产品需求文档.md) 拆解为按领域高内聚、附带明确验收判据与边界条件的模块化规格文件，便于 Agent 在修改单一功能时精准加载所需上下文。

| 规格文档 | 对应 PRD 章节 | 当前阶段与实现状态 | 核心覆盖内容 |
| --- | --- | --- | --- |
| [new-user-onboarding.md](./new-user-onboarding.md) | §1 · 登录、个人档案与预算 | **一期 + v1.4 已闭环** | 纯微信 `OpenID` 并发建账、工资生效月历史、5 大桶正反算、单月与游戏子预算回显编辑 |
| [console-and-safety-runway.md](./console-and-safety-runway.md) | §2 · 人生控制台 & §18 · 更多模块 | **一至三期已上线** | 已确认储蓄、待补期初计数、预计月剩余、安全周期、未读通知角标与全模块入口 |
| [finance-ledger-and-advances.md](./finance-ledger-and-advances.md) | §4 · 财务管理中心 & 原付款删除/补录规则 | **二期 + 2026-12-06 已闭环** | 普通支出默认餐饮、备忘粘贴文本快记拆卡、4 类工作垫付、原付款删除、手记/语音/文本/导入冲减补录、逐行导入与多账户映射 |
| [goals-and-monthly-calendar.md](./goals-and-monthly-calendar.md) | §3 · 人生规划中心 & §19 · 月度目标日历 | **二期已重构（2026-12-04）** | 四维愿景、四层目标树、月度日历三态打勾及季度/年度自然日并集去重、可选金额量化开关 |
| [family-collaboration-and-simulator.md](./family-collaboration-and-simulator.md) | §5 · 情景模拟器 & §6 · 家庭共同规划 | **二期已上线** | 1～10 年纯只读现金流沙盒、双人家庭组家当月房租替代、双侧盲签内部转账、双向改账审批与退出归档 |
| [ai-voice-and-monthly-review.md](./ai-voice-and-monthly-review.md) | §9 · Liberty AI 助手 & 全局语音/文本快记规则 | **一至三期 + 2026-12-06 已上线** | 全站 10 模块共用语音抽屉与内联文本快记、双 ASR、油条算例、月度复盘 7 天实记门控与伴侣隐私墙 |
| [admin-governance-console.md](./admin-governance-console.md) | §11–§17 · Web 管理后台 7 大治理模块 | **一至三期已上线** | 固定管理员登录、脱敏核对与冻结、7 项对账重算、配置快照回滚、预警补偿与投递重试、只增审计 |
| [stage3-roadmap-specs.md](./stage3-roadmap-specs.md) | §7 · 职业事业 & §8 · 168h 时间健康 & §10 · 主动预警 | **三期已上线（v1.4）** | 技能树与 5 栏项目看板（WIP<=2、ROI/时薪）、工作日/休息日模板与 168h 看板、精准周期预警与订阅消息适配 |
