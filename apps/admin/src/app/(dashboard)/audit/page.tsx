'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, downloadCsvText, formatAdminDateTime } from '@/lib/admin-api';

interface AuditLogRow {
  id: string;
  actor: string;
  source_ip: string;
  module: string;
  action: string;
  target_id: string;
  reason: string;
  before_snapshot: Record<string, unknown>;
  after_snapshot: Record<string, unknown>;
  created_at: string;
}

export default function AuditGovernancePage() {
  const [moduleFilter, setModuleFilter] = useState('');
  const [selectedSnapshot, setSelectedSnapshot] = useState<AuditLogRow | null>(null);

  const sessionQuery = useQuery({
    queryKey: ['admin-session'],
    queryFn: () =>
      adminFetch<{
        username: string;
        mode: string;
        idleMinutes: number;
        note: string;
      }>('/auth/session'),
  });

  const logsQuery = useQuery({
    queryKey: ['admin-audit-logs', moduleFilter],
    queryFn: () =>
      adminFetch<{ logs: AuditLogRow[] }>(
        `/audit-logs${moduleFilter ? `?module=${encodeURIComponent(moduleFilter)}` : ''}`
      ),
  });

  const handleExportCsv = async () => {
    const csv = await adminFetch<string>('/audit-logs/export-csv');
    downloadCsvText('liberty-admin-audit-logs.csv', csv);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#18201b]">内置管理员会话与不可篡改审计日志</h1>
          <p className="mt-1 text-sm text-[#5b645e]">
            <code>admin_audit_logs</code> 由 PostgreSQL 触发器硬锁拒绝一切 <code>UPDATE</code> /{' '}
            <code>DELETE</code> 操作，并与高危业务变更同事务原子提交。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleExportCsv()}
          className="rounded-xl border border-[#1d6b52] px-4 py-2 text-sm font-semibold text-[#1d6b52] hover:bg-[#e5f1ec]"
        >
          导出合规审计 CSV
        </button>
      </header>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5 text-sm">
        <h2 className="font-semibold text-[#18201b]">内置单管理员只读身份说明</h2>
        <p className="mt-1 text-xs text-[#5b645e]">
          当前管理员：<code>{sessionQuery.data?.username ?? 'admin'}</code> · 鉴权模式：
          <code>{sessionQuery.data?.mode ?? 'env_fixed_single_admin'}</code> ·{' '}
          {sessionQuery.data?.note ??
            '管理端采用服务端环境变量内置固定账号，暂不支持多管理员注册或 RBAC 角色管理。'}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[#5b645e]">按模块筛选：</span>
        {(
          ['', '认证会话', '用户与家庭', '账单导入', '账务核对', '字典与参数', 'AI与语音', '预警与公告'] as const
        ).map((mod) => (
          <button
            key={mod || 'all'}
            type="button"
            onClick={() => setModuleFilter(mod)}
            className={`rounded-lg px-3 py-1 font-semibold ${
              moduleFilter === mod
                ? 'bg-[#1d6b52] text-white'
                : 'border border-[#d4d0c4] bg-[#fdfcf9] text-[#5b645e]'
            }`}
          >
            {mod || '全部模块'}
          </button>
        ))}
      </div>

      <ResponsiveDataTable
        caption="不可篡改管理端操作审计日志表"
        rowKey={(r) => r.id}
        rowHeader={{
          header: '审计 ID',
          render: (r) => <span className="font-mono text-xs">{r.id}</span>,
        }}
        columns={[
          {
            header: '操作时间',
            render: (r) => (
              <span className="tabular-nums text-xs text-[#5b645e]">{formatAdminDateTime(r.created_at)}</span>
            ),
          },
          {
            header: '管理员 / 来源 IP',
            render: (r) => (
              <span className="font-mono text-xs">
                {r.actor} ({r.source_ip})
              </span>
            ),
          },
          {
            header: '模块 / 动作',
            render: (r) => (
              <span className="text-xs font-semibold">
                {r.module} · {r.action}
              </span>
            ),
          },
          {
            header: '目标对象',
            render: (r) => <span className="font-mono text-xs">{r.target_id}</span>,
          },
          {
            header: '操作原因',
            render: (r) => <span className="text-xs">{r.reason}</span>,
          },
          {
            header: '前后脱敏快照',
            render: (r) => (
              <button
                type="button"
                onClick={() => setSelectedSnapshot(r)}
                className="rounded-lg border border-[#d4d0c4] px-2.5 py-1 text-xs font-medium hover:bg-[#efede6]"
              >
                查看快照对比
              </button>
            ),
          },
        ]}
        rows={logsQuery.data?.logs ?? []}
      />

      <HighRiskConfirmDialog
        open={selectedSnapshot !== null}
        title={`审计快照对比 · ${selectedSnapshot?.action ?? ''}`}
        description={`审计 ID：${selectedSnapshot?.id ?? ''} ｜ 时间：${formatAdminDateTime(selectedSnapshot?.created_at)} ｜ 原因：${selectedSnapshot?.reason ?? ''}`}
        requireReason={false}
        confirmLabel="关闭窗口"
        onClose={() => setSelectedSnapshot(null)}
        onConfirm={() => setSelectedSnapshot(null)}
      >
        {selectedSnapshot ? (
          <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
            <div>
              <div className="font-semibold text-[#5b645e]">变更前 (before_snapshot)</div>
              <pre className="mt-1 max-h-48 overflow-auto rounded-xl bg-[#f5f4ef] p-3 font-mono">
                {JSON.stringify(selectedSnapshot.before_snapshot, null, 2)}
              </pre>
            </div>
            <div>
              <div className="font-semibold text-[#5b645e]">变更后 (after_snapshot)</div>
              <pre className="mt-1 max-h-48 overflow-auto rounded-xl bg-[#f5f4ef] p-3 font-mono">
                {JSON.stringify(selectedSnapshot.after_snapshot, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </HighRiskConfirmDialog>
    </div>
  );
}
