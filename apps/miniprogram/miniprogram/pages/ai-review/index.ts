import { getLocalYearMonth } from '../../services/local-date';
import { centsToYuanText, requestApi } from '../../services/api';

type AiScope = 'finance' | 'family' | 'career' | 'health';

interface ReviewVersionView {
  id: string;
  versionNo: number;
  versionLabel: string;
  gatePassed: boolean;
  modelName: string;
  createdAtText: string;
  summaryHeadline: string;
  privacyAssurance: string;
  scopeAnalyses: Array<{
    scope: AiScope;
    scopeLabel: string;
    gateBlocked: boolean;
    recordedDays: number;
    requiredDays: number;
    conclusion: string;
    evidence: string[];
  }>;
  actionDrafts: Array<{
    title: string;
    suggestedScope: AiScope;
    reason: string;
    adopted?: boolean;
  }>;
  snapshotSalaryYuan: string;
  snapshotExpenseYuan: string;
  snapshotBuckets: Array<{
    name: string;
    ratioPercentText: string;
    budgetYuan: string;
    spentYuan: string;
  }>;
}

Page({
  data: {
    reviewMonth: getLocalYearMonth(),
    voiceVisible: false,
    generating: false,
    showSnapshotModal: false,

    minRecordedDays: 7,
    hasActiveFamily: false,
    partnerSharesSummaryToAi: false,
    scopeFinance: true,
    scopeFamily: false,
    scopeCareer: false,
    scopeHealth: false,
    questionInput: '',

    liveDays: {
      finance: 0,
      family: 0,
      career: 0,
      health: 0,
    },

    versions: [] as ReviewVersionView[],
    selectedVersionIdx: 0,
  },

  onLoad() {
    this.setData({ reviewMonth: getLocalYearMonth() });
  },

  onShow() {
    void this.loadReviews();
  },

  noop() {
    // modal backdrop guard
  },

  async loadReviews() {
    try {
      const res = await requestApi<{
        minRecordedDays: number;
        hasActiveFamily: boolean;
        partnerSharesSummaryToAi: boolean;
        liveGate: {
          recordedDaysByScope: Record<AiScope, number>;
        };
        versions: Array<{
          id: string;
          versionNo: number;
          gatePassed: boolean;
          modelName: string;
          createdAt: string;
          budgetSnapshot: {
            effectiveSalaryCents?: number;
            totalNetExpenseCents?: number;
            buckets?: Array<{
              name: string;
              ratioBp: number;
              budgetCents: number;
              spentCents: number;
            }>;
          };
          reportPayload: {
            summaryHeadline?: string;
            privacyAssurance?: string;
            scopeAnalyses?: ReviewVersionView['scopeAnalyses'];
          };
          actionDrafts: ReviewVersionView['actionDrafts'];
        }>;
      }>({ path: `/ai/reviews?month=${this.data.reviewMonth}` });

      const versions: ReviewVersionView[] = res.versions.map((v) => ({
        id: v.id,
        versionNo: v.versionNo,
        versionLabel: `v${v.versionNo}（${String(v.createdAt).slice(0, 16).replace('T', ' ')}）`,
        gatePassed: v.gatePassed,
        modelName: v.modelName,
        createdAtText: String(v.createdAt).slice(0, 16).replace('T', ' '),
        summaryHeadline: v.reportPayload.summaryHeadline ?? '月度客观复盘',
        privacyAssurance: v.reportPayload.privacyAssurance ?? '',
        scopeAnalyses: v.reportPayload.scopeAnalyses ?? [],
        actionDrafts: Array.isArray(v.actionDrafts) ? v.actionDrafts : [],
        snapshotSalaryYuan: centsToYuanText(v.budgetSnapshot.effectiveSalaryCents ?? 0),
        snapshotExpenseYuan: centsToYuanText(v.budgetSnapshot.totalNetExpenseCents ?? 0),
        snapshotBuckets: (v.budgetSnapshot.buckets ?? []).map((b) => ({
          name: b.name,
          ratioPercentText: (Number(b.ratioBp) / 100).toFixed(1),
          budgetYuan: centsToYuanText(b.budgetCents),
          spentYuan: centsToYuanText(b.spentCents),
        })),
      }));

      this.setData({
        minRecordedDays: res.minRecordedDays,
        hasActiveFamily: res.hasActiveFamily,
        partnerSharesSummaryToAi: res.partnerSharesSummaryToAi,
        scopeFamily: res.hasActiveFamily ? this.data.scopeFamily : false,
        liveDays: res.liveGate.recordedDaysByScope,
        versions,
        selectedVersionIdx: 0,
      });
    } catch {
      // handled globally
    }
  },

  onMonthChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ reviewMonth: String(e.detail.value) });
    void this.loadReviews();
  },

  onToggleScope(e: WechatMiniprogram.BaseEvent) {
    const key = (e.currentTarget.dataset as { key: 'scopeFinance' | 'scopeFamily' | 'scopeCareer' | 'scopeHealth' }).key;
    this.setData({ [key]: !this.data[key] });
  },

  onQuestionInput(e: WechatMiniprogram.Input) {
    this.setData({ questionInput: e.detail.value });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },
  onVoiceDraftConfirmed(e: WechatMiniprogram.CustomEvent) {
    const detail = e.detail as { title?: string; stage2Draft?: { aiQuestion?: string } };
    this.setData({
      voiceVisible: false,
      questionInput: detail.title || detail.stage2Draft?.aiQuestion || '',
    });
    wx.showToast({ title: '已填入复盘提问框', icon: 'none' });
  },

  onVersionChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedVersionIdx: Number(e.detail.value) });
  },

  onToggleSnapshotModal() {
    this.setData({ showSnapshotModal: !this.data.showSnapshotModal });
  },

  async onGenerateReview() {
    if (this.data.generating) return;
    const scopes: AiScope[] = [];
    if (this.data.scopeFinance) scopes.push('finance');
    if (this.data.scopeFamily) scopes.push('family');
    if (this.data.scopeCareer) scopes.push('career');
    if (this.data.scopeHealth) scopes.push('health');
    if (scopes.length === 0) {
      wx.showToast({ title: '请至少勾选 1 个授权读取维度', icon: 'none' });
      return;
    }

    this.setData({ generating: true });
    try {
      await requestApi({
        path: '/ai/reviews/generate',
        timeout: 35_000,
        method: 'POST',
        data: {
          reviewMonth: this.data.reviewMonth,
          authorizedScopes: scopes,
          question: this.data.questionInput.trim() || undefined,
        },
      });
      wx.showToast({ title: '月度复盘已生成', icon: 'success' });
      await this.loadReviews();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '生成失败', icon: 'none' });
    } finally {
      this.setData({ generating: false });
    }
  },

  async onAdoptDraft(e: WechatMiniprogram.BaseEvent) {
    const idx = Number((e.currentTarget.dataset as { index: number }).index);
    const curVer = this.data.versions[this.data.selectedVersionIdx];
    const draft = curVer?.actionDrafts[idx];
    if (!curVer || !draft || draft.adopted) return;

    try {
      await requestApi({
        path: `/ai/reviews/${curVer.id}/adopt-draft`,
        method: 'POST',
        data: {
          draftIndex: idx,
          title: draft.title,
        },
      });
      wx.showToast({ title: '已采纳并保存在复盘记录中（日常达成请在月度目标日历标记）', icon: 'none' });
      await this.loadReviews();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '采纳失败', icon: 'none' });
    }
  },
});
