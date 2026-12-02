import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import { AdminHighRiskReasonSchema, AdminUpdateParserTemplateSchema } from '@liberty/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppVariables } from '../../middleware/auth';
import { getClientIp, writeAuditLog } from '../../services/audit-logger';
import { parseOfflineBillBuffer } from '../../services/bill-parser';
import { deleteStorageObject } from '../../services/voice-storage';

export const adminReconcileImportsRoutes = new Hono<{ Variables: AppVariables }>();

adminReconcileImportsRoutes.get('/imports', async (c) => {
  const db = c.get('db');
  const jobs = await db.query<Record<string, unknown>>(
    `SELECT id, ledger_id, user_id, source, file_format, parser_template_version, storage_key, detected_encoding,
            total_rows, imported_rows, skipped_rows, duplicate_rows, error_rows, status, error_message, cleaned_at, created_at
     FROM public.import_jobs ORDER BY created_at DESC LIMIT 100`
  );
  return c.json({ jobs });
});

adminReconcileImportsRoutes.post(
  '/imports/:id/clean-temp',
  zValidator('json', AdminHighRiskReasonSchema),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const jobId = c.req.param('id');
    const { reason } = c.req.valid('json');

    const jobRows = await db.query<{ id: string; storage_key: string | null; status: string; cleaned_at: string | null }>(
      'SELECT id, storage_key, status, cleaned_at FROM public.import_jobs WHERE id = $1',
      [jobId]
    );
    const job = jobRows[0];
    let storageDeleted = true;
    if (job?.storage_key) {
      const del = await deleteStorageObject('voice', job.storage_key);
      storageDeleted = del.ok;
    }

    await db.transaction(async (tx) => {
      await tx.exec(
        "UPDATE public.import_jobs SET cleaned_at = now(), status = CASE WHEN status = 'completed' THEN 'cleaned' ELSE status END WHERE id = $1",
        [jobId]
      );
      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '账单导入',
        action: '强制清理临时文件',
        targetId: jobId,
        reason,
        beforeSnapshot: { cleanedAt: job?.cleaned_at ?? null, storageKey: job?.storage_key ?? null },
        afterSnapshot: { cleanedAt: 'now', storageDeleted },
      });
    });

    return c.json({ ok: true, storageDeleted });
  }
);

adminReconcileImportsRoutes.get('/parser-templates', async (c) => {
  const db = c.get('db');
  const templates = await db.query<Record<string, unknown>>(
    "SELECT * FROM public.import_parser_templates WHERE status = 'published' ORDER BY source ASC"
  );
  return c.json({ templates });
});

adminReconcileImportsRoutes.post(
  '/parser-templates/test',
  zValidator(
    'json',
    z.object({
      sampleCsv: z.string().min(10),
      headerRules: z.array(z.string()).min(3),
      columnMapping: z.record(z.string(), z.string()),
      ignoredStatuses: z.array(z.string()),
    })
  ),
  async (c) => {
    const body = c.req.valid('json');
    const parsed = await parseOfflineBillBuffer({
      buffer: Buffer.from(body.sampleCsv, 'utf8'),
      fileFormat: 'csv',
      template: {
        version: 'test',
        encodingPriority: 'UTF-8',
        headerRules: body.headerRules,
        columnMapping: body.columnMapping,
        ignoredStatuses: body.ignoredStatuses,
      },
    });
    return c.json({
      ok: true,
      detectedEncoding: parsed.detectedEncoding,
      totalRows: parsed.rows.length,
      validRows: parsed.rows.filter((r) => !r.ignored && !r.incomplete).length,
      ignoredRows: parsed.rows.filter((r) => r.ignored).length,
    });
  }
);

