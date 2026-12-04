'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, formatAdminDateTime } from '@/lib/admin-api';

interface StorageObjectRow {
  id: string;
  bucket_id: string;
  object_key: string;
  purpose: string;
  byte_size: number;
  status: string;
  expires_at: string;
  cleaned_at: string | null;
  created_at: string;
}

interface MessageDeliveryLogRow {
  id: string;
  notification_id: string | null;
  user_id: string;
  channel: 'in_app' | 'wechat_subscribe';
  template_id: string | null;
  status: 'pending' | 'sent' | 'failed' | 'cancelled';
  retry_count: number;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}

interface JobsPayload {
  cronRuns: Array<{
    id: string;
    job_name: string;
    cron_expr: string;
    business_date?: string;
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
  storageObjects?: StorageObjectRow[];
  messageDeliveryLogs?: MessageDeliveryLogRow[];
}

export default function JobsAndAnnouncementsPage() {
  const qc = useQueryClient();
  const titleId = useId();

  const [showCleanupModal, setShowCleanupModal] = useState(false);
  const [showRunAlertsModal, setShowRunAlertsModal] = useState(false);
  const [showRetryDeliveriesModal, setShowRetryDeliveriesModal] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annType, setAnnType] = useState<'notice' | 'feature' | 'import_tip' | 'maintenance'>('import_tip');
  const [annPos, setAnnPos] = useState<'top_bar' | 'modal'>('top_bar');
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
      void qc.invalidateQueries({ queryKey: ['admin-overview'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const runAlertsMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/jobs/run-alerts', { method: 'POST', jsonBody: { reason } }),
    onSuccess: () => {
      setShowRunAlertsModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const retryDeliveriesMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/jobs/retry-deliveries', { method: 'POST', jsonBody: { reason } }),
    onSuccess: () => {
      setShowRetryDeliveriesModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const createAnnMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/announcements', {
        method: 'POST',
        jsonBody: {
          title: annTitle.trim(),
          announcementType: annType,
          position: annPos,
          reason,
        },
      }),
    onSuccess: () => {
      setAnnTitle('');
      setShowCreateAnnModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const offlineAnnMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      adminFetch(`/announcements/${id}/offline`, { method: 'POST', jsonBody: { reason } }),
    onSuccess: () => {
      setOfflineAnnId(null);
      void qc.invalidateQueries({ queryKey: ['admin-jobs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">预警定时任务、临时存储清理与系统公告</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          统一管理离线账单与私有 <code>voice</code> 语音桶临时对象物理删除、巡检记录及小程序系统公告。
        </p>
      </header>

      <section className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">临时存储对象 24h 物理清理与巡检</h2>
            <p className="text-xs text-[#5b645e]">
              支持手动补偿触发一键物理删除 <code>voice</code> 桶临时音频并标记未清理导入任务。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowRunAlertsModal(true)}
              className="rounded-xl border border-[#1d6b52] bg-[#e5f1ec] px-4 py-2 text-sm font-semibold text-[#1d6b52]"
            >
              全量主动预警补偿扫描
            </button>
            <button
              type="button"
              onClick={() => setShowCleanupModal(true)}
              className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white"
            >
              手动执行物理清理巡检
            </button>
          </div>
        </div>

        <ResponsiveDataTable
          caption="定时清理巡检任务运行记录表"
          rowKey={(r) => r.id}
          rowHeader={{
            header: '巡检任务',
            render: (r) => <span className="text-xs font-semibold">{r.job_name}</span>,
          }}
          columns={[
            { header: 'Cron 表达式', render: (r) => <code className="text-xs">{r.cron_expr}</code> },
            {
              header: '业务日期',
              render: (r) => (
                <span className="tabular-nums text-xs">{r.business_date ? String(r.business_date).slice(0, 10) : '--'}</span>
              ),
            },
            {
              header: '扫描 / 清理数',
              render: (r) => (
                <span className="tabular-nums text-xs">
                  扫描 {r.scanned_count} · 清理 {r.affected_count}
                </span>
              ),
            },
            {
              header: '状态',
              render: (r) => (
                <span className={`text-xs font-semibold ${r.status === 'success' ? 'text-[#1d6b52]' : 'text-[#b85d3b]'}`}>
                  {r.status}
                </span>
              ),
            },
            {
              header: '执行时间',
              render: (r) => (
                <span className="tabular-nums text-xs text-[#5b645e]">{formatAdminDateTime(r.run_at)}</span>
              ),
            },
          ]}
          rows={data?.cronRuns ?? []}
        />

        <ResponsiveDataTable
          caption="云端临时对象存储生命周期台账表 (storage_objects)"
          rowKey={(r) => r.id}
          emptyText="当前暂无已登记的临时语音或账单存储对象"
          rowHeader={{
            header: '存储桶 / 对象键',
            render: (r) => (
              <span className="font-mono text-xs">
                {r.bucket_id}/{r.object_key}
              </span>
            ),
          }}
          columns={[
            { header: '用途', render: (r) => <span className="text-xs">{r.purpose}</span> },
            {
              header: '文件大小',
              render: (r) => (
                <span className="tabular-nums text-xs">{(Number(r.byte_size) / 1024).toFixed(1)} KB</span>
              ),
            },
            {
              header: '状态',
              render: (r) => (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    r.status === 'cleaned'
                      ? 'bg-[#e5f1ec] text-[#1d6b52]'
                      : r.status === 'active'
                        ? 'bg-[#efede6] text-[#18201b]'
                        : 'bg-[#faeae3] text-[#b85d3b]'
                  }`}
                >
                  {r.status === 'cleaned' ? '已物理清理' : r.status === 'active' ? '留存期内' : r.status}
                </span>
              ),
            },
            {
              header: '上传时间 / 24h 到期时间',
              render: (r) => (
                <span className="tabular-nums text-xs text-[#5b645e]">
                  {formatAdminDateTime(r.created_at)} → {formatAdminDateTime(r.expires_at)}
                </span>
              ),
            },
          ]}
          rows={data?.storageObjects ?? []}
        />
      </section>

      <section className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">主动预警与微信订阅消息投递日志 (message_delivery_logs)</h2>
            <p className="text-xs text-[#5b645e]">
              跟踪站内通知与微信订阅消息服务通知投递状态，支持对失败投递执行受审计补偿重试或降级确认。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowRetryDeliveriesModal(true)}
            className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white"
          >
            补偿重试失败消息投递
          </button>
        </div>

        <ResponsiveDataTable
          caption="主动预警与微信订阅消息投递日志表"
          rowKey={(r) => r.id}
          emptyText="当前暂无预警消息投递记录"
          rowHeader={{
            header: '投递流水 ID / 用户',
            render: (r) => (
              <span className="font-mono text-xs">
                {r.id} · {r.user_id.slice(0, 10)}
              </span>
            ),
          }}
          columns={[
            {
              header: '投递通道',
              render: (r) => (
                <span className="text-xs font-medium">
                  {r.channel === 'wechat_subscribe' ? '微信订阅消息' : '站内通知保底'}
                </span>
              ),
            },
            {
              header: '状态 / 重试次数',
              render: (r) => (
                <span
                  className={`tabular-nums text-xs font-semibold ${
                    r.status === 'sent'
                      ? 'text-[#1d6b52]'
                      : r.status === 'failed'
                        ? 'text-[#b85d3b]'
                        : 'text-[#5b645e]'
                  }`}
                >
                  {r.status} · 重试 {r.retry_count} 次
                </span>
              ),
            },
            {
              header: '说明 / 降级或错误详情',
              render: (r) => <span className="text-xs text-[#5b645e]">{r.error_message || '投递成功'}</span>,
            },
            {
              header: '记录时间',
              render: (r) => (
                <span className="tabular-nums text-xs text-[#5b645e]">{formatAdminDateTime(r.created_at)}</span>
              ),
            },
          ]}
          rows={data?.messageDeliveryLogs ?? []}
        />
      </section>

      <section className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <h2 className="text-base font-semibold">小程序系统公告发布与下线</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <label htmlFor={titleId} className="block text-xs font-medium text-[#5b645e]">
              公告文案（将在小程序人生控制台展示）
            </label>
            <input
              id={titleId}
              type="text"
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="例如：支付宝 12 月账单 CSV 表头已适配升级至 v1.1"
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
          <select
            value={annPos}
            onChange={(e) => setAnnPos(e.target.value as typeof annPos)}
            className="rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm"
          >
            <option value="top_bar">顶条横幅 (top_bar)</option>
            <option value="modal">弹窗通知 (modal)</option>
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
          caption="系统公告历史与在线状态表"
          rowKey={(r) => r.id}
          rowHeader={{
            header: '公告标题',
            render: (r) => <span className="text-xs font-semibold">{r.title}</span>,
          }}
          columns={[
            {
              header: '类型 / 展示位置',
              render: (r) => (
                <span className="text-xs">
                  {r.announcement_type} · <code>{r.position}</code>
                </span>
              ),
            },
            {
              header: '发布时间',
              render: (r) => (
                <span className="tabular-nums text-xs text-[#5b645e]">{formatAdminDateTime(r.created_at)}</span>
              ),
            },
            {
              header: '状态',
              render: (r) => (
                <span className={`text-xs font-semibold ${r.status === 'active' ? 'text-[#1d6b52]' : 'text-[#5b645e]'}`}>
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
        title="手动执行临时存储物理清理"
        description="立即物理删除所有活跃的临时语音存储对象并标记未释放导入任务，同事务写入审计。"
        loading={cleanupMutation.isPending}
        onClose={() => setShowCleanupModal(false)}
        onConfirm={(reason) => cleanupMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={showRunAlertsModal}
        title="执行全量主动预警与续费补偿扫描"
        description="扫描全量活跃用户账本的续费临期、5 大桶超支（保障桶全年滚存）与安全周期阈值，幂等写入预警并留审计。"
        loading={runAlertsMutation.isPending}
        onClose={() => setShowRunAlertsModal(false)}
        onConfirm={(reason) => runAlertsMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={showRetryDeliveriesModal}
        title="补偿重试失败订阅消息投递"
        description="对当前 status='failed' 的投递记录执行重试或站内保底确认，同事务写入不可篡改审计表。"
        loading={retryDeliveriesMutation.isPending}
        onClose={() => setShowRetryDeliveriesModal(false)}
        onConfirm={(reason) => retryDeliveriesMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={showCreateAnnModal}
        title="发布小程序系统公告"
        description={`公告内容：「${annTitle}」（位置：${annPos}）`}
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
