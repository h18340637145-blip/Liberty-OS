import { randomUUID } from 'node:crypto';
import {
  MAX_MEMO_CLAUSES,
  isValidIsoDate,
  shiftIsoDate,
  splitMemoTranscriptLines,
} from '@liberty/shared';
import type { ClientCategoryItem, ParsedVoiceLedgerItem } from '@liberty/shared';
import type { DbAdapter } from '../db/client';
import { sanitizeTextForAi } from '../utils/sanitize';

const DEFAULT_ZHIPU_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4';

export interface ClassificationAdvice {
  status: 'clear' | 'ambiguous' | 'conflict';
  suggestedCategoryCode: string;
  suggestedSubCategory: string;
  bucketCode: string;
  reason: string;
  degraded: boolean;
}

export interface ProfileVoiceDraft {
  displayName?: string;
  roleTitle?: string;
  netSalaryCents?: number | null;
  salaryEffectiveMonth?: string | null;
}

export interface Stage2VoiceDraftPayload {
  goalLevel?: 'five_year' | 'annual' | 'quarterly' | 'monthly';
  goalTargetCents?: number | null;
  simulatorYears?: number;
  simulatorMonthlySalaryCents?: number | null;
  simulatorUnemployedMonths?: number;
  familyEntryKind?: 'joint_bill' | 'internal_transfer' | 'wish';
  aiQuestion?: string;
  durationMinutes?: number;
  sleepHours?: number | null;
  exerciseMinutes?: number;
  triggerDate?: string;
}

export interface VoiceDraftCard {
  cardId: string;
  targetModule: 'finance' | 'plan' | 'goals' | 'simulator' | 'family' | 'ai' | 'career' | 'health' | 'notifications';
  recordType:
    | 'expense'
    | 'income'
    | 'profile_draft'
    | 'goal_draft'
    | 'simulator_draft'
    | 'family_draft'
    | 'ai_question'
    | 'career_draft'
    | 'health_draft'
    | 'reminder_draft';
  title: string;
  amountCents: number | null;
  categoryCode: string;
  subCategory: string;
  occurredOn: string;
  bonusPeriod?: string | null;
  profileDraft?: ProfileVoiceDraft | null;
  stage2Draft?: Stage2VoiceDraftPayload | null;
  categoryNeedsConfirm?: boolean;
  isComplete: boolean;
  missingFields: string[];
  reason: string;
}

interface RuleRow extends Record<string, unknown> {
  id: string;
  rule_kind: 'conflict' | 'clear' | 'ambiguous';
  keywords: string[] | string;
  target_category_code: string;
  target_sub_category: string;
  reason: string;
}

interface RuntimeConfigRow extends Record<string, unknown> {
  fast_model: string;
  pro_model: string;
  timeout_ms: number;
  emergency_fallback: boolean;
  daily_user_quota: number;
}

interface CategoryRow extends Record<string, unknown> {
  code: string;
  name: string;
  bucket_code: string;
  sub_categories: string[] | string;
  optional_scene_code: string | null;
  is_active: boolean;
}

interface ZhipuChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

function parseStringArray(raw: string[] | string): string[] {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const startIdx = cleaned.indexOf('{');
    const endIdx = cleaned.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      try {
        return JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callZhipuFastJson(params: {
  model: string;
  timeoutMs: number;
  maxTokens?: number;
  systemPrompt: string;
  userPrompt: string;
}): Promise<{ data: Record<string, unknown>; inputTokens: number; outputTokens: number } | null> {
  const apiKey = process.env.ZHIPU_API_KEY?.trim();
  if (!apiKey) return null;

  const baseUrl = (process.env.ZHIPU_BASE_URL?.trim() || DEFAULT_ZHIPU_BASE_URL).replace(/\/+$/, '');
  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: params.model.toLowerCase(),
      temperature: 0.1,
      ...(params.maxTokens ? { max_tokens: params.maxTokens } : {}),
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(Math.max(1500, params.timeoutMs)),
  });

  if (!resp.ok) {
    throw new Error(`ZHIPU_HTTP_${resp.status}`);
  }

  const body = (await resp.json()) as ZhipuChatCompletionResponse;
  const content = body.choices?.[0]?.message?.content ?? '';
  const parsed = extractJsonObject(content);
  if (!parsed) {
    throw new Error('ZHIPU_INVALID_JSON');
  }

  return {
    data: parsed,
    inputTokens: Number(body.usage?.prompt_tokens ?? 120),
    outputTokens: Number(body.usage?.completion_tokens ?? 85),
  };
}

function heuristicClassify(sanitizedText: string): {
  status: 'clear' | 'ambiguous';
  cat: string;
  sub: string;
  reason: string;
} {
  if (
    /午饭|午餐|吃饭|晚餐|早餐|早饭|早点|晚饭|夜宵|宵夜|外卖|餐厅|食堂|买菜|盒马|生鲜|水果|聚餐|咖啡|奶茶|饮料|油条|豆浆|包子|馒头|煎饼|鸡蛋|面包|牛奶|面条|米粉|米线|螺蛳粉|馄饨|饺子|水饺|汉堡|披萨|炸鸡|烧烤|火锅|麻辣烫|快餐|便当|盖饭|炒饭|粥|小吃|甜品|糕点/.test(
      sanitizedText
    )
  ) {
    return {
      status: 'clear',
      cat: 'dining',
      sub: /买菜|盒马|生鲜|水果/.test(sanitizedText) ? '食材' : /聚餐/.test(sanitizedText) ? '聚餐' : '日常用餐',
      reason: '识别为日常餐饮食材开销，归入「餐饮」',
    };
  }
  if (/房租|水电|燃气|物业/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'housing',
      sub: /房租/.test(sanitizedText) ? '房租' : /物业/.test(sanitizedText) ? '物业' : '水电燃气',
      reason: '识别为居住固定开销，归入「居住」',
    };
  }
  if (/地铁|公交|打车|滴滴|网约车|加油|停车/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'transport',
      sub: /打车|滴滴|网约车/.test(sanitizedText) ? '打车' : /加油|停车/.test(sanitizedText) ? '用车' : '公共交通',
      reason: '识别为通勤出行支出，归入「交通」',
    };
  }
  if (/回家|探亲|春运/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'homecoming',
      sub: '往返交通',
      reason: '识别为返乡探亲出行，归入「回家探亲」',
    };
  }
  if (/旅游|酒店|民宿|门票/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'travel',
      sub: /酒店|民宿/.test(sanitizedText) ? '住宿' : /门票/.test(sanitizedText) ? '游玩' : '交通',
      reason: '识别为旅行休闲支出，归入「旅行」',
    };
  }
  if (/游戏|Steam|充值/i.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'lifestyle',
      sub: '游戏',
      reason: '游戏购买与充值归入独立子类「生活与娱乐 → 游戏」',
    };
  }
  if (/衣服|鞋|裤|外套|美妆|护肤/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'lifestyle',
      sub: /美妆|护肤/.test(sanitizedText) ? '美妆' : '衣鞋',
      reason: '识别为日常穿戴护理消费，归入「生活与娱乐」',
    };
  }
  if (/GPT|Gemini|Claude|云服务器|域名|SaaS/i.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'startup',
      sub: /域名/.test(sanitizedText) ? '域名' : /服务器/.test(sanitizedText) ? '服务器' : 'SaaS 与工具',
      reason: '创业与开发工具订阅归入「个人创业」',
    };
  }
  if (/课程|买书|买资料|学习资料|技术专栏|英语课|培训|学习/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'learning',
      sub: /买书|买资料|学习资料|技术专栏/.test(sanitizedText) ? '学习工具' : '课程',
      reason: '识别为技能进阶投入，归入「个人提升」',
    };
  }
  if (/保险|保费|医疗险|重疾险|意外险|宠物险|车险/.test(sanitizedText) && !/保险柜|保险箱/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'insurance',
      sub: /父母|爸妈|长辈/.test(sanitizedText) ? '长辈' : '本人',
      reason: '识别为保险保费，归入「保险」（按全年滚存额度考核）',
    };
  }
  if (/挂号|门诊|体检|医院/.test(sanitizedText)) {
    return {
      status: 'clear',
      cat: 'medical',
      sub: '门诊检查',
      reason: '识别为医疗检查支出，归入「医疗」',
    };
  }
  return {
    status: 'clear',
    cat: 'lifestyle',
    sub: '兴趣体验',
    reason: '已按脱敏消费说明预填建议分类，入账前可核对修改',
  };
}

