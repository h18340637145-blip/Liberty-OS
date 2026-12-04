# PLANS.md — 执行计划制度与项目演进路线图

> 在 Harness Engineering 体系中，**执行计划（Execution Plans）是与源码同等重要的一等版本化制品**。复杂变更、跨模块重构与阶段交付不得只停留在对话上下文中，必须在 `docs/exec-plans/` 下留存可追溯、可交接、可验收的计划文档。

## 1. 执行计划目录生命周期

```text
docs/exec-plans/
├── active/                  # 正在推进或待完成验收闭环的计划（Agent 接手续作的首选上下文）
├── completed/               # 已完成代码落地并通过自动化回归的归档计划（只读历史参考）
└── tech-debt-tracker.md     # 跨阶段已知缺口、真机待验项与技术债优先级台账
```

### 1.1 何时必须创建或更新执行计划
- **直接执行（无需新建计划）**：单文件缺陷修复、文案微调、纯测试补充或 <= 2 个文件的小范围局部改动。
- **必须先立项（`docs/exec-plans/active/<slug>.md`）**：
  1. 新增或修改 SQL 迁移（`cloudbase/migrations/*.sql`）；
  2. 修改 `@liberty/shared` 核心财务/目标/家庭/AI 门控计算口径；
  3. 跨 `shared` + `api` + `miniprogram`/`admin` 的端到端功能交付；
  4. 开启三期模块（职业项目、168h 时间健康、主动预警通知）任一子系统。

### 1.2 标准执行计划必备结构
每份 `exec-plans/active/*.md` 必须包含以下 6 节：
1. **目标与非目标（Goal & Non-Goals）**：一句话界定交付边界及明确不做的事。
2. **关联规格与架构层（Specs & Affected Layers）**：指向 `docs/product-specs/*.md` 与涉及的包路径。
3. **分步任务清单（Checklisted Tasks）**：使用 `- [ ]` / `- [x]` 记录原子步骤（先写共享纯函数单测 → API 路由与 PGlite 集成测试 → 前端页面联动 → Schema/文档同步）。
4. **验收算例映射（Acceptance Cases）**：列出精确输入与期望分值/状态输出。
5. **关键决策日志（Decision Log）**：记录实施过程中遇到的边界权衡及原因。
6. **验证证据（Verification Evidence）**：归档移入 `completed/` 前，必须贴入实跑通过的门禁命令摘要。

## 2. LIBERTY OS 三阶段演进全景与当前坐标

| 阶段 | 核心范围 | 代码与数据库现状 | 关联计划文档 |
| --- | --- | --- | --- |
| **一期 · 个人记账与基础运维** | 微信登录、档案月薪、5 大桶年度预算、手记/校准/双模补录、离线账单导入导出、语音快记、Web 后台 7 大治理模块 | **核心主链路已上线**（早期参考见 [plan1.md](./plan1.md)），剩余真机与细粒度体验项纳入二期收口计划 | [completed/stage1-core-ledger-and-voice.md](./exec-plans/completed/stage1-core-ledger-and-voice.md) |
| **二期 · 人生与家庭规划 + 2026-12-04 重构** | 四维愿景与目标树、月度目标日历三态打勾及并集汇总、可选金额量化开关、4 类工作垫付报销、删除原付款替代独立退款、双人家庭空间、资产模拟器、7 天门控 AI 月度复盘 | **已完成代码重构与单测/集成回归**；正处于云端发布与微信真机闭环验收及遗留体验补齐阶段 | 已完成：[completed/stage2-goals-family-and-refactor.md](./exec-plans/completed/stage2-goals-family-and-refactor.md)<br/>进行中：[active/stage2-gap-closure-and-acceptance.md](./exec-plans/active/stage2-gap-closure-and-acceptance.md) |
| **三期 · 事业、168h 时间健康与主动预警** | 岗位技能树、五状态个人项目 ROI/时薪看板、作息模板与每周 168 小时分布、连续两周睡眠/加班核对、多维预警中心与微信订阅消息投递 | **数据库 9 张扩展表已在迁移 5 预置（RLS 已锁）**；计算器、API 子路由与双端页面处于待开发规划态 | [active/stage3-career-time-and-alerts.md](./exec-plans/active/stage3-career-time-and-alerts.md) |

## 3. 历史计划文档关系说明

- [docs/plan1.md](./plan1.md) 与 [docs/技术方案.md](./技术方案.md) 作为项目早期里程碑基线文档保留，供历史回溯。
- 自本 Harness 体系启用起，**一切最新任务状态、剩余缺口与技术债优先级统一以 `docs/exec-plans/` 及 [tech-debt-tracker.md](./exec-plans/tech-debt-tracker.md) 为唯一权威事实源**。
