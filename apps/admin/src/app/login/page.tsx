'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';
import { LibertyMark } from '@/components/LibertyMark';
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
    <main id="main-content" className="flex min-h-screen items-center justify-center p-6">
      <section className="enter-hero w-full max-w-[440px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-8">
        <div className="flex items-center gap-3">
          <LibertyMark className="h-8 w-8" />
          <div>
            <div className="text-sm font-bold text-[var(--ink-strong)]">Liberty OS</div>
            <div className="text-[13px] font-medium text-[var(--ink-muted)]">Web 脱敏治理与只读审计后台</div>
          </div>
        </div>

        <h1 className="mt-5 text-2xl font-bold text-[var(--ink-strong)]">验证内置管理员身份</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-muted)]">
          管理端直读服务端固定账号（<code className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs">ADMIN_USERNAME</code>），连续输错 5 次自动触发 15 分钟冷却锁定。
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          <div>
            <label htmlFor={userId} className="block text-[13px] font-medium text-[var(--ink-muted)]">
              管理员账号
            </label>
            <input
              id={userId}
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label htmlFor={passId} className="block text-[13px] font-medium text-[var(--ink-muted)]">
              管理员口令（scrypt 常量时间比对）
            </label>
            <input
              id={passId}
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入服务端配置的管理员口令"
              className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 py-2.5 text-sm"
            />
          </div>

          {errorMsg ? (
            <div
              role="alert"
              className="rounded-xl border border-[#ebc9bc] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--danger-terra)]"
            >
              {errorMsg}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 w-full rounded-xl bg-[var(--brand-color)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-60"
          >
            <span className={`btn-label-morph ${submitting ? 'is-busy' : ''}`}>
              <span>{submitting ? '正在核验安全会话…' : '登录进入工作台'}</span>
              {!submitting ? <span className="m-arrow" aria-hidden="true">→</span> : null}
            </span>
          </button>
        </form>
      </section>
    </main>
  );
}
