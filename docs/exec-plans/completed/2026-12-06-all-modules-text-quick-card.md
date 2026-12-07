# 全模块「文本快记」推广、PRD 修订与交互原型更新实施计划 (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将「文本快记 · 粘贴文本智谱 AI 拆卡」能力扩展至全部 10 个具备语音快记的模块，提炼小程序共用组件 `components/text-quick-card`，并同步更新主需求文档 `docs/LIBERTY产品需求文档.md` 与静态交互原型 `prototype/`。

**Architecture:** 在 `@liberty/api` 扩展 `parseVoiceTranscriptToCards` 的智谱快模型与本地启发式分支，覆盖全部 10 个 `entryModule` 的结构化草稿拆卡与多行切分；在 `@liberty/miniprogram` 提炼共用可折叠组件 `components/text-quick-card`（统一封装剪贴板粘贴、2000 字多行输入、收支/档案直存及 `draftconfirmed` 表单预填），挂载到全部 10 个模块语音入口下方并清理财务页内联重复代码；同步修订 `docs/LIBERTY产品需求文档.md` 及 `prototype/` 全站 10 页交互。

**Tech Stack:** TypeScript 5.8, Hono + PGlite + Vitest (`@liberty/api`), 原生微信小程序自定义组件 (`@liberty/miniprogram`), Vanilla HTML/CSS/JS (`prototype/`), Markdown (`docs/`).

**Spec:** [2026-12-06-all-modules-text-quick-card-design.md](../../superpowers/specs/2026-12-06-all-modules-text-quick-card-design.md)

## Global Constraints

- 一切金额使用整型分（`*_cents`），严禁浮点金额持久化。
- 外发智谱前必经 `sanitizeTextForAi` 脱敏；超时或波动平滑回退本地确定性规则引擎，原文不丢失。
- `finance` 模块仅拆普通 `expense` / `income`；`goals` / `simulator` / `family` / `career` / `health` / `ai` / `notifications` 仅生成待确认草稿并通过 `draftconfirmed` 带入页面表单，严禁未经用户确认自动写库。
- 小程序 WXSS 与原型 CSS 严禁使用 `transition: all`，数值与日期使用等宽数字（`.tabular-num` / `.num`）。
- 更新 `docs/LIBERTY产品需求文档.md` 时严格保留既有 GFM 标题锚点，确保 `pnpm harness:check` 零死链、零锚点错误。

## Review Focus

1. **7 个规划/协作/三期模块的智谱输出值域夹紧**：当智谱模型在 `goals`/`simulator`/`family`/`career`/`health`/`notifications`/`ai` 返回越界数值（如 `simulatorYears: 99`、`sleepHours: 30`）、未知枚举或非法日期（`2026-02-29`）时，服务端必须夹紧到合法范围并回退合法日期。
2. **非账务模块多行备忘录粘贴拆多卡**：在 `goals`、`family`、`career`、`notifications` 粘贴多行文本（如两行提醒或两条心愿）时，本地启发式与智谱分支均按行拆出多张草稿卡（上限 `30` 张），单张点击「填入页面草稿」仅锁定当前卡并保留其余未用卡。
3. **共用组件跨主包与分包的账户/补录回退**：`pages/finance` 传入实时 `accounts` 与 `hasActiveLumpSum`；`pages/console` 未传 `accounts` 时，`<text-quick-card>` 确认收支卡时须自动请求 `/accounts` 获取默认账户并探测 `/console` 补录余款，避免报“无账户”。
4. **PRD 锚点兼容与三期描述同步**：修订 `docs/LIBERTY产品需求文档.md` 时，保留 `#现有功能验收边界`、`#19-月度目标日历小程序端`、`#原付款删除规则`、`#目标进度与金额量化规则`、`#月底补录与账户校准联动规则` 等既有标题原文，仅扩充内容段落与分节正文。
5. **原型 `prototype/` HTML 转义与跨模块状态隔离**：`prototype/assets/miniprogram.js` 渲染用户粘贴内容与草稿卡字段时一律经 `U.escapeHtml` 转义，10 个页面按 `pageId` 独立保存粘贴草稿状态，确认后即时联动刷新原型视图。

