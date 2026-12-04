import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  AdoptAiActionDraftSchema,
  DEFAULT_BUDGET_BUCKETS,
  GenerateAiReviewSchema,
  computeBucketNetExpenseCents,
  computeBudgetAllocation,
  computeTotalSavingsCents,
  evaluateAiReviewGate,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { AiReviewScope, BudgetBucketCode, TransactionKind } from '@liberty/shared';
import { Hono } from 'hono';
import type { DbQueryExecutor } from '../../db/client';
import type { AppVariables } from '../../middleware/auth';
import { logAiUsage } from '../../services/ai-classifier';
import { loadAccountsWithBalance, toIsoDate } from '../../services/ledger-helpers';
import { sanitizeTextForAi } from '../../utils/sanitize';
import { loadUserTwoWeekSleepAndOvertime } from './time-health.routes';

export const mpAiReviewRoutes = new Hono<{ Variables: AppVariables }>();

const DEFAULT_ZHIPU_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4';

async function loadMinRecordedDays(db: DbQueryExecutor): Promise<number> {
  const rows = await db.query<{ ai_min_recorded_days: number | string }>(
    "SELECT ai_min_recorded_days FROM public.system_params WHERE id = 'global' LIMIT 1"
  );
  const parsed = Number(rows[0]?.ai_min_recorded_days);
  return Number.isFinite(parsed) && parsed > 0 ? Math.max(1, Math.round(parsed)) : 7;
}