// 只在金额附近转换中文数词，保留日期、事项名称和转写原文。
function spokenNumber(value: string): number {
  const digits = '零一二三四五六七八九';
  let total = 0;
  let section = 0;
  let current = 0;
  for (const char of value.replace(/两/g, '二')) {
    const digit = digits.indexOf(char);
    if (digit >= 0) current = current * 10 + digit;
    else if (char === '万') {
      total += (section + current) * 10000;
      section = current = 0;
    } else {
      const unit = char === '千' ? 1000 : char === '百' ? 100 : 10;
      section += (current || 1) * unit;
      current = 0;
    }
  }
  return total + section + current;
}

// 备忘录常见“事项-金额 / 事项：金额 / 事项 金额 / 事项金额”尾随写法；字母紧贴数字（如 GPT4、Q4）不视为金额。
const TRAILING_AMOUNT_RE =
  /(?<![A-Za-z0-9._])(?:[-－—–~～:：=＝|/，,]\s*)?[¥￥]?\s*[+\-−]?\s*(\d+(?:\.\d{1,2})?)\s*(?:rmb|RMB|CNY)?\s*$/;

// 紧连的字母型号或版本号（如 GPT-4、A-123）无显式金额时留给用户确认。
const TRAILING_IDENTIFIER_RE = /\b[A-Za-z][A-Za-z0-9._-]*[-‐‑]\d+(?:\.\d+)?\s*$/;

function matchTrailingAmount(text: string): { cents: number; index: number } | null {
  if (TRAILING_IDENTIFIER_RE.test(text)) return null;
  const m = TRAILING_AMOUNT_RE.exec(text);
  if (!m?.[1]) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  return { cents: Math.round(val * 100), index: m.index };
}

const AMOUNT_PREDICATE_TAIL_RE = /(?:花了?|花费了?|共计|一共|合计|总计|共|付了?|支付了?|消费了?|用了?)$/;
const TITLE_EDGE_SEPARATOR_RE = /^[\s\-－—–~～:：=＝|/，,、]+|[\s\-－—–~～:：=＝|/，,、]+$/g;

/**
 * 从卡片标题中剥离已被识别为金额的尾随/前置金额片段，例如：
 * "猫保险-20" → "猫保险"、"地铁通勤 4元" → "地铁通勤"、"￥20 猫砂" → "猫砂"。
 * 仅当剥离片段数值与 amountCents 一致时才剥离，避免误删事项名称中的数字。
 */
export function stripAmountFromTitle(title: string, amountCents: number | null): string {
  const original = title.trim();
  if (!original || amountCents === null || amountCents <= 0) return original;
  let next = original;

  const unitTail = next.match(/[¥￥]?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块钱|块)\s*$/);
  const trailing = unitTail ? null : matchTrailingAmount(next);
  if (unitTail?.[1] && unitTail.index !== undefined && Math.round(Number(unitTail[1]) * 100) === amountCents) {
    next = next.slice(0, unitTail.index);
  } else if (trailing && trailing.cents === amountCents) {
    next = next.slice(0, trailing.index);
  } else {
    const lead = next.match(/^[¥￥]\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块钱|块)?/);
    if (lead?.[1] && Math.round(Number(lead[1]) * 100) === amountCents) {
      next = next.slice(lead[0].length);
    }
  }

  next = next.replace(TITLE_EDGE_SEPARATOR_RE, '');
  const withoutPredicate = next.replace(AMOUNT_PREDICATE_TAIL_RE, '').replace(TITLE_EDGE_SEPARATOR_RE, '');
  if (withoutPredicate) next = withoutPredicate;
  return next || original;
}

export function extractAmountCentsFromClause(clause: string): number | null {
  clause = clause
    .replace(/([零一二两三四五六七八九十百千万]+)(?:点([零一二三四五六七八九]{1,2}))?(?=元|块|角|毛|分)/g,
      (_, whole: string, fraction?: string) => String(spokenNumber(whole)) +
        (fraction ? '.' + [...fraction].map(spokenNumber).join('') : ''))
    .replace(/([块元])([一二三四五六七八九])(?=$|钱|[毛角分]|然后|又|[，,；;。！!\s）)])/g,
      (_, unit: string, digit: string) => unit + spokenNumber(digit));
  const fractional = clause.match(/(\d+)\s*[块元]\s*(?:(\d)\s*[毛角]\s*)?(\d)\s*分/);
  if (fractional) return Number(fractional[1]) * 100 + Number(fractional[2] || 0) * 10 + Number(fractional[3]);
  const wanMatch = clause.match(/(\d+(?:\.\d{1,2})?)\s*万/);
  if (wanMatch?.[1]) {
    return Math.round(Number(wanMatch[1]) * 1_000_000);
  }
  const kuaiJiaoMatch = clause.match(/(\d+)\s*(?:块|元)\s*([1-9])(?!\d)/);
  if (kuaiJiaoMatch?.[1] && kuaiJiaoMatch[2]) {
    return Number(kuaiJiaoMatch[1]) * 100 + Number(kuaiJiaoMatch[2]) * 10;
  }
  const unitMatch = clause.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块|块钱)/);
  if (unitMatch?.[1]) {
    return Math.round(Number(unitMatch[1]) * 100);
  }
  // Currency-symbol amount anywhere e.g. "猫粮 ¥59.9" / "￥20 猫砂"
  const symbolMatch = clause.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)(?![\d.])/);
  if (symbolMatch?.[1]) {
    const val = Number(symbolMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 100);
  }
  // Check the original clause before date removal or the legacy bare-number fallback.
  if (TRAILING_IDENTIFIER_RE.test(clause)) return null;
  // Exclude dates/months/hours before bare-number matching
  const stripped = clause
    .replace(/\d{4}[-/年]\d{1,2}(?:[-/月]\d{1,2}日?)?/g, ' ')
    .replace(/\d{1,2}\s*(?:月|日|号|小时|分钟|周|年|季度)/g, ' ');
  // Trailing amount after memo separators e.g. "猫保险-20" / "猫保险：20" / "午饭25" / "买药 60"
  const trailing = matchTrailingAmount(stripped);
  if (trailing) return trailing.cents;
  const bareMatch = stripped.match(
    /(?:花了?|支出|收入|收到|发了|工资|月薪|续费|消费|一共|共|合计|共计|总计|付了?|消费了?|用了?|\s)(\d+(?:\.\d{1,2})?)(?!\d)/
  );
  if (bareMatch?.[1]) {
    const val = Number(bareMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 100);
  }
  return null;
}

