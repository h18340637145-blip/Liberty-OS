import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  CreateLearningOutputSchema,
  CreatePersonalProjectSchema,
  UpdateLearningOutputSchema,
  UpdatePersonalProjectSchema,
  UpsertCareerSkillSchema,
  computeProjectMetrics,
  evaluateProjectGovernance,
} from '@liberty/shared';
import type { PersonalProjectStatus, ProjectFlowInput } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { toIsoDate } from '../../services/ledger-helpers';

export const mpCareerRoutes = new Hono<{ Variables: AppVariables }>();

async function loadProjectParams(db: AppVariables['db']): Promise<{ wipLimit: number; staleDays: number }> {
  const rows = await db.query<{ project_wip_limit: number; project_stale_days: number }>(
    "SELECT project_wip_limit, project_stale_days FROM public.system_params WHERE id = 'global' LIMIT 1"
  );
  return {
    wipLimit: Number(rows[0]?.project_wip_limit ?? 2),
    staleDays: Number(rows[0]?.project_stale_days ?? 30),
  };
}

mpCareerRoutes.get('/career/overview', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const today = new Date().toISOString().slice(0, 10);

  const [profileRows, skills, learningOutputs, projects, projectTxs, confirmedBlocks, sysParams] =
    await Promise.all([
      db.query<{ role_title: string }>('SELECT role_title FROM public.user_profiles WHERE user_id = $1', [
        mp.userId,
      ]),
      db.query<{
        id: string;
        target_role: string;
        transition_months: number | null;
        skill_name: string;
        current_level: number;
        target_level: number;
        sort_order: number;
      }>('SELECT * FROM public.career_skills WHERE user_id = $1 ORDER BY sort_order ASC, updated_at DESC', [
        mp.userId,
      ]),
      db.query<{
        id: string;
        skill_id: string | null;
        title: string;
        progress_percent: number;
        artifact_url: string | null;
        last_studied_on: string | null;
      }>('SELECT * FROM public.learning_outputs WHERE user_id = $1 ORDER BY updated_at DESC', [mp.userId]),
      db.query<{
        id: string;
        name: string;
        status: PersonalProjectStatus;
        hypothesis: string;
        stage_feedback: string;
        last_active_on: string | null;
        created_at: string;
      }>('SELECT * FROM public.personal_projects WHERE user_id = $1 ORDER BY updated_at DESC', [mp.userId]),
      db.query<{
        id: string;
        project_id: string | null;
        direction: 'income' | 'expense' | 'self_transfer';
        tx_kind: string | null;
        category_code: string;
        amount_cents: number;
        converted_expense_cents: number | null;
      }>(
        'SELECT id, project_id, direction, tx_kind, category_code, amount_cents, converted_expense_cents FROM public.transactions WHERE ledger_id = $1 AND project_id IS NOT NULL',
        [mp.ledgerId]
      ),
      db.query<{
        id: string;
        project_id: string | null;
        record_date: string;
        duration_minutes: number;
        is_confirmed: boolean;
        source: 'template_draft' | 'manual' | 'voice';
      }>(
        'SELECT id, project_id, record_date, duration_minutes, is_confirmed, source FROM public.time_blocks WHERE user_id = $1 AND project_id IS NOT NULL AND is_confirmed = TRUE',
        [mp.userId]
      ),
      loadProjectParams(db),
    ]);

  const flowInputs: ProjectFlowInput[] = projectTxs.map((t) => ({
    id: t.id,
    projectId: t.project_id,
    direction: t.direction,
    txKind: (t.tx_kind as ProjectFlowInput['txKind']) ?? 'regular',
    categoryCode: t.category_code,
    amountCents: Number(t.amount_cents),
    convertedExpenseCents: Number(t.converted_expense_cents ?? 0),
  }));

  const blockInputs = confirmedBlocks.map((b) => ({
    id: b.id,
    projectId: b.project_id,
    durationMinutes: Number(b.duration_minutes),
    isConfirmed: Boolean(b.is_confirmed),
    source: b.source,
  }));

  const latestConfirmedDateByProject = new Map<string, string>();
  for (const b of confirmedBlocks) {
    if (!b.project_id || !b.is_confirmed) continue;
    const d = toIsoDate(b.record_date);
    const prev = latestConfirmedDateByProject.get(b.project_id);
    if (!prev || d > prev) latestConfirmedDateByProject.set(b.project_id, d);
  }

  const enrichedProjects = projects.map((p) => {
    const metrics = computeProjectMetrics({
      projectId: p.id,
      flows: flowInputs,
      timeBlocks: blockInputs,
    });
    const dbLastActive = p.last_active_on ? toIsoDate(p.last_active_on) : null;
    const blockLastActive = latestConfirmedDateByProject.get(p.id) ?? null;
    const effectiveLastActive =
      dbLastActive && blockLastActive
        ? dbLastActive > blockLastActive
          ? dbLastActive
          : blockLastActive
        : (dbLastActive ?? blockLastActive);

    return {
      id: p.id,
      name: p.name,
      status: p.status,
      hypothesis: p.hypothesis,
      stageFeedback: p.stage_feedback,
      lastActiveOn: effectiveLastActive,
      createdAt: toIsoDate(p.created_at),
      metrics,
    };
  });

  const governance = evaluateProjectGovernance({
    today,
    wipLimit: sysParams.wipLimit,
    staleDays: sysParams.staleDays,
    projects: enrichedProjects.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      lastActiveOn: p.lastActiveOn,
      createdAt: p.createdAt,
    })),
  });

  return c.json({
    currentRole: profileRows[0]?.role_title ?? '',
    targetRole: skills[0]?.target_role ?? '',
    transitionMonths: skills[0]?.transition_months ?? null,
    skills: skills.map((s) => ({
      id: s.id,
      targetRole: s.target_role,
      transitionMonths: s.transition_months,
      skillName: s.skill_name,
      currentLevel: Number(s.current_level),
      targetLevel: Number(s.target_level),
      gap: Math.max(0, Number(s.target_level) - Number(s.current_level)),
    })),
    learningOutputs: learningOutputs.map((l) => ({
      id: l.id,
      skillId: l.skill_id,
      title: l.title,
      progressPercent: Number(l.progress_percent),
      artifactUrl: l.artifact_url,
      lastStudiedOn: l.last_studied_on ? toIsoDate(l.last_studied_on) : null,
    })),
    projects: enrichedProjects,
    governance,
  });
});

