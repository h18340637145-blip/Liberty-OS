export interface SimulationOneOffEvent {
  id: string;
  yearOffset: number; // 1 .. years
  amountCents: number;
  name?: string;
}

export interface AssetSimulationInput {
  initialReserveCents: number;
  monthlySalaryCents: number;
  annualExtraIncomeCents: number;
  sliderMonthlyExpenseCents: number;
  manualExactMonthlyExpenseCents?: number | null;
  years: number; // 1 .. 10 (or up to system_params.sim_max_years)
  oneOffEvents: readonly SimulationOneOffEvent[];
}

export interface SimulationYearProjection {
  yearOffset: number;
  annualSalaryCents: number;
  annualExpenseCents: number;
  annualExtraIncomeCents: number;
  oneOffExpenseCents: number;
  netDeltaCents: number;
  endingReserveCents: number;
}

export interface AssetSimulationResult {
  initialReserveCents: number;
  effectiveMonthlyExpenseCents: number;
  years: number;
  projections: SimulationYearProjection[];
  finalReserveCents: number;
  finalReserveWanYuan: number;
  firstDeficitYearOffset: number | null;
}

/**
 * PRD §5 未来资产情景模拟器纯函数：
 * 当年预计现金净增减 = 12 * (月工资 - 有效月均总支出) + 年度额外收入 - 当年一次性开支合计
 * - 手输精确月均支出优先于滑块步长，且允许超出滑块上限；
 * - 下调工资至 0 可模拟失业冲击；
 * - 纯只读计算，不接触任何持久层。
 */
export function simulateFutureAssets(input: AssetSimulationInput): AssetSimulationResult {
  const safeYears = Math.max(1, Math.min(30, Math.round(input.years)));
  const monthlySalary = Math.max(0, Math.round(input.monthlySalaryCents));
  const annualExtra = Math.max(0, Math.round(input.annualExtraIncomeCents));
  const effectiveMonthlyExpense =
    input.manualExactMonthlyExpenseCents !== undefined &&
    input.manualExactMonthlyExpenseCents !== null &&
    Number.isFinite(input.manualExactMonthlyExpenseCents) &&
    input.manualExactMonthlyExpenseCents >= 0
      ? Math.round(input.manualExactMonthlyExpenseCents)
      : Math.max(0, Math.round(input.sliderMonthlyExpenseCents));

  let runningReserve = Math.round(input.initialReserveCents);
  let firstDeficitYearOffset: number | null = null;
  const projections: SimulationYearProjection[] = [];

  for (let y = 1; y <= safeYears; y++) {
    const oneOffExpenseCents = input.oneOffEvents
      .filter((ev) => Math.round(ev.yearOffset) === y && ev.amountCents > 0)
      .reduce((sum, ev) => sum + Math.round(ev.amountCents), 0);

    const annualSalaryCents = 12 * monthlySalary;
    const annualExpenseCents = 12 * effectiveMonthlyExpense;
    const netDeltaCents = annualSalaryCents - annualExpenseCents + annualExtra - oneOffExpenseCents;
    runningReserve += netDeltaCents;

    if (runningReserve < 0 && firstDeficitYearOffset === null) {
      firstDeficitYearOffset = y;
    }

    projections.push({
      yearOffset: y,
      annualSalaryCents,
      annualExpenseCents,
      annualExtraIncomeCents: annualExtra,
      oneOffExpenseCents,
      netDeltaCents,
      endingReserveCents: runningReserve,
    });
  }

  return {
    initialReserveCents: Math.round(input.initialReserveCents),
    effectiveMonthlyExpenseCents: effectiveMonthlyExpense,
    years: safeYears,
    projections,
    finalReserveCents: runningReserve,
    finalReserveWanYuan: Number((runningReserve / 1_000_000).toFixed(2)),
    firstDeficitYearOffset,
  };
}