async function collectRecordedDatesByScope(params: {
  db: DbQueryExecutor;
  userId: string;
  ledgerId: string;
  reviewMonth: string;
}): Promise<{
  recordedDatesByScope: Record<AiReviewScope, string[]>;
  activeFamily: {
    familyId: string;
    name: string;
    jointLedgerId: string;
    jointRentBudgetCents: number | null;
    partnerSharesSummaryToAi: boolean;
    partnerSummaryCents: { monthlySalaryCents: number; confirmedSavingsCents: number } | null;
    jointMonthSpentCents: number;
  } | null;
}> {
  const { db, userId, ledgerId, reviewMonth } = params;

  const [financeTxDates, familyRows, goalMarkDates, workLogDates, healthLogDates] = await Promise.all([
    db.query<{ occurred_on: string }>(
      `SELECT DISTINCT occurred_on
       FROM public.transactions
       WHERE ledger_id = $1
         AND tx_kind <> 'calibration_diff'
         AND to_char(occurred_on, 'YYYY-MM') = $2`,
      [ledgerId, reviewMonth]
    ),
    db.query<{
      family_id: string;
      name: string;
      joint_ledger_id: string;
      joint_rent_budget_cents: number | null;
    }>(
      `SELECT fs.id AS family_id, fs.name, fs.joint_ledger_id, fs.joint_rent_budget_cents
       FROM public.family_members fm
       JOIN public.family_spaces fs ON fs.id = fm.family_id
       WHERE fm.user_id = $1 AND fm.status = 'active' AND fs.status = 'active'
       LIMIT 1`,
      [userId]
    ),
    // PRD §9: 职业/健康/家庭目标实记日改以「月度目标日历」已主动保存记录日为准（不再读取已退出的 goal_actions）
    db.query<{ mark_date: string; scope: string; dimension: string | null }>(
      `SELECT gdm.mark_date, lg.scope, lv.dimension
       FROM public.goal_daily_marks gdm
       JOIN public.life_goals lg ON lg.id = gdm.goal_id
       LEFT JOIN public.life_visions lv ON lv.id = lg.vision_id
       WHERE gdm.user_id = $1
         AND to_char(gdm.mark_date, 'YYYY-MM') = $2`,
      [userId, reviewMonth]
    ),
    db.query<{ record_date: string }>(
      `SELECT DISTINCT record_date FROM public.time_blocks
       WHERE user_id = $1
         AND is_confirmed = TRUE
         AND sub_type IN ('study', 'project')
         AND to_char(record_date, 'YYYY-MM') = $2`,
      [userId, reviewMonth]
    ),
    db.query<{ record_date: string }>(
      `SELECT DISTINCT record_date FROM public.daily_health_logs
       WHERE user_id = $1 AND is_confirmed = TRUE AND to_char(record_date, 'YYYY-MM') = $2
       UNION
       SELECT DISTINCT record_date FROM public.time_blocks
       WHERE user_id = $1 AND is_confirmed = TRUE AND to_char(record_date, 'YYYY-MM') = $2`,
      [userId, reviewMonth]
    ),
  ]);

  const financeDates = financeTxDates.map((r) => toIsoDate(r.occurred_on));
  const familyDates: string[] = [];
  const careerDates = workLogDates.map((r) => toIsoDate(r.record_date));
  const healthDates = healthLogDates.map((r) => toIsoDate(r.record_date));

  for (const gm of goalMarkDates) {
    const d = toIsoDate(gm.mark_date);
    if (gm.scope === 'family' || gm.dimension === 'family') familyDates.push(d);
    if (gm.dimension === 'career') careerDates.push(d);
    if (gm.dimension === 'health') healthDates.push(d);
  }

  let activeFamilyInfo: {
    familyId: string;
    name: string;
    jointLedgerId: string;
    jointRentBudgetCents: number | null;
    partnerSharesSummaryToAi: boolean;
    partnerSummaryCents: { monthlySalaryCents: number; confirmedSavingsCents: number } | null;
    jointMonthSpentCents: number;
  } | null = null;

  const fam = familyRows[0];
  if (fam) {
    const [jointTxs, myFamTransfers, partnerRows] = await Promise.all([
      db.query<{ occurred_on: string; amount_cents: number }>(
        `SELECT occurred_on, amount_cents
         FROM public.transactions
         WHERE ledger_id = $1 AND scope = 'family' AND to_char(occurred_on, 'YYYY-MM') = $2`,
        [fam.joint_ledger_id, reviewMonth]
      ),
      db.query<{ occurred_on: string }>(
        `SELECT DISTINCT occurred_on
         FROM public.transactions
         WHERE ledger_id = $1 AND tx_kind = 'family_transfer' AND to_char(occurred_on, 'YYYY-MM') = $2`,
        [ledgerId, reviewMonth]
      ),
      db.query<{ user_id: string; share_summary_to_ai: boolean }>(
        "SELECT user_id, share_summary_to_ai FROM public.family_members WHERE family_id = $1 AND status = 'active' AND user_id <> $2 LIMIT 1",
        [fam.family_id, userId]
      ),
    ]);

    for (const jt of jointTxs) familyDates.push(toIsoDate(jt.occurred_on));
    for (const ft of myFamTransfers) familyDates.push(toIsoDate(ft.occurred_on));

    const jointMonthSpentCents = jointTxs.reduce((s, r) => s + Number(r.amount_cents), 0);
    const partner = partnerRows[0];
    const partnerShares = Boolean(partner?.share_summary_to_ai);
    let partnerSummaryCents: { monthlySalaryCents: number; confirmedSavingsCents: number } | null = null;

    // Hard Privacy Rule (PRD §6 & §9): Only read aggregated summary if partner explicitly enabled share_summary_to_ai; NEVER read partner's personal transactions/notes/wishes!
    if (partner && partnerShares) {
      const [pLedger, pSalaries] = await Promise.all([
        db.query<{ id: string }>(
          "SELECT id FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default' LIMIT 1",
          [partner.user_id]
        ),
        db.query<{ effective_month: string; net_salary_cents: number }>(
          'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
          [partner.user_id]
        ),
      ]);
      const pAccounts = pLedger[0]?.id ? await loadAccountsWithBalance(db, pLedger[0].id) : [];
      const pSal =
        resolveEffectiveSalaryCents(
          reviewMonth,
          pSalaries.map((s) => ({
            effectiveMonth: s.effective_month.trim(),
            netSalaryCents: Number(s.net_salary_cents),
          }))
        ) ?? 0;
      partnerSummaryCents = {
        monthlySalaryCents: pSal,
        confirmedSavingsCents: computeTotalSavingsCents(pAccounts).totalSavingsCents,
      };
    }

    activeFamilyInfo = {
      familyId: fam.family_id,
      name: fam.name,
      jointLedgerId: fam.joint_ledger_id,
      jointRentBudgetCents:
        fam.joint_rent_budget_cents !== null ? Number(fam.joint_rent_budget_cents) : null,
      partnerSharesSummaryToAi: partnerShares,
      partnerSummaryCents,
      jointMonthSpentCents,
    };
  }

  return {
    recordedDatesByScope: {
      finance: financeDates,
      family: familyDates,
      career: careerDates,
      health: healthDates,
    },
    activeFamily: activeFamilyInfo,
  };
}