---

## 1. 目标与非目标（Goal & Non-Goals）

- **目标**：完成 10 个模块后端全量智谱拆卡、小程序共用 `text-quick-card` 组件接入、`docs/LIBERTY产品需求文档.md` 同步更新及 `prototype/` 交互原型更新。
- **非目标**：不改动数据库 Schema、不在 `login` / `more` / `goal-calendar` 新增快记入口。

## 2. 关联规格与架构层（Specs & Affected Layers）

- 设计规格：[2026-12-06-all-modules-text-quick-card-design.md](../../superpowers/specs/2026-12-06-all-modules-text-quick-card-design.md)
- 需求与前端文档：[LIBERTY产品需求文档.md](../../LIBERTY产品需求文档.md)、[FRONTEND.md](../../FRONTEND.md)、[ai-voice-and-monthly-review.md](../../product-specs/ai-voice-and-monthly-review.md)
- 涉及文件：
  - `apps/api/src/services/ai-classifier.ts` & `apps/api/tests/finance-text-parse.test.ts`
  - `apps/miniprogram/miniprogram/services/ai-draft-cards.ts`
  - `apps/miniprogram/miniprogram/components/text-quick-card/index.{json,wxml,wxss,ts}`（新建共用组件）
  - `apps/miniprogram/miniprogram/pages/{finance,console,plan,goals,simulator,family,ai-review,career,time-health,notifications}/index.{json,wxml,ts,wxss}`
  - `docs/LIBERTY产品需求文档.md`、`docs/FRONTEND.md`、`docs/product-specs/ai-voice-and-monthly-review.md`
  - `prototype/miniprogram.html`、`prototype/index.html`、`prototype/assets/miniprogram.css`、`prototype/assets/miniprogram.js`

---

## 3. 分步任务清单（Checklisted Tasks）

### Task 1: 后端全 10 模块智谱拆卡与多行启发式兜底 (`@liberty/api`)

**Files:**
- Modify: `apps/api/src/services/ai-classifier.ts`
- Modify: `apps/api/tests/finance-text-parse.test.ts`

**Interfaces:**
- Consumes: `MAX_MEMO_CLAUSES`, `isValidIsoDate` from `@liberty/shared`
- Produces: `parseVoiceTranscriptToCards` 支持全部 10 个 `entryModule` 的智谱快模型 JSON 拆卡（含值域夹紧与 `max_tokens: 2048`）及多行本地规则兜底。

- [x] **Step 1: 在 `apps/api/tests/finance-text-parse.test.ts` 新增全模块文本拆卡失败测试**

新增用例验证：
1. 无 `ZHIPU_API_KEY`（本地规则分支）下，`goals`、`family`、`career`、`notifications` 粘贴多行备忘录可拆出对应多张草稿卡（如 2 条 `goal_draft`、2 条 `reminder_draft` 带各自日期），`simulator`、`health`、`ai`、`plan` 准确提取对应 `stage2Draft` / `profileDraft`。
2. 配置 `ZHIPU_API_KEY`（智谱快模型分支）下，`goals`、`simulator`、`family`、`health`、`notifications`、`career`、`ai` 均真实发起智谱请求，并对越界值（如 `simulatorYears: 99` → `10`、`sleepHours: 30` → `24`、非法日期 `2026-11-31` → `today`）做安全夹紧；智谱报错时自动回退本地多行规则草稿。

- [x] **Step 2: 运行测试确认 RED 失败**

Run: `pnpm --filter @liberty/api exec vitest run tests/finance-text-parse.test.ts`
Expected: FAIL（`goals`/`notifications` 多行仅返回 1 张卡，且配置 `ZHIPU_API_KEY` 时这 7 个模块未调用智谱 `fetch`）

- [x] **Step 3: 升级 `apps/api/src/services/ai-classifier.ts`**

