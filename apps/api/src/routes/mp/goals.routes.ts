import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  CreateGoalSchema,
  SaveGoalCalendarMarksSchema,
  UpdateGoalSchema,
  UpsertVisionSchema,
  computeGoalProgress,
  computeGoalTreeWithCalendar,
  computeTotalSavingsCents,
  validateGoalAmountQuantification,
  validateGoalCalendarMarkDate,
  validateGoalHierarchyAndBounds,
} from '@liberty/shared';
import type {
  GoalDailyMarkInput,
  GoalDailyMarkStatus,
  GoalFlowRecord,
  GoalLevel,
  GoalMetricType,
  GoalNodeInput,
  GoalTreeNodeWithProgress,
} from '@liberty/shared';
import { Hono } from 'hono';
import type { DbQueryExecutor } from '../../db/client';
import type { AppVariables, MpAuthContext } from '../../middleware/auth';
import { loadAccountsWithBalance, toIsoDate } from '../../services/ledger-helpers';

export const mpGoalRoutes = new Hono<{ Variables: AppVariables }>();

const DEFAULT_DIMENSIONS = ['finance', 'career', 'family', 'health'] as const;

function getChinaTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

interface HydratedGoalTreeNode extends GoalNodeInput {
  visionId: string | null;
  quantifyByAmount: boolean;
  calendarProgress: GoalTreeNodeWithProgress['calendarProgress'];
  amountProgress: GoalTreeNodeWithProgress['amountProgress'];
  childAnnualSummaries?: GoalTreeNodeWithProgress['childAnnualSummaries'];
  progress: {
    currentCents: number | null;
    targetCents: number | null;
    progressPercent: number;
  };
}

