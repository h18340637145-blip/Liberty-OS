import { FAMILY_INVITE_STORAGE_KEY } from '../../services/route-state';
import { getLocalYearMonth, getLocalTodayIso } from '../../services/local-date';
import { centsToYuanText, requestApi, yuanInputToCents } from '../../services/api';

interface AccountOption {
  id: string;
  name: string;
}

Page({
  data: {
    selectedMonth: getLocalYearMonth(),
    activeSubTab: 'bills' as 'bills' | 'transfers' | 'wishes' | 'settings',
    voiceVisible: false,

    hasActiveSpace: false,
    spaceId: '',
    spaceName: '我们的共同空间',
    effectiveMonth: getLocalYearMonth(),
    jointRentYuanInput: '',
    inviteCode: '',
    joinCodeInput: '',
    memberCount: 0,
    myShareSummaryToAi: false,
    members: [] as Array<{ userId: string; displayName: string; role: string; isSelf: boolean }>,

    rentPendingConfirm: false,
    isEffectiveInMonth: true,
    familySavingsYuan: '0.00',
    familySalaryYuan: '0.00',
    familyExpenseYuan: '--',
    familySurplusYuan: '--',
    monthJointSpentYuan: '0.00',

    myAccounts: [] as AccountOption[],
    selectedPayerAccIdx: 0,
    selectedToAccIdx: 0,

    billAmountYuan: '',
    billTitle: '',
    billDate: getLocalTodayIso(),
    billCategories: [
      { code: 'housing', name: '居住', subs: ['房租', '物业', '水电燃气'] },
      { code: 'dining', name: '餐饮', subs: ['食材', '聚餐', '日常用餐'] },
      { code: 'lifestyle', name: '生活与娱乐', subs: ['日用百货', '兴趣体验'] },
      { code: 'travel', name: '旅行', subs: ['交通', '住宿', '游玩'] },
    ],
    billCatIdx: 0,
    billSubIdx: 0,

    tfAmountYuan: '',
    tfDate: getLocalTodayIso(),
    tfNote: '',

    wishTitle: '',
    wishContent: '',
    wishIsShared: false,
    wishEntryKind: 'wish' as 'wish' | 'monthly_consensus',
    wishKindLabels: ['心愿', '月度共识'],
    cancellingTransferId: '',

    jointTransactions: [] as Array<{
      id: string;
      payerDisplayName: string;
      payerAccountName: string;
      amountYuan: string;
      subCategoryName: string;
      occurredOn: string;
      title: string;
    }>,
    internalTransfers: [] as Array<{
      id: string;
      fromDisplayName: string;
      toDisplayName: string;
      amountYuan: string;
      occurredOn: string;
      status: string;
      note: string | null;
      canConfirm: boolean;
      canCancel: boolean;
    }>,
    pendingIncomingTransfers: [] as Array<{
      id: string;
      fromDisplayName: string;
      amountYuan: string;
      occurredOn: string;
      note: string | null;
    }>,
    pendingChangeRequests: [] as Array<{
      id: string;
      targetType: string;
      action: string;
      requestedByName: string;
      reason: string;
      canApprove: boolean;
    }>,
    wishesAndNotes: [] as Array<{
      id: string;
      authorDisplayName?: string;
      isOwn: boolean;
      entryKind: string;
      title: string;
      content: string;
      isShared: boolean;
    }>,
    archivedSpaces: [] as Array<{
      id: string;
      name: string;
      effectiveMonth: string;
      txCount: number;
    }>,
  },

  onLoad(options: { inviteCode?: string }) {
    const today = getLocalTodayIso();
    const month = today.slice(0, 7);
    this.setData({ selectedMonth: month, effectiveMonth: month, billDate: today, tfDate: today });
    const code = options?.inviteCode?.trim().toUpperCase();
    if (code) {
      wx.setStorageSync(FAMILY_INVITE_STORAGE_KEY, code);
      this.setData({ joinCodeInput: code });
    }
  },

  async onPullDownRefresh() {
    try {
      await this.loadAll();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  onShow() {
    void this.loadAll();
  },

  onShareAppMessage() {
    return {
      title: `邀请你加入「${this.data.spaceName}」双人家庭空间（仅限2人·隐私隔离）`,
      path: `/pages/family/index?inviteCode=${encodeURIComponent(this.data.inviteCode)}`,
    };
  },

  async loadAll() {
    try {
      const [accRes, famRes] = await Promise.all([
        requestApi<{ accounts: Array<{ id: string; name: string }> }>({ path: '/accounts' }),
        requestApi<{
          activeSpace: {
            id: string;
            name: string;
            effectiveMonth: string;
            jointRentBudgetCents: number | null;
            inviteCode: string | null;
            memberCount: number;
            myShareSummaryToAi: boolean;
          } | null;
          members: Array<{ userId: string; displayName: string; role: string; isSelf: boolean }>;
          overview: {
            isEffectiveInTargetMonth: boolean;
            familySavingsCents: number;
            familySalaryCents: number;
            rentPendingConfirm: boolean;
            familyEstimatedExpenseCents: number | null;
            familyEstimatedSurplusCents: number | null;
            monthJointSpentCents: number;
          } | null;
          jointTransactions: Array<{
            id: string;
            payerDisplayName: string;
            payerAccountName: string;
            amountCents: number;
            subCategoryName: string;
            occurredOn: string;
            title: string;
          }>;
          internalTransfers: Array<{
            id: string;
            fromDisplayName: string;
            toDisplayName: string;
            amountCents: number;
            occurredOn: string;
            status: string;
            note: string | null;
            canConfirm: boolean;
            canCancel: boolean;
          }>;
          pendingIncomingTransfers: Array<{
            id: string;
            fromDisplayName: string;
            amountCents: number;
            occurredOn: string;
            note: string | null;
          }>;
          pendingChangeRequests: Array<{
            id: string;
            targetType: string;
            action: string;
            requestedByName: string;
            reason: string;
            canApprove: boolean;
          }>;
          wishesAndNotes: Array<{
            id: string;
            authorDisplayName?: string;
            isOwn: boolean;
            entryKind: string;
            title: string;
            content: string;
            isShared: boolean;
          }>;
          archivedSpaces: Array<{
            id: string;
            name: string;
            effectiveMonth: string;
            jointTransactions: unknown[];
          }>;
        }>({ path: `/family/overview?month=${this.data.selectedMonth}` }),
      ]);

      const sp = famRes.activeSpace;
      const ov = famRes.overview;

      if (wx.getStorageSync(FAMILY_INVITE_STORAGE_KEY) === this.data.joinCodeInput) {
        wx.removeStorageSync(FAMILY_INVITE_STORAGE_KEY);
      }

      this.setData({
        myAccounts: accRes.accounts,
        hasActiveSpace: Boolean(sp),
        spaceId: sp?.id ?? '',
        spaceName: sp?.name ?? this.data.spaceName,
        effectiveMonth: sp?.effectiveMonth ?? this.data.effectiveMonth,
        jointRentYuanInput:
          sp?.jointRentBudgetCents !== null && sp?.jointRentBudgetCents !== undefined
            ? (sp.jointRentBudgetCents / 100).toFixed(0)
            : '',
        inviteCode: sp?.inviteCode ?? '',
        memberCount: sp?.memberCount ?? 0,
        myShareSummaryToAi: Boolean(sp?.myShareSummaryToAi),
        members: famRes.members,
        rentPendingConfirm: Boolean(ov?.rentPendingConfirm),
        isEffectiveInMonth: ov?.isEffectiveInTargetMonth ?? true,
        familySavingsYuan: centsToYuanText(ov?.familySavingsCents ?? 0),
        familySalaryYuan: centsToYuanText(ov?.familySalaryCents ?? 0),
        familyExpenseYuan: centsToYuanText(ov?.familyEstimatedExpenseCents),
        familySurplusYuan: centsToYuanText(ov?.familyEstimatedSurplusCents),
        monthJointSpentYuan: centsToYuanText(ov?.monthJointSpentCents ?? 0),
        jointTransactions: famRes.jointTransactions.map((t) => ({
          ...t,
          amountYuan: centsToYuanText(t.amountCents),
        })),
        internalTransfers: famRes.internalTransfers.map((tr) => ({
          ...tr,
          amountYuan: centsToYuanText(tr.amountCents),
        })),
        pendingIncomingTransfers: famRes.pendingIncomingTransfers.map((tr) => ({
          ...tr,
          amountYuan: centsToYuanText(tr.amountCents),
        })),
        pendingChangeRequests: famRes.pendingChangeRequests,
        wishesAndNotes: famRes.wishesAndNotes,
        archivedSpaces: famRes.archivedSpaces.map((a) => ({
          id: a.id,
          name: a.name,
          effectiveMonth: a.effectiveMonth,
          txCount: a.jointTransactions.length,
        })),
      });
    } catch {
      // handled globally
    }
  },

  onMonthChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedMonth: String(e.detail.value) });
    void this.loadAll();
  },

  onSwitchSubTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (e.currentTarget.dataset as { tab: 'bills' | 'transfers' | 'wishes' | 'settings' }).tab;
    this.setData({ activeSubTab: tab });
  },

  onOpenVoice() {
    this.setData({ voiceVisible: true });
  },
  onCloseVoice() {
    this.setData({ voiceVisible: false });
  },
  onVoiceDraftConfirmed(e: WechatMiniprogram.CustomEvent) {
    const detail = e.detail as {
      title?: string;
      amountCents?: number;
      categoryCode?: string;
      subCategory?: string;
      stage2Draft?: { familyEntryKind?: string };
    };
    const kind = detail.stage2Draft?.familyEntryKind;
    const amtText = detail.amountCents && detail.amountCents > 0 ? (detail.amountCents / 100).toFixed(2) : '';
    if (kind === 'internal_transfer') {
      this.setData({
        voiceVisible: false,
        activeSubTab: 'transfers',
        tfAmountYuan: amtText,
        tfNote: detail.title || '',
      });
    } else if (kind === 'wish') {
      this.setData({
        voiceVisible: false,
        activeSubTab: 'wishes',
        wishTitle: detail.title || '',
      });
    } else {
      const matchedCatIdx = detail.categoryCode
        ? this.data.billCategories.findIndex((c) => c.code === detail.categoryCode)
        : -1;
      const nextCatIdx = matchedCatIdx >= 0 ? matchedCatIdx : this.data.billCatIdx;
      const subs = this.data.billCategories[nextCatIdx]?.subs ?? [];
      const matchedSubIdx = detail.subCategory ? subs.indexOf(detail.subCategory) : -1;
      this.setData({
        voiceVisible: false,
        activeSubTab: 'bills',
        billTitle: detail.title || '',
        billAmountYuan: amtText,
        billCatIdx: nextCatIdx,
        billSubIdx: matchedSubIdx >= 0 ? matchedSubIdx : 0,
      });
    }
    wx.showToast({ title: '已填入家庭草稿，请核对确认', icon: 'none' });
  },

  onSpaceNameInput(e: WechatMiniprogram.Input) {
    this.setData({ spaceName: e.detail.value });
  },
  onJoinCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ joinCodeInput: e.detail.value.toUpperCase() });
  },
  onJointRentInput(e: WechatMiniprogram.Input) {
    this.setData({ jointRentYuanInput: e.detail.value });
  },

  async onCreateFamily() {
    const rentRaw = this.data.jointRentYuanInput.trim();
    try {
      await requestApi({
        path: '/family/create',
        method: 'POST',
        data: {
          name: this.data.spaceName.trim() || '我们的共同空间',
          effectiveMonth: this.data.selectedMonth,
          jointRentBudgetCents: rentRaw.length > 0 ? yuanInputToCents(rentRaw) : null,
        },
      });
      wx.showToast({ title: '家庭空间已创建，可直邀伴侣', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '创建失败', icon: 'none' });
    }
  },

  async onJoinFamily() {
    if (!this.data.joinCodeInput.trim()) {
      wx.showToast({ title: '请输入 6 位好友邀请码', icon: 'none' });
      return;
    }
    try {
      const res = await requestApi<{ restoredFromArchive?: boolean }>({
        path: '/family/join',
        method: 'POST',
        data: { inviteCode: this.data.joinCodeInput.trim() },
      });
      wx.showToast({
        title: res.restoredFromArchive ? '已自动恢复原双人家庭归档空间' : '成功加入双人家庭空间',
        icon: 'none',
      });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '加入失败', icon: 'none' });
    }
  },

  async onRefreshInviteCode() {
    try {
      await requestApi({ path: '/family/invite-code', method: 'POST' });
      wx.showToast({ title: '邀请码已刷新（24h有效）', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '刷新失败', icon: 'none' });
    }
  },

  async onSaveFamilySettings() {
    const rentRaw = this.data.jointRentYuanInput.trim();
    try {
      await requestApi({
        path: '/family/settings',
        method: 'PUT',
        data: {
          name: this.data.spaceName.trim() || '我们的共同空间',
          jointRentBudgetCents: rentRaw.length > 0 ? yuanInputToCents(rentRaw) : null,
          shareSummaryToAi: this.data.myShareSummaryToAi,
        },
      });
      wx.showToast({ title: '家庭空间设置已保存', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  onToggleAiShare() {
    this.setData({ myShareSummaryToAi: !this.data.myShareSummaryToAi });
  },

  onPayerAccChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedPayerAccIdx: Number(e.detail.value) });
  },
  onToAccChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ selectedToAccIdx: Number(e.detail.value) });
  },
  onBillAmtInput(e: WechatMiniprogram.Input) {
    this.setData({ billAmountYuan: e.detail.value });
  },
  onBillTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ billTitle: e.detail.value });
  },
  onBillDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ billDate: String(e.detail.value) });
  },
  onBillSubChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ billSubIdx: Number(e.detail.value) });
  },
  onBillCatChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ billCatIdx: Number(e.detail.value), billSubIdx: 0 });
  },

  async onCreateJointBill() {
    const acc = this.data.myAccounts[this.data.selectedPayerAccIdx];
    const cat = this.data.billCategories[this.data.billCatIdx]!;
    const cents = yuanInputToCents(this.data.billAmountYuan);
    if (!acc) {
      wx.showToast({ title: '请先在财务中心创建个人资金账户', icon: 'none' });
      return;
    }
    if (!this.data.billTitle.trim() || cents <= 0) {
      wx.showToast({ title: '请填写共同账单说明与金额', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: '/family/transactions',
        method: 'POST',
        data: {
          idempotencyKey: `fam_bill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          amountCents: cents,
          categoryCode: cat.code,
          subCategoryName: cat.subs[this.data.billSubIdx] ?? cat.subs[0]!,
          occurredOn: this.data.billDate,
          payerAccountId: acc.id,
          title: this.data.billTitle.trim(),
        },
      });
      this.setData({ billTitle: '', billAmountYuan: '' });
      wx.showToast({ title: '共同账单已记入', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '提交失败', icon: 'none' });
    }
  },

  async onRequestDeleteJointBill(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    try {
      await requestApi({
        path: '/family/change-requests',
        method: 'POST',
        data: {
          targetType: 'joint_transaction',
          targetId: id,
          action: 'delete',
          reason: '申请删除该笔共同账单（需伴侣双向确认）',
        },
      });
      wx.showToast({ title: '已发起删除申请，待伴侣审批', icon: 'none' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '申请失败', icon: 'none' });
    }
  },

  onTfAmtInput(e: WechatMiniprogram.Input) {
    this.setData({ tfAmountYuan: e.detail.value });
  },
  onTfDateChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ tfDate: String(e.detail.value) });
  },
  onTfNoteInput(e: WechatMiniprogram.Input) {
    this.setData({ tfNote: e.detail.value });
  },

  async onCreateInternalTransfer() {
    const acc = this.data.myAccounts[this.data.selectedPayerAccIdx];
    const cents = yuanInputToCents(this.data.tfAmountYuan);
    if (!acc || cents <= 0) {
      wx.showToast({ title: '请选择付款卡并填写转账金额', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: '/family/transfers',
        method: 'POST',
        data: {
          idempotencyKey: `fam_tf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          fromAccountId: acc.id,
          amountCents: cents,
          occurredOn: this.data.tfDate,
          note: this.data.tfNote.trim() || '共同开支分摊转账',
        },
      });
      this.setData({ tfAmountYuan: '', tfNote: '' });
      wx.showToast({ title: '已发起，待伴侣确认收款入账', icon: 'none' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '发起失败', icon: 'none' });
    }
  },

  async onConfirmIncomingTransfer(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    const toAcc = this.data.myAccounts[this.data.selectedToAccIdx];
    if (!toAcc) {
      wx.showToast({ title: '请先在财务中心创建收款账户', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: `/family/transfers/${id}/confirm`,
        method: 'POST',
        data: { toAccountId: toAcc.id },
      });
      wx.showToast({ title: '已确认收款并调平双方余额', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '确认失败', icon: 'none' });
    }
  },

  async onCancelTransfer(e: WechatMiniprogram.BaseEvent) {
    const id = (e.currentTarget.dataset as { id: string }).id;
    if (this.data.cancellingTransferId || !this.data.internalTransfers.some((item) => item.id === id && item.canCancel)) return;
    this.setData({ cancellingTransferId: id });
    try {
      const result = await wx.showModal({ title: '撤回待确认转账', content: '撤回后，这笔待确认转账将作废。' });
      if (!result.confirm) return;
      await requestApi({ path: `/family/transfers/${encodeURIComponent(id)}/cancel`, method: 'POST' });
      wx.showToast({ title: '已撤回转账', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '撤回失败', icon: 'none' });
    } finally {
      this.setData({ cancellingTransferId: '' });
    }
  },

  async onReviewChangeRequest(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; decision: 'approved' | 'rejected' };
    try {
      await requestApi({
        path: `/family/change-requests/${ds.id}/review`,
        method: 'POST',
        data: { decision: ds.decision },
      });
      wx.showToast({ title: ds.decision === 'approved' ? '已同意变更' : '已驳回', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '审批失败', icon: 'none' });
    }
  },

  onWishKindChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ wishEntryKind: Number(e.detail.value) === 1 ? 'monthly_consensus' : 'wish' });
  },
  onWishTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ wishTitle: e.detail.value });
  },
  onWishContentInput(e: WechatMiniprogram.Input) {
    this.setData({ wishContent: e.detail.value });
  },
  onToggleWishShared() {
    this.setData({ wishIsShared: !this.data.wishIsShared });
  },

  async onCreateWish() {
    if (!this.data.wishTitle.trim()) {
      wx.showToast({ title: '请填写心愿或月度共识标题', icon: 'none' });
      return;
    }
    try {
      await requestApi({
        path: '/family/wishes',
        method: 'POST',
        data: {
          entryKind: this.data.wishEntryKind,
          yearMonth: this.data.selectedMonth,
          title: this.data.wishTitle.trim(),
          content: this.data.wishContent.trim(),
          isShared: this.data.wishIsShared,
        },
      });
      this.setData({ wishTitle: '', wishContent: '', wishIsShared: false });
      wx.showToast({ title: '已保存', icon: 'success' });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '保存失败', icon: 'none' });
    }
  },

  async onToggleExistingWishShare(e: WechatMiniprogram.BaseEvent) {
    const ds = e.currentTarget.dataset as { id: string; shared: boolean };
    try {
      await requestApi({
        path: `/family/wishes/${ds.id}`,
        method: 'PUT',
        data: { isShared: !ds.shared },
      });
      await this.loadAll();
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '更新失败', icon: 'none' });
    }
  },

  onLeaveFamilyPrompt() {
    wx.showModal({
      title: '确认退出双人家庭空间？',
      content:
        '退出后所有未确认的内部转账与未决变更申请将自动作废；历史共同账单转为只读归档保留。若原两人日后重新组家将自动恢复该归档空间。',
      confirmText: '确认退出',
      confirmColor: '#B85D3B',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await requestApi({ path: '/family/leave', method: 'POST' });
          wx.showToast({ title: '已退出并转为只读归档', icon: 'none' });
          await this.loadAll();
        } catch (err) {
          wx.showToast({ title: err instanceof Error ? err.message : '退出失败', icon: 'none' });
        }
      },
    });
  },
});
