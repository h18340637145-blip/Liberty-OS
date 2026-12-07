# 财务中心「文本快记 · 备忘录粘贴 AI 拆卡」实施计划 (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在微信小程序财务管理中心语音快记正下方新增内联可折叠的「文本快记」卡片，支持一次粘贴至多 2000 字的跨天备忘录或单句记账文本，经智谱 AI（含脱敏与本地规则兜底）拆分为普通收支草稿卡，核对修改后单笔或批量幂等入账。

**Architecture:** 在 `@liberty/shared` 扩展 `VoiceParseRequestSchema`（`2000` 字上限 + 本地基准日 `today`）并沉淀纯函数 `splitMemoTranscriptLines` 处理备忘录序号剥离、分段日期继承与跨月自然日回推；在 `@liberty/api` 复用 `POST /api/v1/ai/voice-parse` 与 `parseVoiceTranscriptToCards` 联动智谱 `glm-4-flash`（`max_tokens: 2048`）及本地兜底引擎，限定财务入口仅产出最多 `30` 张普通 `expense`/`income` 卡片；在 `@liberty/miniprogram` 提炼共用分类字典映射模块并在 `pages/finance` 落地语音横幅与文本快记折叠面板。

**Tech Stack:** TypeScript 5.8, Zod (`@liberty/shared`), Hono + PGlite + Vitest (`@liberty/api`), 原生微信小程序 WXML/WXSS/TS (`@liberty/miniprogram`).

**Spec:** [2026-12-05-finance-text-paste-ai-parse-design.md](../../superpowers/specs/2026-12-05-finance-text-paste-ai-parse-design.md)

## Global Constraints

- 一切金额使用整型分（`*_cents`），前端输入经 `yuanInputToCents` 转换，严禁浮点金额持久化。
- 外发智谱模型前必经 `sanitizeTextForAi` 脱敏；智谱超时、未配密钥或开启紧急降级时自动回退本地确定性规则引擎，原文不丢失。
- 文本快记仅拆普通 `expense` 与 `income` 卡片（上限 `30` 张），严禁产出 `advance_out`、`self_transfer` 或恢复已下线退款入口。
- 入账走 `POST /api/v1/transactions`，幂等键为 `ai_text_<cardId>`，`source` 为 `'manual'`，零 SQL 表结构改动。
- 严禁手改 `apps/miniprogram/miniprogram/shared/*`（须由 `pnpm --filter @liberty/shared build` 同步），严禁修改 `prototype/`，WXSS 严禁使用 `transition: all`，所有金额、日期与字数统计必须带 `.tabular-num`。

## Review Focus

1. **带多个物品量词的单句口语输入**：输入 `"今天买了一根油条花了两块钱"` 或 `"早餐两根油条一碗豆浆一共6块5"` 时，必须忽略 `"一根"`/`"两根"`/`"一碗"` 数量词，准确提取 `200` 分与 `650` 分单张餐饮支出卡，不得拆出缺金额废卡。
2. **备忘录独立日期标题行与月初跨月相对日期**：在 `today = '2026-12-01'` 输入独立行 `"昨天"` 或 `"11.30"` 后跟 `"超市买菜 45.8"` 时，独立日期行不得生成缺金额废卡，且须按真实日历将后续无日期行归属到 `'2026-11-30'`。
3. **列表序号、行首简写日期与行尾小数金额的词法歧义**：`"1. 午饭 28元"` 中的 `"1. "` 是序号而非日期/金额；`"12.3 早饭 8元"` 中的 `"12.3"` 是日期 `12-03`；而 `"买菜 12.5"` 末尾的 `"12.5"` 是金额 `1250` 分而非 `12月5日`。
4. **智谱返回非收支类型或超长卡片数组**：当 `entryModule === 'finance'` 时，即使智谱模型或启发式分支遇到 `"月薪"` 字样或返回超过 `30` 条记录，也必须只产出普通 `'expense' | 'income'` 卡片并截断至 `30` 张，且 `callZhipuFastJson` 传入 `maxTokens: 2048` 防止多卡 JSON 截断。
5. **批量确认入账时的缺项隔离与防重锁定**：列表中同时存在完整卡与缺金额/待确认分类卡时，点击「一键确认全部完整卡片」仅提交完整未锁定卡，已成功卡置 `locked: true`，缺项卡留在列表待用户补齐，重复触发不二次入账。

