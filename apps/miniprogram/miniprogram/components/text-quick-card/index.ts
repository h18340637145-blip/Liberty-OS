import {
  MODULE_TEXT_QUICK_META,
  buildClientCategoriesPayload,
  evaluateUnifiedDraftComplete,
  loadCategoryChoices,
  loadCategoryNames,
  mapServerCardsToUnifiedDrafts,
  resolveCategoryChoiceIdx,
  shouldShowAmountForRecord,
  type DraftRecordType,
  type ServerParsedLedgerItem,
  type ServerUnifiedDraftCard,
  type TextQuickModule,
  type UnifiedTextDraftCard,
} from '../../services/ai-draft-cards';
import { requestApi, yuanInputToCents } from '../../services/api';
import { getLocalTodayIso, getLocalYearMonth } from '../../services/local-date';
import { DEFAULT_EXPENSE_CATEGORY_CODE } from '../../shared/index';

const parseRequests = new WeakMap<object, symbol>();
const INITIAL_CHOICES = loadCategoryChoices();

interface AccountOption {
  id: string;
  name: string;
}

function getFallbackRecordType(entryModule: string): DraftRecordType {
  if (entryModule === 'plan') return 'profile_draft';
  if (entryModule === 'goals') return 'goal_draft';
  if (entryModule === 'simulator') return 'simulator_draft';
  if (entryModule === 'family') return 'family_draft';
  if (entryModule === 'career') return 'career_draft';
  if (entryModule === 'health') return 'health_draft';
  if (entryModule === 'ai') return 'ai_question';
  if (entryModule === 'notifications') return 'reminder_draft';
  return 'expense';
}

