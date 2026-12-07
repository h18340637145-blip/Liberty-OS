import { getCachedBootstrap, yuanInputToCents } from './api';

export type TextQuickModule =
  | 'console'
  | 'plan'
  | 'finance'
  | 'goals'
  | 'simulator'
  | 'family'
  | 'ai'
  | 'career'
  | 'health'
  | 'notifications';

export type DraftRecordType =
  | 'expense'
  | 'income'
  | 'profile_draft'
  | 'goal_draft'
  | 'simulator_draft'
  | 'family_draft'
  | 'ai_question'
  | 'career_draft'
  | 'health_draft'
  | 'reminder_draft';

export interface ModuleTextQuickMeta {
  title: string;
  subtitle: string;
  placeholder: string;
}

export const MODULE_TEXT_QUICK_META: Record<TextQuickModule, ModuleTextQuickMeta> = {
  finance: {
    title: '文本快记 · 粘贴备忘录拆卡',
    subtitle: '粘贴积攒的多条日常账单或单句，智谱 AI 自动分类拆卡',
    placeholder: '粘贴备忘录多条账单或单句，例如：\n今天买了一根油条花了两块钱\n12月3日 早饭豆浆 4.5元；打车 26元',
  },
  console: {
    title: '文本快记 · 收支与计划拆卡',
    subtitle: '粘贴日常收支或个人计划文本，智谱 AI 识别核对后入账',
    placeholder: '粘贴日常收支或个人计划，例如：\n今天买了一根油条花了两块钱\n午饭 38.5元，工资到账 8000元',
  },
  plan: {
    title: '文本快记 · 档案与月薪预填',
    subtitle: '粘贴称呼、岗位与预计税后月薪文本，核对后更新档案',
    placeholder: '粘贴个人档案或月薪计划，例如：\n我叫林知夏，岗位高级前端，2026年12月起月薪 12500元',
  },
  goals: {
    title: '文本快记 · 愿景与目标草稿',
    subtitle: '粘贴单条或多条五年/年度/季度/月度目标，智谱 AI 识别预填',
    placeholder: '粘贴目标备忘，例如：\n1. 年度目标存下 10万\n2. 本月坚持每周慢跑三次',
  },
  simulator: {
    title: '文本快记 · 推演假设预填',
    subtitle: '粘贴月收入、推演年限或停薪空窗假设，确认后带入只读沙盒',
    placeholder: '粘贴情景推演假设，例如：\n假设未来 5 年月薪 15000元，中间空窗 3个月',
  },
  family: {
    title: '文本快记 · 家庭账单与愿望',
    subtitle: '粘贴共同账单、内部转账或个人心愿（默认私密），核对后填入',
    placeholder: '粘贴家庭事项或心愿，例如：\n心愿：明年春天一起去大理旅行\n共同买菜 128元',
  },
  career: {
    title: '文本快记 · 学习与项目工时',
    subtitle: '粘贴学习课题或项目投入时长记录，核对后带入事业表单',
    placeholder: '粘贴学习或项目投入，例如：\n分布式架构专栏精读 2小时\n副业原型验证 90分钟',
  },
  health: {
    title: '文本快记 · 睡眠与运动快记',
    subtitle: '粘贴当日睡眠小时数与运动明细，确认后填入健康状态日志',
    placeholder: '粘贴作息与运动备忘，例如：\n昨晚睡了 7.5小时，傍晚慢跑 35分钟',
  },
  ai: {
    title: '文本快记 · 复盘提问草稿',
    subtitle: '粘贴你想咨询 Liberty AI 的月度复盘问题，核对后填入提问框',
    placeholder: '粘贴复盘问题，例如：\n分析我本月的消费与作息状态是否正在接近年度目标？',
  },
  notifications: {
    title: '文本快记 · 自定义备忘提醒',
    subtitle: '粘贴单条或多条待办提醒与触发日期，确认后填入提醒表单',
    placeholder: '粘贴备忘提醒，例如：\n2026-12-20 续缴年度商业医疗险\n明天复盘季度预算执行率',
  },
};