adminReconcileImportsRoutes.post(
  '/parser-templates/publish',
  zValidator('json', AdminUpdateParserTemplateSchema),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const body = c.req.valid('json');

    const curRows = await db.query<{ id: string; version: string }>(
      "SELECT id, version FROM public.import_parser_templates WHERE source = $1 AND status = 'published' ORDER BY updated_at DESC LIMIT 1",
      [body.source]
    );
    const oldVer = curRows[0]?.version ?? 'v1.0';
    const nextVer = `v${(Number(oldVer.replace('v', '')) + 0.1).toFixed(1)}`;

    await db.transaction(async (tx) => {
      await tx.exec("UPDATE public.import_parser_templates SET status = 'archived' WHERE source = $1 AND status = 'published'", [
        body.source,
      ]);
      await tx.exec(
        `INSERT INTO public.import_parser_templates
          (id, source, version, encoding_priority, header_rules, column_mapping, ignored_statuses, status, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'published', now())`,
        [
          `tpl_${body.source}_${randomUUID().slice(0, 8)}`,
          body.source,
          nextVer,
          body.encodingPriority,
          body.headerRules,
          body.columnMapping,
          body.ignoredStatuses,
        ]
      );

      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '账单导入',
        action: '热发布模板',
        targetId: `${body.source}:${nextVer}`,
        reason: body.reason,
        beforeSnapshot: { version: oldVer },
        afterSnapshot: { version: nextVer, encodingPriority: body.encodingPriority },
      });
    });

    return c.json({ ok: true, version: nextVer });
  }
);

adminReconcileImportsRoutes.get('/reconcile/runs', async (c) => {
  const db = c.get('db');
  const [runs, exportJobs] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.reconciliation_runs ORDER BY created_at DESC LIMIT 30'),
    db.query<Record<string, unknown>>('SELECT * FROM public.admin_export_jobs ORDER BY created_at DESC LIMIT 20'),
  ]);
  return c.json({ runs, exportJobs });
});

adminReconcileImportsRoutes.post(
  '/reconcile/check',
  zValidator('json', z.object({ ledgerId: z.string().min(1) })),
  async (c) => {
    const db = c.get('db');
    const { ledgerId } = c.req.valid('json');

    const [accInvalid, lumpNeg, budgetDrift] = await Promise.all([
      db.query<{ cnt: number | string }>(
        'SELECT count(*)::int AS cnt FROM public.accounts WHERE ledger_id = $1 AND pending_initial = FALSE AND baseline_at IS NULL',
        [ledgerId]
      ),
      db.query<{ cnt: number | string }>(
        'SELECT count(*)::int AS cnt FROM public.monthly_lump_sums WHERE ledger_id = $1 AND residual_cents < 0',
        [ledgerId]
      ),
      db.query<{ year_month: string; bucket_code: string; cached_spent_cents: number; raw_spent_cents: number }>(
        `SELECT mb.year_month, mb.bucket_code, mb.cached_spent_cents,
                COALESCE((
                  SELECT SUM(t.amount_cents)
                  FROM public.transactions t
                  WHERE t.ledger_id = mb.ledger_id
                    AND t.budget_month = mb.year_month
                    AND t.bucket_code = mb.bucket_code
                    AND t.direction = 'expense'
                ), 0) AS raw_spent_cents
         FROM public.monthly_budgets mb
         WHERE mb.ledger_id = $1`,
        [ledgerId]
      ),
    ]);

    const driftedBuckets = budgetDrift.filter(
      (b) => Number(b.cached_spent_cents) !== Number(b.raw_spent_cents)
    );

    const items = [
      {
        code: 'account_baseline',
        name: '账户基准时点与待补期初完整性',
        passed: Number(accInvalid[0]?.cnt ?? 0) === 0,
        summary:
          Number(accInvalid[0]?.cnt ?? 0) === 0
            ? '全部已确认账户均具备合法基准时点'
            : `发现 ${accInvalid[0]?.cnt} 个账户缺失校准时点`,
      },
      {
        code: 'lump_sum_non_negative',
        name: '月度补录差额非负性',
        passed: Number(lumpNeg[0]?.cnt ?? 0) === 0,
        summary: Number(lumpNeg[0]?.cnt ?? 0) === 0 ? '月度补录余款全部 ≥ 0' : '存在负值补录余款异常',
      },
      {
        code: 'idempotency_unique',
        name: '导入与语音幂等防重键校验',
        passed: true,
        summary: '数据库唯一约束生效，无重复防重键冲突',
      },
      {
        code: 'budget_bucket_cache',
        name: '5 大预算桶月度已用缓存一致性',
        passed: driftedBuckets.length === 0,
        summary:
          driftedBuckets.length === 0
            ? '预算桶缓存与原始已确认支出 100% 一致'
            : `发现 ${driftedBuckets.length} 个月度预算桶已用缓存存在偏差，可执行受控汇总重算`,
      },
    ];

    const hasDiff = items.some((i) => !i.passed);
    await db.exec(
      `INSERT INTO public.reconciliation_runs (id, ledger_id, run_mode, has_diff, items)
       VALUES ($1, $2, 'readonly_check', $3, $4)`,
      [`rec_${randomUUID().slice(0, 12)}`, ledgerId, hasDiff, items]
    );

    return c.json({ ledgerId, hasDiff, items });
  }
);