mpAiReviewRoutes.get('/ai/reviews', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const reviewMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);

  const [minRecordedDays, collected, reviewRows] = await Promise.all([
    loadMinRecordedDays(db),
    collectRecordedDatesByScope({
      db,
      userId: mp.userId,
      ledgerId: mp.ledgerId,
      reviewMonth,
    }),
    db.query<{
      id: string;
      review_month: string;
      version_no: number;
      authorized_scopes: AiReviewScope[];
      recorded_days_by_scope: Record<string, number>;
      gate_passed: boolean;
      budget_snapshot: Record<string, unknown>;
      report_payload: Record<string, unknown>;
      action_drafts: Array<Record<string, unknown>>;
      model_name: string;
      created_at: string;
    }>(
      `SELECT id, review_month, version_no, authorized_scopes, recorded_days_by_scope,
              gate_passed, budget_snapshot, report_payload, action_drafts, model_name, created_at
       FROM public.ai_monthly_reviews
       WHERE user_id = $1 AND review_month = $2
       ORDER BY version_no DESC`,
      [mp.userId, reviewMonth]
    ),
  ]);

  const defaultScopes: AiReviewScope[] = collected.activeFamily
    ? ['finance', 'family']
    : ['finance'];
  const liveGate = evaluateAiReviewGate({
    minRecordedDays,
    authorizedScopes: defaultScopes,
    recordedDatesByScope: collected.recordedDatesByScope,
  });

  const normalizedVersions = reviewRows.map((r) => ({
    id: r.id,
    reviewMonth: r.review_month.trim(),
    versionNo: Number(r.version_no),
    authorizedScopes: r.authorized_scopes,
    recordedDaysByScope: r.recorded_days_by_scope,
    gatePassed: Boolean(r.gate_passed),
    budgetSnapshot: r.budget_snapshot,
    reportPayload: r.report_payload,
    actionDrafts: r.action_drafts,
    modelName: r.model_name,
    createdAt: r.created_at,
  }));

  return c.json({
    reviewMonth,
    minRecordedDays,
    hasActiveFamily: Boolean(collected.activeFamily),
    partnerSharesSummaryToAi: collected.activeFamily?.partnerSharesSummaryToAi ?? false,
    liveGate,
    latestReview: normalizedVersions[0] ?? null,
    versions: normalizedVersions,
  });
});

