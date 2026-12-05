import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  CreateCustomReminderSchema,
  MarkNotificationsReadSchema,
  UpdateAlertSettingsSchema,
} from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import {
  dispatchWeChatOrInAppDelivery,
  getWeChatSubscriptionTemplates,
  runGlobalAlertScan,
  syncUserProactiveAlerts,
} from '../../services/wechat-subscribe';

export const mpNotificationRoutes = new Hono<{ Variables: AppVariables }>();

mpNotificationRoutes.post('/notifications/cron-scan', async (c) => {
  const configuredSecret = process.env.CRON_TRIGGER_SECRET?.trim();
  const provided = c.req.header('x-cron-secret')?.trim() || '';
  if (!configuredSecret || provided !== configuredSecret) {
    return c.json({ error: 'FORBIDDEN_CRON', message: '定时任务调度密钥无效' }, 403);
  }
  const db = c.get('db');
  const res = await runGlobalAlertScan(db);
  await db.exec(
    `INSERT INTO public.cron_job_runs (id, job_code, job_name, cron_expr, scanned_count, affected_count, status)
     VALUES ($1, 'proactive_alert_scan', '三期主动预警与续费巡检扫描', '0 8 * * *', $2, $3, 'success')`,
    [`cron_${randomUUID().slice(0, 12)}`, res.scannedUsers, res.createdAlerts]
  );
  return c.json({ ok: true, ...res });
});

mpNotificationRoutes.get('/notifications', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const filter = c.req.query('category') ?? 'all';

  await syncUserProactiveAlerts(db, {
    userId: mp.userId,
    ledgerId: mp.ledgerId,
    openid: mp.openid,
  });

  const [settingsRows, sysRows, rows] = await Promise.all([
    db.query<{
      renewal_advance_days: number;
      runway_warn_months: number | string;
      wechat_sub_enabled: boolean;
    }>('SELECT * FROM public.user_alert_settings WHERE user_id = $1', [mp.userId]),
    db.query<{ renewal_advance_days: number }>(
      "SELECT renewal_advance_days FROM public.system_params WHERE id = 'global' LIMIT 1"
    ),
    db.query<{
      id: string;
      category: string;
      title: string;
      summary: string;
      metric_label: string | null;
      target_route: string | null;
      dedupe_key: string;
      is_read: boolean;
      trigger_at: string;
      created_at: string;
    }>(
      "SELECT id, category, title, summary, metric_label, target_route, dedupe_key, is_read, trigger_at, created_at FROM public.user_notifications WHERE user_id = $1 AND status = 'active' ORDER BY trigger_at DESC, created_at DESC LIMIT 100",
      [mp.userId]
    ),
  ]);

  const unreadCount = rows.filter((r) => !r.is_read).length;
  const filtered = rows.filter((r) => {
    if (filter === 'all') return true;
    if (filter === 'unread') return !r.is_read;
    return r.category === filter;
  });

  const setRow = settingsRows[0];
  const subscriptionTemplateIds = [...new Set(Object.values(getWeChatSubscriptionTemplates()).filter(Boolean))];
  return c.json({
    unreadCount,
    settings: {
      renewalAdvanceDays: Number(setRow?.renewal_advance_days ?? sysRows[0]?.renewal_advance_days ?? 3),
      runwayWarnMonths: Number(setRow?.runway_warn_months ?? 3.0),
      wechatSubEnabled: subscriptionTemplateIds.length > 0 && Boolean(setRow?.wechat_sub_enabled),
      subscriptionTemplateIds,
    },
    notifications: filtered.map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      summary: r.summary,
      metricLabel: r.metric_label ?? '',
      targetRoute: r.target_route ?? '/pages/console/index',
      dedupeKey: r.dedupe_key,
      isRead: Boolean(r.is_read),
      triggerAt: r.trigger_at,
    })),
  });
});