---

## 1. 目标与非目标（Goal & Non-Goals）

- **目标**：交付跨 `@liberty/shared`、`@liberty/api`、`@liberty/miniprogram` 的财务中心备忘录文本粘贴 AI 拆卡与批量核对入账闭环。
- **非目标**：不涉及工作垫付/互转 AI 拆卡、不涉及数据库 SQL 迁移、不修改 `prototype/` 静态原型。

## 2. 关联规格与架构层（Specs & Affected Layers）

- 设计规格：[2026-12-05-finance-text-paste-ai-parse-design.md](../../superpowers/specs/2026-12-05-finance-text-paste-ai-parse-design.md)
- 产品与工程规范：[ai-voice-and-monthly-review.md](../../product-specs/ai-voice-and-monthly-review.md)、[finance-ledger-and-advances.md](../../product-specs/finance-ledger-and-advances.md)、[FRONTEND.md](../../FRONTEND.md)、[DESIGN.md](../../DESIGN.md)
- 涉及文件映射：
  - `packages/shared/src/calculators/memo-parse.ts`（新建：备忘录多行切分与跨天日期解析纯函数）
  - `packages/shared/src/schemas/index.ts` & `packages/shared/src/index.ts`（修改：扩充 `VoiceParseRequestSchema` 并导出 `memo-parse`）
  - `packages/shared/tests/memo-parse.test.ts`（新建：覆盖 5 类词法与日期边界单测）
  - `apps/api/src/services/ai-classifier.ts` & `apps/api/src/routes/mp/voice-ai.routes.ts`（修改：接入 `today`、`splitMemoTranscriptLines`、智谱 `maxTokens: 2048` 及财务入口 `expense`/`income` 收敛）
  - `apps/api/tests/finance-text-parse.test.ts`（新建：PGlite 端到端文本拆卡与幂等入账测试）
  - `apps/miniprogram/miniprogram/services/ai-draft-cards.ts`（新建：共用客户端分类字典与文本草稿卡纯映射函数）
  - `apps/miniprogram/miniprogram/components/voice-drawer/index.ts`（修改：复用 `ai-draft-cards` 并传递本地 `today`）
  - `apps/miniprogram/miniprogram/pages/finance/index.{wxml,ts,wxss}`（修改：顶部语音横幅 + 内联可折叠文本快记卡片及草稿核对列表）

---

## 3. 分步任务清单（Checklisted Tasks）

### Task 1: 共享层备忘录日期/行切分纯函数与契约扩充 (`@liberty/shared`)

**Files:**
- Create: `packages/shared/src/calculators/memo-parse.ts`
- Modify: `packages/shared/src/schemas/index.ts:235-240`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/tests/memo-parse.test.ts`

**Interfaces:**
- Consumes: `IsoDateSchema` from `packages/shared/src/schemas/index.ts`
- Produces:
  - `MAX_MEMO_PARSE_CHARS = 2000`, `MAX_MEMO_CLAUSES = 30`
  - `MemoClauseItem`: `{ clause: string; occurredOn: string }`
  - `shiftIsoDate(baseIso: string, deltaDays: number): string`
  - `splitMemoTranscriptLines(rawText: string, todayIso: string): MemoClauseItem[]`
  - Updated `VoiceParseRequestSchema`: `{ transcript: z.string().trim().min(1).max(2000), categories?: ClientCategoryItem[], entryModule: VoiceEntryModule, today?: string (YYYY-MM-DD), simulateTimeout?: boolean }`

- [x] **Step 1: 编写 `packages/shared/tests/memo-parse.test.ts` 失败单测**

```ts
import { describe, expect, it } from 'vitest';
import { VoiceParseRequestSchema, splitMemoTranscriptLines } from '../src';

