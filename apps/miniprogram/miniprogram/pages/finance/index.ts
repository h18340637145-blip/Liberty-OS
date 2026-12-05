import { FINANCE_TAB_STORAGE_KEY } from '../../services/route-state';
import { getLocalYearMonth, getLocalTodayIso } from '../../services/local-date';
import {
  centsToYuanText,
  getCachedBootstrap,
  requestApi,
  syncBootstrapConfig,
  yuanInputToCents,
} from '../../services/api';
import {
  DEFAULT_EXPENSE_CATEGORY_CODE,
  WORK_ADVANCE_CATEGORIES,
  getWorkAdvanceCategoryByCode,
} from '../../shared/index';
import type { WorkAdvanceCategoryCode } from '../../shared/index';

const classificationTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();
const classificationRequests = new WeakMap<object, symbol>();

function bonusPeriods(date: string): string[] {
  const year = Number(date.slice(0, 4));
  return [year, year - 1].flatMap((value) =>
    [`${value}-Q1`, `${value}-Q2`, `${value}-Q3`, `${value}-Q4`, String(value)]
  );
}

interface CategoryOption {
  code: string;
  name: string;
  direction: string;
  subCategories: string[];
}

interface AccountView {
  id: string;
  name: string;
  accountType: 'debit_card' | 'cash';
  pendingInitial: boolean;
  currentBalanceCents: number;
  balanceYuan: string;
}

interface TransactionView {
  id: string;
  title: string;
  sub_category_name: string;
  direction: string;
  txKind: string;
  txKindLabel: string;
  advanceCategoryName: string;
  source: string;
  occurredOnText: string;
  budgetMonth: string;
  amountYuan: string;
}

interface BucketProgressView {
  code: string;
  name: string;
  isAnnualRollover: boolean;
  overspent: boolean;
  monthSpentYuan: string;
  monthBudgetYuan: string;
  yearSpentYuan: string;
  annualRolloverYuan: string;
}

interface AdvanceItemView {
  id: string;
  title: string;
  occurredOn: string;
  budgetMonth: string;
  principalYuan: string;
  reimbursedYuan: string;
  convertedExpenseYuan: string;
  remainingYuan: string;
  remainingCents: number;
  status: string;
  statusLabel: string;
  advanceCategoryCode: string;
  advanceCategoryName: string;
  convertedCategoryLabel: string;
}

interface DeletePreviewModalState {
  txId: string;
  title: string;
  amountYuan: string;
  accountName: string;
  occurredOn: string;
  budgetMonth: string;
  summaryMessage: string;
}

const EXPENSE_FALLBACK_CATEGORIES: CategoryOption[] = [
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
];

const INCOME_CATEGORIES: CategoryOption[] = [
  { code: 'salary', name: '工资薪金', direction: 'income', subCategories: ['工资收入'] },
  { code: 'bonus', name: '奖金补贴', direction: 'income', subCategories: ['季度奖', '年终奖'] },
  { code: 'side_income', name: '副业与项目', direction: 'income', subCategories: ['副业收入', '项目验证收入'] },
];

const ADVANCE_STATUS_LABELS: Record<string, string> = {
  pending: '待报销',
  partial: '部分回款',
  settled: '已全额报销',
  converted_expense: '余款已转消费',
};

const TX_KIND_LABELS: Record<string, string> = {
  regular: '',
  advance_out: '工作垫付',
  reimbursement_in: '报销回款',
  refund: '历史退款',
  family_transfer: '家庭分摊',
  calibration_diff: '校准差额',
};

function resolveDefaultExpenseSelection(expenseList: CategoryOption[]): {
  selectedCatIdx: number;
  currentCategoryCode: string;
  subCategoryOptions: string[];
  selectedSubIdx: number;
  diningUnavailableTip: string;
} {
  const diningIdx = expenseList.findIndex((c) => c.code === DEFAULT_EXPENSE_CATEGORY_CODE);
  if (diningIdx >= 0) {
    const cat = expenseList[diningIdx]!;
    const defaultSubIdx = Math.max(0, cat.subCategories.indexOf('日常用餐'));
    return {
      selectedCatIdx: diningIdx,
      currentCategoryCode: cat.code,
      subCategoryOptions: cat.subCategories,
      selectedSubIdx: defaultSubIdx,
      diningUnavailableTip: '',
    };
  }
  return {
    selectedCatIdx: -1,
    currentCategoryCode: '',
    subCategoryOptions: [],
    selectedSubIdx: 0,
    diningUnavailableTip: '默认分类「餐饮」当前已停用，请手动选择其他可用支出分类',
  };
}

