import { zValidator } from '@hono/zod-validator';
import { AdminUpdateAiConfigSchema } from '@liberty/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { getRuntimeCapabilities } from '../../config/env';
import type { AppVariables } from '../../middleware/auth';
import { classifyExpenseWithRules } from '../../services/ai-classifier';
import { getClientIp, writeAuditLog } from '../../services/audit-logger';

export const adminAiGovernanceRoutes = new Hono<{ Variables: AppVariables }>();

adminAiGovernanceRoutes.get('/ai/logs', async (c) => {
  const db = c.get('db');
  const logs = await db.query<Record<string, unknown>>(
    'SELECT * FROM public.ai_usage_logs ORDER BY created_at DESC LIMIT 100'
  );
  return c.json({ logs });
});

adminAiGovernanceRoutes.get('/ai/settings', async (c) => {
  const db = c.get('db');
  const caps = getRuntimeCapabilities(db.driver);
  const [configs, rules, hotwords] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.ai_runtime_configs WHERE id = $1', ['global']),
    db.query<Record<string, unknown>>('SELECT * FROM public.ai_classification_rules ORDER BY id ASC'),
    db.query<{ word: string; enabled: boolean }>('SELECT word, enabled FROM public.asr_hotwords ORDER BY word ASC'),
  ]);
  return c.json({
    asrModel: caps.asrPrimaryModel ?? '未配置外部 ASR',
    asrPrimaryModel: caps.asrPrimaryModel,
    asrFallbackModel: caps.asrFallbackModel,
    activeAsrSummary: caps.activeAsrSummary,
    runtimeConfig: configs[0] ?? null,
    rules,
    hotwords: hotwords.filter((h) => h.enabled).map((h) => h.word),
  });
});

adminAiGovernanceRoutes.post(
  '/ai/test-rule',
  zValidator(
    'json',
    z.object({ text: z.string().trim().min(1).max(200), selectedCategoryCode: z.string().optional() })
  ),
  async (c) => {
    const db = c.get('db');
    const body = c.req.valid('json');
    const res = await classifyExpenseWithRules(db, {
      userId: null,
      title: body.text,
      selectedCategoryCode: body.selectedCategoryCode,
    });
    return c.json(res);
  }
);

adminAiGovernanceRoutes.put('/ai/settings', zValidator('json', AdminUpdateAiConfigSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const body = c.req.valid('json');

  const prev = await db.query<Record<string, unknown>>('SELECT * FROM public.ai_runtime_configs WHERE id = $1', [
    'global',
  ]);

  await db.transaction(async (tx) => {
    await tx.exec(
      `UPDATE public.ai_runtime_configs
       SET fast_model = $1, pro_model = $2, timeout_ms = $3, emergency_fallback = $4, daily_user_quota = $5, updated_at = now()
       WHERE id = 'global'`,
      [body.fastModel, body.proModel, body.timeoutMs, body.emergencyFallback, body.dailyUserQuota]
    );

    await tx.exec('DELETE FROM public.asr_hotwords');
    for (const w of body.hotwords) {
      await tx.exec('INSERT INTO public.asr_hotwords (word, enabled) VALUES ($1, TRUE) ON CONFLICT (word) DO NOTHING', [
        w,
      ]);
    }

    await writeAuditLog(tx, {
      actor,
      sourceIp: ip,
      module: 'AI与语音',
      action: '更新AI运行时与热词',
      targetId: 'ai_runtime_configs:global',
      reason: body.reason,
      beforeSnapshot: prev[0] ?? {},
      afterSnapshot: {
        fastModel: body.fastModel,
        proModel: body.proModel,
        timeoutMs: body.timeoutMs,
        emergencyFallback: body.emergencyFallback,
        hotwordCount: body.hotwords.length,
      },
    });
  });

  return c.json({ ok: true });
});
