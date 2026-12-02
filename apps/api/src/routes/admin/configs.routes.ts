import { zValidator } from '@hono/zod-validator';
import { AdminHighRiskReasonSchema, AdminPublishConfigSchema } from '@liberty/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppVariables } from '../../middleware/auth';
import { getClientIp, writeAuditLog } from '../../services/audit-logger';

export const adminConfigsRoutes = new Hono<{ Variables: AppVariables }>();

interface ConfigSnapshotShape {
  buckets?: Array<{ code: string; ratioBp: number }>;
  disabledCategoryCodes?: string[];
  systemParams?: {
    simMaxSalaryCents?: number;
    simMaxExpenseCents?: number;
    simMaxYears?: number;
    projectWipLimit?: number;
    projectStaleDays?: number;
    aiMinRecordedDays?: number;
    sleepAlertHours?: number;
    renewalAdvanceDays?: number;
  };
}

adminConfigsRoutes.get('/configs', async (c) => {
  const db = c.get('db');
  const [buckets, categories, params, versions] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.budget_bucket_dicts ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>('SELECT * FROM public.category_dicts ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>('SELECT * FROM public.system_params WHERE id = $1', ['global']),
    db.query<Record<string, unknown>>('SELECT * FROM public.config_versions ORDER BY published_at DESC LIMIT 20'),
  ]);
  return c.json({ buckets, categories, systemParams: params[0] ?? null, versions });
});

adminConfigsRoutes.post('/configs/publish', zValidator('json', AdminPublishConfigSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const body = c.req.valid('json');

  const sumBp = body.buckets.reduce((s, b) => s + b.ratioBp, 0);
  if (sumBp !== 10_000) {
    return c.json({ error: 'DEFAULT_BUCKET_SUM_NOT_100', message: '5 大预算桶默认参考比例合计必须等于 100%' }, 400);
  }

  const [curParamRows, allVersions] = await Promise.all([
    db.query<{ config_version: string }>('SELECT config_version FROM public.system_params WHERE id = $1', ['global']),
    db.query<{ version: string }>('SELECT version FROM public.config_versions'),
  ]);
  const oldVer = curParamRows[0]?.config_version ?? 'v1.0';
  const maxExisting = allVersions.reduce((acc, row) => {
    const num = Number(String(row.version).replace(/^v/i, ''));
    return Number.isFinite(num) && num > acc ? num : acc;
  }, Number(oldVer.replace(/^v/i, '')) || 1.0);
  const nextVer = `v${(maxExisting + 0.1).toFixed(1)}`;

  const sp = body.systemParams;
  const snapshot: ConfigSnapshotShape = {
    buckets: body.buckets,
    disabledCategoryCodes: body.disabledCategoryCodes,
    systemParams: sp,
  };

  await db.transaction(async (tx) => {
    for (const b of body.buckets) {
      await tx.exec('UPDATE public.budget_bucket_dicts SET default_ratio_bp = $2, updated_at = now() WHERE code = $1', [
        b.code,
        b.ratioBp,
      ]);
    }

    await tx.exec('UPDATE public.category_dicts SET is_active = TRUE, updated_at = now()');
    for (const disabledCode of body.disabledCategoryCodes) {
      await tx.exec('UPDATE public.category_dicts SET is_active = FALSE, updated_at = now() WHERE code = $1', [
        disabledCode,
      ]);
    }

    await tx.exec(
      `UPDATE public.system_params
       SET config_version = $1, sim_max_salary_cents = $2, sim_max_expense_cents = $3, sim_max_years = $4,
           project_wip_limit = $5, project_stale_days = $6, ai_min_recorded_days = $7,
           sleep_alert_hours = $8, renewal_advance_days = $9, updated_at = now()
       WHERE id = 'global'`,
      [
        nextVer,
        sp.simMaxSalaryCents,
        sp.simMaxExpenseCents,
        sp.simMaxYears,
        sp.projectWipLimit,
        sp.projectStaleDays,
        sp.aiMinRecordedDays,
        sp.sleepAlertHours,
        sp.renewalAdvanceDays,
      ]
    );

    await tx.exec('UPDATE public.config_versions SET is_active = FALSE');
    await tx.exec(
      'INSERT INTO public.config_versions (version, snapshot, diff_summary, is_active) VALUES ($1, $2, $3, TRUE)',
      [nextVer, snapshot as unknown as Record<string, unknown>, body.reason]
    );

    await writeAuditLog(tx, {
      actor,
      sourceIp: ip,
      module: '字典与参数',
      action: '发布配置',
      targetId: `config_versions:${nextVer}`,
      reason: body.reason,
      beforeSnapshot: { configVersion: oldVer },
      afterSnapshot: { configVersion: nextVer, snapshot },
    });
  });

  return c.json({ ok: true, configVersion: nextVer });
});

