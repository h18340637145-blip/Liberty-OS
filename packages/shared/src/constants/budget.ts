export type BudgetBucketCode = 'essential' | 'flexible' | 'protection' | 'growth' | 'savings';

export type BucketAssessmentCycle = 'monthly' | 'annual_rollover' | 'target_only';

export interface BudgetBucketDefinition {
  code: BudgetBucketCode;
  name: string;
  cycle: BucketAssessmentCycle;
  defaultRatioBp: number; // 1% = 100 bp, 100% = 10000 bp
  description: string;
  isSavings: boolean;
}

export interface ExpenseCategoryDefinition {
  code: string;
  name: string;
  bucketCode: Exclude<BudgetBucketCode, 'savings'>;
  optionalSceneCode: string | null;
  defaultActive: boolean;
  subCategories: string[];
  examples: string;
}

export const DEFAULT_BUDGET_BUCKETS: readonly BudgetBucketDefinition[] = [
  {
    code: 'essential',
    name: '基础必要生活',
    cycle: 'monthly',
    defaultRatioBp: 3600,
    description: '刚性日常开销，直接对应经济安全周期基线，桶内自然弹性互补',
    isSavings: false,
  },
  {
    code: 'flexible',
    name: '弹性生活与出行',
    cycle: 'monthly',
    defaultRatioBp: 1700,
    description: '体验与弹性消费池，平时结余可用于旅行与探亲',
    isSavings: false,
  },
  {
    code: 'protection',
    name: '保障与防风险',
    cycle: 'annual_rollover',
    defaultRatioBp: 400,
    description: '低频刚性兜底支出，按月计提、按全年累计判断超支，避免单月交保费误报',
    isSavings: false,
  },
  {
    code: 'growth',
    name: '成长与个人事业',
    cycle: 'monthly',
    defaultRatioBp: 350,
    description: '职业进阶与副业试错独立预算池，可关联项目成本',
    isSavings: false,
  },
  {
    code: 'savings',
    name: '储蓄目标',
    cycle: 'target_only',
    defaultRatioBp: 3950,
    description: '计划储蓄额，不计入支出预算，与 4 个支出桶合计 ≤ 100%',
    isSavings: true,
  },
] as const;

export const DEFAULT_EXPENSE_CATEGORIES: readonly ExpenseCategoryDefinition[] = [
  { code: 'housing', name: '居住', bucketCode: 'essential', optionalSceneCode: null, defaultActive: true, subCategories: ['房租', '物业', '水电燃气'], examples: '房租、物业费、水电燃气费' },
  { code: 'dining', name: '餐饮', bucketCode: 'essential', optionalSceneCode: null, defaultActive: true, subCategories: ['日常用餐', '食材', '聚餐'], examples: '午餐、外卖、买菜、聚餐' },
  { code: 'transport', name: '交通', bucketCode: 'essential', optionalSceneCode: null, defaultActive: true, subCategories: ['公共交通', '打车', '用车'], examples: '公交、地铁、网约车、油费、停车费' },
  { code: 'lifestyle', name: '生活与娱乐', bucketCode: 'flexible', optionalSceneCode: null, defaultActive: true, subCategories: ['美妆', '衣鞋', '零食', '兴趣体验', '游戏', '数字内容'], examples: '化妆品、衣服、鞋子、零食、兴趣班、游戏充值、影音会员' },
  { code: 'travel', name: '旅行', bucketCode: 'flexible', optionalSceneCode: null, defaultActive: true, subCategories: ['交通', '住宿', '游玩'], examples: '旅行车票、酒店、景点门票' },
  { code: 'homecoming', name: '回家探亲', bucketCode: 'flexible', optionalSceneCode: null, defaultActive: true, subCategories: ['往返交通', '途中住宿'], examples: '回家的火车票、机票及途中住宿' },
  { code: 'insurance', name: '保险', bucketCode: 'protection', optionalSceneCode: null, defaultActive: true, subCategories: ['本人', '长辈'], examples: '个人保费、父母长辈保费' },
  { code: 'medical', name: '医疗', bucketCode: 'protection', optionalSceneCode: null, defaultActive: true, subCategories: ['药品', '门诊检查', '治疗'], examples: '人用药品、医院挂号、检查和治疗费用' },
  { code: 'startup', name: '个人创业', bucketCode: 'growth', optionalSceneCode: null, defaultActive: true, subCategories: ['服务器', '域名', 'SaaS 与工具'], examples: '云服务器租费、域名续费、创业项目工具订阅' },
  { code: 'learning', name: '个人提升', bucketCode: 'growth', optionalSceneCode: null, defaultActive: true, subCategories: ['课程', '知识付费', '学习工具'], examples: '技能课程、知识社群、学习工具订阅' },
] as const;

export const DEFAULT_EXPENSE_CATEGORY_CODE = 'dining' as const;

export type WorkAdvanceCategoryCode = 'adv_transport' | 'adv_dining' | 'adv_supplies' | 'adv_labor';

export interface WorkAdvanceCategoryDefinition {
  code: WorkAdvanceCategoryCode;
  name: string;
  defaultPersonalCategoryCode: string;
  defaultPersonalSubCategory: string;
  examples: string;
}

export const WORK_ADVANCE_CATEGORIES: readonly WorkAdvanceCategoryDefinition[] = [
  {
    code: 'adv_transport',
    name: '交通',
    defaultPersonalCategoryCode: 'transport',
    defaultPersonalSubCategory: '打车',
    examples: '因公打车、高铁、机票与差旅通勤垫付',
  },
  {
    code: 'adv_dining',
    name: '餐饮',
    defaultPersonalCategoryCode: 'dining',
    defaultPersonalSubCategory: '日常用餐',
    examples: '加班餐、客户招待、团队聚餐垫付',
  },
  {
    code: 'adv_supplies',
    name: '用品',
    defaultPersonalCategoryCode: 'startup',
    defaultPersonalSubCategory: 'SaaS 与工具',
    examples: '办公耗材、样品采购、软硬件工具垫付',
  },
  {
    code: 'adv_labor',
    name: '用工',
    defaultPersonalCategoryCode: 'startup',
    defaultPersonalSubCategory: '服务器',
    examples: '临时外包、设计/翻译/搬运等用工劳务垫付',
  },
] as const;

export function getWorkAdvanceCategoryByCode(
  code: string | null | undefined
): WorkAdvanceCategoryDefinition | null {
  if (!code) return null;
  return WORK_ADVANCE_CATEGORIES.find((item) => item.code === code) ?? null;
}

export function getWorkAdvanceCategoryName(code: string | null | undefined): string | null {
  return getWorkAdvanceCategoryByCode(code)?.name ?? null;
}

export const DEFAULT_SYSTEM_PARAMS = {
  simMaxSalaryCents: 4_000_000,
  simMaxExpenseCents: 3_000_000,
  simMaxYears: 10,
  projectWipLimit: 2,
  projectStaleDays: 30,
  aiMinRecordedDays: 7,
  sleepAlertHours: 6.5,
  renewalAdvanceDays: 3,
} as const;
