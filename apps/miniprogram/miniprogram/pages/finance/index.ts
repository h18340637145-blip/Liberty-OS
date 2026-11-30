import {
  CLOUDBASE_ENV_ID,
  LOCAL_DEV_API_BASE,
  centsToYuanText,
  getCachedBootstrap,
  getMpToken,
  requestApi,
  syncBootstrapConfig,
  yuanInputToCents,
} from '../../services/api';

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
  balanceYuan: string;
}

interface TransactionView {
  id: string;
  title: string;
  sub_category_name: string;
  direction: string;
  source: string;
  occurredOnText: string;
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

const FALLBACK_CATEGORIES: CategoryOption[] = [
  { code: 'dining', name: '餐饮', direction: 'expense', subCategories: ['日常用餐', '食材', '咖啡茶饮'] },
  { code: 'housing', name: '居住', direction: 'expense', subCategories: ['房租', '水电燃气', '物业'] },
  { code: 'transport', name: '交通', direction: 'expense', subCategories: ['公共交通', '打车', '高铁机票'] },
  { code: 'lifestyle', name: '生活与娱乐', direction: 'expense', subCategories: ['日常消费', '游戏', '服饰鞋包'] },
  { code: 'insurance', name: '保险', direction: 'expense', subCategories: ['本人', '家人', '猫'] },
  { code: 'cat', name: '养猫', direction: 'expense', subCategories: ['猫粮零食', '猫砂用品', '就诊'] },
  { code: 'startup', name: '个人创业', direction: 'expense', subCategories: ['SaaS 与工具', '云资源'] },
  { code: 'salary', name: '工资薪金', direction: 'income', subCategories: ['工资收入'] },
  { code: 'bonus', name: '奖金补贴', direction: 'income', subCategories: ['季度奖', '年终奖'] },
];

Page({
  data: {
    selectedMonth: new Date().toISOString().slice(0, 7),
    activeTab: 'entry' as 'entry' | 'accounts' | 'budgets' | 'import',
    voiceVisible: false,

    direction: 'expense' as 'expense' | 'income' | 'self_transfer',
    amountYuan: '',
    occurredOn: new Date().toISOString().slice(0, 10),
    titleInput: '',
    categoryOptions: FALLBACK_CATEGORIES,
    selectedCatIdx: 0,
    currentCategoryCode: 'dining',
    subCategoryOptions: FALLBACK_CATEGORIES[0]!.subCategories,
    selectedSubIdx: 0,

    bonusPeriodOptions: ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4', '2026'],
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
    lumpResidualYuan: '0.00',
    showLumpDedupeModal: false,

    newAccName: '',
    accTypeLabels: ['银行储蓄卡', '现金账户'],
    newAccTypeIdx: 0,
    newAccInitialYuan: '',
    calibratingAccId: '',
    calibratingAccName: '',
    calibrateActualYuan: '',

    itemizedExpenseYuan: '0.00',
    reportTotalYuan: '0.00',
    monthCashflowIncomeYuan: '0.00',
    annualIncomeYuan: '0.00',
    gameBudgetText: '',
    bucketProgress: [] as BucketProgressView[],
    lumpTotalInputYuan: '',

    importSourceLabels: ['微信离线账单', '支付宝离线账单'],
    importSourceCodes: ['wechat_offline', 'alipay_offline'] as const,
    importSourceIdx: 0,
    encodingOptions: ['自动探测', 'UTF-8', 'GBK'],
    encodingIdx: 0,
    lastSelectedBase64: '',
    lastSelectedFormat: 'csv' as 'csv' | 'xlsx',
    importJobId: '',
    importDetectedEncoding: '',
    importReadyCount: 0,
    importDupCount: 0,
    importReadyRowIds: [] as string[],

    showResetModal: false,
    resetPrivCount: 0,
    resetCalCount: 0,
    resetFamilyPreservedCount: 0,
  },

  onShow() {
    const tabBar = this.getTabBar?.() as { setData?: (d: { selected: number }) => void } | undefined;
    tabBar?.setData?.({ selected: 1 });
    const jumpTab = wx.getStorageSync('liberty_finance_initial_tab');
    if (jumpTab === 'accounts' || jumpTab === 'import') {
      wx.removeStorageSync('liberty_finance_initial_tab');
      this.setData({ activeTab: jumpTab });
    }
    void this.onReloadAll();
  },

  async onReloadAll() {
    const boot = (await syncBootstrapConfig()) ?? getCachedBootstrap();
    if (boot && boot.categories.length > 0) {
      const mapped: CategoryOption[] = boot.categories.map((c) => ({
        code: c.code,
        name: c.name,
        direction: c.direction,
        subCategories: Array.isArray(c.sub_categories) ? c.sub_categories : ['默认子类'],
      }));
      const first = mapped[0]!;
      this.setData({
        categoryOptions: mapped,
        selectedCatIdx: 0,
        currentCategoryCode: first.code,
        subCategoryOptions: first.subCategories,
        selectedSubIdx: 0,
      });
    }

    await Promise.all([this.loadAccounts(), this.loadTransactions(), this.loadFinanceSummary()]);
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
          source: string;
          occurred_on: string;
          amount_cents: number;
        }>;
        monthlyLumpSum: { residual_cents: number } | null;
      }>({ path: `/transactions?month=${this.data.selectedMonth}` });

      const residual = res.monthlyLumpSum ? Number(res.monthlyLumpSum.residual_cents) : 0;
      this.setData({
        transactions: res.transactions.map((t) => ({
          id: t.id,
          title: t.title,
          sub_category_name: t.sub_category_name,
          direction: t.direction,
          source: t.source,
          occurredOnText: String(t.occurred_on).slice(0, 10),
          amountYuan: centsToYuanText(Number(t.amount_cents)),
        })),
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
          itemizedExpenseCents: number;
          lumpSumResidualCents: number;
          reportTotalExpenseCents: number;
        };
        incomeSummary: {
          monthCashflowIncomeCents: number;
          annualIncomeCents: number;
        };
      }>({ path: `/finance/summary?month=${this.data.selectedMonth}` });

      this.setData({
        itemizedExpenseYuan: centsToYuanText(res.monthlyExpenseReport.itemizedExpenseCents),
        lumpResidualYuan: centsToYuanText(res.monthlyExpenseReport.lumpSumResidualCents),
        reportTotalYuan: centsToYuanText(res.monthlyExpenseReport.reportTotalExpenseCents),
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
    const tab = (e.currentTarget.dataset as { tab: 'entry' | 'accounts' | 'budgets' | 'import' }).tab;
    this.setData({ activeTab: tab });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },

  onDirectionTap(e: WechatMiniprogram.BaseEvent) {
    const dir = (e.currentTarget.dataset as { dir: 'expense' | 'income' | 'self_transfer' }).dir;
    this.setData({ direction: dir });
  },

  onAmountInput(e: WechatMiniprogram.Input) {
    this.setData({ amountYuan: e.detail.value });
  },
  onDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ occurredOn: String(e.detail.value) });
  },
  onTitleInput(e: WechatMiniprogram.Input) {
    const val = e.detail.value;
    this.setData({ titleInput: val });
    if (val.trim().length >= 2 && this.data.direction === 'expense') {
      void this.triggerAiClassify(val.trim());
    }
  },

  async triggerAiClassify(title: string) {
    try {
      const cat = this.data.categoryOptions[this.data.selectedCatIdx];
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
    });
    if (this.data.titleInput.trim().length >= 2 && this.data.direction === 'expense') {
      void this.triggerAiClassify(this.data.titleInput.trim());
    }
  },

  onSubCategoryChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedSubIdx: Number(e.detail.value) });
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

  onPreSubmitTransaction() {
    const cents = yuanInputToCents(this.data.amountYuan);
    if (cents <= 0 || !this.data.titleInput.trim()) {
      wx.showToast({ title: '请填写有效金额与说明', icon: 'none' });
      return;
    }
    if (this.data.accounts.length === 0) {
      wx.showToast({ title: '请先在「账户校准」页签添加账户', icon: 'none' });
      return;
    }
    if (this.data.direction === 'expense' && this.data.hasActiveLumpSum) {
      this.setData({ showLumpDedupeModal: true });
      return;
    }
    void this.submitTransaction(false);
  },

  onSubmitWithLumpDeduction() {
    this.setData({ showLumpDedupeModal: false });
    void this.submitTransaction(true);
  },
  onSubmitIndependentExpense() {
    this.setData({ showLumpDedupeModal: false });
    void this.submitTransaction(false);
  },
  onCancelLumpModal() {
    this.setData({ showLumpDedupeModal: false });
  },

  async submitTransaction(deductFromLumpSum: boolean) {
    const acc = this.data.accounts[this.data.selectedAccIdx];
    const cat = this.data.categoryOptions[this.data.selectedCatIdx];
    const sub = this.data.subCategoryOptions[this.data.selectedSubIdx] ?? '默认子类';
    if (!acc || !cat) return;

    try {
      await requestApi({
        path: '/transactions',
        method: 'POST',
        data: {
          idempotencyKey: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          direction: this.data.direction,
          amountCents: yuanInputToCents(this.data.amountYuan),
          categoryCode: this.data.direction === 'self_transfer' ? 'lifestyle' : cat.code,
          subCategoryName: this.data.direction === 'self_transfer' ? '账户互转' : sub,
          occurredOn: this.data.occurredOn,
          bonusPeriod:
            this.data.direction === 'income' && cat.code === 'bonus'
              ? this.data.bonusPeriodOptions[this.data.selectedBonusIdx]
              : null,
          accountId: acc.id,
          counterpartyAccountId:
            this.data.direction === 'self_transfer'
              ? (this.data.accounts[this.data.counterpartyAccIdx]?.id ?? null)
              : null,
          title: this.data.titleInput.trim(),
          source: 'manual',
          deductFromLumpSum,
          subscription:
            this.data.direction === 'expense' && this.data.isSubscription
              ? { cycle: this.data.cycleCodes[this.data.selectedCycleIdx] ?? 'yearly' }
              : null,
        },
      });
      this.setData({ amountYuan: '', titleInput: '', aiAdviceReason: '' });
      wx.showToast({ title: '记账成功', icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  async onDeleteTx(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    try {
      await requestApi({ path: `/transactions/${id}`, method: 'DELETE' });
      wx.showToast({ title: '已删除', icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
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
    this.setData({ calibratingAccId: ds.id, calibratingAccName: ds.name, calibrateActualYuan: '' });
  },
  onCloseCalibrate() {
    this.setData({ calibratingAccId: '', calibratingAccName: '' });
  },
  onCalibrateActualInput(e: WechatMiniprogram.Input) {
    this.setData({ calibrateActualYuan: e.detail.value });
  },
  async onConfirmCalibrate() {
    try {
      await requestApi({
        path: `/accounts/${this.data.calibratingAccId}/calibrate`,
        method: 'POST',
        data: {
          actualBalanceCents: yuanInputToCents(this.data.calibrateActualYuan),
        },
      });
      this.setData({ calibratingAccId: '', calibratingAccName: '' });
      wx.showToast({ title: '校准已生效', icon: 'success' });
      await this.loadAccounts();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '校准失败', icon: 'none' });
    }
  },

  onLumpInput(e: WechatMiniprogram.Input) {
    this.setData({ lumpTotalInputYuan: e.detail.value });
  },
  async onSaveLumpSum() {
    try {
      await requestApi({
        path: '/transactions/lump-sum',
        method: 'POST',
        data: {
          yearMonth: this.data.selectedMonth,
          inputTotalCents: yuanInputToCents(this.data.lumpTotalInputYuan),
        },
      });
      wx.showToast({ title: '补录已保存，请核对卡余额', icon: 'none' });
      await Promise.all([this.loadTransactions(), this.loadFinanceSummary()]);
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '补录失败', icon: 'none' });
    }
  },

  onImportSourceChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ importSourceIdx: Number(e.detail.value) });
  },
  onEncodingChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ encodingIdx: Number(e.detail.value) });
  },

  onChooseBillFile() {
    if (this.data.accounts.length === 0) {
      wx.showToast({ title: '请先添加一个关联入账账户', icon: 'none' });
      return;
    }
    wx.chooseMessageFile({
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
            content: '微信/支付宝导出的加密 .zip 请先在手机文件管理中用解压码解压为 .csv 或 .xlsx，发送至『文件传输助手』后再选择。',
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
        summary: { ready: number; duplicate: number };
        rows: Array<{ id: string; rowStatus: string }>;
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
      this.setData({
        importJobId: res.jobId,
        importDetectedEncoding: res.detectedEncoding,
        importReadyCount: res.summary.ready,
        importDupCount: res.summary.duplicate,
        importReadyRowIds: res.rows.filter((r) => r.rowStatus === 'ready').map((r) => r.id),
      });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '账单解析失败', icon: 'none' });
    }
  },

  async onConfirmImport() {
    if (!this.data.importJobId || this.data.importReadyRowIds.length === 0) {
      wx.showToast({ title: '没有可导入的新记录', icon: 'none' });
      return;
    }
    try {
      const res = await requestApi<{ importedCount: number }>({
        path: `/imports/${this.data.importJobId}/confirm`,
        method: 'POST',
        data: { selectedRowIds: this.data.importReadyRowIds },
      });
      this.setData({ importJobId: '', importReadyRowIds: [] });
      wx.showToast({ title: `已导入 ${res.importedCount} 笔`, icon: 'success' });
      await this.onReloadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '导入失败', icon: 'none' });
    }
  },

  onExportCsv() {
    const token = getMpToken();
    const wxCloud = (wx as unknown as { cloud?: { callContainer?: unknown } }).cloud;
    const targetPath = `${wx.env.USER_DATA_PATH}/liberty-personal-ledger.csv`;

    const writeAndShare = (csvContent: string) => {
      const fs = wx.getFileSystemManager();
      fs.writeFileSync(targetPath, csvContent, 'utf8');
      wx.shareFileMessage({
        filePath: targetPath,
        fileName: 'liberty-personal-ledger.csv',
        fail: () => {
          wx.showToast({ title: `已导出至 ${CLOUDBASE_ENV_ID} 本地沙盒`, icon: 'none' });
        },
      });
    };

    if (!wxCloud?.callContainer) {
      wx.request({
        url: `${LOCAL_DEV_API_BASE}/api/v1/transactions/export-csv`,
        method: 'GET',
        header: { Authorization: `Bearer ${token}` },
        success: (r) => writeAndShare(String(r.data)),
      });
      return;
    }

    void requestApi<string>({ path: '/transactions/export-csv', method: 'GET' }).then((csv) => {
      writeAndShare(String(csv));
    });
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