export async function classifyExpenseWithRules(
  db: DbAdapter,
  params: {
    userId: string | null;
    title: string;
    note?: string;
    selectedCategoryCode?: string;
  }
): Promise<ClassificationAdvice> {
  const start = Date.now();
  const combinedRaw = `${params.title} ${params.note ?? ''}`.trim();
  const { sanitizedText, hits } = sanitizeTextForAi(combinedRaw);

  const [cfgRows, ruleRows, catRows] = await Promise.all([
    db.query<RuntimeConfigRow>(
      'SELECT fast_model, pro_model, timeout_ms, emergency_fallback, daily_user_quota FROM public.ai_runtime_configs WHERE id = $1',
      ['global']
    ),
    db.query<RuleRow>(
      'SELECT id, rule_kind, keywords, target_category_code, target_sub_category, reason FROM public.ai_classification_rules WHERE enabled = TRUE ORDER BY id'
    ),
    db.query<CategoryRow>(
      'SELECT code, name, bucket_code, sub_categories, optional_scene_code, is_active FROM public.category_dicts WHERE is_active = TRUE'
    ),
  ]);

  const cfg = cfgRows[0] ?? {
    fast_model: process.env.ZHIPU_FAST_MODEL?.trim() || 'glm-4-flash',
    pro_model: process.env.ZHIPU_PRO_MODEL?.trim() || 'glm-4-plus',
    timeout_ms: 6000,
    emergency_fallback: false,
    daily_user_quota: 100,
  };
  const catMap = new Map(catRows.map((c) => [c.code, c]));

  if (cfg.emergency_fallback) {
    await logAiUsage(db, {
      userId: params.userId,
      taskType: '实时分类/纠错',
      modelName: cfg.fast_model,
      latencyMs: Date.now() - start,
      status: 'timeout_degraded',
      degradeReason: '后台已开启全局紧急降级开关，切换手动选择',
      sanitizedHits: hits,
    });
    const fallbackCat = params.selectedCategoryCode ?? 'lifestyle';
    return {
      status: 'ambiguous',
      suggestedCategoryCode: fallbackCat,
      suggestedSubCategory: '日常消费',
      bucketCode: catMap.get(fallbackCat)?.bucket_code ?? 'flexible',
      reason: 'AI 服务当前处于降级保护模式，请手动核对并选择分类',
      degraded: true,
    };
  }

  // 1. Admin-configured deterministic rules (conflict / ambiguous / clear)
  for (const rule of ruleRows) {
    const kws = parseStringArray(rule.keywords);
    if (kws.some((kw) => kw.length > 0 && sanitizedText.includes(kw))) {
      const targetBucket = catMap.get(rule.target_category_code)?.bucket_code ?? 'essential';
      if (rule.rule_kind === 'conflict') {
        const hasConflict = Boolean(
          params.selectedCategoryCode && params.selectedCategoryCode !== rule.target_category_code
        );
        await logAiUsage(db, {
          userId: params.userId,
          taskType: '实时分类/纠错',
          modelName: cfg.fast_model,
          latencyMs: Date.now() - start,
          status: 'success',
          degradeReason: null,
          sanitizedHits: hits,
        });
        return {
          status: hasConflict ? 'conflict' : 'clear',
          suggestedCategoryCode: rule.target_category_code,
          suggestedSubCategory: rule.target_sub_category,
          bucketCode: targetBucket,
          reason: rule.reason,
          degraded: false,
        };
      }

      await logAiUsage(db, {
        userId: params.userId,
        taskType: '实时分类/纠错',
        modelName: cfg.fast_model,
        latencyMs: Date.now() - start,
        status: 'success',
        degradeReason: null,
        sanitizedHits: hits,
      });
      return {
        status: rule.rule_kind,
        suggestedCategoryCode: rule.target_category_code,
        suggestedSubCategory: rule.target_sub_category,
        bucketCode: targetBucket,
        reason: rule.reason,
        degraded: false,
      };
    }
  }

  // 2. Call Zhipu AI fast model (e.g. glm-4-flash) when ZHIPU_API_KEY is configured
  const allowedExpenseCats = catRows.filter((c) => c.code !== 'cat');
  if (process.env.ZHIPU_API_KEY?.trim() && allowedExpenseCats.length > 0) {
    const dictDesc = allowedExpenseCats
      .map((c) => `${c.code}(${c.name}): [${parseStringArray(c.sub_categories).join(', ')}]`)
      .join('; ');
    try {
      const llm = await callZhipuFastJson({
        model: cfg.fast_model,
        timeoutMs: Number(cfg.timeout_ms || 6000),
        systemPrompt: `你是个人记账分类助手。只能从以下主分类与子类中选择：${dictDesc}。返回严格JSON：{"status":"clear"|"ambiguous"|"conflict","categoryCode":"...","subCategory":"...","reason":"简短中文依据"}。若用户已选分类与消费明显冲突则status为"conflict"；若信息模糊需澄清则status为"ambiguous"。`,
        userPrompt: `脱敏消费描述：${sanitizedText}；用户当前已选主分类：${params.selectedCategoryCode || '未选'}`,
      });
      if (llm) {
        const rawCode = String(llm.data.categoryCode ?? '');
        const matchedCat = catMap.get(rawCode);
        if (matchedCat) {
          const subs = parseStringArray(matchedCat.sub_categories);
          const rawSub = String(llm.data.subCategory ?? '');
          const finalSub = subs.includes(rawSub) ? rawSub : (subs[0] ?? '日常消费');
          const rawStatus = String(llm.data.status ?? 'clear');
          const status: 'clear' | 'ambiguous' | 'conflict' =
            rawStatus === 'conflict' || rawStatus === 'ambiguous' ? rawStatus : 'clear';

          await logAiUsage(db, {
            userId: params.userId,
            taskType: '实时分类/纠错',
            modelName: cfg.fast_model,
            latencyMs: Date.now() - start,
            status: 'success',
            degradeReason: null,
            sanitizedHits: hits,
            inputTokens: llm.inputTokens,
            outputTokens: llm.outputTokens,
          });
          return {
            status,
            suggestedCategoryCode: matchedCat.code,
            suggestedSubCategory: finalSub,
            bucketCode: matchedCat.bucket_code,
            reason: String(llm.data.reason || '智谱 AI 智能推荐分类'),
            degraded: false,
          };
        }
      }
    } catch {
      const fallback = heuristicClassify(sanitizedText);
      await logAiUsage(db, {
        userId: params.userId,
        taskType: '实时分类/纠错',
        modelName: cfg.fast_model,
        latencyMs: Date.now() - start,
        status: 'timeout_degraded',
        degradeReason: '智谱模型响应超时或波动，已平滑回退本地规则预填',
        sanitizedHits: hits,
      });
      return {
        status: fallback.status,
        suggestedCategoryCode: fallback.cat,
        suggestedSubCategory: fallback.sub,
        bucketCode: catMap.get(fallback.cat)?.bucket_code ?? 'flexible',
        reason: fallback.reason,
        degraded: true,
      };
    }
  }

  // 3. Deterministic local heuristics
  const heur = heuristicClassify(sanitizedText);
  await logAiUsage(db, {
    userId: params.userId,
    taskType: '实时分类/纠错',
    modelName: cfg.fast_model,
    latencyMs: Date.now() - start,
    status: 'success',
    degradeReason: null,
    sanitizedHits: hits,
  });

  return {
    status: heur.status,
    suggestedCategoryCode: heur.cat,
    suggestedSubCategory: heur.sub,
    bucketCode: catMap.get(heur.cat)?.bucket_code ?? 'flexible',
    reason: heur.reason,
    degraded: false,
  };
}

function splitNonLedgerModuleLines(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^(?:\d{1,2}(?:\.\s+|[)）、]\s*)|[-*•·]\s*)/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, MAX_MEMO_CLAUSES);
  return lines.length > 0 ? lines : [text.trim()].filter((s) => s.length > 0);
}

