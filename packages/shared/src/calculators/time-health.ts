export type TimeBlockCategory = 'sleep' | 'work_commute' | 'family_social' | 'chores' | 'autonomous';
export type AutonomousSubType = 'study' | 'project' | 'exercise' | 'rest';

export interface DailyTimeBlockCandidate {
  category: TimeBlockCategory;
  subType?: AutonomousSubType | null;
  startMinute?: number | null;
  endMinute?: number | null;
  durationMinutes: number;
}

export type DailyTimeBlocksValidationResult =
  | { valid: true; totalMinutes: number }
  | { valid: false; code: 'DAILY_EXCEEDS_24H' | 'INVALID_BLOCK_RANGE' | 'TIME_BLOCK_OVERLAP'; message: string };

function formatMinuteOfDay(minute: number): string {
  const h = String(Math.floor(minute / 60)).padStart(2, '0');
  const m = String(minute % 60).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * PRD §8 单日累计时长 <= 24 小时（1440 分钟）与起止时段防重叠校验
 */
export function validateDailyTimeBlocks(
  blocks: readonly DailyTimeBlockCandidate[]
): DailyTimeBlocksValidationResult {
  let totalMinutes = 0;
  const timedIntervals: Array<{ start: number; end: number; category: TimeBlockCategory }> = [];

  for (const b of blocks) {
    const dur = Math.round(b.durationMinutes);
    if (dur <= 0 || dur > 1440) {
      return {
        valid: false,
        code: 'INVALID_BLOCK_RANGE',
        message: '单个时段时长须在 1～1440 分钟之间',
      };
    }

    const hasStart = b.startMinute !== null && b.startMinute !== undefined;
    const hasEnd = b.endMinute !== null && b.endMinute !== undefined;
    if (hasStart || hasEnd) {
      if (!hasStart || !hasEnd || b.startMinute! < 0 || b.endMinute! > 1440 || b.endMinute! <= b.startMinute!) {
        return {
          valid: false,
          code: 'INVALID_BLOCK_RANGE',
          message: '时段结束时间必须晚于开始时间且落在当日 00:00～24:00 内',
        };
      }
      timedIntervals.push({ start: b.startMinute!, end: b.endMinute!, category: b.category });
    }

    totalMinutes += dur;
  }

  if (totalMinutes > 1440) {
    return {
      valid: false,
      code: 'DAILY_EXCEEDS_24H',
      message: `单日累计记录时长不能超过 24 小时（当前 ${(totalMinutes / 60).toFixed(1)} 小时）`,
    };
  }

  timedIntervals.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < timedIntervals.length; i += 1) {
    const prev = timedIntervals[i - 1]!;
    const cur = timedIntervals[i]!;
    if (cur.start < prev.end) {
      return {
        valid: false,
        code: 'TIME_BLOCK_OVERLAP',
        message: `时段存在重叠（${formatMinuteOfDay(prev.start)}~${formatMinuteOfDay(prev.end)} 与 ${formatMinuteOfDay(cur.start)}~${formatMinuteOfDay(cur.end)}），请核对后再保存`,
      };
    }
  }

  return { valid: true, totalMinutes };
}

export interface WeeklyTimeBlockRecord {
  id: string;
  recordDate: string; // 'YYYY-MM-DD'
  category: TimeBlockCategory;
  subType?: AutonomousSubType | null;
  projectId?: string | null;
  durationMinutes: number;
  isConfirmed: boolean;
}

export interface Weekly168SummaryResult {
  weekStart: string;
  weekEnd: string;
  totalWeekMinutes: 10080;
  confirmedMinutesByCategory: Record<TimeBlockCategory, number>;
  confirmedAutonomousSubMinutes: Record<AutonomousSubType, number>;
  confirmedAutonomousHours: number;
  autonomousSharePercent: number; // rounded to 1 decimal, e.g. 30h / 168h -> 17.9
  targetAutonomousHours: number | null;
  gapToTargetHours: number | null;
  unrecordedMinutes: number;
  unrecordedHours: number;
}

/**
 * PRD §8 每周 168 小时全景看板计算：
 * - 仅统计本人已确认（isConfirmed === true）时段；未经确认的模板预填一律归为「待记录」；
 * - 带项目关联的自主时段在周图中只占一段，避免翻倍统计。
 */
