import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import { AdminCreateAnnouncementSchema, AdminHighRiskReasonSchema } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { getClientIp, writeAuditLog } from '../../services/audit-logger';
import { cleanupTempStorageAndImports } from '../../services/voice-storage';
import { retryFailedDeliveries, runGlobalAlertScan } from '../../services/wechat-subscribe';

export const adminJobsAnnouncementsRoutes = new Hono<{ Variables: AppVariables }>();

adminJobsAnnouncementsRoutes.get('/jobs', async (c) => {
  const db = c.get('db');
  const [runs, announcements, storageObjects, messageDeliveryLogs] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.cron_job_runs ORDER BY run_at DESC LIMIT 30'),
    db.query<Record<string, unknown>>('SELECT * FROM public.system_announcements ORDER BY created_at DESC LIMIT 30'),
    db
      .query<Record<string, unknown>>(
        'SELECT id, bucket_id, object_key, purpose, byte_size, status, expires_at, cleaned_at, created_at FROM public.storage_objects ORDER BY created_at DESC LIMIT 50'
      )
      .catch(() => []),
    db
      .query<Record<string, unknown>>(
        'SELECT id, notification_id, user_id, channel, template_id, status, retry_count, error_message, sent_at, created_at FROM public.message_delivery_logs ORDER BY created_at DESC LIMIT 50'
      )
      .catch(() => []),
  ]);
  return c.json({ cronRuns: runs, announcements, storageObjects, messageDeliveryLogs });
});

adminJobsAnnouncementsRoutes.post('/jobs/cleanup-temp', zValidator('json', AdminHighRiskReasonSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const { reason } = c.req.valid('json');

  const cleanup = await cleanupTempStorageAndImports(db, { forceAllActive: true });
  const totalCleaned = cleanup.cleanedImportsCount + cleanup.cleanedStorageObjectsCount;
  const runStatus = cleanup.failedObjectsCount > 0 ? 'partial_failed' : 'success';

  await db.transaction(async (tx) => {
    await tx.exec(
      `INSERT INTO public.cron_job_runs (id, job_code, job_name, cron_expr, scanned_count, affected_count, status)
       VALUES ($1, 'cos_temp_cleanup', 'COS / voice 临时账单与录音 24h 清理巡检', '0 3 * * *', $2, $3, $4)`,
      [`cron_${randomUUID().slice(0, 12)}`, cleanup.scannedCount, totalCleaned, runStatus]
    );

    await writeAuditLog(tx, {
      actor,
      sourceIp: ip,
      module: '预警与公告',
      action: '补偿执行临时文件清理',
      targetId: 'cos_temp_cleanup',
      reason,
      beforeSnapshot: { scannedCount: cleanup.scannedCount },
      afterSnapshot: {
        cleanedImportsCount: cleanup.cleanedImportsCount,
        cleanedStorageObjectsCount: cleanup.cleanedStorageObjectsCount,
        failedObjectsCount: cleanup.failedObjectsCount,
      },
    });
  });

  return c.json({
    ok: true,
    cleanedCount: totalCleaned,
    cleanedImportsCount: cleanup.cleanedImportsCount,
    cleanedStorageObjectsCount: cleanup.cleanedStorageObjectsCount,
    failedObjectsCount: cleanup.failedObjectsCount,
  });
});

adminJobsAnnouncementsRoutes.post(
  '/announcements',
  zValidator('json', AdminCreateAnnouncementSchema),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const body = c.req.valid('json');
    const id = `ann_${randomUUID().slice(0, 12)}`;

    await db.transaction(async (tx) => {
      await tx.exec(
        `INSERT INTO public.system_announcements (id, title, announcement_type, position, status)
         VALUES ($1, $2, $3, $4, 'active')`,
        [id, body.title, body.announcementType, body.position]
      );

      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '预警与公告',
        action: '发布系统公告',
        targetId: id,
        reason: body.reason,
        beforeSnapshot: {},
        afterSnapshot: { title: body.title, announcementType: body.announcementType, position: body.position, status: 'active' },
      });
    });

    return c.json({ ok: true, id }, 201);
  }
);

adminJobsAnnouncementsRoutes.post(
  '/announcements/:id/offline',
  zValidator('json', AdminHighRiskReasonSchema),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const id = c.req.param('id');
    const { reason } = c.req.valid('json');

    await db.transaction(async (tx) => {
      await tx.exec("UPDATE public.system_announcements SET status = 'offline', updated_at = now() WHERE id = $1", [id]);
      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '预警与公告',
        action: '撤回公告',
        targetId: id,
        reason,
        beforeSnapshot: { status: 'active' },
        afterSnapshot: { status: 'offline' },
      });
    });
    return c.json({ ok: true });
  }
);

adminJobsAnnouncementsRoutes.post(
  '/jobs/run-alerts',
  zValidator('json', AdminHighRiskReasonSchema),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { reason } = c.req.valid('json');

    const scanRes = await runGlobalAlertScan(db);

    await db.transaction(async (tx) => {
      await tx.exec(
        `INSERT INTO public.cron_job_runs (id, job_code, job_name, cron_expr, scanned_count, affected_count, status)
         VALUES ($1, 'proactive_alert_scan', '主动预警与续费巡检补偿扫描', '0 8 * * *', $2, $3, 'success')`,
        [`cron_${randomUUID().slice(0, 12)}`, scanRes.scannedUsers, scanRes.createdAlerts + scanRes.revokedAlerts]
      );

      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '预警与公告',
        action: '补偿执行全量主动预警巡检',
        targetId: 'proactive_alert_scan',
        reason,
        beforeSnapshot: {},
        afterSnapshot: scanRes,
      });
    });

    return c.json({ ok: true, ...scanRes });
  }
);

adminJobsAnnouncementsRoutes.post(
  '/jobs/retry-deliveries',
  zValidator('json', AdminHighRiskReasonSchema),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { reason } = c.req.valid('json');

    const retryRes = await retryFailedDeliveries(db);

    await db.transaction(async (tx) => {
      await tx.exec(
        `INSERT INTO public.cron_job_runs (id, job_code, job_name, cron_expr, scanned_count, affected_count, status)
         VALUES ($1, 'delivery_retry', '失败订阅消息投递补偿重试', 'manual', $2, $3, $4)`,
        [
          `cron_${randomUUID().slice(0, 12)}`,
          retryRes.scannedCount,
          retryRes.recoveredCount,
          retryRes.stillFailedCount > 0 ? 'partial_failed' : 'success',
        ]
      );

      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '预警与公告',
        action: '补偿重试失败消息投递',
        targetId: 'message_delivery_logs',
        reason,
        beforeSnapshot: { scannedFailedCount: retryRes.scannedCount },
        afterSnapshot: retryRes,
      });
    });

    return c.json({ ok: true, ...retryRes });
  }
);
