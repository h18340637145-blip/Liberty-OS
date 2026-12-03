'use client';

import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BellRing,
  Bot,
  FileSpreadsheet,
  LogOut,
  ScrollText,
  Sliders,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { LibertyMark } from '@/components/LibertyMark';
import { adminFetch, clearStoredAdminToken } from '@/lib/admin-api';

const NAV_ITEMS = [
  { href: '/overview', label: '后台数据总览', icon: Activity },
  { href: '/users', label: '用户与家庭空间', icon: Users },
  { href: '/reconcile', label: '导入与账务核对', icon: FileSpreadsheet },
  { href: '/configs', label: '字典与全局参数', icon: Sliders },
  { href: '/ai', label: 'AI 规则与复盘监控', icon: Bot },
  { href: '/jobs', label: '清理巡检与公告', icon: BellRing },
  { href: '/audit', label: '管理员会话与审计', icon: ScrollText },
] as const;

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const sessionQuery = useQuery({
    queryKey: ['admin-session'],
    queryFn: () =>
      adminFetch<{
        authenticated: boolean;
        username: string;
        idleMinutes: number;
      }>('/auth/session'),
    retry: false,
  });

  const handleLogout = async () => {
    try {
      await adminFetch('/auth/logout', { method: 'POST' });
    } finally {
      clearStoredAdminToken();
      router.push('/login');
    }
  };

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="w-full shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 md:w-64 md:border-r md:border-b-0">
        <div className="mb-6 flex items-start gap-3">
          <LibertyMark className="mt-0.5 h-8 w-8 shrink-0" />
          <div>
            <div className="text-base font-bold tracking-tight text-[var(--ink-strong)]">Liberty OS</div>
            <div className="text-[13px] font-medium text-[var(--ink-muted)]">脱敏治理与审计工作台</div>
          </div>
        </div>

        <nav aria-label="后台主导航" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`nav-item-link relative flex min-h-10 items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium ${
                  active
                    ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand-color)]'
                    : 'text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-strong)]'
                }`}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-[var(--brand-color)]"
                  />
                ) : null}
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-8 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3.5 text-[13px]">
          <div className="font-semibold text-[var(--ink-strong)]">
            当前会话：{sessionQuery.data?.username ?? '校验中...'}
          </div>
          <div className="mt-0.5 text-xs text-[var(--ink-muted)] tabular-nums">
            单管理员模式 · 空闲 {sessionQuery.data?.idleMinutes ?? 30} 分钟过期
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="mt-3 inline-flex min-h-8 items-center gap-1.5 text-xs font-semibold text-[var(--danger-terra)] hover:underline"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出管理会话
          </button>
        </div>
      </aside>

      <main id="main-content" className="flex-1 px-6 py-7 md:px-10 md:py-8">
        <div className="mx-auto w-full max-w-[1320px]">{children}</div>
      </main>
    </div>
  );
}
