import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import { ConfirmImportJobSchema, deductFromLumpSumResidual } from '@liberty/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppVariables } from '../../middleware/auth';
import { classifyExpenseWithRules } from '../../services/ai-classifier';
import { parseOfflineBillBuffer } from '../../services/bill-parser';
import { toIsoDate } from '../../services/ledger-helpers';

export const mpImportRoutes = new Hono<{ Variables: AppVariables }>();

const ImportPreviewRequestSchema = z.object({
  source: z.enum(['wechat_offline', 'alipay_offline']),
  fileFormat: z.enum(['csv', 'xlsx']),
  fileBase64: z.string().min(4),
  defaultAccountId: z.string().min(1),
  forceEncoding: z.enum(['UTF-8', 'GBK']).optional(),
});

mpImportRoutes.post('/imports/preview', zValidator('json', ImportPreviewRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const tplRows = await db.query<{
    version: string;
    encoding_priority: string;
    header_rules: string[];
    column_mapping: Record<string, string>;
    ignored_statuses: string[];
  }>(
    "SELECT version, encoding_priority, header_rules, column_mapping, ignored_statuses FROM public.import_parser_templates WHERE source = $1 AND status = 'published' ORDER BY updated_at DESC LIMIT 1",
    [body.source]
  );

  const tpl = tplRows[0];
  if (!tpl) {
    return c.json({ error: 'TEMPLATE_MISSING', message: '未找到可用的账单解析模板' }, 500);
  }

  const jobId = `imp_${randomUUID().slice(0, 12)}`;
  const buffer = Buffer.from(body.fileBase64, 'base64');

  try {
    const parsed = await parseOfflineBillBuffer({
      buffer,
      fileFormat: body.fileFormat,
      template: {
        version: tpl.version,
        encodingPriority: tpl.encoding_priority,
        headerRules: Array.isArray(tpl.header_rules) ? tpl.header_rules : JSON.parse(String(tpl.header_rules)),
        columnMapping:
          typeof tpl.column_mapping === 'object' ? tpl.column_mapping : JSON.parse(String(tpl.column_mapping)),
        ignoredStatuses: Array.isArray(tpl.ignored_statuses)
          ? tpl.ignored_statuses
          : JSON.parse(String(tpl.ignored_statuses)),
      },
      forceEncoding: body.forceEncoding,
    });

    const existingTxs = await db.query<{
      id: string;
      title: string;
      external_tx_id: string | null;
      occurred_on: string;
      amount_cents: number;
      direction: string;
    }>(
      'SELECT id, title, external_tx_id, occurred_on, amount_cents, direction FROM public.transactions WHERE ledger_id = $1',
      [mp.ledgerId]
    );

    const extSet = new Set(existingTxs.map((t) => t.external_tx_id).filter(Boolean));
    let readyCount = 0;
    let dupCount = 0;
    let skipCount = 0;

    await db.exec(
      `INSERT INTO public.import_jobs
        (id, ledger_id, user_id, source, file_format, parser_template_version, storage_key, detected_encoding, total_rows, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'preview_ready')`,
      [
        jobId,
        mp.ledgerId,
        mp.userId,
        body.source,
        body.fileFormat,
        tpl.version,
        `temp/${jobId}.${body.fileFormat}`,
        parsed.detectedEncoding,
        parsed.rows.length,
      ]
    );

    const previewRows = [];
    const paymentMethodsSet = new Set<string>();

    for (const r of parsed.rows) {
      let rowStatus: 'ready' | 'duplicate' | 'incomplete' | 'skipped' = 'ready';
      if (r.ignored) {
        rowStatus = 'skipped';
        skipCount++;
      } else if (r.incomplete) {
        rowStatus = 'incomplete';
        skipCount++;
      } else if (r.externalTxId && extSet.has(r.externalTxId)) {
        rowStatus = 'duplicate';
        dupCount++;
      } else {
        readyCount++;
      }

      const effectiveDirection = r.direction === 'neutral' ? 'expense' : r.direction;
      const candidate = existingTxs.find(
        (t) =>
          toIsoDate(t.occurred_on) === r.occurredOn &&
          Number(t.amount_cents) === r.amountCents &&
          t.direction === effectiveDirection
      );

      const advice = await classifyExpenseWithRules(db, {
        userId: mp.userId,
        title: `${r.counterparty} ${r.goodsDesc}`.trim(),
      });

      const pm = (r.paymentMethod || '').trim();
      if (pm && rowStatus === 'ready') {
        paymentMethodsSet.add(pm);
      }

      const rowId = `impr_${randomUUID().slice(0, 12)}`;
      await db.exec(
        `INSERT INTO public.import_job_rows
          (id, job_id, row_no, occurred_on, direction, amount_cents, counterparty, goods_desc, payment_method,
           mapped_account_id, external_tx_id, suggested_category_code, suggested_sub_category, row_status, candidate_tx_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          rowId,
          jobId,
          r.rowNo,
          r.occurredOn,
          effectiveDirection,
          r.amountCents,
          r.counterparty,
          r.goodsDesc,
          pm,
          body.defaultAccountId,
          r.externalTxId,
          advice.suggestedCategoryCode,
          advice.suggestedSubCategory,
          rowStatus,
          candidate?.id ?? null,
        ]
      );

      previewRows.push({
        id: rowId,
        rowNo: r.rowNo,
        occurredOn: r.occurredOn,
        direction: effectiveDirection,
        amountCents: r.amountCents,
        counterparty: r.counterparty,
        goodsDesc: r.goodsDesc,
        paymentMethod: pm,
        mappedAccountId: body.defaultAccountId,
        rowStatus,
        candidateTxId: candidate?.id ?? null,
        candidateSummary: candidate
          ? {
              id: candidate.id,
              title: candidate.title,
              amountCents: Number(candidate.amount_cents),
              occurredOn: toIsoDate(candidate.occurred_on),
            }
          : null,
        suggestedCategoryCode: advice.suggestedCategoryCode,
        suggestedSubCategory: advice.suggestedSubCategory,
      });
    }

    await db.exec('UPDATE public.import_jobs SET duplicate_rows = $2, skipped_rows = $3 WHERE id = $1', [
      jobId,
      dupCount,
      skipCount,
    ]);

    return c.json({
      jobId,
      detectedEncoding: parsed.detectedEncoding,
      templateVersion: tpl.version,
      paymentMethods: Array.from(paymentMethodsSet),
      summary: { total: parsed.rows.length, ready: readyCount, duplicate: dupCount, skipped: skipCount },
      rows: previewRows,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '账单解析失败';
    await db.exec(
      `INSERT INTO public.import_jobs
        (id, ledger_id, user_id, source, file_format, parser_template_version, storage_key, status, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'failed', $8)`,
      [jobId, mp.ledgerId, mp.userId, body.source, body.fileFormat, tpl.version, `temp/${jobId}`, msg]
    );
    return c.json({ error: 'PARSE_FAILED', message: msg }, 400);
  }
});

mpImportRoutes.post(
  '/imports/:jobId/confirm',
  zValidator('json', ConfirmImportJobSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const jobId = c.req.param('jobId');
    const { selectedRowIds, paymentMethodAccountMap, rowOverrides, deductFromLumpSum } = c.req.valid('json');

    const jobs = await db.query<{ id: string; source: string }>(
      'SELECT id, source FROM public.import_jobs WHERE id = $1 AND ledger_id = $2',
      [jobId, mp.ledgerId]
    );
    const job = jobs[0];
    if (!job) {
      return c.json({ error: 'IMPORT_JOB_NOT_FOUND', message: '未找到对应导入任务' }, 404);
    }

    const [rows, catRows, validAccounts] = await Promise.all([
      db.query<{
        id: string;
        occurred_on: string;
        direction: 'income' | 'expense';
        amount_cents: number;
        counterparty: string;
        goods_desc: string;
        payment_method: string;
        mapped_account_id: string;
        external_tx_id: string | null;
        suggested_category_code: string;
        suggested_sub_category: string;
        row_status: string;
      }>("SELECT * FROM public.import_job_rows WHERE job_id = $1 AND row_status = 'ready'", [jobId]),
      db.query<{ code: string; bucket_code: string }>('SELECT code, bucket_code FROM public.category_dicts'),
      db.query<{ id: string }>('SELECT id FROM public.accounts WHERE ledger_id = $1', [mp.ledgerId]),
    ]);

    const validAccountSet = new Set(validAccounts.map((a) => a.id));
    const bucketMap = new Map(catRows.map((x) => [x.code, x.bucket_code]));
    const selectedSet = new Set(selectedRowIds);
    const chosenRows = rows.filter((r) => selectedSet.has(r.id));

    // Pre-validate lump-sum residuals per month before entering transaction
    const lumpUpdatesByMonth = new Map<string, { id: string; nextResidualCents: number }>();
    const deductedByRowId = new Map<string, number>();

    if (deductFromLumpSum) {
      const expenseMonths = Array.from(
        new Set(
          chosenRows
            .filter((r) => r.direction === 'expense')
            .map((r) => toIsoDate(r.occurred_on).slice(0, 7))
        )
      );
      for (const ym of expenseMonths) {
        const lumpRows = await db.query<{ id: string; residual_cents: number }>(
          "SELECT id, residual_cents FROM public.monthly_lump_sums WHERE ledger_id = $1 AND year_month = $2 AND category_scope = 'all'",
          [mp.ledgerId, ym]
        );
        const lump = lumpRows[0];
        if (!lump) {
          return c.json(
            { error: 'LUMP_SUM_NOT_FOUND', message: `${ym} 月尚无月度补录记录可供冲减` },
            400
          );
        }
        let runningResidual = Number(lump.residual_cents);
        for (const r of chosenRows) {
          if (r.direction !== 'expense' || toIsoDate(r.occurred_on).slice(0, 7) !== ym) continue;
          const amt = Number(r.amount_cents);
          try {
            runningResidual = deductFromLumpSumResidual(runningResidual, amt);
            deductedByRowId.set(r.id, amt);
          } catch {
            return c.json(
              {
                error: 'LUMP_SUM_RESIDUAL_INSUFFICIENT',
                message: `${ym} 月底补录余款不足以冲减本次勾选的导入支出，请核对余款或取消勾选冲减`,
              },
              400
            );
          }
        }
        lumpUpdatesByMonth.set(ym, { id: lump.id, nextResidualCents: runningResidual });
      }
    }

    let importedCount = 0;

    await db.transaction(async (tx) => {
      for (const lumpUpd of lumpUpdatesByMonth.values()) {
        await tx.exec(
          'UPDATE public.monthly_lump_sums SET residual_cents = $2, needs_calibration = CASE WHEN $2::bigint <= 0 THEN FALSE ELSE needs_calibration END, updated_at = now() WHERE id = $1',
          [lumpUpd.id, lumpUpd.nextResidualCents]
        );
      }

      for (const r of chosenRows) {
        const occurredOn = toIsoDate(r.occurred_on);
        const budgetMonth = occurredOn.slice(0, 7);
        const override = rowOverrides?.[r.id];
        const pmMapped = r.payment_method ? paymentMethodAccountMap?.[r.payment_method] : undefined;
        const candidateAcc = override?.accountId || pmMapped || r.mapped_account_id;
        const resolvedAccountId = validAccountSet.has(candidateAcc) ? candidateAcc : r.mapped_account_id;

        const resolvedCat = override?.categoryCode || r.suggested_category_code;
        const resolvedSub = override?.subCategoryName || r.suggested_sub_category;
        const bucketCode =
          r.direction === 'income' ? 'income' : (bucketMap.get(resolvedCat) ?? 'flexible');
        const deductedCents = deductedByRowId.get(r.id) ?? 0;

        await tx.exec(
          `INSERT INTO public.transactions
            (id, ledger_id, user_id, direction, amount_cents, category_code, sub_category_name, bucket_code,
             occurred_on, occurred_at, budget_month, account_id, title, source, import_source, external_tx_id,
             deducted_lump_sum_cents, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'import', $14, $15, $16, $17)
           ON CONFLICT DO NOTHING`,
          [
            `tx_${randomUUID().slice(0, 12)}`,
            mp.ledgerId,
            mp.userId,
            r.direction,
            Number(r.amount_cents),
            resolvedCat,
            resolvedSub,
            bucketCode,
            occurredOn,
            `${occurredOn}T12:00:00.000Z`,
            budgetMonth,
            resolvedAccountId,
            `${r.counterparty} ${r.goods_desc}`.trim() || '导入账单记录',
            job.source,
            r.external_tx_id,
            deductedCents,
            `imp_${jobId}_${r.id}`,
          ]
        );

        if (r.direction === 'expense') {
          await tx.exec(
            `UPDATE public.monthly_budgets
             SET cached_spent_cents = cached_spent_cents + $4, updated_at = now()
             WHERE ledger_id = $1 AND year_month = $2 AND bucket_code = $3`,
            [mp.ledgerId, budgetMonth, bucketCode, Number(r.amount_cents)]
          );
        }

        await tx.exec(
          "UPDATE public.import_job_rows SET row_status = 'imported', mapped_account_id = $2 WHERE id = $1",
          [r.id, resolvedAccountId]
        );
        importedCount++;
      }

      // Mark unselected ready rows as skipped
      for (const r of rows) {
        if (!selectedSet.has(r.id)) {
          await tx.exec("UPDATE public.import_job_rows SET row_status = 'skipped' WHERE id = $1", [r.id]);
        }
      }

      await tx.exec(
        "UPDATE public.import_jobs SET imported_rows = $2, skipped_rows = skipped_rows + $3, status = 'completed' WHERE id = $1",
        [jobId, importedCount, Math.max(0, rows.length - importedCount)]
      );
    });

    return c.json({ ok: true, importedCount });
  }
);