describe('Memo transcript line & date parser', () => {
  it('accepts up to 2000 chars and optional today in VoiceParseRequestSchema', () => {
    const ok = VoiceParseRequestSchema.safeParse({
      transcript: '早饭油条 2元\n'.repeat(120),
      entryModule: 'finance',
      today: '2026-12-05',
    });
    expect(ok.success).toBe(true);

    const tooLong = VoiceParseRequestSchema.safeParse({
      transcript: 'a'.repeat(2001),
      entryModule: 'finance',
    });
    expect(tooLong.success).toBe(false);
  });

  it('inherits standalone date headers and resolves cross-month relative dates without emitting empty date cards', () => {
    const memo = [
      '昨天',
      '超市买菜 45.8',
      '11.29',
      '打车回家 32元；夜宵烧烤 58元',
      '今天买了一根油条花了两块钱',
    ].join('\n');

    const res = splitMemoTranscriptLines(memo, '2026-12-01');
    expect(res).toEqual([
      { clause: '超市买菜 45.8', occurredOn: '2026-11-30' },
      { clause: '打车回家 32元', occurredOn: '2026-11-29' },
      { clause: '夜宵烧烤 58元', occurredOn: '2026-11-29' },
      { clause: '买了一根油条花了两块钱', occurredOn: '2026-12-01' },
    ]);
  });

  it('distinguishes list bullets (1. ), leading short dates (12.3 ), and trailing decimal amounts (12.5)', () => {
    const memo = [
      '1. 午饭 28元',
      '2、买菜 12.5',
      '12.3 早饭豆浆 4.5元',
      '2026/12/04 地铁通勤 6元',
    ].join('\n');

    const res = splitMemoTranscriptLines(memo, '2026-12-05');
    expect(res).toEqual([
      { clause: '午饭 28元', occurredOn: '2026-12-05' },
      { clause: '买菜 12.5', occurredOn: '2026-12-05' },
      { clause: '早饭豆浆 4.5元', occurredOn: '2026-12-03' },
      { clause: '地铁通勤 6元', occurredOn: '2026-12-04' },
    ]);
  });

  it('caps output clauses at 30 items', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `消费项${i + 1} 10元`).join('\n');
    expect(splitMemoTranscriptLines(lines, '2026-12-05')).toHaveLength(30);
  });
});
```

- [x] **Step 2: 运行单测确认失败**

Run: `pnpm --filter @liberty/shared test`
Expected: FAIL (`splitMemoTranscriptLines` is not exported / `VoiceParseRequestSchema` rejects > 500 chars)

- [x] **Step 3: 实现 `memo-parse.ts` 并更新 `schemas/index.ts` 与 `src/index.ts`**

在 `packages/shared/src/calculators/memo-parse.ts` 中使用 `Date.UTC` 实现 `shiftIsoDate` 与 `splitMemoTranscriptLines`：
1. 按换行切分并去除行首列表符号（`^(?:\d{1,2}[.)、]\s+|[-*•·]\s*)`）。
2. 识别整行纯日期头（`YYYY[-/年]MM[-/月]DD日?`、`MM月DD[日号]?`、独立行 `M.D`、或独立词 `今天`/`今日`/`昨天`/`昨日`/`前天`）：仅更新 `rollingDate`（其中无年份的 `M/D` 若大于 `todayIso` 月日跨度超过 30 天则取上一年，否则取当年），不生成子句。
3. 识别行首日期前缀（上述格式后紧跟空白或中文事项，且 `M.D` 仅在后跟空白与非数字字符时视为日期，绝不吞掉 `买菜 12.5` 末尾金额），更新该行日期并剥离前缀。
4. 行内按 `[，,；;。！!]+|然后(?=又?花|收到|打车|工资)|(?<=元|块钱)又(?=花|收到|打车)` 切分子句（先去掉千分位逗号 `(?<=\d),(?=\d{3}(?:\D|$))`），子句若自带行首相对/绝对日期则局部覆盖，最终截取前 `MAX_MEMO_CLAUSES`（`30`）条。
在 `packages/shared/src/schemas/index.ts` 将 `VoiceParseRequestSchema.transcript` 改为 `.max(2000)` 并增加 `today: IsoDateSchema.optional()`；在 `packages/shared/src/index.ts` 导出 `./calculators/memo-parse`。

- [x] **Step 4: 运行共享层测试并同步构建产物**

Run: `pnpm --filter @liberty/shared test && pnpm --filter @liberty/shared build`
Expected: PASS，且 `apps/miniprogram/miniprogram/shared/index.js` 与 `index.d.ts` 自动同步更新。

---

### Task 2: 后端智谱长文本拆卡、量词抗干扰与财务入口规则收敛 (`@liberty/api`)

**Files:**
- Modify: `apps/api/src/services/ai-classifier.ts`
- Modify: `apps/api/src/routes/mp/voice-ai.routes.ts:202-215`
- Test: `apps/api/tests/finance-text-parse.test.ts`

**Interfaces:**
- Consumes: `splitMemoTranscriptLines`, `MAX_MEMO_CLAUSES`, `VoiceParseRequestSchema` from `@liberty/shared`
- Produces:
  - `POST /api/v1/ai/voice-parse` 支持 `{ transcript (<=2000), today?, entryModule: 'finance', categories? }`，返回 `{ sanitizedTranscript, degraded, degradeReason, items, cards }`（当 `entryModule === 'finance'` 时，`cards` 仅含 `'expense' | 'income'`，长度 `<= 30`，每张卡含准确 `occurredOn` 与整型 `amountCents`）。

- [x] **Step 1: 编写 `apps/api/tests/finance-text-parse.test.ts` 失败集成测试**

```ts
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createPgliteAdapter } from '../src/db/pglite-adapter';
import { runAllMigrations } from '../src/db/migrator';

