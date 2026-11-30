import { randomUUID } from 'node:crypto';
import type { DbAdapter } from '../db/client';
import { sanitizeTextForAi } from '../utils/sanitize';

export interface ClassificationAdvice {
  status: 'clear' | 'ambiguous' | 'conflict';
  suggestedCategoryCode: string;
  suggestedSubCategory: string;
  bucketCode: string;
  reason: string;
  degraded: boolean;
}

export interface VoiceDraftCard {
  cardId: string;
  targetModule: 'finance' | 'plan';
  recordType: 'expense' | 'income' | 'profile_draft';
  title: string;
  amountCents: number | null;
  categoryCode: string;
  subCategory: string;
  occurredOn: string;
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
  bucket_code: string;
  optional_scene_code: string | null;
  is_active: boolean;
}

function parseKeywords(raw: string[] | string): string[] {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export async function classifyExpenseWithRules(
  db: DbAdapter,
  params: {
    userId: string | null;
    title: string;
    note?: string;
    selectedCategoryCode?: string;
    catSceneEnabled?: boolean;
  }
): Promise<ClassificationAdvice> {
  const start = Date.now();
  const combinedRaw = `${params.title} ${params.note ?? ''}`.trim();
  const { sanitizedText, hits } = sanitizeTextForAi(combinedRaw);

  const [cfgRows, ruleRows, catRows] = await Promise.all([
    db.query<RuntimeConfigRow>('SELECT fast_model, pro_model, timeout_ms, emergency_fallback, daily_user_quota FROM public.ai_runtime_configs WHERE id = $1', ['global']),
    db.query<RuleRow>('SELECT id, rule_kind, keywords, target_category_code, target_sub_category, reason FROM public.ai_classification_rules WHERE enabled = TRUE ORDER BY id'),
    db.query<CategoryRow>('SELECT code, bucket_code, optional_scene_code, is_active FROM public.category_dicts'),
  ]);

  const cfg = cfgRows[0] ?? {
    fast_model: 'glm-4-flash',
    pro_model: 'glm-4-plus',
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

  for (const rule of ruleRows) {
    const kws = parseKeywords(rule.keywords);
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

      if (rule.target_category_code === 'cat' && params.catSceneEnabled === false) {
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
          status: 'ambiguous',
          suggestedCategoryCode: 'lifestyle',
          suggestedSubCategory: '兴趣体验',
          bucketCode: 'flexible',
          reason: '识别到养猫相关消费，当前「养猫」场景开关未开启；可在个人计划开启后归入「养猫」',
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

  // Built-in deterministic heuristics for common Stage 1 categories
  let cat = 'lifestyle';
  let sub = '日常消费';
  let reason = '已按脱敏消费说明预填建议分类，入账前可修改';

  if (/午饭|晚餐|早餐|外卖|餐厅|买菜|咖啡|盒马/.test(sanitizedText)) {
    cat = 'dining';
    sub = /买菜|盒马|生鲜/.test(sanitizedText) ? '食材' : '日常用餐';
    reason = '识别为日常餐饮食材开销，归入「餐饮」';
  } else if (/房租|水电|燃气|物业/.test(sanitizedText)) {
    cat = 'housing';
    sub = /房租/.test(sanitizedText) ? '房租' : '水电燃气';
    reason = '识别为居住固定开销，归入「居住」';
  } else if (/地铁|公交|打车|滴滴|高铁|加油|停车/.test(sanitizedText)) {
    cat = 'transport';
    sub = /打车|滴滴/.test(sanitizedText) ? '打车' : '公共交通';
    reason = '识别为通勤出行支出，归入「交通」';
  } else if (/游戏|Steam|充值/i.test(sanitizedText)) {
    cat = 'lifestyle';
    sub = '游戏';
    reason = '游戏购买与充值归入独立子类「生活与娱乐 → 游戏」';
  } else if (/GPT|Gemini|云服务器|域名|SaaS/i.test(sanitizedText)) {
    cat = 'startup';
    sub = 'SaaS 与工具';
    reason = '创业与开发工具订阅归入「个人创业 → SaaS 与工具」';
  } else if (/保费|医疗险|重疾险/.test(sanitizedText)) {
    cat = 'insurance';
    sub = '本人';
    reason = '识别为保险保费，归入「保险」（按全年滚存额度考核）';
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
    status: 'clear',
    suggestedCategoryCode: cat,
    suggestedSubCategory: sub,
    bucketCode: catMap.get(cat)?.bucket_code ?? 'flexible',
    reason,
    degraded: false,
  };
}

export async function parseVoiceTranscriptToCards(
  db: DbAdapter,
  params: {
    userId: string;
    transcript: string;
    today: string;
    catSceneEnabled: boolean;
    simulateTimeout?: boolean;
  }
): Promise<{ sanitizedTranscript: string; degraded: boolean; degradeReason: string | null; cards: VoiceDraftCard[] }> {
  const start = Date.now();
  const { sanitizedText, hits } = sanitizeTextForAi(params.transcript);

  const cfgRows = await db.query<RuntimeConfigRow>(
    'SELECT fast_model, pro_model, timeout_ms, emergency_fallback, daily_user_quota FROM public.ai_runtime_configs WHERE id = $1',
    ['global']
  );
  const cfg = cfgRows[0] ?? {
    fast_model: 'glm-4-flash',
    pro_model: 'glm-4-plus',
    timeout_ms: 6000,
    emergency_fallback: false,
    daily_user_quota: 100,
  };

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
    return {
      sanitizedTranscript: sanitizedText,
      degraded: true,
      degradeReason: reason,
      cards: [
        {
          cardId: `vc_${randomUUID().slice(0, 8)}`,
          targetModule: 'finance',
          recordType: 'expense',
          title: sanitizedText.slice(0, 40),
          amountCents: null,
          categoryCode: 'dining',
          subCategory: '日常用餐',
          occurredOn: params.today,
          isComplete: false,
          missingFields: ['amountCents'],
          reason: 'AI 超时降级手填草稿，请补齐金额与分类后保存',
        },
      ],
    };
  }

  // Split transcript by Chinese/English clause delimiters into multi-item cards
  const clauses = sanitizedText
    .split(/[，,；;。！!\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const cards: VoiceDraftCard[] = [];
  for (const clause of clauses) {
    const amountMatch = clause.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块)/);
    const amountCents = amountMatch?.[1] ? Math.round(Number(amountMatch[1]) * 100) : null;
    const isIncome = /收到|发工资|奖金|入账|报销/.test(clause);

    if (isIncome) {
      cards.push({
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'finance',
        recordType: 'income',
        title: clause,
        amountCents,
        categoryCode: /奖/.test(clause) ? 'bonus' : 'salary',
        subCategory: /季度奖/.test(clause) ? '季度奖' : /年终奖/.test(clause) ? '年终奖' : '工资收入',
        occurredOn: params.today,
        isComplete: amountCents !== null && amountCents > 0,
        missingFields: amountCents !== null && amountCents > 0 ? [] : ['amountCents'],
        reason: /季度奖/.test(clause) ? '识别为季度奖收入，请核对奖金归属季度' : '识别为收入记录',
      });
    } else {
      const advice = await classifyExpenseWithRules(db, {
        userId: params.userId,
        title: clause,
        catSceneEnabled: params.catSceneEnabled,
      });
      const missing: string[] = [];
      if (amountCents === null || amountCents <= 0) missing.push('amountCents');
      if (advice.status === 'ambiguous') missing.push('categoryCode');
      cards.push({
        cardId: `vc_${randomUUID().slice(0, 8)}`,
        targetModule: 'finance',
        recordType: 'expense',
        title: clause,
        amountCents,
        categoryCode: advice.suggestedCategoryCode,
        subCategory: advice.suggestedSubCategory,
        occurredOn: params.today,
        isComplete: missing.length === 0,
        missingFields: missing,
        reason: advice.reason,
      });
    }
  }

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
    cards,
  };
}

async function logAiUsage(
  db: DbAdapter,
  entry: {
    userId: string | null;
    taskType: string;
    modelName: string;
    latencyMs: number;
    status: 'success' | 'timeout_degraded' | 'gate_blocked' | 'error';
    degradeReason: string | null;
    sanitizedHits: number;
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
      120,
      85,
      entry.status,
      entry.degradeReason,
      entry.sanitizedHits,
    ]
  );
}