adminConfigsRoutes.post(
  '/configs/rollback',
  zValidator('json', AdminHighRiskReasonSchema.extend({ targetVersion: z.string().min(2) })),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { targetVersion, reason } = c.req.valid('json');

    const [rows, curParamRows] = await Promise.all([
      db.query<{ version: string; snapshot: ConfigSnapshotShape | string }>(
        'SELECT version, snapshot FROM public.config_versions WHERE version = $1',
        [targetVersion]
      ),
      db.query<{ config_version: string }>('SELECT config_version FROM public.system_params WHERE id = $1', ['global']),
    ]);
    const target = rows[0];
    if (!target) return c.json({ error: 'VERSION_NOT_FOUND', message: '目标配置版本不存在' }, 404);

    const parsedSnap: ConfigSnapshotShape =
      typeof target.snapshot === 'string'
        ? (JSON.parse(target.snapshot) as ConfigSnapshotShape)
        : (target.snapshot ?? {});
    const prevVersion = curParamRows[0]?.config_version ?? 'v1.0';

    await db.transaction(async (tx) => {
      if (Array.isArray(parsedSnap.buckets)) {
        for (const b of parsedSnap.buckets) {
          if (b && typeof b.code === 'string' && typeof b.ratioBp === 'number') {
            await tx.exec(
              'UPDATE public.budget_bucket_dicts SET default_ratio_bp = $2, updated_at = now() WHERE code = $1',
              [b.code, b.ratioBp]
            );
          }
        }
      }

      if (Array.isArray(parsedSnap.disabledCategoryCodes)) {
        await tx.exec('UPDATE public.category_dicts SET is_active = TRUE, updated_at = now()');
        for (const disabledCode of parsedSnap.disabledCategoryCodes) {
          await tx.exec('UPDATE public.category_dicts SET is_active = FALSE, updated_at = now() WHERE code = $1', [
            disabledCode,
          ]);
        }
      }

      const sp = parsedSnap.systemParams;
      if (sp) {
        await tx.exec(
          `UPDATE public.system_params
           SET config_version = $1,
               sim_max_salary_cents = COALESCE($2, sim_max_salary_cents),
               sim_max_expense_cents = COALESCE($3, sim_max_expense_cents),
               sim_max_years = COALESCE($4, sim_max_years),
               project_wip_limit = COALESCE($5, project_wip_limit),
               project_stale_days = COALESCE($6, project_stale_days),
               ai_min_recorded_days = COALESCE($7, ai_min_recorded_days),
               sleep_alert_hours = COALESCE($8, sleep_alert_hours),
               renewal_advance_days = COALESCE($9, renewal_advance_days),
               updated_at = now()
           WHERE id = 'global'`,
          [
            targetVersion,
            sp.simMaxSalaryCents ?? null,
            sp.simMaxExpenseCents ?? null,
            sp.simMaxYears ?? null,
            sp.projectWipLimit ?? null,
            sp.projectStaleDays ?? null,
            sp.aiMinRecordedDays ?? null,
            sp.sleepAlertHours ?? null,
            sp.renewalAdvanceDays ?? null,
          ]
        );
      } else {
        await tx.exec("UPDATE public.system_params SET config_version = $1, updated_at = now() WHERE id = 'global'", [
          targetVersion,
        ]);
      }

      await tx.exec('UPDATE public.config_versions SET is_active = (version = $1)', [targetVersion]);

      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '字典与参数',
        action: '配置回滚',
        targetId: `config_versions:${targetVersion}`,
        reason,
        beforeSnapshot: { activeVersion: prevVersion },
        afterSnapshot: { activeVersion: targetVersion, restoredSnapshot: Boolean(parsedSnap.buckets) },
      });
    });

    return c.json({ ok: true, configVersion: targetVersion });
  }
);
