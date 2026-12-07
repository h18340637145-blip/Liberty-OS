# 全模块「文本快记 · 粘贴文本 AI 拆卡」、PRD 与交互原型同步设计说明

- **日期**：2026-12-06
- **体量评估**：跨端特性对齐与文档/原型同步扩充（覆盖 `@liberty/api`、`@liberty/miniprogram` 10 个模块、`docs/LIBERTY产品需求文档.md` 与 `prototype/`）

## 1. 意图与背景（Intent & Why）

在财务中心落地「文本快记 · 备忘录粘贴 AI 拆卡」后，需要将同等能力推广至产品中所有具备「语音快记」的模块（共 10 个页面），使不便语音或习惯在手机备忘录积攒记录的用户在任一模块均可在语音快记下方直接粘贴文本，经智谱 AI 识别拆卡后确认入账或预填表单；同时同步更新主需求文档 `docs/LIBERTY产品需求文档.md` 与高保真交互原型 `prototype/`。

## 2. 目标、非目标与反目标（Goals, Non-Goals & Anti-Goals）

- **目标（Goals）**：
  1. **后端 10 模块全量智谱拆卡**：扩展 `parseVoiceTranscriptToCards`，使 `console`、`finance`、`plan`、`goals`、`simulator`、`family`、`ai`、`career`、`health`、`notifications` 全部 10 个模块均支持经 `sanitizeTextForAi` 脱敏后调用智谱快模型（`max_tokens: 2048`）结构化拆卡，超时或未配密钥平滑回退本地确定性规则引擎（其中 `goals`、`family`、`career`、`notifications` 支持按多行备忘录拆出多张草稿卡）。
  2. **小程序共用组件 `components/text-quick-card`**：将财务页已验证的内联面板提炼为全站共用组件，挂载于全部 10 个语音模块页面顶部语音快记下方，统一支持 `读取剪贴板`、`清空`、`2000` 字多行输入、智谱拆卡核对与确认（`finance`/`console` 收支幂等入账，`plan` 更新个人档案，其余 7 个模块触发 `bind:draftconfirmed` 预填本页表单）。
  3. **更新主需求文档与子规格**：修订 [LIBERTY产品需求文档.md](../../LIBERTY产品需求文档.md) §1–§10 页首快记区、全局交互说明「AI、语音与文本快记分工规则」、验收表及产品特色，同步更新 [FRONTEND.md](../../FRONTEND.md) 与 [ai-voice-and-monthly-review.md](../../product-specs/ai-voice-and-monthly-review.md)。
  4. **更新静态交互原型（`prototype/`）**：在 `prototype/assets/miniprogram.js`、`miniprogram.css`、`miniprogram.html` 与 `index.html` 中，为全部 10 个模块的语音快记条正下方补齐可展开粘贴、算例切换、AI 拆卡编辑与确认写回状态的完整交互。
- **非目标（Non-Goals）**：
  - 不新增数据库表或修改现有 50 张 RLS 表结构；不在 `more`（更多模块聚合页）、`login`（登录页）或 `goal-calendar`（纯打勾网格页）等原本无语音快记的页面强插文本快记。
- **反目标（Anti-Goals）**：
  - 严禁未经用户确认自动改写账本、档案、目标树或健康日志；严禁在 10 个小程序页面复制粘贴 10 套重复拆卡逻辑；严禁破坏主需求文档既有 GFM 标题锚点。

## 3. 架构与合规约束（Constraints）

- 遵循 [AGENTS.md](../../../AGENTS.md) 全部 8 条红线：整型分 `*_cents`、`sanitizeTextForAi` 脱敏、双域鉴权隔离、普通收支拆卡边界、暖纸松墨设计系统（无 `transition: all`，数值与日期强制 `.tabular-num`）。
- 用户本次显式指示更新 `prototype/` 与 `docs/LIBERTY产品需求文档.md`，两处更新均纳入交付范围并通过 `pnpm harness:check` 校验。

## 4. 方案选型（Approaches）

- **采用方案：共用组件 `components/text-quick-card` + 全模块智谱拆卡管线**
  - 相比逐页内联复制（维护 10 份状态机）或塞入 `fixed` 半屏抽屉（原生 `<textarea>` 软键盘错位且长列表局促），共用内联可折叠组件兼顾零重复代码与最佳长文本核对体验，且事件签名（`bind:saved` / `bind:draftconfirmed`）与 `voice-drawer` 完全同构。

## 5. 各模块文本快记行为矩阵（Decided Matrix）

| 模块 (`entryModule`) | 小程序页面 | 识别产出的 `recordType` | 用户确认动作 |
| --- | --- | --- | --- |
| `finance` | `pages/finance` | `expense` / `income`（上限 30 张） | 选择账户/可选冲减补录，`POST /transactions` 幂等入账并触发 `bind:saved` |
| `console` | `pages/console` | `expense` / `income` / `profile_draft` | 收支幂等入账或 `PUT /profile` 更新档案，触发 `bind:saved` |
| `plan` | `pages/plan` | `profile_draft`（或收支） | 核对称呼/岗位/月薪/生效月，`PUT /profile` 保存并触发 `bind:saved` |
| `goals` | `pages/goals` | `goal_draft`（含层级与目标金额） | 触发 `bind:draftconfirmed` 自动填入目标层级、名称与金额量化表单 |
| `simulator` | `pages/simulator` | `simulator_draft`（年限/月薪假设） | 触发 `bind:draftconfirmed` 更新只读沙盒滑块推演参数 |
| `family` | `pages/family`（已组家） | `family_draft`（共同账单/内部转账/私密心愿） | 触发 `bind:draftconfirmed` 切至对应子栏并预填表单 |
| `career` | `pages/career` | `career_draft`（学习主题/投入时长） | 触发 `bind:draftconfirmed` 填入学习与投入表单 |
| `health` | `pages/time-health` | `health_draft`（睡眠小时/运动分钟与摘要） | 触发 `bind:draftconfirmed` 填入当日健康状态日志表单 |
| `ai` | `pages/ai-review` | `ai_question`（复盘提问） | 触发 `bind:draftconfirmed` 填入复盘顾问提问输入框 |
| `notifications` | `pages/notifications` | `reminder_draft`（提醒标题/触发日期） | 触发 `bind:draftconfirmed` 填入自定义备忘提醒表单 |
