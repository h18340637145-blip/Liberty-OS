import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { type DbAdapter, createPgliteAdapter } from '../src/db/client';

interface LoginResponse {
  accessToken: string;
  user: { id: string };
  ledger: { id: string; version: number };
}

describe('LIBERTY OS Stage 2 API Integration Suite (S2-01 ~ S2-08)', () => {
  let db: DbAdapter;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'liberty_test_mp_jwt_secret_32chars_min';
    process.env.ADMIN_JWT_SECRET = 'liberty_test_admin_jwt_secret_32chars_min';
    process.env.ADMIN_USERNAME = 'admin';
    delete process.env.ADMIN_PASSWORD_HASH;
    delete process.env.ZHIPU_API_KEY;

    db = await createPgliteAdapter('memory://');
    app = createApp(db);
  });

  afterAll(async () => {
    await db.close();
  });

  async function loginMp(devOpenid: string): Promise<LoginResponse> {
    const res = await app.request('/api/v1/auth/wechat-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devOpenid }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as LoginResponse;
  }

  async function loginAdmin(): Promise<Record<string, string>> {
    await db.exec("UPDATE public.admin_login_attempts SET failed_count = 0, locked_until = NULL WHERE key = 'builtin_admin'");
    const res = await app.request('/api/admin/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'liberty-admin-dev' }),
    });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }

  it('S2-01: enforces goal hierarchy & date bounds, tracks dual-basis savings/income without double counting, and builds action lineage', async () => {
    const session = await loginMp('oWxStage2_Goals_01');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    // Upsert vision
    const visRes = await app.request('/api/v1/goals/visions', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        dimension: 'finance',
        visionStatement: '五年建立 100 万稳健自由储备金',
        fiveYearGoal: '2030 年前总储蓄存量突破 100 万',
        targetYear: 2030,
      }),
    });
    expect(visRes.status).toBe(200);

    // Quarterly goal without parent must be blocked (400)
    const orphanQ = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        level: 'quarterly',
        title: '孤立季度目标',
        metricType: 'income_target',
        targetCents: 3_000_000,
        periodKey: '2026-Q1',
        startDate: '2026-01-01',
        endDate: '2026-03-31',
      }),
    });
    expect(orphanQ.status).toBe(400);

    // Create 5-year -> annual -> quarterly -> monthly chain
    const g5Res = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        level: 'five_year',
        title: '五年总储蓄存量 50 万',
        metricType: 'total_savings_stock',
        targetCents: 50_000_000,
        periodKey: '2026-2030',
        startDate: '2026-01-01',
        endDate: '2030-12-31',
      }),
    });
    expect(g5Res.status).toBe(201);
    const g5 = (await g5Res.json()) as { id: string };

    const gAnnRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: g5.id,
        level: 'annual',
        title: '2026 年度总收入 15 万',
        metricType: 'income_target',
        targetCents: 15_000_000,
        periodKey: '2026',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
      }),
    });
    expect(gAnnRes.status).toBe(201);
    const gAnn = (await gAnnRes.json()) as { id: string };

    // Out-of-bounds child date range must be blocked (400)
    const outBoundsRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gAnn.id,
        level: 'quarterly',
        title: '越界季度目标',
        metricType: 'income_target',
        targetCents: 4_000_000,
        periodKey: '2027-Q1',
        startDate: '2027-01-01',
        endDate: '2027-03-31',
      }),
    });
    expect(outBoundsRes.status).toBe(400);

    const gQ1Res = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gAnn.id,
        level: 'quarterly',
        title: '2026 Q1 收入目标 3.5 万',
        metricType: 'income_target',
        targetCents: 3_500_000,
        periodKey: '2026-Q1',
        startDate: '2026-01-01',
        endDate: '2026-03-31',
      }),
    });
    expect(gQ1Res.status).toBe(201);
    const gQ1 = (await gQ1Res.json()) as { id: string };

    const gMarRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gQ1.id,
        level: 'monthly',
        title: '2026-03 净储蓄增量 8000 元',
        metricType: 'period_net_savings',
        targetCents: 800_000,
        periodKey: '2026-03',
        startDate: '2026-03-01',
        endDate: '2026-03-31',
      }),
    });
    expect(gMarRes.status).toBe(201);
    const gMar = (await gMarRes.json()) as { id: string };

    // Create action under monthly goal & mark done
    const actRes = await app.request(`/api/v1/goals/${gMar.id}/actions`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        title: '3月发薪日自动划转 8000 元至招行储备卡',
        scheduledDate: '2026-03-10',
      }),
    });
    expect(actRes.status).toBe(201);
    const act = (await actRes.json()) as { id: string };

    await app.request(`/api/v1/goals/actions/${act.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ status: 'done' }),
    });

    // Create two accounts (¥100,000 + ¥20,000) & test self_transfer + salary + April Q1 bonus
    const acc1 = (await (
      await app.request('/api/v1/accounts', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ name: '工资卡', accountType: 'debit_card', initialBalanceCents: 10_000_000 }),
      })
    ).json()) as { id: string };
    const acc2 = (await (
      await app.request('/api/v1/accounts', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ name: '储备卡', accountType: 'debit_card', initialBalanceCents: 2_000_000 }),
      })
    ).json()) as { id: string };

    // March salary +¥11,000, March expense -¥3,000, self-transfer ¥5,000 (must contribute ¥0 to net savings & stock change)
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's201_mar_sal',
        direction: 'income',
        amountCents: 1_100_000,
        categoryCode: 'salary',
        subCategoryName: '工资收入',
        occurredOn: '2026-03-10',
        accountId: acc1.id,
        title: '3月工资',
      }),
    });
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's201_mar_exp',
        direction: 'expense',
        amountCents: 300_000,
        categoryCode: 'dining',
        subCategoryName: '日常用餐',
        occurredOn: '2026-03-12',
        accountId: acc1.id,
        title: '3月餐饮开销',
      }),
    });
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's201_self_tf',
        direction: 'self_transfer',
        amountCents: 500_000,
        categoryCode: 'transfer',
        subCategoryName: '本人互转',
        occurredOn: '2026-03-15',
        accountId: acc1.id,
        counterpartyAccountId: acc2.id,
        title: '划转储备卡',
      }),
    });
    // April Q1 bonus +¥2,4000 attributed to '2026-Q1' -> counts toward Q1 & 2026 annual income_target ONCE
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's201_apr_q1_bonus',
        direction: 'income',
        amountCents: 2_400_000,
        categoryCode: 'bonus',
        subCategoryName: '季度奖',
        occurredOn: '2026-04-15',
        bonusPeriod: '2026-Q1',
        accountId: acc1.id,
        title: 'Q1 绩效奖',
      }),
    });

    const treeRes = await app.request('/api/v1/goals/tree', { headers: auth });
    expect(treeRes.status).toBe(200);
    const tree = (await treeRes.json()) as {
      goals: Array<{ id: string; progress: { currentCents: number; progressPercent: number } }>;
      actions: Array<{ id: string; breadcrumbText: string; status: string }>;
    };

    const g5Node = tree.goals.find((g) => g.id === g5.id)!;
    const gAnnNode = tree.goals.find((g) => g.id === gAnn.id)!;
    const gQ1Node = tree.goals.find((g) => g.id === gQ1.id)!;
    const gMarNode = tree.goals.find((g) => g.id === gMar.id)!;

    // Stock: 100k + 20k + 11k - 3k + 24k = 152k (15,200,000 cents)
    expect(g5Node.progress.currentCents).toBe(15_200_000);
    // Annual & Q1 income: 11k + 24k = 35k (3,500,000 cents, 100% of Q1 target)
    expect(gQ1Node.progress.currentCents).toBe(3_500_000);
    expect(gQ1Node.progress.progressPercent).toBe(100);
    expect(gAnnNode.progress.currentCents).toBe(3_500_000);
    // March period net savings: +11k - 3k = +8k (self_transfer ignored!)
    expect(gMarNode.progress.currentCents).toBe(800_000);
    expect(gMarNode.progress.progressPercent).toBe(100);
    expect(tree.actions[0]?.breadcrumbText).toContain('五年总储蓄存量 50 万 → 2026 年度总收入 15 万 → 2026 Q1 收入目标 3.5 万 → 2026-03 净储蓄增量 8000 元');
  });

  it('S2-02 & S2-03: handles cross-month refunds, advance partial reimbursement & remainder conversion without double cash deduction, and passes 6-item Admin reconciliation', async () => {
    const session = await loginMp('oWxStage2_Refund_Advance_02');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ netSalaryCents: 1_000_000, salaryEffectiveMonth: '2026-01' }),
    });
    await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ year: 2026, currentMonth: '2026-01', overwriteHistory: false }),
    });

    // Opening balance ¥10,000
    const acc = (await (
      await app.request('/api/v1/accounts', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ name: '主力借记卡', accountType: 'debit_card', initialBalanceCents: 1_000_000 }),
      })
    ).json()) as { id: string };

    // S2-02: 2026-11-20 buy coat ¥500 -> Nov flexible spent = ¥500, balance = ¥9,500
    const origExpRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's202_nov_coat_500',
        direction: 'expense',
        amountCents: 50_000,
        categoryCode: 'lifestyle',
        subCategoryName: '衣鞋',
        occurredOn: '2026-11-20',
        accountId: acc.id,
        title: '双十一羽绒服',
      }),
    });
    expect(origExpRes.status).toBe(201);
    const origExp = (await origExpRes.json()) as { id: string };

    // Over-refund ¥600 must be rejected (400)
    const overRef = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's202_over_refund',
        direction: 'income',
        txKind: 'refund',
        linkedTxId: origExp.id,
        amountCents: 60_000,
        categoryCode: 'lifestyle',
        subCategoryName: '衣鞋',
        occurredOn: '2026-12-03',
        accountId: acc.id,
        title: '超额退货',
      }),
    });
    expect(overRef.status).toBe(400);

    // Valid cross-month refund ¥500 arriving on 2026-12-03 -> cash back to ¥10,000, Nov flexible net spent drops to ¥0, Dec regular income stays ¥0
    const refRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's202_dec_refund_500',
        direction: 'income',
        txKind: 'refund',
        linkedTxId: origExp.id,
        amountCents: 50_000,
        categoryCode: 'lifestyle',
        subCategoryName: '衣鞋',
        occurredOn: '2026-12-03',
        accountId: acc.id,
        title: '羽绒服退货退款',
      }),
    });
    expect(refRes.status).toBe(201);

    const novSum = (await (await app.request('/api/v1/finance/summary?month=2026-11', { headers: auth })).json()) as {
      buckets: Array<{ code: string; monthSpentCents: number }>;
    };
    expect(novSum.buckets.find((b) => b.code === 'flexible')?.monthSpentCents).toBe(0);

    const decSum1 = (await (await app.request('/api/v1/finance/summary?month=2026-12', { headers: auth })).json()) as {
      incomeSummary: { monthCashflowIncomeCents: number };
    };
    expect(decSum1.incomeSummary.monthCashflowIncomeCents).toBe(0);

    // S2-03: 2026-12-05 advance ¥1,000 for business trip -> cash drops ¥10,000 -> ¥9,000, Dec budget spent = ¥0
    const advRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_adv_1000',
        direction: 'expense',
        txKind: 'advance_out',
        amountCents: 100_000,
        categoryCode: 'transport',
        subCategoryName: '打车',
        occurredOn: '2026-12-05',
        accountId: acc.id,
        title: '出差垫付机酒',
      }),
    });
    expect(advRes.status).toBe(201);
    const adv = (await advRes.json()) as { id: string };

    const decSumBeforeReimb = (await (await app.request('/api/v1/finance/summary?month=2026-12', { headers: auth })).json()) as {
      monthlyExpenseReport: { itemizedExpenseCents: number };
      pendingAdvances: Array<{ id: string; remainingCents: number }>;
    };
    expect(decSumBeforeReimb.monthlyExpenseReport.itemizedExpenseCents).toBe(0);
    expect(decSumBeforeReimb.pendingAdvances[0]?.remainingCents).toBe(100_000);

    // Partial reimbursement ¥700 -> cash ¥9,000 -> ¥9,700, remaining ¥300
    const reimb700 = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_reimb_700',
        action: 'reimburse',
        reimburseAmountCents: 70_000,
        receiveAccountId: acc.id,
        occurredOn: '2026-12-12',
      }),
    });
    expect(reimb700.status).toBe(200);

    // Over-reimburse ¥400 (> remaining ¥300) must be rejected (400)
    const overReimb = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_over_reimb_400',
        action: 'reimburse',
        reimburseAmountCents: 40_000,
        receiveAccountId: acc.id,
        occurredOn: '2026-12-13',
      }),
    });
    expect(overReimb.status).toBe(400);

    // Convert remaining ¥300 to personal expense -> Dec itemized expense becomes ¥300, cash balance stays ¥9,700 (zero double cash deduction!)
    const convRes = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_conv_300',
        action: 'convert_remainder_to_expense',
        expenseCategoryCode: 'transport',
        expenseSubCategoryName: '打车',
      }),
    });
    expect(convRes.status).toBe(200);

    const accAfter = (await (await app.request('/api/v1/accounts', { headers: auth })).json()) as {
      totalSavingsCents: number;
    };
    expect(accAfter.totalSavingsCents).toBe(970_000); // ¥10,000 - ¥1,000 + ¥700 = ¥9,700

    const decSumAfter = (await (await app.request('/api/v1/finance/summary?month=2026-12', { headers: auth })).json()) as {
      monthlyExpenseReport: { itemizedExpenseCents: number };
      incomeSummary: { monthCashflowIncomeCents: number };
      pendingAdvances: unknown[];
    };
    expect(decSumAfter.monthlyExpenseReport.itemizedExpenseCents).toBe(30_000); // ¥300
    expect(decSumAfter.incomeSummary.monthCashflowIncomeCents).toBe(0); // reimbursement_in not counted as regular income
    expect(decSumAfter.pendingAdvances).toHaveLength(0);

    // Verify Admin 6-item reconciliation check passes 100%
    const adminHeader = await loginAdmin();
    const recRes = await app.request('/api/admin/v1/reconcile/check', {
      method: 'POST',
      headers: adminHeader,
      body: JSON.stringify({ ledgerId: session.ledger.id }),
    });
    expect(recRes.status).toBe(200);
    const recJson = (await recRes.json()) as {
      hasDiff: boolean;
      items: Array<{ code: string; passed: boolean }>;
    };
    expect(recJson.items).toHaveLength(6);
    expect(recJson.hasDiff).toBe(false);
    expect(recJson.items.every((i) => i.passed)).toBe(true);
  });

  it('S2-05 ~ S2-07: enforces 2-person family limits, rent replacement, privacy isolation, dual-confirmation transfers, change approvals, exit voiding & archive auto-restore', async () => {
    const userA = await loginMp('oWxStage2_Fam_UserA');
    const userB = await loginMp('oWxStage2_Fam_UserB');
    const userC = await loginMp('oWxStage2_Fam_UserC');

    const authA = { 'Content-Type': 'application/json', Authorization: `Bearer ${userA.accessToken}` };
    const authB = { 'Content-Type': 'application/json', Authorization: `Bearer ${userB.accessToken}` };
    const authC = { 'Content-Type': 'application/json', Authorization: `Bearer ${userC.accessToken}` };

    // Setup User A & User B salaries (¥10,000 each), private cards, and personal rent subscriptions (¥2,500 each)
    for (const [auth, name, cardName] of [
      [authA, '林先生', '林先生私密招行金卡_SECRET_A'],
      [authB, '苏女士', '苏女士私密工行黑卡_SECRET_B'],
    ] as const) {
      await app.request('/api/v1/profile', {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({ displayName: name, netSalaryCents: 1_000_000, salaryEffectiveMonth: '2026-01' }),
      });
      await app.request('/api/v1/profile/annual-budget/apply', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ year: 2026, currentMonth: '2026-01', overwriteHistory: false }),
      });
      const card = (await (
        await app.request('/api/v1/accounts', {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({ name: cardName, accountType: 'debit_card', initialBalanceCents: 2_000_000 }),
        })
      ).json()) as { id: string };
      // Personal rent ¥2,500 in May (with monthly subscription) + secret personal transaction
      await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          idempotencyKey: `rent_${name}`,
          direction: 'expense',
          amountCents: 250_000,
          categoryCode: 'housing',
          subCategoryName: '房租',
          occurredOn: '2026-05-05',
          accountId: card.id,
          title: `${name}个人独居房租`,
          note: `${name}_PRIVATE_SECRET_NOTE`,
          subscription: { cycle: 'monthly', nextRenewalDate: '2026-06-05' },
        }),
      });
    }

    const accAList = (await (await app.request('/api/v1/accounts', { headers: authA })).json()) as {
      accounts: Array<{ id: string }>;
    };
    const accBList = (await (await app.request('/api/v1/accounts', { headers: authB })).json()) as {
      accounts: Array<{ id: string }>;
    };
    const cardAId = accAList.accounts[0]!.id;
    const cardBId = accBList.accounts[0]!.id;

    // User A creates a private wish (isShared: false)
    await app.request('/api/v1/family/wishes', {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        entryKind: 'wish',
        title: '林先生给苏女士的惊喜求婚戒指_UNSHARED_WISH',
        isShared: false,
      }),
    });

    // 1) User A creates family space effective 2026-06 without jointRentBudgetCents initially
    const createFamRes = await app.request('/api/v1/family/create', {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ name: '林苏小家', effectiveMonth: '2026-06', jointRentBudgetCents: null }),
    });
    expect(createFamRes.status).toBe(201);
    const createdFam = (await createFamRes.json()) as { familyId: string; inviteCode: string };

    // User A attempting to create a 2nd active family -> 409
    const dupFamRes = await app.request('/api/v1/family/create', {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ name: '第二个家', effectiveMonth: '2026-06' }),
    });
    expect(dupFamRes.status).toBe(409);

    // 2) User B joins via 6-char invite code
    const joinBRes = await app.request('/api/v1/family/join', {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({ inviteCode: createdFam.inviteCode }),
    });
    expect(joinBRes.status).toBe(200);

    // User C attempting to join -> 404/409 blocked (invite cleared after 2 members)
    const joinCRes = await app.request('/api/v1/family/join', {
      method: 'POST',
      headers: authC,
      body: JSON.stringify({ inviteCode: createdFam.inviteCode }),
    });
    expect([404, 409]).toContain(joinCRes.status);

    // 3) Check pre-family month 2026-05 vs effective month 2026-06 with unset rent -> rentPendingConfirm = true
    const mayOv = (await (await app.request('/api/v1/family/overview?month=2026-05', { headers: authB })).json()) as {
      overview: { isEffectiveInTargetMonth: boolean; familyEstimatedSurplusCents: number | null };
    };
    expect(mayOv.overview.isEffectiveInTargetMonth).toBe(false);
    expect(mayOv.overview.familyEstimatedSurplusCents).toBeNull();

    const junPendingOvRes = await app.request('/api/v1/family/overview?month=2026-06', { headers: authB });
    const junPendingText = await junPendingOvRes.text();
    // STRICT PRIVACY ISOLATION: Partner B must NEVER see A's card name, private note, or unshared wish!
    expect(junPendingText).not.toContain('林先生私密招行金卡_SECRET_A');
    expect(junPendingText).not.toContain('林先生_PRIVATE_SECRET_NOTE');
    expect(junPendingText).not.toContain('惊喜求婚戒指_UNSHARED_WISH');

    const junPendingOv = JSON.parse(junPendingText) as {
      overview: { rentPendingConfirm: boolean; familyEstimatedSurplusCents: number | null };
    };
    expect(junPendingOv.overview.rentPendingConfirm).toBe(true);
    expect(junPendingOv.overview.familyEstimatedSurplusCents).toBeNull();

    // Confirm joint rent ¥4,000 -> replaces both A & B's ¥2,500 personal rent!
    // Each member essential = 36% of ¥10k = ¥3,600 (non-rent = ¥1,100); total expense = 60.5% = ¥6,050 (non-rent = ¥3,550)
    // Family essential = ¥1,100 * 2 + ¥4,000 = ¥6,200 (620,000); Family expense = ¥3,550 * 2 + ¥4,000 = ¥11,100 (1,110,000); Surplus = ¥20,000 - ¥11,100 = ¥8,900 (890,000)
    await app.request('/api/v1/family/settings', {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({ jointRentBudgetCents: 400_000 }),
    });
    const junConfirmedOv = (await (await app.request('/api/v1/family/overview?month=2026-06', { headers: authA })).json()) as {
      overview: {
        rentPendingConfirm: boolean;
        familyEssentialBaselineCents: number;
        familyEstimatedExpenseCents: number;
        familyEstimatedSurplusCents: number;
      };
    };
    expect(junConfirmedOv.overview.rentPendingConfirm).toBe(false);
    expect(junConfirmedOv.overview.familyEssentialBaselineCents).toBe(620_000);
    expect(junConfirmedOv.overview.familyEstimatedExpenseCents).toBe(1_110_000);
    expect(junConfirmedOv.overview.familyEstimatedSurplusCents).toBe(890_000);

    // 4) User A pays joint rent bill ¥4,000 -> A's balance: ¥17,500 -> ¥13,500
    const jBillRes = await app.request('/api/v1/family/transactions', {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        idempotencyKey: 's206_joint_rent_4000',
        amountCents: 400_000,
        categoryCode: 'housing',
        subCategoryName: '房租',
        occurredOn: '2026-06-05',
        payerAccountId: cardAId,
        title: '6月合租房租',
      }),
    });
    expect(jBillRes.status).toBe(201);
    const jBill = (await jBillRes.json()) as { id: string };

    // Unilateral delete of joint bill via /transactions/:id must be blocked (403)
    const unilatDel = await app.request(`/api/v1/transactions/${jBill.id}`, {
      method: 'DELETE',
      headers: authA,
    });
    expect(unilatDel.status).toBe(403);

    // User B initiates ¥2,000 internal transfer -> pending_confirm, balances unchanged before A confirms
    const tfRes = await app.request('/api/v1/family/transfers', {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({
        idempotencyKey: 's206_tf_b_to_a_2000',
        fromAccountId: cardBId,
        amountCents: 200_000,
        occurredOn: '2026-06-06',
        relatedJointTxId: jBill.id,
        note: '6月房租分摊一半',
      }),
    });
    expect(tfRes.status).toBe(201);
    const tf = (await tfRes.json()) as { id: string };

    const consoleAPending = (await (await app.request('/api/v1/console?month=2026-06', { headers: authA })).json()) as {
      totalSavingsCents: number;
      familyContext: { pendingIncomingTransferCount: number };
    };
    expect(consoleAPending.totalSavingsCents).toBe(1_350_000); // ¥20,000 - ¥2,500 May - ¥4,000 joint = ¥13,500
    expect(consoleAPending.familyContext.pendingIncomingTransferCount).toBe(1);

    // User B cannot self-confirm recipient's transfer (403)
    const selfConf = await app.request(`/api/v1/family/transfers/${tf.id}/confirm`, {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({ toAccountId: cardBId }),
    });
    expect(selfConf.status).toBe(403);

    // User A confirms receipt to cardA -> A becomes ¥15,500, B becomes ¥15,500, A's regular income stays ¥0!
    const confRes = await app.request(`/api/v1/family/transfers/${tf.id}/confirm`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ toAccountId: cardAId }),
    });
    expect(confRes.status).toBe(200);

    const accAAfter = (await (await app.request('/api/v1/accounts', { headers: authA })).json()) as { totalSavingsCents: number };
    const accBAfter = (await (await app.request('/api/v1/accounts', { headers: authB })).json()) as { totalSavingsCents: number };
    expect(accAAfter.totalSavingsCents).toBe(1_550_000);
    expect(accBAfter.totalSavingsCents).toBe(1_550_000);

    const sumAJun = (await (await app.request('/api/v1/finance/summary?month=2026-06', { headers: authA })).json()) as {
      incomeSummary: { monthCashflowIncomeCents: number };
    };
    expect(sumAJun.incomeSummary.monthCashflowIncomeCents).toBe(0);

    // 5) Change request dual approval: A requests update on joint bill -> A self-approve 403 -> B approves 200
    const crRes = await app.request('/api/v1/family/change-requests', {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        targetType: 'joint_transaction',
        targetId: jBill.id,
        action: 'update',
        proposedPatch: { title: '6月合租房租（含物业）' },
        reason: '补充物业说明',
      }),
    });
    expect(crRes.status).toBe(201);
    const cr = (await crRes.json()) as { id: string };

    const selfRev = await app.request(`/api/v1/family/change-requests/${cr.id}/review`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(selfRev.status).toBe(403);

    const partnerRev = await app.request(`/api/v1/family/change-requests/${cr.id}/review`, {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(partnerRev.status).toBe(200);

    // 6) Exit voids pending transfers & change requests, archives read-only, and re-joining same pair restores original familyId!
    await app.request('/api/v1/family/transfers', {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({
        idempotencyKey: 's207_pending_before_leave',
        fromAccountId: cardBId,
        amountCents: 10_000,
        occurredOn: '2026-06-15',
      }),
    });
    await app.request('/api/v1/family/change-requests', {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({
        targetType: 'joint_transaction',
        targetId: jBill.id,
        action: 'delete',
        reason: '离开前未审批请求',
      }),
    });

    const leaveRes = await app.request('/api/v1/family/leave', {
      method: 'POST',
      headers: authB,
    });
    expect(leaveRes.status).toBe(200);
    const leaveJson = (await leaveRes.json()) as {
      archivedFamilyId: string;
      voidedTransfers: number;
      voidedChangeRequests: number;
    };
    expect(leaveJson.archivedFamilyId).toBe(createdFam.familyId);
    expect(leaveJson.voidedTransfers).toBe(1);
    expect(leaveJson.voidedChangeRequests).toBe(1);

    // Overview now shows activeSpace: null and archivedSpaces containing readOnly historical joint bill
    const afterLeaveOv = (await (await app.request('/api/v1/family/overview?month=2026-06', { headers: authA })).json()) as {
      activeSpace: unknown;
      archivedSpaces: Array<{ id: string; readOnly: boolean; jointTransactions: Array<{ id: string }> }>;
    };
    expect(afterLeaveOv.activeSpace).toBeNull();
    expect(afterLeaveOv.archivedSpaces[0]?.id).toBe(createdFam.familyId);
    expect(afterLeaveOv.archivedSpaces[0]?.readOnly).toBe(true);
    expect(afterLeaveOv.archivedSpaces[0]?.jointTransactions[0]?.id).toBe(jBill.id);

    // Re-forming family between the SAME pair (A invites, B joins) automatically restores original familyId!
    const reInvite = (await (
      await app.request('/api/v1/family/create', {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ name: '重新组家', effectiveMonth: '2026-07' }),
      })
    ).json()) as { inviteCode: string };

    const reJoin = await app.request('/api/v1/family/join', {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({ inviteCode: reInvite.inviteCode }),
    });
    expect(reJoin.status).toBe(200);
    const reJoinJson = (await reJoin.json()) as { familyId: string; restoredFromArchive: boolean };
    expect(reJoinJson.restoredFromArchive).toBe(true);
    expect(reJoinJson.familyId).toBe(createdFam.familyId);
  });

  it('S2-08: enforces 7-day natural date hard gate on Liberty AI reviews, freezes budget snapshots across regenerations, and isolates partner private data', async () => {
    const session = await loginMp('oWxStage2_AiReview_08');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ netSalaryCents: 1_200_000, salaryEffectiveMonth: '2026-01' }),
    });
    await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ year: 2026, currentMonth: '2026-01', overwriteHistory: false }),
    });
    const acc = (await (
      await app.request('/api/v1/accounts', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ name: '日常卡', accountType: 'debit_card', initialBalanceCents: 3_000_000 }),
      })
    ).json()) as { id: string };

    // Record expenses on only 4 distinct natural days in 2026-09 (even with multiple entries on day 1)
    for (const [idx, day] of ['01', '01', '02', '03', '04'].entries()) {
      await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          idempotencyKey: `s208_sep_${idx}`,
          direction: 'expense',
          amountCents: 3500,
          categoryCode: 'dining',
          subCategoryName: '日常用餐',
          occurredOn: `2026-09-${day}`,
          accountId: acc.id,
          title: `9月第${idx + 1}笔午餐`,
        }),
      });
    }

    // 1) 4 natural days < 7-day gate -> gatePassed = false & trend judgment blocked
    const blockedGen = await app.request('/api/v1/ai/reviews/generate', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        reviewMonth: '2026-09',
        authorizedScopes: ['finance'],
        question: '帮我看下9月消费趋势',
      }),
    });
    expect(blockedGen.status).toBe(201);
    const blockedBody = (await blockedGen.json()) as {
      versionNo: number;
      gate: { gatePassed: boolean; recordedDaysByScope: { finance: number } };
      reportPayload: { scopeAnalyses: Array<{ gateBlocked: boolean; conclusion: string }> };
    };
    expect(blockedBody.versionNo).toBe(1);
    expect(blockedBody.gate.gatePassed).toBe(false);
    expect(blockedBody.gate.recordedDaysByScope.finance).toBe(4);
    expect(blockedBody.reportPayload.scopeAnalyses[0]?.gateBlocked).toBe(true);
    expect(blockedBody.reportPayload.scopeAnalyses[0]?.conclusion).toContain('记录不足（本月仅记录 4 天');

    // 2) Add 3 more distinct natural days (05, 06, 07 -> total 7 days) and regenerate -> v2 passes gate with frozen snapshot
    for (const day of ['05', '06', '07']) {
      await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          idempotencyKey: `s208_sep_extra_${day}`,
          direction: 'expense',
          amountCents: 4200,
          categoryCode: 'transport',
          subCategoryName: '公共交通',
          occurredOn: `2026-09-${day}`,
          accountId: acc.id,
          title: `9月${day}日通勤`,
        }),
      });
    }

    const v2Gen = await app.request('/api/v1/ai/reviews/generate', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        reviewMonth: '2026-09',
        authorizedScopes: ['finance'],
      }),
    });
    expect(v2Gen.status).toBe(201);
    const v2Body = (await v2Gen.json()) as {
      id: string;
      versionNo: number;
      gate: { gatePassed: boolean };
      budgetSnapshot: { buckets: Array<{ code: string; ratioBp: number }> };
      actionDrafts: Array<{ title: string }>;
    };
    expect(v2Body.versionNo).toBe(2);
    expect(v2Body.gate.gatePassed).toBe(true);
    expect(v2Body.budgetSnapshot.buckets.find((b) => b.code === 'essential')?.ratioBp).toBe(3600);

    // 3) Modify 2026-09 monthly budget ratio (essential 36% -> 40%) -> v2 frozen snapshot must remain 3600 bp!
    await app.request('/api/v1/profile/monthly-budget', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        yearMonth: '2026-09',
        buckets: [
          { code: 'essential', ratioBp: 4000 },
          { code: 'flexible', ratioBp: 1300 },
          { code: 'protection', ratioBp: 400 },
          { code: 'growth', ratioBp: 350 },
          { code: 'savings', ratioBp: 3950 },
        ],
      }),
    });

    const listBeforeV3 = (await (await app.request('/api/v1/ai/reviews?month=2026-09', { headers: auth })).json()) as {
      versions: Array<{ versionNo: number; budgetSnapshot: { buckets: Array<{ code: string; ratioBp: number }> } }>;
    };
    const v2Stored = listBeforeV3.versions.find((v) => v.versionNo === 2)!;
    expect(v2Stored.budgetSnapshot.buckets.find((b) => b.code === 'essential')?.ratioBp).toBe(3600);

    // Regenerating v3 captures the new 4000 bp snapshot while keeping v2 at 3600 bp
    const v3Gen = (await (
      await app.request('/api/v1/ai/reviews/generate', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ reviewMonth: '2026-09', authorizedScopes: ['finance'] }),
      })
    ).json()) as { versionNo: number; budgetSnapshot: { buckets: Array<{ code: string; ratioBp: number }> } };
    expect(v3Gen.versionNo).toBe(3);
    expect(v3Gen.budgetSnapshot.buckets.find((b) => b.code === 'essential')?.ratioBp).toBe(4000);

    // Adopt draft & verify Stage 2 voice entry modules + Admin reviews summary privacy
    const adoptRes = await app.request(`/api/v1/ai/reviews/${v2Body.id}/adopt-draft`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        draftIndex: 0,
        title: v2Body.actionDrafts[0]?.title ?? '下月复核预算配比',
      }),
    });
    expect(adoptRes.status).toBe(200);

    const simVoiceRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        transcript: '假设未来5年我月薪涨到18000元，中间空窗3个月',
        entryModule: 'simulator',
      }),
    });
    expect(simVoiceRes.status).toBe(200);
    const simVoiceJson = (await simVoiceRes.json()) as {
      cards: Array<{ recordType: string; stage2Draft?: { simulatorYears?: number; simulatorUnemployedMonths?: number } }>;
    };
    expect(simVoiceJson.cards[0]?.recordType).toBe('simulator_draft');
    expect(simVoiceJson.cards[0]?.stage2Draft?.simulatorYears).toBe(5);
    expect(simVoiceJson.cards[0]?.stage2Draft?.simulatorUnemployedMonths).toBe(3);

    const adminHeader = await loginAdmin();
    const adminAiSumRes = await app.request('/api/admin/v1/ai/reviews-summary', { headers: adminHeader });
    expect(adminAiSumRes.status).toBe(200);
    const adminAiSumText = await adminAiSumRes.text();
    expect(adminAiSumText).not.toContain('1200000'); // Never leak user salary/budget snapshot to Admin
    const adminAiSumJson = JSON.parse(adminAiSumText) as {
      metrics: { totalReviews: number; gateBlockedCount: number; regeneratedCount: number };
    };
    expect(adminAiSumJson.metrics.totalReviews).toBeGreaterThanOrEqual(3);
    expect(adminAiSumJson.metrics.gateBlockedCount).toBeGreaterThanOrEqual(1);
    expect(adminAiSumJson.metrics.regeneratedCount).toBeGreaterThanOrEqual(2);
  });
});