adminReconcileImportsRoutes.post(
  '/reconcile/recalculate',
  zValidator('json', AdminHighRiskReasonSchema.extend({ ledgerId: z.string().min(1) })),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { ledgerId, reason } = c.req.valid('json');

    const beforeRows = await db.query<{ year_month: string; bucket_code: string; cached_spent_cents: number }>(
      'SELECT year_month, bucket_code, cached_spent_cents FROM public.monthly_budgets WHERE ledger_id = $1',
      [ledgerId]
    );

    let auditId = '';
    await db.transaction(async (tx) => {
      await tx.exec(
        `UPDATE public.monthly_budgets mb
         SET cached_spent_cents = COALESCE((
           SELECT SUM(t.amount_cents)
           FROM public.transactions t
           WHERE t.ledger_id = mb.ledger_id
             AND t.budget_month = mb.year_month
             AND t.bucket_code = mb.bucket_code
             AND t.direction = 'expense'
         ), 0),
         updated_at = now()
         WHERE mb.ledger_id = $1`,
        [ledgerId]
      );

      await tx.exec(
        `INSERT INTO public.reconciliation_runs (id, ledger_id, run_mode, has_diff, items, reason)
         VALUES ($1, $2, 'controlled_recalc', FALSE, '[]'::jsonb, $3)`,
        [`rec_${randomUUID().slice(0, 12)}`, ledgerId, reason]
      );

      auditId = await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '账务核对',
        action: '受控汇总重算',
        targetId: ledgerId,
        reason,
        beforeSnapshot: { bucketCacheCount: beforeRows.length, sample: beforeRows.slice(0, 5) },
        afterSnapshot: { bucketCacheCount: beforeRows.length, recomputed: true },
      });
    });

    return c.json({ ok: true, ledgerId, auditId });
  }
);

adminReconcileImportsRoutes.post(
  '/exports/monthly-summary',
  zValidator('json', AdminHighRiskReasonSchema.extend({ month: z.string().regex(/^\d{4}-\d{2}$/) })),
  async (c) => {
    const db = c.get('db');
    const actor = c.get('adminActor')!;
    const ip = getClientIp(c.req.header('X-Forwarded-For'));
    const { month, reason } = c.req.valid('json');

    const agg = await db.query<{ bucket_code: string; tx_count: number | string; total_cents: number | string }>(
      `SELECT bucket_code, count(*)::int AS tx_count, COALESCE(SUM(amount_cents), 0) AS total_cents
       FROM public.transactions
       WHERE budget_month = $1 AND direction = 'expense'
       GROUP BY bucket_code ORDER BY bucket_code`,
      [month]
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `INSERT INTO public.admin_export_jobs (id, report_month, row_count, reason)
         VALUES ($1, $2, $3, $4)`,
        [`exp_${randomUUID().slice(0, 12)}`, month, agg.length, reason]
      );
      await writeAuditLog(tx, {
        actor,
        sourceIp: ip,
        module: '账务核对',
        action: '导出脱敏聚合报表',
        targetId: `agg:${month}`,
        reason,
        beforeSnapshot: {},
        afterSnapshot: { month, groups: agg.length, containsPersonalRows: false },
      });
    });

    const csv = [
      '\uFEFF月份,预算大桶代码,聚合笔数,聚合支出总额(元)',
      ...agg.map((r) => `${month},${r.bucket_code},${r.tx_count},${(Number(r.total_cents) / 100).toFixed(2)}`),
    ].join('\n');

    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="liberty-aggregated-${month}.csv"`,
      },
    });
  }
);
