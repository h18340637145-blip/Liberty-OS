import { execFile } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { DbAdapter } from '../db/client';

const execFileAsync = promisify(execFile);
import { logAiUsage } from './ai-classifier';
import {
  MAX_VOICE_BASE64_LENGTH,
  MAX_VOICE_BYTES,
  decodeCanonicalBase64,
  detectAudioVoiceFormat,
  getLocalVoiceBuffer,
  voiceMimeType,
  isTrustedVoiceUrl,
} from './voice-storage';

export { MAX_VOICE_BASE64_LENGTH };

const TASK_TYPE = '语音转写';
const TENCENT_ASR_HOST = 'asr.tencentcloudapi.com';
const TENCENT_ASR_SERVICE = 'asr';
const TENCENT_ASR_ACTION = 'SentenceRecognition';
const TENCENT_ASR_VERSION = '2019-06-14';
const TENCENT_ASR_MODEL_LABEL = 'tencent-asr-16k_zh';
const activeUsers = new Set<string>();

interface TencentAsrApiResponse {
  Response?: {
    Result?: string;
    AudioDuration?: number;
    RequestId?: string;
    Error?: {
      Code?: string;
      Message?: string;
    };
  };
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer | string, msg: string): Buffer {
  return createHmac('sha256', key).update(msg, 'utf8').digest();
}

function buildTc3AuthorizationHeader(params: {
  secretId: string;
  secretKey: string;
  host: string;
  service: string;
  action: string;
  timestampSec: number;
  payloadJson: string;
}): string {
  const date = new Date(params.timestampSec * 1000).toISOString().slice(0, 10);
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${params.host}\nx-tc-action:${params.action.toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = [
    'POST',
    '/',
    '',
    canonicalHeaders,
    signedHeaders,
    sha256Hex(params.payloadJson),
  ].join('\n');

  const credentialScope = `${date}/${params.service}/tc3_request`;
  const stringToSign = [
    'TC3-HMAC-SHA256',
    String(params.timestampSec),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const secretDate = hmacSha256(`TC3${params.secretKey}`, date);
  const secretService = hmacSha256(secretDate, params.service);
  const secretSigning = hmacSha256(secretService, 'tc3_request');
  const signature = createHmac('sha256', secretSigning).update(stringToSign, 'utf8').digest('hex');

  return `TC3-HMAC-SHA256 Credential=${params.secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

function formatTencentHotwordList(words: readonly string[]): string | undefined {
  const cleaned: string[] = [];
  for (const raw of words) {
    // 腾讯云一句话识别 HotwordList 仅允许纯中英文或数字且单热词不超过 10 个字符
    const word = raw.replace(/[^A-Za-z0-9\u4e00-\u9fa5]/g, '').slice(0, 10);
    if (word.length >= 2) {
      cleaned.push(`${word}|10`);
    }
    if (cleaned.length >= 60) break;
  }
  return cleaned.length > 0 ? cleaned.join(',') : undefined;
}

async function callTencentSentenceRecognition(params: {
  secretId: string;
  secretKey: string;
  voiceFormat: 'm4a' | 'aac' | 'mp3' | 'wav';
  sourceUrl?: string;
  audioBuffer?: Buffer;
  hotwordList?: string;
  timeoutMs: number;
}): Promise<{
  ok: boolean;
  transcript: string;
  errorCode?: string;
  errorMessage?: string;
  timedOut?: boolean;
}> {
  const timestampSec = Math.floor(Date.now() / 1000);
  const bodyObj: Record<string, unknown> = {
    EngSerViceType: '16k_zh',
    VoiceFormat: params.voiceFormat,
    ...(params.hotwordList ? { HotwordList: params.hotwordList } : {}),
  };

  if (params.sourceUrl) {
    bodyObj.SourceType = 0;
    bodyObj.Url = params.sourceUrl;
  } else if (params.audioBuffer) {
    bodyObj.SourceType = 1;
    bodyObj.Data = params.audioBuffer.toString('base64');
    bodyObj.DataLen = params.audioBuffer.length;
  } else {
    return { ok: false, transcript: '', errorCode: 'EMPTY_SOURCE', errorMessage: '缺少音频数据' };
  }

  const payloadJson = JSON.stringify(bodyObj);
  const authorization = buildTc3AuthorizationHeader({
    secretId: params.secretId,
    secretKey: params.secretKey,
    host: TENCENT_ASR_HOST,
    service: TENCENT_ASR_SERVICE,
    action: TENCENT_ASR_ACTION,
    timestampSec,
    payloadJson,
  });

  try {
    const resp = await fetch(`https://${TENCENT_ASR_HOST}/`, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json; charset=utf-8',
        Host: TENCENT_ASR_HOST,
        'X-TC-Action': TENCENT_ASR_ACTION,
        'X-TC-Timestamp': String(timestampSec),
        'X-TC-Version': TENCENT_ASR_VERSION,
        ...(process.env.TENCENT_REGION?.trim()
          ? { 'X-TC-Region': process.env.TENCENT_REGION.trim() }
          : {}),
      },
      body: payloadJson,
      signal: AbortSignal.timeout(Math.max(params.timeoutMs, 10_000)),
    });

    if (!resp.ok) {
      return {
        ok: false,
        transcript: '',
        errorCode: `HTTP_${resp.status}`,
        errorMessage: `腾讯云语音识别 HTTP ${resp.status}`,
      };
    }

    const json = (await resp.json()) as TencentAsrApiResponse;
    const err = json.Response?.Error;
    if (err?.Code) {
      return {
        ok: false,
        transcript: '',
        errorCode: err.Code,
        errorMessage: err.Message || err.Code,
      };
    }

    return {
      ok: true,
      transcript: (json.Response?.Result ?? '').trim(),
    };
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      transcript: '',
      timedOut,
      errorCode: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
      errorMessage: timedOut ? '腾讯云语音识别超时' : '腾讯云语音识别网络异常',
    };
  }
}