function buildHeuristicCards(params: {
  sanitizedText: string;
  today: string;
  entryModule: string;
  ruleRows: RuleRow[];
}): VoiceDraftCard[] {
  const text = params.sanitizedText;
  const currentYear = params.today.slice(0, 4);

  // Stage 2 & Stage 3 module-specific voice/text draft cards (PRD §3, §5, §6, §7, §8, §9, §10)
  if (params.entryModule === 'goals') {
    return splitNonLedgerModuleLines(text).map((line) => {
      const amtCents = extractAmountCentsFromClause(line);
      const level: 'five_year' | 'annual' | 'quarterly' | 'monthly' = /五年/.test(line)
        ? 'five_year'
        : /季度|Q[1-4]/i.test(line)
          ? 'quarterly'
          : /本月|月度|\d{1,2}月/.test(line)
            ? 'monthly'
            : 'annual';
      return {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'goals',
        recordType: 'goal_draft',
        title: line.slice(0, 120),
        amountCents: amtCents,
        categoryCode: 'goal',
        subCategory:
          level === 'five_year'
            ? '五年目标'
            : level === 'annual'
              ? '年度目标'
              : level === 'quarterly'
                ? '季度目标'
                : '月度目标',
        occurredOn: params.today,
        stage2Draft: { goalLevel: level, goalTargetCents: amtCents },
        isComplete: line.trim().length > 0,
        missingFields: [],
        reason: '人生规划目标草稿，确认后填入目标表单',
      };
    });
  }

  if (params.entryModule === 'simulator') {
    const amtCents = extractAmountCentsFromClause(text);
    const yearsMatch = text.match(/(\d{1,3})\s*年/);
    const unempMatch = text.match(/(?:失业|空窗|停薪)\s*(\d{1,2})\s*个?月/);
    return [
      {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'simulator',
        recordType: 'simulator_draft',
        title: text.slice(0, 120),
        amountCents: amtCents,
        categoryCode: 'simulator',
        subCategory: '沙盒推演假设',
        occurredOn: params.today,
        stage2Draft: {
          simulatorYears: yearsMatch?.[1] ? Math.min(10, Math.max(1, Number(yearsMatch[1]))) : 5,
          simulatorMonthlySalaryCents: amtCents,
          simulatorUnemployedMonths: unempMatch?.[1] ? Math.min(24, Number(unempMatch[1])) : 0,
        },
        isComplete: true,
        missingFields: [],
        reason: '未来人生模拟器假设参数草稿（只读沙盒，不改真实账本）',
      },
    ];
  }

  if (params.entryModule === 'family') {
    return splitNonLedgerModuleLines(text).map((line) => {
      const amtCents = extractAmountCentsFromClause(line);
      const isTransfer = /转给|分摊给|还给|转账/.test(line);
      const isWish = /心愿|想去|一起买|计划去|待沟通|共识/.test(line) && !amtCents;
      const h = heuristicClassify(line);
      return {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'family',
        recordType: 'family_draft',
        title: stripAmountFromTitle(line, amtCents).slice(0, 120),
        amountCents: amtCents,
        categoryCode: h.cat,
        subCategory: h.sub,
        occurredOn: params.today,
        stage2Draft: {
          familyEntryKind: isWish ? 'wish' : isTransfer ? 'internal_transfer' : 'joint_bill',
        },
        isComplete: isWish ? true : Boolean(amtCents && amtCents > 0),
        missingFields: !isWish && !amtCents ? ['amountCents'] : [],
        reason: isWish
          ? '识别为家庭心愿草稿（默认仅自己可见，可手动开启分享）'
          : isTransfer
            ? '识别为伴侣间内部转账草稿（发起后需收款方确认入账）'
            : '识别为家庭共同账单草稿',
      };
    });
  }

  if (params.entryModule === 'ai') {
    return [
      {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'ai',
        recordType: 'ai_question',
        title: text.slice(0, 120),
        amountCents: null,
        categoryCode: 'ai_review',
        subCategory: '复盘提问',
        occurredOn: params.today,
        stage2Draft: { aiQuestion: text.slice(0, 200) },
        isComplete: true,
        missingFields: [],
        reason: 'Liberty AI 月度复盘提问草稿，确认后填入复盘顾问提问框',
      },
    ];
  }

  if (params.entryModule === 'career') {
    return splitNonLedgerModuleLines(text).map((line) => {
      const hourMatch = line.match(/(\d+(?:\.\d+)?)\s*(?:个?小时|h|hr)/i);
      const minMatch = line.match(/(\d+)\s*分钟/);
      const mins = hourMatch?.[1]
        ? Math.round(Number(hourMatch[1]) * 60)
        : minMatch?.[1]
          ? Number(minMatch[1])
          : 60;
      return {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'career',
        recordType: 'career_draft',
        title: line.slice(0, 120),
        amountCents: null,
        categoryCode: 'career',
        subCategory: '项目与学习工时',
        occurredOn: params.today,
        stage2Draft: { durationMinutes: Math.min(1440, Math.max(15, mins)) },
        isComplete: line.trim().length > 0,
        missingFields: [],
        reason: `识别为职业学习或项目投入草稿（约 ${Math.round((mins / 60) * 10) / 10} 小时），确认后填入表单`,
      };
    });
  }

  if (params.entryModule === 'health') {
    const sleepMatch = text.match(/(?:睡了?|睡眠)\s*(\d+(?:\.\d+)?)\s*(?:个?小时|h)?/i);
    const exMinMatch = text.match(/(?:运动|跑步|健身|游泳|骑行)[^\d]{0,6}(\d+)\s*分钟/);
    const sleepHours = sleepMatch?.[1] ? Math.min(24, Math.max(0, Number(sleepMatch[1]))) : null;
    const exerciseMinutes = exMinMatch?.[1] ? Math.min(600, Math.max(0, Number(exMinMatch[1]))) : 0;
    return [
      {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'health',
        recordType: 'health_draft',
        title: text.slice(0, 120),
        amountCents: null,
        categoryCode: 'health',
        subCategory: '睡眠与运动快记',
        occurredOn: params.today,
        stage2Draft: { sleepHours, exerciseMinutes },
        isComplete: text.trim().length > 0,
        missingFields: [],
        reason: '识别为每日健康与作息草稿，确认后填入当日健康日志',
      },
    ];
  }

  if (params.entryModule === 'notifications') {
    return splitNonLedgerModuleLines(text).map((line) => {
      const dateMatch = line.match(/(\d{4}-\d{2}-\d{2})/);
      const triggerDate =
        dateMatch?.[1] && isValidIsoDate(dateMatch[1])
          ? dateMatch[1]
          : /明天|明日/.test(line)
            ? shiftIsoDate(params.today, 1)
            : /后天/.test(line)
              ? shiftIsoDate(params.today, 2)
              : params.today;
      const cleanTitle = line
        .replace(/^\d{4}-\d{2}-\d{2}\s*/, '')
        .replace(/^(?:明天|明日|后天|今天)\s*/, '')
        .trim() || line;
      return {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'notifications',
        recordType: 'reminder_draft',
        title: cleanTitle.slice(0, 120),
        amountCents: null,
        categoryCode: 'reminder',
        subCategory: '自定义备忘提醒',
        occurredOn: triggerDate,
        stage2Draft: { triggerDate },
        isComplete: cleanTitle.length > 0,
        missingFields: [],
        reason: `自定义备忘提醒草稿（触发日 ${triggerDate}），确认后填入提醒表单`,
      };
    });
  }

  // Check if entire utterance or plan-module input is a personal plan / salary profile draft (never in finance entry)
  if (
    params.entryModule !== 'finance' &&
    (/(?:月薪|每月到手工资|预计工资|岗位|职业|担任|我叫|姓名|昵称)/.test(text) ||
      (/税后工资/.test(text) && !/到账|入账|收到/.test(text)))
  ) {
    const nameMatch = text.match(/(?:我叫|姓名是?|昵称是?)([\u4e00-\u9fa5A-Za-z]{1,12})/);
    const roleMatch = text.match(/(?:岗位是?|职业是?|担任|做)([\u4e00-\u9fa5A-Za-z0-9+#-]{2,16}?)(?:，|,|。|月薪|工资|$)/);
    const monthMatch = text.match(/(?:(\d{4})年)?\s*(1[0-2]|0?[1-9])\s*月(?:起|生效|开始)?/);
    const salCents = extractAmountCentsFromClause(text);
    const effMonth = monthMatch?.[2]
      ? `${monthMatch[1] || currentYear}-${monthMatch[2].padStart(2, '0')}`
      : params.today.slice(0, 7);

    const hasAnyField = Boolean(nameMatch?.[1] || roleMatch?.[1] || (salCents !== null && salCents > 0));
    if (hasAnyField || params.entryModule === 'plan') {
      const missing: string[] = [];
      if (!salCents && !nameMatch?.[1] && !roleMatch?.[1]) missing.push('netSalaryCents');
      return [
        {
          cardId: `vc_${randomUUID().slice(0, 8)}`,
          targetModule: 'plan',
          recordType: 'profile_draft',
          title: text.slice(0, 50),
          amountCents: salCents,
          categoryCode: 'profile',
          subCategory: '个人计划',
          occurredOn: params.today,
          profileDraft: {
            displayName: nameMatch?.[1],
            roleTitle: roleMatch?.[1],
            netSalaryCents: salCents,
            salaryEffectiveMonth: effMonth,
          },
          isComplete: missing.length === 0,
          missingFields: missing,
          reason: `个人计划草稿（生效月 ${effMonth}），确认后更新个人档案与预计月薪`,
        },
      ];
    }
  }

  const memoClauses = splitMemoTranscriptLines(text, params.today);
  if (memoClauses.length === 0) {
    return [
      {
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'finance',
        recordType: 'expense',
        title: text.slice(0, 40) || '待补齐消费',
        amountCents: null,
        categoryCode: 'dining',
        subCategory: '日常用餐',
        occurredOn: params.today,
        isComplete: false,
        missingFields: ['amountCents'],
        reason: '未识别到具体收支明细与金额，请补齐后保存',
      },
    ];
  }

  const cards: VoiceDraftCard[] = [];
  for (const { clause, occurredOn } of memoClauses) {
    const clauseYear = occurredOn.slice(0, 4);
    const amountCents = extractAmountCentsFromClause(clause);
    const isIncome = !/花了|支付|支出|消费/.test(clause) && /收到|工资|薪水|奖金|年终奖|季度奖|入账|到账|收入|稿费|兼职/.test(clause);

    if (isIncome) {
      const isQuarterBonus = /季度奖|一季度|二季度|三季度|四季度|Q[1-4]/i.test(clause);
      const isYearBonus = /年终奖|年度奖/.test(clause);
      const isSideIncome = /稿费|兼职|副业/.test(clause) && !isQuarterBonus && !isYearBonus;
      let bonusPeriod: string | null = null;
      if (isQuarterBonus) {
        const q = /二季度|Q2/i.test(clause)
          ? 'Q2'
          : /三季度|Q3/i.test(clause)
            ? 'Q3'
            : /四季度|Q4/i.test(clause)
              ? 'Q4'
              : 'Q1';
        bonusPeriod = `${clauseYear}-${q}`;
      } else if (isYearBonus) {
        bonusPeriod = clauseYear;
      }

      cards.push({
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'finance',
        recordType: 'income',
        title: stripAmountFromTitle(clause, amountCents).slice(0, 120),
        amountCents,
        categoryCode: isSideIncome
          ? 'side_income'
          : isQuarterBonus || isYearBonus || /奖/.test(clause)
            ? 'bonus'
            : 'salary',
        subCategory: isSideIncome ? '副业收入' : isQuarterBonus ? '季度奖' : isYearBonus ? '年终奖' : '工资收入',
        occurredOn,
        bonusPeriod,
        isComplete: amountCents !== null && amountCents > 0,
        missingFields: amountCents !== null && amountCents > 0 ? [] : ['amountCents'],
        reason: bonusPeriod ? `识别为奖金收入（归属期 ${bonusPeriod}），入账前可修改` : '识别为收入记录',
      });
      continue;
    }

    // Match deterministic rules first
    let matchedCat = '';
    let matchedSub = '';
    let matchedReason = '';
    let categoryNeedsConfirm = false;

    for (const rule of params.ruleRows) {
      const kws = parseStringArray(rule.keywords);
      if (kws.some((kw) => kw.length > 0 && clause.includes(kw))) {
        matchedCat = rule.target_category_code;
        matchedSub = rule.target_sub_category;
        matchedReason = rule.reason;
        categoryNeedsConfirm = rule.rule_kind === 'ambiguous';
        break;
      }
    }

    if (!matchedCat) {
      const h = heuristicClassify(clause);
      matchedCat = h.cat;
      matchedSub = h.sub;
      matchedReason = h.reason;
      categoryNeedsConfirm = h.status === 'ambiguous';
    }

    const missing: string[] = [];
    if (amountCents === null || amountCents <= 0) missing.push('amountCents');
    if (categoryNeedsConfirm) missing.push('categoryCode');

    cards.push({
      cardId: `vc_${randomUUID().slice(0, 8)}`,
      targetModule: 'finance',
      recordType: 'expense',
      title: stripAmountFromTitle(clause, amountCents).slice(0, 120),
      amountCents,
      categoryCode: matchedCat,
      subCategory: matchedSub,
      occurredOn,
      categoryNeedsConfirm,
      isComplete: missing.length === 0,
      missingFields: missing,
      reason: matchedReason,
    });
  }

  return cards;
}

function alignCardsWithClientCategories(
  cards: readonly VoiceDraftCard[],
  clientCategories: readonly ClientCategoryItem[] | undefined,
  dbCategoryMap: ReadonlyMap<string, CategoryRow>
): { cards: VoiceDraftCard[]; items: ParsedVoiceLedgerItem[] } {
  const clientByCode = new Map<string, ClientCategoryItem>();
  const clientByName = new Map<string, ClientCategoryItem>();
  for (const c of clientCategories ?? []) {
    clientByCode.set(c.code, c);
    clientByName.set(c.name, c);
  }

  const defaultIncomeNames: Record<string, string> = {
    salary: '工资薪金',
    bonus: '奖金补贴',
    side_income: '副业收入',
  };

  const alignedCards: VoiceDraftCard[] = cards.map((card) => {
    if (card.recordType !== 'expense' && card.recordType !== 'income') return card;

    if (clientCategories && clientCategories.length > 0) {
      const targetDir = card.recordType === 'income' ? 'income' : 'expense';
      const exact =
        clientByCode.get(card.categoryCode) ??
        clientByName.get(card.categoryCode) ??
        clientCategories.find((c) => c.direction === targetDir) ??
        clientCategories[0]!;
      const finalSub =
        exact.subCategories.length > 0
          ? exact.subCategories.includes(card.subCategory)
            ? card.subCategory
            : exact.subCategories[0]!
          : card.subCategory;
      return {
        ...card,
        categoryCode: exact.code,
        subCategory: finalSub,
      };
    }
    return card;
  });

  const items: ParsedVoiceLedgerItem[] = alignedCards
    .filter((c) => c.recordType === 'expense' || c.recordType === 'income')
    .map((c) => {
      const catName =
        clientByCode.get(c.categoryCode)?.name ??
        dbCategoryMap.get(c.categoryCode)?.name ??
        defaultIncomeNames[c.categoryCode] ??
        c.categoryCode;
      return {
        amount: c.amountCents !== null ? Number((c.amountCents / 100).toFixed(2)) : null,
        amountCents: c.amountCents,
        title: c.title,
        category: catName,
        categoryCode: c.categoryCode,
        subCategory: c.subCategory,
        direction: c.recordType === 'income' ? 'income' : 'expense',
        occurredOn: c.occurredOn,
      };
    });

  return { cards: alignedCards, items };
}

export async function parseVoiceTranscriptToCards(
  db: DbAdapter,
  params: {
    userId: string;
    transcript: string;
    today: string;
    entryModule?:
      | 'console'
      | 'plan'
      | 'finance'
      | 'goals'
      | 'simulator'
      | 'family'
      | 'ai'
      | 'career'
      | 'health'
      | 'notifications';
    clientCategories?: readonly ClientCategoryItem[];
    simulateTimeout?: boolean;
  }
): Promise<{
  sanitizedTranscript: string;
  degraded: boolean;
  degradeReason: string | null;
  items: ParsedVoiceLedgerItem[];
  cards: VoiceDraftCard[];
}> {
  const start = Date.now();
  const entryModule = params.entryModule ?? 'console';
  const { sanitizedText, hits } = sanitizeTextForAi(params.transcript);

  const [cfgRows, ruleRows, catRows] = await Promise.all([
    db.query<RuntimeConfigRow>(
      'SELECT fast_model, pro_model, timeout_ms, emergency_fallback, daily_user_quota FROM public.ai_runtime_configs WHERE id = $1',
      ['global']
    ),
    db.query<RuleRow>(
      'SELECT id, rule_kind, keywords, target_category_code, target_sub_category, reason FROM public.ai_classification_rules WHERE enabled = TRUE ORDER BY id'
    ),
    db.query<CategoryRow>(
      'SELECT code, name, bucket_code, sub_categories, optional_scene_code, is_active FROM public.category_dicts WHERE is_active = TRUE'
    ),
  ]);

  const cfg = cfgRows[0] ?? {
    fast_model: process.env.ZHIPU_FAST_MODEL?.trim() || 'glm-4-flash',
    pro_model: process.env.ZHIPU_PRO_MODEL?.trim() || 'glm-4-plus',
    timeout_ms: 6000,
    emergency_fallback: false,
    daily_user_quota: 100,
  };
  const validDbCats = catRows.filter((c) => c.code !== 'cat');
  const dbCatMap = new Map(validDbCats.map((c) => [c.code, c]));

  if (params.simulateTimeout || cfg.emergency_fallback) {
    const reason = params.simulateTimeout
      ? `触发 ${Math.round(cfg.timeout_ms / 1000)}s 超时熔断，保留转写文字切换手动编辑`
      : '后台紧急降级保护已开启，保留转写文字切换手动编辑';
    await logAiUsage(db, {
      userId: params.userId,
      taskType: '语音转写与拆卡',
      modelName: cfg.fast_model,
      latencyMs: params.simulateTimeout ? cfg.timeout_ms : Date.now() - start,
      status: 'timeout_degraded',
      degradeReason: reason,
      sanitizedHits: hits,
    });
    const isDirectSaveModule =
      entryModule === 'console' || entryModule === 'finance' || entryModule === 'plan';
    const rawDegraded: VoiceDraftCard[] = isDirectSaveModule
      ? [
          {
            cardId: `vc_${randomUUID().slice(0, 8)}`,
            targetModule: entryModule === 'plan' ? 'plan' : 'finance',
            recordType: entryModule === 'plan' ? 'profile_draft' : 'expense',
            title: sanitizedText.slice(0, 40),
            amountCents: null,
            categoryCode: entryModule === 'plan' ? 'profile' : 'dining',
            subCategory: entryModule === 'plan' ? '个人计划' : '日常用餐',
            occurredOn: params.today,
            isComplete: false,
            missingFields: ['amountCents'],
            reason: 'AI 超时降级手填草稿，请补齐字段后保存',
          },
        ]
      : buildHeuristicCards({
          sanitizedText,
          today: params.today,
          entryModule,
          ruleRows,
        });
    const aligned = alignCardsWithClientCategories(rawDegraded, params.clientCategories, dbCatMap);
    return {
      sanitizedTranscript: sanitizedText,
      degraded: true,
      degradeReason: reason,
      items: aligned.items,
      cards: aligned.cards,
    };
  }

  // Try Zhipu fast LLM structured splitting when ZHIPU_API_KEY is configured
  if (
    process.env.ZHIPU_API_KEY?.trim() &&
    (entryModule === 'console' || entryModule === 'finance' || entryModule === 'plan')
  ) {
    const hasClientCats = Boolean(params.clientCategories && params.clientCategories.length > 0);
    const dictDesc = hasClientCats
      ? params.clientCategories!
          .map(
            (c) =>
              `${c.code}(${c.direction === 'income' ? '收入' : '支出'},${c.name}):[${c.subCategories.join(',')}]`
          )
          .join('; ')
      : [
          ...validDbCats.map((c) => `${c.code}(支出,${c.name}):[${parseStringArray(c.sub_categories).join(',')}]`),
          'salary(收入,工资收入):[工资收入]',
          'bonus(收入,奖金补贴):[季度奖,年终奖,绩效奖]',
          'side_income(收入,副业收入):[副业兼职]',
        ].join('; ');

    try {
      const recordTypeRule =
        entryModule === 'finance'
          ? 'recordType 仅允许取 expense 或 income（严禁输出 profile_draft）。忽略纯日期分段行，把分段标题日期或行内相对日期（今天/昨天/前天/M月D日/M.D）换算为相对于今天的 occurredOn（YYYY-MM-DD）。'
          : '按语义区分实际收支与个人计划；recordType 取 expense、income 或 profile_draft。个人计划按原话提取 displayName、roleTitle、amountYuan（月薪）、salaryEffectiveMonth（YYYY-MM）。';

      const llm = await callZhipuFastJson({
        model: cfg.fast_model,
        timeoutMs: Math.max(Number(cfg.timeout_ms || 6000), 10_000),
        maxTokens: 2048,
        systemPrompt: `今天是 ${params.today}，入口为 ${entryModule}。${recordTypeRule}每笔收支单独拆卡（最多 ${MAX_MEMO_CLAUSES} 条），title 只保留事项名称、绝不包含金额；「事项-金额」「事项：金额」「事项 金额」「事项金额」「¥金额」等写法中的数字即为 amountYuan（如 猫保险-20 → title 猫保险、amountYuan 20），物品数量词（如一根、两碗、3个）绝不计入金额。GPT-4、A-123 这类紧连的版本号或型号要完整保留在标题中，无额外金额时填 null。从分类字典选择对应方向的分类和子类：${dictDesc}。只返回紧凑 JSON，例如 {"cards":[{"recordType":"expense","title":"午饭","amountYuan":38.5,"categoryCode":"dining","subCategory":"日常用餐","occurredOn":"${params.today}"}]}。无法确定金额填 null，分类不明确加 categoryNeedsConfirm:true。奖金有归属期时加 bonusPeriod（YYYY-Q1 或 YYYY）。省略其他字段。`,
        userPrompt: sanitizedText,
      });

      const rawList = Array.isArray(llm?.data.cards)
        ? llm.data.cards
        : Array.isArray(llm?.data.items)
          ? llm.data.items
          : [];
      const effectiveRawList =
        entryModule === 'finance'
          ? rawList
              .filter((r) => (r as Record<string, unknown> | null)?.recordType !== 'profile_draft')
              .slice(0, MAX_MEMO_CLAUSES)
          : rawList.slice(0, MAX_MEMO_CLAUSES);

      if (llm && effectiveRawList.length > 0) {
        const cards: VoiceDraftCard[] = effectiveRawList.map((raw) => {
          const item = (raw ?? {}) as Record<string, unknown>;
          const recType =
            item.recordType === 'income' || item.direction === 'income'
              ? 'income'
              : item.recordType === 'profile_draft'
                ? 'profile_draft'
                : 'expense';
          const rawAmt = item.amountYuan ?? item.amount;
          const amtNum = typeof rawAmt === 'number' ? rawAmt : Number(rawAmt);
          const rawTitle = String(item.title || sanitizedText).trim();
          // LLM 偶发把“猫保险-20”整体当作标题且金额为 null：用本地规则从标题兜底提取并剥离金额
          const amountCents =
            rawAmt !== null && rawAmt !== undefined && rawAmt !== '' && Number.isFinite(amtNum) && amtNum > 0
              ? Math.round(amtNum * 100)
              : extractAmountCentsFromClause(rawTitle);
          const cleanTitle = stripAmountFromTitle(rawTitle, amountCents);
          const occurredOn =
            typeof item.occurredOn === 'string' && isValidIsoDate(item.occurredOn)
              ? item.occurredOn
              : params.today;

          if (recType === 'profile_draft') {
            const displayName = typeof item.displayName === 'string' ? item.displayName.trim() : undefined;
            const roleTitle = typeof item.roleTitle === 'string' ? item.roleTitle.trim() : undefined;
            const effMonth =
              typeof item.salaryEffectiveMonth === 'string' &&
              /^\d{4}-(0[1-9]|1[0-2])$/.test(item.salaryEffectiveMonth)
                ? item.salaryEffectiveMonth
                : params.today.slice(0, 7);
            const hasField = Boolean(displayName || roleTitle || amountCents);
            return {
              cardId: `vc_${randomUUID().slice(0, 8)}`,
              targetModule: 'plan',
              recordType: 'profile_draft',
              title: cleanTitle.slice(0, 50),
              amountCents,
              categoryCode: 'profile',
              subCategory: '个人计划',
              occurredOn,
              profileDraft: {
                displayName,
                roleTitle,
                netSalaryCents: amountCents,
                salaryEffectiveMonth: effMonth,
              },
              isComplete: hasField,
              missingFields: hasField ? [] : ['netSalaryCents'],
              reason: String(item.reason || '智谱 AI 识别个人计划草稿'),
            };
          }

          const rawCatCode = String(item.categoryCode ?? item.category ?? '');
          const dbCatObj = dbCatMap.get(rawCatCode);
          const fallbackCode = recType === 'income' ? 'salary' : 'lifestyle';
          const finalCatCode = hasClientCats ? rawCatCode || fallbackCode : (dbCatObj ? dbCatObj.code : fallbackCode);
          const subs = dbCatObj ? parseStringArray(dbCatObj.sub_categories) : [];
          const rawSub = String(item.subCategory ?? '');
          const finalSub = hasClientCats
            ? rawSub || (recType === 'income' ? '工资收入' : '日常消费')
            : subs.includes(rawSub)
              ? rawSub
              : (subs[0] ?? (recType === 'income' ? '工资收入' : '日常消费'));
          const needsConfirm = Boolean(item.categoryNeedsConfirm);

          const missing: string[] = [];
          if (!amountCents) missing.push('amountCents');
          if (needsConfirm) missing.push('categoryCode');

          return {
            cardId: `vc_${randomUUID().slice(0, 8)}`,
            targetModule: 'finance',
            recordType: recType,
            title: cleanTitle.slice(0, 60),
            amountCents,
            categoryCode: finalCatCode,
            subCategory: finalSub,
            occurredOn,
            bonusPeriod: typeof item.bonusPeriod === 'string' ? item.bonusPeriod : null,
            categoryNeedsConfirm: needsConfirm,
            isComplete: missing.length === 0,
            missingFields: missing,
            reason: String(item.reason || '智谱 AI 语音拆卡识别'),
          };
        });

        const aligned = alignCardsWithClientCategories(cards, params.clientCategories, dbCatMap);

        await logAiUsage(db, {
          userId: params.userId,
          taskType: '语音转写与拆卡',
          modelName: cfg.fast_model,
          latencyMs: Date.now() - start,
          status: 'success',
          degradeReason: null,
          sanitizedHits: hits,
          inputTokens: llm.inputTokens,
          outputTokens: llm.outputTokens,
        });

        return {
          sanitizedTranscript: sanitizedText,
          degraded: false,
          degradeReason: null,
          items: aligned.items,
          cards: aligned.cards,
        };
      }
    } catch {
      const degradedCards = buildHeuristicCards({
        sanitizedText,
        today: params.today,
        entryModule,
        ruleRows,
      });
      const aligned = alignCardsWithClientCategories(degradedCards, params.clientCategories, dbCatMap);
      await logAiUsage(db, {
        userId: params.userId,
        taskType: '语音转写与拆卡',
        modelName: cfg.fast_model,
        latencyMs: Date.now() - start,
        status: 'timeout_degraded',
        degradeReason: '智谱拆卡超时或波动，已保留转写并平滑切换本地规则草稿',
        sanitizedHits: hits,
      });
      return {
        sanitizedTranscript: sanitizedText,
        degraded: true,
        degradeReason: 'AI 服务响应波动，已保留转写文字与预填草稿，请核对后确认',
        items: aligned.items,
        cards: aligned.cards,
      };
    }
  }

  // Zhipu fast LLM structured splitting for the 7 non-ledger modules (goals / simulator / family / ai / career / health / notifications)
  if (
    process.env.ZHIPU_API_KEY?.trim() &&
    entryModule !== 'console' &&
    entryModule !== 'finance' &&
    entryModule !== 'plan'
  ) {
    const modulePromptMap: Record<string, string> = {
      goals:
        '按行或语义拆分为人生规划目标卡片，返回 {"cards":[{"title":"目标名称","goalLevel":"five_year"|"annual"|"quarterly"|"monthly","amountYuan":100000|null,"reason":"简短说明"}]}',
      simulator:
        '提取未来资产情景模拟参数，返回 {"cards":[{"title":"假设摘要","amountYuan":15000|null,"simulatorYears":5,"simulatorUnemployedMonths":0,"reason":"简短说明"}]}（amountYuan 为假设月薪，无则 null）',
      family:
        '按行拆分为双人家庭草稿卡，返回 {"cards":[{"title":"事项说明","familyEntryKind":"joint_bill"|"internal_transfer"|"wish","amountYuan":200|null,"categoryCode":"dining","subCategory":"日常用餐","reason":"简短说明"}]}（心愿无金额则 familyEntryKind 为 "wish"）',
      ai: '提取月度复盘提问，返回 {"cards":[{"title":"提问摘要","aiQuestion":"完整复盘问题","reason":"简短说明"}]}',
      career:
        '按行拆分为职业学习或项目工时草稿，返回 {"cards":[{"title":"学习课题或项目事项","durationMinutes":60,"reason":"简短说明"}]}',
      health:
        '提取当日睡眠与运动记录，返回 {"cards":[{"title":"作息与运动摘要","sleepHours":7.5|null,"exerciseMinutes":30,"reason":"简短说明"}]}',
      notifications: `按行拆分为自定义备忘提醒（相对日期基于今天 ${params.today} 换算为 YYYY-MM-DD），返回 {"cards":[{"title":"提醒事项","triggerDate":"${params.today}","reason":"简短说明"}]}`,
    };
    const specPrompt = modulePromptMap[entryModule];
    if (specPrompt) {
      try {
        const llm = await callZhipuFastJson({
          model: cfg.fast_model,
          timeoutMs: Math.max(Number(cfg.timeout_ms || 6000), 10_000),
          maxTokens: 2048,
          systemPrompt: `今天是 ${params.today}，模块为 ${entryModule}。${specPrompt}。最多返回 ${MAX_MEMO_CLAUSES} 条，只返回紧凑 JSON。`,
          userPrompt: sanitizedText,
        });
        const rawList = (
          Array.isArray(llm?.data.cards)
            ? llm.data.cards
            : Array.isArray(llm?.data.items)
              ? llm.data.items
              : []
        ).slice(0, MAX_MEMO_CLAUSES);

        if (llm && rawList.length > 0) {
          const clampNum = (val: unknown, min: number, max: number, fallback: number): number => {
            if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
              return fallback;
            }
            const n = typeof val === 'number' ? val : Number(val);
            return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
          };
          const toPositiveCents = (val: unknown): number | null => {
            const n = typeof val === 'number' ? val : Number(val);
            return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
          };

          const cards: VoiceDraftCard[] = rawList.map((raw) => {
            const item = (raw ?? {}) as Record<string, unknown>;
            const title = String(item.title || sanitizedText).trim().slice(0, 120) || '待确认草稿';
            const reason = String(item.reason || '智谱 AI 识别草稿，核对后填入表单');

            if (entryModule === 'goals') {
              const rawLv = String(item.goalLevel ?? '');
              const goalLevel: 'five_year' | 'annual' | 'quarterly' | 'monthly' =
                rawLv === 'five_year' || rawLv === 'quarterly' || rawLv === 'monthly' ? rawLv : 'annual';
              const amountCents = toPositiveCents(item.amountYuan ?? item.goalTargetYuan);
              return {
                cardId: `vc_${randomUUID().slice(0, 8)}`,
                targetModule: 'goals',
                recordType: 'goal_draft',
                title,
                amountCents,
                categoryCode: 'goal',
                subCategory:
                  goalLevel === 'five_year'
                    ? '五年目标'
                    : goalLevel === 'annual'
                      ? '年度目标'
                      : goalLevel === 'quarterly'
                        ? '季度目标'
                        : '月度目标',
                occurredOn: params.today,
                stage2Draft: { goalLevel, goalTargetCents: amountCents },
                isComplete: title.length > 0,
                missingFields: [],
                reason,
              };
            }

            if (entryModule === 'simulator') {
              const amountCents = toPositiveCents(item.amountYuan ?? item.monthlySalaryYuan);
              const simulatorYears = Math.round(clampNum(item.simulatorYears, 1, 10, 5));
              const simulatorUnemployedMonths = Math.round(
                clampNum(item.simulatorUnemployedMonths, 0, 24, 0)
              );
              return {
                cardId: `vc_${randomUUID().slice(0, 8)}`,
                targetModule: 'simulator',
                recordType: 'simulator_draft',
                title,
                amountCents,
                categoryCode: 'simulator',
                subCategory: '沙盒推演假设',
                occurredOn: params.today,
                stage2Draft: {
                  simulatorYears,
                  simulatorMonthlySalaryCents: amountCents,
                  simulatorUnemployedMonths,
                },
                isComplete: true,
                missingFields: [],
                reason,
              };
            }

            if (entryModule === 'family') {
              const amountCents = toPositiveCents(item.amountYuan ?? item.amount);
              const rawKind = String(item.familyEntryKind ?? '');
              const familyEntryKind: 'joint_bill' | 'internal_transfer' | 'wish' =
                rawKind === 'internal_transfer' || rawKind === 'wish' || rawKind === 'joint_bill'
                  ? rawKind
                  : amountCents
                    ? 'joint_bill'
                    : 'wish';
              const h = heuristicClassify(title);
              const rawFamCat = String(item.categoryCode ?? '');
              const famCatObj = dbCatMap.get(rawFamCat);
              const validCatCode = famCatObj ? famCatObj.code : h.cat;
              const validSubs = famCatObj ? parseStringArray(famCatObj.sub_categories) : [];
              const rawFamSub = String(item.subCategory ?? '');
              const validSub = validSubs.includes(rawFamSub) ? rawFamSub : (validSubs[0] ?? h.sub);
              const isComplete = familyEntryKind === 'wish' ? title.length > 0 : Boolean(amountCents);
              return {
                cardId: `vc_${randomUUID().slice(0, 8)}`,
                targetModule: 'family',
                recordType: 'family_draft',
                title,
                amountCents,
                categoryCode: validCatCode,
                subCategory: validSub,
                occurredOn: params.today,
                stage2Draft: { familyEntryKind },
                isComplete,
                missingFields: isComplete ? [] : ['amountCents'],
                reason,
              };
            }

            if (entryModule === 'ai') {
              const aiQuestion = String(item.aiQuestion || title).slice(0, 200);
              return {
                cardId: `vc_${randomUUID().slice(0, 8)}`,
                targetModule: 'ai',
                recordType: 'ai_question',
                title,
                amountCents: null,
                categoryCode: 'ai_review',
                subCategory: '复盘提问',
                occurredOn: params.today,
                stage2Draft: { aiQuestion },
                isComplete: aiQuestion.length > 0,
                missingFields: [],
                reason,
              };
            }

            if (entryModule === 'career') {
              const durationMinutes = Math.round(clampNum(item.durationMinutes, 15, 1440, 60));
              return {
                cardId: `vc_${randomUUID().slice(0, 8)}`,
                targetModule: 'career',
                recordType: 'career_draft',
                title,
                amountCents: null,
                categoryCode: 'career',
                subCategory: '项目与学习工时',
                occurredOn: params.today,
                stage2Draft: { durationMinutes },
                isComplete: title.length > 0,
                missingFields: [],
                reason,
              };
            }

            if (entryModule === 'health') {
              const rawSleep = item.sleepHours;
              const sleepHours =
                rawSleep === null || rawSleep === undefined || rawSleep === ''
                  ? null
                  : Math.round(clampNum(rawSleep, 0, 24, 7.5) * 10) / 10;
              const exerciseMinutes = Math.round(clampNum(item.exerciseMinutes, 0, 600, 0));
              return {
                cardId: `vc_${randomUUID().slice(0, 8)}`,
                targetModule: 'health',
                recordType: 'health_draft',
                title,
                amountCents: null,
                categoryCode: 'health',
                subCategory: '睡眠与运动快记',
                occurredOn: params.today,
                stage2Draft: { sleepHours, exerciseMinutes },
                isComplete: title.length > 0,
                missingFields: [],
                reason,
              };
            }

            // notifications
            const rawDate = typeof item.triggerDate === 'string' ? item.triggerDate : '';
            const triggerDate = isValidIsoDate(rawDate) ? rawDate : params.today;
            return {
              cardId: `vc_${randomUUID().slice(0, 8)}`,
              targetModule: 'notifications',
              recordType: 'reminder_draft',
              title,
              amountCents: null,
              categoryCode: 'reminder',
              subCategory: '自定义备忘提醒',
              occurredOn: triggerDate,
              stage2Draft: { triggerDate },
              isComplete: title.length > 0,
              missingFields: [],
              reason: `自定义备忘提醒草稿（触发日 ${triggerDate}），确认后填入提醒表单`,
            };
          });

          await logAiUsage(db, {
            userId: params.userId,
            taskType: '语音转写与拆卡',
            modelName: cfg.fast_model,
            latencyMs: Date.now() - start,
            status: 'success',
            degradeReason: null,
            sanitizedHits: hits,
            inputTokens: llm.inputTokens,
            outputTokens: llm.outputTokens,
          });

          return {
            sanitizedTranscript: sanitizedText,
            degraded: false,
            degradeReason: null,
            items: [],
            cards,
          };
        }
      } catch {
        const degradedCards = buildHeuristicCards({
          sanitizedText,
          today: params.today,
          entryModule,
          ruleRows,
        });
        await logAiUsage(db, {
          userId: params.userId,
          taskType: '语音转写与拆卡',
          modelName: cfg.fast_model,
          latencyMs: Date.now() - start,
          status: 'timeout_degraded',
          degradeReason: '智谱拆卡超时或波动，已平滑切换本地规则草稿',
          sanitizedHits: hits,
        });
        return {
          sanitizedTranscript: sanitizedText,
          degraded: true,
          degradeReason: 'AI 服务响应波动，已保留粘贴原文与预填草稿，请核对后确认',
          items: [],
          cards: degradedCards,
        };
      }
    }
  }

  const cards = buildHeuristicCards({
    sanitizedText,
    today: params.today,
    entryModule,
    ruleRows,
  });
  const aligned = alignCardsWithClientCategories(cards, params.clientCategories, dbCatMap);

  await logAiUsage(db, {
    userId: params.userId,
    taskType: '语音转写与拆卡',
    modelName: cfg.fast_model,
    latencyMs: Date.now() - start,
    status: 'success',
    degradeReason: null,
    sanitizedHits: hits,
  });

  return {
    sanitizedTranscript: sanitizedText,
    degraded: false,
    degradeReason: null,
    items: aligned.items,
    cards: aligned.cards,
  };
}

export async function logAiUsage(
  db: DbAdapter,
  entry: {
    userId: string | null;
    taskType: string;
    modelName: string;
    latencyMs: number;
    status: 'success' | 'timeout_degraded' | 'gate_blocked' | 'error';
    degradeReason: string | null;
    sanitizedHits: number;
    inputTokens?: number;
    outputTokens?: number;
  }
): Promise<void> {
  await db.exec(
    `INSERT INTO public.ai_usage_logs
      (id, request_id, user_id, task_type, model_name, latency_ms, input_tokens, output_tokens, status, degrade_reason, sanitized_hits)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      `ail_${randomUUID().slice(0, 12)}`,
      `req_${randomUUID().slice(0, 10)}`,
      entry.userId,
      entry.taskType,
      entry.modelName,
      Math.max(1, entry.latencyMs),
      entry.inputTokens ?? 120,
      entry.outputTokens ?? 85,
      entry.status,
      entry.degradeReason,
      entry.sanitizedHits,
    ]
  );
}