1. 在 `buildHeuristicCards` 中：对 `goals`、`family`、`career`、`notifications` 按非空换行（剥离列表序号 `1. ` / `- `）切分多条记录（上限 `MAX_MEMO_CLAUSES = 30`），逐行构造对应 `VoiceDraftCard`。
2. 在 `parseVoiceTranscriptToCards` 中：当 `process.env.ZHIPU_API_KEY?.trim()` 存在时，为其余 7 个模块构造专属紧凑 JSON Prompt 调用 `callZhipuFastJson({ maxTokens: 2048 })`，对返回的 `goalLevel`、`simulatorYears`（`1..10`）、`simulatorUnemployedMonths`（`0..24`）、`familyEntryKind`、`durationMinutes`（`15..1440`）、`sleepHours`（`0..24`）、`exerciseMinutes`（`0..600`）、`triggerDate`（`isValidIsoDate`）进行严格校验与夹紧，异常自动回退 `buildHeuristicCards`。

- [x] **Step 4: 运行 `@liberty/api` 全量测试确认 GREEN**

Run: `pnpm --filter @liberty/api test`
Expected: PASS

---

### Task 2: 提炼小程序共用组件 `components/text-quick-card` 并接入全部 10 个模块 (`@liberty/miniprogram`)

**Files:**
- Modify: `apps/miniprogram/miniprogram/services/ai-draft-cards.ts`
- Create: `apps/miniprogram/miniprogram/components/text-quick-card/index.json`
- Create: `apps/miniprogram/miniprogram/components/text-quick-card/index.wxml`
- Create: `apps/miniprogram/miniprogram/components/text-quick-card/index.wxss`
- Create: `apps/miniprogram/miniprogram/components/text-quick-card/index.ts`
- Modify: `apps/miniprogram/miniprogram/pages/{finance,console,plan,goals,simulator,family,ai-review,career,time-health,notifications}/index.{json,wxml,ts,wxss}`

**Interfaces:**
- Component `<text-quick-card>`:
  - Properties:
    - `entryModule`: `'console' | 'plan' | 'finance' | 'goals' | 'simulator' | 'family' | 'ai' | 'career' | 'health' | 'notifications'`
    - `accounts`: `Array<{ id: string; name: string }>` (optional, default `[]`)
    - `selectedMonth`: `string` (optional, default `''`)
    - `hasActiveLumpSum`: `boolean` (optional, default `false`)
    - `lumpResidualYuan`: `string` (optional, default `'0.00'`)
  - Events:
    - `bind:saved` — 收支卡入账或个人计划档案保存成功时触发
    - `bind:draftconfirmed` — 非直存草稿卡点击确认时触发，携带 `{ recordType, title, amountCents, categoryCode, subCategory, stage2Draft }`（与 `voice-drawer` 完全一致！）

- [x] **Step 1: 扩展 `services/ai-draft-cards.ts` 支持全类型 `UnifiedTextDraftCard` 与 10 模块元数据配置**

在 `ai-draft-cards.ts` 定义 `MODULE_TEXT_QUICK_META`（10 个模块的卡片标题、副标题、`<textarea>` 算例占位符）与 `UnifiedTextDraftCard`（同时覆盖 `expense`/`income`、`profile_draft` 及 7 类 `stage2Draft` 草稿），提供统一映射函数 `mapServerCardsToUnifiedDrafts` 与完整性校验 `evaluateUnifiedDraftComplete`。

- [x] **Step 2: 创建 `components/text-quick-card/index.{json,wxml,wxss,ts}`**

实现可展开/收起的内联文本快记组件：
- 收起态单行展示模块定制标题/副标题与 `粘贴识别 ▾`（有待处理卡时展示 `待确认 N 项 ▾`）。
- 展开态支持：当 `accounts.length > 0`（如财务中心）展示默认入账账户选择；`读取剪贴板`、`清空`；`2000` 字 `<textarea>` + `.tabular-num` 字数统计；`智谱 AI 识别拆卡`；卡片核对列表（`profile_draft` 展示姓名/岗位/月薪/生效月；`expense`/`income` 展示分类 `<picker>`、说明、金额、发生日期、可选账户与补录冲减；其余 7 类草稿展示类型标签、内容编辑框、可选金额框与识别依据）及单卡确认 / 批量确认（收支/档案支持一键全部保存；表单预填类支持逐卡点击「填入页面草稿」带入页面）。