export function computeWeekly168Summary(params: {
  weekStart: string;
  weekEnd: string;
  targetAutonomousHours?: number | null;
  blocks: readonly WeeklyTimeBlockRecord[];
}): Weekly168SummaryResult {
  const TOTAL_WEEK_MINUTES = 10_080 as const;
  const confirmedMinutesByCategory: Record<TimeBlockCategory, number> = {
    sleep: 0,
    work_commute: 0,
    family_social: 0,
    chores: 0,
    autonomous: 0,
  };
  const confirmedAutonomousSubMinutes: Record<AutonomousSubType, number> = {
    study: 0,
    project: 0,
    exercise: 0,
    rest: 0,
  };

  const seenIds = new Set<string>();
  let totalConfirmed = 0;

  for (const b of params.blocks) {
    if (!b.isConfirmed) continue;
    if (b.recordDate < params.weekStart || b.recordDate > params.weekEnd) continue;
    if (seenIds.has(b.id)) continue;
    seenIds.add(b.id);

    const mins = Math.max(0, Math.round(b.durationMinutes));
    confirmedMinutesByCategory[b.category] += mins;
    totalConfirmed += mins;

    if (b.category === 'autonomous' && b.subType) {
      confirmedAutonomousSubMinutes[b.subType] += mins;
    }
  }

  const clampedConfirmed = Math.min(TOTAL_WEEK_MINUTES, totalConfirmed);
  const unrecordedMinutes = Math.max(0, TOTAL_WEEK_MINUTES - clampedConfirmed);
  const confirmedAutonomousHours = Number((confirmedMinutesByCategory.autonomous / 60).toFixed(1));
  const autonomousSharePercent = Number(
    ((confirmedMinutesByCategory.autonomous / TOTAL_WEEK_MINUTES) * 100).toFixed(1)
  );
  const target =
    params.targetAutonomousHours !== undefined && params.targetAutonomousHours !== null
      ? Number(params.targetAutonomousHours)
      : null;

  return {
    weekStart: params.weekStart,
    weekEnd: params.weekEnd,
    totalWeekMinutes: TOTAL_WEEK_MINUTES,
    confirmedMinutesByCategory,
    confirmedAutonomousSubMinutes,
    confirmedAutonomousHours,
    autonomousSharePercent,
    targetAutonomousHours: target,
    gapToTargetHours: target !== null ? Number((confirmedAutonomousHours - target).toFixed(1)) : null,
    unrecordedMinutes,
    unrecordedHours: Number((unrecordedMinutes / 60).toFixed(1)),
  };
}

export interface TwoWeekSleepAndOvertimeResult {
  week1AvgSleepHours: number | null;
  week2AvgSleepHours: number | null;
  consecutiveLowSleep: boolean;
  week1OvertimeDays: number;
  week2OvertimeDays: number;
  consecutiveOvertimeSqueeze: boolean;
  aiEvidenceLines: string[];
}

/**
 * PRD §8 连续两个完整自然周平均睡眠不足（< 6.5h）与工作加班挤占自主时段核对（仅读取已确认记录）
 */
export function evaluateTwoWeekSleepAndOvertime(params: {
  sleepAlertHours: number;
  workdayPlannedWorkMinutes: number;
  week1Range: { start: string; end: string };
  week2Range: { start: string; end: string };
  healthLogs: ReadonlyArray<{
    recordDate: string;
    sleepHours: number | null;
    isConfirmed: boolean;
  }>;
  timeBlocks: ReadonlyArray<{
    recordDate: string;
    category: TimeBlockCategory;
    durationMinutes: number;
    isConfirmed: boolean;
    isOvertime?: boolean;
  }>;
}): TwoWeekSleepAndOvertimeResult {
  function avgSleepInRange(range: { start: string; end: string }): number | null {
    const valid = params.healthLogs.filter(
      (l) =>
        l.isConfirmed &&
        l.sleepHours !== null &&
        l.sleepHours > 0 &&
        l.recordDate >= range.start &&
        l.recordDate <= range.end
    );
    if (valid.length === 0) return null;
    const sum = valid.reduce((s, r) => s + Number(r.sleepHours), 0);
    return Number((sum / valid.length).toFixed(1));
  }

  function countOvertimeDaysInRange(range: { start: string; end: string }): number {
    const workByDay = new Map<string, { totalWork: number; flagged: boolean }>();
    for (const b of params.timeBlocks) {
      if (!b.isConfirmed) continue;
      if (b.recordDate < range.start || b.recordDate > range.end) continue;
      if (b.category !== 'work_commute' && !b.isOvertime) continue;
      const cur = workByDay.get(b.recordDate) ?? { totalWork: 0, flagged: false };
      if (b.category === 'work_commute') cur.totalWork += Math.round(b.durationMinutes);
      if (b.isOvertime) cur.flagged = true;
      workByDay.set(b.recordDate, cur);
    }

    let days = 0;
    for (const v of workByDay.values()) {
      if (v.flagged || (params.workdayPlannedWorkMinutes > 0 && v.totalWork > params.workdayPlannedWorkMinutes)) {
        days += 1;
      }
    }
    return days;
  }

  const week1AvgSleepHours = avgSleepInRange(params.week1Range);
  const week2AvgSleepHours = avgSleepInRange(params.week2Range);
  const consecutiveLowSleep =
    week1AvgSleepHours !== null &&
    week2AvgSleepHours !== null &&
    week1AvgSleepHours < params.sleepAlertHours &&
    week2AvgSleepHours < params.sleepAlertHours;

  const week1OvertimeDays = countOvertimeDaysInRange(params.week1Range);
  const week2OvertimeDays = countOvertimeDaysInRange(params.week2Range);
  const consecutiveOvertimeSqueeze = week1OvertimeDays > 0 && week2OvertimeDays > 0;

  const aiEvidenceLines: string[] = [];
  if (consecutiveLowSleep) {
    aiEvidenceLines.push(
      `连续两周已确认日均睡眠低于 ${params.sleepAlertHours} 小时（前周 ${week1AvgSleepHours}h、上周 ${week2AvgSleepHours}h），建议下月适当下调非必要负荷并优先保障恢复时间。`
    );
  }
  if (consecutiveOvertimeSqueeze) {
    aiEvidenceLines.push(
      `连续两周存在工作通勤超时挤压自主时段记录（前周 ${week1OvertimeDays} 天、上周 ${week2OvertimeDays} 天），建议审视工作边界或缩减并行验证任务。`
    );
  }

  return {
    week1AvgSleepHours,
    week2AvgSleepHours,
    consecutiveLowSleep,
    week1OvertimeDays,
    week2OvertimeDays,
    consecutiveOvertimeSqueeze,
    aiEvidenceLines,
  };
}