export interface ClientCategoryPayloadItem {
  code: string;
  name: string;
  direction: 'expense' | 'income';
  subCategories: string[];
}

export interface CategoryChoice {
  label: string;
  recordType: 'expense' | 'income';
  categoryCode: string;
  categoryName: string;
  subCategory: string;
}

export interface ServerParsedLedgerItem {
  amount: number | null;
  amountCents: number | null;
  title: string;
  category: string;
  categoryCode: string;
  subCategory: string;
  direction: 'expense' | 'income';
  occurredOn: string;
}

export interface ServerUnifiedDraftCard {
  cardId: string;
  recordType: DraftRecordType;
  title: string;
  amountCents: number | null;
  categoryCode: string;
  subCategory: string;
  occurredOn: string;
  bonusPeriod?: string | null;
  profileDraft?: {
    displayName?: string;
    roleTitle?: string;
    netSalaryCents?: number | null;
    salaryEffectiveMonth?: string | null;
  } | null;
  stage2Draft?: Record<string, unknown> | null;
  categoryNeedsConfirm?: boolean;
  isComplete: boolean;
  reason: string;
}

export interface UnifiedTextDraftCard {
  cardId: string;
  recordType: DraftRecordType;
  title: string;
  amountYuan: string;
  showAmountInput: boolean;
  categoryCode: string;
  subCategory: string;
  categoryChoiceIdx: number;
  occurredOn: string;
  occurredOnMonth: string;
  bonusPeriod: string | null;
  displayName: string;
  roleTitle: string;
  salaryEffectiveMonth: string;
  stage2Draft: Record<string, unknown> | null;
  accountIdx: number;
  deductFromLumpSum: boolean;
  categoryNeedsConfirm: boolean;
  isComplete: boolean;
  reason: string;
  locked: boolean;
}

export const FALLBACK_CLIENT_CATEGORIES: ClientCategoryPayloadItem[] = [
  { code: 'dining', name: '餐饮', direction: 'expense', subCategories: ['日常用餐', '食材', '聚餐'] },
  { code: 'housing', name: '居住', direction: 'expense', subCategories: ['房租', '物业', '水电燃气'] },
  { code: 'transport', name: '交通', direction: 'expense', subCategories: ['公共交通', '打车', '用车'] },
  {
    code: 'lifestyle',
    name: '生活与娱乐',
    direction: 'expense',
    subCategories: ['美妆', '衣鞋', '零食', '兴趣体验', '游戏', '数字内容'],
  },
  { code: 'travel', name: '旅行', direction: 'expense', subCategories: ['交通', '住宿', '游玩'] },
  { code: 'homecoming', name: '回家探亲', direction: 'expense', subCategories: ['往返交通', '途中住宿'] },
  { code: 'insurance', name: '保险', direction: 'expense', subCategories: ['本人', '长辈'] },
  { code: 'medical', name: '医疗', direction: 'expense', subCategories: ['药品', '门诊检查', '治疗'] },
  { code: 'startup', name: '个人创业', direction: 'expense', subCategories: ['服务器', '域名', 'SaaS 与工具'] },
  { code: 'learning', name: '个人提升', direction: 'expense', subCategories: ['课程', '知识付费', '学习工具'] },
  { code: 'salary', name: '工资薪金', direction: 'income', subCategories: ['工资收入'] },
  { code: 'bonus', name: '奖金补贴', direction: 'income', subCategories: ['季度奖', '年终奖'] },
  { code: 'side_income', name: '副业与项目', direction: 'income', subCategories: ['副业收入', '项目验证收入'] },
];

const INCOME_EXTRAS: ClientCategoryPayloadItem[] = [
  { code: 'salary', name: '工资薪金', direction: 'income', subCategories: ['工资收入'] },
  { code: 'bonus', name: '奖金补贴', direction: 'income', subCategories: ['季度奖', '年终奖'] },
  { code: 'side_income', name: '副业与项目', direction: 'income', subCategories: ['副业收入', '项目验证收入'] },
];

