import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  SaveDailyTimeBlocksSchema,
  UpsertDailyHealthLogSchema,
  UpsertScheduleTemplateSchema,
  computeWeekly168Summary,
  evaluateTwoWeekSleepAndOvertime,
  validateDailyTimeBlocks,
} from '@liberty/shared';
import type {
  AutonomousSubType,
  TimeBlockCategory,
  TwoWeekSleepAndOvertimeResult,
} from '@liberty/shared';
import { Hono } from 'hono';
import type { DbQueryExecutor } from '../../db/client';
import type { AppVariables } from '../../middleware/auth';
import { toIsoDate } from '../../services/ledger-helpers';

export const mpTimeHealthRoutes = new Hono<{ Variables: AppVariables }>();

const DEFAULT_WORKDAY_BLOCKS = [
  { category: 'sleep' as const, subType: null, startMinute: 0, endMinute: 450, durationMinutes: 450, label: '睡眠 7.5h' },
  { category: 'work_commute' as const, subType: null, startMinute: 480, endMinute: 1110, durationMinutes: 630, label: '工作与通勤 10.5h' },
  { category: 'chores' as const, subType: null, startMinute: 1110, endMinute: 1230, durationMinutes: 120, label: '日常杂务 2h' },
  { category: 'autonomous' as const, subType: 'study' as const, startMinute: null, endMinute: null, durationMinutes: 240, label: '自主支配待分配 4h' },
];

const DEFAULT_RESTDAY_BLOCKS = [
  { category: 'sleep' as const, subType: null, startMinute: 0, endMinute: 510, durationMinutes: 510, label: '睡眠 8.5h' },
  { category: 'family_social' as const, subType: null, startMinute: null, endMinute: null, durationMinutes: 240, label: '家庭与社交 4h' },
  { category: 'chores' as const, subType: null, startMinute: null, endMinute: null, durationMinutes: 150, label: '生活整理 2.5h' },
  { category: 'autonomous' as const, subType: 'project' as const, startMinute: null, endMinute: null, durationMinutes: 540, label: '自主时间 9h' },
];

function getWeekBoundsIsoUtc(isoDate: string): { weekStart: string; weekEnd: string; isRestday: boolean } {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  const d = Number.isNaN(ms) ? new Date() : new Date(ms);
  const dow = d.getUTCDay(); // 0=Sun, 1=Mon...6=Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const mon = new Date(d.getTime() + offsetToMon * 86_400_000);
  const sun = new Date(mon.getTime() + 6 * 86_400_000);
  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  return {
    weekStart: fmt(mon),
    weekEnd: fmt(sun),
    isRestday: dow === 0 || dow === 6,
  };
}