Component({
  options: {
    styleIsolation: 'apply-shared',
  },
  properties: {
    entryModule: {
      type: String,
      value: 'finance',
    },
    accounts: {
      type: Array,
      value: [],
    },
    selectedMonth: {
      type: String,
      value: '',
    },
    hasActiveLumpSum: {
      type: Boolean,
      value: false,
    },
    lumpResidualYuan: {
      type: String,
      value: '0.00',
    },
  },
  data: {
    expanded: false,
    metaTitle: MODULE_TEXT_QUICK_META.finance.title,
    metaSubtitle: MODULE_TEXT_QUICK_META.finance.subtitle,
    metaPlaceholder: MODULE_TEXT_QUICK_META.finance.placeholder,

    inputText: '',
    inputLength: 0,
    parsing: false,
    saving: false,
    notice: '',

    probedAccounts: [] as AccountOption[],
    effectiveAccounts: [] as AccountOption[],
    defaultAccIdx: 0,

    probedHasLumpSum: false,
    probedLumpResidualYuan: '0.00',
    effectiveMonth: getLocalYearMonth(),
    effectiveHasLumpSum: false,
    effectiveLumpResidualYuan: '0.00',

    categoryChoices: INITIAL_CHOICES,
    categoryNames: loadCategoryNames(),
    categoryPickerLabels: INITIAL_CHOICES.map((c) => c.label),

    cards: [] as UnifiedTextDraftCard[],
    pendingCount: 0,
    hasDirectSaveCards: false,
  },
  observers: {
    entryModule(mod: string) {
      const key = (mod in MODULE_TEXT_QUICK_META ? mod : 'finance') as TextQuickModule;
      const meta = MODULE_TEXT_QUICK_META[key];
      this.setData({
        metaTitle: meta.title,
        metaSubtitle: meta.subtitle,
        metaPlaceholder: meta.placeholder,
      });
    },
    accounts(propAccs: AccountOption[]) {
      const list = Array.isArray(propAccs) && propAccs.length > 0 ? propAccs : this.data.probedAccounts;
      this.syncEffectiveAccounts(list);
    },
    'selectedMonth, hasActiveLumpSum, lumpResidualYuan'(
      selectedMonth: string,
      hasActiveLumpSum: boolean,
      lumpResidualYuan: string
    ) {
      const effMonth = selectedMonth || getLocalYearMonth();
      const useProp = Boolean(selectedMonth);
      const effHasLump = useProp ? Boolean(hasActiveLumpSum) : this.data.probedHasLumpSum;
      const effResidual = useProp ? lumpResidualYuan || '0.00' : this.data.probedLumpResidualYuan;
      const syncedCards =
        !effHasLump && this.data.cards.some((c) => !c.locked && c.deductFromLumpSum)
          ? this.data.cards.map((c) =>
              !c.locked && c.deductFromLumpSum ? { ...c, deductFromLumpSum: false } : c
            )
          : this.data.cards;
      this.setData({
        effectiveMonth: effMonth,
        effectiveHasLumpSum: effHasLump,
        effectiveLumpResidualYuan: effResidual,
        cards: syncedCards,
      });
    },
  },
  lifetimes: {
    attached() {
      const mod = (
        this.properties.entryModule in MODULE_TEXT_QUICK_META
          ? this.properties.entryModule
          : 'finance'
      ) as TextQuickModule;
      const meta = MODULE_TEXT_QUICK_META[mod];
      const choices = loadCategoryChoices();
      this.setData({
        metaTitle: meta.title,
        metaSubtitle: meta.subtitle,
        metaPlaceholder: meta.placeholder,
        categoryChoices: choices,
        categoryNames: loadCategoryNames(),
        categoryPickerLabels: choices.map((c) => c.label),
        effectiveMonth: this.properties.selectedMonth || getLocalYearMonth(),
      });
      if (Array.isArray(this.properties.accounts) && this.properties.accounts.length > 0) {
        this.syncEffectiveAccounts(this.properties.accounts as AccountOption[]);
      }
    },
    detached() {
      parseRequests.delete(this);
    },
  },
  pageLifetimes: {
    show() {
      if (this.data.expanded) {
        this.refreshCategoryDicts();
        void this.probeConsoleLedgerContext();
      }
    },
  },
  methods: {
    syncEffectiveAccounts(list: AccountOption[]) {
      const maxIdx = Math.max(0, list.length - 1);
      const nextDefault = Math.min(this.data.defaultAccIdx, maxIdx);
      const clampedCards =
        this.data.cards.length > 0
          ? this.data.cards.map((c) => ({ ...c, accountIdx: Math.min(c.accountIdx, maxIdx) }))
          : this.data.cards;
      this.setData({
        effectiveAccounts: list,
        defaultAccIdx: nextDefault,
        cards: clampedCards,
      });
    },

    refreshCategoryDicts() {
      const choices = loadCategoryChoices();
      const reindexed =
        this.data.cards.length > 0
          ? this.data.cards.map((c) =>
              c.recordType === 'expense' || c.recordType === 'income'
                ? {
                    ...c,
                    categoryChoiceIdx: resolveCategoryChoiceIdx(
                      choices,
                      c.recordType,
                      c.categoryCode,
                      c.subCategory
                    ),
                  }
                : c
            )
          : this.data.cards;
      this.setData({
        categoryChoices: choices,
        categoryNames: loadCategoryNames(),
        categoryPickerLabels: choices.map((c) => c.label),
        cards: reindexed,
      });
    },

    async probeConsoleLedgerContext() {
      if (this.properties.entryModule !== 'console') return;
      try {
        const [accRes, conRes] = await Promise.all([
          requestApi<{ accounts: Array<{ id: string; name: string }> }>({ path: '/accounts' }),
          requestApi<{ lumpSumResidualCents?: number }>({ path: '/console' }),
        ]);
        const accs = (accRes.accounts ?? []).map((a) => ({ id: a.id, name: a.name }));
        const residual = Math.max(0, Number(conRes.lumpSumResidualCents ?? 0));
        this.setData({
          probedAccounts: accs,
          probedHasLumpSum: residual > 0,
          probedLumpResidualYuan: (residual / 100).toFixed(2),
          effectiveHasLumpSum: residual > 0,
          effectiveLumpResidualYuan: (residual / 100).toFixed(2),
        });
        if (!Array.isArray(this.properties.accounts) || this.properties.accounts.length === 0) {
          this.syncEffectiveAccounts(accs);
        }
      } catch {
        // ignore offline/guest state
      }
    },

    canDirectSaveInModule(): boolean {
      const mod = String(this.properties.entryModule || 'finance');
      return mod === 'finance' || mod === 'console' || mod === 'plan';
    },

    updateCardSummaryState(cards: UnifiedTextDraftCard[], extra?: Record<string, unknown>) {
      const pendingCount = cards.filter((c) => !c.locked).length;
      const allowDirect = this.canDirectSaveInModule();
      const hasDirectSaveCards =
        allowDirect &&
        cards.some(
          (c) =>
            !c.locked &&
            (c.recordType === 'expense' || c.recordType === 'income' || c.recordType === 'profile_draft')
        );
      this.setData({
        ...extra,
        cards,
        pendingCount,
        hasDirectSaveCards,
      });
    },

    onToggleExpand() {
      const next = !this.data.expanded;
      this.setData({ expanded: next });
      if (next) {
        this.refreshCategoryDicts();
        void this.probeConsoleLedgerContext();
      }
    },

    onDefaultAccChange(e: WechatMiniprogram.PickerChange) {
      const nextIdx = Number(e.detail.value);
      const prevIdx = this.data.defaultAccIdx;
      const cards = this.data.cards.map((card) =>
        !card.locked && card.accountIdx === prevIdx ? { ...card, accountIdx: nextIdx } : card
      );
      this.setData({ defaultAccIdx: nextIdx, cards });
    },

    onPasteFromClipboard() {
      if (this.data.parsing || this.data.saving) return;
      wx.getClipboardData({
        success: (res) => {
          const clip = (res.data ?? '').trim();
          if (!clip) {
            wx.showToast({ title: '剪贴板暂无文本内容', icon: 'none' });
            return;
          }
          const cur = this.data.inputText.trim();
          const combined = (cur ? `${cur}\n${clip}` : clip).slice(0, 2000);
          this.setData({
            inputText: combined,
            inputLength: combined.length,
            notice: '',
          });
        },
        fail: () => {
          wx.showToast({ title: '无法读取剪贴板，请在文本框长按粘贴', icon: 'none' });
        },
      });
    },

    onClearInput() {
      if (this.data.parsing || this.data.saving) return;
      this.setData({ inputText: '', inputLength: 0, notice: '' });
    },

    onInput(e: WechatMiniprogram.TextareaInput) {
      const val = e.detail.value.slice(0, 2000);
      this.setData({ inputText: val, inputLength: val.length });
    },

    async onParseText() {
      if (this.data.parsing || this.data.saving) return;
      const text = this.data.inputText.trim();
      if (!text) {
        wx.showToast({ title: '请先粘贴或输入文本内容', icon: 'none' });
        return;
      }

      this.refreshCategoryDicts();
      const requestId = Symbol();
      parseRequests.set(this, requestId);
      this.setData({ parsing: true, notice: '' });

      const today = getLocalTodayIso();
      const curMonth = today.slice(0, 7);
      try {
        const res = await requestApi<{
          degraded: boolean;
          degradeReason: string | null;
          items?: ServerParsedLedgerItem[];
          cards: ServerUnifiedDraftCard[];
        }>({
          path: '/ai/voice-parse',
          timeout: 25_000,
          method: 'POST',
          data: {
            transcript: text,
            today,
            entryModule: this.properties.entryModule,
            categories: buildClientCategoriesPayload(),
          },
        });
        if (parseRequests.get(this) !== requestId) return;

        const mapped = mapServerCardsToUnifiedDrafts(
          res.cards,
          res.items,
          today,
          this.data.defaultAccIdx,
          this.data.categoryChoices
        );
        const lockedExisting = this.data.cards.filter((c) => c.locked);
        const nextCards = [...lockedExisting, ...mapped];
        this.updateCardSummaryState(nextCards, {
          parsing: false,
          notice: res.degraded ? res.degradeReason || 'AI 已切换规则预填草稿，请核对后确认' : '',
        });
      } catch {
        if (parseRequests.get(this) !== requestId) return;
        const recType = getFallbackRecordType(this.properties.entryModule);
        const rand = Math.random().toString(36).slice(2, 8);
        const fallbackStage2 = recType === 'family_draft' ? { familyEntryKind: 'wish' } : null;
        const fallbackCard: UnifiedTextDraftCard = {
          cardId: `manual_tp_${Date.now()}_${rand}`,
          recordType: recType,
          title: text.slice(0, 80),
          amountYuan: '',
          showAmountInput: shouldShowAmountForRecord(recType, fallbackStage2),
          categoryCode: recType === 'expense' ? DEFAULT_EXPENSE_CATEGORY_CODE : 'draft',
          subCategory: recType === 'expense' ? '日常用餐' : '待核对草稿',
          categoryChoiceIdx: resolveCategoryChoiceIdx(
            this.data.categoryChoices,
            'expense',
            DEFAULT_EXPENSE_CATEGORY_CODE,
            '日常用餐'
          ),
          occurredOn: today,
          occurredOnMonth: curMonth,
          bonusPeriod: null,
          displayName: '',
          roleTitle: '',
          salaryEffectiveMonth: curMonth,
          stage2Draft: fallbackStage2,
          accountIdx: this.data.defaultAccIdx,
          deductFromLumpSum: false,
          categoryNeedsConfirm: false,
          isComplete: false,
          reason: '请核对内容并补齐必填项后确认',
          locked: false,
        };
        fallbackCard.isComplete = evaluateUnifiedDraftComplete(fallbackCard);
        const nextCards = this.data.cards.some((c) => !c.locked)
          ? this.data.cards
          : [...this.data.cards, fallbackCard];
        this.updateCardSummaryState(nextCards, {
          parsing: false,
          notice: '已保留粘贴原文，可重新识别或手动补齐草稿后确认。',
        });
      } finally {
        if (parseRequests.get(this) === requestId) parseRequests.delete(this);
      }
    },

    onCardCategoryPick(e: WechatMiniprogram.PickerChange) {
      if (this.data.saving) return;
      const cardIdx = Number((e.currentTarget.dataset as { index: number }).index);
      const choiceIdx = Number(e.detail.value);
      const choice = this.data.categoryChoices[choiceIdx];
      const cards = [...this.data.cards];
      const target = cards[cardIdx];
      if (!choice || !target || target.locked) return;

      const updated: UnifiedTextDraftCard = {
        ...target,
        recordType: choice.recordType,
        categoryCode: choice.categoryCode,
        subCategory: choice.subCategory,
        categoryChoiceIdx: choiceIdx,
        deductFromLumpSum: choice.recordType === 'income' ? false : target.deductFromLumpSum,
        categoryNeedsConfirm: false,
      };
      updated.isComplete = evaluateUnifiedDraftComplete(updated);
      cards[cardIdx] = updated;
      this.setData({ cards });
    },

    onCardFieldInput(e: WechatMiniprogram.Input) {
      if (this.data.saving) return;
      const ds = e.currentTarget.dataset as {
        index: number;
        field: 'title' | 'amountYuan' | 'displayName' | 'roleTitle' | 'salaryEffectiveMonth';
      };
      const cards = [...this.data.cards];
      const target = cards[ds.index];
      if (!target || target.locked) return;

      const updated: UnifiedTextDraftCard = {
        ...target,
        [ds.field]: e.detail.value,
      };
      updated.isComplete = evaluateUnifiedDraftComplete(updated);
      cards[ds.index] = updated;
      this.setData({ cards });
    },

    onCardDateChange(e: WechatMiniprogram.PickerChange) {
      if (this.data.saving) return;
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const occurredOn = String(e.detail.value);
      const occurredOnMonth = occurredOn.slice(0, 7);
      const cards = [...this.data.cards];
      const target = cards[idx];
      if (!target || target.locked) return;

      cards[idx] = {
        ...target,
        occurredOn,
        occurredOnMonth,
        deductFromLumpSum: occurredOnMonth === this.data.effectiveMonth ? target.deductFromLumpSum : false,
      };
      this.setData({ cards });
    },

    onCardAccountChange(e: WechatMiniprogram.PickerChange) {
      if (this.data.saving) return;
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const accountIdx = Number(e.detail.value);
      const cards = [...this.data.cards];
      const target = cards[idx];
      if (!target || target.locked) return;
      cards[idx] = { ...target, accountIdx };
      this.setData({ cards });
    },

    onToggleCardLumpSum(e: WechatMiniprogram.BaseEvent) {
      if (this.data.saving) return;
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const cards = [...this.data.cards];
      const target = cards[idx];
      if (!target || target.locked) return;
      cards[idx] = { ...target, deductFromLumpSum: !target.deductFromLumpSum };
      this.setData({ cards });
    },

    onDeleteCard(e: WechatMiniprogram.BaseEvent) {
      if (this.data.saving) return;
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const nextCards = this.data.cards.filter((_, i) => i !== idx);
      this.updateCardSummaryState(nextCards);
    },

    onClearLockedCards() {
      if (this.data.saving) return;
      const remaining = this.data.cards.filter((c) => !c.locked);
      this.updateCardSummaryState(remaining);
    },

    async saveCardAtIndex(idx: number): Promise<'saved' | 'draft' | false> {
      const card = this.data.cards[idx];
      if (!card || card.locked) return false;

      const allowDirect = this.canDirectSaveInModule();
      if (!allowDirect || (card.recordType !== 'expense' && card.recordType !== 'income' && card.recordType !== 'profile_draft')) {
        if (!evaluateUnifiedDraftComplete(card)) {
          wx.showToast({ title: '请先补齐草稿必填内容', icon: 'none' });
          return false;
        }
        const trimmedTitle = card.title.trim();
        const hasAmountInput = card.amountYuan.trim().length > 0;
        const editedAmountCents = hasAmountInput ? yuanInputToCents(card.amountYuan) : 0;
        const syncedStage2Draft = {
          ...(card.stage2Draft ?? {}),
          ...(card.recordType === 'ai_question' ? { aiQuestion: trimmedTitle } : {}),
          ...(card.recordType === 'simulator_draft'
            ? { simulatorMonthlySalaryCents: hasAmountInput ? editedAmountCents : null }
            : {}),
          ...(card.recordType === 'goal_draft'
            ? { goalTargetCents: hasAmountInput ? editedAmountCents : null }
            : {}),
        };
        const nextCards = [...this.data.cards];
        nextCards[idx] = { ...card, isComplete: true, locked: true, stage2Draft: syncedStage2Draft };
        this.updateCardSummaryState(nextCards);
        this.triggerEvent('draftconfirmed', {
          recordType: card.recordType,
          title: trimmedTitle,
          amountCents: editedAmountCents,
          categoryCode: card.categoryCode,
          subCategory: card.subCategory,
          stage2Draft: syncedStage2Draft,
        });
        return 'draft';
      }

      if (card.recordType === 'profile_draft') {
        if (!evaluateUnifiedDraftComplete(card)) {
          wx.showToast({ title: '请至少填写姓名、岗位或月薪之一', icon: 'none' });
          return false;
        }
        const salaryCents = yuanInputToCents(card.amountYuan);
        const effMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(card.salaryEffectiveMonth.trim())
          ? card.salaryEffectiveMonth.trim()
          : getLocalYearMonth();

        await requestApi({
          path: '/profile',
          method: 'PUT',
          data: {
            ...(card.displayName.trim() ? { displayName: card.displayName.trim() } : {}),
            ...(card.roleTitle.trim() ? { roleTitle: card.roleTitle.trim() } : {}),
            ...(salaryCents > 0 ? { netSalaryCents: salaryCents, salaryEffectiveMonth: effMonth } : {}),
          },
        });

        const nextCards = [...this.data.cards];
        nextCards[idx] = { ...card, isComplete: true, locked: true };
        this.updateCardSummaryState(nextCards);
        return 'saved';
      }

      if (card.categoryNeedsConfirm) {
        wx.showToast({ title: '请先点击右上角标签确认分类', icon: 'none' });
        return false;
      }

      const amountCents = yuanInputToCents(card.amountYuan);
      if (!card.title.trim() || amountCents <= 0) {
        wx.showToast({ title: '请补齐收支说明与金额', icon: 'none' });
        return false;
      }

      let accId =
        this.data.effectiveAccounts[card.accountIdx]?.id ??
        this.data.effectiveAccounts[this.data.defaultAccIdx]?.id ??
        this.data.effectiveAccounts[0]?.id ??
        '';
      if (!accId) {
        const accRes = await requestApi<{ accounts: Array<{ id: string; name: string }> }>({
          path: '/accounts',
        });
        const fetched = (accRes.accounts ?? []).map((a) => ({ id: a.id, name: a.name }));
        if (fetched.length > 0) {
          this.syncEffectiveAccounts(fetched);
          accId = fetched[0]!.id;
        }
      }
      if (!accId) {
        wx.showToast({ title: '请先在财务中心创建一个资金账户', icon: 'none' });
        return false;
      }

      await requestApi({
        path: '/transactions',
        method: 'POST',
        data: {
          idempotencyKey: `ai_text_${card.cardId}`,
          direction: card.recordType,
          amountCents,
          categoryCode: card.categoryCode,
          subCategoryName: card.subCategory,
          occurredOn: card.occurredOn,
          bonusPeriod: card.recordType === 'income' && card.categoryCode === 'bonus' ? card.bonusPeriod : null,
          accountId: accId,
          title: card.title.trim().slice(0, 120),
          source: 'manual',
          deductFromLumpSum:
            this.data.effectiveHasLumpSum &&
            card.recordType === 'expense' &&
            card.occurredOnMonth === this.data.effectiveMonth &&
            Boolean(card.deductFromLumpSum),
        },
      });

      const nextCards = [...this.data.cards];
      nextCards[idx] = { ...card, isComplete: true, locked: true };
      this.updateCardSummaryState(nextCards);
      return 'saved';
    },

    async onConfirmSingleCard(e: WechatMiniprogram.BaseEvent) {
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      await this.saveSelectedCards([idx], false);
    },

    async onConfirmAllCards() {
      if (!this.canDirectSaveInModule()) return;
      const indices = this.data.cards.flatMap((card, index) =>
        card.isComplete &&
        !card.locked &&
        (card.recordType === 'expense' ||
          card.recordType === 'income' ||
          card.recordType === 'profile_draft')
          ? [index]
          : []
      );
      if (indices.length === 0) {
        wx.showToast({ title: '暂无完整待存卡片，请先补齐金额或确认分类', icon: 'none' });
        return;
      }
      await this.saveSelectedCards(indices, true);
    },

    async saveSelectedCards(indices: number[], batch: boolean) {
      if (this.data.saving || this.data.parsing) return;
      this.setData({ saving: true });
      let savedDbCount = 0;
      let appliedDraftCount = 0;
      let failure = '';
      try {
        for (const index of indices) {
          try {
            const outcome = await this.saveCardAtIndex(index);
            if (outcome === 'saved') savedDbCount++;
            else if (outcome === 'draft') appliedDraftCount++;
          } catch (err) {
            failure ||= err instanceof Error ? err.message : '操作失败';
          }
        }
        if (savedDbCount > 0) {
          this.triggerEvent('saved');
          void this.probeConsoleLedgerContext();
        }
        if (failure) {
          wx.showToast({
            title: savedDbCount ? `已保存 ${savedDbCount} 项，剩余失败：${failure}` : failure,
            icon: 'none',
          });
        } else if (batch && savedDbCount > 0) {
          const remaining = this.data.cards.filter((card) => !card.locked).length;
          wx.showToast({
            title: remaining ? `已保存 ${savedDbCount} 项，余 ${remaining} 项待核对` : `已全部保存 ${savedDbCount} 项`,
            icon: remaining ? 'none' : 'success',
          });
        } else if (!batch && savedDbCount > 0) {
          wx.showToast({ title: '已确认保存并锁定', icon: 'success' });
        } else if (appliedDraftCount > 0) {
          // Host page already shows contextual toast on draftconfirmed
        }
      } finally {
        this.setData({ saving: false });
      }
    },
  },
});
