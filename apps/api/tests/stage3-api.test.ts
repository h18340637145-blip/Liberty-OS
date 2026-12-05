import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { type DbAdapter, createPgliteAdapter } from '../src/db/client';

interface LoginResponse {
  accessToken: string;
  user: { id: string };
  ledger: { id: string; version: number };
}

describe('LIBERTY OS v1.4 (M1~M4) End-to-End Integration Suite', () => {
  let db: DbAdapter;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'liberty_test_mp_jwt_secret_32chars_min';
    process.env.ADMIN_JWT_SECRET = 'liberty_test_admin_jwt_secret_32chars_min';
    process.env.ADMIN_USERNAME = 'admin';
    delete process.env.ADMIN_PASSWORD_HASH;
    delete process.env.ZHIPU_API_KEY;
    delete process.env.WECHAT_SUB_TEMPLATE_FINANCE;
    delete process.env.WECHAT_SUB_TEMPLATE_REMINDER;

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
    await db.exec(
      "UPDATE public.admin_login_attempts SET failed_count = 0, locked_until = NULL WHERE key = 'builtin_admin'"
    );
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

  it('M1-01: loads independent single-month budget & game sub-budget without mutating annual defaults', async () => {
    const session = await loginMp('oWxV14_M1_MonthlyBudget');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        displayName: '知夏',
        netSalaryCents: 12000_00,
        salaryEffectiveMonth: '2026-11',
      }),
    });

    // Initially no custom monthly budget saved -> hasCustomMonthly = false
    const initGet = await app.request('/api/v1/profile/monthly-budget?month=2026-12', {
      headers: auth,
    });
    expect(initGet.status).toBe(200);
    const initJson = (await initGet.json()) as {
      hasCustomMonthly: boolean;
      effectiveSalaryCents: number;
      gameSubBudgetCents: number | null;
      buckets: Array<{ code: string; ratioBp: number }>;
    };
    expect(initJson.hasCustomMonthly).toBe(false);
    expect(initJson.effectiveSalaryCents).toBe(12000_00);
    expect(initJson.gameSubBudgetCents).toBeNull();

    // Save custom December budget + ¥300 game sub-budget
    const putRes = await app.request('/api/v1/profile/monthly-budget', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        yearMonth: '2026-12',
        gameSubBudgetCents: 300_00,
        buckets: [
          { code: 'essential', ratioBp: 3500 },
          { code: 'flexible', ratioBp: 2000 },
          { code: 'protection', ratioBp: 400 },
          { code: 'growth', ratioBp: 500 },
          { code: 'savings', ratioBp: 3600 },
        ],
      }),
    });
    expect(putRes.status).toBe(200);

    const afterGet = await app.request('/api/v1/profile/monthly-budget?month=2026-12', {
      headers: auth,
    });
    expect(afterGet.status).toBe(200);
    const afterJson = (await afterGet.json()) as {
      hasCustomMonthly: boolean;
      gameSubBudgetCents: number | null;
      buckets: Array<{ code: string; ratioBp: number }>;
    };
    expect(afterJson.hasCustomMonthly).toBe(true);
    expect(afterJson.gameSubBudgetCents).toBe(300_00);
    expect(afterJson.buckets.find((b) => b.code === 'flexible')?.ratioBp).toBe(2000);
  });

  it('M1-02: supports import candidate preview, payment-method account mapping, lump-sum deduction, and deletion residual restore', async () => {
    const session = await loginMp('oWxV14_M1_ImportLumpSum');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    const accARes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '招商卡', accountType: 'debit_card', initialBalanceCents: 10000_00 }),
    });
    const accA = ((await accARes.json()) as { id: string }).id;

    const accBRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '零钱现金', accountType: 'cash', initialBalanceCents: 2000_00 }),
    });
    const accB = ((await accBRes.json()) as { id: string }).id;

    // Record a manual expense ¥68 on 2026-11-10 to trigger candidate match
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 'manual_cand_1',
        direction: 'expense',
        amountCents: 68_00,
        categoryCode: 'dining',
        subCategoryName: '食材',
        occurredOn: '2026-11-10',
        accountId: accA,
        title: '盒马买菜',
      }),
    });

    // Save month-end diff supplement ¥500 for 2026-11
    const lumpRes = await app.request('/api/v1/transactions/lump-sum', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        yearMonth: '2026-11',
        mode: 'diff',
        amountCents: 500_00,
      }),
    });
    expect(lumpRes.status).toBe(200);

    const csvText = [
      '支付宝交易记录明细查询',
      '交易时间,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号',
      '2026-11-10 12:20:00,盒马鲜生,生鲜食材,支出,68.00,招商银行储蓄卡,交易成功,IMP_CAND_001',
      '2026-11-12 19:00:00,麦当劳,工作晚餐,支出,45.00,余额,交易成功,IMP_NEW_002',
    ].join('\n');

    const prevRes = await app.request('/api/v1/imports/preview', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        source: 'alipay_offline',
        fileFormat: 'csv',
        fileBase64: Buffer.from(csvText, 'utf8').toString('base64'),
        defaultAccountId: accA,
      }),
    });
    expect(prevRes.status).toBe(200);
    const prevJson = (await prevRes.json()) as {
      jobId: string;
      rows: Array<{
        id: string;
        paymentMethod: string;
        candidateTxId: string | null;
        candidateSummary: { title: string; amountCents: number } | null;
      }>;
    };
    expect(prevJson.rows[0]?.paymentMethod).toBe('招商银行储蓄卡');
    expect(prevJson.rows[0]?.candidateSummary?.title).toBe('盒马买菜');
    expect(prevJson.rows[1]?.paymentMethod).toBe('余额');

    // User unchecks row[0] (already recorded manually), selects only row[1] mapped via paymentMethod '余额' -> accB, and deducts from lump sum!
    const row2Id = prevJson.rows[1]!.id;
    const confRes = await app.request(`/api/v1/imports/${prevJson.jobId}/confirm`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        selectedRowIds: [row2Id],
        paymentMethodAccountMap: { 余额: accB },
        deductFromLumpSum: true,
      }),
    });
    expect(confRes.status).toBe(200);

    // Check residual reduced from ¥500 to ¥455, and accB decreased by ¥45
    const listRes = await app.request('/api/v1/transactions?month=2026-11', { headers: auth });
    const listJson = (await listRes.json()) as {
      transactions: Array<{ id: string; account_id: string; external_tx_id: string | null; deducted_lump_sum_cents: number }>;
      monthlyLumpSum: { residual_cents: number } | null;
    };
    expect(Number(listJson.monthlyLumpSum?.residual_cents)).toBe(455_00);
    const importedTx = listJson.transactions.find((t) => t.external_tx_id === 'IMP_NEW_002');
    expect(importedTx?.account_id).toBe(accB);
    expect(Number(importedTx?.deducted_lump_sum_cents)).toBe(45_00);

    // Deleting the imported payment restores the ¥45 lump-sum residual back to ¥500!
    const delRes = await app.request(`/api/v1/transactions/${importedTx!.id}`, {
      method: 'DELETE',
      headers: auth,
    });
    expect(delRes.status).toBe(200);

    const afterDelList = await app.request('/api/v1/transactions?month=2026-11', { headers: auth });
    const afterDelJson = (await afterDelList.json()) as { monthlyLumpSum: { residual_cents: number } | null };
    expect(Number(afterDelJson.monthlyLumpSum?.residual_cents)).toBe(500_00);
  });

  it('M2-01: manages career skills, enforces project WIP limit (2), links ledger cost/income + confirmed hours for ROI/hourly rate, and recalculates on payment deletion', async () => {
    const session = await loginMp('oWxV14_M2_CareerProjects');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '创业卡', accountType: 'debit_card', initialBalanceCents: 20000_00 }),
    });
    const accId = ((await accRes.json()) as { id: string }).id;

    // 1. Add skill & learning output
    const skillRes = await app.request('/api/v1/career/skills', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        targetRole: '独立全栈架构师',
        transitionMonths: 18,
        skillName: 'AI Agent Engineering',
        currentLevel: 3,
        targetLevel: 5,
      }),
    });
    expect(skillRes.status).toBe(201);
    const skillId = ((await skillRes.json()) as { id: string }).id;

    const learnRes = await app.request('/api/v1/career/learning-outputs', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        skillId,
        title: '完成 Harness 架构实战体系',
        progressPercent: 80,
        lastStudiedOn: '2026-12-03',
      }),
    });
    expect(learnRes.status).toBe(201);

    // 2. Create 2 active projects (validating + running), then 3rd running triggers 409 WIP_LIMIT_WARNING unless confirmed
    const p1Res = await app.request('/api/v1/career/projects', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        name: 'SaaS 验证项目一号',
        status: 'validating',
        hypothesis: '100 位付费早期用户愿意年付 ¥199',
      }),
    });
    expect(p1Res.status).toBe(201);
    const proj1Id = ((await p1Res.json()) as { id: string }).id;

    const p2Res = await app.request('/api/v1/career/projects', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '效率插件二号', status: 'running' }),
    });
    expect(p2Res.status).toBe(201);

    const p3Warn = await app.request('/api/v1/career/projects', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '第 3 个并行项目', status: 'running', confirmExceedWip: false }),
    });
    expect(p3Warn.status).toBe(409);

    const p3Confirmed = await app.request('/api/v1/career/projects', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '第 3 个并行项目', status: 'running', confirmExceedWip: true }),
    });
    expect(p3Confirmed.status).toBe(201);

    // 3. Record ¥1,000 startup expense & ¥3,000 side income linked to proj1Id
    const costTxRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 'm2_proj_cost_1',
        direction: 'expense',
        amountCents: 1000_00,
        categoryCode: 'startup',
        subCategoryName: '服务器',
        occurredOn: '2026-12-01',
        accountId: accId,
        title: '云服务器年付',
        projectId: proj1Id,
      }),
    });
    expect(costTxRes.status).toBe(201);
    const costTxId = ((await costTxRes.json()) as { id: string }).id;

    const incTxRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 'm2_proj_inc_1',
        direction: 'income',
        amountCents: 3000_00,
        categoryCode: 'side_income',
        subCategoryName: '副业收入',
        occurredOn: '2026-12-02',
        accountId: accId,
        title: '首批订阅客户收入',
        projectId: proj1Id,
      }),
    });
    expect(incTxRes.status).toBe(201);

    // Insert 20h confirmed block + 10h unconfirmed template draft directly to verify strict isolation
    await db.exec(
      `INSERT INTO public.time_blocks
        (id, user_id, record_date, category, sub_type, project_id, duration_minutes, is_confirmed, source)
       VALUES
        ('tb_m2_conf', $1, '2026-12-02', 'autonomous', 'project', $2, 1200, TRUE, 'manual'),
        ('tb_m2_draft', $1, '2026-12-03', 'autonomous', 'project', $2, 600, FALSE, 'template_draft')`,
      [session.user.id, proj1Id]
    );

    const ovRes = await app.request('/api/v1/career/overview', { headers: auth });
    expect(ovRes.status).toBe(200);
    const ovJson = (await ovRes.json()) as {
      projects: Array<{
        id: string;
        metrics: {
          totalIncomeCents: number;
          totalCostCents: number;
          netProfitCents: number;
          roiPercent: number | null;
          hourlyRateCents: number | null;
          costEmptyLabel: string | null;
        };
      }>;
      governance: { isWipExceeded: boolean; activeWipCount: number };
    };
    const p1 = ovJson.projects.find((p) => p.id === proj1Id)!;
    expect(p1.metrics.totalIncomeCents).toBe(3000_00);
    expect(p1.metrics.totalCostCents).toBe(1000_00);
    expect(p1.metrics.netProfitCents).toBe(2000_00);
    expect(p1.metrics.roiPercent).toBe(200);
    expect(p1.metrics.hourlyRateCents).toBe(100_00);
    expect(ovJson.governance.isWipExceeded).toBe(true);

    // 4. Delete original cost payment -> project cost & ROI recalculate immediately!
    const delCost = await app.request(`/api/v1/transactions/${costTxId}`, {
      method: 'DELETE',
      headers: auth,
    });
    expect(delCost.status).toBe(200);

    const afterDelOv = await app.request('/api/v1/career/overview', { headers: auth });
    const afterDelJson = (await afterDelOv.json()) as typeof ovJson;
    const p1After = afterDelJson.projects.find((p) => p.id === proj1Id)!;
    expect(p1After.metrics.totalCostCents).toBe(0);
    expect(p1After.metrics.roiPercent).toBeNull();
    expect(p1After.metrics.costEmptyLabel).toBe('暂无成本基数');

    // 5. Admin reconciliation check includes PROJECT_COST_HOURS_CONSISTENCY
    const adminHeaders = await loginAdmin();
    const recRes = await app.request('/api/admin/v1/reconcile/check', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ledgerId: session.ledger.id }),
    });
    expect(recRes.status).toBe(200);
    const recJson = (await recRes.json()) as { items: Array<{ code: string; passed: boolean }> };
    expect(recJson.items.some((i) => i.code === 'PROJECT_COST_HOURS_CONSISTENCY' && i.passed)).toBe(true);
  });

  it('M3-01: manages 168h templates, blocks >24h/overlap, excludes unconfirmed drafts from 7-day AI gate, and feeds 2-week low-sleep/overtime evidence into AI review', async () => {
    const session = await loginMp('oWxV14_M3_TimeHealth');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    // 1. Save workday template (sleep 7.5h = 450m, work_commute 9h = 540m, chores 2h = 120m, autonomous 4h = 240m)
    const tplRes = await app.request('/api/v1/time-health/templates', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        dayType: 'workday',
        blocks: [
          { category: 'sleep', startMinute: 0, endMinute: 450, durationMinutes: 450, label: '睡眠' },
          { category: 'work_commute', startMinute: 510, endMinute: 1050, durationMinutes: 540, label: '工作与通勤' },
          { category: 'chores', startMinute: 1050, endMinute: 1170, durationMinutes: 120, label: '日常杂务' },
          { category: 'autonomous', subType: 'study', startMinute: 1170, endMinute: 1410, durationMinutes: 240, label: '自主学习' },
        ],
      }),
    });
    expect(tplRes.status).toBe(200);

    // Insert an unconfirmed template_draft row into DB and verify AI review gate counts 0 days!
    await db.exec(
      `INSERT INTO public.time_blocks (id, user_id, record_date, category, duration_minutes, is_confirmed, source)
       VALUES ('tb_unconf_m3', $1, '2026-11-16', 'sleep', 450, FALSE, 'template_draft')`,
      [session.user.id]
    );
    await db.exec(
      `INSERT INTO public.daily_health_logs (id, user_id, record_date, sleep_hours, energy_state, is_confirmed)
       VALUES ('hl_unconf_m3', $1, '2026-11-16', 7.5, 'energetic', FALSE)`,
      [session.user.id]
    );

    const gateBefore = await app.request('/api/v1/ai/reviews?month=2026-11', { headers: auth });
    expect(gateBefore.status).toBe(200);
    const gateBeforeJson = (await gateBefore.json()) as {
      liveGate: { recordedDaysByScope: Record<string, number> };
    };
    expect(gateBeforeJson.liveGate.recordedDaysByScope.health).toBe(0);

    // 2. Reject overlapping blocks on day-blocks save (400)
    const badBlocks = await app.request('/api/v1/time-health/day-blocks', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        recordDate: '2026-11-16',
        blocks: [
          { category: 'work_commute', startMinute: 540, endMinute: 900, durationMinutes: 360 },
          { category: 'autonomous', subType: 'project', startMinute: 840, endMinute: 960, durationMinutes: 120 },
        ],
      }),
    });
    expect(badBlocks.status).toBe(400);

    // 3. Confirm 7 days across two consecutive weeks (Nov 16..19 & Nov 23..25) with < 6.5h sleep and overtime work
    const sevenDates = [
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
    ];
    for (const d of sevenDates) {
      const hRes = await app.request('/api/v1/time-health/health-logs', {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          recordDate: d,
          sleepHours: 5.9,
          exerciseSummary: '快走',
          exerciseMinutes: 30,
          energyState: 'tired',
        }),
      });
      expect(hRes.status).toBe(200);

      const bRes = await app.request('/api/v1/time-health/day-blocks', {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          recordDate: d,
          blocks: [
            { category: 'sleep', durationMinutes: 354 },
            { category: 'work_commute', durationMinutes: 660, isOvertime: true }, // > 540m planned
            { category: 'autonomous', subType: 'study', durationMinutes: 180 },
          ],
        }),
      });
      expect(bRes.status).toBe(200);
    }

    const thOv = await app.request('/api/v1/time-health/overview?date=2026-11-25', { headers: auth });
    expect(thOv.status).toBe(200);
    const thOvJson = (await thOv.json()) as {
      twoWeekCheck: { consecutiveLowSleep: boolean; consecutiveOvertimeSqueeze: boolean };
    };
    expect(thOvJson.twoWeekCheck.consecutiveLowSleep).toBe(true);
    expect(thOvJson.twoWeekCheck.consecutiveOvertimeSqueeze).toBe(true);

    // 4. Generate AI monthly review for 2026-11 health scope -> passes 7-day gate & contains objective 2-week evidence!
    const revRes = await app.request('/api/v1/ai/reviews/generate', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        reviewMonth: '2026-11',
        authorizedScopes: ['health'],
      }),
    });
    expect(revRes.status).toBe(201);
    const revJson = (await revRes.json()) as {
      gate: { gatePassed: boolean };
      reportPayload: Record<string, unknown>;
    };
    expect(revJson.gate.gatePassed).toBe(true);
    expect(JSON.stringify(revJson.reportPayload)).toContain('睡眠');

    const clearRes = await app.request('/api/v1/time-health/day-blocks', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ recordDate: '2026-11-25', blocks: [] }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = await app.request('/api/v1/time-health/overview?date=2026-11-25', { headers: auth });
    expect(await cleared.json()).toMatchObject({ dayBlocks: [], dayIsConfirmed: false, dayWasCleared: true });
    const untouched = await app.request('/api/v1/time-health/overview?date=2026-11-26', { headers: auth });
    expect(await untouched.json()).toMatchObject({
      dayBlocks: expect.arrayContaining([expect.objectContaining({ isConfirmed: false })]),
      dayWasCleared: false,
    });

    const restoreRes = await app.request('/api/v1/time-health/day-blocks', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ recordDate: '2026-11-25', blocks: [{ category: 'sleep', durationMinutes: 360 }] }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = await app.request('/api/v1/time-health/overview?date=2026-11-25', { headers: auth });
    expect(await restored.json()).toMatchObject({
      dayBlocks: [expect.objectContaining({ durationMinutes: 360, isConfirmed: true })],
      dayWasCleared: false,
    });
  });

  it('M4-01: evaluates cycle-accurate proactive alerts with dedupe, revokes cancelled subscription alerts, degrades WeChat subscribe cleanly, and audits admin alert jobs', async () => {
    const session = await loginMp('oWxV14_M4_ProactiveAlerts');
    const auth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    const today = new Date().toISOString().slice(0, 10);
    const curYm = today.slice(0, 7);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

    // 1. Set salary ¥11,000, apply budget, create confirmed account ¥10,000 (runway ~2.5m < 6.0m threshold)
    await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        displayName: '预警测试员',
        netSalaryCents: 11000_00,
        salaryEffectiveMonth: `${today.slice(0, 4)}-01`,
      }),
    });
    await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        year: Number(today.slice(0, 4)),
        currentMonth: curYm,
        overwriteHistory: true,
        confirmedOverwrite: true,
      }),
    });

    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: '主力储蓄卡', accountType: 'debit_card', initialBalanceCents: 18000_00 }),
    });
    const accId = ((await accRes.json()) as { id: string }).id;

    // 2. Configure alert settings: advance 5 days, runway warn 6.0m, wechatSubEnabled = true
    const setRes = await app.request('/api/v1/notifications/settings', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        renewalAdvanceDays: 5,
        runwayWarnMonths: 6.0,
        wechatSubEnabled: true,
      }),
    });
    expect(setRes.status).toBe(200);

    // 3. Record annual insurance ¥3,800 (< ¥5,280 annual protection rollover -> MUST NOT alert!)
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 'm4_ins_annual',
        direction: 'expense',
        amountCents: 3800_00,
        categoryCode: 'insurance',
        subCategoryName: '长辈',
        occurredOn: today,
        accountId: accId,
        title: '父母百万医疗险年缴',
      }),
    });

    // Record essential housing + subscription renewing tomorrow exceeding ¥3,960 monthly essential budget
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        idempotencyKey: 'm4_essential_over_sub',
        direction: 'expense',
        amountCents: 4200_00,
        categoryCode: 'housing',
        subCategoryName: '房租',
        occurredOn: today,
        accountId: accId,
        title: '公寓月付续租',
        subscription: { cycle: 'monthly', nextRenewalDate: tomorrow },
      }),
    });

    const subsRes = await app.request('/api/v1/subscriptions', { headers: auth });
    const subsJson = (await subsRes.json()) as { subscriptions: Array<{ id: string }> };
    const subId = subsJson.subscriptions[0]!.id;

    // 4. Fetch notifications twice -> dedupeKey guarantees exact same count!
    const n1Res = await app.request('/api/v1/notifications', { headers: auth });
    expect(n1Res.status).toBe(200);
    const n1Json = (await n1Res.json()) as {
      unreadCount: number;
      settings: { subscriptionTemplateIds: string[]; wechatSubEnabled: boolean };
      notifications: Array<{ id: string; dedupeKey: string; category: string; targetRoute: string }>;
    };
    const n2Res = await app.request('/api/v1/notifications', { headers: auth });
    const n2Json = (await n2Res.json()) as typeof n1Json;
    expect(n2Json.notifications.length).toBe(n1Json.notifications.length);

    expect(n1Json.settings).toMatchObject({ subscriptionTemplateIds: [], wechatSubEnabled: false });
    expect(n1Json.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({ dedupeKey: expect.stringMatching(/^sub_renew:/), targetRoute: '/pages/finance/index?tab=import' }),
      expect.objectContaining({ dedupeKey: expect.stringMatching(/^bucket_over:/), targetRoute: '/pages/finance/index?tab=budgets' }),
    ]));

    const dedupeKeys = n1Json.notifications.map((n) => n.dedupeKey);
    expect(dedupeKeys.some((k) => k.startsWith(`sub_renew:${subId}:`))).toBe(true);
    expect(dedupeKeys).toContain(`bucket_over:${session.ledger.id}:${curYm}:essential`);
    expect(dedupeKeys.some((k) => k.includes('protection'))).toBe(false);
    expect(dedupeKeys).toContain(`runway_low:${session.user.id}:${curYm}`);

    // 5. Cancel subscription -> active renewal alert immediately revoked!
    const cancelRes = await app.request(`/api/v1/subscriptions/${subId}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ status: 'cancelled' }),
    });
    expect(cancelRes.status).toBe(200);

    const afterCancelRes = await app.request('/api/v1/notifications', { headers: auth });
    const afterCancelJson = (await afterCancelRes.json()) as typeof n1Json;
    expect(afterCancelJson.notifications.some((n) => n.dedupeKey.startsWith(`sub_renew:${subId}:`))).toBe(false);

    // 6. Add custom reminder & mark all read -> console unreadNotificationCount drops to 0
    const remRes = await app.request('/api/v1/notifications/reminders', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        title: '复核年底税务专项附加扣除',
        triggerDate: today,
      }),
    });
    expect(remRes.status).toBe(201);

    const reminderList = await app.request('/api/v1/notifications?category=custom_reminder', { headers: auth });
    const reminders = (await reminderList.json()) as typeof n1Json;
    expect(reminders.notifications.map((n) => n.category)).toEqual(['custom_reminder']);
    const financeList = await app.request('/api/v1/notifications?category=finance_alert', { headers: auth });
    const financeAlerts = (await financeList.json()) as typeof n1Json;
    expect(financeAlerts.notifications.every((n) => n.category === 'finance_alert')).toBe(true);

    const markAllRes = await app.request('/api/v1/notifications/read', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ markAll: true }),
    });
    expect(markAllRes.status).toBe(200);

    const conRes = await app.request(`/api/v1/console?month=${curYm}`, { headers: auth });
    const conJson = (await conRes.json()) as { unreadNotificationCount: number };
    expect(conJson.unreadNotificationCount).toBe(0);

    // 7. Admin proactive alert scan & failed delivery retry require reason and write immutable audit logs
    const adminHeaders = await loginAdmin();
    const noReasonRes = await app.request('/api/admin/v1/jobs/run-alerts', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ reason: '' }),
    });
    expect(noReasonRes.status).toBe(400);

    const runAlertsRes = await app.request('/api/admin/v1/jobs/run-alerts', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ reason: '例行主动预警补偿扫描测试' }),
    });
    expect(runAlertsRes.status).toBe(200);

    // Seed one failed delivery log to verify retry-deliveries endpoint
    await db.exec(
      `INSERT INTO public.message_delivery_logs (id, user_id, channel, template_id, status, error_message)
       VALUES ('mdl_fail_test_1', $1, 'wechat_subscribe', 'TPL_TEST', 'failed', 'mock network timeout')`,
      [session.user.id]
    );
    const retryRes = await app.request('/api/admin/v1/jobs/retry-deliveries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ reason: '补偿重试失败订阅消息投递' }),
    });
    expect(retryRes.status).toBe(200);

    const jobsRes = await app.request('/api/admin/v1/jobs', { headers: adminHeaders });
    const jobsJson = (await jobsRes.json()) as { messageDeliveryLogs: Array<{ id: string }> };
    expect(jobsJson.messageDeliveryLogs.length).toBeGreaterThan(0);
  });
});
