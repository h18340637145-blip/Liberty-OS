import { zValidator } from '@hono/zod-validator';
import {
  AiClassifyRequestSchema,
  VoiceParseRequestSchema,
  VoiceUploadJsonSchema,
  VoiceUrlParseRequestSchema,
} from '@liberty/shared';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { AppVariables } from '../../middleware/auth';
import { classifyExpenseWithRules, parseVoiceTranscriptToCards } from '../../services/ai-classifier';
import {
  MAX_VOICE_BYTES,
  decodeCanonicalBase64,
  detectAudioVoiceFormat,
  getLocalVoiceBuffer,
  isTrustedVoiceUrl,
  uploadVoiceToBucket,
  voiceMimeType,
} from '../../services/voice-storage';
import {
  MAX_VOICE_BASE64_LENGTH,
  transcribeVoice,
  transcribeVoiceFromUrl,
} from '../../services/voice-transcription';

export const mpVoiceAiRoutes = new Hono<{ Variables: AppVariables }>();

mpVoiceAiRoutes.post('/ai/classify', zValidator('json', AiClassifyRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const advice = await classifyExpenseWithRules(db, {
    userId: mp.userId,
    title: body.title,
    note: body.note,
    selectedCategoryCode: body.selectedCategoryCode,
  });
  return c.json(advice);
});

mpVoiceAiRoutes.get('/voice/local-object/:userId/:day/:fileName', (c) => {
  if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_IN_MEMORY_VOICE_STORAGE) {
    return c.json({ message: 'Not Found' }, 404);
  }
  const key = `${c.req.param('userId')}/${c.req.param('day')}/${c.req.param('fileName')}`;
  const buf = getLocalVoiceBuffer(key);
  if (!buf) {
    return c.json({ message: '本地语音对象不存在或已过期' }, 404);
  }
  const bytes = new Uint8Array(buf.byteLength);
  bytes.set(buf);
  return new Response(bytes, {
    status: 200,
    headers: { 'Content-Type': voiceMimeType(detectAudioVoiceFormat(buf)) },
  });
});

mpVoiceAiRoutes.post(
  '/voice/upload',
  bodyLimit({
    maxSize: MAX_VOICE_BASE64_LENGTH + 65_536,
    onError: (c) => c.json({ message: '录音文件过大，请控制在 30 秒（3MB）以内。' }, 413),
  }),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const contentType = (c.req.header('content-type') || '').toLowerCase();
    let audioBuffer: Buffer | null = null;
    let fileName = 'voice.m4a';

    if (contentType.includes('multipart/form-data')) {
      try {
        const form = await c.req.formData();
        const filePart = form.get('file');
        if (!filePart || typeof filePart === 'string') {
          return c.json({ message: '未找到上传的录音文件字段 file' }, 400);
        }
        fileName = filePart.name || fileName;
        const arr = await filePart.arrayBuffer();
        if (arr.byteLength <= 0 || arr.byteLength > MAX_VOICE_BYTES) {
          return c.json({ message: '录音文件大小无效，请重新录制。' }, 400);
        }
        audioBuffer = Buffer.from(arr);
      } catch {
        return c.json({ message: '解析上传录音表单失败，请重新录制。' }, 400);
      }
    } else {
      const rawBody = await c.req.json().catch(() => null);
      const parsed = VoiceUploadJsonSchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json({ message: '录音数据格式无效，请重新录音。' }, 400);
      }
      if (parsed.data.audioBase64.length > MAX_VOICE_BASE64_LENGTH) {
        return c.json({ message: '录音文件过大，请控制在 30 秒以内。' }, 413);
      }
      fileName = parsed.data.fileName || fileName;
      audioBuffer = decodeCanonicalBase64(parsed.data.audioBase64);
      if (!audioBuffer) {
        return c.json({ message: '录音 Base64 编码无效，请重新录音。' }, 400);
      }
    }

    let requestOrigin = 'http://localhost:3001';
    try {
      requestOrigin = new URL(c.req.url).origin;
    } catch {
      // ignore
    }

    const uploaded = await uploadVoiceToBucket({
      db,
      userId: mp.userId,
      audioBuffer,
      fileName,
      requestOrigin,
    });

    if (!uploaded.ok) {
      return c.json({ message: uploaded.message }, uploaded.status);
    }

    return c.json({
      bucket: uploaded.bucket,
      objectKey: uploaded.objectKey,
      url: uploaded.url,
      expiresIn: uploaded.expiresIn,
    });
  }
);

mpVoiceAiRoutes.post(
  '/voice/parse',
  zValidator('json', VoiceUrlParseRequestSchema.extend({ transcribeOnly: z.boolean().optional() })),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const body = c.req.valid('json');

    if (!isTrustedVoiceUrl(body.voiceUrl)) {
      return c.json({ message: '非法的语音文件地址，请通过 /api/v1/voice/upload 上传后调用。' }, 400);
    }

    const asr = await transcribeVoiceFromUrl(db, mp.userId, body.voiceUrl);
    if (asr.status !== 200) {
      return c.json({ message: asr.message }, asr.status);
    }

    if (body.transcribeOnly) return c.json({ transcript: asr.transcript, model: asr.model });

    const parsed = await parseVoiceTranscriptToCards(db, {
      userId: mp.userId,
      transcript: asr.transcript,
      today: new Date().toISOString().slice(0, 10),
      entryModule: body.entryModule,
      clientCategories: body.categories,
      simulateTimeout: body.simulateTimeout,
    });

    return c.json({
      voiceUrl: body.voiceUrl,
      transcript: parsed.sanitizedTranscript,
      model: asr.model,
      degraded: parsed.degraded,
      degradeReason: parsed.degradeReason,
      items: parsed.items,
      cards: parsed.cards,
    });
  }
);

mpVoiceAiRoutes.post(
  '/ai/voice-transcribe',
  bodyLimit({
    maxSize: MAX_VOICE_BASE64_LENGTH + 2048,
    onError: (c) => c.json({ message: '录音太大，请控制在 30 秒内重新录制。' }, 413),
  }),
  zValidator(
    'json',
    z.object({
      audioBase64: z.string().min(1).max(MAX_VOICE_BASE64_LENGTH),
      audioFormat: z.enum(['mp3', 'wav', 'm4a', 'aac']).default('m4a'),
    }),
    (result, c) => {
      if (!result.success) return c.json({ message: '录音数据无效，请重新录音。' }, 400);
    }
  ),
  async (c) => {
    const body = c.req.valid('json');
    const result = await transcribeVoice(
      c.get('db'),
      c.get('mpUser')!.userId,
      body.audioBase64,
      body.audioFormat
    );
    if (result.status === 200) return c.json({ transcript: result.transcript, model: result.model });
    return c.json({ message: result.message }, result.status);
  }
);

mpVoiceAiRoutes.post('/ai/voice-parse', zValidator('json', VoiceParseRequestSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const res = await parseVoiceTranscriptToCards(db, {
    userId: mp.userId,
    transcript: body.transcript,
    today: body.today ?? new Date().toISOString().slice(0, 10),
    entryModule: body.entryModule,
    clientCategories: body.categories,
    simulateTimeout: body.simulateTimeout,
  });
  return c.json(res);
});
