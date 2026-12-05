import { randomUUID } from 'node:crypto';
import {
  DEFAULT_BUDGET_BUCKETS,
  computeBucketNetExpenseCents,
  computeBudgetAllocation,
  computeRunway,
  evaluateProactiveAlerts,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode, ProactiveAlertCandidate, TransactionKind } from '@liberty/shared';
import type { DbAdapter } from '../db/client';
import { getLumpSumCalibrationState, loadAccountsWithBalance, toIsoDate } from './ledger-helpers';

export function getWeChatSubscriptionTemplates() {
  return {
    finance: process.env.WECHAT_SUB_TEMPLATE_FINANCE?.trim() || '',
    reminder: process.env.WECHAT_SUB_TEMPLATE_REMINDER?.trim() || '',
  };
}

async function fetchWeChatAccessToken(): Promise<string | null> {
  const appId = process.env.WECHAT_MINIAPP_APP_ID?.trim();
  const secret = process.env.WECHAT_MINIAPP_APP_SECRET?.trim();
  if (!appId || !secret) return null;
  try {
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(secret)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token?: string };
    return json.access_token ?? null;
  } catch {
    return null;
  }
}

export async function dispatchWeChatOrInAppDelivery(params: {
  db: DbAdapter;
  notificationId: string;
  userId: string;
  openid: string;
  wechatSubEnabled: boolean;
  candidate: ProactiveAlertCandidate;
}): Promise<{ channel: 'in_app' | 'wechat_subscribe'; status: 'sent' | 'failed' }> {
  const { db, notificationId, userId, openid, wechatSubEnabled, candidate } = params;
  const templates = getWeChatSubscriptionTemplates();
  const templateId = candidate.category === 'finance_alert' ? templates.finance : templates.reminder;

  if (!wechatSubEnabled || !templateId) {
    await db.exec(
      `INSERT INTO public.message_delivery_logs
        (id, notification_id, user_id, channel, template_id, status, error_message, sent_at)
       VALUES ($1, $2, $3, 'in_app', $4, 'sent', $5, now())`,
      [
        `mdl_${randomUUID().slice(0, 12)}`,
        notificationId,
        userId,
        templateId || null,
        wechatSubEnabled && !templateId ? '未配置微信订阅消息模板 ID，已优雅降级为站内通知' : null,
      ]
    );
    return { channel: 'in_app', status: 'sent' };
  }

  const accessToken = await fetchWeChatAccessToken();
  if (!accessToken) {
    await db.exec(
      `INSERT INTO public.message_delivery_logs
        (id, notification_id, user_id, channel, template_id, status, error_message, sent_at)
       VALUES ($1, $2, $3, 'in_app', $4, 'sent', '未配置微信服务端密钥或离线环境，已自动降级为站内通知', now())`,
      [`mdl_${randomUUID().slice(0, 12)}`, notificationId, userId, templateId]
    );
    return { channel: 'in_app', status: 'sent' };
  }

  try {
    const resp = await fetch(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          touser: openid,
          template_id: templateId,
          page: candidate.targetRoute.replace(/^\//, ''),
          data: {
            thing1: { value: candidate.title.slice(0, 20) },
            thing2: { value: candidate.summary.slice(0, 20) },
          },
        }),
        signal: AbortSignal.timeout(6000),
      }
    );
    const body = (await resp.json().catch(() => ({}))) as { errcode?: number; errmsg?: string };
    const ok = resp.ok && (!body.errcode || body.errcode === 0);

    await db.exec(
      `INSERT INTO public.message_delivery_logs
        (id, notification_id, user_id, channel, template_id, status, error_message, sent_at)
       VALUES ($1, $2, $3, 'wechat_subscribe', $4, $5, $6, CASE WHEN $5 = 'sent' THEN now() ELSE NULL END)`,
      [
        `mdl_${randomUUID().slice(0, 12)}`,
        notificationId,
        userId,
        templateId,
        ok ? 'sent' : 'failed',
        ok ? null : `${body.errcode ?? resp.status}: ${body.errmsg ?? 'subscribe send failed'}`,
      ]
    );
    return { channel: 'wechat_subscribe', status: ok ? 'sent' : 'failed' };
  } catch (err) {
    await db.exec(
      `INSERT INTO public.message_delivery_logs
        (id, notification_id, user_id, channel, template_id, status, error_message)
       VALUES ($1, $2, $3, 'wechat_subscribe', $4, 'failed', $5)`,
      [
        `mdl_${randomUUID().slice(0, 12)}`,
        notificationId,
        userId,
        templateId,
        err instanceof Error ? err.message : 'network error',
      ]
    );
    return { channel: 'wechat_subscribe', status: 'failed' };
  }
}