async function loadHydratedGoalTree(db: DbQueryExecutor, mp: MpAuthContext) {
  const [visionRows, goalRows, markRows, accounts, personalTxs, activeFamilyRows] = await Promise.all([
    db.query<{
      id: string;
      dimension: string;
      vision_statement: string;
      five_year_goal: string;
      target_year: number | null;
      updated_at: string;
    }>('SELECT * FROM public.life_visions WHERE user_id = $1 ORDER BY dimension ASC', [mp.userId]),
    db.query<{
      id: string;
      vision_id: string | null;
      parent_goal_id: string | null;
      level: GoalLevel;
      scope: 'personal' | 'family';
      title: string;
      quantify_by_amount: boolean;
      metric_type: GoalMetricType;
      target_cents: number | null;
      period_key: string;
      start_date: string;
      end_date: string;
      status: 'active' | 'completed' | 'archived';
    }>('SELECT * FROM public.life_goals WHERE user_id = $1 ORDER BY start_date ASC, created_at ASC', [mp.userId]),
    db.query<{
      goal_id: string;
      mark_date: string;
      status: GoalDailyMarkStatus;
    }>(
      'SELECT goal_id, mark_date, status FROM public.goal_daily_marks WHERE user_id = $1 ORDER BY mark_date ASC',
      [mp.userId]
    ),
    loadAccountsWithBalance(db, mp.ledgerId),
    db.query<{
      id: string;
      direction: 'income' | 'expense' | 'self_transfer';
      tx_kind: string;
      amount_cents: number;
      converted_expense_cents: number;
      occurred_on: string;
      budget_month: string;
      bonus_period: string | null;
      scope: 'personal' | 'family';
    }>(
      `SELECT id, direction, tx_kind, amount_cents, converted_expense_cents, occurred_on, budget_month, bonus_period, scope
       FROM public.transactions WHERE ledger_id = $1`,
      [mp.ledgerId]
    ),
    db.query<{ family_id: string; joint_ledger_id: string }>(
      `SELECT fm.family_id, fs.joint_ledger_id
       FROM public.family_members fm
       JOIN public.family_spaces fs ON fs.id = fm.family_id
       WHERE fm.user_id = $1 AND fm.status = 'active' AND fs.status = 'active' LIMIT 1`,
      [mp.userId]
    ),
  ]);

  const savings = computeTotalSavingsCents(accounts);
  let familySavingsStockCents = savings.totalSavingsCents;
  const flows: GoalFlowRecord[] = personalTxs.map((t) => ({
    id: t.id,
    direction: t.direction,
    txKind: (t.tx_kind as GoalFlowRecord['txKind']) || 'regular',
    amountCents: Number(t.amount_cents),
    convertedExpenseCents: Number(t.converted_expense_cents ?? 0),
    occurredOn: toIsoDate(t.occurred_on),
    budgetMonth: t.budget_month,
    bonusPeriod: t.bonus_period,
    scope: t.scope,
    familyInternalSign:
      t.tx_kind === 'family_transfer' ? (t.direction === 'expense' ? 1 : -1) : 0,
  }));

  const activeFamily = activeFamilyRows[0];
  if (activeFamily) {
    const [jointTxs, partnerMemberRows] = await Promise.all([
      db.query<{
        id: string;
        user_id: string;
        direction: 'income' | 'expense' | 'self_transfer';
        tx_kind: string;
        amount_cents: number;
        occurred_on: string;
        budget_month: string;
        bonus_period: string | null;
      }>(
        `SELECT id, user_id, direction, tx_kind, amount_cents, occurred_on, budget_month, bonus_period
         FROM public.transactions WHERE ledger_id = $1`,
        [activeFamily.joint_ledger_id]
      ),
      db.query<{ user_id: string }>(
        "SELECT user_id FROM public.family_members WHERE family_id = $1 AND status = 'active' AND user_id <> $2",
        [activeFamily.family_id, mp.userId]
      ),
    ]);

    for (const jt of jointTxs) {
      flows.push({
        id: jt.id,
        direction: jt.direction,
        txKind: (jt.tx_kind as GoalFlowRecord['txKind']) || 'regular',
        amountCents: Number(jt.amount_cents),
        occurredOn: toIsoDate(jt.occurred_on),
        budgetMonth: jt.budget_month,
        bonusPeriod: jt.bonus_period,
        scope: 'family',
        paidByCurrentUser: jt.user_id === mp.userId,
        familyInternalSign: 0,
      });
    }

    const partnerUserId = partnerMemberRows[0]?.user_id;
    if (partnerUserId) {
      const partnerLedgerRows = await db.query<{ id: string }>(
        "SELECT id FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default' LIMIT 1",
        [partnerUserId]
      );
      if (partnerLedgerRows[0]?.id) {
        const partnerAccounts = await loadAccountsWithBalance(db, partnerLedgerRows[0].id);
        familySavingsStockCents += computeTotalSavingsCents(partnerAccounts).totalSavingsCents;
      }
    }
  }

  const visionMap = new Map(visionRows.map((v) => [v.dimension, v]));
  const visions = DEFAULT_DIMENSIONS.map((dim) => {
    const existing = visionMap.get(dim);
    return {
      id: existing?.id ?? null,
      dimension: dim,
      visionStatement: existing?.vision_statement ?? '',
      fiveYearGoal: existing?.five_year_goal ?? '',
      targetYear: existing?.target_year ?? null,
    };
  });

  const goalInputs: GoalNodeInput[] = goalRows.map((g) => ({
    id: g.id,
    parentGoalId: g.parent_goal_id,
    level: g.level,
    scope: g.scope,
    title: g.title,
    quantifyByAmount: Boolean(g.quantify_by_amount),
    metricType: g.metric_type,
    targetCents: g.target_cents !== null ? Number(g.target_cents) : null,
    periodKey: g.period_key,
    startDate: toIsoDate(g.start_date),
    endDate: toIsoDate(g.end_date),
    status: g.status,
  }));

  const dailyMarks: GoalDailyMarkInput[] = markRows.map((m) => ({
    goalId: m.goal_id,
    markDate: toIsoDate(m.mark_date),
    status: m.status,
  }));

  const computedList = computeGoalTreeWithCalendar({
    goals: goalInputs,
    dailyMarks,
    confirmedSavingsStockCents: savings.totalSavingsCents,
    flows,
  });
  const computedById = new Map(computedList.map((item) => [item.goalId, item]));
  const rawById = new Map(goalRows.map((r) => [r.id, r]));

  const goals: HydratedGoalTreeNode[] = goalInputs.map((node) => {
    const computed = computedById.get(node.id)!;
    let amountProgress = computed.amountProgress;

    if (
      amountProgress &&
      node.scope === 'family' &&
      node.metricType === 'total_savings_stock'
    ) {
      const famProg = computeGoalProgress({
        goal: node,
        confirmedSavingsStockCents: familySavingsStockCents,
        flows,
      });
      amountProgress = {
        metricType: 'total_savings_stock',
        currentCents: famProg.currentCents ?? 0,
        targetCents: node.targetCents!,
        progressPercent: famProg.progressPercent,
        countedTxIds: famProg.countedTxIds,
      };
    }

    return {
      ...node,
      visionId: rawById.get(node.id)?.vision_id ?? null,
      quantifyByAmount: Boolean(node.quantifyByAmount),
      calendarProgress: computed.calendarProgress,
      amountProgress,
      ...(computed.childAnnualSummaries ? { childAnnualSummaries: computed.childAnnualSummaries } : {}),
      progress: {
        currentCents: amountProgress?.currentCents ?? null,
        targetCents: amountProgress?.targetCents ?? null,
        progressPercent: amountProgress?.progressPercent ?? computed.calendarProgress.progressPercent ?? 0,
      },
    };
  });

  return { visions, goals, dailyMarks };
}

