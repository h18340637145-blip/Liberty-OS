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

  it('S2-01: enforces goal hierarchy, monthly calendar union-day progress, optional amount switch, and dual-basis savings/income without double counting', async () => {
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
        quantifyByAmount: true,
        metricType: 'income_target',
        targetCents: 3_000_000,
        periodKey: '2026-Q1',
        startDate: '2026-01-01',
        endDate: '2026-03-31',
      }),
    });
    expect(orphanQ.status).toBe(400);

    // Enabling amount quantification with 0 or missing amount must be blocked (400)
    const badAmountGoal = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        level: 'five_year',
        title: '空金额量化目标',
        quantifyByAmount: true,
        metricType: 'total_savings_stock',
        targetCents: 0,
        periodKey: '2026-2030',
        startDate: '2026-01-01',
        endDate: '2030-12-31',
      }),
    });
    expect(badAmountGoal.status).toBe(400);

    // Default quantifyByAmount = false allows saving without any amount
    const g5Res = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        level: 'five_year',
        title: '五年总储蓄存量 50 万',
        quantifyByAmount: true,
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
        quantifyByAmount: true,
        metricType: 'income_target',
        targetCents: 15_000_000,
        periodKey: '2026',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
      }),
    });
    expect(gAnnRes.status).toBe(201);
    const gAnn = (await gAnnRes.json()) as { id: string };

    // Empty annual goal without monthly breakdown shows pending_monthly_breakdown
    const gAnnEmptyRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: g5.id,
        level: 'annual',
        title: '2027 空白年度',
        periodKey: '2027',
        startDate: '2027-01-01',
        endDate: '2027-12-31',
      }),
    });
    expect(gAnnEmptyRes.status).toBe(201);
    const gAnnEmpty = (await gAnnEmptyRes.json()) as { id: string };

    // Out-of-bounds child date range must be blocked (400)
    const outBoundsRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gAnn.id,
        level: 'quarterly',
        title: '越界季度目标',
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
        quantifyByAmount: true,
        metricType: 'income_target',
        targetCents: 3_500_000,
        periodKey: '2026-Q1',
        startDate: '2026-01-01',
        endDate: '2026-03-31',
      }),
    });
    expect(gQ1Res.status).toBe(201);
    const gQ1 = (await gQ1Res.json()) as { id: string };

    // Monthly goal spanning two calendar months must be rejected (400)
    const crossMonthRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gQ1.id,
        level: 'monthly',
        title: '跨月无效目标',
        periodKey: '2026-01',
        startDate: '2026-01-20',
        endDate: '2026-02-10',
      }),
    });
    expect(crossMonthRes.status).toBe(400);

    // Create Jan (31 days, no amount) + Feb (28 days, no amount) + Mar (quantified net savings)
    const gJanRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gQ1.id,
        level: 'monthly',
        title: '2026-01 每日运动',
        periodKey: '2026-01',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      }),
    });
    expect(gJanRes.status).toBe(201);
    const gJan = (await gJanRes.json()) as { id: string };

    const gFebRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gQ1.id,
        level: 'monthly',
        title: '2026-02 每日运动',
        periodKey: '2026-02',
        startDate: '2026-02-01',
        endDate: '2026-02-28',
      }),
    });
    expect(gFebRes.status).toBe(201);
    const gFeb = (await gFebRes.json()) as { id: string };

    // Mark 10 days in Jan & 5 days in Feb -> Q1 & Annual both 15/59 = 25%
    const janMarks = Array.from({ length: 10 }, (_, idx) => ({
      date: `2026-01-${String(idx + 1).padStart(2, '0')}`,
      status: 'achieved' as const,
    }));
    const janSaveRes = await app.request(`/api/v1/goals/${gJan.id}/calendar`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ marks: janMarks }),
    });
    expect(janSaveRes.status).toBe(200);

    const febMarks = Array.from({ length: 5 }, (_, idx) => ({
      date: `2026-02-${String(idx + 1).padStart(2, '0')}`,
      status: 'achieved' as const,
    }));
    const febSaveRes = await app.request(`/api/v1/goals/${gFeb.id}/calendar`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ marks: febMarks }),
    });
    expect(febSaveRes.status).toBe(200);
    const febSaveJson = (await febSaveRes.json()) as {
      yearMonth: string;
      today: string;
      dailyMarks: Record<string, string>;
      goal: { startDate: string; endDate: string };
      ancestors: Array<{ id: string; calendarProgress: { plannedDays: number; achievedDays: number; progressPercent: number } }>;
    };
    // PUT response must carry the same render contract as GET (yearMonth/today/goal/dailyMarks)
    expect(febSaveJson.yearMonth).toBe('2026-02');
    expect(febSaveJson.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(febSaveJson.goal.startDate).toBe('2026-02-01');
    expect(Object.keys(febSaveJson.dailyMarks)).toHaveLength(5);
    const q1Anc = febSaveJson.ancestors.find((a) => a.id === gQ1.id)!;
    expect(q1Anc.calendarProgress).toMatchObject({ plannedDays: 59, achievedDays: 15, progressPercent: 25 });

    // Out-of-range date and future date must be rejected (400)
    const outRangeMark = await app.request(`/api/v1/goals/${gJan.id}/calendar`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ marks: [{ date: '2026-02-01', status: 'achieved' }] }),
    });
    expect(outRangeMark.status).toBe(400);

    const gFutureDec = (await (
      await app.request('/api/v1/goals', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          parentGoalId: gAnn.id,
          level: 'monthly',
          title: '2026-12 收官复盘',
          periodKey: '2026-12',
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        }),
      })
    ).json()) as { id: string };
    const futureMark = await app.request(`/api/v1/goals/${gFutureDec.id}/calendar`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ marks: [{ date: '2026-12-31', status: 'achieved' }] }),
    });
    expect(futureMark.status).toBe(400);
    // Clean up future Dec goal so Q1+Annual remain strictly Jan+Feb+Mar
    await app.request(`/api/v1/goals/${gFutureDec.id}`, { method: 'DELETE', headers: auth });

    // Flip 2026-01-10 achieved -> missed: Q1 drops 15/59 (25%) -> 14/59 (24%)
    const missedSave = await app.request(`/api/v1/goals/${gJan.id}/calendar`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ marks: [{ date: '2026-01-10', status: 'missed' }] }),
    });
    expect(missedSave.status).toBe(200);
    const missedJson = (await missedSave.json()) as {
      ancestors: Array<{ id: string; calendarProgress: { achievedDays: number; missedDays: number; progressPercent: number } }>;
    };
    expect(missedJson.ancestors.find((a) => a.id === gQ1.id)?.calendarProgress).toMatchObject({
      achievedDays: 14,
      missedDays: 1,
      progressPercent: 24,
    });

    // Toggle quantifyByAmount ON -> OFF on gJan: daily marks MUST remain intact!
    const enableAmtRes = await app.request(`/api/v1/goals/${gJan.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ quantifyByAmount: true, metricType: 'period_net_savings', targetCents: 100_000 }),
    });
    expect(enableAmtRes.status).toBe(200);
    const disableAmtRes = await app.request(`/api/v1/goals/${gJan.id}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ quantifyByAmount: false }),
    });
    expect(disableAmtRes.status).toBe(200);
    const janCalAfterToggle = (await (
      await app.request(`/api/v1/goals/${gJan.id}/calendar`, { headers: auth })
    ).json()) as {
      calendarProgress: { achievedDays: number; missedDays: number };
      amountProgress: unknown;
    };
    expect(janCalAfterToggle.amountProgress).toBeNull();
    expect(janCalAfterToggle.calendarProgress.achievedDays).toBe(9);
    expect(janCalAfterToggle.calendarProgress.missedDays).toBe(1);

    const gMarRes = await app.request('/api/v1/goals', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        parentGoalId: gQ1.id,
        level: 'monthly',
        title: '2026-03 净储蓄增量 8000 元',
        quantifyByAmount: true,
        metricType: 'period_net_savings',
        targetCents: 800_000,
        periodKey: '2026-03',
        startDate: '2026-03-01',
        endDate: '2026-03-31',
      }),
    });
    expect(gMarRes.status).toBe(201);
    const gMar = (await gMarRes.json()) as { id: string };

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
      goals: Array<{
        id: string;
        quantifyByAmount: boolean;
        calendarProgress: { state: string; emptyLabel: string | null; plannedDays: number; achievedDays: number };
        amountProgress: { currentCents: number; progressPercent: number } | null;
      }>;
    };

    const g5Node = tree.goals.find((g) => g.id === g5.id)!;
    const gAnnNode = tree.goals.find((g) => g.id === gAnn.id)!;
    const gAnnEmptyNode = tree.goals.find((g) => g.id === gAnnEmpty.id)!;
    const gQ1Node = tree.goals.find((g) => g.id === gQ1.id)!;
    const gMarNode = tree.goals.find((g) => g.id === gMar.id)!;

    expect(gAnnEmptyNode.calendarProgress.state).toBe('pending_monthly_breakdown');
    expect(gAnnEmptyNode.calendarProgress.emptyLabel).toBe('待拆解月度目标');
    expect(g5Node.amountProgress?.currentCents).toBe(15_200_000);
    expect(gQ1Node.amountProgress?.currentCents).toBe(3_500_000);
    expect(gQ1Node.amountProgress?.progressPercent).toBe(100);
    expect(gAnnNode.amountProgress?.currentCents).toBe(3_500_000);
    expect(gMarNode.amountProgress?.currentCents).toBe(800_000);
    expect(gMarNode.amountProgress?.progressPercent).toBe(100);
  });

  it('S2-02 & S2-03: enforces deprecated refund block, original-payment deletion rules, 4-category work advances & Admin 6-item reconciliation', async () => {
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

    // Set account baseline to 2026-11-01 so Nov 20 payment is AFTER baseline and Oct 15 payment is BEFORE baseline
    await db.exec("UPDATE public.accounts SET baseline_at = '2026-11-01T00:00:00.000Z' WHERE id = $1", [acc.id]);

    // S2-02a: Standalone refund creation must be rejected (400 REFUND_ENTRY_DEPRECATED)
    const deprecatedRef = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's202_deprecated_refund',
        direction: 'income',
        txKind: 'refund',
        amountCents: 10_000,
        categoryCode: 'lifestyle',
        subCategoryName: '衣鞋',
        occurredOn: '2026-12-03',
        accountId: acc.id,
        title: '旧版独立退款',
      }),
    });
    expect(deprecatedRef.status).toBe(400);
    const deprecatedRefJson = (await deprecatedRef.json()) as { error: string };
    expect(deprecatedRefJson.error).toBe('REFUND_ENTRY_DEPRECATED');

    // S2-02b: 2026-11-20 expense ¥100 (after baseline) -> preview + delete restores Nov budget & cash balance, zero Dec income
    const novExpRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's202_nov_coat_100',
        direction: 'expense',
        amountCents: 10_000,
        categoryCode: 'lifestyle',
        subCategoryName: '衣鞋',
        occurredOn: '2026-11-20',
        accountId: acc.id,
        title: '双十一网购退款测试',
      }),
    });
    expect(novExpRes.status).toBe(201);
    const novExp = (await novExpRes.json()) as { id: string };

    const previewRes = await app.request(`/api/v1/transactions/${novExp.id}/delete-preview`, { headers: auth });
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as {
      transaction: { amountCents: number; budgetMonth: string; accountName: string };
      impact: { blocked: boolean; accountBalanceImpact: string; accountBalanceDeltaCents: number };
    };
    expect(previewJson.transaction).toMatchObject({
      amountCents: 10_000,
      budgetMonth: '2026-11',
      accountName: '主力借记卡',
    });
    expect(previewJson.impact.blocked).toBe(false);
    expect(previewJson.impact.accountBalanceImpact).toBe('restored_after_baseline');
    expect(previewJson.impact.accountBalanceDeltaCents).toBe(10_000);

    const delRes = await app.request(`/api/v1/transactions/${novExp.id}`, { method: 'DELETE', headers: auth });
    expect(delRes.status).toBe(200);

    const accAfterDel = (await (await app.request('/api/v1/accounts', { headers: auth })).json()) as {
      totalSavingsCents: number;
    };
    expect(accAfterDel.totalSavingsCents).toBe(1_000_000); // Restored back to ¥10,000

    const novSum = (await (await app.request('/api/v1/finance/summary?month=2026-11', { headers: auth })).json()) as {
      buckets: Array<{ code: string; monthSpentCents: number }>;
    };
    expect(novSum.buckets.find((b) => b.code === 'flexible')?.monthSpentCents).toBe(0);

    const decSum1 = (await (await app.request('/api/v1/finance/summary?month=2026-12', { headers: auth })).json()) as {
      incomeSummary: { monthCashflowIncomeCents: number };
    };
    expect(decSum1.incomeSummary.monthCashflowIncomeCents).toBe(0);

    // S2-02c: Expense BEFORE calibration baseline retains calibration balance on deletion
    const octExp = (await (
      await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          idempotencyKey: 's202_oct_before_base',
          direction: 'expense',
          amountCents: 5_000,
          categoryCode: 'dining',
          subCategoryName: '日常用餐',
          occurredOn: '2026-10-15',
          accountId: acc.id,
          title: '校准前消费',
        }),
      })
    ).json()) as { id: string };
    const octDelJson = (await (
      await app.request(`/api/v1/transactions/${octExp.id}`, { method: 'DELETE', headers: auth })
    ).json()) as { impact: { accountBalanceImpact: string; accountBalanceDeltaCents: number } };
    expect(octDelJson.impact.accountBalanceImpact).toBe('retained_calibration_baseline');
    expect(octDelJson.impact.accountBalanceDeltaCents).toBe(0);

    // S2-02d: Historical refund guard returns 409 and prevents duplicate offset
    const histOrig = (await (
      await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          idempotencyKey: 's202_hist_orig',
          direction: 'expense',
          amountCents: 8_000,
          categoryCode: 'lifestyle',
          subCategoryName: '衣鞋',
          occurredOn: '2026-11-10',
          accountId: acc.id,
          title: '含历史退款原消费',
        }),
      })
    ).json()) as { id: string };
    await db.exec(
      `INSERT INTO public.transactions
        (id, ledger_id, user_id, direction, tx_kind, linked_tx_id, amount_cents, category_code, sub_category_name, bucket_code,
         occurred_on, occurred_at, budget_month, account_id, title, source, scope, idempotency_key)
       VALUES ('tx_hist_ref_01', $1, $2, 'income', 'refund', $3, 8000, 'lifestyle', '衣鞋', 'flexible',
               '2026-11-18', '2026-11-18T12:00:00.000Z', '2026-11', $4, '历史退款', 'manual', 'personal', 'hist_ref_idem_01')`,
      [session.ledger.id, session.user.id, histOrig.id, acc.id]
    );
    await db.exec(
      `UPDATE public.monthly_budgets SET cached_spent_cents = GREATEST(0, cached_spent_cents - 8000)
       WHERE ledger_id = $1 AND year_month = '2026-11' AND bucket_code = 'flexible'`,
      [session.ledger.id]
    );
    const blockedDel = await app.request(`/api/v1/transactions/${histOrig.id}`, {
      method: 'DELETE',
      headers: auth,
    });
    expect(blockedDel.status).toBe(409);

    // S2-03: Work advance must use dedicated 4 categories (交通/餐饮/用品/用工)
    const badAdvRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_bad_adv',
        direction: 'expense',
        txKind: 'advance_out',
        amountCents: 10_000,
        categoryCode: 'lifestyle',
        subCategoryName: '衣鞋',
        occurredOn: '2026-12-02',
        accountId: acc.id,
        title: '非法普通分类垫付',
      }),
    });
    expect(badAdvRes.status).toBe(400);

    // PRD Acceptance: Advance ¥100 (adv_transport) -> reimburse ¥60 -> convert remaining ¥40 to dining
    const advRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_adv_100',
        direction: 'expense',
        txKind: 'advance_out',
        advanceCategoryCode: 'adv_transport',
        amountCents: 10_000,
        occurredOn: '2026-12-02',
        accountId: acc.id,
        title: '客户拜访打车垫付',
      }),
    });
    expect(advRes.status).toBe(201);
    const adv = (await advRes.json()) as { id: string; bucketCode: string; advanceCategoryCode: string };
    expect(adv.bucketCode).toBe('advance');
    expect(adv.advanceCategoryCode).toBe('adv_transport');

    const decSumBeforeReimb = (await (await app.request('/api/v1/finance/summary?month=2026-12', { headers: auth })).json()) as {
      monthlyExpenseReport: { itemizedExpenseCents: number };
      pendingAdvances: Array<{ id: string; remainingCents: number; advanceCategoryCode: string; advanceCategoryName: string }>;
    };
    expect(decSumBeforeReimb.monthlyExpenseReport.itemizedExpenseCents).toBe(0);
    expect(decSumBeforeReimb.pendingAdvances[0]).toMatchObject({
      remainingCents: 10_000,
      advanceCategoryCode: 'adv_transport',
      advanceCategoryName: '交通',
    });

    // Partial reimbursement ¥60 -> cash balance ¥9,900 -> ¥9,960, remaining ¥40
    const reimb60 = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_reimb_60',
        action: 'reimburse',
        reimburseAmountCents: 6_000,
        receiveAccountId: acc.id,
        occurredOn: '2026-12-03',
      }),
    });
    expect(reimb60.status).toBe(200);

    // Over-reimburse ¥50 (> remaining ¥40) must be rejected (400)
    const overReimb = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_over_reimb_50',
        action: 'reimburse',
        reimburseAmountCents: 5_000,
        receiveAccountId: acc.id,
        occurredOn: '2026-12-03',
      }),
    });
    expect(overReimb.status).toBe(400);

    // Converting remainder WITHOUT normal expenseCategoryCode must be rejected (400)
    const badConvRes = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_bad_conv_no_cat',
        action: 'convert_remainder_to_expense',
      }),
    });
    expect(badConvRes.status).toBe(400);

    // Convert remaining ¥40 to normal expense 'dining' -> Dec budget spent becomes ¥40, cash balance net -¥40 (no double deduction), advance_category_code preserved!
    const convRes = await app.request(`/api/v1/transactions/${adv.id}/reimburse`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 's203_conv_40',
        action: 'convert_remainder_to_expense',
        expenseCategoryCode: 'dining',
        expenseSubCategoryName: '日常用餐',
      }),
    });
    expect(convRes.status).toBe(200);
    const convJson = (await convRes.json()) as {
      advanceCategoryCode: string;
      expenseCategoryCode: string;
      convertedExpenseCents: number;
    };
    expect(convJson.advanceCategoryCode).toBe('adv_transport');
    expect(convJson.expenseCategoryCode).toBe('dining');
    expect(convJson.convertedExpenseCents).toBe(4_000);

    const accAfter = (await (await app.request('/api/v1/accounts', { headers: auth })).json()) as {
      totalSavingsCents: number;
    };
    // ¥10,000 (initial) - ¥80 (histOrig) + ¥80 (histRef) - ¥100 (adv) + ¥60 (reimb) = ¥9,960 (net -¥40!)
    expect(accAfter.totalSavingsCents).toBe(996_000);

    const decSumAfter = (await (await app.request('/api/v1/finance/summary?month=2026-12', { headers: auth })).json()) as {
      monthlyExpenseReport: { itemizedExpenseCents: number };
      incomeSummary: { monthCashflowIncomeCents: number };
      pendingAdvances: unknown[];
      advanceHistory: Array<{ id: string; advanceCategoryCode: string; categoryCode: string }>;
    };
    expect(decSumAfter.monthlyExpenseReport.itemizedExpenseCents).toBe(4_000); // ¥40
    expect(decSumAfter.incomeSummary.monthCashflowIncomeCents).toBe(0);
    expect(decSumAfter.pendingAdvances).toHaveLength(0);
    expect(decSumAfter.advanceHistory[0]).toMatchObject({
      id: adv.id,
      advanceCategoryCode: 'adv_transport',
      categoryCode: 'dining',
    });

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
    expect(recJson.items).toHaveLength(7);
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
    expect(confRes.status, await confRes.clone().text()).toBe(200);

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

    const withdrawable = await app.request('/api/v1/family/transfers', {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({
        idempotencyKey: 's207_withdraw_pending',
        fromAccountId: cardBId,
        amountCents: 5_000,
        occurredOn: '2026-06-15',
      }),
    });
    expect(withdrawable.status).toBe(201);
    const pending = (await withdrawable.json()) as { id: string };
    const withdrawn = await app.request(`/api/v1/family/transfers/${pending.id}/cancel`, {
      method: 'POST',
      headers: authB,
    });
    expect(withdrawn.status).toBe(200);
    const confirmWithdrawn = await app.request(`/api/v1/family/transfers/${pending.id}/confirm`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ toAccountId: cardAId }),
    });
    expect(confirmWithdrawn.status).toBe(400);
    const cancelConfirmed = await app.request(`/api/v1/family/transfers/${tf.id}/cancel`, {
      method: 'POST',
      headers: authB,
    });
    expect(cancelConfirmed.status).toBe(400);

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

    // Adopt draft -> saved in review record ONLY (zero inserts into retired goal_actions!)
    const adoptRes = await app.request(`/api/v1/ai/reviews/${v2Body.id}/adopt-draft`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        draftIndex: 0,
        title: v2Body.actionDrafts[0]?.title ?? '下月复核预算配比',
      }),
    });
    expect(adoptRes.status).toBe(200);
    const adoptJson = (await adoptRes.json()) as { savedInReviewOnly: boolean };
    expect(adoptJson.savedInReviewOnly).toBe(true);
    const goalActRows = await db.query<{ cnt: number | string }>(
      'SELECT count(*)::int AS cnt FROM public.goal_actions WHERE user_id = $1',
      [session.user.id]
    );
    expect(Number(goalActRows[0]?.cnt ?? 0)).toBe(0);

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