mpCareerRoutes.post('/career/skills', zValidator('json', UpsertCareerSkillSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const id = `sk_${randomUUID().slice(0, 12)}`;

  await db.exec(
    `INSERT INTO public.career_skills
      (id, user_id, target_role, transition_months, skill_name, current_level, target_level, sort_order, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (user_id, skill_name)
     DO UPDATE SET target_role = EXCLUDED.target_role, transition_months = EXCLUDED.transition_months,
                   current_level = EXCLUDED.current_level, target_level = EXCLUDED.target_level, updated_at = now()`,
    [
      id,
      mp.userId,
      body.targetRole,
      body.transitionMonths ?? null,
      body.skillName,
      body.currentLevel,
      body.targetLevel,
      body.sortOrder,
    ]
  );

  const saved = await db.query<{ id: string }>(
    'SELECT id FROM public.career_skills WHERE user_id = $1 AND skill_name = $2',
    [mp.userId, body.skillName]
  );
  return c.json({ ok: true, id: saved[0]?.id ?? id }, 201);
});

mpCareerRoutes.delete('/career/skills/:id', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  await db.exec('DELETE FROM public.career_skills WHERE id = $1 AND user_id = $2', [
    c.req.param('id'),
    mp.userId,
  ]);
  return c.json({ ok: true });
});

mpCareerRoutes.post('/career/learning-outputs', zValidator('json', CreateLearningOutputSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const id = `lo_${randomUUID().slice(0, 12)}`;

  await db.exec(
    `INSERT INTO public.learning_outputs
      (id, user_id, skill_id, title, progress_percent, artifact_url, last_studied_on, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
    [
      id,
      mp.userId,
      body.skillId ?? null,
      body.title,
      body.progressPercent,
      body.artifactUrl ?? null,
      body.lastStudiedOn ?? new Date().toISOString().slice(0, 10),
    ]
  );
  return c.json({ ok: true, id }, 201);
});

mpCareerRoutes.put('/career/learning-outputs/:id', zValidator('json', UpdateLearningOutputSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const id = c.req.param('id');
  const body = c.req.valid('json');

  const rows = await db.query<{
    title: string;
    progress_percent: number;
    artifact_url: string | null;
    last_studied_on: string | null;
  }>('SELECT title, progress_percent, artifact_url, last_studied_on FROM public.learning_outputs WHERE id = $1 AND user_id = $2', [
    id,
    mp.userId,
  ]);
  const cur = rows[0];
  if (!cur) return c.json({ error: 'NOT_FOUND', message: '未找到学习产出记录' }, 404);

  await db.exec(
    `UPDATE public.learning_outputs
     SET title = $3, progress_percent = $4, artifact_url = $5, last_studied_on = $6, updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [
      id,
      mp.userId,
      body.title ?? cur.title,
      body.progressPercent ?? Number(cur.progress_percent),
      body.artifactUrl !== undefined ? body.artifactUrl : cur.artifact_url,
      body.lastStudiedOn !== undefined
        ? body.lastStudiedOn
        : cur.last_studied_on
          ? toIsoDate(cur.last_studied_on)
          : null,
    ]
  );
  return c.json({ ok: true });
});