function addDaysUtc(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  const dt = new Date(ms + deltaDays * 86_400_000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export async function loadUserTwoWeekSleepAndOvertime(
  db: DbQueryExecutor,
  userId: string,
  anchorDate: string
): Promise<TwoWeekSleepAndOvertimeResult> {
  const { weekStart: curWeekStart } = getWeekBoundsIsoUtc(anchorDate);
  // Look at the 2 latest active/completed week windows up through the anchor week
  const week2Start = curWeekStart;
  const week2End = addDaysUtc(curWeekStart, 6);
  const week1Start = addDaysUtc(curWeekStart, -7);
  const week1End = addDaysUtc(curWeekStart, -1);

  const [sysRows, tplRows, healthRows, blockRows] = await Promise.all([
    db.query<{ sleep_alert_hours: number | string }>(
      "SELECT sleep_alert_hours FROM public.system_params WHERE id = 'global' LIMIT 1"
    ),
    db.query<{ day_type: string; blocks: Array<{ category: string; durationMinutes?: number }> }>(
      "SELECT day_type, blocks FROM public.schedule_templates WHERE user_id = $1 AND day_type = 'workday' LIMIT 1",
      [userId]
    ),
    db.query<{ record_date: string; sleep_hours: number | string | null; is_confirmed: boolean }>(
      'SELECT record_date, sleep_hours, is_confirmed FROM public.daily_health_logs WHERE user_id = $1 AND record_date >= $2 AND record_date <= $3',
      [userId, week1Start, week2End]
    ),
    db.query<{
      record_date: string;
      category: TimeBlockCategory;
      duration_minutes: number;
      is_confirmed: boolean;
      is_overtime?: boolean;
    }>(
      'SELECT record_date, category, duration_minutes, is_confirmed, is_overtime FROM public.time_blocks WHERE user_id = $1 AND record_date >= $2 AND record_date <= $3',
      [userId, week1Start, week2End]
    ),
  ]);

  const sleepAlertHours = Number(sysRows[0]?.sleep_alert_hours ?? 6.5);
  const rawWorkTpl = Array.isArray(tplRows[0]?.blocks) ? tplRows[0]!.blocks : DEFAULT_WORKDAY_BLOCKS;
  const workdayPlannedWorkMinutes = rawWorkTpl
    .filter((b) => b.category === 'work_commute')
    .reduce((s, b) => s + Number(b.durationMinutes ?? 0), 0);

  return evaluateTwoWeekSleepAndOvertime({
    sleepAlertHours,
    workdayPlannedWorkMinutes: workdayPlannedWorkMinutes || 540,
    week1Range: { start: week1Start, end: week1End },
    week2Range: { start: week2Start, end: week2End },
    healthLogs: healthRows.map((h) => ({
      recordDate: toIsoDate(h.record_date),
      sleepHours: h.sleep_hours !== null ? Number(h.sleep_hours) : null,
      isConfirmed: Boolean(h.is_confirmed),
    })),
    timeBlocks: blockRows.map((b) => ({
      recordDate: toIsoDate(b.record_date),
      category: b.category,
      durationMinutes: Number(b.duration_minutes),
      isConfirmed: Boolean(b.is_confirmed),
      isOvertime: Boolean(b.is_overtime),
    })),
  });
}

mpTimeHealthRoutes.get('/time-health/overview', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const targetDate = c.req.query('date') ?? new Date().toISOString().slice(0, 10);
  const { weekStart, weekEnd, isRestday } = getWeekBoundsIsoUtc(targetDate);

  const [tplRows, weekBlocks, recentHealth, projects, twoWeekCheck, dayOverrides] = await Promise.all([
    db.query<{ day_type: 'workday' | 'restday'; blocks: unknown }>(
      'SELECT day_type, blocks FROM public.schedule_templates WHERE user_id = $1',
      [mp.userId]
    ),
    db.query<{
      id: string;
      record_date: string;
      category: TimeBlockCategory;
      sub_type: AutonomousSubType | null;
      project_id: string | null;
      start_minute: number | null;
      end_minute: number | null;
      duration_minutes: number;
      is_confirmed: boolean;
      is_overtime?: boolean;
      source: 'template_draft' | 'manual' | 'voice';
      note: string | null;
    }>('SELECT * FROM public.time_blocks WHERE user_id = $1 AND record_date >= $2 AND record_date <= $3 ORDER BY record_date ASC, start_minute ASC NULLS LAST', [
      mp.userId,
      weekStart,
      weekEnd,
    ]),
    db.query<{
      id: string;
      record_date: string;
      sleep_hours: number | string | null;
      exercise_summary: string;
      exercise_minutes: number;
      energy_state: 'energetic' | 'tired' | 'sick';
      medical_memo: string | null;
      is_confirmed: boolean;
    }>('SELECT * FROM public.daily_health_logs WHERE user_id = $1 ORDER BY record_date DESC LIMIT 14', [
      mp.userId,
    ]),
    db.query<{ id: string; name: string }>(
      "SELECT id, name FROM public.personal_projects WHERE user_id = $1 AND status <> 'archived'",
      [mp.userId]
    ),
    loadUserTwoWeekSleepAndOvertime(db, mp.userId, targetDate),
    db.query<{ is_cleared: boolean }>(
      'SELECT is_cleared FROM public.time_block_day_overrides WHERE user_id = $1 AND record_date = $2',
      [mp.userId, targetDate]
    ),
  ]);

  const workdayTpl = tplRows.find((t) => t.day_type === 'workday');
  const restdayTpl = tplRows.find((t) => t.day_type === 'restday');
  const workdayBlocks = Array.isArray(workdayTpl?.blocks) ? workdayTpl.blocks : DEFAULT_WORKDAY_BLOCKS;
  const restdayBlocks = Array.isArray(restdayTpl?.blocks) ? restdayTpl.blocks : DEFAULT_RESTDAY_BLOCKS;

  const savedDayBlocks = weekBlocks
    .filter((b) => toIsoDate(b.record_date) === targetDate)
    .map((b) => ({
      id: b.id,
      recordDate: toIsoDate(b.record_date),
      category: b.category,
      subType: b.sub_type,
      projectId: b.project_id,
      startMinute: b.start_minute !== null ? Number(b.start_minute) : null,
      endMinute: b.end_minute !== null ? Number(b.end_minute) : null,
      durationMinutes: Number(b.duration_minutes),
      isConfirmed: Boolean(b.is_confirmed),
      isOvertime: Boolean(b.is_overtime),
      source: b.source,
      note: b.note ?? '',
    }));

  const activeTemplateBlocks = isRestday ? restdayBlocks : workdayBlocks;
  const dayWasCleared = dayOverrides[0]?.is_cleared === true;
  const dayBlocks =
    savedDayBlocks.length > 0 || dayWasCleared
      ? savedDayBlocks
      : (activeTemplateBlocks as Array<Record<string, unknown>>).map((tb, idx) => ({
          id: `draft_${targetDate}_${idx}`,
          recordDate: targetDate,
          category: String(tb.category || 'autonomous') as TimeBlockCategory,
          subType: (tb.subType as AutonomousSubType | null) ?? null,
          projectId: null,
          startMinute: typeof tb.startMinute === 'number' ? tb.startMinute : null,
          endMinute: typeof tb.endMinute === 'number' ? tb.endMinute : null,
          durationMinutes: Number(tb.durationMinutes || 60),
          isConfirmed: false,
          isOvertime: false,
          source: 'template_draft' as const,
          note: String(tb.label || '模板预填 · 待确认'),
        }));

  const dayIsConfirmed = savedDayBlocks.length > 0 && savedDayBlocks.every((b) => b.isConfirmed);

  const weekly168 = computeWeekly168Summary({
    weekStart,
    weekEnd,
    targetAutonomousHours: 28,
    blocks: weekBlocks.map((b) => ({
      id: b.id,
      recordDate: toIsoDate(b.record_date),
      category: b.category,
      subType: b.sub_type,
      projectId: b.project_id,
      durationMinutes: Number(b.duration_minutes),
      isConfirmed: Boolean(b.is_confirmed),
    })),
  });

  const dayHealthRow = recentHealth.find((h) => toIsoDate(h.record_date) === targetDate);

  return c.json({
    targetDate,
    dayType: isRestday ? 'restday' : 'workday',
    dayIsConfirmed,
    dayWasCleared,
    templates: {
      workday: workdayBlocks,
      restday: restdayBlocks,
    },
    dayBlocks,
    weekly168,
    dayHealthLog: dayHealthRow
      ? {
          recordDate: toIsoDate(dayHealthRow.record_date),
          sleepHours: dayHealthRow.sleep_hours !== null ? Number(dayHealthRow.sleep_hours) : null,
          exerciseSummary: dayHealthRow.exercise_summary,
          exerciseMinutes: Number(dayHealthRow.exercise_minutes),
          energyState: dayHealthRow.energy_state,
          medicalMemo: dayHealthRow.medical_memo,
          isConfirmed: Boolean(dayHealthRow.is_confirmed),
        }
      : null,
    recentHealthLogs: recentHealth.map((h) => ({
      id: h.id,
      recordDate: toIsoDate(h.record_date),
      sleepHours: h.sleep_hours !== null ? Number(h.sleep_hours) : null,
      exerciseSummary: h.exercise_summary,
      exerciseMinutes: Number(h.exercise_minutes),
      energyState: h.energy_state,
      isConfirmed: Boolean(h.is_confirmed),
    })),
    projects,
    twoWeekCheck,
  });
});

mpTimeHealthRoutes.put('/time-health/templates', zValidator('json', UpsertScheduleTemplateSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const check = validateDailyTimeBlocks(body.blocks);
  if (!check.valid) {
    return c.json({ error: check.code, message: check.message }, 400);
  }

  await db.exec(
    `INSERT INTO public.schedule_templates (id, user_id, day_type, blocks, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, day_type)
     DO UPDATE SET blocks = EXCLUDED.blocks, updated_at = now()`,
    [`stpl_${randomUUID().slice(0, 12)}`, mp.userId, body.dayType, body.blocks]
  );

  return c.json({ ok: true, dayType: body.dayType, totalMinutes: check.totalMinutes });
});

mpTimeHealthRoutes.put('/time-health/day-blocks', zValidator('json', SaveDailyTimeBlocksSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const check = validateDailyTimeBlocks(body.blocks);
  if (!check.valid) {
    return c.json({ error: check.code, message: check.message }, 400);
  }

  const touchedProjectIds = Array.from(
    new Set(body.blocks.map((b) => b.projectId).filter((id): id is string => Boolean(id)))
  );

  await db.transaction(async (tx) => {
    // 同日确认与清空通过同一行的更新串行执行。
    await tx.exec(
      `INSERT INTO public.time_block_day_overrides (user_id, record_date, is_cleared)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, record_date) DO UPDATE SET is_cleared = EXCLUDED.is_cleared`,
      [mp.userId, body.recordDate, body.blocks.length === 0]
    );
    await tx.exec('DELETE FROM public.time_blocks WHERE user_id = $1 AND record_date = $2', [
      mp.userId,
      body.recordDate,
    ]);

    for (const b of body.blocks) {
      await tx.exec(
        `INSERT INTO public.time_blocks
          (id, user_id, record_date, category, sub_type, project_id, start_minute, end_minute,
           duration_minutes, is_confirmed, is_overtime, source, note, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10, $11, $12, now())`,
        [
          `tb_${randomUUID().slice(0, 12)}`,
          mp.userId,
          body.recordDate,
          b.category,
          b.subType ?? null,
          b.projectId ?? null,
          b.startMinute ?? null,
          b.endMinute ?? null,
          b.durationMinutes,
          b.isOvertime,
          b.source,
          b.note ?? null,
        ]
      );
    }

    for (const pid of touchedProjectIds) {
      await tx.exec(
        `UPDATE public.personal_projects
         SET last_active_on = GREATEST(COALESCE(last_active_on, $3::date), $3::date), updated_at = now()
         WHERE id = $1 AND user_id = $2`,
        [pid, mp.userId, body.recordDate]
      );
    }
  });

  return c.json({ ok: true, recordDate: body.recordDate, confirmedTotalMinutes: check.totalMinutes });
});

mpTimeHealthRoutes.put('/time-health/health-logs', zValidator('json', UpsertDailyHealthLogSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  await db.exec(
    `INSERT INTO public.daily_health_logs
      (id, user_id, record_date, sleep_hours, exercise_summary, exercise_minutes, energy_state, medical_memo, is_confirmed, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, now())
     ON CONFLICT (user_id, record_date)
     DO UPDATE SET sleep_hours = EXCLUDED.sleep_hours, exercise_summary = EXCLUDED.exercise_summary,
                   exercise_minutes = EXCLUDED.exercise_minutes, energy_state = EXCLUDED.energy_state,
                   medical_memo = EXCLUDED.medical_memo, is_confirmed = TRUE, updated_at = now()`,
    [
      `hl_${randomUUID().slice(0, 12)}`,
      mp.userId,
      body.recordDate,
      body.sleepHours ?? null,
      body.exerciseSummary,
      body.exerciseMinutes,
      body.energyState,
      body.medicalMemo ?? null,
    ]
  );

  return c.json({ ok: true, recordDate: body.recordDate });
});
