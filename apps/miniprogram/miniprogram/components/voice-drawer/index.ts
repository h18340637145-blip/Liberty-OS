import { getLocalYearMonth, getLocalTodayIso } from '../../services/local-date';
import {
  getCachedBootstrap,
  getMpToken,
  readRecordingBase64,
  requestApi,
  uploadVoiceFile,
  yuanInputToCents,
} from '../../services/api';
import {
  markRecordPermissionGranted,
  prepareRecordPermission,
  releaseRecording,
  removeRecording,
  startVoiceRecording,
} from './recorder';

const pendingRequests = new WeakMap<object, symbol>();

async function withTimeout<T>(request: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

interface ClientCategoryPayloadItem {
  code: string;
  name: string;
  direction: 'expense' | 'income';
  subCategories: string[];
}

interface CategoryChoice {
  label: string;
  recordType: 'expense' | 'income';
  categoryCode: string;
  subCategory: string;
}

const FALLBACK_CLIENT_CATEGORIES: ClientCategoryPayloadItem[] = [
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
];

function buildClientCategoriesPayload(): ClientCategoryPayloadItem[] {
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
  const incomeExtras: ClientCategoryPayloadItem[] = [
    { code: 'salary', name: '工资薪金', direction: 'income', subCategories: ['工资收入'] },
    { code: 'bonus', name: '奖金补贴', direction: 'income', subCategories: ['季度奖', '年终奖'] },
  ];
  return expenseItems.length > 0 ? [...expenseItems, ...incomeExtras] : FALLBACK_CLIENT_CATEGORIES;
}

function loadCategoryNames() {
  const names: Record<string, string> = {};
  for (const category of buildClientCategoriesPayload()) names[category.code] = category.name;
  return names;
}

function loadCategoryChoices(): CategoryChoice[] {
  const clientCats = buildClientCategoriesPayload();
  const list: CategoryChoice[] = [];
  for (const cat of clientCats) {
    for (const sub of cat.subCategories) {
      list.push({
        label: `${cat.name} · ${sub}`,
        recordType: cat.direction,
        categoryCode: cat.code,
        subCategory: sub,
      });
    }
  }
  return list;
}

interface UiVoiceCard {
  cardId: string;
  recordType:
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
  title: string;
  amountYuan: string;
  categoryCode: string;
  subCategory: string;
  occurredOn: string;
  bonusPeriod: string | null;
  displayName: string;
  roleTitle: string;
  salaryEffectiveMonth: string;
  stage2Draft?: Record<string, unknown> | null;
  deductFromLumpSum: boolean;
  categoryNeedsConfirm: boolean;
  isComplete: boolean;
  reason: string;
  locked: boolean;
}

interface ServerVoiceCard {
  cardId: string;
  recordType:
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

interface ServerParsedLedgerItem {
  amount: number | null;
  amountCents: number | null;
  title: string;
  category: string;
  categoryCode: string;
  subCategory: string;
  direction: 'expense' | 'income';
  occurredOn: string;
}

function evaluateCardComplete(card: UiVoiceCard): boolean {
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
    const kind = card.stage2Draft?.familyEntryKind;
    if (kind === 'wish') return card.title.trim().length > 0;
    return card.title.trim().length > 0 && yuanInputToCents(card.amountYuan) > 0;
  }
  return (
    card.title.trim().length > 0 &&
    yuanInputToCents(card.amountYuan) > 0 &&
    !card.categoryNeedsConfirm
  );
}

function mapServerResponseToUiCards(
  cards: ServerVoiceCard[] | undefined,
  items: ServerParsedLedgerItem[] | undefined,
  today: string
): UiVoiceCard[] {
  const curMonth = today.slice(0, 7);
  if (Array.isArray(cards) && cards.length > 0) {
    return cards.map((c) => {
      const isProfile = c.recordType === 'profile_draft';
      const salaryCents = c.profileDraft?.netSalaryCents ?? c.amountCents;
      const card: UiVoiceCard = {
        cardId: c.cardId,
        recordType: c.recordType,
        title: c.title,
        amountYuan:
          salaryCents && salaryCents > 0
            ? isProfile
              ? (salaryCents / 100).toFixed(0)
              : (salaryCents / 100).toFixed(2)
            : '',
        categoryCode: c.categoryCode,
        subCategory: c.subCategory,
        occurredOn: c.occurredOn || today,
        bonusPeriod: c.bonusPeriod ?? null,
        displayName: c.profileDraft?.displayName ?? '',
        roleTitle: c.profileDraft?.roleTitle ?? '',
        salaryEffectiveMonth: c.profileDraft?.salaryEffectiveMonth || curMonth,
        stage2Draft: c.stage2Draft ?? null,
        deductFromLumpSum: false,
        categoryNeedsConfirm: Boolean(c.categoryNeedsConfirm),
        isComplete: false,
        reason: c.reason,
        locked: false,
      };
      card.isComplete = evaluateCardComplete(card);
      return card;
    });
  }

  return (items ?? []).map((item, idx) => {
    const cents = item.amountCents ?? (item.amount !== null ? Math.round(item.amount * 100) : null);
    const card: UiVoiceCard = {
      cardId: `vi_${Date.now()}_${idx}`,
      recordType: item.direction === 'income' ? 'income' : 'expense',
      title: item.title,
      amountYuan: cents && cents > 0 ? (cents / 100).toFixed(2) : '',
      categoryCode: item.categoryCode,
      subCategory: item.subCategory,
      occurredOn: item.occurredOn || today,
      bonusPeriod: null,
      displayName: '',
      roleTitle: '',
      salaryEffectiveMonth: curMonth,
      stage2Draft: null,
      deductFromLumpSum: false,
      categoryNeedsConfirm: false,
      isComplete: false,
      reason: `自动归入「${item.category} · ${item.subCategory}」`,
      locked: false,
    };
    card.isComplete = evaluateCardComplete(card);
    return card;
  });
}

const INITIAL_CHOICES = loadCategoryChoices();

function setCustomTabBarHidden(hidden: boolean) {
  const pages = getCurrentPages();
  const activePage = pages[pages.length - 1] as
    | { getTabBar?: () => { setData?: (d: { hidden: boolean }) => void } | undefined }
    | undefined;
  activePage?.getTabBar?.()?.setData?.({ hidden });
}

Component({
  properties: {
    visible: {
      type: Boolean,
      value: false,
    },
    entryModule: {
      type: String,
      value: 'console',
    },
    defaultAccountId: {
      type: String,
      value: '',
    },
    hasActiveLumpSum: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    savingCard: false,
    recording: false,
    uploading: false,
    transcribing: false,
    parsing: false,
    lastVoiceUrl: '',
    transcript: '',
    degradeNotice: '',
    permissionDenied: false,
    categoryChoices: INITIAL_CHOICES,
    categoryNames: loadCategoryNames(),
    categoryPickerLabels: INITIAL_CHOICES.map((c) => c.label),
    probedLumpSumActive: false,
    probedLumpResidualYuan: '0.00',
    cards: [] as UiVoiceCard[],
  },
  observers: {
    visible(isOpen: boolean) {
      setCustomTabBarHidden(Boolean(isOpen));
      if (isOpen) {
        const choices = loadCategoryChoices();
        this.setData({
          categoryChoices: choices,
          categoryNames: loadCategoryNames(),
          categoryPickerLabels: choices.map((c) => c.label),
        });
        void this.probeActiveMonthLumpSum();
        prepareRecordPermission();
      }
    },
  },
  lifetimes: {
    attached() {
      const choices = loadCategoryChoices();
      this.setData({
        categoryChoices: choices,
        categoryNames: loadCategoryNames(),
        categoryPickerLabels: choices.map((c) => c.label),
      });
    },
    detached() {
      setCustomTabBarHidden(false);
      pendingRequests.delete(this);
      releaseRecording(this, true);
    },
  },
  pageLifetimes: {
    hide() {
      this.cancelVoiceInput();
    },
  },
  methods: {
    noop() {
      // 阻止抽屉内的点击与滑动冒泡
    },
    async probeActiveMonthLumpSum() {
      try {
        const res = await requestApi<{ lumpSumResidualCents?: number }>({ path: '/console' });
        const residual = Number(res.lumpSumResidualCents ?? 0);
        this.setData({
          probedLumpSumActive: residual > 0,
          probedLumpResidualYuan: (Math.max(0, residual) / 100).toFixed(2),
        });
      } catch {
        // ignore offline/guest state
      }
    },
    cancelVoiceInput() {
      pendingRequests.delete(this);
      releaseRecording(this, true);
      this.setData({ recording: false, uploading: false, transcribing: false, parsing: false });
    },
    onClose() {
      this.cancelVoiceInput();
      this.triggerEvent('close');
    },
    onStartRecord() {
      if (this.data.savingCard) return;
      if (this.data.recording || this.data.uploading || this.data.transcribing || this.data.parsing) return;
      this.setData({ recording: true, degradeNotice: '', permissionDenied: false });
      startVoiceRecording(
        this,
        (res, justAuthorized) => {
          this.setData({ recording: false });
          if (justAuthorized) {
            this.setData({
              uploading: false,
              transcribing: false,
              degradeNotice: '麦克风权限已就绪，请再次按住按钮开始说话。',
            });
            return;
          }
          if (!res?.tempFilePath || res.duration < 350) {
            if (res?.tempFilePath) removeRecording(res.tempFilePath);
            this.setData({
              uploading: false,
              transcribing: false,
              degradeNotice: '录音时间太短，请按住按钮说完再松开。',
            });
            return;
          }
          void this.uploadAndParseRecording(res.tempFilePath);
        },
        (degradeNotice, permissionDenied = false) => {
          this.setData({
            recording: false,
            uploading: false,
            transcribing: false,
            parsing: false,
            degradeNotice,
            permissionDenied,
          });
        }
      );
    },
    onStopRecord() {
      if (!this.data.recording) return;
      this.setData({ recording: false });
      releaseRecording(this);
    },
    onCancelRecord() {
      if (!this.data.recording) return;
      releaseRecording(this, true);
      this.setData({ recording: false, degradeNotice: '录音手势已中断，请重新按住说话或直接输入文字。' });
    },
    onOpenRecordSettings() {
      wx.openSetting({
        success: ({ authSetting }) => {
          if (authSetting['scope.record']) {
            markRecordPermissionGranted();
            this.setData({ permissionDenied: false, degradeNotice: '麦克风已开启，请按住说话。' });
          }
        },
      });
    },
    async uploadAndParseRecording(tempFilePath: string) {
      const requestId = Symbol();
      pendingRequests.set(this, requestId);
      this.setData({ uploading: true, transcribing: true, degradeNotice: '' });

      const today = getLocalTodayIso();
      try {
        let voiceUrl = '';
        try {
          const uploaded = await withTimeout(uploadVoiceFile(tempFilePath), 25_000, '录音上传超时');
          voiceUrl = uploaded.url;
        } catch (err) {
          // 存储服务不可用时仍可用本次录音直接识别。
          if (!getMpToken()) throw err;
        }
        if (pendingRequests.get(this) !== requestId) return;
        this.setData({ uploading: false, lastVoiceUrl: voiceUrl });

        if (voiceUrl) {
          const parsed = await withTimeout(
            requestApi<{
              transcript: string;
              degraded: boolean;
              degradeReason: string | null;
              items?: ServerParsedLedgerItem[];
              cards: ServerVoiceCard[];
            }>({
              path: '/voice/parse',
              timeout: 45_000,
              method: 'POST',
              data: {
                voiceUrl,
                categories: buildClientCategoriesPayload(),
                entryModule: this.properties.entryModule,
              },
            }),
            45_000,
            '语音识别与解析超时，请重新录音或直接输入文字。'
          );
          if (pendingRequests.get(this) !== requestId) return;
          const text = parsed.transcript.trim();
          if (!text) throw new Error('未识别到清晰语音，请重新录音。');
          const mapped = mapServerResponseToUiCards(parsed.cards, parsed.items, today);
          const lockedExisting = this.data.cards.filter((c) => c.locked);
          this.setData({
            transcribing: false,
            parsing: false,
            transcript: text,
            degradeNotice: parsed.degraded ? parsed.degradeReason || 'AI 已切换手填草稿模式' : '',
            cards: [...lockedExisting, ...mapped],
          });
          return;
        }

        const audioBase64 = await readRecordingBase64(tempFilePath);
        if (pendingRequests.get(this) !== requestId) return;
        const result = await withTimeout(
          requestApi<{ transcript: string }>({
            path: '/ai/voice-transcribe',
            timeout: 45_000,
            method: 'POST',
            data: { audioBase64, audioFormat: 'mp3' },
          }),
          45_000,
          '语音转写超时，请重新录音。'
        );
        if (pendingRequests.get(this) !== requestId) return;
        const text = result.transcript.trim();
        if (!text) throw new Error('未识别到清晰语音，请重新录音。');
        this.setData({ transcribing: false, transcript: text });
        await this.parseTranscript(text);
      } catch (err) {
        if (pendingRequests.get(this) !== requestId) return;
        const message = err instanceof Error ? err.message : '语音识别与明细解析失败';
        this.setData({
          uploading: false,
          transcribing: false,
          parsing: false,
          degradeNotice: message,
        });
      } finally {
        removeRecording(tempFilePath);
        if (pendingRequests.get(this) === requestId) pendingRequests.delete(this);
      }
    },
    onTranscriptInput(e: WechatMiniprogram.Input) {
      this.setData({ transcript: e.detail.value });
    },
    onParseTranscript() {
      if (this.data.savingCard) return;
      if (this.data.recording || this.data.uploading || this.data.transcribing) return;
      void this.parseTranscript(this.data.transcript.trim());
    },
    async parseTranscript(text: string) {
      if (!text || this.data.parsing) return;
      const requestId = Symbol();
      pendingRequests.set(this, requestId);
      this.setData({ parsing: true, degradeNotice: '' });

      const today = getLocalTodayIso();
      const curMonth = today.slice(0, 7);
      try {
        const apiPromise = requestApi<{
          degraded: boolean;
          degradeReason: string | null;
          items?: ServerParsedLedgerItem[];
          cards: ServerVoiceCard[];
        }>({
          path: '/ai/voice-parse',
          timeout: 25_000,
          method: 'POST',
          data: {
            transcript: text,
            categories: buildClientCategoriesPayload(),
            entryModule: this.properties.entryModule,
          },
        });

        const res = await withTimeout(apiPromise, 25_000, '拆卡超时');
        if (pendingRequests.get(this) !== requestId) return;

        const mapped = mapServerResponseToUiCards(res.cards, res.items, today);
        const lockedExisting = this.data.cards.filter((c) => c.locked);
        this.setData({
          parsing: false,
          degradeNotice: res.degraded ? res.degradeReason || 'AI 已切换手填模式' : '',
          cards: [...lockedExisting, ...mapped],
        });
      } catch {
        if (pendingRequests.get(this) !== requestId) return;
        const isPlan = this.properties.entryModule === 'plan';
        const fallbackCard: UiVoiceCard = {
          cardId: `manual_${Date.now()}`,
          recordType: isPlan ? 'profile_draft' : 'expense',
          title: text.slice(0, 40),
          amountYuan: '',
          categoryCode: isPlan ? 'profile' : 'dining',
          subCategory: isPlan ? '个人计划' : '日常用餐',
          occurredOn: today,
          bonusPeriod: null,
          displayName: '',
          roleTitle: '',
          salaryEffectiveMonth: curMonth,
          stage2Draft: null,
          deductFromLumpSum: false,
          categoryNeedsConfirm: false,
          isComplete: false,
          reason: '请核对分类并补齐金额后保存',
          locked: false,
        };
        this.setData({
          parsing: false,
          degradeNotice: '已保留原文，可重新解析或手动补齐草稿。',
          cards: this.data.cards.some((card) => !card.locked)
            ? this.data.cards
            : [...this.data.cards, fallbackCard],
        });
      } finally {
        if (pendingRequests.get(this) === requestId) pendingRequests.delete(this);
      }
    },
    onCardCategoryPick(e: WechatMiniprogram.PickerChange) {
      if (this.data.savingCard) return;
      const cardIdx = Number((e.currentTarget.dataset as { index: number }).index);
      const choiceIdx = Number(e.detail.value);
      const choice = this.data.categoryChoices[choiceIdx];
      const cards = [...this.data.cards];
      const target = cards[cardIdx];
      if (!choice || !target || target.locked) return;

      const updated: UiVoiceCard = {
        ...target,
        recordType: choice.recordType,
        categoryCode: choice.categoryCode,
        subCategory: choice.subCategory,
        categoryNeedsConfirm: false,
      };
      updated.isComplete = evaluateCardComplete(updated);
      cards[cardIdx] = updated;
      this.setData({ cards });
    },
    onCardFieldInput(e: WechatMiniprogram.Input) {
      if (this.data.savingCard) return;
      const ds = e.currentTarget.dataset as {
        index: number;
        field: 'title' | 'amountYuan' | 'displayName' | 'roleTitle' | 'salaryEffectiveMonth';
      };
      const cards = [...this.data.cards];
      const target = cards[ds.index];
      if (!target || target.locked) return;

      const updated: UiVoiceCard = {
        ...target,
        [ds.field]: e.detail.value,
      };
      updated.isComplete = evaluateCardComplete(updated);
      cards[ds.index] = updated;
      this.setData({ cards });
    },
    onToggleCardLumpSum(e: WechatMiniprogram.BaseEvent) {
      if (this.data.savingCard) return;
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const cards = [...this.data.cards];
      const target = cards[idx];
      if (!target || target.locked) return;
      cards[idx] = { ...target, deductFromLumpSum: !target.deductFromLumpSum };
      this.setData({ cards });
    },
    onDeleteCard(e: WechatMiniprogram.BaseEvent) {
      if (this.data.savingCard) return;
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const cards = this.data.cards.filter((_, i) => i !== idx);
      this.setData({ cards });
    },
    async saveCardAtIndex(idx: number): Promise<boolean> {
      const card = this.data.cards[idx];
      if (!card || card.locked) return false;

      if (card.recordType === 'profile_draft') {
        if (!evaluateCardComplete(card)) {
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

        const cards = [...this.data.cards];
        cards[idx] = { ...card, isComplete: true, locked: true };
        this.setData({ cards });
        return true;
      }

      if (
        card.recordType === 'goal_draft' ||
        card.recordType === 'simulator_draft' ||
        card.recordType === 'family_draft' ||
        card.recordType === 'ai_question' ||
        card.recordType === 'career_draft' ||
        card.recordType === 'health_draft' ||
        card.recordType === 'reminder_draft'
      ) {
        if (!evaluateCardComplete(card)) {
          wx.showToast({ title: '请补齐草稿所需内容', icon: 'none' });
          return false;
        }
        const cards = [...this.data.cards];
        cards[idx] = { ...card, isComplete: true, locked: true };
        this.setData({ cards });
        this.triggerEvent('draftconfirmed', {
          recordType: card.recordType,
          title: card.title.trim(),
          amountCents: yuanInputToCents(card.amountYuan),
          categoryCode: card.categoryCode,
          subCategory: card.subCategory,
          stage2Draft: card.stage2Draft ?? {},
        });
        return true;
      }

      if (card.categoryNeedsConfirm) {
        wx.showToast({ title: '请先点击右上角标签确认分类', icon: 'none' });
        return false;
      }

      const amountCents = yuanInputToCents(card.amountYuan);
      if (!card.title.trim() || amountCents <= 0) {
        wx.showToast({ title: '请先补齐说明与金额', icon: 'none' });
        return false;
      }

      let accountId = this.properties.defaultAccountId;
      if (!accountId) {
        const accRes = await requestApi<{ accounts: Array<{ id: string }> }>({ path: '/accounts' });
        accountId = accRes.accounts[0]?.id ?? '';
      }
      if (!accountId) {
        wx.showToast({ title: '请先在财务中心创建一个资金账户', icon: 'none' });
        return false;
      }

      await requestApi({
        path: '/transactions',
        method: 'POST',
        data: {
          idempotencyKey: `voice_${card.cardId}`,
          direction: card.recordType,
          amountCents,
          categoryCode: card.categoryCode,
          subCategoryName: card.subCategory,
          occurredOn: card.occurredOn,
          bonusPeriod: card.bonusPeriod,
          accountId,
          title: card.title.trim(),
          source: 'voice',
          deductFromLumpSum: card.recordType === 'expense' && Boolean(card.deductFromLumpSum),
        },
      });

      const cards = [...this.data.cards];
      cards[idx] = { ...card, isComplete: true, locked: true };
      this.setData({ cards });
      return true;
    },
    async onConfirmSingleCard(e: WechatMiniprogram.BaseEvent) {
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      await this.saveSelectedCards([idx], false);
    },
    async onConfirmAllComplete() {
      const indices = this.data.cards.flatMap((card, index) =>
        card.isComplete && !card.locked ? [index] : []
      );
      await this.saveSelectedCards(indices, true);
    },
    async saveSelectedCards(indices: number[], batch: boolean) {
      if (this.data.savingCard || this.data.parsing || this.data.transcribing || this.data.uploading || this.data.recording) return;
      this.setData({ savingCard: true });
      let saved = 0;
      let failure = '';
      try {
        for (const index of indices) {
          try {
            if (await this.saveCardAtIndex(index)) saved++;
          } catch (err) {
            failure ||= err instanceof Error ? err.message : '保存失败';
          }
        }
        if (saved > 0) this.triggerEvent('saved');
        if (failure) {
          wx.showToast({ title: saved ? `已保存 ${saved} 项，剩余保存失败：${failure}` : failure, icon: 'none' });
        } else if (batch) {
          const remaining = this.data.cards.filter((card) => !card.locked).length;
          wx.showToast({ title: remaining ? `已保存 ${saved} 项，余 ${remaining} 项待补齐` : `已保存 ${saved} 项`, icon: 'none' });
        } else if (saved) {
          wx.showToast({ title: '已锁定保存', icon: 'success' });
        }
      } finally {
        this.setData({ savingCard: false });
      }
    },
  },
});