- [x] **Step 3: 接入全部 10 个模块页面并精简 `pages/finance` 重复内联代码**

1. 在 `pages/finance` 用 `<text-quick-card entryModule="finance" accounts="{{accounts}}" selectedMonth="{{selectedMonth}}" hasActiveLumpSum="{{hasActiveLumpSum}}" lumpResidualYuan="{{lumpResidualYuan}}" bind:saved="onReloadAll" />` 替换内联实现，移除 `pages/finance/index.{ts,wxss}` 中已抽离至组件的重复代码。
2. 在其余 9 个页面（`console`, `plan`, `goals`, `simulator`, `family`（`wx:if="{{hasActiveSpace}}"`）, `ai-review`, `career`, `time-health`, `notifications`）注册 `"/components/text-quick-card/index"`，在顶部语音入口下方放置 `<text-quick-card entryModule="..." ... />`，绑定原有的 `onVoiceSaved` 或 `onVoiceDraftConfirmed` 处理器。

- [x] **Step 4: 运行小程序严格类型检查验证零报错**

Run: `pnpm --filter @liberty/miniprogram typecheck`
Expected: PASS（0 TypeScript errors）

---

### Task 3: 更新主需求文档 `docs/LIBERTY产品需求文档.md` 及关联规格文档 (`docs/`)

**Files:**
- Modify: `docs/LIBERTY产品需求文档.md`
- Modify: `docs/FRONTEND.md`
- Modify: `docs/product-specs/ai-voice-and-monthly-review.md`

- [x] **Step 1: 修订 `docs/LIBERTY产品需求文档.md` 全模块与全局规则章节**

在不改动任何被引用标题锚点名称的前提下更新：
- 顶部修订说明（注明补充全模块「文本快记 · 粘贴文本智谱 AI 拆卡」需求）；
- §1 个人计划、§2 人生控制台、§3 人生规划、§4 财务管理中心、§5 未来资产情景模拟器、§6 家庭共同规划、§7 职业与个人事业、§8 健康与时间管理、§9 Liberty AI 人生助手、§10 主动预警与通知中心的「UI布局」与「交互逻辑」，明确在语音快记入口旁/下方同步提供**文本快记（粘贴备忘录或文本经智谱 AI 拆卡核对）**；
- 全局交互说明（导航结构、纯账务记录隔离、「AI 与语音分工规则」段内补充全模块文本快记 `2000` 字上限、跨天日期提取、油条算例「今天买了一根油条花了两块钱 → 支出 · 餐饮 · 日常用餐 · ¥2.00」及单笔/批量确认规则、「本次变更验收」与「产品特色」）。
同步更新 `docs/FRONTEND.md` 与 `docs/product-specs/ai-voice-and-monthly-review.md` 说明 `components/text-quick-card` 全站 10 模块共用机制。

- [x] **Step 2: 运行 `pnpm harness:check` 验证文档拓扑与锚点零死链**

Run: `pnpm harness:check`
Expected: `[HARNESS OK]`（0 broken links / 0 broken anchors）

---

### Task 4: 更新交互原型 `prototype/` 全站 10 模块文本快记体验并执行全仓门禁 (`prototype/`)

**Files:**
- Modify: `prototype/miniprogram.html`
- Modify: `prototype/index.html`
- Modify: `prototype/assets/miniprogram.css`
- Modify: `prototype/assets/miniprogram.js`

- [x] **Step 1: 在 `prototype/assets/miniprogram.{css,js}` 与 `prototype/*.html` 实现全模块可交互「文本快记」面板**