async function ensureZhipuCompatibleAudio(audio: Buffer): Promise<{
  buffer: Buffer;
  format: 'mp3' | 'wav';
}> {
  const detected = detectAudioVoiceFormat(audio);
  if (detected === 'mp3' || detected === 'wav') {
    return { buffer: audio, format: detected };
  }

  // Zhipu glm-asr-2512 仅支持 mp3 / wav，将 m4a / aac 自动转码为 16kHz 单声道 wav
  const tag = randomUUID().slice(0, 8);
  const inPath = join(tmpdir(), `liberty_in_${tag}.${detected}`);
  const outPath = join(tmpdir(), `liberty_out_${tag}.wav`);
  try {
    await fs.writeFile(inPath, audio);
    try {
      await execFileAsync('ffmpeg', ['-y', '-i', inPath, '-ar', '16000', '-ac', '1', '-f', 'wav', outPath], {
        timeout: 8_000,
      });
    } catch {
      await execFileAsync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', inPath, outPath], {
        timeout: 8_000,
      });
    }
    const wavBuf = await fs.readFile(outPath);
    if (wavBuf.length > 44) {
      return { buffer: wavBuf, format: 'wav' };
    }
  } finally {
    await Promise.allSettled([fs.unlink(inPath), fs.unlink(outPath)]);
  }

  throw new Error('TRANSCODE_TO_WAV_FAILED');
}

async function callZhipuRecognition(audio: Buffer, model: string, words: string[], timeoutMs: number) {
  let uploadBuf: Buffer;
  let uploadFormat: 'mp3' | 'wav';
  try {
    const compat = await ensureZhipuCompatibleAudio(audio);
    uploadBuf = compat.buffer;
    uploadFormat = compat.format;
  } catch {
    return { ok: false, transcript: '', errorCode: 'ZHIPU_UNSUPPORTED_AUDIO' };
  }

  const cleanWords = words.map((w) => w.trim()).filter((w) => w.length > 0).slice(0, 100);
  const form = new FormData();
  form.set('model', model);
  form.set('file', new Blob([Uint8Array.from(uploadBuf)], { type: voiceMimeType(uploadFormat) }), `voice.${uploadFormat}`);
  if (cleanWords.length) form.set('hotwords', JSON.stringify(cleanWords));
  const base = (process.env.ZHIPU_BASE_URL?.trim() || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '');
  try {
    const response = await fetch(`${base}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.ZHIPU_API_KEY?.trim()}` },
      body: form,
      signal: AbortSignal.timeout(Math.max(timeoutMs, 20_000)),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      const errorCode = /余额不足|无可用资源包/.test(body?.error?.message || '')
        ? 'ZHIPU_NO_CREDIT'
        : `ZHIPU_HTTP_${response.status}`;
      return { ok: false, transcript: '', errorCode, errorMessage: body?.error?.message };
    }
    const data = (await response.json()) as { text?: string };
    return { ok: true, transcript: data.text?.trim() || '' };
  } catch (err) {
    return {
      ok: false,
      transcript: '',
      errorCode: 'ZHIPU_ASR_ERROR',
      timedOut: err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'),
    };
  }
}

