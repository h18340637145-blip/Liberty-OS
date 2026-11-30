import iconv from 'iconv-lite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { type DbAdapter, createPgliteAdapter } from '../src/db/client';

interface LoginResponse {
  accessToken: string;
  user: { id: string };
  ledger: { id: string; version: number };
}

describe('LIBERTY OS Stage 1 API Integration Suite (C-01 ~ C-08)', () => {
  let db: DbAdapter;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'liberty_test_mp_jwt_secret_32chars_min';
    process.env.ADMIN_JWT_SECRET = 'liberty_test_admin_jwt_secret_32chars_min';
    process.env.ADMIN_USERNAME = 'admin';
    delete process.env.ADMIN_PASSWORD_HASH; // uses deterministic dev fallback 'liberty-admin-dev'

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

  it('handles concurrent WeChat first-login idempotently with a single personal_default ledger', async () => {
    const results = await Promise.all([
      loginMp('oWxConcurrent_001'),
      loginMp('oWxConcurrent_001'),
      loginMp('oWxConcurrent_001'),
    ]);

    const ledgerIds = new Set(results.map((r) => r.ledger.id));
    expect(ledgerIds.size).toBe(1);

    const rows = await db.query<{ cnt: number }>(
      "SELECT count(*)::int AS cnt FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default'",
      [results[0]!.user.id]
    );
    expect(Number(rows[0]?.cnt)).toBe(1);

    const bootRes = await app.request('/api/v1/config/bootstrap');
    expect(bootRes.status).toBe(200);
    const bootJson = (await bootRes.json()) as {
      configVersion: string;
      buckets: Array<{ code: string }>;
      categories: Array<{ code: string }>;
    };
    expect(bootJson.configVersion).toBe('v1.0');
    expect(bootJson.buckets).toHaveLength(5);
    expect(bootJson.categories.length).toBeGreaterThanOrEqual(11);
  });

  it('C-01 & C-02: enforces 5-bucket allocation/over-100% guard and isolates salary effective months on annual apply', async () => {
    const session = await loginMp('oWxUser_C01_C02');
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    // Jan-Jun salary ¥10,000
    const salJan = await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        displayName: '林测试',
        birthday: '1996-05-20',
        workStatus: '在职',
        roleTitle: '产品研发',
        netSalaryCents: 1_000_000,
        salaryEffectiveMonth: '2026-01',
        catSceneEnabled: true,
      }),
    });
    expect(salJan.status).toBe(200);

    // Seed Jan-Dec initial monthly budgets using default ratios (36/17/4/3.5/39.5%)
    const seedApply = await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        year: 2026,
        currentMonth: '2026-01',
        overwriteHistory: false,
      }),
    });
    expect(seedApply.status).toBe(200);

    // Over 100% ratio (>10000 bp) must be blocked
    const overRes = await app.request('/api/v1/profile/annual-budget', {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        year: 2026,
        buckets: [
          { code: 'essential', ratioBp: 4000 },
          { code: 'flexible', ratioBp: 2000 },
          { code: 'protection', ratioBp: 500 },
          { code: 'growth', ratioBp: 500 },
          { code: 'savings', ratioBp: 3500 },
        ],
      }),
    });
    expect(overRes.status).toBe(400);

    // July raise to ¥11,000
    await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        netSalaryCents: 1_100_000,
        salaryEffectiveMonth: '2026-07',
      }),
    });

    // Save default 36 / 17 / 4 / 3.5 / 39.5% and apply from 2026-07 onward (without overwriting Jan-Jun)
    const saveAnnual = await app.request('/api/v1/profile/annual-budget', {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        year: 2026,
        buckets: [
          { code: 'essential', ratioBp: 3600 },
          { code: 'flexible', ratioBp: 1700 },
          { code: 'protection', ratioBp: 400 },
          { code: 'growth', ratioBp: 350 },
          { code: 'savings', ratioBp: 3950 },
        ],
      }),
    });
    expect(saveAnnual.status).toBe(200);

    // Requesting overwriteHistory without confirmation returns confirmation gate
    const gateRes = await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        year: 2026,
        currentMonth: '2026-07',
        overwriteHistory: true,
        confirmedOverwrite: false,
      }),
    });
    const gateJson = (await gateRes.json()) as { requiresConfirmation: boolean; affectedMonths: string[] };
    expect(gateJson.requiresConfirmation).toBe(true);
    expect(gateJson.affectedMonths).toHaveLength(12);

    // Apply default (currentMonth 2026-07 & future only)
    const applyJul = await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        year: 2026,
        currentMonth: '2026-07',
        overwriteHistory: false,
      }),
    });
    expect(applyJul.status).toBe(200);

    // Verify March stays on ¥10,000 benchmark while July uses ¥11,000 benchmark (C-01 & C-02)
    const marSumRes = await app.request('/api/v1/finance/summary?month=2026-03', { headers: authHeader });
    const marSum = (await marSumRes.json()) as { effectiveSalaryCents: number };
    expect(marSum.effectiveSalaryCents).toBe(1_000_000);

    const julConsoleRes = await app.request('/api/v1/console?month=2026-07', { headers: authHeader });
    const julConsole = (await julConsoleRes.json()) as {
      salaryCents: number;
      estimatedExpenseCents: number;
      estimatedSurplusCents: number;
    };
    expect(julConsole.salaryCents).toBe(1_100_000);
    expect(julConsole.estimatedExpenseCents).toBe(665_500); // ¥6,655
    expect(julConsole.estimatedSurplusCents).toBe(434_500); // ¥4,345

    const julSumRes = await app.request('/api/v1/finance/summary?month=2026-07', { headers: authHeader });
    const julSum = (await julSumRes.json()) as {
      buckets: Array<{ code: string; monthlyAmountCents: number; annualRolloverCents: number }>;
    };
    const protBucket = julSum.buckets.find((b) => b.code === 'protection')!;
    expect(protBucket.monthlyAmountCents).toBe(44_000); // ¥440/mo
    expect(protBucket.annualRolloverCents).toBe(528_000); // ¥5,280/yr
  });

  it('C-03: excludes pending_initial accounts from savings until calibrated', async () => {
    const session = await loginMp('oWxUser_C03');
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    // CMB ¥15,000 + Cash ¥5,000 + ICBC pending_initial
    const cmbRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '招商银行储蓄卡', accountType: 'debit_card', initialBalanceCents: 1_500_000 }),
    });
    expect(cmbRes.status).toBe(201);

    await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '日常现金', accountType: 'cash', initialBalanceCents: 500_000 }),
    });

    const icbcRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '工商银行储蓄卡', accountType: 'debit_card', initialBalanceCents: null }),
    });
    const icbc = (await icbcRes.json()) as { id: string; pendingInitial: boolean };
    expect(icbc.pendingInitial).toBe(true);

    // Spend ¥320 on pending_initial ICBC card
    const txRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: 'c03_icbc_exp_320',
        direction: 'expense',
        amountCents: 32_000,
        categoryCode: 'dining',
        subCategoryName: '日常用餐',
        occurredOn: '2026-03-10',
        accountId: icbc.id,
        title: '聚餐消费',
      }),
    });
    expect(txRes.status).toBe(201);

    // Console shows ¥20,000 savings and 1 pending initial account
    const consoleBefore = await app.request('/api/v1/console?month=2026-03', { headers: authHeader });
    const beforeJson = (await consoleBefore.json()) as {
      totalSavingsCents: number;
      pendingInitialAccountCount: number;
    };
    expect(beforeJson.totalSavingsCents).toBe(2_000_000);
    expect(beforeJson.pendingInitialAccountCount).toBe(1);

    // Directly calibrate ICBC card to ¥2,000 at 2026-03-15 -> clears pending_initial, total savings becomes ¥22,000
    const calRes = await app.request(`/api/v1/accounts/${icbc.id}/calibrate`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        actualBalanceCents: 200_000,
        calibratedAt: '2026-03-15T23:59:59.000Z',
        note: '补齐工行真实余额',
      }),
    });
    expect(calRes.status).toBe(200);

    const consoleAfter = await app.request('/api/v1/console?month=2026-03', { headers: authHeader });
    const afterJson = (await consoleAfter.json()) as {
      totalSavingsCents: number;
      pendingInitialAccountCount: number;
    };
    expect(afterJson.totalSavingsCents).toBe(2_200_000);
    expect(afterJson.pendingInitialAccountCount).toBe(0);
  });

  it('C-04: reconciles monthly lump-sum, bank calibration, and pre-calibration meal deduction without double counting', async () => {
    const session = await loginMp('oWxUser_C04');
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    // Bank card opening balance ¥10,000
    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '主力储蓄卡', accountType: 'debit_card', initialBalanceCents: 1_000_000 }),
    });
    const acc = (await accRes.json()) as { id: string };

    // 2026-03-10 shoe ¥500
    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: 'c04_shoe_500',
        direction: 'expense',
        amountCents: 50_000,
        categoryCode: 'lifestyle',
        subCategoryName: '服饰鞋包',
        occurredOn: '2026-03-10',
        accountId: acc.id,
        title: '运动鞋',
      }),
    });

    // Month-end lump sum total ¥3,000
    const lumpRes = await app.request('/api/v1/transactions/lump-sum', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ yearMonth: '2026-03', inputTotalCents: 300_000 }),
    });
    expect(lumpRes.status).toBe(200);
    const lumpJson = (await lumpRes.json()) as { residualCents: number; reportTotalCents: number };
    expect(lumpJson.residualCents).toBe(250_000); // ¥2,500
    expect(lumpJson.reportTotalCents).toBe(300_000); // ¥3,000

    // Bank card balance before calibration is ¥9,500
    const accList1 = await app.request('/api/v1/accounts', { headers: authHeader });
    const accJson1 = (await accList1.json()) as { totalSavingsCents: number };
    expect(accJson1.totalSavingsCents).toBe(950_000);

    // Calibrate bank card at 2026-03-28 to actual balance ¥7,000
    const calRes = await app.request(`/api/v1/accounts/${acc.id}/calibrate`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        actualBalanceCents: 700_000,
        calibratedAt: '2026-03-28T23:59:59.000Z',
      }),
    });
    expect(calRes.status).toBe(200);

    // Backfill pre-calibration meal on 2026-03-15 of ¥100 with deductFromLumpSum: true
    const mealRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: 'c04_meal_100',
        direction: 'expense',
        amountCents: 10_000,
        categoryCode: 'dining',
        subCategoryName: '日常用餐',
        occurredOn: '2026-03-15',
        accountId: acc.id,
        title: '补记午餐',
        deductFromLumpSum: true,
      }),
    });
    expect(mealRes.status).toBe(201);

    // Verify: itemized = ¥600, lump-sum residual = ¥2,400, March report = ¥3,000, bank balance stays ¥7,000
    const summaryRes = await app.request('/api/v1/finance/summary?month=2026-03', { headers: authHeader });
    const summary = (await summaryRes.json()) as {
      monthlyExpenseReport: {
        itemizedExpenseCents: number;
        lumpSumResidualCents: number;
        reportTotalExpenseCents: number;
      };
    };
    expect(summary.monthlyExpenseReport.itemizedExpenseCents).toBe(60_000);
    expect(summary.monthlyExpenseReport.lumpSumResidualCents).toBe(240_000);
    expect(summary.monthlyExpenseReport.reportTotalExpenseCents).toBe(300_000);

    const accList2 = await app.request('/api/v1/accounts', { headers: authHeader });
    const accJson2 = (await accList2.json()) as { totalSavingsCents: number };
    expect(accJson2.totalSavingsCents).toBe(700_000);
  });

  it('C-05 & C-06: tracks Q1 bonus attribution, annual protection rollover (no false alarm), and 21.4m runway', async () => {
    const session = await loginMp('oWxUser_C05_C06');
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    // Set salary ¥11,000 + confirmed monthly necessary cost ¥4,200
    await app.request('/api/v1/profile', {
      method: 'PUT',
      headers: authHeader,
      body: JSON.stringify({
        netSalaryCents: 1_100_000,
        salaryEffectiveMonth: '2026-01',
        confirmedNecessaryCostCents: 420_000,
      }),
    });
    await app.request('/api/v1/profile/annual-budget/apply', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ year: 2026, currentMonth: '2026-01', overwriteHistory: false }),
    });

    // Reserve account starting at ¥89,200 -> +¥2,000 Q1 bonus - ¥1,200 annual medical insurance = ¥90,000 available reserve
    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '招商银行储备卡', accountType: 'debit_card', initialBalanceCents: 8_920_000 }),
    });
    const acc = (await accRes.json()) as { id: string };

    // C-05: 2026-04-15 receive Q1 bonus ¥2,000 attributed to '2026-Q1'
    const bonusRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: 'c05_q1_bonus',
        direction: 'income',
        amountCents: 200_000,
        categoryCode: 'bonus',
        subCategoryName: '季度奖',
        occurredOn: '2026-04-15',
        bonusPeriod: '2026-Q1',
        accountId: acc.id,
        title: '第一季度绩效奖',
      }),
    });
    expect(bonusRes.status).toBe(201);

    const aprSummaryRes = await app.request('/api/v1/finance/summary?month=2026-04', { headers: authHeader });
    const aprSummary = (await aprSummaryRes.json()) as {
      effectiveSalaryCents: number;
      incomeSummary: {
        monthCashflowIncomeCents: number;
        quarterlyBonusByPeriod: Record<string, number>;
        annualIncomeCents: number;
      };
    };
    expect(aprSummary.effectiveSalaryCents).toBe(1_100_000); // Regular monthly salary budget unchanged
    expect(aprSummary.incomeSummary.monthCashflowIncomeCents).toBe(200_000); // April cashflow +¥2,000
    expect(aprSummary.incomeSummary.quarterlyBonusByPeriod['2026-Q1']).toBe(200_000);
    expect(aprSummary.incomeSummary.annualIncomeCents).toBe(200_000);

    // C-06: 2026-11-10 pay annual medical insurance ¥1,200 with yearly subscription
    const insRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: 'c06_med_ins_1200',
        direction: 'expense',
        amountCents: 120_000,
        categoryCode: 'insurance',
        subCategoryName: '本人',
        occurredOn: '2026-11-10',
        accountId: acc.id,
        title: '百万医疗险年缴',
        subscription: { cycle: 'yearly', nextRenewalDate: '2027-11-10' },
      }),
    });
    expect(insRes.status).toBe(201);

    const novSummaryRes = await app.request('/api/v1/finance/summary?month=2026-11', { headers: authHeader });
    const novSummary = (await novSummaryRes.json()) as {
      buckets: Array<{
        code: string;
        monthSpentCents: number;
        annualRolloverCents: number;
        overspent: boolean;
      }>;
    };
    const protection = novSummary.buckets.find((b) => b.code === 'protection')!;
    expect(protection.monthSpentCents).toBe(120_000); // ¥1,200 in Nov
    expect(protection.annualRolloverCents).toBe(528_000); // ¥5,280 annual rollover
    expect(protection.overspent).toBe(false); // Must NOT trigger overspent false alarm

    const consoleRes = await app.request('/api/v1/console?month=2026-11', { headers: authHeader });
    const consoleJson = (await consoleRes.json()) as {
      totalSavingsCents: number;
      runway: {
        status: string;
        availableReserveCents: number;
        suggestedMonthlyNecessaryCents: number;
        runwayMonths: number;
      };
    };
    expect(consoleJson.totalSavingsCents).toBe(9_000_000); // ¥90,000
    expect(consoleJson.runway.status).toBe('ready');
    expect(consoleJson.runway.suggestedMonthlyNecessaryCents).toBe(10_000); // ¥1,200 / 12 = ¥100/mo amortized
    expect(consoleJson.runway.runwayMonths).toBe(21.4); // 90000 / 4200 = 21.4 months
  });

  it('supports offline WeChat/Alipay CSV (UTF-8 & GBK) import with duplicate guard, CSV export, and safe ledger reset', async () => {
    const session = await loginMp('oWxUser_Import_Reset');
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '微信零钱通关联卡', accountType: 'debit_card', initialBalanceCents: 300_000 }),
    });
    const acc = (await accRes.json()) as { id: string };

    // Build a GBK-encoded Alipay CSV with 2 valid rows + 1 closed status row
    const alipayCsvText = [
      '支付宝交易记录明细查询',
      '交易时间,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号',
      '2026-05-02 12:30:00,盒马鲜生,生鲜买菜,支出,86.50,招商银行储蓄卡,交易成功,ALI20260502001',
      '2026-05-03 08:15:00,上海地铁,地铁出行,支出,4.00,余额,交易成功,ALI20260503002',
      '2026-05-03 09:00:00,某店铺,取消订单,支出,99.00,余额,交易关闭,ALI20260503003',
    ].join('\r\n');
    const gbkBuf = iconv.encode(alipayCsvText, 'gbk');

    const preview1 = await app.request('/api/v1/imports/preview', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        source: 'alipay_offline',
        fileFormat: 'csv',
        fileBase64: gbkBuf.toString('base64'),
        defaultAccountId: acc.id,
      }),
    });
    expect(preview1.status).toBe(200);
    const p1Json = (await preview1.json()) as {
      jobId: string;
      detectedEncoding: string;
      summary: { total: number; ready: number; duplicate: number; skipped: number };
      rows: Array<{ id: string; rowStatus: string }>;
    };
    expect(p1Json.detectedEncoding).toBe('GBK');
    expect(p1Json.summary.ready).toBe(2);
    expect(p1Json.summary.skipped).toBe(1);

    const readyIds = p1Json.rows.filter((r) => r.rowStatus === 'ready').map((r) => r.id);
    const confirmRes = await app.request(`/api/v1/imports/${p1Json.jobId}/confirm`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ selectedRowIds: readyIds }),
    });
    expect(confirmRes.status).toBe(200);

    // Re-importing the exact same CSV detects external_tx_id duplicates
    const preview2 = await app.request('/api/v1/imports/preview', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        source: 'alipay_offline',
        fileFormat: 'csv',
        fileBase64: gbkBuf.toString('base64'),
        defaultAccountId: acc.id,
      }),
    });
    const p2Json = (await preview2.json()) as { summary: { duplicate: number } };
    expect(p2Json.summary.duplicate).toBe(2);

    // Export full personal CSV
    const csvRes = await app.request('/api/v1/transactions/export-csv', { headers: authHeader });
    expect(csvRes.status).toBe(200);
    const csvBody = await csvRes.text();
    expect(csvBody).toContain('盒马鲜生');

    // Insert a Stage 2 reserved family-scope record directly and verify personal reset preserves it
    await db.exec(
      `INSERT INTO public.transactions
        (id, ledger_id, user_id, direction, amount_cents, category_code, sub_category_name, bucket_code,
         occurred_on, occurred_at, budget_month, account_id, title, source, scope, idempotency_key)
       VALUES ('tx_family_reserved_1', $1, $2, 'expense', 20000, 'housing', '水电燃气', 'essential',
               '2026-05-04', '2026-05-04T12:00:00.000Z', '2026-05', $3, '家庭公共电费', 'manual', 'family', 'fam_idem_001')`,
      [session.ledger.id, session.user.id, acc.id]
    );

    const resetPreview = await app.request('/api/v1/ledger/reset-preview', { headers: authHeader });
    const rpJson = (await resetPreview.json()) as {
      privateTransactionsToClear: number;
      familyJointRecordsPreserved: number;
    };
    expect(rpJson.privateTransactionsToClear).toBe(2);
    expect(rpJson.familyJointRecordsPreserved).toBe(1);

    const resetRes = await app.request('/api/v1/ledger/reset', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        confirmToken: 'CONFIRM_RESET_PERSONAL_LEDGER',
        idempotencyKey: 'reset_001',
        clearBudgets: false,
      }),
    });
    expect(resetRes.status).toBe(200);

    const remaining = await db.query<{ id: string; scope: string }>(
      'SELECT id, scope FROM public.transactions WHERE ledger_id = $1',
      [session.ledger.id]
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.scope).toBe('family');
  });

  it('C-07: detects AI category conflict ("猫保险续费 380" -> insurance/猫) and degrades cleanly on 6s voice timeout with idempotent save', async () => {
    const session = await loginMp('oWxUser_C07');
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
    };

    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '日常卡', accountType: 'debit_card', initialBalanceCents: 200_000 }),
    });
    const acc = (await accRes.json()) as { id: string };

    // Conflict check: user selected 'cat' (就诊) for "猫保险续费 380" -> conflict suggesting 'insurance' / '猫'
    const clsRes = await app.request('/api/v1/ai/classify', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        title: '猫保险续费 380，手机号13812345678',
        selectedCategoryCode: 'cat',
        selectedSubCategory: '就诊',
      }),
    });
    expect(clsRes.status).toBe(200);
    const clsJson = (await clsRes.json()) as {
      status: string;
      suggestedCategoryCode: string;
      suggestedSubCategory: string;
    };
    expect(clsJson.status).toBe('conflict');
    expect(clsJson.suggestedCategoryCode).toBe('insurance');
    expect(clsJson.suggestedSubCategory).toBe('猫');

    // Simulate 6s voice timeout -> preserves sanitized transcript & returns degraded draft card
    const voiceTimeoutRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '午饭花了35元，手机号13900001111',
        entryModule: 'console',
        simulateTimeout: true,
      }),
    });
    expect(voiceTimeoutRes.status).toBe(200);
    const vtJson = (await voiceTimeoutRes.json()) as {
      sanitizedTranscript: string;
      degraded: boolean;
      cards: Array<{ cardId: string; isComplete: boolean }>;
    };
    expect(vtJson.degraded).toBe(true);
    expect(vtJson.sanitizedTranscript).not.toContain('13900001111');
    expect(vtJson.cards).toHaveLength(1);

    // Normal multi-card voice parse + idempotent lock save
    const voiceOkRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '午饭花了38元，地铁通勤4元',
        entryModule: 'finance',
      }),
    });
    const voJson = (await voiceOkRes.json()) as { cards: Array<{ cardId: string; amountCents: number }> };
    expect(voJson.cards).toHaveLength(2);

    const card0 = voJson.cards[0]!;
    const save1 = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: `voice_${card0.cardId}`,
        direction: 'expense',
        amountCents: card0.amountCents,
        categoryCode: 'dining',
        subCategoryName: '日常用餐',
        occurredOn: '2026-06-01',
        accountId: acc.id,
        title: '午饭',
        source: 'voice',
      }),
    });
    expect(save1.status).toBe(201);

    // Duplicate retry with same idempotencyKey must NOT write twice
    const save2 = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: `voice_${card0.cardId}`,
        direction: 'expense',
        amountCents: card0.amountCents,
        categoryCode: 'dining',
        subCategoryName: '日常用餐',
        occurredOn: '2026-06-01',
        accountId: acc.id,
        title: '午饭',
        source: 'voice',
      }),
    });
    expect(save2.status).toBe(200);
    const save2Json = (await save2.json()) as { idempotentHit: boolean };
    expect(save2Json.idempotentHit).toBe(true);
  });

  it('C-08: enforces dual-domain isolation, 5-attempt lockout, instant freeze kickout, controlled recalc, zero privacy leak, and immutable audit logs', async () => {
    const targetUser = await loginMp('oWxTarget_U10081');
    const mpHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${targetUser.accessToken}`,
    };

    // Create private account & private note to verify admin API NEVER leaks them
    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: mpHeader,
      body: JSON.stringify({ name: '私密工资卡', accountType: 'debit_card', initialBalanceCents: 666_600 }),
    });
    const acc = (await accRes.json()) as { id: string };

    await app.request('/api/v1/profile/monthly-budget', {
      method: 'PUT',
      headers: mpHeader,
      body: JSON.stringify({
        yearMonth: '2026-06',
        buckets: [
          { code: 'essential', ratioBp: 3600 },
          { code: 'flexible', ratioBp: 1700 },
          { code: 'protection', ratioBp: 400 },
          { code: 'growth', ratioBp: 350 },
          { code: 'savings', ratioBp: 3950 },
        ],
      }),
    });

    await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: mpHeader,
      body: JSON.stringify({
        idempotencyKey: 'c08_secret_tx',
        direction: 'expense',
        amountCents: 25_000,
        categoryCode: 'dining',
        subCategoryName: '日常用餐',
        occurredOn: '2026-06-12',
        accountId: acc.id,
        title: '绝密私人聚餐标题_DO_NOT_LEAK',
        note: '绝密私人备注_SECRET_NOTE_999',
      }),
    });

    // 1) C-end JWT accessing /api/admin/v1/users MUST be rejected with 401
    const crossDomainRes = await app.request('/api/admin/v1/users', { headers: mpHeader });
    expect(crossDomainRes.status).toBe(401);

    // 2) Built-in admin 5 wrong passwords -> 429 cooldown lock
    for (let i = 1; i <= 4; i++) {
      const wrong = await app.request('/api/admin/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: `wrong_pass_${i}` }),
      });
      expect(wrong.status).toBe(401);
    }
    const fifthWrong = await app.request('/api/admin/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong_pass_5' }),
    });
    expect(fifthWrong.status).toBe(429);

    // Clear lock in test DB to proceed with valid admin login
    await db.exec("UPDATE public.admin_login_attempts SET failed_count = 0, locked_until = NULL WHERE key = 'builtin_admin'");

    const adminLoginRes = await app.request('/api/admin/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'liberty-admin-dev' }),
    });
    expect(adminLoginRes.status).toBe(200);
    const adminLoginJson = (await adminLoginRes.json()) as { token: string };
    const adminHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminLoginJson.token}`,
    };

    // 3) Admin user list must mask OpenID and NEVER contain private titles, notes, or plaintext balances
    const usersRes = await app.request('/api/admin/v1/users', { headers: adminHeader });
    expect(usersRes.status).toBe(200);
    const usersRawText = await usersRes.text();
    expect(usersRawText).not.toContain('oWxTarget_U10081');
    expect(usersRawText).not.toContain('绝密私人聚餐标题_DO_NOT_LEAK');
    expect(usersRawText).not.toContain('绝密私人备注_SECRET_NOTE_999');
    expect(usersRawText).not.toContain('666600');

    // 4) Missing reason on high-risk endpoint -> 400
    const missingReasonRes = await app.request('/api/admin/v1/reconcile/recalculate', {
      method: 'POST',
      headers: adminHeader,
      body: JSON.stringify({ ledgerId: targetUser.ledger.id, reason: '' }),
    });
    expect(missingReasonRes.status).toBe(400);

    // 5) Simulate cached_spent_cents drift -> readonly check detects diff -> controlled recalculate fixes cache without mutating raw tx
    await db.exec(
      "UPDATE public.monthly_budgets SET cached_spent_cents = 999999 WHERE ledger_id = $1 AND year_month = '2026-06' AND bucket_code = 'essential'",
      [targetUser.ledger.id]
    );

    const checkBefore = await app.request('/api/admin/v1/reconcile/check', {
      method: 'POST',
      headers: adminHeader,
      body: JSON.stringify({ ledgerId: targetUser.ledger.id }),
    });
    const cbJson = (await checkBefore.json()) as { hasDiff: boolean };
    expect(cbJson.hasDiff).toBe(true);

    const recalcRes = await app.request('/api/admin/v1/reconcile/recalculate', {
      method: 'POST',
      headers: adminHeader,
      body: JSON.stringify({
        ledgerId: targetUser.ledger.id,
        reason: '工单 #INC-08 修复月度预算桶缓存偏差',
      }),
    });
    expect(recalcRes.status).toBe(200);

    const checkAfter = await app.request('/api/admin/v1/reconcile/check', {
      method: 'POST',
      headers: adminHeader,
      body: JSON.stringify({ ledgerId: targetUser.ledger.id }),
    });
    const caJson = (await checkAfter.json()) as { hasDiff: boolean };
    expect(caJson.hasDiff).toBe(false);

    // 6) Freeze target user -> existing C-end JWT immediately returns 401
    const freezeRes = await app.request(`/api/admin/v1/users/${targetUser.user.id}/freeze`, {
      method: 'POST',
      headers: adminHeader,
      body: JSON.stringify({ freeze: true, reason: '安全巡检异常冻结测试 #SEC-01' }),
    });
    expect(freezeRes.status).toBe(200);

    const kickedRes = await app.request('/api/v1/console', { headers: mpHeader });
    expect(kickedRes.status).toBe(401);

    // 7) Attempting to DELETE or UPDATE admin_audit_logs is blocked by PostgreSQL trigger
    await expect(db.exec('DELETE FROM public.admin_audit_logs')).rejects.toThrow(/ADMIN_AUDIT_LOGS_IMMUTABLE/);
    await expect(db.exec("UPDATE public.admin_audit_logs SET reason = 'tampered'")).rejects.toThrow(
      /ADMIN_AUDIT_LOGS_IMMUTABLE/
    );
  });
});