mpCareerRoutes.post('/career/projects', zValidator('json', CreatePersonalProjectSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  if (body.status === 'validating' || body.status === 'running') {
    const [{ wipLimit }, activeCntRows] = await Promise.all([
      loadProjectParams(db),
      db.query<{ cnt: number | string }>(
        "SELECT count(*)::int AS cnt FROM public.personal_projects WHERE user_id = $1 AND status IN ('validating', 'running')",
        [mp.userId]
      ),
    ]);
    const curWip = Number(activeCntRows[0]?.cnt ?? 0);
    if (curWip >= wipLimit && !body.confirmExceedWip) {
      return c.json(
        {
          error: 'WIP_LIMIT_WARNING',
          wipLimit,
          currentActiveCount: curWip,
          message: `当前已有 ${curWip} 个「验证中/运行中」并行项目（上限 ${wipLimit} 个）。请确认是否继续并行推进，或先设为「构想中/已暂停」。`,
        },
        409
      );
    }
  }

  const id = `proj_${randomUUID().slice(0, 12)}`;
  const today = new Date().toISOString().slice(0, 10);
  await db.exec(
    `INSERT INTO public.personal_projects
      (id, user_id, ledger_id, name, status, hypothesis, stage_feedback, last_active_on, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
    [id, mp.userId, mp.ledgerId, body.name, body.status, body.hypothesis, body.stageFeedback, today]
  );
  return c.json({ ok: true, id }, 201);
});

mpCareerRoutes.put('/career/projects/:id', zValidator('json', UpdatePersonalProjectSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const id = c.req.param('id');
  const body = c.req.valid('json');

  const existing = await db.query<{
    id: string;
    name: string;
    status: PersonalProjectStatus;
    hypothesis: string;
    stage_feedback: string;
  }>('SELECT id, name, status, hypothesis, stage_feedback FROM public.personal_projects WHERE id = $1 AND user_id = $2', [
    id,
    mp.userId,
  ]);
  const cur = existing[0];
  if (!cur) return c.json({ error: 'PROJECT_NOT_FOUND', message: '未找到对应个人项目' }, 404);

  const nextStatus = body.status ?? cur.status;
  const enteringActive =
    (nextStatus === 'validating' || nextStatus === 'running') &&
    cur.status !== 'validating' &&
    cur.status !== 'running';

  if (enteringActive && !body.confirmExceedWip) {
    const [{ wipLimit }, activeCntRows] = await Promise.all([
      loadProjectParams(db),
      db.query<{ cnt: number | string }>(
        "SELECT count(*)::int AS cnt FROM public.personal_projects WHERE user_id = $1 AND status IN ('validating', 'running') AND id <> $2",
        [mp.userId, id]
      ),
    ]);
    const curWip = Number(activeCntRows[0]?.cnt ?? 0);
    if (curWip >= wipLimit) {
      return c.json(
        {
          error: 'WIP_LIMIT_WARNING',
          wipLimit,
          currentActiveCount: curWip,
          message: `当前已有 ${curWip} 个并行活跃项目（上限 ${wipLimit} 个），请确认继续推进或先暂停现有项目。`,
        },
        409
      );
    }
  }

  await db.exec(
    `UPDATE public.personal_projects
     SET name = $3, status = $4, hypothesis = $5, stage_feedback = $6, last_active_on = CURRENT_DATE, updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [
      id,
      mp.userId,
      body.name ?? cur.name,
      nextStatus,
      body.hypothesis ?? cur.hypothesis,
      body.stageFeedback ?? cur.stage_feedback,
    ]
  );

  return c.json({ ok: true, id, status: nextStatus });
});