mpGoalRoutes.get('/goals/tree', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const { visions, goals } = await loadHydratedGoalTree(db, mp);

  return c.json({
    today: getChinaTodayIso(),
    visions,
    goals,
    // Retired from active progress/UI per 2026-12-04 PRD §3; preserved as empty array for backward compat
    actions: [],
  });
});

mpGoalRoutes.put('/goals/visions', zValidator('json', UpsertVisionSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const id = `vis_${randomUUID().slice(0, 12)}`;

  await db.exec(
    `INSERT INTO public.life_visions (id, user_id, dimension, vision_statement, five_year_goal, target_year, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (user_id, dimension)
     DO UPDATE SET vision_statement = EXCLUDED.vision_statement,
                   five_year_goal = EXCLUDED.five_year_goal,
                   target_year = EXCLUDED.target_year,
                   updated_at = now()`,
    [id, mp.userId, body.dimension, body.visionStatement, body.fiveYearGoal, body.targetYear ?? null]
  );

  return c.json({ ok: true, dimension: body.dimension });
});

mpGoalRoutes.post('/goals', zValidator('json', CreateGoalSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  let parentGoal: { id: string; level: GoalLevel; startDate: string; endDate: string } | null = null;
  if (body.parentGoalId) {
    const pRows = await db.query<{
      id: string;
      level: GoalLevel;
      start_date: string;
      end_date: string;
    }>('SELECT id, level, start_date, end_date FROM public.life_goals WHERE id = $1 AND user_id = $2', [
      body.parentGoalId,
      mp.userId,
    ]);
    if (!pRows[0]) {
      return c.json({ error: 'PARENT_GOAL_NOT_FOUND', message: '上级目标不存在，请先保存上级目标' }, 404);
    }
    parentGoal = {
      id: pRows[0].id,
      level: pRows[0].level,
      startDate: toIsoDate(pRows[0].start_date),
      endDate: toIsoDate(pRows[0].end_date),
    };
  }

  const hierarchyCheck = validateGoalHierarchyAndBounds({
    level: body.level,
    startDate: body.startDate,
    endDate: body.endDate,
    parentGoal,
  });
  if (!hierarchyCheck.valid) {
    return c.json({ error: hierarchyCheck.code, message: hierarchyCheck.message }, 400);
  }

  const quantifyByAmount = Boolean(body.quantifyByAmount);
  const amountCheck = validateGoalAmountQuantification({
    quantifyByAmount,
    metricType: body.metricType,
    targetCents: body.targetCents ?? null,
  });
  if (!amountCheck.valid) {
    return c.json({ error: amountCheck.code, message: amountCheck.message }, 400);
  }

  const storedMetricType: GoalMetricType = quantifyByAmount ? body.metricType : 'qualitative_milestone';
  const storedTargetCents = quantifyByAmount ? (body.targetCents ?? null) : null;

  const id = `goal_${randomUUID().slice(0, 12)}`;
  await db.exec(
    `INSERT INTO public.life_goals
      (id, ledger_id, user_id, vision_id, parent_goal_id, level, scope, title, quantify_by_amount, metric_type, target_cents, period_key, start_date, end_date, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'active')`,
    [
      id,
      mp.ledgerId,
      mp.userId,
      body.visionId ?? null,
      body.parentGoalId ?? null,
      body.level,
      body.scope,
      body.title,
      quantifyByAmount,
      storedMetricType,
      storedTargetCents,
      body.periodKey,
      body.startDate,
      body.endDate,
    ]
  );

  return c.json({ id, ok: true, quantifyByAmount }, 201);
});

