export type AiReviewScope = 'finance' | 'family' | 'career' | 'health';

export interface AiReviewGateInput {
  minRecordedDays: number; // default 7 from system_params.ai_min_recorded_days
  authorizedScopes: readonly AiReviewScope[];
  /** Natural dates ('YYYY-MM-DD') per scope with user-confirmed records in reviewMonth */
  recordedDatesByScope: Partial<Record<AiReviewScope, readonly string[]>>;
}

export interface AiReviewGateResult {
  gatePassed: boolean;
  recordedDaysByScope: Record<AiReviewScope, number>;
  passedScopes: AiReviewScope[];
  blockedScopes: Array<{
    scope: AiReviewScope;
    recordedDays: number;
    requiredDays: number;
    gapMessage: string;
  }>;
}

/**
 * PRD §9 Liberty AI 7 天实际记录硬门控（防幻觉）：
 * - 按维度统计当月存在本人手记或主动确认记录的不同自然日天数（同日多条计 1 天，未确认草稿与校准差额不计天数）；
 * - 任一授权维度实记少于 minRecordedDays（默认 7 天）时，硬性拦截该维度趋势推断，输出「记录不足（本月仅记录 X 天）」。
 */
export function evaluateAiReviewGate(input: AiReviewGateInput): AiReviewGateResult {
  const minDays = Math.max(1, Math.round(input.minRecordedDays));
  const recordedDaysByScope: Record<AiReviewScope, number> = {
    finance: 0,
    family: 0,
    career: 0,
    health: 0,
  };

  for (const scope of ['finance', 'family', 'career', 'health'] as const) {
    const rawDates = input.recordedDatesByScope[scope] ?? [];
    const uniqueNaturalDays = new Set(
      rawDates
        .map((d) => String(d).trim().slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    );
    recordedDaysByScope[scope] = uniqueNaturalDays.size;
  }

  const passedScopes: AiReviewScope[] = [];
  const blockedScopes: AiReviewGateResult['blockedScopes'] = [];

  for (const scope of input.authorizedScopes) {
    const days = recordedDaysByScope[scope] ?? 0;
    if (days >= minDays) {
      passedScopes.push(scope);
    } else {
      blockedScopes.push({
        scope,
        recordedDays: days,
        requiredDays: minDays,
        gapMessage: `记录不足（本月仅记录 ${days} 天，需满 ${minDays} 天方可进行趋势判断）`,
      });
    }
  }

  return {
    gatePassed: blockedScopes.length === 0 && passedScopes.length > 0,
    recordedDaysByScope,
    passedScopes,
    blockedScopes,
  };
}
