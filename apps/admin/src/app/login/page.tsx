'use client';

import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';
import { adminFetch, setStoredAdminToken } from '@/lib/admin-api';

export default function AdminLoginPage() {
  const router = useRouter();
  const userId = useId();
  const passId = useId();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await adminFetch<{ ok: boolean; token: string }>('/auth/login', {
        method: 'POST',
        jsonBody: { username, password },
      });
      if (res.token) {
        setStoredAdminToken(res.token);
      }
      router.push('/overview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '登录验证失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="w-full max-w-md rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-8 shadow-sm">
        <div className="flex items-center gap-2.5 text-[#1d6b52]">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-xs font-semibold tracking-wider uppercase">
            LIBERTY OS · Web Governance Console
          </span>
        </div>

        <h1 className="mt-3 text-2xl font-bold text-[#18201b]">内置固定管理员登录</h1>
        <p className="mt-1.5 text-xs leading-relaxed text-[#5b645e]">
          服务端环境变量（<code className="rounded bg-[#efede6] px-1">ADMIN_USERNAME</code> +{' '}
          <code className="rounded bg-[#efede6] px-1">ADMIN_PASSWORD_HASH</code>）直读单管理员机制，无多管理员注册或
          RBAC 角色表；连续输错 5 次触发 15 分钟冷却锁定。
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          <div>
            <label htmlFor={userId} className="block text-xs font-medium text-[#5b645e]">
              内置管理员账号
            </label>
            <input
              id={userId}
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2.5 text-sm focus:border-[#1d6b52] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={passId} className="block text-xs font-medium text-[#5b645e]">
              管理员密码（scrypt 常量时间校验）
            </label>
            <input
              id={passId}
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入服务端配置的管理员口令"
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2.5 text-sm focus:border-[#1d6b52] focus:outline-none"
            />
          </div>

          {errorMsg ? (
            <div role="alert" className="rounded-xl bg-[#faeae3] px-3.5 py-2.5 text-xs font-medium text-[#b85d3b]">
              {errorMsg}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#1d6b52] py-2.5 text-sm font-semibold text-white hover:bg-[#16533f] disabled:opacity-60"
          >
            {submitting ? '正在校验安全会话...' : '进入管理后台'}
          </button>
        </form>
      </section>
    </main>
  );
}