mpGoalRoutes.put('/goals/:id', zValidator('json', UpdateGoalSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const goalId = c.req.param('id');
  const body = c.req.valid('json');

  const curRows = await db.query<{
    id: string;
    parent_goal_id: string | null;
    level: GoalLevel;
    title: string;
    quantify_by_amount: boolean;
    metric_type: GoalMetricType;
    target_cents: number | null;
    start_date: string;
    end_date: string;
    status: string;
  }>('SELECT * FROM public.life_goals WHERE id = $1 AND user_id = $2', [goalId, mp.userId]);
  const cur = curRows[0];
  if (!cur) return c.json({ error: 'GOAL_NOT_FOUND', message: '目标不存在' }, 404);

  const nextStart = body.startDate ?? toIsoDate(cur.start_date);
  const nextEnd = body.endDate ?? toIsoDate(cur.end_date);

  let parentGoal: { id: string; level: GoalLevel; startDate: string; endDate: string } | null = null;
  if (cur.parent_goal_id) {
    const pRows = await db.query<{ id: string; level: GoalLevel; start_date: string; end_date: string }>(
      'SELECT id, level, start_date, end_date FROM public.life_goals WHERE id = $1 AND user_id = $2',
      [cur.parent_goal_id, mp.userId]
    );
    if (pRows[0]) {
      parentGoal = {
        id: pRows[0].id,
        level: pRows[0].level,
        startDate: toIsoDate(pRows[0].start_date),
        endDate: toIsoDate(pRows[0].end_date),
      };
    }
  }

  const hierarchyCheck = validateGoalHierarchyAndBounds({
    level: cur.level,
    startDate: nextStart,
    endDate: nextEnd,
    parentGoal,
  });
  if (!hierarchyCheck.valid) {
    return c.json({ error: hierarchyCheck.code, message: hierarchyCheck.message }, 400);
  }

  const nextQuantify =
    body.quantifyByAmount !== undefined ? body.quantifyByAmount : Boolean(cur.quantify_by_amount);
  const candidateMetric = body.metricType ?? cur.metric_type;
  const candidateTarget =
    body.targetCents !== undefined
      ? body.targetCents
      : cur.target_cents !== null
        ? Number(cur.target_cents)
        : null;

  const amountCheck = validateGoalAmountQuantification({
    quantifyByAmount: nextQuantify,
    metricType: candidateMetric,
    targetCents: candidateTarget,
  });
  if (!amountCheck.valid) {
    return c.json({ error: amountCheck.code, message: amountCheck.message }, 400);
  }

  const storedMetricType: GoalMetricType = nextQuantify ? candidateMetric : 'qualitative_milestone';
  const storedTargetCents = nextQuantify ? candidateTarget : null;

  // Switching quantify_by_amount or updating goal fields NEVER deletes goal_daily_marks
  await db.exec(
    `UPDATE public.life_goals
     SET title = $2,
         quantify_by_amount = $3,
         metric_type = $4,
         target_cents = $5,
         start_date = $6,
         end_date = $7,
         status = $8,
         updated_at = now()
     WHERE id = $1 AND user_id = $9`,
    [
      goalId,
      body.title ?? cur.title,
      nextQuantify,
      storedMetricType,
      storedTargetCents,
      nextStart,
      nextEnd,
      body.status ?? cur.status,
      mp.userId,
    ]
  );

  return c.json({ ok: true, quantifyByAmount: nextQuantify });
});

mpGoalRoutes.delete('/goals/:id', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const goalId = c.req.param('id');
  await db.exec('DELETE FROM public.life_goals WHERE id = $1 AND user_id = $2', [goalId, mp.userId]);
  return c.json({ ok: true });
});

function buildGoalAncestors(
  goalId: string,
  goalsById: Map<string, HydratedGoalTreeNode>
): Array<{
  id: string;
  level: GoalLevel;
  title: string;
  periodKey: string;
  calendarProgress: GoalTreeNodeWithProgress['calendarProgress'];
}> {
  const ancestors: Array<{
    id: string;
    level: GoalLevel;
    title: string;
    periodKey: string;
    calendarProgress: GoalTreeNodeWithProgress['calendarProgress'];
  }> = [];
  let cur = goalsById.get(goalId);
  let guard = 0;
  while (cur?.parentGoalId && guard < 6) {
    const parent = goalsById.get(cur.parentGoalId);
    if (!parent) break;
    ancestors.push({
      id: parent.id,
      level: parent.level,
      title: parent.title,
      periodKey: parent.periodKey,
      calendarProgress: parent.calendarProgress,
    });
    cur = parent;
    guard++;
  }
  return ancestors;
}