async function resolveAudioBufferFromVoiceUrl(voiceUrl: string): Promise<Buffer | null> {
  try {
    const parsed = new URL(voiceUrl);
    if (parsed.pathname.startsWith('/api/v1/voice/local-object/')) {
      const key = parsed.pathname
        .slice('/api/v1/voice/local-object/'.length)
        .split('/')
        .map((s) => decodeURIComponent(s))
        .join('/');
      const localBuf = getLocalVoiceBuffer(key);
      if (localBuf) return localBuf;
    }

    const resp = await fetch(voiceUrl, { signal: AbortSignal.timeout(6_000) });
    if (!resp.ok) return null;
    const arr = await resp.arrayBuffer();
    if (arr.byteLength <= 0 || arr.byteLength > MAX_VOICE_BYTES) return null;
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

async function executeProtectedAsr(
  db: DbAdapter,
  userId: string,
  readAudio: () => Promise<Buffer | null>,
  runner: (ctx: {
    secretId: string;
    secretKey: string;
    hotwordList?: string;
    timeoutMs: number;
  }) => Promise<{
    ok: boolean;
    transcript: string;
    errorCode?: string;
    errorMessage?: string;
    timedOut?: boolean;
  }>
): Promise<
  | { status: 200; transcript: string; model: string }
  | { status: 400 | 422 | 429 | 502 | 503; message: string }
> {
  const secretId = process.env.TENCENT_SECRET_ID?.trim();
  const secretKey = process.env.TENCENT_SECRET_KEY?.trim();
  const glmModel = process.env.ZHIPU_API_KEY?.trim() && process.env.ZHIPU_ASR_MODEL?.trim();
  if (!glmModel && !(secretId && secretKey)) {
    return { status: 503, message: '语音识别服务密钥尚未配置，请直接输入文字。' };
  }

  if (activeUsers.has(userId)) {
    return { status: 429, message: '上一段语音正在识别，请稍候。' };
  }

  activeUsers.add(userId);
  try {
    const [config] = await db.query<{
      emergency_fallback: boolean;
      daily_user_quota: number;
      timeout_ms: number;
    }>('SELECT emergency_fallback, daily_user_quota, timeout_ms FROM public.ai_runtime_configs WHERE id = $1', [
      'global',
    ]);

    if (config?.emergency_fallback) {
      return { status: 503, message: 'AI 语音服务当前处于紧急降级保护模式，请直接输入文字。' };
    }

    const [usage] = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.ai_usage_logs
       WHERE user_id = $1 AND task_type = $2
         AND created_at >= (date_trunc('day', now(), 'Asia/Shanghai'))`,
      [userId, TASK_TYPE]
    );
    if (Number(usage?.count ?? 0) >= Number(config?.daily_user_quota ?? 100)) {
      return { status: 429, message: '今日语音识别配额已用完，请直接输入文字。' };
    }

    const words = await db.query<{ word: string }>(
      'SELECT word FROM public.asr_hotwords WHERE enabled = TRUE ORDER BY word ASC LIMIT 100'
    );
    const hotwordList = formatTencentHotwordList(words.map((w) => w.word));

    const start = Date.now();
    const timeoutMs = Number(config?.timeout_ms ?? 6000);
    let model = glmModel || TENCENT_ASR_MODEL_LABEL;
    let asrRes: Awaited<ReturnType<typeof runner>> = { ok: false, transcript: '' };
    let glmError = '';
    if (glmModel) {
      const audio = await readAudio();
      asrRes = audio
        ? await callZhipuRecognition(audio, glmModel, words.map((w) => w.word), timeoutMs)
        : { ok: false, transcript: '', errorCode: 'FETCH_VOICE_URL_FAILED' };
      if (!asrRes.ok) glmError = asrRes.errorCode || 'ZHIPU_ASR_ERROR';
    }
    if (!asrRes.ok && secretId && secretKey) {
      model = TENCENT_ASR_MODEL_LABEL;
      asrRes = await runner({ secretId, secretKey, hotwordList, timeoutMs });
    }

    await logAiUsage(db, {
      userId,
      taskType: TASK_TYPE,
      modelName: model,
      latencyMs: Date.now() - start,
      status: asrRes.timedOut
        ? 'timeout_degraded'
        : asrRes.ok && asrRes.transcript
          ? 'success'
          : 'error',
      degradeReason: asrRes.ok
        ? asrRes.transcript
          ? null
          : '未识别到有效语音内容'
        : `${asrRes.errorCode ?? 'ASR_ERR'}: ${(asrRes.errorMessage ?? '').slice(0, 120)}`,
      sanitizedHits: 0,
    });

    if (asrRes.timedOut) {
      return { status: 502, message: '语音识别超时，请重试或直接输入文字。' };
    }
    if (!asrRes.ok) {
      const messages: string[] = [];
      if (glmError === 'ZHIPU_NO_CREDIT') messages.push('智谱语音识别余额或资源包不足');
      if (asrRes.errorCode?.includes('UnauthorizedOperation')) messages.push('腾讯云账号缺少一句话识别权限');
      else if (asrRes.errorCode?.startsWith('AuthFailure')) messages.push('腾讯云语音识别凭据校验失败');
      if (messages.length) return { status: 503, message: messages.join('，') + '。请联系管理员或先输入文字。' };
      return { status: 502, message: '语音识别服务暂时不可用，请重试或直接输入文字。' };
    }
    if (!asrRes.transcript) {
      return { status: 422, message: '没有识别到清晰语音，请重新按住说话或直接输入文字。' };
    }

    return { status: 200, transcript: asrRes.transcript, model };
  } finally {
    activeUsers.delete(userId);
  }
}

/**
 * 通过 CloudBase voice 存储桶签名 URL 识别语音（优先传 SourceType=0 Url，若内网/本地源无法被远端直拉则自动回退 SourceType=1 二进制流）
 */
export async function transcribeVoiceFromUrl(
  db: DbAdapter,
  userId: string,
  voiceUrl: string
): Promise<
  | { status: 200; transcript: string; model: string }
  | { status: 400 | 422 | 429 | 502 | 503; message: string }
> {
  if (!isTrustedVoiceUrl(voiceUrl)) {
    return { status: 400, message: '仅允许解析本环境 CloudBase voice 存储桶生成的语音 URL。' };
  }

  let audioPromise: Promise<Buffer | null> | null = null;
  const readAudioOnce = () => {
    if (!audioPromise) {
      audioPromise = resolveAudioBufferFromVoiceUrl(voiceUrl);
    }
    return audioPromise;
  };

  return executeProtectedAsr(db, userId, readAudioOnce, async ({ secretId, secretKey, hotwordList, timeoutMs }) => {
    const audioBuf = await readAudioOnce();
    const detectedFormat: 'm4a' | 'aac' | 'mp3' | 'wav' = audioBuf
      ? detectAudioVoiceFormat(audioBuf)
      : 'm4a';

    const isPublicHttps = voiceUrl.startsWith('https://');
    if (isPublicHttps) {
      const urlAttempt = await callTencentSentenceRecognition({
        secretId,
        secretKey,
        voiceFormat: detectedFormat,
        sourceUrl: voiceUrl,
        hotwordList,
        timeoutMs,
      });
      if (urlAttempt.ok || !audioBuf) {
        return urlAttempt;
      }
      // 若因私有网关签名头或容器格式回退，使用已校验字节流二次兜底
      if (
        urlAttempt.errorCode?.includes('ErrorDownFile') ||
        urlAttempt.errorCode?.includes('InvalidParameterValue')
      ) {
        return callTencentSentenceRecognition({
          secretId,
          secretKey,
          voiceFormat: detectedFormat,
          audioBuffer: audioBuf,
          hotwordList,
          timeoutMs,
        });
      }
      return urlAttempt;
    }

    if (!audioBuf) {
      return { ok: false, transcript: '', errorCode: 'FETCH_VOICE_URL_FAILED', errorMessage: '无法读取语音 URL 文件' };
    }
    return callTencentSentenceRecognition({
      secretId,
      secretKey,
      voiceFormat: detectedFormat,
      audioBuffer: audioBuf,
      hotwordList,
      timeoutMs,
    });
  });
}

export async function transcribeVoice(
  db: DbAdapter,
  userId: string,
  audioBase64: string,
  audioFormat: 'mp3' | 'wav' | 'm4a' | 'aac' = 'm4a'
): Promise<
  | { status: 200; transcript: string; model: string }
  | { status: 400 | 422 | 429 | 502 | 503; message: string }
> {
  const audio = decodeCanonicalBase64(audioBase64);
  if (!audio) {
    return { status: 400, message: '录音格式无效，请重新录音。' };
  }
  if (audio.length > MAX_VOICE_BYTES) {
    return { status: 400, message: '录音文件超过 3MB 上限，请控制在 30 秒内。' };
  }

  const detected = detectAudioVoiceFormat(audio);
  const voiceFormat = audioFormat === 'm4a' && detected === 'aac' ? 'aac' : detected || audioFormat;

  return executeProtectedAsr(db, userId, async () => audio, ({ secretId, secretKey, hotwordList, timeoutMs }) =>
    callTencentSentenceRecognition({
      secretId,
      secretKey,
      voiceFormat,
      audioBuffer: audio,
      hotwordList,
      timeoutMs,
    })
  );
}