describe('Finance memo text paste AI & deterministic split-card pipeline', () => {
  let app: ReturnType<typeof createApp>;
  let authHeader: Record<string, string>;
  let accountId: string;

  beforeAll(async () => {
    const pg = new PGlite();
    const db = createPgliteAdapter(pg);
    await runAllMigrations(db);
    app = createApp(db);

    const loginRes = await app.request('/api/v1/auth/wechat-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devOpenid: 'oWxMemoPaste_U01' }),
    });
    const loginJson = (await loginRes.json()) as { accessToken: string };
    authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginJson.accessToken}`,
    };

    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '招商银行储蓄卡', accountType: 'debit_card', initialBalanceCents: 100_000 }),
    });
    accountId = ((await accRes.json()) as { id: string }).id;
  });

  it('parses "今天买了一根油条花了两块钱" into a single 200-cent dining expense card ignoring item quantity', async () => {
    const res = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '今天买了一根油条花了两块钱',
        entryModule: 'finance',
        today: '2026-12-05',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      cards: Array<{
        cardId: string;
        recordType: string;
        amountCents: number;
        categoryCode: string;
        subCategory: string;
        occurredOn: string;
        isComplete: boolean;
      }>;
    };
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({
      recordType: 'expense',
      amountCents: 200,
      categoryCode: 'dining',
      subCategory: '日常用餐',
      occurredOn: '2026-12-05',
      isComplete: true,
    });
  });

  it('parses multi-line cross-day memo notes (<2000 chars), strips PII, restricts finance entry to expense/income, and saves idempotently', async () => {
    const memo = [
      '12月1日',
      '1. 早餐两根油条一碗豆浆一共6块5',
      '2. 地铁通勤 4元',
      '昨天',
      '买水果 35.8元，手机号13812345678',
      '今天 收到月薪到账 12000元',
    ].join('\n');

    const res = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: memo,
        entryModule: 'finance',
        today: '2026-12-05',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      sanitizedTranscript: string;
      cards: Array<{
        cardId: string;
        recordType: 'expense' | 'income';
        title: string;
        amountCents: number;
        categoryCode: string;
        subCategory: string;
        occurredOn: string;
        isComplete: boolean;
      }>;
    };

    expect(body.sanitizedTranscript).not.toContain('13812345678');
    expect(body.cards).toHaveLength(4);
    expect(body.cards[0]).toMatchObject({ recordType: 'expense', amountCents: 650, categoryCode: 'dining', occurredOn: '2026-12-01' });
    expect(body.cards[1]).toMatchObject({ recordType: 'expense', amountCents: 400, categoryCode: 'transport', occurredOn: '2026-12-01' });
    expect(body.cards[2]).toMatchObject({ recordType: 'expense', amountCents: 3580, categoryCode: 'dining', occurredOn: '2026-12-04' });
    expect(body.cards[3]).toMatchObject({ recordType: 'income', amountCents: 1_200_000, categoryCode: 'salary', occurredOn: '2026-12-05' });

    // Confirm batch idempotent ledger recording with ai_text_<cardId>
    for (const c of body.cards) {
      const txRes = await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          idempotencyKey: `ai_text_${c.cardId}`,
          direction: c.recordType,
          amountCents: c.amountCents,
          categoryCode: c.categoryCode,
          subCategoryName: c.subCategory,
          occurredOn: c.occurredOn,
          accountId,
          title: c.title,
          source: 'manual',
        }),
      });
      expect(txRes.status).toBe(201);
    }
  });
});
```

- [x] **Step 2: 运行 API 集成测试确认失败**

Run: `pnpm --filter @liberty/api exec vitest run tests/finance-text-parse.test.ts`
Expected: FAIL（`12月1日` / `昨天` 独立行被拆成缺金额废卡、`occurredOn` 未继承且未采用 `body.today`、`"月薪"` 触发 `profile_draft` 而非 `income`）

- [x] **Step 3: 修改 `apps/api/src/routes/mp/voice-ai.routes.ts` 与 `apps/api/src/services/ai-classifier.ts`**

1. 在 `voice-ai.routes.ts` 的 `POST /ai/voice-parse` 中，将 `today` 设为 `body.today ?? new Date().toISOString().slice(0, 10)`。
2. 在 `ai-classifier.ts`：
   - `callZhipuFastJson` 增加可选参数 `maxTokens?: number`，请求体带上 `...(params.maxTokens ? { max_tokens: params.maxTokens } : {})`；在 `parseVoiceTranscriptToCards` 中传 `maxTokens: 2048`。
   - `extractAmountCentsFromClause` 增加对 `"一共"` / `"共"` / `"合计"` 紧邻裸数字（如 `"一共6.5"`）的匹配支持（保留既有块/元/角/分优先匹配）。
   - `buildHeuristicCards`：仅当 `params.entryModule !== 'finance'`（或无 `到账|入账|收到` 且确实是档案口吻）时才进入 `profile_draft` 分支（当 `entryModule === 'finance'` 时跳过 `profile_draft` 分支，确保只拆普通收支）；将原本的正则 `.split(...)` 替换为 `splitMemoTranscriptLines(text, params.today)`，将每条子句解析出的 `occurredOn` 写入对应 `VoiceDraftCard`。
   - `parseVoiceTranscriptToCards` 的智谱 LLM 分支：当 `entryModule === 'finance'` 时，Prompt 明确限定 `recordType` 仅取 `expense` 或 `income`（忽略纯日期分段行，把分段或行内日期换算为相对于 `${params.today}` 的 `YYYY-MM-DD` 填入 `occurredOn`，物品数量词如“一根/两碗”绝不计入金额），并在解析返回数组时过滤掉 `profile_draft`（或当 `entryModule === 'finance'` 强制归一为 `'expense' | 'income'`）且 `.slice(0, MAX_MEMO_CLAUSES)`。

- [x] **Step 4: 运行 API 全量测试验证通过**

Run: `pnpm --filter @liberty/api test`
Expected: PASS（新增 `finance-text-parse.test.ts` 与既有 `stage1/2/3-api.test.ts` 全部通过）

---

### Task 3: 小程序财务页「文本快记」内联面板、共用草稿映射与文档同步 (`@liberty/miniprogram` + `docs/`)

**Files:**
- Create: `apps/miniprogram/miniprogram/services/ai-draft-cards.ts`
- Modify: `apps/miniprogram/miniprogram/components/voice-drawer/index.ts`
- Modify: `apps/miniprogram/miniprogram/pages/finance/index.wxml`
- Modify: `apps/miniprogram/miniprogram/pages/finance/index.ts`
- Modify: `apps/miniprogram/miniprogram/pages/finance/index.wxss`
- Modify: `docs/FRONTEND.md`, `docs/product-specs/ai-voice-and-monthly-review.md`, `docs/product-specs/finance-ledger-and-advances.md`

**Interfaces:**
- Consumes: `POST /api/v1/ai/voice-parse` & `POST /api/v1/transactions` via `requestApi`, `yuanInputToCents` from `services/api.ts`, `getLocalTodayIso` from `services/local-date.ts`
- Produces:
  - `apps/miniprogram/miniprogram/services/ai-draft-cards.ts`:
    - `ClientCategoryPayloadItem`, `CategoryChoice`, `ServerFinanceDraftCard`, `FinanceTextDraftCard`
    - `buildClientCategoriesPayload(): ClientCategoryPayloadItem[]`
    - `loadCategoryNames(): Record<string, string>`
    - `loadCategoryChoices(): CategoryChoice[]`
    - `evaluateFinanceDraftCardComplete(card: FinanceTextDraftCard): boolean`
    - `mapServerCardsToFinanceDrafts(cards: ServerFinanceDraftCard[] | undefined, items: ServerParsedLedgerItem[] | undefined, today: string, defaultAccountIdx: number): FinanceTextDraftCard[]`

- [x] **Step 1: 创建 `apps/miniprogram/miniprogram/services/ai-draft-cards.ts` 并在 `voice-drawer/index.ts` 复用**

从 `voice-drawer/index.ts` 抽离 `buildClientCategoriesPayload`、`loadCategoryNames`、`loadCategoryChoices` 至 `services/ai-draft-cards.ts`（额外包含 `side_income` 副业收入子类以便收支完整选择），同时实现面向财务页内联文本快记的 `FinanceTextDraftCard`（含 `cardId`, `recordType: 'expense' | 'income'`, `title`, `amountYuan`, `categoryCode`, `subCategory`, `occurredOn`, `bonusPeriod`, `accountIdx`, `deductFromLumpSum`, `categoryNeedsConfirm`, `isComplete`, `reason`, `locked`）映射与完整性判定函数。在 `voice-drawer/index.ts` 的 `/ai/voice-parse` 请求体中同步补传 `today: today`。

- [x] **Step 2: 在 `pages/finance/index.{wxml,ts,wxss}` 实现语音横幅与正下方「文本快记」内联折叠卡片**

1. **WXML 顶部结构**（位于月份选择栏下方、`sub-tabs-scroll` 上方）：
   - **语音快记横幅卡**（`.quick-voice-card`）：左侧麦克风图标 + 标题「语音快记 · 语音收支拆卡」+ 副标题「智谱 ASR 优先 / 腾讯云热备 → AI 拆卡核对入账」，右侧「按住说 / 打开」胶囊按钮触发 `onOpenVoice`。
   - **文本快记折叠卡**（`.quick-text-card`，紧接语音快记正下方）：
     - 头部栏（`bindtap="onToggleTextPastePanel"`）：标题「文本快记 · 备忘录粘贴拆卡」、副标题「粘贴多条日常账单或单句，智谱 AI 自动分类拆卡」，右侧状态按钮（收起态显示 `粘贴识别 ▾` 或待确认徽章，展开态显示 `收起 ▲`）。
     - 展开区（`wx:if="{{textPasteExpanded}}"`）：
       - 顶部工具行：左侧「默认账户」`<picker range="{{accounts}}" range-key="name" value="{{textPasteDefaultAccIdx}}" bindchange="onTextPasteDefaultAccChange">`，右侧 `读取剪贴板`（`onPasteFromClipboard` 调用 `wx.getClipboardData`）与 `清空`（`onClearTextPasteInput`）。
       - 原生 `<textarea>`（`maxlength="2000"`, `auto-height`, `value="{{textPasteInput}}"`, `bindinput="onTextPasteInput"`）+ 右下角 `.tabular-num` 字数提示 `{{textPasteInput.length}} / 2000`。
       - 操作按钮 `onParseTextPaste`：`{{parsingTextPaste ? '智谱 AI 识别拆卡中…' : '智谱 AI 识别拆卡'}}`。
       - 提示条 `wx:if="{{textPasteNotice}}"`。
       - 待确认卡片列表 `wx:if="{{textPasteCards.length > 0}}"`：每张卡支持切换收支分类（`onTextCardCategoryPick`）、编辑说明与金额（`onTextCardFieldInput`）、选择发生日期 `<picker mode="date">`（`onTextCardDateChange`）、切换该卡入账账户 `<picker>`（`onTextCardAccountChange`）、当 `hasActiveLumpSum && item.recordType === 'expense' && item.occurredOnMonth === selectedMonth && !item.locked` 时勾选「冲减当月补录余款」（`onToggleTextCardLumpSum`）、单卡 `删除`（`onDeleteTextCard`）与 `确认入账`（`onConfirmSingleTextCard`）。
       - 列表底部操作栏：`一键确认全部完整卡片`（`onConfirmAllTextCards`，幂等键 `ai_text_${card.cardId}`，`source: 'manual'`，保存成功后调用 `this.onReloadAll()`）与 `清除已保存卡片`（`onClearSavedTextCards`）。
2. **WXSS 样式**：严格采用暖米纸 `#fcfbf8`、松绿淡底 `#e4f0eb`、主色 `#175c45`、边框 `#dfdcd2`，金额/日期/字数带 `.tabular-num`，过渡仅指定 `background-color` / `border-color`（严禁 `transition: all`）。

- [x] **Step 3: 同步更新产品与前端规格文档**

更新 `docs/FRONTEND.md`、`docs/product-specs/ai-voice-and-monthly-review.md` 与 `docs/product-specs/finance-ledger-and-advances.md`，记录财务中心语音快记下方的备忘录文本粘贴拆卡能力（`2000` 字上限、跨天日期提取、仅拆普通收支、核对后幂等入账）。

- [x] **Step 4: 执行全仓门禁命令验证零违规全绿**

Run: `pnpm harness:check && pnpm test && pnpm typecheck && pnpm build`
Expected: 全部退出码 `0`（Harness 0 违规、共享层单测全过、API PGlite 集成测试全过、小程序与后台 TypeScript 严格检查及生产构建全过）。

---

## 4. 验收算例映射（Acceptance Cases）

| 编号 | 输入文本与上下文 | 期望拆卡输出与入账行为 |
| --- | --- | --- |
| `TP-01` | `today='2026-12-05'`，粘贴 `"今天买了一根油条花了两块钱"` | 产出 1 张完整卡：`expense` · `dining`（餐饮）· `日常用餐` · `amountCents=200`（`¥2.00`）· `occurredOn='2026-12-05'`，“一根”不干扰金额 |
| `TP-02` | `today='2026-12-05'`，粘贴多行备忘录含 `"12月1日\n1. 早餐两根油条一碗豆浆一共6块5\n昨天\n买水果 35.8元\n今天 收到月薪到账 12000元"` | 独立日期行不产出废卡；产出 3 张支出卡（`2026-12-01` `¥6.50`、`2026-12-04` `¥35.80` 等）+ 1 张收入卡（`2026-12-05` `¥12,000.00` `salary`） |
| `TP-03` | 文本含手机号 `13812345678` 或模拟智谱超时 `simulateTimeout=true` | 外发与回显文本手机号被脱敏为 `[已脱敏手机号]`；超时自动回退草稿卡，原文不丢失 |
| `TP-04` | 列表含 2 张完整卡 + 1 张缺金额卡，点击「一键确认全部完整卡片」并重复点击 | 2 张完整卡凭 `ai_text_<cardId>` 仅入账一次并锁定，1 张缺金额卡留在列表待补齐 |

## 5. 关键决策日志（Decision Log）

- **2026-12-05**：选择财务中心顶部内联可折叠面板而非复用 `fixed` 半屏语音抽屉，避免小程序原生 `<textarea>` 在 `fixed` 容器中软键盘顶起错位，并提升 10+ 条备忘录卡片的滚动核对视野。
- **2026-12-05**：跨天日期分段与序号剥离逻辑下沉至 `@liberty/shared` 纯函数 `splitMemoTranscriptLines`，使本地规则兜底与单测可直接验证月初跨月回推及 `1. ` 序号 / `12.3` 日期 / `12.5` 金额消歧。
- **2026-12-05**：入账复用 `POST /api/v1/transactions`（`source: 'manual'`，幂等键 `ai_text_<cardId>`），保持 50 张 RLS 表结构零破坏与三数据库引擎兼容。

## 6. 验证证据（Verification Evidence）

- 2026-12-06 实跑通过全仓门禁：`pnpm harness:check && pnpm test && pnpm typecheck && pnpm build`（退出码 `0`）。
  - `harness:check`：17 个核心文档、39 个 Markdown 文件（0 死链/锚点异常）、50 张 RLS 表（0 Schema 漂移）、包边界与无 `transition: all` 全绿。
  - `@liberty/shared`：4 个单测文件共 **32 项单测全过**（含 `memo-parse.test.ts` 7 项跨天日期、序号消歧、逗号备注折叠、星期冒号头及日历合法性校验）。
  - `@liberty/api`：4 个 PGlite 集成测试套件共 **24 项测试全过**（含 `finance-text-parse.test.ts` 覆盖“今天买了一根油条花了两块钱” `200` 分、跨天多行备忘录、PII 脱敏、超长标题 120 字截断、智谱 `max_tokens=2048` / 30 卡收敛、非法日历日期兜底、智谱超时降级及 `ai_text_<cardId>` 幂等入账）。
  - 独立 Senior Code Reviewer 全量审阅后完成 4 项边界加固（补录余款归零后取消卡片冲减勾选、分类 `<picker value>` 回显、标题 120 字截断、口语 `块五` 逗号后置备注及星期冒号日期头修复）。
