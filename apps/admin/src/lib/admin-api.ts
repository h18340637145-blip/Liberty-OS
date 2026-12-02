const ADMIN_TOKEN_KEY = 'liberty_admin_session_token';

function resolveApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  return (configured || 'http://localhost:3001').replace(/\/+$/, '');
}

export function getStoredAdminToken(): string {
  if (typeof window === 'undefined') return '';
  return window.sessionStorage.getItem(ADMIN_TOKEN_KEY) ?? '';
}

export function setStoredAdminToken(token: string): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
}

export function clearStoredAdminToken(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
}

export async function adminFetch<T>(
  path: string,
  init?: RequestInit & { jsonBody?: unknown }
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.jsonBody !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getStoredAdminToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const resp = await fetch(`${resolveApiBaseUrl()}/api/admin/v1${path}`, {
    ...init,
    headers,
    credentials: 'include',
    body: init?.jsonBody !== undefined ? JSON.stringify(init.jsonBody) : init?.body,
  });

  if (resp.status === 401 && !path.startsWith('/auth/login')) {
    clearStoredAdminToken();
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.assign('/login/');
    }
    throw new Error('管理端会话已过期或未登录');
  }

  if (!resp.ok) {
    const errJson = (await resp.json().catch(() => null)) as { message?: string } | null;
    throw new Error(errJson?.message || `管理接口异常 (${resp.status})`);
  }

  const contentType = resp.headers.get('content-type') || '';
  if (contentType.includes('text/csv')) {
    return (await resp.text()) as unknown as T;
  }
  return (await resp.json()) as T;
}

export function downloadCsvText(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatAdminDateTime(raw: string | null | undefined): string {
  if (!raw) return '--';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('zh-CN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
