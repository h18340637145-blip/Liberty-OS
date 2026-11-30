'use client';

import type { BudgetBucketCode } from '@liberty/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch } from '@/lib/admin-api';

interface ConfigsPayload {
  buckets: Array<{ code: BudgetBucketCode; name: string; default_ratio_bp: number }>;
  categories: Array<{ code: string; name: string; bucket_code: string; is_active: boolean }>;
  systemParams: {
    config_version: string;
    sim_max_salary_cents: number;
    sim_max_expense_cents: number;
    sim_max_years: number;
    project_wip_limit: number;
    project_stale_days: number;
    ai_min_recorded_days: number;
    sleep_alert_hours: number;
    renewal_advance_days: number;
  } | null;
  versions: Array<{
    version: string;
    diff_summary: string;
    is_active: boolean;
    published_at: string;
  }>;
}

export default function ConfigsGovernancePage() {
  const qc = useQueryClient();
  const [bucketBps, setBucketBps] = useState<Record<string, number>>({});
  const [disabledCodes, setDisabledCodes] = useState<string[]>([]);
  const [renewalDays, setRenewalDays] = useState(7);
  const [aiMinDays, setAiMinDays] = useState(7);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [rollbackVer, setRollbackVer] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['admin-configs'],
    queryFn: () => adminFetch<ConfigsPayload>('/configs'),
  });

  useEffect(() => {
    if (!data) return;
    const map: Record<string, number> = {};
    for (const b of data.buckets) {
      map[b.code] = Number(b.default_ratio_bp);
    }
    setBucketBps(map);
    setDisabledCodes(data.categories.filter((c) => !c.is_active).map((c) => c.code));
    if (data.systemParams) {
      setRenewalDays(Number(data.systemParams.renewal_advance_days));
      setAiMinDays(Number(data.systemParams.ai_min_recorded_days));
    }
  }, [data]);

  const totalBp = Object.values(bucketBps).reduce((s, v) => s + v, 0);
  const isSumValid = totalBp === 10_000;

  const publishMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/configs/publish', {
        method: 'POST',
        jsonBody: {
          buckets: (data?.buckets ?? []).map((b) => ({
            code: b.code,
            ratioBp: bucketBps[b.code] ?? Number(b.default_ratio_bp),
          })),
          disabledCategoryCodes: disabledCodes,
          systemParams: {
            simMaxSalaryCents: Number(data?.systemParams?.sim_max_salary_cents ?? 100_000_000),
            simMaxExpenseCents: Number(data?.systemParams?.sim_max_expense_cents ?? 100_000_000),
            simMaxYears: Number(data?.systemParams?.sim_max_years ?? 30),
            projectWipLimit: Number(data?.systemParams?.project_wip_limit ?? 3),
            projectStaleDays: Number(data?.systemParams?.project_stale_days ?? 30),
            aiMinRecordedDays: aiMinDays,
            sleepAlertHours: Number(data?.systemParams?.sleep_alert_hours ?? 6.5),
            renewalAdvanceDays: renewalDays,
          },
          reason,
        },
      }),
    onSuccess: () => {
      setShowPublishModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-configs'] });
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: ({ targetVersion, reason }: { targetVersion: string; reason: string }) =>
      adminFetch('/configs/rollback', {
        method: 'POST',
        jsonBody: { targetVersion, reason },
      }),
    onSuccess: () => {
      setRollbackVer(null);
      void qc.invalidateQueries({ queryKey: ['admin-configs'] });
    },
  });

  const toggleCatActive = (code: string, checked: boolean) => {
    setDisabledCodes((prev) => (checked ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#18201b]">
            预算桶、分类字典与全局参数（当前版本 {data?.systemParams?.config_version ?? 'v1.0'}）
          </h1>
          <p className="mt-1 text-sm text-[#5b645e]">
            分类仅支持软启用/软停用（历史已记账流水保留原分类代码），发布自动递增{' '}
            <code>config_version</code> 供小程序同步。
          </p>
        </div>
        <button
          type="button"
          disabled={!isSumValid}
          onClick={() => setShowPublishModal(true)}
          className="rounded-xl bg-[#1d6b52] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          对比 Diff 并发布新版本
        </button>
      </header>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">5 大预算桶默认参考比例（基点 10000 = 100%）</h2>
          <span
            className={`rounded-full px-3 py-0.5 text-xs font-semibold tabular-nums ${
              isSumValid ? 'bg-[#e5f1ec] text-[#1d6b52]' : 'bg-[#faeae3] text-[#b85d3b]'
            }`}
          >
            当前合计 {(totalBp / 100).toFixed(2)}% {isSumValid ? '（校验通过）' : '（须等于 100%）'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {(data?.buckets ?? []).map((b) => (
            <label key={b.code} className="block rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-3.5">
              <span className="block text-xs font-semibold text-[#18201b]">{b.name}</span>
              <input
                type="number"
                step={50}
                min={0}
                max={10000}
                value={bucketBps[b.code] ?? b.default_ratio_bp}
                onChange={(e) =>
                  setBucketBps((prev) => ({ ...prev, [b.code]: Math.round(Number(e.target.value) || 0) }))
                }
                className="mt-2 w-full rounded-lg border border-[#d4d0c4] bg-white px-2.5 py-1.5 text-sm tabular-nums"
              />
              <span className="mt-1 block text-xs text-[#5b645e] tabular-nums">
                = {((bucketBps[b.code] ?? b.default_ratio_bp) / 100).toFixed(2)}%
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <h2 className="text-base font-semibold">细分类字典软启用控制</h2>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {(data?.categories ?? []).map((cat) => {
            const active = !disabledCodes.includes(cat.code);
            return (
              <label
                key={cat.code}
                className="branded-check flex items-center gap-2 rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => toggleCatActive(cat.code, e.target.checked)}
                  className="visually-hidden h-4 w-4"
                />
                <span>
                  {cat.name} <code className="text-xs text-[#5b645e]">({cat.code})</code>
                </span>
              </label>
            );
          })}
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-xs font-medium text-[#5b645e]">
            订阅续费提前提醒天数（天）
            <input
              type="number"
              min={1}
              max={30}
              value={renewalDays}
              onChange={(e) => setRenewalDays(Number(e.target.value) || 7)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            AI 月度复盘最少有效记账天数硬门控（天）
            <input
              type="number"
              min={1}
              max={28}
              value={aiMinDays}
              onChange={(e) => setAiMinDays(Number(e.target.value) || 7)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">配置发布历史与一键回滚</h2>
        <ResponsiveDataTable
          caption="全局字典与业务阈值历史版本列表"
          rowKey={(r) => r.version}
          rowHeader={{
            header: '版本号',
            render: (r) => <span className="font-mono text-xs font-bold">{r.version}</span>,
          }}
          columns={[
            {
              header: '变更说明',
              render: (r) => <span className="text-xs">{r.diff_summary}</span>,
            },
            {
              header: '当前生效',
              render: (r) =>
                r.is_active ? (
                  <span className="rounded-full bg-[#e5f1ec] px-2.5 py-0.5 text-xs font-semibold text-[#1d6b52]">
                    线上生效中
                  </span>
                ) : (
                  <span className="text-xs text-[#5b645e]">历史归档</span>
                ),
            },
            {
              header: '回滚操作',
              render: (r) =>
                r.is_active ? (
                  <span className="text-xs text-[#5b645e]">--</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setRollbackVer(r.version)}
                    className="rounded-lg border border-[#b85d3b] px-2.5 py-1 text-xs font-semibold text-[#b85d3b]"
                  >
                    回滚至此版本
                  </button>
                ),
            },
          ]}
          rows={data?.versions ?? []}
        />
      </section>

      <HighRiskConfirmDialog
        open={showPublishModal}
        title="发布新版本字典与全局参数"
        description={`5 大桶合计 ${(totalBp / 100).toFixed(2)}%，停用细分类 ${disabledCodes.length} 项，续费提前提醒 ${renewalDays} 天。`}
        loading={publishMutation.isPending}
        onClose={() => setShowPublishModal(false)}
        onConfirm={(reason) => publishMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={rollbackVer !== null}
        title={`一键回滚至历史版本 ${rollbackVer ?? ''}`}
        description="回滚后小程序端下次引导请求将立即切换至该历史快照版本。"
        danger
        loading={rollbackMutation.isPending}
        onClose={() => setRollbackVer(null)}
        onConfirm={(reason) => {
          if (rollbackVer) rollbackMutation.mutate({ targetVersion: rollbackVer, reason });
        }}
      />
    </div>
  );
}