mpAiReviewRoutes.post(
  '/ai/reviews/generate',
  zValidator('json', GenerateAiReviewSchema),
  async (c) => {
    const start = Date.now();
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const body = c.req.valid('json');
    const { reviewMonth, authorizedScopes } = body;

    const sanitizedQuestion = body.question ? sanitizeTextForAi(body.question) : null;

    const [minRecordedDays, collected, cfgRows, salaries, monthBudgets, monthTxRows, accounts, prevVerRows] =
      await Promise.all([
        loadMinRecordedDays(db),
        collectRecordedDatesByScope({
          db,
          userId: mp.userId,
          ledgerId: mp.ledgerId,
          reviewMonth,
        }),
        db.query<{ pro_model: string; timeout_ms: number; emergency_fallback: boolean }>(
          'SELECT pro_model, timeout_ms, emergency_fallback FROM public.ai_runtime_configs WHERE id = $1',
          ['global']
        ),
        db.query<{ effective_month: string; net_salary_cents: number }>(
          'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
          [mp.userId]
        ),
        db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
          'SELECT bucket_code, ratio_bp FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
          [mp.ledgerId, reviewMonth]
        ),
        db.query<{
          bucket_code: string;
          direction: 'income' | 'expense' | 'self_transfer';
          tx_kind: string;
          amount_cents: number;
          converted_expense_cents: number;
        }>(
          `SELECT bucket_code, direction, tx_kind, amount_cents, converted_expense_cents
           FROM public.transactions
           WHERE ledger_id = $1 AND budget_month = $2`,
          [mp.ledgerId, reviewMonth]
        ),
        loadAccountsWithBalance(db, mp.ledgerId),
        db.query<{ max_ver: number | string | null }>(
          'SELECT MAX(version_no) AS max_ver FROM public.ai_monthly_reviews WHERE user_id = $1 AND review_month = $2',
          [mp.userId, reviewMonth]
        ),
      ]);

    const cfg = cfgRows[0] ?? {
      pro_model: process.env.ZHIPU_PRO_MODEL?.trim() || 'glm-4-plus',
      timeout_ms: 8000,
      emergency_fallback: false,
    };

    const gate = evaluateAiReviewGate({
      minRecordedDays,
      authorizedScopes,
      recordedDatesByScope: collected.recordedDatesByScope,
    });

    // Build immutable frozen budget snapshot at review generation time (PRD §2.3 & §9)
    const effectiveSalaryCents =
      resolveEffectiveSalaryCents(
        reviewMonth,
        salaries.map((s) => ({
          effectiveMonth: s.effective_month.trim(),
          netSalaryCents: Number(s.net_salary_cents),
        }))
      ) ?? 0;

    const bucketInputs =
      monthBudgets.length === 5
        ? monthBudgets.map((b) => ({ code: b.bucket_code, ratioBp: Number(b.ratio_bp) }))
        : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));
    const alloc = computeBudgetAllocation(effectiveSalaryCents, bucketInputs);

    const spentByBucket = new Map<string, number>();
    for (const def of DEFAULT_BUDGET_BUCKETS) {
      const rowsForBucket = monthTxRows
        .filter((r) => r.bucket_code === def.code)
        .map((r) => ({
          direction: r.direction,
          txKind: (r.tx_kind as TransactionKind) || 'regular',
          amountCents: Number(r.amount_cents),
          convertedExpenseCents: Number(r.converted_expense_cents ?? 0),
        }));
      spentByBucket.set(def.code, computeBucketNetExpenseCents(rowsForBucket));
    }

    const totalNetExpenseCents = Array.from(spentByBucket.values()).reduce((s, v) => s + v, 0);
    const totalRegularIncomeCents = monthTxRows
      .filter((r) => r.direction === 'income' && (r.tx_kind || 'regular') === 'regular')
      .reduce((s, r) => s + Number(r.amount_cents), 0);
    const savingsStockCents = computeTotalSavingsCents(accounts).totalSavingsCents;

    const frozenBuckets = alloc.buckets.map((b) => {
      const def = DEFAULT_BUDGET_BUCKETS.find((d) => d.code === b.code);
      const spentCents = spentByBucket.get(b.code) ?? 0;
      return {
        code: b.code,
        name: def?.name ?? b.code,
        ratioBp: b.ratioBp,
        budgetCents: b.monthlyAmountCents,
        spentCents,
        overspent: b.monthlyAmountCents > 0 && spentCents > b.monthlyAmountCents,
      };
    });

    const budgetSnapshot = {
      capturedAt: new Date().toISOString(),
      reviewMonth,
      effectiveSalaryCents,
      expenseBudgetCents: alloc.expenseBudgetCents,
      totalNetExpenseCents,
      totalRegularIncomeCents,
      confirmedSavingsStockCents: savingsStockCents,
      buckets: frozenBuckets,
    };

    const blockedMap = new Map(gate.blockedScopes.map((b) => [b.scope, b]));

    const scopeAnalyses: Array<{
      scope: AiReviewScope;
      scopeLabel: string;
      gateBlocked: boolean;
      recordedDays: number;
      requiredDays: number;
      conclusion: string;
      evidence: string[];
    }> = [];

    const scopeLabels: Record<AiReviewScope, string> = {
      finance: '个人财务与预算执行',
      family: '双人家庭空间协作',
      career: '职业成长与长期目标',
      health: '时间与精力节律',
    };

    for (const scope of authorizedScopes) {
      const blocked = blockedMap.get(scope);
      if (blocked) {
        scopeAnalyses.push({
          scope,
          scopeLabel: scopeLabels[scope],
          gateBlocked: true,
          recordedDays: blocked.recordedDays,
          requiredDays: blocked.requiredDays,
          conclusion: blocked.gapMessage,
          evidence: [
            `${reviewMonth} 在「${scopeLabels[scope]}」维度仅统计到 ${blocked.recordedDays} 个不同自然日的已确认记录（门控要求 ≥ ${blocked.requiredDays} 天）。`,
            '根据防幻觉红线，系统已硬性拦截该维度的消费/趋势推断，不猜测未记录日期的支出或行为。',
          ],
        });
        continue;
      }

      if (scope === 'finance') {
        const overspentNames = frozenBuckets.filter((b) => b.overspent).map((b) => b.name);
        const netSavingsCents = (totalRegularIncomeCents || effectiveSalaryCents) - totalNetExpenseCents;
        scopeAnalyses.push({
          scope: 'finance',
          scopeLabel: scopeLabels.finance,
          gateBlocked: false,
          recordedDays: gate.recordedDaysByScope.finance,
          requiredDays: minRecordedDays,
          conclusion:
            overspentNames.length > 0
              ? `本月已实记 ${gate.recordedDaysByScope.finance} 个自然日，净支出 ¥${(totalNetExpenseCents / 100).toFixed(2)}，「${overspentNames.join('、')}」超出复盘时点预算额，当月净结余约 ¥${(netSavingsCents / 100).toFixed(2)}。`
              : `本月已实记 ${gate.recordedDaysByScope.finance} 个自然日，5 大预算桶均控制在复盘快照额度内，净支出 ¥${(totalNetExpenseCents / 100).toFixed(2)}，预计净储蓄节奏稳健。`,
          evidence: [
            `复盘冻结月薪基数：¥${(effectiveSalaryCents / 100).toFixed(2)}；月度预算总支出上限：¥${(alloc.expenseBudgetCents / 100).toFixed(2)}`,
            `本月已确认净支出（已扣除跨月退款并计入未报销转支出）：¥${(totalNetExpenseCents / 100).toFixed(2)}`,
            `当前已确认储蓄存量：¥${(savingsStockCents / 100).toFixed(2)}`,
          ],
        });
      } else if (scope === 'family') {
        const fam = collected.activeFamily;
        const partnerBoundaryNote = fam?.partnerSharesSummaryToAi
          ? `伴侣已开启脱敏汇总共享（家庭合计月收入基数 ¥${(((effectiveSalaryCents + (fam.partnerSummaryCents?.monthlySalaryCents ?? 0)) / 100)).toFixed(2)}），未读取任何伴侣私人流水、备注或未分享心愿`
          : '伴侣未开启摘要共享开关，严格仅基于本人及家庭共同账单生成（零读取伴侣私人数据）';
        scopeAnalyses.push({
          scope: 'family',
          scopeLabel: scopeLabels.family,
          gateBlocked: false,
          recordedDays: gate.recordedDaysByScope.family,
          requiredDays: minRecordedDays,
          conclusion: fam
            ? `家庭空间「${fam.name}」本月已实记 ${gate.recordedDaysByScope.family} 个自然日，共同账单累计支出 ¥${(fam.jointMonthSpentCents / 100).toFixed(2)}${fam.jointRentBudgetCents === null ? '（注意：共同房租预算待确认）' : ''}。`
            : `本月家庭维度已实记 ${gate.recordedDaysByScope.family} 天。`,
          evidence: [
            fam
              ? `共同账单当月累计：¥${(fam.jointMonthSpentCents / 100).toFixed(2)}；共同房租预算：${fam.jointRentBudgetCents !== null ? `¥${(fam.jointRentBudgetCents / 100).toFixed(2)}` : '待确认'}`
              : '当前未激活双人家庭空间',
            `隐私隔离校验：${partnerBoundaryNote}`,
          ],
        });
      } else if (scope === 'health') {
        const twoWeek = await loadUserTwoWeekSleepAndOvertime(
          db,
          mp.userId,
          `${reviewMonth}-25`
        );
        const evidenceLines = [
          `本月已确认健康与作息实记自然日：${gate.recordedDaysByScope.health} 天（满足 ≥ ${minRecordedDays} 天门控，未确认模板草稿已严格剔除）`,
          ...twoWeek.aiEvidenceLines,
        ];
        scopeAnalyses.push({
          scope: 'health',
          scopeLabel: scopeLabels.health,
          gateBlocked: false,
          recordedDays: gate.recordedDaysByScope.health,
          requiredDays: minRecordedDays,
          conclusion:
            twoWeek.aiEvidenceLines.length > 0
              ? `本月健康时间已实记 ${gate.recordedDaysByScope.health} 天；系统核对到连续两周恢复节律偏紧（${twoWeek.aiEvidenceLines[0]}）`
              : `本月「${scopeLabels.health}」已累计 ${gate.recordedDaysByScope.health} 个自然日有效确认记录，作息与恢复节奏平稳。`,
          evidence: evidenceLines,
        });
      } else {
        scopeAnalyses.push({
          scope,
          scopeLabel: scopeLabels[scope],
          gateBlocked: false,
          recordedDays: gate.recordedDaysByScope[scope],
          requiredDays: minRecordedDays,
          conclusion: `本月「${scopeLabels[scope]}」已累计 ${gate.recordedDaysByScope[scope]} 个自然日有效打卡记录，执行节奏持续推进。`,
          evidence: [`本月有效记录自然日：${gate.recordedDaysByScope[scope]} 天（满足 ≥ ${minRecordedDays} 天门控）`],
        });
      }
    }

    let llmHeadline: string | null = null;
    let actionDrafts: Array<{
      title: string;
      suggestedScope: AiReviewScope;
      reason: string;
    }> = [];

    if (gate.passedScopes.length > 0 && !cfg.emergency_fallback && process.env.ZHIPU_API_KEY?.trim()) {
      try {
        const baseUrl = (process.env.ZHIPU_BASE_URL?.trim() || DEFAULT_ZHIPU_BASE_URL).replace(/\/+$/, '');
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.ZHIPU_API_KEY.trim()}`,
          },
          body: JSON.stringify({
            model: cfg.pro_model.toLowerCase(),
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  '你是 LIBERTY 理性月度财务与人生复盘顾问。语气克制、客观、不鸡汤、不评判人格。严禁对 gateBlocked=true 的维度做任何趋势猜测。返回严格 JSON：{"headline":"一句话客观总评","drafts":[{"title":"下月可执行微调建议","suggestedScope":"finance","reason":"基于数据的简短依据"}]}。',
              },
              {
                role: 'user',
                content: JSON.stringify({
                  reviewMonth,
                  passedScopes: gate.passedScopes,
                  blockedScopes: gate.blockedScopes.map((b) => b.scope),
                  scopeAnalyses,
                  question: sanitizedQuestion?.sanitizedText ?? null,
                }),
              },
            ],
          }),
          signal: AbortSignal.timeout(Math.max(2500, Number(cfg.timeout_ms || 8000))),
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const content = json.choices?.[0]?.message?.content ?? '';
          const parsed = JSON.parse(
            content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
          ) as {
            headline?: string;
            drafts?: Array<{ title?: string; suggestedScope?: AiReviewScope; reason?: string }>;
          };
          if (parsed.headline) llmHeadline = String(parsed.headline).slice(0, 180);
          if (Array.isArray(parsed.drafts) && parsed.drafts.length > 0) {
            actionDrafts = parsed.drafts.slice(0, 3).map((d) => ({
              title: String(d.title || '复核下月预算与储蓄目标').slice(0, 120),
              suggestedScope:
                d.suggestedScope && ['finance', 'family', 'career', 'health'].includes(d.suggestedScope)
                  ? d.suggestedScope
                  : 'finance',
              reason: String(d.reason || '基于本月已确认复盘快照生成').slice(0, 160),
            }));
          }
        }
      } catch {
        // Smooth fallback to deterministic structured summary below
      }
    }

    if (actionDrafts.length === 0) {
      if (gate.passedScopes.includes('finance')) {
        const overspent = frozenBuckets.find((b) => b.overspent);
        actionDrafts.push({
          title: overspent
            ? `下月初复核「${overspent.name}」预算配比或设定每周弹性提醒`
            : `保持每月发薪日优先划转储蓄目标桶（当前储蓄率 ${(alloc.buckets.find((b) => b.code === 'savings')?.ratioBp ?? 3950) / 100}%）`,
          suggestedScope: 'finance',
          reason: overspent
            ? `本月「${overspent.name}」已用 ¥${(overspent.spentCents / 100).toFixed(2)}，高于复盘快照预算 ¥${(overspent.budgetCents / 100).toFixed(2)}`
            : '基于本月 5 大预算桶执行快照生成的稳健延续动作',
        });
      }
      if (gate.passedScopes.includes('family') && collected.activeFamily?.jointRentBudgetCents === null) {
        actionDrafts.push({
          title: '在家庭空间确认共同房租月预算，解锁真实家庭结余测算',
          suggestedScope: 'family',
          reason: '当前家庭共同房租尚未确认，系统不会将缺失房租按 ¥0 估算结余',
        });
      }
      if (gate.blockedScopes.length > 0) {
        actionDrafts.push({
          title: `下月保持至少 ${minRecordedDays} 个不同自然日随手记账或语音快记`,
          suggestedScope: gate.blockedScopes[0]!.scope,
          reason: gate.blockedScopes[0]!.gapMessage,
        });
      }
    }

    const summaryHeadline =
      llmHeadline ??
      (gate.passedScopes.length === 0
        ? `${reviewMonth} 授权维度记录天数未满 ${minRecordedDays} 天，已按防幻觉规则拦截趋势推断`
        : `${reviewMonth} 月度客观复盘已生成（覆盖 ${gate.passedScopes.length} 个达标维度${gate.blockedScopes.length > 0 ? `，${gate.blockedScopes.length} 个维度因记录不足拦截趋势推断` : ''}）`);

    const reportPayload = {
      summaryHeadline,
      questionAnswered: sanitizedQuestion?.sanitizedText ?? null,
      privacyAssurance:
        '仅使用本人已确认数据、共同空间账单及伴侣显式授权的脱敏汇总；零读取伴侣私人账单、私人备注与未分享心愿。',
      scopeAnalyses,
    };

    const nextVersionNo = Number(prevVerRows[0]?.max_ver ?? 0) + 1;
    const reviewId = `air_${randomUUID().slice(0, 12)}`;

    await db.exec(
      `INSERT INTO public.ai_monthly_reviews
        (id, user_id, ledger_id, review_month, version_no, authorized_scopes, recorded_days_by_scope,
         gate_passed, budget_snapshot, report_payload, action_drafts, model_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        reviewId,
        mp.userId,
        mp.ledgerId,
        reviewMonth,
        nextVersionNo,
        authorizedScopes,
        gate.recordedDaysByScope,
        gate.gatePassed,
        budgetSnapshot,
        reportPayload,
        actionDrafts,
        cfg.pro_model,
      ]
    );

    await logAiUsage(db, {
      userId: mp.userId,
      taskType: '月度客观复盘',
      modelName: cfg.pro_model,
      latencyMs: Date.now() - start,
      status: gate.passedScopes.length === 0 ? 'gate_blocked' : 'success',
      degradeReason: gate.blockedScopes.length > 0 ? gate.blockedScopes[0]!.gapMessage : null,
      sanitizedHits: sanitizedQuestion?.hits ?? 0,
    });

    return c.json(
      {
        id: reviewId,
        reviewMonth,
        versionNo: nextVersionNo,
        gate,
        budgetSnapshot,
        reportPayload,
        actionDrafts,
        modelName: cfg.pro_model,
      },
      201
    );
  }
);