export function buildClientCategoriesPayload(): ClientCategoryPayloadItem[] {
  const boot = getCachedBootstrap();
  if (!boot || !Array.isArray(boot.categories) || boot.categories.length === 0) {
    return FALLBACK_CLIENT_CATEGORIES;
  }
  const expenseItems: ClientCategoryPayloadItem[] = boot.categories
    .filter((cat) => cat.code !== 'cat')
    .map((cat) => ({
      code: cat.code,
      name: cat.name,
      direction: cat.direction === 'income' ? 'income' : 'expense',
      subCategories:
        Array.isArray(cat.sub_categories) && cat.sub_categories.length > 0 ? cat.sub_categories : ['默认'],
    }));
  const existingCodes = new Set(expenseItems.map((c) => c.code));
  const mergedIncome = INCOME_EXTRAS.filter((inc) => !existingCodes.has(inc.code));
  return expenseItems.length > 0 ? [...expenseItems, ...mergedIncome] : FALLBACK_CLIENT_CATEGORIES;
}

export function loadCategoryNames(): Record<string, string> {
  const names: Record<string, string> = {};
  for (const category of buildClientCategoriesPayload()) {
    names[category.code] = category.name;
  }
  return names;
}

export function loadCategoryChoices(): CategoryChoice[] {
  const clientCats = buildClientCategoriesPayload();
  const list: CategoryChoice[] = [];
  for (const cat of clientCats) {
    const dirPrefix = cat.direction === 'income' ? '收入' : '支出';
    for (const sub of cat.subCategories) {
      list.push({
        label: `${dirPrefix} · ${cat.name} · ${sub}`,
        recordType: cat.direction,
        categoryCode: cat.code,
        categoryName: cat.name,
        subCategory: sub,
      });
    }
  }
  return list;
}

export function resolveCategoryChoiceIdx(
  choices: readonly CategoryChoice[],
  recordType: 'expense' | 'income',
  categoryCode: string,
  subCategory: string
): number {
  const exact = choices.findIndex(
    (c) =>
      c.recordType === recordType &&
      c.categoryCode === categoryCode &&
      c.subCategory === subCategory
  );
  if (exact >= 0) return exact;
  const byCat = choices.findIndex(
    (c) => c.recordType === recordType && c.categoryCode === categoryCode
  );
  if (byCat >= 0) return byCat;
  const byDir = choices.findIndex((c) => c.recordType === recordType);
  return Math.max(0, byDir);
}

export function shouldShowAmountForRecord(
  recordType: DraftRecordType,
  stage2Draft?: Record<string, unknown> | null
): boolean {
  if (
    recordType === 'expense' ||
    recordType === 'income' ||
    recordType === 'profile_draft' ||
    recordType === 'goal_draft' ||
    recordType === 'simulator_draft'
  ) {
    return true;
  }
  if (recordType === 'family_draft') {
    return stage2Draft?.familyEntryKind !== 'wish';
  }
  return false;
}

export function evaluateUnifiedDraftComplete(card: UnifiedTextDraftCard): boolean {
  if (card.recordType === 'profile_draft') {
    return (
      card.displayName.trim().length > 0 ||
      card.roleTitle.trim().length > 0 ||
      yuanInputToCents(card.amountYuan) > 0
    );
  }
  if (
    card.recordType === 'goal_draft' ||
    card.recordType === 'simulator_draft' ||
    card.recordType === 'ai_question' ||
    card.recordType === 'career_draft' ||
    card.recordType === 'health_draft' ||
    card.recordType === 'reminder_draft'
  ) {
    return card.title.trim().length > 0;
  }
  if (card.recordType === 'family_draft') {
    if (card.stage2Draft?.familyEntryKind === 'wish') {
      return card.title.trim().length > 0;
    }
    return card.title.trim().length > 0 && yuanInputToCents(card.amountYuan) > 0;
  }
  const trimmed = card.title.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 120 &&
    yuanInputToCents(card.amountYuan) > 0 &&
    !card.categoryNeedsConfirm
  );
}

