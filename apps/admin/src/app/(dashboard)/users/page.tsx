'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AccessibleTabs } from '@/components/AccessibleTabs';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, formatAdminDateTime } from '@/lib/admin-api';

interface AdminUserRow {
  id: string;
  openidMasked: string;
  ledgerId: string | null;
  status: string;
  txCount: number;
  accountCount: number;
  hasSalarySetup: boolean;
  createdAt: string;
}

interface AdminFamilySpaceRow {
  id: string;
  jointLedgerId: string;
  effectiveMonth: string;
  status: string;
  hasRentBudget: boolean;
  memberCount: number;
  pendingTransferCount: number;
  pendingChangeCount: number;
  createdAt: string;
}

export default function UsersGovernancePage() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('personal');
  const [statusFilter, setStatusFilter] = useState('');
  const [unmaskTarget, setUnmaskTarget] = useState<AdminUserRow | null>(null);
  const [unmaskedValue, setUnmaskedValue] = useState<{ userId: string; openid: string } | null>(null);
  const [freezeTarget, setFreezeTarget] = useState<{ row: AdminUserRow; freeze: boolean } | null>(null);

  const usersQuery = useQuery({
    queryKey: ['admin-users', statusFilter],
    queryFn: () =>
      adminFetch<{ users: AdminUserRow[] }>(
        `/users${statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''}`
      ),
  });

  const familiesQuery = useQuery({
    queryKey: ['admin-families'],
    queryFn: () => adminFetch<{ schemaReady: boolean; spaces: AdminFamilySpaceRow[] }>('/families'),
  });

  const unmaskMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      adminFetch<{ userId: string; wechatOpenid: string }>(`/users/${id}/unmask`, {
        method: 'POST',
        jsonBody: { reason },
      }),
    onSuccess: (res) => {
      setUnmaskedValue({ userId: res.userId, openid: res.wechatOpenid });
      setUnmaskTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const freezeMutation = useMutation({
    mutationFn: ({ id, freeze, reason }: { id: string; freeze: boolean; reason: string }) =>
      adminFetch(`/users/${id}/freeze`, {
        method: 'POST',
        jsonBody: { freeze, reason },
      }),
    onSuccess: () => {
      setFreezeTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const rows = usersQuery.data?.users ?? [];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">用户、默认账本与家庭空间管理</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          默认全量掩码展示 OpenID，严格屏蔽用户私密消费说明与明文账户余额；冻结账号同事务递增{' '}
          <code className="rounded bg-[#efede6] px-1">token_version</code> 并写入不可篡改审计。
        </p>
      </header>

      <AccessibleTabs
        ariaLabel="用户与家庭治理视图"
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: 'personal',
            label: '一期 · 小程序用户与个人默认账本',
            content: (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-[#5b645e]">账号状态筛选：</span>
                    {(['', 'active', 'frozen'] as const).map((st) => (
                      <button
                        key={st || 'all'}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                          statusFilter === st
                            ? 'bg-[#1d6b52] text-white'
                            : 'border border-[#d4d0c4] bg-[#fdfcf9] text-[#5b645e]'
                        }`}
                      >
                        {st === '' ? '全部' : st === 'active' ? '正常' : '已冻结'}
                      </button>
                    ))}
                  </div>

                  {unmaskedValue ? (
                    <div className="rounded-xl border border-[#b85d3b] bg-[#faeae3] px-3.5 py-1.5 text-xs text-[#b85d3b]">
                      临时核对结果（已记审计）：<code>{unmaskedValue.userId}</code> →{' '}
                      <code className="font-semibold">{unmaskedValue.openid}</code>
                      <button
                        type="button"
                        onClick={() => setUnmaskedValue(null)}
                        className="ml-3 underline"
                      >
                        立即隐藏
                      </button>
                    </div>
                  ) : null}
                </div>

                <ResponsiveDataTable
                  caption="小程序主账号与默认个人账本脱敏列表"
                  rowKey={(r) => r.id}
                  rowHeader={{
                    header: '主账号 ID',
                    render: (r) => <span className="font-mono text-xs">{r.id}</span>,
                  }}
                  columns={[
                    {
                      header: '微信 OpenID（脱敏）',
                      render: (r) => <span className="font-mono text-xs">{r.openidMasked}</span>,
                    },
                    {
                      header: '默认账本 ID',
                      render: (r) => <span className="font-mono text-xs">{r.ledgerId ?? '--'}</span>,
                    },
                    {
                      header: '状态',
                      render: (r) => (
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            r.status === 'active'
                              ? 'bg-[#e5f1ec] text-[#1d6b52]'
                              : 'bg-[#faeae3] text-[#b85d3b]'
                          }`}
                        >
                          {r.status === 'active' ? '正常' : '已冻结'}
                        </span>
                      ),
                    },
                    {
                      header: '账户 / 流水 / 月薪状态',
                      render: (r) => (
                        <span className="tabular-nums text-xs text-[#5b645e]">
                          账户 {r.accountCount} 个 · 流水 {r.txCount} 笔 ·{' '}
                          {r.hasSalarySetup ? '已设月薪' : '未设月薪'}
                        </span>
                      ),
                    },
                    {
                      header: '创建时间',
                      render: (r) => (
                        <span className="tabular-nums text-xs text-[#5b645e]">
                          {formatAdminDateTime(r.createdAt)}
                        </span>
                      ),
                    },
                    {
                      header: '治理操作（强制审计）',
                      render: (r) => (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setUnmaskTarget(r)}
                            className="rounded-lg border border-[#d4d0c4] px-2.5 py-1 text-xs font-medium hover:bg-[#efede6]"
                          >
                            临时核对标识
                          </button>
                          <button
                            type="button"
                            onClick={() => setFreezeTarget({ row: r, freeze: r.status === 'active' })}
                            className={`rounded-lg px-2.5 py-1 text-xs font-semibold text-white ${
                              r.status === 'active' ? 'bg-[#b85d3b]' : 'bg-[#1d6b52]'
                            }`}
                          >
                            {r.status === 'active' ? '冻结踢下线' : '解除冻结'}
                          </button>
                        </div>
                      ),
                    },
                  ]}
                  rows={rows}
                />
              </div>
            ),
          },
          {
            id: 'family-stage2',
            label: '二期扩展 · 双人家庭空间脱敏诊断表',
            content: (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-4 text-xs text-[#5b645e]">
                  底层表 <code>family_spaces</code>、<code>family_members</code>、
                  <code>family_internal_transfers</code>、<code>family_change_requests</code> 已建表就绪（状态：
                  <strong className="text-[#1d6b52]">
                    {familiesQuery.data?.schemaReady ? '已就绪' : '待迁移'}
                  </strong>
                  ）。遵循 PRD §12 约束，管理员仅做只读在途状态诊断，不得代替用户批准任何业务改账。
                </div>

                <ResponsiveDataTable
                  caption="双人家庭共同空间、在途内部转账与改账审批脱敏诊断表"
                  rowKey={(r) => r.id}
                  emptyText="当前暂无已创建的双人家庭共同空间（二期小程序入口开放后自动汇入）"
                  rowHeader={{
                    header: '家庭空间 ID',
                    render: (r) => <span className="font-mono text-xs">{r.id}</span>,
                  }}
                  columns={[
                    {
                      header: '共同账本 ID',
                      render: (r) => <span className="font-mono text-xs">{r.jointLedgerId}</span>,
                    },
                    {
                      header: '组家生效月 / 房租基线',
                      render: (r) => (
                        <span className="tabular-nums text-xs">
                          {r.effectiveMonth} · {r.hasRentBudget ? '已设共同房租' : '家庭房租待确认'}
                        </span>
                      ),
                    },
                    {
                      header: '活跃成员 / 状态',
                      render: (r) => (
                        <span className="tabular-nums text-xs">
                          {r.memberCount}/2 人 · {r.status === 'active' ? '协作中' : '只读归档'}
                        </span>
                      ),
                    },
                    {
                      header: '待确认收款 / 待批改账',
                      render: (r) => (
                        <span className="tabular-nums text-xs">
                          在途转账 {r.pendingTransferCount} 笔 · 待批改账 {r.pendingChangeCount} 笔
                        </span>
                      ),
                    },
                    {
                      header: '创建时间',
                      render: (r) => (
                        <span className="tabular-nums text-xs text-[#5b645e]">
                          {formatAdminDateTime(r.createdAt)}
                        </span>
                      ),
                    },
                  ]}
                  rows={familiesQuery.data?.spaces ?? []}
                />
              </div>
            ),
          },
        ]}
      />

      <HighRiskConfirmDialog
        open={unmaskTarget !== null}
        title="临时核对完整微信标识"
        description={`即将临时展示主账号 ${unmaskTarget?.id ?? ''} 的完整微信 OpenID，用于工单排障核对。`}
        confirmLabel="记录原因并查看"
        loading={unmaskMutation.isPending}
        onClose={() => setUnmaskTarget(null)}
        onConfirm={(reason) => {
          if (unmaskTarget) {
            unmaskMutation.mutate({ id: unmaskTarget.id, reason });
          }
        }}
      />

      <HighRiskConfirmDialog
        open={freezeTarget !== null}
        title={freezeTarget?.freeze ? '冻结用户并立即踢下线' : '解除用户冻结状态'}
        description={
          freezeTarget?.freeze
            ? `冻结后 ${freezeTarget.row.id} 的 token_version 将立即递增，其现有小程序 JWT 即刻返回 401 失效。`
            : `解冻后 ${freezeTarget?.row.id ?? ''} 可重新通过微信登录访问个人默认账本。`
        }
        danger={Boolean(freezeTarget?.freeze)}
        confirmLabel={freezeTarget?.freeze ? '确认冻结并记审计' : '确认解冻并记审计'}
        loading={freezeMutation.isPending}
        onClose={() => setFreezeTarget(null)}
        onConfirm={(reason) => {
          if (freezeTarget) {
            freezeMutation.mutate({
              id: freezeTarget.row.id,
              freeze: freezeTarget.freeze,
              reason,
            });
          }
        }}
      />
    </div>
  );
}
