export interface FamilyMemberBudgetInput {
  userId: string;
  confirmedSavingsCents: number;
  monthlySalaryCents: number;
  essentialBudgetCents: number;
  personalRentBudgetCents: number;
  totalExpenseBudgetCents: number;
}

export interface FamilyMonthlyOverviewResult {
  isEffectiveInTargetMonth: boolean;
  familySavingsCents: number;
  familySalaryCents: number;
  rentPendingConfirm: boolean;
  jointRentBudgetCents: number | null;
  familyEssentialBaselineCents: number | null;
  familyEstimatedExpenseCents: number | null;
  familyEstimatedSurplusCents: number | null;
}

/**
 * 生成稳定的双人组家指纹（字典序），供原两人退出后重新组家时自动识别并恢复历史归档空间
 */
export function buildPairFingerprint(userIdA: string, userIdB: string): string {
  const [first, second] = [userIdA.trim(), userIdB.trim()].sort((a, b) => a.localeCompare(b));
  return `pair:${first}:${second}`;
}

/**
 * PRD §6 双人家庭财务概览与组家当月房租替代规则：
 * - 家庭共同预算自组家当月（effectiveMonth）起生效，组家前历史月不回溯合并；
 * - 生效月起共同房租预算替代双方原个人房租预算：
 *   例如双方原个人房租各 ¥2,500，确认家庭房租 ¥4,000 后家庭月花销只计 ¥4,000；
 * - 若共同房租尚未设置（null），标记 rentPendingConfirm = true，绝不把缺失房租当 0 计算虚假结余。
 */
export function computeFamilyMonthlyOverview(params: {
  targetMonth: string;
  effectiveMonth: string;
  jointRentBudgetCents: number | null;
  members: readonly FamilyMemberBudgetInput[];
}): FamilyMonthlyOverviewResult {
  const familySavingsCents = params.members.reduce((s, m) => s + m.confirmedSavingsCents, 0);
  const familySalaryCents = params.members.reduce((s, m) => s + m.monthlySalaryCents, 0);

  if (params.targetMonth < params.effectiveMonth) {
    return {
      isEffectiveInTargetMonth: false,
      familySavingsCents,
      familySalaryCents,
      rentPendingConfirm: false,
      jointRentBudgetCents: params.jointRentBudgetCents,
      familyEssentialBaselineCents: null,
      familyEstimatedExpenseCents: null,
      familyEstimatedSurplusCents: null,
    };
  }

  if (params.jointRentBudgetCents === null || params.jointRentBudgetCents === undefined) {
    return {
      isEffectiveInTargetMonth: true,
      familySavingsCents,
      familySalaryCents,
      rentPendingConfirm: true,
      jointRentBudgetCents: null,
      familyEssentialBaselineCents: null,
      familyEstimatedExpenseCents: null,
      familyEstimatedSurplusCents: null,
    };
  }

  const nonRentEssentialSum = params.members.reduce(
    (s, m) => s + Math.max(0, m.essentialBudgetCents - m.personalRentBudgetCents),
    0
  );
  const nonRentTotalExpenseSum = params.members.reduce(
    (s, m) => s + Math.max(0, m.totalExpenseBudgetCents - m.personalRentBudgetCents),
    0
  );

  const familyEssentialBaselineCents = nonRentEssentialSum + params.jointRentBudgetCents;
  const familyEstimatedExpenseCents = nonRentTotalExpenseSum + params.jointRentBudgetCents;
  const familyEstimatedSurplusCents = familySalaryCents - familyEstimatedExpenseCents;

  return {
    isEffectiveInTargetMonth: true,
    familySavingsCents,
    familySalaryCents,
    rentPendingConfirm: false,
    jointRentBudgetCents: params.jointRentBudgetCents,
    familyEssentialBaselineCents,
    familyEstimatedExpenseCents,
    familyEstimatedSurplusCents,
  };
}