mpAiReviewRoutes.post(
  '/ai/reviews/:id/adopt-draft',
  zValidator('json', AdoptAiActionDraftSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const reviewId = c.req.param('id');
    const body = c.req.valid('json');

    const revRows = await db.query<{
      id: string;
      action_drafts: Array<Record<string, unknown>>;
    }>(
      'SELECT id, action_drafts FROM public.ai_monthly_reviews WHERE id = $1 AND user_id = $2',
      [reviewId, mp.userId]
    );
    const rev = revRows[0];
    if (!rev) return c.json({ error: 'REVIEW_NOT_FOUND', message: '未找到该月度复盘报告' }, 404);

    const adoptedAt = new Date().toISOString();
    // PRD §9: 采纳结果仅保存在复盘记录中，不再写入已退出的 goal_actions；日常达成在月度目标日历中标记
    const updatedDrafts = Array.isArray(rev.action_drafts)
      ? rev.action_drafts.map((d, idx) =>
          idx === body.draftIndex ? { ...d, adopted: true, adoptedAt } : d
        )
      : [];
    await db.exec('UPDATE public.ai_monthly_reviews SET action_drafts = $2 WHERE id = $1 AND user_id = $3', [
      reviewId,
      updatedDrafts,
      mp.userId,
    ]);

    return c.json({
      ok: true,
      adopted: true,
      savedInReviewOnly: true,
      adoptedAt,
      prefillTitle: body.title,
    });
  }
);
