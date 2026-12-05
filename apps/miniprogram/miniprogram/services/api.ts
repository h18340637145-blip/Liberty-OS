import { MP_ENV_CONFIG } from '../config/env';

export const CLOUDBASE_ENV_ID = MP_ENV_CONFIG.cloudbaseEnvId;
export const CLOUDRUN_SERVICE_NAME = MP_ENV_CONFIG.cloudrunServiceName;
export const HTTPS_API_BASE = MP_ENV_CONFIG.httpsApiBaseUrl;
export const LOCAL_DEV_API_BASE = MP_ENV_CONFIG.localDevApiBase;

const TOKEN_STORAGE_KEY = 'liberty_mp_token';
const BOOTSTRAP_STORAGE_KEY = 'liberty_mp_bootstrap';
const DEV_MODE_STORAGE_KEY = 'liberty_mp_use_local_api';

export interface BootstrapConfigPayload {
  configVersion: string;
  buckets: Array<{
    code: string;
    name: string;
    default_ratio_bp: number;
    is_annual_rollover: boolean;
  }>;
  categories: Array<{
    code: string;
    name: string;
    direction: string;
    bucket_code: string;
    sub_categories: string[];
    optional_scene_code: string | null;
  }>;
  announcements: Array<{
    id: string;
    title: string;
    announcement_type: string;
    position: string;
  }>;
}

interface CloudContainerResponse<T> {
  statusCode: number;
  data: T;
}

interface WxCloudBridge {
  callContainer?: <T>(opts: {
    config: { env: string };
    path: string;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    header: Record<string, string>;
    data?: Record<string, unknown> | string;
    timeout?: number;
    success: (res: CloudContainerResponse<T>) => void;
    fail: (err: { errMsg?: string }) => void;
  }) => void;
}

let redirectingToLogin = false;

export function getMpToken(): string {
  const val = wx.getStorageSync(TOKEN_STORAGE_KEY);
  return typeof val === 'string' ? val : '';
}

export function setMpToken(token: string): void {
  wx.setStorageSync(TOKEN_STORAGE_KEY, token);
  redirectingToLogin = false;
}

export function clearMpToken(): void {
  wx.removeStorageSync(TOKEN_STORAGE_KEY);
}

function handleExpiredSession(requestToken: string): Error {
  if (requestToken === getMpToken() && !redirectingToLogin) {
    clearMpToken();
    const current = getCurrentPages().slice(-1)[0];
    if (current?.route !== 'pages/login/index') {
      redirectingToLogin = true;
      wx.reLaunch({
        url: '/pages/login/index',
        fail: () => { redirectingToLogin = false; },
      });
    }
  }
  return new Error('登录状态已失效，请重新微信授权登录');
}

export function getCachedBootstrap(): BootstrapConfigPayload | null {
  const val = wx.getStorageSync(BOOTSTRAP_STORAGE_KEY);
  if (val && typeof val === 'object' && 'configVersion' in val) {
    return val as BootstrapConfigPayload;
  }
  return null;
}

