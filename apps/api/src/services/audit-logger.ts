import { randomUUID } from 'node:crypto';
import type { DbQueryExecutor } from '../db/client';

export function getClientIp(headerVal?: string): string {
  return headerVal?.split(',')[0]?.trim() || '127.0.0.1';
}

export async function writeAuditLog(
  db: DbQueryExecutor,
  params: {
    actor: string;
    sourceIp: string;
    module: string;
    action: string;
    targetId: string;
    reason: string;
    beforeSnapshot: Record<string, unknown>;
    afterSnapshot: Record<string, unknown>;
  }
): Promise<string> {
  const id = `aud_${randomUUID().slice(0, 12)}`;
  await db.exec(
    `INSERT INTO public.admin_audit_logs
      (id, actor, source_ip, module, action, target_id, reason, before_snapshot, after_snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      params.actor,
      params.sourceIp,
      params.module,
      params.action,
      params.targetId,
      params.reason,
      params.beforeSnapshot,
      params.afterSnapshot,
    ]
  );
  return id;
}
