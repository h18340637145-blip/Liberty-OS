export const CLOUDBASE_ENV_ID = 'liberty-d7gdoydpg92d5d766';
export const CLOUDRUN_SERVICE_NAME = 'liberty-api';
export const LOCAL_DEV_API_BASE = 'http://localhost:3001';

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
    success: (res: CloudContainerResponse<T>) => void;
    fail: (err: { errMsg?: string }) => void;
  }) => void;
}

export function getMpToken(): string {
  const val = wx.getStorageSync(TOKEN_STORAGE_KEY);
  return typeof val === 'string' ? val : '';
}

export function setMpToken(token: string): void {
  wx.setStorageSync(TOKEN_STORAGE_KEY, token);
}

export function clearMpToken(): void {
  wx.removeStorageSync(TOKEN_STORAGE_KEY);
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
}): Promise<T> {
  const method = options.method ?? 'GET';
  const token = getMpToken();
  const useLocal = Boolean(wx.getStorageSync(DEV_MODE_STORAGE_KEY));
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-WX-SERVICE': CLOUDRUN_SERVICE_NAME,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const wxCloud = (wx as unknown as { cloud?: WxCloudBridge }).cloud;

  const res = await new Promise<CloudContainerResponse<T>>((resolve, reject) => {
    if (!useLocal && wxCloud && typeof wxCloud.callContainer === 'function') {
      wxCloud.callContainer<T>({
        config: { env: CLOUDBASE_ENV_ID },
        path: `/api/v1${options.path}`,
        method,
        header: headers,
        data: options.data,
        success: (r) => resolve(r),
        fail: () => {
          // Fallback to local HTTP dev server in simulator when CloudRun container is offline locally
          wx.request({
            url: `${LOCAL_DEV_API_BASE}/api/v1${options.path}`,
            method,
            header: headers,
            data: options.data,
            success: (httpRes) =>
              resolve({ statusCode: httpRes.statusCode, data: httpRes.data as T }),
            fail: (httpErr) => reject(new Error(httpErr.errMsg || '网络请求失败')),
          });
        },
      });
      return;
    }

    wx.request({
      url: `${LOCAL_DEV_API_BASE}/api/v1${options.path}`,
      method,
      header: headers,
      data: options.data,
      success: (httpRes) =>
        resolve({ statusCode: httpRes.statusCode, data: httpRes.data as T }),
      fail: (httpErr) => reject(new Error(httpErr.errMsg || '网络请求失败')),
    });
  });

  if (res.statusCode === 401 && !options.skipAuthRedirect) {
    clearMpToken();
    wx.reLaunch({ url: '/pages/login/index' });
    throw new Error('登录状态已失效，请重新微信授权登录');
  }

  if (res.statusCode >= 400) {
    const errPayload = res.data as unknown as { message?: string };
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
