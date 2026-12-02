import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';

export const adminAuditRoutes = new Hono<{ Variables: AppVariables }>();

adminAuditRoutes.get('/audit-logs', async (c) => {
  const db = c.get('db');
  const mod = c.req.query('module');
  const logs = mod
    ? await db.query<Record<string, unknown>>(
        'SELECT * FROM public.admin_audit_logs WHERE module = $1 ORDER BY created_at DESC LIMIT 200',
        [mod]
      )
    : await db.query<Record<string, unknown>>(
        'SELECT * FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 200'
      );
  return c.json({ logs });
});

adminAuditRoutes.get('/audit-logs/export-csv', async (c) => {
  const db = c.get('db');
  const logs = await db.query<{
    id: string;
    created_at: string;
    actor: string;
    source_ip: string;
    module: string;
    action: string;
    target_id: string;
    reason: string;
  }>(
    'SELECT id, created_at, actor, source_ip, module, action, target_id, reason FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 500'
  );

  const csv = [
    '\uFEFF日志ID,操作时间,管理员,来源IP,模块,动作,目标对象,操作原因',
    ...logs.map(
      (l) =>
        `${l.id},${l.created_at},${l.actor},${l.source_ip},${l.module},${l.action},${l.target_id},"${String(l.reason).replace(/"/g, '""')}"`
    ),
  ].join('\n');

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="liberty-admin-audit-logs.csv"',
    },
  });
});
