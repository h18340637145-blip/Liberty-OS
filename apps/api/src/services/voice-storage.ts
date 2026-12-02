import { randomUUID } from 'node:crypto';
import type { DbAdapter } from '../db/client';

export const VOICE_BUCKET_ID = 'voice';
export const MAX_VOICE_BYTES = 3 * 1024 * 1024; // 3 MB（覆盖 30 秒录音及语音识别上限）
export const MAX_VOICE_BASE64_LENGTH = 4_200_000;
export const VOICE_SIGNED_URL_EXPIRES_SEC = 3600;
export const TEMP_OBJECT_TTL_HOURS = 24;

const localVoiceStore = new Map<string, Buffer>();

export function decodeCanonicalBase64(input: string): Buffer | null {
  const normalized = input.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '').replace(/\s+/g, '');
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    return null;
  }
  const buf = Buffer.from(normalized, 'base64');
  if (!buf.length || buf.toString('base64') !== normalized) {
    return null;
  }
  return buf;
}

/**
 * 根据音频文件头魔数检测真实编码封装：
 * - iOS 微信录制 M4A/MP4 容器包含 'ftyp' box -> 'm4a'
 * - Android / 开发者工具录制 AAC ADTS 帧以 0xFFF1 / 0xFFF9 开头 -> 'aac'
 * - WAV RIFF -> 'wav'
 * - MP3 ID3 / MPEG frame -> 'mp3'
 */
export function detectAudioVoiceFormat(buf: Buffer): 'm4a' | 'aac' | 'mp3' | 'wav' {
  if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return 'm4a';
  }
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1]! & 0xf0) === 0xf0 && (buf[1]! & 0x06) === 0x00) {
    return 'aac';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'RIFF') {
    return 'wav';
  }
  if (
    buf.length >= 3 &&
    (buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0))
  ) {
    return 'mp3';
  }
  return 'm4a';
}

function encodeObjectPath(objectKey: string): string {
  return objectKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function getLocalVoiceBuffer(objectKey: string): Buffer | null {
  return localVoiceStore.get(objectKey) ?? null;
}

export function isTrustedVoiceUrl(voiceUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(voiceUrl);
  } catch {
    return false;
  }

  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (parsed.protocol === 'https:') {
    if (envId && parsed.hostname === `${envId}.api.tcloudbasegateway.com`) {
      return (
        parsed.pathname.startsWith(`/v1/storages/object/sign/${VOICE_BUCKET_ID}/`) ||
        parsed.pathname.startsWith(`/v1/storages/object/${VOICE_BUCKET_ID}/`)
      );
    }
    if (
      parsed.hostname.endsWith('.api.tcloudbasegateway.com') &&
      (parsed.pathname.startsWith(`/v1/storages/object/sign/${VOICE_BUCKET_ID}/`) ||
        parsed.pathname.startsWith(`/v1/storages/object/${VOICE_BUCKET_ID}/`))
    ) {
      return !isProd || !envId;
    }
    if (
      (parsed.hostname.endsWith('.tcb.qcloud.la') || parsed.hostname.endsWith('.myqcloud.com')) &&
      parsed.pathname.includes(`/${VOICE_BUCKET_ID}/`)
    ) {
      return true;
    }
    const apiPublicOrigin = process.env.API_PUBLIC_URL?.trim();
    if (apiPublicOrigin) {
      try {
        const pub = new URL(apiPublicOrigin);
        if (parsed.origin === pub.origin && parsed.pathname.startsWith('/api/v1/voice/local-object/')) {
          return true;
        }
      } catch {
        // ignore invalid API_PUBLIC_URL
      }
    }
  }

  if (!isProd && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
    return parsed.pathname.startsWith('/api/v1/voice/local-object/');
  }

  return false;
}

export function voiceMimeType(format: ReturnType<typeof detectAudioVoiceFormat>): string {
  return format === 'mp3' ? 'audio/mpeg' : format === 'm4a' ? 'audio/mp4' : `audio/${format}`;
}