export async function requestApi<T>(options: {
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  data?: Record<string, unknown>;
  skipAuthRedirect?: boolean;
  timeout?: number;
  responseType?: 'text';
}): Promise<T> {
  const method = options.method ?? 'GET';
  const token = getMpToken();
  const useLocal = Boolean(wx.getStorageSync(DEV_MODE_STORAGE_KEY)) || MP_ENV_CONFIG.transportMode === 'local';
  const mode = useLocal ? 'local' : MP_ENV_CONFIG.transportMode;
  const httpBase = useLocal ? LOCAL_DEV_API_BASE : HTTPS_API_BASE;
  const timeout = options.timeout ?? 15_000;
  const path = `/api/v1${options.path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-WX-SERVICE': CLOUDRUN_SERVICE_NAME,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const wxCloud = (wx as unknown as { cloud?: WxCloudBridge }).cloud;

  const requestHttp = (remaining: number) => new Promise<CloudContainerResponse<T>>((resolve, reject) => {
    if (!httpBase || remaining <= 0) {
      reject(new Error(remaining <= 0 ? '网络请求超时' : '未配置 HTTPS 服务地址'));
      return;
    }
    wx.request({
      url: `${httpBase}${path}`,
      method,
      header: headers,
      data: options.data,
      timeout: remaining,
      ...(options.responseType === 'text' ? { dataType: 'text', responseType: 'text' } : {}),
      success: (res) => resolve({ statusCode: res.statusCode, data: res.data as T }),
      fail: (err) => reject(new Error(err.errMsg || '网络请求失败')),
    });
  });

  let res: CloudContainerResponse<T>;
  if ((mode === 'auto' || mode === 'cloudrun') && wxCloud?.callContainer) {
    const startedAt = Date.now();
    try {
      res = await new Promise<CloudContainerResponse<T>>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('网络请求超时')), timeout);
        try {
          wxCloud.callContainer!<T>({
            config: { env: CLOUDBASE_ENV_ID },
            path, method, header: headers, data: options.data, timeout,
            success: (value) => { clearTimeout(timer); resolve(value); },
            fail: (err) => { clearTimeout(timer); reject(new Error(err.errMsg || '云托管请求失败')); },
          });
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });
    } catch (err) {
      // 写请求可能已经提交，不能在另一条通道重复发送。
      if (mode !== 'auto' || method !== 'GET' || !httpBase) throw err;
      res = await requestHttp(timeout - (Date.now() - startedAt));
    }
  } else {
    if (mode === 'cloudrun') throw new Error('当前设备无法使用云托管服务');
    res = await requestHttp(timeout);
  }

  if (res.statusCode === 401 && !options.skipAuthRedirect) throw handleExpiredSession(token);

  if (res.statusCode >= 400) {
    let errPayload = res.data as unknown as { message?: string };
    if (typeof res.data === 'string') {
      try { errPayload = JSON.parse(res.data) as { message?: string }; } catch { /* 非 JSON 响应 */ }
    }
    throw new Error(errPayload?.message || `请求异常 (${res.statusCode})`);
  }

  return res.data;
}

export async function loginWithWeChat(): Promise<void> {
  const loginRes = await new Promise<{ code: string }>((resolve, reject) => {
    wx.login({
      success: (r) => {
        if (r.code) resolve({ code: r.code });
        else reject(new Error('未获取到微信登录凭证 code'));
      },
      fail: (err) => reject(new Error(err.errMsg || '微信登录调用失败')),
    });
  });

  const auth = await requestApi<{ accessToken: string }>({
    path: '/auth/wechat-login',
    method: 'POST',
    data: { code: loginRes.code },
    skipAuthRedirect: true,
  });

  setMpToken(auth.accessToken);
}

export async function syncBootstrapConfig(): Promise<BootstrapConfigPayload | null> {
  try {
    const boot = await requestApi<BootstrapConfigPayload>({
      path: '/config/bootstrap',
      method: 'GET',
      skipAuthRedirect: true,
    });
    const cached = getCachedBootstrap();
    if (!cached || cached.configVersion !== boot.configVersion) {
      wx.setStorageSync(BOOTSTRAP_STORAGE_KEY, boot);
    }
    return boot;
  } catch {
    return getCachedBootstrap();
  }
}

export function centsToYuanText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '--';
  return (cents / 100).toFixed(2);
}

export function yuanInputToCents(raw: string): number {
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function readRecordingBase64(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(String(res.data)),
      fail: () => reject(new Error('读取本地录音文件失败，请重新录制。')),
    });
  });
}

export interface VoiceUploadResult {
  bucket: string;
  objectKey: string;
  url: string;
  expiresIn: number;
}

/**
 * 上传本地录音文件至后端 /api/v1/voice/upload，存入 CloudBase voice 存储桶并返回访问 url
 */
export async function uploadVoiceFile(localPath: string): Promise<VoiceUploadResult> {
  const fileName = `voice_${Date.now()}.mp3`;
  const token = getMpToken();
  const useLocal = Boolean(wx.getStorageSync(DEV_MODE_STORAGE_KEY)) || MP_ENV_CONFIG.transportMode === 'local';
  const useHttpsDirect = MP_ENV_CONFIG.transportMode === 'https';
  const uploadBase = useLocal ? LOCAL_DEV_API_BASE : HTTPS_API_BASE;
  const wxCloud = (wx as unknown as { cloud?: WxCloudBridge }).cloud;

  if (!useLocal && !useHttpsDirect && wxCloud && typeof wxCloud.callContainer === 'function') {
    const audioBase64 = await readRecordingBase64(localPath);

    return requestApi<VoiceUploadResult>({
      path: '/voice/upload',
      method: 'POST',
      data: { fileName, audioBase64 },
      timeout: 25_000,
    });
  }

  if (MP_ENV_CONFIG.transportMode === 'cloudrun' && !useLocal) throw new Error('当前设备无法使用云托管服务');
  if (!uploadBase) throw new Error('未配置录音上传服务地址');

  return new Promise<VoiceUploadResult>((resolve, reject) => {
    wx.uploadFile({
      url: `${uploadBase}/api/v1/voice/upload`,
      filePath: localPath,
      name: 'file',
      timeout: 25_000,
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (res) => {
        if (res.statusCode === 401) {
          reject(handleExpiredSession(token));
          return;
        }
        try {
          const parsed = JSON.parse(res.data) as VoiceUploadResult & { message?: string };
          if (res.statusCode >= 400 || !parsed.url) {
            reject(new Error(parsed.message || `录音上传失败 (${res.statusCode})`));
            return;
          }
          resolve(parsed);
        } catch {
          reject(new Error('解析录音上传响应失败'));
        }
      },
      fail: (err) => reject(new Error(err.errMsg || '上传录音文件失败')),
    });
  });
}