export function mapServerCardsToUnifiedDrafts(
  cards: ServerUnifiedDraftCard[] | undefined,
  items: ServerParsedLedgerItem[] | undefined,
  today: string,
  defaultAccountIdx: number,
  choices: readonly CategoryChoice[] = loadCategoryChoices()
): UnifiedTextDraftCard[] {
  const curMonth = today.slice(0, 7);
  if (Array.isArray(cards) && cards.length > 0) {
    return cards.map((c) => {
      const occurredOn = c.occurredOn || today;
      const isProfile = c.recordType === 'profile_draft';
      const isLedger = c.recordType === 'expense' || c.recordType === 'income';
      const salaryOrAmtCents = c.profileDraft?.netSalaryCents ?? c.amountCents;
      const stage2Draft = c.stage2Draft ?? null;
      const card: UnifiedTextDraftCard = {
        cardId: c.cardId,
        recordType: c.recordType,
        title: c.title.slice(0, 120),
        amountYuan:
          salaryOrAmtCents && salaryOrAmtCents > 0
            ? isProfile
              ? (salaryOrAmtCents / 100).toFixed(0)
              : (salaryOrAmtCents / 100).toFixed(2)
            : '',
        showAmountInput: shouldShowAmountForRecord(c.recordType, stage2Draft),
        categoryCode: c.categoryCode,
        subCategory: c.subCategory,
        categoryChoiceIdx: isLedger
          ? resolveCategoryChoiceIdx(
              choices,
              c.recordType === 'income' ? 'income' : 'expense',
              c.categoryCode,
              c.subCategory
            )
          : 0,
        occurredOn,
        occurredOnMonth: occurredOn.slice(0, 7),
        bonusPeriod: c.bonusPeriod ?? null,
        displayName: c.profileDraft?.displayName ?? '',
        roleTitle: c.profileDraft?.roleTitle ?? '',
        salaryEffectiveMonth: c.profileDraft?.salaryEffectiveMonth || curMonth,
        stage2Draft,
        accountIdx: Math.max(0, defaultAccountIdx),
        deductFromLumpSum: false,
        categoryNeedsConfirm: Boolean(c.categoryNeedsConfirm),
        isComplete: false,
        reason: c.reason,
        locked: false,
      };
      card.isComplete = evaluateUnifiedDraftComplete(card);
      return card;
    });
  }

  return (items ?? []).map((item, idx) => {
    const cents = item.amountCents ?? (item.amount !== null ? Math.round(item.amount * 100) : null);
    const occurredOn = item.occurredOn || today;
    const recordType = item.direction === 'income' ? 'income' : 'expense';
    const rand = Math.random().toString(36).slice(2, 8);
    const card: UnifiedTextDraftCard = {
      cardId: `tp_${Date.now()}_${idx}_${rand}`,
      recordType,
      title: item.title.slice(0, 120),
      amountYuan: cents && cents > 0 ? (cents / 100).toFixed(2) : '',
      showAmountInput: true,
      categoryCode: item.categoryCode,
      subCategory: item.subCategory,
      categoryChoiceIdx: resolveCategoryChoiceIdx(
        choices,
        recordType,
        item.categoryCode,
        item.subCategory
      ),
      occurredOn,
      occurredOnMonth: occurredOn.slice(0, 7),
      bonusPeriod: null,
      displayName: '',
      roleTitle: '',
      salaryEffectiveMonth: curMonth,
      stage2Draft: null,
      accountIdx: Math.max(0, defaultAccountIdx),
      deductFromLumpSum: false,
      categoryNeedsConfirm: false,
      isComplete: false,
      reason: `自动归入「${item.category} · ${item.subCategory}」`,
      locked: false,
    };
    card.isComplete = evaluateUnifiedDraftComplete(card);
    return card;
  });
}