Page({
  data: {
    selectedMonth: getLocalYearMonth(),
    activeTab: 'entry' as 'entry' | 'advances' | 'accounts' | 'budgets' | 'import',
    voiceVisible: false,

    // PRD §4: 仅保留 支出 / 收入 / 互转 / 工作垫付 4 项入口，下线独立退款入口
    direction: 'expense' as 'expense' | 'income' | 'self_transfer',
    txKind: 'regular' as 'regular' | 'advance_out',
    amountYuan: '',
    occurredOn: getLocalTodayIso(),
    titleInput: '',

    expenseCategories: EXPENSE_FALLBACK_CATEGORIES,
    categoryOptions: EXPENSE_FALLBACK_CATEGORIES,
    selectedCatIdx: 0,
    currentCategoryCode: DEFAULT_EXPENSE_CATEGORY_CODE as string,
    subCategoryOptions: EXPENSE_FALLBACK_CATEGORIES[0]!.subCategories,
    selectedSubIdx: 0,
    userPickedCategory: false,
    diningUnavailableTip: '',

    advanceCategories: WORK_ADVANCE_CATEGORIES.map((c) => ({ code: c.code, name: c.name })),
    advanceCategoryCode: 'adv_transport' as WorkAdvanceCategoryCode,

    bonusPeriodOptions: bonusPeriods(getLocalTodayIso()),
    submittingTransaction: false,
    submittingImport: false,
    submittingLumpSum: false,
    selectedBonusIdx: 0,

    accounts: [] as AccountView[],
    selectedAccIdx: 0,
    counterpartyAccIdx: 0,

    isSubscription: false,
    cycleLabels: ['按月续费', '按季续费', '按年续费'],
    cycleCodes: ['monthly', 'quarterly', 'yearly'] as const,
    selectedCycleIdx: 2,

    aiAdviceStatus: '' as '' | 'clear' | 'ambiguous' | 'conflict',
    aiAdviceReason: '',
    aiSuggestedCat: '',
    aiSuggestedSub: '',

    transactions: [] as TransactionView[],
    hasActiveLumpSum: false,
    lumpSumCalibrationPending: false,
    lumpResidualYuan: '0.00',
    showLumpDedupeModal: false,
    showLumpCalibratePromptModal: false,
    lastSavedLumpResidualYuan: '0.00',

    // Original Payment Deletion Confirmation Modal (PRD §4)
    deletePreview: null as DeletePreviewModalState | null,
    deletingTx: false,

    newAccName: '',
    accTypeLabels: ['银行储蓄卡', '现金账户'],
    newAccTypeIdx: 0,
    newAccInitialYuan: '',
    calibratingAccId: '',
    calibratingAccName: '',
    calibratingBookCents: 0,
    calibratingBookYuan: '0.00',
    calibrateActualYuan: '',
    calibratingDiffYuan: '0.00',
    calibrateIncludeInUncategorized: false,

    itemizedExpenseCents: 0,
    itemizedExpenseYuan: '0.00',
    reportTotalYuan: '0.00',
    monthCashflowIncomeYuan: '0.00',
    annualIncomeYuan: '0.00',
    gameBudgetText: '',
    bucketProgress: [] as BucketProgressView[],

    pendingAdvances: [] as AdvanceItemView[],
    advanceHistory: [] as AdvanceItemView[],
    totalPendingAdvanceYuan: '0.00',

    settlingAdvanceId: '',
    settlingAdvanceTitle: '',
    settlingAdvanceCatName: '',
    settlingRemainingYuan: '0.00',
    reimburseInputYuan: '',
    reimburseAccIdx: 0,
    convertCatIdx: 0,
    convertSubOptions: EXPENSE_FALLBACK_CATEGORIES[0]!.subCategories,
    convertSubIdx: 0,

    lumpMode: 'full' as 'full' | 'diff',
    lumpTotalInputYuan: '',
    lumpPreviewDiffYuan: '0.00',
    lumpPreviewReportYuan: '0.00',

    importSourceLabels: ['微信离线账单', '支付宝离线账单'],
    importSourceCodes: ['wechat_offline', 'alipay_offline'] as const,
    importSourceIdx: 0,
    encodingOptions: ['自动探测', 'UTF-8', 'GBK'],
    encodingIdx: 0,
    choosingBillFile: false,
    lastSelectedBase64: '',
    lastSelectedFormat: 'csv' as 'csv' | 'xlsx',
    importJobId: '',
    importDetectedEncoding: '',
    importReadyCount: 0,
    importSelectedCount: 0,
    importDupCount: 0,
    importReadyRowIds: [] as string[],
    importPreviewRows: [] as Array<{
      id: string;
      occurredOn: string;
      direction: string;
      amountYuan: string;
      titleText: string;
      paymentMethod: string;
      rowStatus: string;
      selected: boolean;
      candidateHint: string;
      suggestedCategoryLabel: string;
    }>,
    importPaymentMappings: [] as Array<{
      paymentMethod: string;
      accountIdx: number;
    }>,
    importDeductLumpSum: false,

    projectOptions: [{ id: '', name: '不关联个人项目' }] as Array<{ id: string; name: string }>,
    selectedProjectIdx: 0,
    subscriptionsList: [] as Array<{
      id: string;
      name: string;
      amountYuan: string;
      cycle: string;
      nextRenewalDate: string;
      status: string;
    }>,

    showResetModal: false,
    resetPrivCount: 0,
    resetCalCount: 0,
    resetFamilyPreservedCount: 0,
  },

  onLoad(options: Record<string, string | undefined>) {
    const occurredOn = getLocalTodayIso();
    this.setData({ occurredOn, selectedMonth: occurredOn.slice(0, 7), bonusPeriodOptions: bonusPeriods(occurredOn) });
    if (options.tab) this.openFinanceTab(options.tab);
  },

  openFinanceTab(tab: unknown) {
    if (tab === 'accounts' || tab === 'import' || tab === 'advances' || tab === 'budgets' || tab === 'entry') {
      this.setData({ activeTab: tab });
    }
  },

  async onPullDownRefresh() {
    try {
      await this.onReloadAll();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  onShow() {
    const tabBar = this.getTabBar?.() as
      | { setData?: (d: { selected: number; hidden?: boolean }) => void }
      | undefined;
    tabBar?.setData?.({ selected: 1, hidden: Boolean(this.data.voiceVisible) });
    const jumpTab = wx.getStorageSync(FINANCE_TAB_STORAGE_KEY);
    wx.removeStorageSync(FINANCE_TAB_STORAGE_KEY);
    this.openFinanceTab(jumpTab);
    void this.onReloadAll();
  },

  onHide() {
    this.cancelClassification();
  },

  onUnload() {
    this.cancelClassification();
  },

  noop() {
    // Prevent modal backdrop click-through
  },

  applyDefaultExpenseCategory(expenseList?: CategoryOption[]) {
    const list = expenseList ?? this.data.expenseCategories;
    const sel = resolveDefaultExpenseSelection(list);
    this.setData({
      categoryOptions: list,
      selectedCatIdx: sel.selectedCatIdx,
      currentCategoryCode: sel.currentCategoryCode,
      subCategoryOptions: sel.subCategoryOptions,
      selectedSubIdx: sel.selectedSubIdx,
      diningUnavailableTip: sel.diningUnavailableTip,
      userPickedCategory: false,
    });
  },

  async onReloadAll() {
    const boot = (await syncBootstrapConfig()) ?? getCachedBootstrap();
    if (boot && boot.categories.length > 0) {
      const mappedExpense: CategoryOption[] = boot.categories
        .filter((c) => c.code !== 'cat')
        .map((c) => ({
          code: c.code,
          name: c.name,
          direction: 'expense',
          subCategories: Array.isArray(c.sub_categories) ? c.sub_categories : ['默认子类'],
        }));

      this.setData({ expenseCategories: mappedExpense });

      if (this.data.direction === 'expense' && this.data.txKind === 'regular') {
        if (this.data.userPickedCategory && this.data.currentCategoryCode) {
          const keepIdx = mappedExpense.findIndex((c) => c.code === this.data.currentCategoryCode);
          if (keepIdx >= 0) {
            const cat = mappedExpense[keepIdx]!;
            const nextSubIdx = Math.min(this.data.selectedSubIdx, Math.max(0, cat.subCategories.length - 1));
            this.setData({
              categoryOptions: mappedExpense,
              selectedCatIdx: keepIdx,
              subCategoryOptions: cat.subCategories,
              selectedSubIdx: nextSubIdx,
              diningUnavailableTip: '',
            });
          } else {
            this.applyDefaultExpenseCategory(mappedExpense);
          }
        } else {
          this.applyDefaultExpenseCategory(mappedExpense);
        }
      } else if (this.data.direction === 'income') {
        this.setData({ categoryOptions: INCOME_CATEGORIES, diningUnavailableTip: '' });
      }
    }

    await Promise.all([
      this.loadAccounts(),
      this.loadTransactions(),
      this.loadFinanceSummary(),
      this.loadProjectsAndSubscriptions(),
    ]);
  },

  async loadProjectsAndSubscriptions() {
    try {
      const [subRes, projRes] = await Promise.all([
        requestApi<{
          subscriptions: Array<{
            id: string;
            name: string;
            amount_cents: number;
            cycle: string;
            next_renewal_date: string | null;
            status: string;
          }>;
        }>({ path: '/subscriptions' }),
        requestApi<{
          projects?: Array<{ id: string; name: string; status: string }>;
        }>({ path: '/career/overview' }).catch(() => ({ projects: [] })),
      ]);

      const activeProjs = (projRes.projects ?? []).filter((p) => p.status !== 'archived');
      this.setData({
        projectOptions: [{ id: '', name: '不关联个人项目' }, ...activeProjs.map((p) => ({ id: p.id, name: p.name }))],
        subscriptionsList: (subRes.subscriptions ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          amountYuan: centsToYuanText(Number(s.amount_cents)),
          cycle: s.cycle === 'yearly' ? '按年' : s.cycle === 'quarterly' ? '按季' : '按月',
          nextRenewalDate: s.next_renewal_date ? String(s.next_renewal_date).slice(0, 10) : '',
          status: s.status,
        })),
      });
    } catch {
      // ignore if career route not yet mounted or offline
    }
  },

  async loadAccounts() {
    try {
      const res = await requestApi<{
        accounts: Array<{
          id: string;
          name: string;
          accountType: 'debit_card' | 'cash';
          pendingInitial: boolean;
          currentBalanceCents: number;
        }>;
      }>({ path: '/accounts' });
      this.setData({
        accounts: res.accounts.map((a) => ({
          id: a.id,
          name: a.name,
          accountType: a.accountType,
          pendingInitial: a.pendingInitial,
          currentBalanceCents: Number(a.currentBalanceCents),
          balanceYuan: centsToYuanText(a.currentBalanceCents),
        })),
      });
    } catch {
      // handled globally
    }
  },

  async loadTransactions() {
    try {
      const res = await requestApi<{
        transactions: Array<{
          id: string;
          title: string;
          sub_category_name: string;
          direction: string;
          tx_kind?: string;
          advance_category_name?: string | null;
          source: string;
          occurred_on: string;
          budget_month: string;
          amount_cents: number;
        }>;
        monthlyLumpSum: { residual_cents: number } | null;
      }>({ path: `/transactions?month=${this.data.selectedMonth}` });

      const residual = res.monthlyLumpSum ? Number(res.monthlyLumpSum.residual_cents) : 0;
      this.setData({
        transactions: res.transactions.map((t) => {
          const kind = t.tx_kind || 'regular';
          return {
            id: t.id,
            title: t.title,
            sub_category_name: t.sub_category_name,
            direction: t.direction,
            txKind: kind,
            txKindLabel: TX_KIND_LABELS[kind] ?? '',
            advanceCategoryName: t.advance_category_name ?? '',
            source: t.source,
            occurredOnText: String(t.occurred_on).slice(0, 10),
            budgetMonth: t.budget_month,
            amountYuan: centsToYuanText(Number(t.amount_cents)),
          };
        }),
        hasActiveLumpSum: residual > 0,
        lumpResidualYuan: centsToYuanText(residual),
      });
    } catch {
      // handled globally
    }
  },

  async loadFinanceSummary() {
    try {
      const res = await requestApi<{
        buckets: Array<{
          code: string;
          name: string;
          monthlyAmountCents: number;
          annualRolloverCents: number;
          isAnnualRollover: boolean;
          monthSpentCents: number;
          yearCumulativeSpentCents: number;
          overspent: boolean;
        }>;
        gameSubBudget: { budgetCents: number | null; spentCents: number };
        monthlyExpenseReport: {
          supplementMode?: 'full' | 'diff';
          itemizedExpenseCents: number;
          lumpSumResidualCents: number;
          lumpSumCalibrationPending?: boolean;
          reportTotalExpenseCents: number;
        };
        incomeSummary: {
          monthCashflowIncomeCents: number;
          annualIncomeCents: number;
        };
        pendingAdvances?: Array<{
          id: string;
          title: string;
          occurredOn: string;
          budgetMonth: string;
          principalCents: number;
          reimbursedCents: number;
          convertedExpenseCents?: number;
          remainingCents: number;
          status: string;
          advanceCategoryCode?: string | null;
          advanceCategoryName?: string;
          categoryName?: string;
          subCategoryName?: string;
        }>;
        advanceHistory?: Array<{
          id: string;
          title: string;
          occurredOn: string;
          budgetMonth: string;
          principalCents: number;
          reimbursedCents: number;
          convertedExpenseCents?: number;
          remainingCents: number;
          status: string;
          advanceCategoryCode?: string | null;
          advanceCategoryName?: string;
          categoryName?: string;
          subCategoryName?: string;
        }>;
      }>({ path: `/finance/summary?month=${this.data.selectedMonth}` });

      const itemizedCents = Number(res.monthlyExpenseReport.itemizedExpenseCents);
      const residualCents = Number(res.monthlyExpenseReport.lumpSumResidualCents);

      const mapAdvance = (
        a: NonNullable<typeof res.pendingAdvances>[number]
      ): AdvanceItemView => ({
        id: a.id,
        title: a.title,
        occurredOn: a.occurredOn,
        budgetMonth: a.budgetMonth,
        principalYuan: centsToYuanText(a.principalCents),
        reimbursedYuan: centsToYuanText(a.reimbursedCents),
        convertedExpenseYuan: centsToYuanText(a.convertedExpenseCents ?? 0),
        remainingYuan: centsToYuanText(a.remainingCents),
        remainingCents: a.remainingCents,
        status: a.status,
        statusLabel: ADVANCE_STATUS_LABELS[a.status] ?? a.status,
        advanceCategoryCode: a.advanceCategoryCode ?? '',
        advanceCategoryName: a.advanceCategoryName ?? '工作垫付',
        convertedCategoryLabel:
          a.status === 'converted_expense'
            ? `${a.categoryName ?? ''} · ${a.subCategoryName ?? ''}`
            : '',
      });

      const pendingAdvances = (res.pendingAdvances ?? []).map(mapAdvance);
      const advanceHistory = (res.advanceHistory ?? []).map(mapAdvance);
      const totalPendingCents = pendingAdvances.reduce((s, a) => s + a.remainingCents, 0);

      this.setData({
        lumpMode: res.monthlyExpenseReport.supplementMode === 'diff' ? 'diff' : this.data.lumpMode,
        itemizedExpenseCents: itemizedCents,
        itemizedExpenseYuan: centsToYuanText(itemizedCents),
        lumpResidualYuan: centsToYuanText(residualCents),
        lumpPreviewDiffYuan: centsToYuanText(residualCents),
        lumpSumCalibrationPending: Boolean(res.monthlyExpenseReport.lumpSumCalibrationPending),
        reportTotalYuan: centsToYuanText(res.monthlyExpenseReport.reportTotalExpenseCents),
        lumpPreviewReportYuan: centsToYuanText(res.monthlyExpenseReport.reportTotalExpenseCents),
        monthCashflowIncomeYuan: centsToYuanText(res.incomeSummary.monthCashflowIncomeCents),
        annualIncomeYuan: centsToYuanText(res.incomeSummary.annualIncomeCents),
        gameBudgetText:
          res.gameSubBudget.budgetCents !== null
            ? `独立游戏子预算：已用 ¥${centsToYuanText(res.gameSubBudget.spentCents)} / ¥${centsToYuanText(res.gameSubBudget.budgetCents)}`
            : '',
        bucketProgress: res.buckets.map((b) => ({
          code: b.code,
          name: b.name,
          isAnnualRollover: b.isAnnualRollover,
          overspent: b.overspent,
          monthSpentYuan: centsToYuanText(b.monthSpentCents),
          monthBudgetYuan: centsToYuanText(b.monthlyAmountCents),
          yearSpentYuan: centsToYuanText(b.yearCumulativeSpentCents),
          annualRolloverYuan: centsToYuanText(b.annualRolloverCents),
        })),
        pendingAdvances,
        advanceHistory,
        totalPendingAdvanceYuan: centsToYuanText(totalPendingCents),
      });
    } catch {
      // handled globally
    }
  },

  onMonthChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedMonth: String(e.detail.value) });
    void Promise.all([this.loadTransactions(), this.loadFinanceSummary()]);
  },

  onSwitchSubTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (
      e.currentTarget.dataset as { tab: 'entry' | 'advances' | 'accounts' | 'budgets' | 'import' }
    ).tab;
    this.setData({ activeTab: tab });
  },

  onJumpToAdvancesTab() {
    this.setData({ activeTab: 'advances' });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },

  onDirectionTap(e: WechatMiniprogram.BaseEvent) {
    this.cancelClassification();
    const dir = (e.currentTarget.dataset as { dir: 'expense' | 'income' | 'self_transfer' }).dir;
    if (dir === 'expense') {
      this.setData({ direction: 'expense', txKind: 'regular', aiAdviceReason: '' });
      // PRD §4: 从收入/互转/工作垫付切回普通支出时，重新默认选中「餐饮」
      this.applyDefaultExpenseCategory();
      return;
    }
    if (dir === 'income') {
      const first = INCOME_CATEGORIES[0]!;
      this.setData({
        direction: 'income',
        txKind: 'regular',
        categoryOptions: INCOME_CATEGORIES,
        selectedCatIdx: 0,
        currentCategoryCode: first.code,
        subCategoryOptions: first.subCategories,
        selectedSubIdx: 0,
        diningUnavailableTip: '',
        aiAdviceReason: '',
      });
      return;
    }
    this.setData({
      direction: 'self_transfer',
      txKind: 'regular',
      diningUnavailableTip: '',
      aiAdviceReason: '',
    });
  },

  onSelectAdvanceEntry() {
    this.cancelClassification();
    this.setData({
      txKind: 'advance_out',
      direction: 'expense',
      advanceCategoryCode: 'adv_transport',
      diningUnavailableTip: '',
      aiAdviceReason: '',
      isSubscription: false,
    });
  },

  onSelectAdvanceCategory(e: WechatMiniprogram.BaseEvent) {
    const code = (e.currentTarget.dataset as { code: WorkAdvanceCategoryCode }).code;
    this.setData({ advanceCategoryCode: code });
  },

  onAmountInput(e: WechatMiniprogram.Input) {
    this.setData({ amountYuan: e.detail.value });
  },
  onDateChange(e: WechatMiniprogram.PickerChange) {
    const occurredOn = String(e.detail.value);
    const options = bonusPeriods(occurredOn);
    const selected = this.data.bonusPeriodOptions[this.data.selectedBonusIdx];
    this.setData({
      occurredOn, bonusPeriodOptions: options, selectedBonusIdx: Math.max(0, options.indexOf(selected ?? '')),
    });
  },
  onTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ titleInput: e.detail.value });
    this.scheduleClassification();
  },

  cancelClassification() {
    const timer = classificationTimers.get(this);
    if (timer !== undefined) clearTimeout(timer);
    classificationTimers.delete(this);
    classificationRequests.delete(this);
  },

  scheduleClassification() {
    this.cancelClassification();
    this.setData({ aiAdviceReason: '', aiSuggestedCat: '', aiSuggestedSub: '' });
    const title = this.data.titleInput.trim();
    if (title.length < 2 || this.data.direction !== 'expense' || this.data.txKind !== 'regular') return;
    const requestId = Symbol();
    classificationRequests.set(this, requestId);
    classificationTimers.set(this, setTimeout(() => {
      classificationTimers.delete(this);
      void this.triggerAiClassify(title, requestId);
    }, 350));
  },

  async triggerAiClassify(title: string, requestId: symbol) {
    try {
      const cat =
        this.data.selectedCatIdx >= 0 ? this.data.categoryOptions[this.data.selectedCatIdx] : undefined;
      const res = await requestApi<{
        status: 'clear' | 'ambiguous' | 'conflict';
        suggestedCategoryCode: string;
        suggestedSubCategory: string;
        reason: string;
      }>({
        path: '/ai/classify',
        method: 'POST',
        data: {
          title,
          selectedCategoryCode: cat?.code,
        },
      });
      if (classificationRequests.get(this) !== requestId || this.data.titleInput.trim() !== title
          || this.data.direction !== 'expense' || this.data.txKind !== 'regular') return;
      this.setData({
        aiAdviceStatus: res.status,
        aiAdviceReason: res.reason,
        aiSuggestedCat: res.suggestedCategoryCode,
        aiSuggestedSub: res.suggestedSubCategory,
      });
    } catch {
      // silent degrade
    }
  },

  onApplyAiSuggestion() {
    const idx = this.data.categoryOptions.findIndex((c) => c.code === this.data.aiSuggestedCat);
    if (idx >= 0) {
      const cat = this.data.categoryOptions[idx]!;
      const subIdx = Math.max(0, cat.subCategories.indexOf(this.data.aiSuggestedSub));
      this.setData({
        selectedCatIdx: idx,
        currentCategoryCode: cat.code,
        subCategoryOptions: cat.subCategories,
        selectedSubIdx: subIdx,
        userPickedCategory: true,
        diningUnavailableTip: '',
        aiAdviceStatus: 'clear',
      });
    }
  },

  onCategoryChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value);
    const cat = this.data.categoryOptions[idx];
    if (!cat) return;
    this.setData({
      selectedCatIdx: idx,
      currentCategoryCode: cat.code,
      subCategoryOptions: cat.subCategories,
      selectedSubIdx: 0,
      userPickedCategory: true,
      diningUnavailableTip: '',
    });
    this.scheduleClassification();
  },

  onSubCategoryChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedSubIdx: Number(e.detail.value), userPickedCategory: true });
  },
  onBonusPeriodChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedBonusIdx: Number(e.detail.value) });
  },
  onAccountChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedAccIdx: Number(e.detail.value) });
  },
  onCounterpartyChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ counterpartyAccIdx: Number(e.detail.value) });
  },
  onToggleSubscription() {
    this.setData({ isSubscription: !this.data.isSubscription });
  },
  onCycleChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedCycleIdx: Number(e.detail.value) });
  },
  onProjectChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedProjectIdx: Number(e.detail.value) });
  },
  async onCancelSubscription(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    try {
      await requestApi({
        path: `/subscriptions/${id}`,
        method: 'PUT',
        data: { status: 'cancelled' },
      });
      wx.showToast({ title: '已退订并撤销续费提醒', icon: 'success' });
      await this.loadProjectsAndSubscriptions();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '操作失败', icon: 'none' });
    }
  },
  async onSubscriptionDateChange(e: WechatMiniprogram.PickerChange) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    const nextRenewalDate = String(e.detail.value);
    try {
      await requestApi({
        path: `/subscriptions/${id}`,
        method: 'PUT',
        data: { nextRenewalDate },
      });
      wx.showToast({ title: '已更新续费日并重排提醒', icon: 'success' });
      await this.loadProjectsAndSubscriptions();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '更新失败', icon: 'none' });
    }
  },

  onPreSubmitTransaction() {
    if (this.data.submittingTransaction) return;
    const cents = yuanInputToCents(this.data.amountYuan);
    if (cents <= 0 || !this.data.titleInput.trim()) {
      wx.showToast({ title: '请填写有效金额与说明', icon: 'none' });
      return;
    }
    if (this.data.accounts.length === 0) {
      wx.showToast({ title: '请先在「账户校准」页签添加账户', icon: 'none' });
      return;
    }
    if (
      this.data.direction === 'expense' &&
      this.data.txKind === 'regular' &&
      (this.data.selectedCatIdx < 0 || !this.data.currentCategoryCode)
    ) {
      wx.showToast({ title: '请选择一个可用的支出分类', icon: 'none' });
      return;
    }
    if (this.data.direction === 'expense' && this.data.txKind === 'regular' && this.data.hasActiveLumpSum) {
      this.setData({ showLumpDedupeModal: true });
      return;
    }
    void this.submitTransaction(false);
  },

  onSubmitWithLumpDeduction() {
    this.setData({ showLumpDedupeModal: false });
    void this.submitTransaction(true);
  },
  onAlreadyRecordedViewList() {
    this.setData({ showLumpDedupeModal: false, activeTab: 'entry' });
    wx.showToast({ title: '已保留原流水，未重复记账', icon: 'none' });
  },
  onSubmitIndependentExpense() {
    this.setData({ showLumpDedupeModal: false });
    void this.submitTransaction(false);
  },

  async submitTransaction(deductFromLumpSum: boolean) {
    if (this.data.submittingTransaction) return;
    const acc = this.data.accounts[this.data.selectedAccIdx];
    if (!acc) return;

    const isAdvance = this.data.txKind === 'advance_out';
    const isSelfTransfer = this.data.direction === 'self_transfer';
    const cat = this.data.selectedCatIdx >= 0 ? this.data.categoryOptions[this.data.selectedCatIdx] : undefined;
    const sub = this.data.subCategoryOptions[this.data.selectedSubIdx] ?? '默认子类';

    if (!isAdvance && !isSelfTransfer && !cat) {
      wx.showToast({ title: '请选择记账分类', icon: 'none' });
      return;
    }

    this.setData({ submittingTransaction: true });
    try {
      await requestApi({
        path: '/transactions',
        method: 'POST',
        data: {
          idempotencyKey: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          direction: this.data.direction,
          txKind: this.data.txKind,
          amountCents: yuanInputToCents(this.data.amountYuan),
          advanceCategoryCode: isAdvance ? this.data.advanceCategoryCode : null,
          categoryCode: isAdvance ? '' : isSelfTransfer ? 'transfer' : cat!.code,
          subCategoryName: isAdvance ? '' : isSelfTransfer ? '账户互转' : sub,
          occurredOn: this.data.occurredOn,
          bonusPeriod:
            this.data.direction === 'income' && !isAdvance && cat?.code === 'bonus'
              ? this.data.bonusPeriodOptions[this.data.selectedBonusIdx]
              : null,
          accountId: acc.id,
          counterpartyAccountId: isSelfTransfer
            ? (this.data.accounts[this.data.counterpartyAccIdx]?.id ?? null)
            : null,
          title: this.data.titleInput.trim(),
          source: 'manual',
          deductFromLumpSum,
          projectId:
            !isAdvance && !isSelfTransfer && this.data.projectOptions[this.data.selectedProjectIdx]?.id
              ? this.data.projectOptions[this.data.selectedProjectIdx]!.id
              : null,
          subscription:
            this.data.direction === 'expense' && !isAdvance && this.data.isSubscription
              ? { cycle: this.data.cycleCodes[this.data.selectedCycleIdx] ?? 'yearly' }
              : null,
        },
      });

      this.cancelClassification();
      this.setData({
        amountYuan: '',
        titleInput: '',
        aiAdviceReason: '',
        isSubscription: false,
      });

      // PRD §4: 保存普通支出后新建下一笔自动重置回默认分类「餐饮」
      if (this.data.direction === 'expense' && !isAdvance) {
        this.applyDefaultExpenseCategory();
      }

      wx.showToast({ title: isAdvance ? '垫付已记入台账' : '记账成功', icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    } finally {
      this.setData({ submittingTransaction: false });
    }
  },

  onOpenSettleAdvance(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as {
      id: string;
      title: string;
      rem: string;
      advcode?: string;
      advname?: string;
    };
    const advDef = getWorkAdvanceCategoryByCode(ds.advcode);
    const list = this.data.expenseCategories;
    let defaultIdx = advDef
      ? list.findIndex((c) => c.code === advDef.defaultPersonalCategoryCode)
      : list.findIndex((c) => c.code === DEFAULT_EXPENSE_CATEGORY_CODE);
    if (defaultIdx < 0) defaultIdx = 0;
    const pickedCat = list[defaultIdx];
    const subList = pickedCat?.subCategories ?? ['日常用餐'];
    const defaultSubIdx = advDef ? Math.max(0, subList.indexOf(advDef.defaultPersonalSubCategory)) : 0;

    this.setData({
      settlingAdvanceId: ds.id,
      settlingAdvanceTitle: ds.title,
      settlingAdvanceCatName: ds.advname ?? '工作垫付',
      settlingRemainingYuan: ds.rem,
      reimburseInputYuan: ds.rem,
      reimburseAccIdx: this.data.selectedAccIdx,
      convertCatIdx: defaultIdx,
      convertSubOptions: subList,
      convertSubIdx: defaultSubIdx,
    });
  },

  onCloseSettleAdvance() {
    this.setData({ settlingAdvanceId: '', settlingAdvanceTitle: '' });
  },

  onReimburseInput(e: WechatMiniprogram.Input) {
    this.setData({ reimburseInputYuan: e.detail.value });
  },
  onReimburseAccChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ reimburseAccIdx: Number(e.detail.value) });
  },
  onConvertCatChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value);
    const cat = this.data.expenseCategories[idx];
    if (!cat) return;
    this.setData({
      convertCatIdx: idx,
      convertSubOptions: cat.subCategories,
      convertSubIdx: 0,
    });
  },
  onConvertSubChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ convertSubIdx: Number(e.detail.value) });
  },

  async onConfirmReimburseArrival() {
    const cents = yuanInputToCents(this.data.reimburseInputYuan);
    if (cents <= 0) {
      wx.showToast({ title: '请输入有效的报销到账金额', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: `/transactions/${this.data.settlingAdvanceId}/reimburse`,
        method: 'POST',
        data: {
          idempotencyKey: `reimb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          action: 'reimburse',
          reimburseAmountCents: cents,
          receiveAccountId: this.data.accounts[this.data.reimburseAccIdx]?.id,
          occurredOn: getLocalTodayIso(),
        },
      });
      this.setData({ settlingAdvanceId: '' });
      wx.showToast({ title: '报销回款已入账', icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '结算失败', icon: 'none' });
    }
  },

  async onConvertRemainderToExpense() {
    const targetCat = this.data.expenseCategories[this.data.convertCatIdx];
    if (!targetCat) {
      wx.showToast({ title: '请选择一个普通支出分类', icon: 'none' });
      return;
    }
    const targetSub = this.data.convertSubOptions[this.data.convertSubIdx] ?? targetCat.subCategories[0] ?? targetCat.name;
    try {
      await requestApi({
        path: `/transactions/${this.data.settlingAdvanceId}/reimburse`,
        method: 'POST',
        data: {
          idempotencyKey: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          action: 'convert_remainder_to_expense',
          expenseCategoryCode: targetCat.code,
          expenseSubCategoryName: targetSub,
        },
      });
      this.setData({ settlingAdvanceId: '' });
      wx.showToast({ title: `余款已转入「${targetCat.name}」支出`, icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '转换失败', icon: 'none' });
    }
  },

  // PRD §4: 原付款删除前必须拉取并核对金额、资金账户、月份与余额基准/补录余款影响
  async onDeleteTx(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    try {
      const preview = await requestApi<{
        transaction: {
          id: string;
          title: string;
          amountCents: number;
          occurredOn: string;
          budgetMonth: string;
          accountName: string;
        };
        impact: {
          blocked: boolean;
          blockMessage: string | null;
          summaryMessage: string;
        };
      }>({ path: `/transactions/${id}/delete-preview` });

      if (preview.impact.blocked) {
        wx.showModal({
          title: '无法直接删除原付款',
          content: preview.impact.blockMessage || '该笔原付款已关联历史跨月退款，不可重复冲减。',
          showCancel: false,
        });
        return;
      }

      this.setData({
        deletePreview: {
          txId: preview.transaction.id,
          title: preview.transaction.title,
          amountYuan: centsToYuanText(preview.transaction.amountCents),
          accountName: preview.transaction.accountName,
          occurredOn: preview.transaction.occurredOn,
          budgetMonth: preview.transaction.budgetMonth,
          summaryMessage: preview.impact.summaryMessage,
        },
      });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '读取删除预览失败', icon: 'none' });
    }
  },

  onCloseDeleteModal() {
    this.setData({ deletePreview: null, deletingTx: false });
  },

  async onConfirmDeleteTx() {
    const preview = this.data.deletePreview;
    if (!preview || this.data.deletingTx) return;
    this.setData({ deletingTx: true });
    try {
      await requestApi({ path: `/transactions/${preview.txId}`, method: 'DELETE' });
      this.setData({ deletePreview: null, deletingTx: false });
      wx.showToast({ title: '原付款已删除并回退对应月统计', icon: 'none' });
      await this.onReloadAll();
    } catch (err) {
      this.setData({ deletingTx: false });
      wx.showToast({ title: err instanceof Error ? err.message : '删除失败', icon: 'none' });
    }
  },

  onNewAccName(e: WechatMiniprogram.Input) {
    this.setData({ newAccName: e.detail.value });
  },
  onNewAccType(e: WechatMiniprogram.PickerChange) {
    this.setData({ newAccTypeIdx: Number(e.detail.value) });
  },
  onNewAccInitial(e: WechatMiniprogram.Input) {
    this.setData({ newAccInitialYuan: e.detail.value });
  },

  async onCreateAccount() {
    if (!this.data.newAccName.trim()) {
      wx.showToast({ title: '请输入账户名称', icon: 'none' });
      return;
    }
    const rawInitial = this.data.newAccInitialYuan.trim();
    try {
      await requestApi({
        path: '/accounts',
        method: 'POST',
        data: {
          name: this.data.newAccName.trim(),
          accountType: this.data.newAccTypeIdx === 1 ? 'cash' : 'debit_card',
          initialBalanceCents: rawInitial.length > 0 ? yuanInputToCents(rawInitial) : null,
        },
      });
      this.setData({ newAccName: '', newAccInitialYuan: '' });
      wx.showToast({ title: '账户已创建', icon: 'success' });
      await this.loadAccounts();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '创建失败', icon: 'none' });
    }
  },

  onOpenCalibrate(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; name: string };
    const acc = this.data.accounts.find((a) => a.id === ds.id);
    const bookCents = acc ? acc.currentBalanceCents : 0;
    this.setData({
      calibratingAccId: ds.id,
      calibratingAccName: ds.name,
      calibratingBookCents: bookCents,
      calibratingBookYuan: centsToYuanText(bookCents),
      calibrateActualYuan: '',
      calibratingDiffYuan: '0.00',
      calibrateIncludeInUncategorized: false,
    });
  },
  onCloseCalibrate() {
    this.setData({ calibratingAccId: '', calibratingAccName: '' });
  },
  onCalibrateActualInput(e: WechatMiniprogram.Input) {
    const val = e.detail.value;
    const actualCents = yuanInputToCents(val);
    const diffCents = actualCents - this.data.calibratingBookCents;
    const sign = diffCents > 0 ? '+' : '';
    this.setData({
      calibrateActualYuan: val,
      calibratingDiffYuan: `${sign}${(diffCents / 100).toFixed(2)}`,
    });
  },
  onToggleCalibrateUncategorized() {
    this.setData({ calibrateIncludeInUncategorized: !this.data.calibrateIncludeInUncategorized });
  },
  async onConfirmCalibrate() {
    await this.executeCalibration(false);
  },
  async executeCalibration(confirmedWithLumpSum: boolean) {
    try {
      await requestApi({
        path: `/accounts/${this.data.calibratingAccId}/calibrate`,
        method: 'POST',
        data: {
          actualBalanceCents: yuanInputToCents(this.data.calibrateActualYuan),
          includeDiffInUncategorized: this.data.calibrateIncludeInUncategorized,
          confirmedWithLumpSum,
        },
      });
      this.setData({ calibratingAccId: '', calibratingAccName: '' });
      wx.showToast({ title: '账户校准已生效', icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '校准失败';
      if (msg.includes('月度补录差额')) {
        wx.showModal({
          title: '防重复统计核对',
          content: msg,
          confirmText: '仍要计入',
          cancelText: '仅校基准',
          success: (modalRes) => {
            if (modalRes.confirm) {
              void this.executeCalibration(true);
            } else {
              this.setData({ calibrateIncludeInUncategorized: false });
              void this.executeCalibration(false);
            }
          },
        });
        return;
      }
      wx.showToast({ title: msg, icon: 'none' });
    }
  },

  recomputeLumpPreview(mode: 'full' | 'diff', rawYuan: string) {
    const inputCents = yuanInputToCents(rawYuan);
    const diffCents =
      mode === 'diff'
        ? Math.max(0, inputCents)
        : Math.max(0, inputCents - this.data.itemizedExpenseCents);
    this.setData({
      lumpMode: mode,
      lumpTotalInputYuan: rawYuan,
      lumpPreviewDiffYuan: centsToYuanText(diffCents),
      lumpPreviewReportYuan: centsToYuanText(this.data.itemizedExpenseCents + diffCents),
    });
  },

  onSwitchLumpMode(e: WechatMiniprogram.BaseEvent) {
    const mode = (e.currentTarget.dataset as { mode: 'full' | 'diff' }).mode;
    this.recomputeLumpPreview(mode, this.data.lumpTotalInputYuan);
  },

  onLumpInput(e: WechatMiniprogram.Input) {
    this.recomputeLumpPreview(this.data.lumpMode, e.detail.value);
  },

  async onSaveLumpSum() {
    if (this.data.submittingLumpSum) return;
    const amountCents = yuanInputToCents(this.data.lumpTotalInputYuan);
    this.setData({ submittingLumpSum: true });
    try {
      const res = await requestApi<{ residualCents: number }>({
        path: '/transactions/lump-sum',
        method: 'POST',
        data: {
          yearMonth: this.data.selectedMonth,
          mode: this.data.lumpMode,
          amountCents,
        },
      });
      await Promise.all([this.loadTransactions(), this.loadFinanceSummary()]);

      if (res.residualCents > 0) {
        this.setData({
          showLumpCalibratePromptModal: true,
          lastSavedLumpResidualYuan: centsToYuanText(res.residualCents),
        });
      } else {
        wx.showToast({ title: '月底补录已保存（差额 ¥0）', icon: 'success' });
      }
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '补录失败', icon: 'none' });
    } finally {
      this.setData({ submittingLumpSum: false });
    }
  },

  onDeferLumpCalibration() {
    this.setData({ showLumpCalibratePromptModal: false });
    wx.showToast({ title: '已在顶部保留待校准提醒', icon: 'none' });
  },

  onJumpToCalibrateFromLump() {
    const firstAcc = this.data.accounts[0];
    this.setData({
      showLumpCalibratePromptModal: false,
      activeTab: 'accounts',
    });
    if (firstAcc) {
      this.setData({
        calibratingAccId: firstAcc.id,
        calibratingAccName: firstAcc.name,
        calibratingBookCents: firstAcc.currentBalanceCents,
        calibratingBookYuan: firstAcc.balanceYuan,
        calibrateActualYuan: '',
        calibratingDiffYuan: '0.00',
        calibrateIncludeInUncategorized: false,
      });
    }
  },

  onImportSourceChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ importSourceIdx: Number(e.detail.value) });
  },
  onEncodingChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ encodingIdx: Number(e.detail.value) });
  },

  onChooseBillFile() {
    if (this.data.choosingBillFile) return;
    if (this.data.accounts.length === 0) {
      wx.showToast({ title: '请先添加一个关联入账账户', icon: 'none' });
      return;
    }
    this.setData({ choosingBillFile: true });
    if (typeof wx.requirePrivacyAuthorize === 'function') {
      wx.requirePrivacyAuthorize({
        success: () => this.openBillFilePicker(),
        fail: () => {
          this.setData({ choosingBillFile: false });
          wx.showToast({ title: '同意隐私保护指引后可选择账单文件', icon: 'none' });
        },
      });
    } else {
      this.openBillFilePicker();
    }
  },

  openBillFilePicker() {
    wx.chooseMessageFile({
      complete: () => this.setData({ choosingBillFile: false }),
      fail: (err) => {
        if (!err.errMsg.includes('cancel')) wx.showToast({ title: '未能选择账单文件', icon: 'none' });
      },
      count: 1,
      type: 'file',
      extension: ['csv', 'xlsx', 'zip'],
      success: (res) => {
        const file = res.tempFiles[0];
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.zip')) {
          wx.showModal({
            title: '请先在本机解压账单压缩包',
            content:
              '微信/支付宝导出的加密 .zip 请先在手机文件管理中用解压码解压为 .csv 或 .xlsx，发送至『文件传输助手』后再选择。',
            showCancel: false,
          });
          return;
        }
        const fmt: 'csv' | 'xlsx' = lower.endsWith('.xlsx') ? 'xlsx' : 'csv';
        const fs = wx.getFileSystemManager();
        fs.readFile({
          filePath: file.path,
          encoding: 'base64',
          success: (readRes) => {
            const b64 = String(readRes.data);
            this.setData({ lastSelectedBase64: b64, lastSelectedFormat: fmt });
            void this.previewOfflineBill(b64, fmt);
          },
          fail: () => wx.showToast({ title: '读取账单文件失败', icon: 'none' }),
        });
      },
    });
  },

  onRetryParseCachedFile() {
    if (!this.data.lastSelectedBase64) return;
    void this.previewOfflineBill(this.data.lastSelectedBase64, this.data.lastSelectedFormat);
  },

  async previewOfflineBill(fileBase64: string, fileFormat: 'csv' | 'xlsx') {
    const encOpt = this.data.encodingOptions[this.data.encodingIdx];
    const forceEncoding = encOpt === 'UTF-8' || encOpt === 'GBK' ? encOpt : undefined;
    try {
      const res = await requestApi<{
        jobId: string;
        detectedEncoding: string;
        paymentMethods?: string[];
        summary: { ready: number; duplicate: number };
        rows: Array<{
          id: string;
          occurredOn: string;
          direction: string;
          amountCents: number;
          counterparty: string;
          goodsDesc: string;
          paymentMethod?: string;
          rowStatus: string;
          candidateSummary?: { title: string; amountCents: number; occurredOn: string } | null;
          suggestedCategoryCode?: string;
          suggestedSubCategory?: string;
        }>;
      }>({
        path: '/imports/preview',
        method: 'POST',
        data: {
          source: this.data.importSourceCodes[this.data.importSourceIdx] ?? 'wechat_offline',
          fileFormat,
          fileBase64,
          defaultAccountId: this.data.accounts[0]!.id,
          forceEncoding,
        },
      });
      const previewRows = res.rows.map((r) => ({
        id: r.id,
        occurredOn: r.occurredOn,
        direction: r.direction,
        amountYuan: centsToYuanText(Number(r.amountCents)),
        titleText: `${r.counterparty || ''} ${r.goodsDesc || ''}`.trim() || '导入明细',
        paymentMethod: r.paymentMethod || '默认支付方式',
        rowStatus: r.rowStatus,
        selected: r.rowStatus === 'ready' && !r.candidateSummary,
        candidateHint: r.candidateSummary
          ? `疑似已手记：${r.candidateSummary.title} ¥${centsToYuanText(r.candidateSummary.amountCents)}`
          : '',
        suggestedCategoryLabel: r.suggestedSubCategory || '待归类',
      }));
      const selectedIds = previewRows.filter((r) => r.selected).map((r) => r.id);
      const pmList = Array.isArray(res.paymentMethods) ? res.paymentMethods : [];
      this.setData({
        importJobId: res.jobId,
        importDetectedEncoding: res.detectedEncoding,
        importReadyCount: res.summary.ready,
        importSelectedCount: selectedIds.length,
        importDupCount: res.summary.duplicate,
        importReadyRowIds: selectedIds,
        importPreviewRows: previewRows,
        importPaymentMappings: pmList.map((pm) => ({ paymentMethod: pm, accountIdx: 0 })),
        importDeductLumpSum: false,
      });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '账单解析失败', icon: 'none' });
    }
  },

  onToggleImportRow(e: WechatMiniprogram.BaseEvent) {
    const idx = Number((e.currentTarget.dataset as { index: number }).index);
    const rows = [...this.data.importPreviewRows];
    const row = rows[idx];
    if (!row || row.rowStatus !== 'ready') return;
    rows[idx] = { ...row, selected: !row.selected };
    const selectedIds = rows.filter((r) => r.selected).map((r) => r.id);
    this.setData({
      importPreviewRows: rows,
      importReadyRowIds: selectedIds,
      importSelectedCount: selectedIds.length,
    });
  },

  onImportPaymentAccountChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number((e.currentTarget.dataset as { index: number }).index);
    const accIdx = Number(e.detail.value);
    const mappings = [...this.data.importPaymentMappings];
    const cur = mappings[idx];
    if (!cur) return;
    mappings[idx] = { ...cur, accountIdx: accIdx };
    this.setData({ importPaymentMappings: mappings });
  },

  onToggleImportDeductLumpSum() {
    this.setData({ importDeductLumpSum: !this.data.importDeductLumpSum });
  },

  async onConfirmImport() {
    if (this.data.submittingImport) return;
    if (!this.data.importJobId || this.data.importReadyRowIds.length === 0) {
      wx.showToast({ title: '请至少勾选 1 笔可入账记录', icon: 'none' });
      return;
    }
    const paymentMethodAccountMap: Record<string, string> = {};
    for (const m of this.data.importPaymentMappings) {
      const acc = this.data.accounts[m.accountIdx];
      if (acc) {
        paymentMethodAccountMap[m.paymentMethod] = acc.id;
      }
    }
    this.setData({ submittingImport: true });
    try {
      const res = await requestApi<{ importedCount: number }>({
        path: `/imports/${this.data.importJobId}/confirm`,
        method: 'POST',
        data: {
          selectedRowIds: this.data.importReadyRowIds,
          paymentMethodAccountMap,
          deductFromLumpSum: this.data.importDeductLumpSum,
        },
      });
      this.setData({
        importJobId: '',
        importReadyRowIds: [],
        importPreviewRows: [],
        importPaymentMappings: [],
        importSelectedCount: 0,
      });
      wx.showToast({ title: `已导入 ${res.importedCount} 笔`, icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '导入失败', icon: 'none' });
    } finally {
      this.setData({ submittingImport: false });
    }
  },

  async onExportCsv() {
    const fileName = 'liberty-personal-ledger.csv';
    const filePath = `${wx.env.USER_DATA_PATH}/${fileName}`;
    try {
      const csv = await requestApi<string>({ path: '/transactions/export-csv', responseType: 'text' });
      if (typeof csv !== 'string') throw new Error('账单文件格式无效');
      wx.getFileSystemManager().writeFileSync(filePath, csv, 'utf8');
      wx.shareFileMessage({
        filePath,
        fileName,
        fail: (err) => {
          wx.showToast({
            title: err.errMsg.includes('cancel') ? '已生成账单，可再次导出并转发' : '暂时无法打开文件转发面板',
            icon: 'none',
          });
        },
      });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '导出账单失败', icon: 'none' });
    }
  },

  async onOpenResetPreview() {
    try {
      const res = await requestApi<{
        privateTransactionsToClear: number;
        calibrationsToClear: number;
        familyJointRecordsPreserved: number;
      }>({ path: '/ledger/reset-preview' });
      this.setData({
        showResetModal: true,
        resetPrivCount: res.privateTransactionsToClear,
        resetCalCount: res.calibrationsToClear,
        resetFamilyPreservedCount: res.familyJointRecordsPreserved,
      });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '读取预览失败', icon: 'none' });
    }
  },

  onCloseResetModal() {
    this.setData({ showResetModal: false });
  },

  async onConfirmLedgerReset() {
    try {
      await requestApi({
        path: '/ledger/reset',
        method: 'POST',
        data: {
          confirmToken: 'CONFIRM_RESET_PERSONAL_LEDGER',
          idempotencyKey: `reset_${Date.now()}`,
          clearBudgets: false,
        },
      });
      this.setData({ showResetModal: false });
      wx.showToast({ title: '个人账本已安全重置', icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '重置失败', icon: 'none' });
    }
  },
});