/**
 * PRD §19 月度目标日历读取接口
 */
mpGoalRoutes.get('/goals/:id/calendar', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const goalId = c.req.param('id');

  const { goals, dailyMarks } = await loadHydratedGoalTree(db, mp);
  const goalsById = new Map(goals.map((g) => [g.id, g]));
  const goal = goalsById.get(goalId);
  if (!goal) {
    return c.json({ error: 'GOAL_NOT_FOUND', message: '目标不存在' }, 404);
  }
  if (goal.level !== 'monthly') {
    return c.json({ error: 'GOAL_NOT_MONTHLY', message: '仅月度目标支持进入每日达成日历标记' }, 400);
  }

  const markMap: Record<string, GoalDailyMarkStatus> = {};
  for (const m of dailyMarks) {
    if (m.goalId === goal.id && m.markDate >= goal.startDate && m.markDate <= goal.endDate) {
      markMap[m.markDate] = m.status;
    }
  }

  return c.json({
    goal,
    yearMonth: goal.startDate.slice(0, 7),
    today: getChinaTodayIso(),
    dailyMarks: markMap,
    calendarProgress: goal.calendarProgress,
    amountProgress: goal.amountProgress,
    ancestors: buildGoalAncestors(goal.id, goalsById),
  });
});

/**
 * PRD §19 月度目标日历保存接口（事务批量写入 + 未来/范围外强校验 + 实时回传上级进度）
 */
mpGoalRoutes.put('/goals/:id/calendar', zValidator('json', SaveGoalCalendarMarksSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const goalId = c.req.param('id');
  const body = c.req.valid('json');

  const gRows = await db.query<{
    id: string;
    level: GoalLevel;
    start_date: string;
    end_date: string;
  }>('SELECT id, level, start_date, end_date FROM public.life_goals WHERE id = $1 AND user_id = $2', [
    goalId,
    mp.userId,
  ]);
  const targetGoal = gRows[0];
  if (!targetGoal) {
    return c.json({ error: 'GOAL_NOT_FOUND', message: '目标不存在' }, 404);
  }
  if (targetGoal.level !== 'monthly') {
    return c.json({ error: 'GOAL_NOT_MONTHLY', message: '仅月度目标支持保存每日达成日历' }, 400);
  }

  const startDate = toIsoDate(targetGoal.start_date);
  const endDate = toIsoDate(targetGoal.end_date);
  const today = getChinaTodayIso();

  for (const item of body.marks) {
    const valid = validateGoalCalendarMarkDate({
      markDate: item.date,
      startDate,
      endDate,
      today,
    });
    if (!valid.valid) {
      return c.json({ error: valid.code, message: valid.message }, 400);
    }
  }

  await db.transaction(async (tx) => {
    for (const item of body.marks) {
      if (item.status === 'unmarked') {
        await tx.exec(
          'DELETE FROM public.goal_daily_marks WHERE goal_id = $1 AND user_id = $2 AND mark_date = $3',
          [goalId, mp.userId, item.date]
        );
      } else {
        await tx.exec(
          `INSERT INTO public.goal_daily_marks (id, goal_id, user_id, mark_date, status, updated_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT (goal_id, mark_date)
           DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
          [`gdm_${randomUUID().slice(0, 12)}`, goalId, mp.userId, item.date, item.status]
        );
      }
    }
  });

  const { goals, dailyMarks } = await loadHydratedGoalTree(db, mp);
  const goalsById = new Map(goals.map((g) => [g.id, g]));
  const updatedGoal = goalsById.get(goalId)!;

  const markMap: Record<string, GoalDailyMarkStatus> = {};
  for (const m of dailyMarks) {
    if (m.goalId === goalId && m.markDate >= updatedGoal.startDate && m.markDate <= updatedGoal.endDate) {
      markMap[m.markDate] = m.status;
    }
  }

  return c.json({
    ok: true,
    today,
    yearMonth: updatedGoal.startDate.slice(0, 7),
    goal: updatedGoal,
    dailyMarks: markMap,
    calendarProgress: updatedGoal.calendarProgress,
    amountProgress: updatedGoal.amountProgress,
    ancestors: buildGoalAncestors(goalId, goalsById),
  });
});
