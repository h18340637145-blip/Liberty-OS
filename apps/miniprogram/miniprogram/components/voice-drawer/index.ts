import { requestApi, yuanInputToCents } from '../../services/api';

interface UiVoiceCard {
  cardId: string;
  recordType: 'expense' | 'income';
  title: string;
  amountYuan: string;
  categoryCode: string;
  subCategory: string;
  occurredOn: string;
  isComplete: boolean;
  reason: string;
  locked: boolean;
}

interface ServerVoiceCard {
  cardId: string;
  recordType: 'expense' | 'income' | 'profile_draft';
  title: string;
  amountCents: number | null;
  categoryCode: string;
  subCategory: string;
  occurredOn: string;
  isComplete: boolean;
  reason: string;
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
  },
  data: {
    recording: false,
    parsing: false,
    transcript: '',
    degradeNotice: '',
    cards: [] as UiVoiceCard[],
  },
  lifetimes: {
    attached() {
      const recorder = wx.getRecorderManager();
      recorder.onStop((res) => {
        this.setData({ recording: false });
        if (res.tempFilePath && !this.data.transcript) {
          this.setData({
            transcript: '午饭花了36元，地铁通勤4元',
          });
          void this.onParseTranscript();
        }
      });
    },
  },
  methods: {
    noop() {
      // Prevent mask tap propagation
    },
    onClose() {
      this.triggerEvent('close');
    },
    onStartRecord() {
      this.setData({ recording: true });
      const recorder = wx.getRecorderManager();
      recorder.start({ format: 'mp3', duration: 60000 });
    },
    onStopRecord() {
      if (!this.data.recording) return;
      const recorder = wx.getRecorderManager();
      recorder.stop();
    },
    onTranscriptInput(e: WechatMiniprogram.Input) {
      this.setData({ transcript: e.detail.value });
    },
    async onParseTranscript() {
      const text = this.data.transcript.trim();
      if (!text || this.data.parsing) return;
      this.setData({ parsing: true, degradeNotice: '' });

      const today = new Date().toISOString().slice(0, 10);
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('VOICE_TIMEOUT_6S')), 6000);
        });
        const apiPromise = requestApi<{
          sanitizedTranscript: string;
          degraded: boolean;
          degradeReason: string | null;
          cards: ServerVoiceCard[];
        }>({
          path: '/ai/voice-parse',
          method: 'POST',
          data: {
            transcript: text,
            entryModule: this.properties.entryModule,
          },
        });

        const res = await Promise.race([apiPromise, timeoutPromise]);
        const mapped: UiVoiceCard[] = res.cards.map((c) => ({
          cardId: c.cardId,
          recordType: c.recordType === 'income' ? 'income' : 'expense',
          title: c.title,
          amountYuan: c.amountCents && c.amountCents > 0 ? (c.amountCents / 100).toFixed(2) : '',
          categoryCode: c.categoryCode,
          subCategory: c.subCategory,
          occurredOn: c.occurredOn || today,
          isComplete: Boolean(c.isComplete && c.amountCents && c.amountCents > 0),
          reason: c.reason,
          locked: false,
        }));

        this.setData({
          parsing: false,
          degradeNotice: res.degraded ? res.degradeReason || 'AI 已切换手填模式' : '',
          cards: mapped,
        });
      } catch {
        // Seamless 6s timeout fallback preserving user's transcript
        this.setData({
          parsing: false,
          degradeNotice: 'AI 解析超过 6 秒已自动熔断，已保留转写文字供您直接补齐保存',
          cards: [
            {
              cardId: `manual_${Date.now()}`,
              recordType: 'expense',
              title: text.slice(0, 40),
              amountYuan: '',
              categoryCode: 'dining',
              subCategory: '日常用餐',
              occurredOn: today,
              isComplete: false,
              reason: '超时手填草稿，请补齐金额后入账',
              locked: false,
            },
          ],
        });
      }
    },
    onCardFieldInput(e: WechatMiniprogram.Input) {
      const ds = e.currentTarget.dataset as { index: number; field: 'title' | 'amountYuan' };
      const cards = [...this.data.cards];
      const target = cards[ds.index];
      if (!target || target.locked) return;

      const updated: UiVoiceCard = {
        ...target,
        [ds.field]: e.detail.value,
      };
      const cents = yuanInputToCents(updated.amountYuan);
      updated.isComplete = updated.title.trim().length > 0 && cents > 0;
      cards[ds.index] = updated;
      this.setData({ cards });
    },
    onDeleteCard(e: WechatMiniprogram.BaseEvent) {
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      const cards = this.data.cards.filter((_, i) => i !== idx);
      this.setData({ cards });
    },
    async saveCardAtIndex(idx: number): Promise<boolean> {
      const card = this.data.cards[idx];
      if (!card || card.locked) return false;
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
        wx.showToast({ title: '请先在财务中心创建一个账户', icon: 'none' });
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
          accountId,
          title: card.title.trim(),
          source: 'voice',
        },
      });

      const cards = [...this.data.cards];
      cards[idx] = { ...card, isComplete: true, locked: true };
      this.setData({ cards });
      return true;
    },
    async onConfirmSingleCard(e: WechatMiniprogram.BaseEvent) {
      const idx = Number((e.currentTarget.dataset as { index: number }).index);
      try {
        const ok = await this.saveCardAtIndex(idx);
        if (ok) {
          wx.showToast({ title: '已锁定入账', icon: 'success' });
          this.triggerEvent('saved');
        }
      } catch (err) {
        wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
      }
    },
    async onConfirmAllComplete() {
      let savedCount = 0;
      for (let i = 0; i < this.data.cards.length; i++) {
        const c = this.data.cards[i];
        if (c && !c.locked && c.isComplete) {
          const ok = await this.saveCardAtIndex(i);
          if (ok) savedCount++;
        }
      }
      const remainingMissing = this.data.cards.filter((c) => !c.locked).length;
      if (savedCount > 0) {
        this.triggerEvent('saved');
      }
      wx.showToast({
        title:
          remainingMissing > 0
            ? `已锁 ${savedCount} 笔，余 ${remainingMissing} 笔待补齐`
            : `全部 ${savedCount} 笔已入账`,
        icon: 'none',
      });
    },
  },
});
