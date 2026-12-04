import { requestApi, yuanInputToCents } from '../../services/api';
import {
  type BucketRatioInput,
  type BudgetBucketCode,
  DEFAULT_BUDGET_BUCKETS,
  allocateRemainingToSavings,
  bpToPercent,
  computeBudgetAllocation,
  percentToBp,
  reverseCalculateRatioBpFromAmount,
  resolveEffectiveSalaryCents,
} from '../../shared/index';

interface BucketViewItem {
  code: BudgetBucketCode;
  name: string;
  ratioBp: number;
  percentInput: string;
  amountInput: string;
  annualRolloverYuan: string;
}

function calculateAgeFromBirthday(birthday: string): string {
  if (!birthday) return '';
  const parts = birthday.split('-').map(Number);
  if (parts.length !== 3 || !parts[0]) return '';
  const now = new Date();
  let age = now.getFullYear() - parts[0];
  const mDiff = now.getMonth() + 1 - (parts[1] ?? 1);
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < (parts[2] ?? 1))) {
    age -= 1;
  }
  return age >= 0 ? `${age} 周岁` : '';
}

Page({
  data: {
    displayName: '',
    birthday: '',
    ageText: '',
    roleTitle: '',
    netSalaryYuan: '11000',
    salaryEffectiveMonth: new Date().toISOString().slice(0, 7),
    budgetYear: new Date().getFullYear(),
    buckets: [] as BucketViewItem[],
    totalPercentText: '100.00',
    expenseBudgetYuan: '0.00',
    savingsTargetYuan: '0.00',
    unallocatedYuan: '0.00',
    isOverAllocated: false,
    overwriteHistory: false,
    confirmOverwriteModal: false,
    overwritePromptText: '',
    affectedMonthsText: '',
    showMonthlyEditor: false,
    monthlyTargetYm: new Date().toISOString().slice(0, 7),
    monthlyHasCustom: false,
    monthlyEffectiveSalaryYuan: '11000',
    monthlyBuckets: [] as BucketViewItem[],
    monthlyTotalPercentText: '100.00',
    monthlyIsOverAllocated: false,
    gameSubBudgetYuan: '',
    voiceVisible: false,
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },
  onVoiceSaved() {
    void this.loadProfile();
  },

  onShow() {
    const tabBar = this.getTabBar?.() as
      | { setData?: (d: { selected: number; hidden?: boolean }) => void }
      | undefined;
    tabBar?.setData?.({ selected: 4, hidden: Boolean(this.data.voiceVisible) });
    void this.loadProfile();
  },

  recomputeBucketsView(salaryCents: number, inputs: readonly BucketRatioInput[]) {
    const alloc = computeBudgetAllocation(salaryCents, inputs);
    const view: BucketViewItem[] = alloc.buckets.map((b) => ({
      code: b.code,
      name: b.name,
      ratioBp: b.ratioBp,
      percentInput: String(b.ratioPercent),
      amountInput: (b.monthlyAmountCents / 100).toFixed(2),
      annualRolloverYuan: (b.annualRolloverCents / 100).toFixed(2),
    }));
    this.setData({
      buckets: view,
      totalPercentText: bpToPercent(alloc.totalRatioBp).toFixed(2),
      expenseBudgetYuan: (alloc.expenseBudgetCents / 100).toFixed(2),
      savingsTargetYuan: (alloc.savingsTargetCents / 100).toFixed(2),
      unallocatedYuan: (alloc.unallocatedCents / 100).toFixed(2),
      isOverAllocated: alloc.isOverAllocated,
    });
  },

  async loadProfile() {
    try {
      const res = await requestApi<{
        profile: {
          display_name?: string;
          birthday?: string | null;
          role_title?: string;
          confirmed_necessary_cost_cents?: number | null;
        } | null;
        salaryHistory: Array<{ effectiveMonth: string; netSalaryCents: number }>;
        catSceneEnabled: boolean;
        annualRatios: Array<{ year: number; code: BudgetBucketCode; ratioBp: number }>;
      }>({ path: '/profile' });

      const curMonth = new Date().toISOString().slice(0, 7);
      const effSal = resolveEffectiveSalaryCents(curMonth, res.salaryHistory) ?? 1_100_000;
      const yearRatios = res.annualRatios.filter((r) => r.year === this.data.budgetYear);
      const inputs: BucketRatioInput[] =
        yearRatios.length === 5
          ? DEFAULT_BUDGET_BUCKETS.map((d) => ({
              code: d.code,
              ratioBp: yearRatios.find((r) => r.code === d.code)?.ratioBp ?? d.defaultRatioBp,
            }))
          : DEFAULT_BUDGET_BUCKETS.map((d) => ({ code: d.code, ratioBp: d.defaultRatioBp }));

      const bday = res.profile?.birthday ? String(res.profile.birthday).slice(0, 10) : '';
      this.setData({
        displayName: res.profile?.display_name ?? '',
        birthday: bday,
        ageText: calculateAgeFromBirthday(bday),
        roleTitle: res.profile?.role_title ?? '',
        netSalaryYuan: (effSal / 100).toFixed(0),
      });
      this.recomputeBucketsView(effSal, inputs);
    } catch {
      const defaultInputs = DEFAULT_BUDGET_BUCKETS.map((d) => ({ code: d.code, ratioBp: d.defaultRatioBp }));
      this.recomputeBucketsView(1_100_000, defaultInputs);
    }
  },

  onNameInput(e: WechatMiniprogram.Input) {
    this.setData({ displayName: e.detail.value });
  },
  onBirthdayChange(e: WechatMiniprogram.PickerChange) {
    const val = String(e.detail.value);
    this.setData({ birthday: val, ageText: calculateAgeFromBirthday(val) });
  },
  onRoleInput(e: WechatMiniprogram.Input) {
    this.setData({ roleTitle: e.detail.value });
  },
  onSalaryInput(e: WechatMiniprogram.Input) {
    const val = e.detail.value;
    this.setData({ netSalaryYuan: val });
    const cents = yuanInputToCents(val);
    const inputs = this.data.buckets.map((b) => ({ code: b.code, ratioBp: b.ratioBp }));
    this.recomputeBucketsView(cents, inputs);
  },
  onSalaryMonthChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ salaryEffectiveMonth: String(e.detail.value) });
  },

  onBucketPercentInput(e: WechatMiniprogram.Input) {
    const code = (e.currentTarget.dataset as { code: BudgetBucketCode }).code;
    const pct = Number(e.detail.value);
    const bp = Number.isFinite(pct) && pct >= 0 ? percentToBp(pct) : 0;
    const salaryCents = yuanInputToCents(this.data.netSalaryYuan);
    const inputs = this.data.buckets.map((b) => (b.code === code ? { code: b.code, ratioBp: bp } : { code: b.code, ratioBp: b.ratioBp }));
    this.recomputeBucketsView(salaryCents, inputs);
  },

  onBucketAmountInput(e: WechatMiniprogram.Input) {
    const code = (e.currentTarget.dataset as { code: BudgetBucketCode }).code;
    const salaryCents = yuanInputToCents(this.data.netSalaryYuan);
    if (salaryCents <= 0) {
      wx.showToast({ title: '请先填写税后月薪再反算比例', icon: 'none' });
      return;
    }
    const targetCents = yuanInputToCents(e.detail.value);
    const bp = reverseCalculateRatioBpFromAmount(salaryCents, targetCents);
    const inputs = this.data.buckets.map((b) => (b.code === code ? { code: b.code, ratioBp: bp } : { code: b.code, ratioBp: b.ratioBp }));
    this.recomputeBucketsView(salaryCents, inputs);
  },

  onAllocateRemainderToSavings() {
    const salaryCents = yuanInputToCents(this.data.netSalaryYuan);
    const inputs = allocateRemainingToSavings(
      this.data.buckets.map((b) => ({ code: b.code, ratioBp: b.ratioBp }))
    );
    this.recomputeBucketsView(salaryCents, inputs);
  },

  onToggleOverwriteHistory() {
    this.setData({ overwriteHistory: !this.data.overwriteHistory });
  },

  onToggleMonthlyEditor() {
    const next = !this.data.showMonthlyEditor;
    this.setData({ showMonthlyEditor: next });
    if (next) {
      void this.loadSingleMonthBudget(this.data.monthlyTargetYm);
    }
  },

  onMonthlyTargetYmChange(e: WechatMiniprogram.PickerChange) {
    const ym = String(e.detail.value);
    this.setData({ monthlyTargetYm: ym });
    void this.loadSingleMonthBudget(ym);
  },

  recomputeMonthlyBucketsView(salaryCents: number, inputs: readonly BucketRatioInput[]) {
    const alloc = computeBudgetAllocation(salaryCents, inputs);
    const view: BucketViewItem[] = alloc.buckets.map((b) => ({
      code: b.code,
      name: b.name,
      ratioBp: b.ratioBp,
      percentInput: String(b.ratioPercent),
      amountInput: (b.monthlyAmountCents / 100).toFixed(2),
      annualRolloverYuan: (b.annualRolloverCents / 100).toFixed(2),
    }));
    this.setData({
      monthlyBuckets: view,
      monthlyTotalPercentText: bpToPercent(alloc.totalRatioBp).toFixed(2),
      monthlyIsOverAllocated: alloc.isOverAllocated,
    });
  },

  async loadSingleMonthBudget(yearMonth: string) {
    try {
      const res = await requestApi<{
        yearMonth: string;
        hasCustomMonthly: boolean;
        effectiveSalaryCents: number;
        gameSubBudgetCents: number | null;
        buckets: Array<{ code: BudgetBucketCode; ratioBp: number }>;
      }>({ path: `/profile/monthly-budget?month=${encodeURIComponent(yearMonth)}` });

      const effSal =
        res.effectiveSalaryCents > 0 ? res.effectiveSalaryCents : yuanInputToCents(this.data.netSalaryYuan);
      this.setData({
        monthlyHasCustom: res.hasCustomMonthly,
        monthlyEffectiveSalaryYuan: (effSal / 100).toFixed(0),
        gameSubBudgetYuan:
          res.gameSubBudgetCents !== null && res.gameSubBudgetCents >= 0
            ? (res.gameSubBudgetCents / 100).toFixed(2)
            : '',
      });
      this.recomputeMonthlyBucketsView(
        effSal,
        res.buckets.map((b) => ({ code: b.code, ratioBp: b.ratioBp }))
      );
    } catch {
      const fallbackSal = yuanInputToCents(this.data.netSalaryYuan);
      this.recomputeMonthlyBucketsView(
        fallbackSal,
        this.data.buckets.map((b) => ({ code: b.code, ratioBp: b.ratioBp }))
      );
    }
  },

  onMonthlyBucketPercentInput(e: WechatMiniprogram.Input) {
    const code = (e.currentTarget.dataset as { code: BudgetBucketCode }).code;
    const pct = Number(e.detail.value);
    const bp = Number.isFinite(pct) && pct >= 0 ? percentToBp(pct) : 0;
    const salaryCents = yuanInputToCents(this.data.monthlyEffectiveSalaryYuan);
    const inputs = this.data.monthlyBuckets.map((b) =>
      b.code === code ? { code: b.code, ratioBp: bp } : { code: b.code, ratioBp: b.ratioBp }
    );
    this.recomputeMonthlyBucketsView(salaryCents, inputs);
  },

  onMonthlyBucketAmountInput(e: WechatMiniprogram.Input) {
    const code = (e.currentTarget.dataset as { code: BudgetBucketCode }).code;
    const salaryCents = yuanInputToCents(this.data.monthlyEffectiveSalaryYuan);
    if (salaryCents <= 0) {
      wx.showToast({ title: '请先保存有效月薪再反算单月比例', icon: 'none' });
      return;
    }
    const targetCents = yuanInputToCents(e.detail.value);
    const bp = reverseCalculateRatioBpFromAmount(salaryCents, targetCents);
    const inputs = this.data.monthlyBuckets.map((b) =>
      b.code === code ? { code: b.code, ratioBp: bp } : { code: b.code, ratioBp: b.ratioBp }
    );
    this.recomputeMonthlyBucketsView(salaryCents, inputs);
  },

  onGameSubBudgetInput(e: WechatMiniprogram.Input) {
    this.setData({ gameSubBudgetYuan: e.detail.value });
  },

  async onSaveSingleMonthBudget() {
    if (this.data.monthlyIsOverAllocated) {
      wx.showToast({ title: '单月比例合计不能超过 100%', icon: 'none' });
      return;
    }
    const rawGame = this.data.gameSubBudgetYuan.trim();
    const gameCents = rawGame.length > 0 ? yuanInputToCents(rawGame) : null;
    const sourceBuckets =
      this.data.monthlyBuckets.length === 5 ? this.data.monthlyBuckets : this.data.buckets;
    try {
      await requestApi({
        path: '/profile/monthly-budget',
        method: 'PUT',
        data: {
          yearMonth: this.data.monthlyTargetYm,
          buckets: sourceBuckets.map((b) => ({ code: b.code, ratioBp: b.ratioBp })),
          gameSubBudgetCents: gameCents,
        },
      });
      this.setData({ monthlyHasCustom: true });
      wx.showToast({ title: `${this.data.monthlyTargetYm} 单月预算已更新`, icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  async onSaveProfile() {
    try {
      await requestApi({
        path: '/profile',
        method: 'PUT',
        data: {
          displayName: this.data.displayName,
          birthday: this.data.birthday || null,
          roleTitle: this.data.roleTitle,
          netSalaryCents: yuanInputToCents(this.data.netSalaryYuan),
          salaryEffectiveMonth: this.data.salaryEffectiveMonth,
        },
      });
      wx.showToast({ title: '档案与月薪已保存', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  async onSaveAndApplyAnnualBudget() {
    if (this.data.isOverAllocated) {
      wx.showToast({ title: '比例合计不能超过 100%', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: '/profile/annual-budget',
        method: 'PUT',
        data: {
          year: this.data.budgetYear,
          buckets: this.data.buckets.map((b) => ({ code: b.code, ratioBp: b.ratioBp })),
        },
      });

      const applyRes = await requestApi<{
        requiresConfirmation?: boolean;
        affectedMonths?: string[];
        message?: string;
      }>({
        path: '/profile/annual-budget/apply',
        method: 'POST',
        data: {
          year: this.data.budgetYear,
          currentMonth: new Date().toISOString().slice(0, 7),
          overwriteHistory: this.data.overwriteHistory,
          confirmedOverwrite: false,
        },
      });

      if (applyRes.requiresConfirmation) {
        this.setData({
          confirmOverwriteModal: true,
          overwritePromptText: applyRes.message ?? '将覆盖历史月份预算比例，请确认',
          affectedMonthsText: (applyRes.affectedMonths ?? []).join('、'),
        });
        return;
      }

      wx.showToast({ title: '已应用到本月及后续月份', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '应用失败', icon: 'none' });
    }
  },

  onCancelOverwriteModal() {
    this.setData({ confirmOverwriteModal: false });
  },

  async onConfirmOverwriteApply() {
    try {
      await requestApi({
        path: '/profile/annual-budget/apply',
        method: 'POST',
        data: {
          year: this.data.budgetYear,
          currentMonth: new Date().toISOString().slice(0, 7),
          overwriteHistory: true,
          confirmedOverwrite: true,
        },
      });
      this.setData({ confirmOverwriteModal: false });
      wx.showToast({ title: '全年月份预算已更新', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '执行失败', icon: 'none' });
    }
  },
});
