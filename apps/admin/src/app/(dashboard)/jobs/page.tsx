'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch } from '@/lib/admin-api';

interface JobsPayload {
  cronRuns: Array<{
    id: string;
    job_name: string;
    cron_expr: string;
    scanned_count: number;
    affected_count: number;
    status: string;
    run_at: string;
  }>;
  announcements: Array<{
    id: string;
    title: string;
    announcement_type: string;
    position: string;
    status: string;
    created_at: string;
  }>;
}

export default function JobsAndAnnouncementsPage() {
  const qc = useQueryClient();
  const titleId = useId();

  const [showCleanupModal, setShowCleanupModal] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annType, setAnnType] = useState<'notice' | 'feature' | 'import_tip' | 'maintenance'>('import_tip');
  const [showCreateAnnModal, setShowCreateAnnModal] = useState(false);
  const [offlineAnnId, setOfflineAnnId] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['admin-jobs'],
    queryFn: () => adminFetch<JobsPayload>('/jobs'),
  });

  const cleanupMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/jobs/cleanup-temp', { method: 'POST', jsonBody: { reason } }),
    onSuccess: () => {
      setShowCleanupModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
      void qc.invalidateQueries({ queryKey: ['admin-imports'] });
    },
  });

  const createAnnMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/announcements', {
        method: 'POST',
        jsonBody: {
          title: annTitle.trim(),
          announcementType: annType,
          position: 'top_bar',
          reason,
        },
      }),
    onSuccess: () => {
      setAnnTitle('');
      setShowCreateAnnModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
    },
  });

  const offlineAnnMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      adminFetch(`/announcements/${id}/offline`, { method: 'POST', jsonBody: { reason } }),
    onSuccess: () => {
      setOfflineAnnId(null);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
    },
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">临时文件 24h 清理巡检与系统公告</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          一期聚焦离线账单/语音临时存储 24 小时滞留清理巡检与小程序人生控制台顶条公告。
        </p>
      </header>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">COS / 临时区 24h 清理巡检记录</h2>
            <p className="text-xs text-[#5b645e]">支持手动补偿触发一键清理未标记释放的临时导入对象。</p>
          </div>
          <button
            type="button"
            onClick={() => setShowCleanupModal(true)}
            className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white"
          >
            手动补偿执行清理巡检
          </button>
        </div>

        <ResponsiveDataTable
          caption="定时清理巡检运行记录"
          rowKey={(r) => r.id}
          rowHeader={{
            header: '巡检任务',
            render: (r) => <span className="text-xs font-semibold">{r.job_name}</span>,
          }}
          columns={[
            { header: 'Cron 表达式', render: (r) => <code className="text-xs">{r.cron_expr}</code> },
            {
              header: '扫描 / 清理数',
              render: (r) => (
                <span className="tabular-nums text-xs">
                  扫描 {r.scanned_count} · 清理 {r.affected_count}
                </span>
              ),
            },
            { header: '状态', render: (r) => <span className="text-xs text-[#1d6b52]">{r.status}</span> },
          ]}
          rows={data?.cronRuns ?? []}
        />
      </section>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6 space-y-4">
        <h2 className="text-base font-semibold">小程序人生控制台顶条公告发布</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <label htmlFor={titleId} className="block text-xs font-medium text-[#5b645e]">
              公告文案（将在小程序人生控制台顶部展示）
            </label>
            <input
              id={titleId}
              type="text"
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="例如：支付宝 11 月账单 CSV 表头已适配升级至 v1.1"
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2 text-sm"
            />
          </div>
          <select
            value={annType}
            onChange={(e) => setAnnType(e.target.value as typeof annType)}
            className="rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm"
          >
            <option value="import_tip">账单导入提示</option>
            <option value="notice">常规通知</option>
            <option value="feature">新特性说明</option>
            <option value="maintenance">维护预告</option>
          </select>
          <button
            type="button"
            disabled={annTitle.trim().length < 2}
            onClick={() => setShowCreateAnnModal(true)}
            className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            发布公告
          </button>
        </div>

        <ResponsiveDataTable
          caption="系统公告历史与在线状态"
          rowKey={(r) => r.id}
          rowHeader={{
            header: '公告标题',
            render: (r) => <span className="text-xs font-semibold">{r.title}</span>,
          }}
          columns={[
            { header: '类型', render: (r) => <span className="text-xs">{r.announcement_type}</span> },
            {
              header: '状态',
              render: (r) => (
                <span className="text-xs font-semibold">
                  {r.status === 'active' ? '展示中' : '已下线'}
                </span>
              ),
            },
            {
              header: '操作',
              render: (r) =>
                r.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => setOfflineAnnId(r.id)}
                    className="rounded-lg bg-[#b85d3b] px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    撤回下线
                  </button>
                ) : (
                  <span className="text-xs text-[#5b645e]">--</span>
                ),
            },
          ]}
          rows={data?.announcements ?? []}
        />
      </section>

      <HighRiskConfirmDialog
        open={showCleanupModal}
        title="手动补偿执行临时文件清理"
        description="立即扫描并清理所有尚未释放的临时导入记录。"
        loading={cleanupMutation.isPending}
        onClose={() => setShowCleanupModal(false)}
        onConfirm={(reason) => cleanupMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={showCreateAnnModal}
        title="发布小程序顶条系统公告"
        description={`公告内容：「${annTitle}」`}
        loading={createAnnMutation.isPending}
        onClose={() => setShowCreateAnnModal(false)}
        onConfirm={(reason) => createAnnMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={offlineAnnId !== null}
        title="撤回系统公告"
        description="撤回后小程序端将立即停止展示该条公告。"
        danger
        loading={offlineAnnMutation.isPending}
        onClose={() => setOfflineAnnId(null)}
        onConfirm={(reason) => {
          if (offlineAnnId) offlineAnnMutation.mutate({ id: offlineAnnId, reason });
        }}
      />
    </div>
  );
}
