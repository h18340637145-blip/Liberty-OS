import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { QueryProvider } from '@/providers/QueryProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'LIBERTY OS · 脱敏治理与审计工作台',
  description: 'LIBERTY 微信小程序配套 Web 管理后台（内置固定管理员 · 脱敏运维 · 不可篡改审计）',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        <a href="#main-content" className="skip-link">
          跳至主工作区
        </a>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