mpNotificationRoutes.put('/notifications/settings', zValidator('json', UpdateAlertSettingsSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const curRows = await db.query<{
    renewal_advance_days: number;
    runway_warn_months: number | string;
    wechat_sub_enabled: boolean;
  }>('SELECT * FROM public.user_alert_settings WHERE user_id = $1', [mp.userId]);
  const cur = curRows[0];

  const nextAdv = body.renewalAdvanceDays ?? Number(cur?.renewal_advance_days ?? 3);
  const nextRunway = body.runwayWarnMonths ?? Number(cur?.runway_warn_months ?? 3.0);
  const nextSub = body.wechatSubEnabled !== undefined ? body.wechatSubEnabled : Boolean(cur?.wechat_sub_enabled);

  await db.exec(
    `INSERT INTO public.user_alert_settings (user_id, renewal_advance_days, runway_warn_months, wechat_sub_enabled, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id)
     DO UPDATE SET renewal_advance_days = EXCLUDED.renewal_advance_days,
                   runway_warn_months = EXCLUDED.runway_warn_months,
                   wechat_sub_enabled = EXCLUDED.wechat_sub_enabled,
                   updated_at = now()`,
    [mp.userId, nextAdv, nextRunway, nextSub]
  );

  return c.json({
    ok: true,
    settings: {
      renewalAdvanceDays: nextAdv,
      runwayWarnMonths: nextRunway,
      wechatSubEnabled: nextSub,
    },
  });
});

mpNotificationRoutes.post('/notifications/reminders', zValidator('json', CreateCustomReminderSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const id = `ntf_${randomUUID().slice(0, 12)}`;
  const dedupeKey = `custom_rem:${mp.userId}:${body.triggerDate}:${body.title.trim().slice(0, 40)}`;
  const targetRoute = body.targetRoute || '/pages/console/index';

  await db.exec(
    `INSERT INTO public.user_notifications
      (id, user_id, category, title, summary, metric_label, target_route, dedupe_key, status, is_read, trigger_at)
     VALUES ($1, $2, 'custom_reminder', $3, $4, $5, $6, $7, 'active', FALSE, $8::timestamptz)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      id,
      mp.userId,
      body.title.trim(),
      body.summary.trim() || `计划触发日期：${body.triggerDate}`,
      body.triggerDate,
      targetRoute,
      dedupeKey,
      `${body.triggerDate}T09:00:00.000Z`,
    ]
  );

  const setRows = await db.query<{ wechat_sub_enabled: boolean }>(
    'SELECT wechat_sub_enabled FROM public.user_alert_settings WHERE user_id = $1',
    [mp.userId]
  );
  await dispatchWeChatOrInAppDelivery({
    db,
    notificationId: id,
    userId: mp.userId,
    openid: mp.openid,
    wechatSubEnabled: Boolean(setRows[0]?.wechat_sub_enabled),
    candidate: {
      category: 'custom_reminder',
      title: body.title.trim(),
      summary: body.summary.trim() || `计划触发日期：${body.triggerDate}`,
      metricLabel: body.triggerDate,
      targetRoute,
      dedupeKey,
      sourceRefId: null,
    },
  });

  return c.json({ ok: true, id, dedupeKey }, 201);
});

mpNotificationRoutes.post('/notifications/read', zValidator('json', MarkNotificationsReadSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  if (body.markAll) {
    await db.exec(
      "UPDATE public.user_notifications SET is_read = TRUE, read_at = now() WHERE user_id = $1 AND status = 'active' AND is_read = FALSE",
      [mp.userId]
    );
    return c.json({ ok: true, markAll: true });
  }

  const ids = body.notificationIds ?? [];
  if (ids.length > 0) {
    await db.transaction(async (tx) => {
      for (const nid of ids) {
        await tx.exec(
          "UPDATE public.user_notifications SET is_read = TRUE, read_at = now() WHERE id = $1 AND user_id = $2 AND status = 'active'",
          [nid, mp.userId]
        );
      }
    });
  }

  return c.json({ ok: true, markedCount: ids.length });
});