export async function syncUserProactiveAlerts(
  db: DbAdapter,
  params: { userId: string; ledgerId: string; openid: string; today?: string }
): Promise<{ createdCount: number; revokedCount: number }> {
  const today = params.today ?? new Date().toISOString().slice(0, 10);
  const yearMonth = today.slice(0, 7);
  const year = today.slice(0, 4);

  const [
    sysRows,
    settingRows,
    accounts,
    profiles,
    salaries,
    monthBudgets,
    subs,
    yearTxs,
    lumpState,
    famRows,
    anns,
    existingNotifs,
  ] = await Promise.all([
    db.query<{ renewal_advance_days: number }>(
      "SELECT renewal_advance_days FROM public.system_params WHERE id = 'global' LIMIT 1"
    ),
    db.query<{
      renewal_advance_days: number;
      runway_warn_months: number | string;
      wechat_sub_enabled: boolean;
    }>('SELECT * FROM public.user_alert_settings WHERE user_id = $1', [params.userId]),
    loadAccountsWithBalance(db, params.ledgerId),
    db.query<{ confirmed_necessary_cost_cents: number | null }>(
      'SELECT confirmed_necessary_cost_cents FROM public.user_profiles WHERE user_id = $1',
      [params.userId]
    ),
    db.query<{ effective_month: string; net_salary_cents: number }>(
      'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
      [params.userId]
    ),
    db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
      'SELECT bucket_code, ratio_bp FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
      [params.ledgerId, yearMonth]
    ),
    db.query<{
      id: string;
      name: string;
      amount_cents: number;
      cycle: 'monthly' | 'quarterly' | 'yearly';
      category_code: string;
      status: 'active' | 'cancelled';
      next_renewal_date: string | null;
    }>('SELECT * FROM public.subscriptions WHERE ledger_id = $1', [params.ledgerId]),
    db.query<{
      bucket_code: string;
      budget_month: string;
      direction: 'income' | 'expense' | 'self_transfer';
      tx_kind: string | null;
      amount_cents: number;
      converted_expense_cents: number | null;
    }>('SELECT bucket_code, budget_month, direction, tx_kind, amount_cents, converted_expense_cents FROM public.transactions WHERE ledger_id = $1 AND budget_month LIKE $2', [
      params.ledgerId,
      `${year}-%`,
    ]),
    getLumpSumCalibrationState(db, params.ledgerId, yearMonth),
    db.query<{
      pending_transfers: number | string;
      pending_approvals: number | string;
    }>(
      `SELECT
         (SELECT count(*)::int FROM public.family_internal_transfers ft
          WHERE ft.family_id = fs.id AND ft.to_user_id = $1 AND ft.status = 'pending_confirm') AS pending_transfers,
         (SELECT count(*)::int FROM public.family_change_requests fc
          WHERE fc.family_id = fs.id AND fc.requested_by <> $1 AND fc.status = 'pending') AS pending_approvals
       FROM public.family_members fm
       JOIN public.family_spaces fs ON fs.id = fm.family_id
       WHERE fm.user_id = $1 AND fm.status = 'active' AND fs.status = 'active'
       LIMIT 1`,
      [params.userId]
    ),
    db.query<{ id: string; title: string; announcement_type: string }>(
      "SELECT id, title, announcement_type FROM public.system_announcements WHERE status = 'active' ORDER BY created_at DESC LIMIT 5"
    ),
    db.query<{ id: string; dedupe_key: string; source_ref_id: string | null; status: string }>(
      'SELECT id, dedupe_key, source_ref_id, status FROM public.user_notifications WHERE user_id = $1',
      [params.userId]
    ),
  ]);

  const defaultAdvanceDays = Number(sysRows[0]?.renewal_advance_days ?? 3);
  const renewalAdvanceDays = Number(settingRows[0]?.renewal_advance_days ?? defaultAdvanceDays);
  const runwayWarnMonths = Number(settingRows[0]?.runway_warn_months ?? 3.0);
  const wechatSubEnabled = Boolean(settingRows[0]?.wechat_sub_enabled);

  const salaryCents = resolveEffectiveSalaryCents(
    yearMonth,
    salaries.map((s) => ({
      effectiveMonth: s.effective_month.trim(),
      netSalaryCents: Number(s.net_salary_cents),
    }))
  );
  const bucketRatios =
    monthBudgets.length === 5
      ? monthBudgets.map((b) => ({ code: b.bucket_code, ratioBp: Number(b.ratio_bp) }))
      : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));
  const alloc = salaryCents !== null ? computeBudgetAllocation(salaryCents, bucketRatios) : null;

  const essentialMonthlyCents =
    alloc?.buckets.find((b) => b.code === 'essential')?.monthlyAmountCents ?? null;
  const confirmedNecessary =
    profiles[0]?.confirmed_necessary_cost_cents !== null &&
    profiles[0]?.confirmed_necessary_cost_cents !== undefined
      ? Number(profiles[0].confirmed_necessary_cost_cents)
      : null;

  const runway = computeRunway({
    accounts,
    periodicNecessaryItems: subs
      .filter((s) => s.status === 'active' && ['housing', 'insurance', 'dining', 'transport'].includes(s.category_code))
      .map((s) => ({ amountCents: Number(s.amount_cents), cycle: s.cycle })),
    confirmedMonthlyNecessaryCents: confirmedNecessary,
    essentialMonthlyBudgetCents: essentialMonthlyCents,
  });

  const bucketInputs = (alloc?.buckets ?? []).map((b) => {
    const monthRows = yearTxs
      .filter((t) => t.bucket_code === b.code && t.budget_month === yearMonth)
      .map((t) => ({
        direction: t.direction,
        txKind: (t.tx_kind as TransactionKind) || 'regular',
        amountCents: Number(t.amount_cents),
        convertedExpenseCents: Number(t.converted_expense_cents ?? 0),
      }));
    const fullYearRows = yearTxs
      .filter((t) => t.bucket_code === b.code)
      .map((t) => ({
        direction: t.direction,
        txKind: (t.tx_kind as TransactionKind) || 'regular',
        amountCents: Number(t.amount_cents),
        convertedExpenseCents: Number(t.converted_expense_cents ?? 0),
      }));
    return {
      code: b.code,
      name: b.name,
      monthSpentCents: computeBucketNetExpenseCents(monthRows),
      monthBudgetCents: b.monthlyAmountCents,
      yearCumulativeSpentCents: computeBucketNetExpenseCents(fullYearRows),
      yearRolloverBudgetCents: b.annualRolloverCents,
    };
  });

  const existingActiveSubAlertRefs = existingNotifs
    .filter((n) => n.status === 'active' && n.dedupe_key.startsWith('sub_renew:'))
    .map((n) => ({
      notificationId: n.id,
      sourceRefId: n.source_ref_id,
      dedupeKey: n.dedupe_key,
    }));

  const evalRes = evaluateProactiveAlerts({
    userId: params.userId,
    ledgerId: params.ledgerId,
    today,
    yearMonth,
    renewalAdvanceDays,
    runwayWarnMonths,
    runwayMonths: runway.runwayMonths,
    lumpSumPendingCalibration: lumpState.lumpSumCalibrationPending,
    pendingFamilyTransferCount: Number(famRows[0]?.pending_transfers ?? 0),
    pendingFamilyApprovalCount: Number(famRows[0]?.pending_approvals ?? 0),
    subscriptions: subs.map((s) => ({
      id: s.id,
      name: s.name,
      amountCents: Number(s.amount_cents),
      status: s.status,
      nextRenewalDate: s.next_renewal_date ? toIsoDate(s.next_renewal_date) : null,
    })),
    existingActiveSubAlertRefs,
    buckets: bucketInputs,
  });

  // Also append active system announcements as idempotent system_notice cards
  for (const ann of anns) {
    evalRes.candidates.push({
      category: 'system_notice',
      title: ann.title,
      summary: '来自 LIBERTY 系统管理后台的生效通知公告。',
      metricLabel: '系统公告',
      targetRoute: '/pages/console/index',
      dedupeKey: `sys_ann:${params.userId}:${ann.id}`,
      sourceRefId: ann.id,
    });
  }

  let revokedCount = 0;
  for (const revId of evalRes.revokeNotificationIds) {
    await db.exec("UPDATE public.user_notifications SET status = 'cancelled' WHERE id = $1 AND user_id = $2", [
      revId,
      params.userId,
    ]);
    await db.exec(
      "UPDATE public.message_delivery_logs SET status = 'cancelled' WHERE notification_id = $1 AND status = 'pending'",
      [revId]
    );
    revokedCount += 1;
  }

  const existingKeys = new Set(existingNotifs.map((n) => n.dedupe_key));
  let createdCount = 0;

  for (const cand of evalRes.candidates) {
    if (existingKeys.has(cand.dedupeKey)) continue;
    existingKeys.add(cand.dedupeKey);

    const notifId = `ntf_${randomUUID().slice(0, 12)}`;
    await db.exec(
      `INSERT INTO public.user_notifications
        (id, user_id, category, title, summary, metric_label, target_route, dedupe_key, source_ref_id, status, is_read, trigger_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', FALSE, now())
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        notifId,
        params.userId,
        cand.category,
        cand.title,
        cand.summary,
        cand.metricLabel,
        cand.targetRoute,
        cand.dedupeKey,
        cand.sourceRefId,
      ]
    );

    const checkInserted = await db.query<{ id: string }>(
      'SELECT id FROM public.user_notifications WHERE id = $1',
      [notifId]
    );
    if (checkInserted[0]) {
      createdCount += 1;
      await dispatchWeChatOrInAppDelivery({
        db,
        notificationId: notifId,
        userId: params.userId,
        openid: params.openid,
        wechatSubEnabled,
        candidate: cand,
      });
    }
  }

  return { createdCount, revokedCount };
}

export async function runGlobalAlertScan(
  db: DbAdapter,
  today?: string
): Promise<{ scannedUsers: number; createdAlerts: number; revokedAlerts: number }> {
  const users = await db.query<{ user_id: string; openid: string; ledger_id: string }>(
    `SELECT u.id AS user_id, u.wechat_openid AS openid, l.id AS ledger_id
     FROM public.master_users u
     JOIN public.ledgers l ON l.owner_user_id = u.id AND l.type = 'personal_default'
     WHERE u.status = 'active'`
  );

  let createdAlerts = 0;
  let revokedAlerts = 0;
  for (const u of users) {
    const r = await syncUserProactiveAlerts(db, {
      userId: u.user_id,
      ledgerId: u.ledger_id,
      openid: u.openid,
      today,
    });
    createdAlerts += r.createdCount;
    revokedAlerts += r.revokedCount;
  }

  return { scannedUsers: users.length, createdAlerts, revokedAlerts };
}

export async function retryFailedDeliveries(
  db: DbAdapter
): Promise<{ scannedCount: number; recoveredCount: number; stillFailedCount: number }> {
  const failedRows = await db.query<{
    id: string;
    notification_id: string | null;
    user_id: string;
    template_id: string | null;
    retry_count: number;
  }>("SELECT id, notification_id, user_id, template_id, retry_count FROM public.message_delivery_logs WHERE status = 'failed' ORDER BY created_at ASC LIMIT 50");

  if (failedRows.length === 0) {
    return { scannedCount: 0, recoveredCount: 0, stillFailedCount: 0 };
  }

  const token = await fetchWeChatAccessToken();
  let recoveredCount = 0;
  let stillFailedCount = 0;

  for (const row of failedRows) {
    if (!token) {
      // Graceful in-app fallback compensation when WeChat API credentials are not active
      await db.exec(
        "UPDATE public.message_delivery_logs SET channel = 'in_app', status = 'sent', retry_count = retry_count + 1, error_message = '补偿巡检：微信凭据未启用，已降级确认为站内通知可达', sent_at = now() WHERE id = $1",
        [row.id]
      );
      recoveredCount += 1;
      continue;
    }

    await db.exec(
      'UPDATE public.message_delivery_logs SET retry_count = retry_count + 1 WHERE id = $1',
      [row.id]
    );
    stillFailedCount += 1;
  }

  return {
    scannedCount: failedRows.length,
    recoveredCount,
    stillFailedCount,
  };
}