export async function deleteStorageObject(bucketId: string, objectKey: string): Promise<{
  ok: boolean;
  errorMessage?: string;
}> {
  localVoiceStore.delete(objectKey);

  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const apiKey = process.env.CLOUDBASE_API_KEY?.trim();
  const forceLocal = process.env.LIBERTY_FORCE_LOCAL_STORAGE === '1';

  if (!forceLocal && envId && apiKey) {
    const gatewayBase = `https://${envId}.api.tcloudbasegateway.com`;
    const encodedPath = encodeObjectPath(objectKey);
    try {
      const resp = await fetch(`${gatewayBase}/v1/storages/object/${encodeURIComponent(bucketId)}/${encodedPath}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok && resp.status !== 404) {
        return { ok: false, errorMessage: `HTTP_${resp.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, errorMessage: err instanceof Error ? err.message : 'DELETE_NETWORK_ERROR' };
    }
  }

  return { ok: true };
}

export async function recordTempStorageObject(
  db: DbAdapter | undefined,
  params: {
    bucketId: string;
    objectKey: string;
    ownerUserId: string | null;
    purpose: 'voice_temp' | 'import_temp' | 'export_temp';
    byteSize: number;
    mimeType: string;
    ttlHours?: number;
  }
): Promise<void> {
  if (!db) return;
  const expiresAt = new Date(Date.now() + (params.ttlHours ?? TEMP_OBJECT_TTL_HOURS) * 3600 * 1000).toISOString();
  try {
    await db.exec(
      `INSERT INTO public.storage_objects
         (id, bucket_id, object_key, owner_user_id, purpose, byte_size, mime_type, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8)
       ON CONFLICT (bucket_id, object_key) DO UPDATE SET
         status = 'active',
         byte_size = EXCLUDED.byte_size,
         expires_at = EXCLUDED.expires_at,
         cleaned_at = NULL`,
      [
        `so_${randomUUID().slice(0, 12)}`,
        params.bucketId,
        params.objectKey,
        params.ownerUserId,
        params.purpose,
        params.byteSize,
        params.mimeType,
        expiresAt,
      ]
    );
  } catch {
    // Non-blocking if storage_objects table is not yet migrated in an external test harness
  }
}

export async function cleanupTempStorageAndImports(
  db: DbAdapter,
  options?: { forceAllActive?: boolean }
): Promise<{
  scannedCount: number;
  cleanedImportsCount: number;
  cleanedStorageObjectsCount: number;
  failedObjectsCount: number;
}> {
  const uncleanedImports = await db.query<{ id: string; storage_key: string | null }>(
    'SELECT id, storage_key FROM public.import_jobs WHERE cleaned_at IS NULL'
  );

  let expiredObjects: Array<{ id: string; bucket_id: string; object_key: string }> = [];
  try {
    expiredObjects = options?.forceAllActive
      ? await db.query<{ id: string; bucket_id: string; object_key: string }>(
          "SELECT id, bucket_id, object_key FROM public.storage_objects WHERE status = 'active' ORDER BY created_at ASC LIMIT 200"
        )
      : await db.query<{ id: string; bucket_id: string; object_key: string }>(
          "SELECT id, bucket_id, object_key FROM public.storage_objects WHERE status = 'active' AND expires_at <= now() ORDER BY expires_at ASC LIMIT 200"
        );
  } catch {
    expiredObjects = [];
  }

  let cleanedStorageObjectsCount = 0;
  let failedObjectsCount = 0;

  for (const obj of expiredObjects) {
    const del = await deleteStorageObject(obj.bucket_id, obj.object_key);
    if (del.ok) {
      cleanedStorageObjectsCount++;
      await db.exec(
        "UPDATE public.storage_objects SET status = 'cleaned', cleaned_at = now(), last_error = NULL WHERE id = $1",
        [obj.id]
      );
    } else {
      failedObjectsCount++;
      await db.exec(
        "UPDATE public.storage_objects SET status = 'delete_failed', last_error = $2 WHERE id = $1",
        [obj.id, del.errorMessage ?? 'DELETE_FAILED']
      );
    }
  }

  if (uncleanedImports.length > 0) {
    await db.exec(
      "UPDATE public.import_jobs SET cleaned_at = now(), status = CASE WHEN status = 'completed' THEN 'cleaned' ELSE status END WHERE cleaned_at IS NULL"
    );
  }

  return {
    scannedCount: uncleanedImports.length + expiredObjects.length,
    cleanedImportsCount: uncleanedImports.length,
    cleanedStorageObjectsCount,
    failedObjectsCount,
  };
}

export async function uploadVoiceToBucket(params: {
  db?: DbAdapter;
  userId: string;
  audioBuffer: Buffer;
  fileName?: string;
  requestOrigin?: string;
}): Promise<
  | {
      ok: true;
      bucket: string;
      objectKey: string;
      url: string;
      expiresIn: number;
    }
  | {
      ok: false;
      status: 400 | 413 | 502 | 503;
      message: string;
    }
> {
  if (!params.audioBuffer.length) {
    return { ok: false, status: 400, message: '录音文件为空，请重新录制。' };
  }
  if (params.audioBuffer.length > MAX_VOICE_BYTES) {
    return { ok: false, status: 413, message: '录音文件超过 3MB 上限，请控制在 30 秒内。' };
  }

  const safeUser = params.userId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'anon';
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const format = detectAudioVoiceFormat(params.audioBuffer);
  const mime = voiceMimeType(format);
  const objectKey = `${safeUser}/${day}/voice_${Date.now()}_${randomUUID().slice(0, 8)}.${format}`;

  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const apiKey = process.env.CLOUDBASE_API_KEY?.trim();
  const forceLocal = process.env.LIBERTY_FORCE_LOCAL_STORAGE === '1';

  if (!forceLocal && envId && apiKey) {
    const gatewayBase = `https://${envId}.api.tcloudbasegateway.com`;
    const encodedPath = encodeObjectPath(objectKey);
    const bytes = new Uint8Array(params.audioBuffer.byteLength);
    bytes.set(params.audioBuffer);

    try {
      const uploadResp = await fetch(
        `${gatewayBase}/v1/storages/object/${VOICE_BUCKET_ID}/${encodedPath}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': mime,
            'x-upsert': 'true',
          },
          body: bytes,
          signal: AbortSignal.timeout(10_000),
        }
      );

      if (!uploadResp.ok) {
        return {
          ok: false,
          status: 502,
          message: `上传语音至 CloudBase voice 存储桶失败（HTTP ${uploadResp.status}）`,
        };
      }

      const signResp = await fetch(
        `${gatewayBase}/v1/storages/object/sign/${VOICE_BUCKET_ID}/${encodedPath}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ expiresIn: VOICE_SIGNED_URL_EXPIRES_SEC }),
          signal: AbortSignal.timeout(8_000),
        }
      );

      if (!signResp.ok) {
        return {
          ok: false,
          status: 502,
          message: `生成语音文件访问链接失败（HTTP ${signResp.status}）`,
        };
      }

      const signJson = (await signResp.json()) as {
        signedURL?: string;
        fullSignedURL?: string;
      };

      const resolvedUrl =
        signJson.fullSignedURL?.trim() ||
        (signJson.signedURL?.startsWith('http')
          ? signJson.signedURL.trim()
          : signJson.signedURL
            ? `${gatewayBase}${signJson.signedURL.startsWith('/') ? '' : '/'}${signJson.signedURL}`
            : '');

      if (!resolvedUrl) {
        return { ok: false, status: 502, message: '未获取到有效的语音文件签名 URL' };
      }

      await recordTempStorageObject(params.db, {
        bucketId: VOICE_BUCKET_ID,
        objectKey,
        ownerUserId: params.userId,
        purpose: 'voice_temp',
        byteSize: params.audioBuffer.byteLength,
        mimeType: mime,
      });

      return {
        ok: true,
        bucket: VOICE_BUCKET_ID,
        objectKey,
        url: resolvedUrl,
        expiresIn: VOICE_SIGNED_URL_EXPIRES_SEC,
      };
    } catch {
      return { ok: false, status: 502, message: '连接 CloudBase voice 存储桶异常，请稍后重试。' };
    }
  }

  if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_IN_MEMORY_VOICE_STORAGE) {
    return { ok: false, status: 503, message: '服务端尚未配置对象存储环境变量。' };
  }

  // 本地开发、自建轻量模式与单测模式：写入受限内存桶并返回本地可访问 URL
  if (localVoiceStore.size >= 50) {
    const oldestKey = localVoiceStore.keys().next().value;
    if (oldestKey) localVoiceStore.delete(oldestKey);
  }
  localVoiceStore.set(objectKey, Buffer.from(params.audioBuffer));

  await recordTempStorageObject(params.db, {
    bucketId: VOICE_BUCKET_ID,
    objectKey,
    ownerUserId: params.userId,
    purpose: 'voice_temp',
    byteSize: params.audioBuffer.byteLength,
    mimeType: mime,
  });

  const origin = (params.requestOrigin || process.env.API_PUBLIC_URL || 'http://localhost:3001').replace(
    /\/+$/,
    ''
  );
  return {
    ok: true,
    bucket: VOICE_BUCKET_ID,
    objectKey,
    url: `${origin}/api/v1/voice/local-object/${encodeObjectPath(objectKey)}`,
    expiresIn: VOICE_SIGNED_URL_EXPIRES_SEC,
  };
}
