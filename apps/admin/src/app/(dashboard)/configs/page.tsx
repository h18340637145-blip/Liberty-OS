'use client';

import {
  DEFAULT_EXPENSE_CATEGORY_CODE,
  WORK_ADVANCE_CATEGORIES,
  type BudgetBucketCode,
} from '@liberty/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, formatAdminDateTime } from '@/lib/admin-api';

interface CategoryDictRow {
  code: string;
  name: string;
  bucket_code: string;
  is_active: boolean;
  sub_categories: string[] | string;
  examples: string;
  sort_order: number;
}

interface ConfigsPayload {
  buckets: Array<{ code: BudgetBucketCode; name: string; cycle: string; default_ratio_bp: number }>;
  categories: CategoryDictRow[];
  systemParams: {
    config_version: string;
    sim_max_salary_cents: number;
    sim_max_expense_cents: number;
    sim_max_years: number;
    project_wip_limit: number;
    project_stale_days: number;
    ai_min_recorded_days: number;
    sleep_alert_hours: number | string;
    renewal_advance_days: number;
  } | null;
  versions: Array<{
    version: string;
    diff_summary: string;
    is_active: boolean;
    published_at: string;
  }>;
}

function parseSubCategories(raw: string[] | string): string[] {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export default function ConfigsGovernancePage() {
  const qc = useQueryClient();
  const [bucketBps, setBucketBps] = useState<Record<string, number>>({});
  const [disabledCodes, setDisabledCodes] = useState<string[]>([]);

  const [simMaxSalaryYuan, setSimMaxSalaryYuan] = useState(40000);
  const [simMaxExpenseYuan, setSimMaxExpenseYuan] = useState(30000);
  const [simMaxYears, setSimMaxYears] = useState(10);
  const [projectWipLimit, setProjectWipLimit] = useState(2);
  const [projectStaleDays, setProjectStaleDays] = useState(30);
  const [aiMinDays, setAiMinDays] = useState(7);
  const [sleepAlertHours, setSleepAlertHours] = useState(6.5);
  const [renewalDays, setRenewalDays] = useState(3);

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
      setSimMaxSalaryYuan(Math.round(Number(data.systemParams.sim_max_salary_cents) / 100));
      setSimMaxExpenseYuan(Math.round(Number(data.systemParams.sim_max_expense_cents) / 100));
      setSimMaxYears(Number(data.systemParams.sim_max_years));
      setProjectWipLimit(Number(data.systemParams.project_wip_limit));
      setProjectStaleDays(Number(data.systemParams.project_stale_days));
      setAiMinDays(Number(data.systemParams.ai_min_recorded_days));
      setSleepAlertHours(Number(data.systemParams.sleep_alert_hours));
      setRenewalDays(Number(data.systemParams.renewal_advance_days));
    }
  }, [data]);

  const bucketNameMap = new Map((data?.buckets ?? []).map((b) => [b.code, b.name]));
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
            simMaxSalaryCents: Math.max(100_00, Math.round(simMaxSalaryYuan * 100)),
            simMaxExpenseCents: Math.max(100_00, Math.round(simMaxExpenseYuan * 100)),
            simMaxYears,
            projectWipLimit,
            projectStaleDays,
            aiMinRecordedDays: aiMinDays,
            sleepAlertHours,
            renewalAdvanceDays: renewalDays,
          },
          reason,
        },
      }),
    onSuccess: () => {
      setShowPublishModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-configs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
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
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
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
            预算桶、分类字典与业务参数配置（当前版本 {data?.systemParams?.config_version ?? 'v1.0'}）
          </h1>
          <p className="mt-1 text-sm text-[#5b645e]">
            分类仅支持软启用/软停用（历史已记账流水保留原分类代码），发布自动递增{' '}
            <code>config_version</code> 供小程序同步；回滚完整恢复当时快照中的比例、分类启停与全局阈值。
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

      {disabledCodes.includes(DEFAULT_EXPENSE_CATEGORY_CODE) ? (
        <div
          role="status"
          className="rounded-xl border border-[#ebc9bc] bg-[#faeae3] px-4 py-3 text-xs font-medium text-[#a84d2d]"
        >
          提示：您当前勾选了停用普通支出默认分类「餐饮 (dining)」。发布后，小程序新建普通支出将不再自动选中餐饮，并提示用户手动选择其他可用支出分类。
        </div>
      ) : null}

      <ResponsiveDataTable
        caption="10 项标准支出细分类字典、二级子类与软启停表"
        rowKey={(r) => r.code}
        rowHeader={{
          header: '主分类名称 (代码)',
          render: (r) => (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold">
              <span>
                {r.name} <code className="font-mono text-[#5b645e]">({r.code})</code>
              </span>
              {r.code === DEFAULT_EXPENSE_CATEGORY_CODE ? (
                <span className="rounded-full bg-[#e5f1ec] px-2 py-0.5 text-[11px] font-semibold text-[#1d6b52]">
                  普通支出默认分类
                </span>
              ) : null}
            </span>
          ),
        }}
        columns={[
          {
            header: '归属预算大桶',
            render: (r) => (
              <span className="text-xs">
                {bucketNameMap.get(r.bucket_code as BudgetBucketCode) ?? r.bucket_code}{' '}
                <code className="font-mono text-[#5b645e]">({r.bucket_code})</code>
              </span>
            ),
          },
          {
            header: '二级子类列表',
            render: (r) => (
              <div className="flex flex-wrap gap-1">
                {parseSubCategories(r.sub_categories).map((sub) => (
                  <span
                    key={sub}
                    className="rounded-md border border-[#e1ded4] bg-[#f5f4ef] px-2 py-0.5 text-xs"
                  >
                    {sub}
                  </span>
                ))}
              </div>
            ),
          },
          {
            header: '典型消费示例',
            render: (r) => <span className="text-xs text-[#5b645e]">{r.examples}</span>,
          },
          {
            header: '新记账候选状态',
            render: (r) => {
              const active = !disabledCodes.includes(r.code);
              return (
                <label className="branded-check inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => toggleCatActive(r.code, e.target.checked)}
                    className="visually-hidden h-4 w-4"
                  />
                  <span className={active ? 'text-[#1d6b52]' : 'text-[#b85d3b]'}>
                    {active ? '启用中' : '已停用'}
                  </span>
                </label>
              );
            },
          },
        ]}
        rows={data?.categories ?? []}
      />

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#18201b]">
            工作垫付专用 4 分类（独立于个人支出 10 分类，待结额不计个人预算）
          </h2>
          <span className="rounded-full bg-[#f0ede5] px-2.5 py-0.5 text-xs text-[#5b645e]">
            剩余转本人消费时须改选上方 10 项普通支出分类
          </span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {WORK_ADVANCE_CATEGORIES.map((adv) => (
            <div key={adv.code} className="rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2.5">
              <div className="text-xs font-semibold text-[#18201b]">
                {adv.name} <code className="font-mono text-[#5b645e]">({adv.code})</code>
              </div>
              <div className="mt-1 text-[11px] text-[#5b645e]">{adv.examples}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <h2 className="text-base font-semibold">一至三期全局业务阈值参数（随配置版本统一快照）</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-medium text-[#5b645e]">
            订阅续费提前提醒天数（天）
            <input
              type="number"
              min={1}
              max={30}
              value={renewalDays}
              onChange={(e) => setRenewalDays(Number(e.target.value) || 3)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            AI 月度复盘最少实记天数门控（天）
            <input
              type="number"
              min={1}
              max={28}
              value={aiMinDays}
              onChange={(e) => setAiMinDays(Number(e.target.value) || 7)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            并行项目 WIP 上限（个 · 三期）
            <input
              type="number"
              min={1}
              max={10}
              value={projectWipLimit}
              onChange={(e) => setProjectWipLimit(Number(e.target.value) || 2)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            项目停滞治理天数（天 · 三期）
            <input
              type="number"
              min={7}
              max={180}
              value={projectStaleDays}
              onChange={(e) => setProjectStaleDays(Number(e.target.value) || 30)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            连续两周睡眠不足阈值（小时 · 三期）
            <input
              type="number"
              step={0.5}
              min={3}
              max={12}
              value={sleepAlertHours}
              onChange={(e) => setSleepAlertHours(Number(e.target.value) || 6.5)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            模拟器滑块月薪上限（元 · 二期）
            <input
              type="number"
              step={1000}
              min={5000}
              max={500000}
              value={simMaxSalaryYuan}
              onChange={(e) => setSimMaxSalaryYuan(Number(e.target.value) || 40000)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            模拟器滑块月支出上限（元 · 二期）
            <input
              type="number"
              step={1000}
              min={3000}
              max={500000}
              value={simMaxExpenseYuan}
              onChange={(e) => setSimMaxExpenseYuan(Number(e.target.value) || 30000)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            模拟器最长推演年限（年 · 二期）
            <input
              type="number"
              min={1}
              max={30}
              value={simMaxYears}
              onChange={(e) => setSimMaxYears(Number(e.target.value) || 10)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
        </div>
      </section>

      <ResponsiveDataTable
        caption="全局字典与业务阈值历史版本与回滚表"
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
            header: '发布时间',
            render: (r) => (
              <span className="tabular-nums text-xs text-[#5b645e]">
                {formatAdminDateTime(r.published_at)}
              </span>
            ),
          },
          {
            header: '当前生效状态',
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

      <HighRiskConfirmDialog
        open={showPublishModal}
        title="发布新版本字典与全局阈值"
        description={`停用分类数：${disabledCodes.length} 项；续费提前 ${renewalDays} 天提醒；复盘门槛 ${aiMinDays} 天；WIP 上限 ${projectWipLimit}。`}
        loading={publishMutation.isPending}
        onClose={() => setShowPublishModal(false)}
        onConfirm={(reason) => publishMutation.mutate(reason)}
      />

      <HighRiskConfirmDialog
        open={rollbackVer !== null}
        title="回滚全局字典与业务阈值版本"
        description={`确认将线上配置完整回滚至历史版本 ${rollbackVer ?? ''}（同步恢复当时的 5 大桶比例、分类启停与全局参数）？`}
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
