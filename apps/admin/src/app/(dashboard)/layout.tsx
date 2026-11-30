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
import { adminFetch, clearStoredAdminToken } from '@/lib/admin-api';

const NAV_ITEMS = [
  { href: '/overview', label: '后台数据总览', icon: Activity },
  { href: '/users', label: '用户与默认账本', icon: Users },
  { href: '/reconcile', label: '账单导入与账务核对', icon: FileSpreadsheet },
  { href: '/configs', label: '字典与全局参数', icon: Sliders },
  { href: '/ai', label: 'AI 规则与语音热词', icon: Bot },
  { href: '/jobs', label: '清理巡检与系统公告', icon: BellRing },
  { href: '/audit', label: '管理员会话与只读审计', icon: ScrollText },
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
      <aside className="w-full shrink-0 border-b border-[#e1ded4] bg-[#fdfcf9] p-5 md:w-64 md:border-r md:border-b-0">
        <div className="mb-6">
          <div className="text-xs font-bold tracking-widest text-[#1d6b52] uppercase">LIBERTY OS</div>
          <div className="mt-0.5 text-base font-bold text-[#18201b]">Web 后台管理系统</div>
          <div className="mt-1 text-xs text-[#5b645e]">第一阶段 · 脱敏治理与不可篡改审计</div>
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
                className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#e5f1ec] text-[#1d6b52]'
                    : 'text-[#5b645e] hover:bg-[#efede6] hover:text-[#18201b]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-8 rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-3.5 text-xs">
          <div className="font-semibold text-[#18201b]">
            当前会话：{sessionQuery.data?.username ?? '校验中...'}
          </div>
          <div className="mt-0.5 text-[#5b645e]">
            内置单管理员 · 空闲 {sessionQuery.data?.idleMinutes ?? 30} 分钟自动过期
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="mt-3 inline-flex items-center gap-1.5 font-semibold text-[#b85d3b] hover:underline"
          >
            <LogOut className="h-3.5 w-3.5" />
            安全退出登录
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6 md:p-8">{children}</main>
    </div>
  );
}