1. 在 `miniprogram.css` 新增 `.text-quick-panel` 及草稿卡样式（暖纸松墨配色，禁止 `transition: all`）。
2. 在 `miniprogram.js` 扩展 `voiceEntryHtml(moduleLabel, presetKey)`：在每个页面的 `.voice-bar` 正下方输出对应的可折叠 `.text-quick-panel`（按 `presetKey` 内置贴合各模块的备忘录粘贴示例，如财务页多行跨天油条/通勤账单、计划页档案月薪、目标页年度/月度目标、模拟器假设、家庭愿望/共同账单、复盘提问、事业工时、睡眠运动、提醒备忘），在 `renderAll()` 统一绑定展开/收起、一键填入示例、智谱 AI 识别拆卡、字段微调与确认应用（真实更新原型 `state` 并弹 Toast 反馈）；在左侧演示工作台新增「📋 验收：粘贴文本『一根油条两块钱』拆卡」快捷按钮。
3. 在 `prototype/miniprogram.html` 与 `prototype/index.html` 修订说明栏同步补充全模块文本快记亮点，并用 `node --check prototype/assets/miniprogram.js` 校验 JS 语法零错误。

- [x] **Step 2: 运行全仓完整门禁命令**

Run: `node --check prototype/assets/miniprogram.js && pnpm harness:check && pnpm test && pnpm typecheck && pnpm build`
Expected: 全部退出码 `0`。

---

## 4. 验收算例映射（Acceptance Cases）

| 编号 | 模块 | 输入文本 | 期望行为 |
| --- | --- | --- | --- |
| `AT-01` | `finance` / `console` | 粘贴多行跨天收支或 `"今天买了一根油条花了两块钱"` | 产出普通收支拆卡（油条 `200` 分），核对账户/日期后幂等入账并刷新账本 |
| `AT-02` | `plan` | 粘贴 `"我叫林知夏，岗位前端架构，2026年12月起月薪15000元"` | 产出 `profile_draft` 卡，核对后调 `PUT /profile` 更新档案与生效月薪 |
| `AT-03` | `goals` / `notifications` / `family` / `career` | 粘贴 2 行目标、备忘提醒、家庭心愿或项目学习记录 | 拆出 2 张对应领域草稿卡，点击「填入页面草稿」自动填充本页对应表单输入框 |
| `AT-04` | `simulator` / `health` / `ai` | 粘贴推演假设、睡眠运动记录或复盘问题 | 拆出对应草稿卡（越界值安全夹紧），确认后带入沙盒滑块、健康日志或复盘提问框 |
| `AT-05` | `docs` & `prototype` | 查看 PRD 与打开 `prototype/miniprogram.html` 切换 10 个模块 | PRD §1–§10 与全局规则完整覆盖文本快记；原型 10 个模块语音条下方均可展开粘贴拆卡并确认生效 |

## 5. 关键决策日志（Decision Log）

- **2026-12-06**：将财务页内联文本快记提炼为 `components/text-quick-card` 自定义组件并在 10 个模块复用 `voice-drawer` 同构事件（`saved` / `draftconfirmed`），消除跨页重复代码。
- **2026-12-06**：修订 `docs/LIBERTY产品需求文档.md` 时保持原章节标题文本不变，确保全仓现有文档对 PRD 的 `#anchor` 引用 100% 兼容。

## 6. 验证证据（Verification Evidence）

- `node --check prototype/assets/miniprogram.js` → 退出码 `0`（10 模块内联文本快记语法与状态更新校验通过）。
- `pnpm harness:check` → `[HARNESS OK]`（42 份 Markdown 文档 0 死链 / 0 断锚、50 张 RLS 表 0 漂移、0 `transition: all` 违规、共享包同步一致）。
- `pnpm test` → `@liberty/shared` 32/32 单测通过 + `@liberty/api` 26/26 PGlite 全链路集成测试通过（含 10 模块智谱拆卡、多行切分、超时/紧急降级沙盒隔离与 `null`/越界值安全夹紧）。
- `pnpm typecheck` & `pnpm build` → 4 个工作区包严格类型检查与生产构建（含 Next.js 静态导出）全部退出码 `0`。
