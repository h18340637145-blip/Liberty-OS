import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  CreateGoalActionSchema,
  CreateGoalSchema,
  UpdateGoalActionSchema,
  UpdateGoalSchema,
  UpsertVisionSchema,
  computeGoalProgress,
  computeTotalSavingsCents,
  validateGoalHierarchyAndBounds,
} from '@liberty/shared';
import type { GoalFlowRecord, GoalLevel, GoalMetricType, GoalNodeInput } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { loadAccountsWithBalance, toIsoDate } from '../../services/ledger-helpers';

export const mpGoalRoutes = new Hono<{ Variables: AppVariables }>();

const DEFAULT_DIMENSIONS = ['finance', 'career', 'family', 'health'] as const;

mpGoalRoutes.get('/goals/tree', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;

  const [visionRows, goalRows, actionRows, accounts, personalTxs, activeFamilyRows] = await Promise.all([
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
      metric_type: GoalMetricType;
      target_cents: number | null;
      period_key: string;
      start_date: string;
      end_date: string;
      status: 'active' | 'completed' | 'archived';
    }>('SELECT * FROM public.life_goals WHERE user_id = $1 ORDER BY start_date ASC, created_at ASC', [mp.userId]),
    db.query<{
      id: string;
      goal_id: string;
      title: string;
      scheduled_date: string;
      status: 'todo' | 'done' | 'skipped';
      completed_at: string | null;
    }>('SELECT * FROM public.goal_actions WHERE user_id = $1 ORDER BY scheduled_date ASC, created_at ASC', [mp.userId]),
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

  const actionCalcList = actionRows.map((a) => ({
    id: a.id,
    goalId: a.goal_id,
    status: a.status,
  }));

  const normalizedGoals: Array<
    GoalNodeInput & {
      visionId: string | null;
      progress: ReturnType<typeof computeGoalProgress>;
    }
  > = goalRows.map((g) => {
    const node: GoalNodeInput = {
      id: g.id,
      parentGoalId: g.parent_goal_id,
      level: g.level,
      scope: g.scope,
      title: g.title,
      metricType: g.metric_type,
      targetCents: g.target_cents !== null ? Number(g.target_cents) : null,
      periodKey: g.period_key,
      startDate: toIsoDate(g.start_date),
      endDate: toIsoDate(g.end_date),
      status: g.status,
    };
    const progress = computeGoalProgress({
      goal: node,
      confirmedSavingsStockCents: g.scope === 'family' ? familySavingsStockCents : savings.totalSavingsCents,
      flows,
      actions: actionCalcList,
    });
    return {
      ...node,
      visionId: g.vision_id,
      progress,
    };
  });

  const goalById = new Map(normalizedGoals.map((g) => [g.id, g]));

  function buildGoalLineage(goalId: string): Array<{ id: string; level: GoalLevel; title: string }> {
    const chain: Array<{ id: string; level: GoalLevel; title: string }> = [];
    let cur = goalById.get(goalId);
    let guard = 0;
    while (cur && guard < 8) {
      chain.unshift({ id: cur.id, level: cur.level, title: cur.title });
      cur = cur.parentGoalId ? goalById.get(cur.parentGoalId) : undefined;
      guard++;
    }
    return chain;
  }

  const actionsWithLineage = actionRows.map((a) => {
    const lineage = buildGoalLineage(a.goal_id);
    return {
      id: a.id,
      goalId: a.goal_id,
      title: a.title,
      scheduledDate: toIsoDate(a.scheduled_date),
      status: a.status,
      completedAt: a.completed_at,
      lineage,
      breadcrumbText: lineage.map((x) => x.title).join(' → '),
    };
  });

  return c.json({
    visions,
    goals: normalizedGoals,
    actions: actionsWithLineage,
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

  const check = validateGoalHierarchyAndBounds({
    level: body.level,
    startDate: body.startDate,
    endDate: body.endDate,
    parentGoal,
  });
  if (!check.valid) {
    return c.json({ error: check.code, message: check.message }, 400);
  }

  const id = `goal_${randomUUID().slice(0, 12)}`;
  await db.exec(
    `INSERT INTO public.life_goals
      (id, ledger_id, user_id, vision_id, parent_goal_id, level, scope, title, metric_type, target_cents, period_key, start_date, end_date, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'active')`,
    [
      id,
      mp.ledgerId,
      mp.userId,
      body.visionId ?? null,
      body.parentGoalId ?? null,
      body.level,
      body.scope,
      body.title,
      body.metricType,
      body.targetCents ?? null,
      body.periodKey,
      body.startDate,
      body.endDate,
    ]
  );

  return c.json({ id, ok: true }, 201);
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

  if (cur.parent_goal_id) {
    const pRows = await db.query<{ id: string; level: GoalLevel; start_date: string; end_date: string }>(
      'SELECT id, level, start_date, end_date FROM public.life_goals WHERE id = $1 AND user_id = $2',
      [cur.parent_goal_id, mp.userId]
    );
    if (pRows[0]) {
      const check = validateGoalHierarchyAndBounds({
        level: cur.level,
        startDate: nextStart,
        endDate: nextEnd,
        parentGoal: {
          id: pRows[0].id,
          level: pRows[0].level,
          startDate: toIsoDate(pRows[0].start_date),
          endDate: toIsoDate(pRows[0].end_date),
        },
      });
      if (!check.valid) return c.json({ error: check.code, message: check.message }, 400);
    }
  }

  await db.exec(
    `UPDATE public.life_goals
     SET title = $2, metric_type = $3, target_cents = $4, start_date = $5, end_date = $6, status = $7, updated_at = now()
     WHERE id = $1 AND user_id = $8`,
    [
      goalId,
      body.title ?? cur.title,
      body.metricType ?? cur.metric_type,
      body.targetCents !== undefined ? body.targetCents : cur.target_cents,
      nextStart,
      nextEnd,
      body.status ?? cur.status,
      mp.userId,
    ]
  );

  return c.json({ ok: true });
});

mpGoalRoutes.delete('/goals/:id', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const goalId = c.req.param('id');
  await db.exec('DELETE FROM public.life_goals WHERE id = $1 AND user_id = $2', [goalId, mp.userId]);
  return c.json({ ok: true });
});

mpGoalRoutes.post('/goals/:id/actions', zValidator('json', CreateGoalActionSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const goalId = c.req.param('id');
  const body = c.req.valid('json');

  const gRows = await db.query<{ id: string }>(
    'SELECT id FROM public.life_goals WHERE id = $1 AND user_id = $2',
    [goalId, mp.userId]
  );
  if (!gRows[0]) {
    return c.json({ error: 'GOAL_NOT_FOUND', message: '关联目标不存在，请先保存目标' }, 404);
  }

  const id = `act_${randomUUID().slice(0, 12)}`;
  await db.exec(
    `INSERT INTO public.goal_actions (id, goal_id, user_id, title, scheduled_date, status)
     VALUES ($1, $2, $3, $4, $5, 'todo')`,
    [id, goalId, mp.userId, body.title, body.scheduledDate]
  );

  return c.json({ id, ok: true }, 201);
});

mpGoalRoutes.put('/goals/actions/:actionId', zValidator('json', UpdateGoalActionSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const actionId = c.req.param('actionId');
  const body = c.req.valid('json');

  const rows = await db.query<{ title: string; scheduled_date: string; status: string }>(
    'SELECT title, scheduled_date, status FROM public.goal_actions WHERE id = $1 AND user_id = $2',
    [actionId, mp.userId]
  );
  const cur = rows[0];
  if (!cur) return c.json({ error: 'ACTION_NOT_FOUND', message: '未找到指定行动项' }, 404);

  const nextStatus = body.status ?? cur.status;
  const completedAt = nextStatus === 'done' ? new Date().toISOString() : null;

  await db.exec(
    `UPDATE public.goal_actions
     SET title = $2, scheduled_date = $3, status = $4, completed_at = $5, updated_at = now()
     WHERE id = $1 AND user_id = $6`,
    [
      actionId,
      body.title ?? cur.title,
      body.scheduledDate ?? toIsoDate(cur.scheduled_date),
      nextStatus,
      completedAt,
      mp.userId,
    ]
  );

  return c.json({ ok: true, status: nextStatus });
});

mpGoalRoutes.delete('/goals/actions/:actionId', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const actionId = c.req.param('actionId');
  await db.exec('DELETE FROM public.goal_actions WHERE id = $1 AND user_id = $2', [actionId, mp.userId]);
  return c.json({ ok: true });
});
