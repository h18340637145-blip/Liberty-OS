'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { AccessibleTabs } from '@/components/AccessibleTabs';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, downloadCsvText, formatAdminDateTime } from '@/lib/admin-api';

interface ImportJobRow {
  id: string;
  ledger_id: string;
  source: string;
  file_format: string;
  parser_template_version: string;
  detected_encoding: string | null;
  total_rows: number;
  imported_rows: number;
  skipped_rows: number;
  duplicate_rows: number;
  error_rows: number;
  status: string;
  error_message: string | null;
  cleaned_at: string | null;
  created_at: string;
}

interface ParserTemplateRow {
  id: string;
  source: 'wechat_offline' | 'alipay_offline';
  version: string;
  encoding_priority: string;
  header_rules: string[];
  column_mapping: Record<string, string>;
  ignored_statuses: string[];
}

interface ReconcileCheckItem {
  code: string;
  name: string;
  passed: boolean;
  summary: string;
}

interface ReconciliationRunRow {
  id: string;
  ledger_id: string;
  run_mode: 'readonly_check' | 'controlled_recalc';
  has_diff: boolean;
  reason: string | null;
  created_at: string;
}

interface AdminExportJobRow {
  id: string;
  report_month: string;
  row_count: number;
  reason: string;
  created_at: string;
}

const DEFAULT_SAMPLE_CSV = [
  '支付宝交易记录明细查询',
  '交易时间,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号',
  '2026-11-10 12:20:00,盒马鲜生,生鲜食材,支出,68.00,招商银行储蓄卡,交易成功,SAMPLE_TX_001',
  '2026-11-10 14:00:00,测试商户,取消订单,支出,30.00,余额,交易关闭,SAMPLE_TX_002',
].join('\n');

export default function ReconcileGovernancePage() {
  const qc = useQueryClient();
  const ledgerInputId = useId();
  const sampleCsvId = useId();
  const exportMonthId = useId();

  const [activeTab, setActiveTab] = useState('reconcile');
  const [cleanJobId, setCleanJobId] = useState<string | null>(null);

  const [ledgerIdInput, setLedgerIdInput] = useState('');
  const [checkResult, setCheckResult] = useState<{
    ledgerId: string;
    hasDiff: boolean;
    items: ReconcileCheckItem[];
  } | null>(null);
  const [showRecalcModal, setShowRecalcModal] = useState(false);

  const [exportMonth, setExportMonth] = useState(new Date().toISOString().slice(0, 7));
  const [showExportModal, setShowExportModal] = useState(false);

  const [tplSource, setTplSource] = useState<'wechat_offline' | 'alipay_offline'>('alipay_offline');
  const [encodingPriority, setEncodingPriority] = useState('GBK,UTF-8-BOM,UTF-8');
  const [sampleCsv, setSampleCsv] = useState(DEFAULT_SAMPLE_CSV);
  const [testResultText, setTestResultText] = useState('');
  const [showPublishTplModal, setShowPublishTplModal] = useState(false);

  const importsQuery = useQuery({
    queryKey: ['admin-imports'],
    queryFn: () => adminFetch<{ jobs: ImportJobRow[] }>('/imports'),
  });

  const runsQuery = useQuery({
    queryKey: ['admin-reconcile-runs'],
    queryFn: () =>
      adminFetch<{ runs: ReconciliationRunRow[]; exportJobs: AdminExportJobRow[] }>('/reconcile/runs'),
  });

  const templatesQuery = useQuery({
    queryKey: ['admin-parser-templates'],
    queryFn: () => adminFetch<{ templates: ParserTemplateRow[] }>('/parser-templates'),
  });

  const cleanTempMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      adminFetch(`/imports/${id}/clean-temp`, { method: 'POST', jsonBody: { reason } }),
    onSuccess: () => {
      setCleanJobId(null);
      void qc.invalidateQueries({ queryKey: ['admin-imports'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const checkMutation = useMutation({
    mutationFn: (ledgerId: string) =>
      adminFetch<{ ledgerId: string; hasDiff: boolean; items: ReconcileCheckItem[] }>('/reconcile/check', {
        method: 'POST',
        jsonBody: { ledgerId },
      }),
    onSuccess: (res) => {
      setCheckResult(res);
      void qc.invalidateQueries({ queryKey: ['admin-reconcile-runs'] });
    },
  });

  const recalcMutation = useMutation({
    mutationFn: ({ ledgerId, reason }: { ledgerId: string; reason: string }) =>
      adminFetch('/reconcile/recalculate', {
        method: 'POST',
        jsonBody: { ledgerId, reason },
      }),
    onSuccess: () => {
      setShowRecalcModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-reconcile-runs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
      if (ledgerIdInput.trim()) {
        checkMutation.mutate(ledgerIdInput.trim());
      }
    },
  });

  const exportAggMutation = useMutation({
    mutationFn: ({ month, reason }: { month: string; reason: string }) =>
      adminFetch<string>('/exports/monthly-summary', {
        method: 'POST',
        jsonBody: { month, reason },
      }),
    onSuccess: (csvText) => {
      setShowExportModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-reconcile-runs'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
      downloadCsvText(`liberty-aggregated-${exportMonth}.csv`, csvText);
    },
  });

  const currentTpl = templatesQuery.data?.templates.find((t) => t.source === tplSource);

  const handleTestTemplate = async () => {
    const headerRules = currentTpl?.header_rules ?? ['交易时间', '收/支', '金额'];
    const columnMapping = currentTpl?.column_mapping ?? {
      date: '交易时间',
      counterparty: '交易对方',
      goods: '商品说明',
      direction: '收/支',
      amount: '金额',
      paymentMethod: '收/付款方式',
      status: '交易状态',
      txId: '交易订单号',
    };
    const ignoredStatuses = currentTpl?.ignored_statuses ?? ['交易关闭', '退款成功'];

    const res = await adminFetch<{
      detectedEncoding: string;
      totalRows: number;
      validRows: number;
      ignoredRows: number;
    }>('/parser-templates/test', {
      method: 'POST',
      jsonBody: { sampleCsv, headerRules, columnMapping, ignoredStatuses },
    });
    setTestResultText(
      `探测编码 ${res.detectedEncoding} · 共 ${res.totalRows} 行 · 有效入账 ${res.validRows} 行 · 状态过滤忽略 ${res.ignoredRows} 行`
    );
  };

  const publishTplMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/parser-templates/publish', {
        method: 'POST',
        jsonBody: {
          source: tplSource,
          encodingPriority,
          headerRules: currentTpl?.header_rules ?? ['交易时间', '收/支', '金额'],
          columnMapping: currentTpl?.column_mapping ?? {
            date: '交易时间',
            counterparty: '交易对方',
            goods: '商品说明',
            direction: '收/支',
            amount: '金额',
            paymentMethod: '收/付款方式',
            status: '交易状态',
            txId: '交易订单号',
          },
          ignoredStatuses: currentTpl?.ignored_statuses ?? ['交易关闭', '退款成功'],
          reason,
        },
      }),
    onSuccess: () => {
      setShowPublishTplModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-parser-templates'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">账务核对、账单导入与数据处理中心</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          支持全量 6 项只读一致性校验（含历史退款与原付款删除一致性、工作垫付四分类与报销转支出守恒校验）、受控派生汇总缓存重算（严禁手工篡改用户原始流水金额）、聚合报表导出留痕及解析模板热发布。
        </p>
      </header>

      <AccessibleTabs
        ariaLabel="导入与账务核对功能切换"
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: 'reconcile',
            label: '6 项账务一致性校验与脱敏报表',
            content: (
              <div className="space-y-6">
                <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
                  <h2 className="text-base font-semibold text-[#18201b]">账本 6 项只读一致性检查与受控汇总重算</h2>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <div className="min-w-[260px] flex-1">
                      <label htmlFor={ledgerInputId} className="block text-xs font-medium text-[#5b645e]">
                        目标账本 ID（可从「用户与家庭」复制个人默认账本或共同账本 ID）
                      </label>
                      <input
                        id={ledgerInputId}
                        type="text"
                        value={ledgerIdInput}
                        onChange={(e) => setLedgerIdInput(e.target.value)}
                        placeholder="例如：ldg_xxxxxxxxxxxxxxxx"
                        className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2 text-sm font-mono"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!ledgerIdInput.trim() || checkMutation.isPending}
                      onClick={() => checkMutation.mutate(ledgerIdInput.trim())}
                      className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {checkMutation.isPending ? '校验中...' : '执行 6 项只读校验'}
                    </button>
                    {checkResult?.hasDiff ? (
                      <button
                        type="button"
                        onClick={() => setShowRecalcModal(true)}
                        className="rounded-xl bg-[#b85d3b] px-4 py-2 text-sm font-semibold text-white"
                      >
                        执行受控派生汇总重算
                      </button>
                    ) : null}
                  </div>

                  {checkResult ? (
                    <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
                      {checkResult.items.map((it) => (
                        <div
                          key={it.code}
                          className="rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-4 text-sm"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{it.name}</span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                it.passed ? 'bg-[#e5f1ec] text-[#1d6b52]' : 'bg-[#faeae3] text-[#b85d3b]'
                              }`}
                            >
                              {it.passed ? '一致通过' : '存在偏差'}
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs text-[#5b645e]">{it.summary}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>

                <ResponsiveDataTable
                  caption="账本对账检查与受控重算历史记录表"
                  rowKey={(r) => r.id}
                  rowHeader={{
                    header: '对账记录 ID',
                    render: (r) => <span className="font-mono text-xs">{r.id}</span>,
                  }}
                  columns={[
                    {
                      header: '目标账本 ID',
                      render: (r) => <span className="font-mono text-xs">{r.ledger_id}</span>,
                    },
                    {
                      header: '执行模式',
                      render: (r) => (
                        <span className="text-xs font-semibold">
                          {r.run_mode === 'controlled_recalc' ? '受控缓存重算' : '只读核对'}
                        </span>
                      ),
                    },
                    {
                      header: '结果状态',
                      render: (r) => (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            !r.has_diff ? 'bg-[#e5f1ec] text-[#1d6b52]' : 'bg-[#faeae3] text-[#b85d3b]'
                          }`}
                        >
                          {!r.has_diff ? '无偏差' : '发现偏差'}
                        </span>
                      ),
                    },
                    {
                      header: '操作原因',
                      render: (r) => <span className="text-xs">{r.reason || '常规只读巡检'}</span>,
                    },
                    {
                      header: '执行时间',
                      render: (r) => (
                        <span className="tabular-nums text-xs text-[#5b645e]">
                          {formatAdminDateTime(r.created_at)}
                        </span>
                      ),
                    },
                  ]}
                  rows={runsQuery.data?.runs ?? []}
                />

                <section className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
                  <div>
                    <h2 className="text-base font-semibold text-[#18201b]">导出平台级脱敏月度聚合 CSV</h2>
                    <p className="mt-1 text-xs text-[#5b645e]">
                      仅按 5 大预算桶汇总平台笔数与总额，零个人明细、零用户标识，导出记录同步落表。
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label htmlFor={exportMonthId} className="block text-xs font-medium text-[#5b645e]">
                        目标月份
                      </label>
                      <input
                        id={exportMonthId}
                        type="month"
                        value={exportMonth}
                        onChange={(e) => setExportMonth(e.target.value)}
                        className="mt-1 rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2 text-sm tabular-nums"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowExportModal(true)}
                      className="rounded-xl border border-[#1d6b52] px-4 py-2 text-sm font-semibold text-[#1d6b52] hover:bg-[#e5f1ec]"
                    >
                      登记原因并下载聚合 CSV
                    </button>
                  </div>

                  <ResponsiveDataTable
                    caption="平台脱敏月度聚合报表导出留痕表"
                    rowKey={(r) => r.id}
                    rowHeader={{
                      header: '导出任务 ID',
                      render: (r) => <span className="font-mono text-xs">{r.id}</span>,
                    }}
                    columns={[
                      {
                        header: '报表月份',
                        render: (r) => <span className="tabular-nums text-xs font-semibold">{r.report_month}</span>,
                      },
                      {
                        header: '聚合桶组数',
                        render: (r) => <span className="tabular-nums text-xs">{r.row_count} 组</span>,
                      },
                      { header: '登记原因', render: (r) => <span className="text-xs">{r.reason}</span> },
                      {
                        header: '导出时间',
                        render: (r) => (
                          <span className="tabular-nums text-xs text-[#5b645e]">
                            {formatAdminDateTime(r.created_at)}
                          </span>
                        ),
                      },
                    ]}
                    rows={runsQuery.data?.exportJobs ?? []}
                  />
                </section>
              </div>
            ),
          },
          {
            id: 'imports',
            label: '离线账单导入任务监控表',
            content: (
              <ResponsiveDataTable
                caption="离线微信与支付宝账单导入监控记录表"
                rowKey={(r) => r.id}
                rowHeader={{
                  header: '任务 ID',
                  render: (r) => <span className="font-mono text-xs">{r.id}</span>,
                }}
                columns={[
                  {
                    header: '所属账本 ID',
                    render: (r) => <span className="font-mono text-xs">{r.ledger_id}</span>,
                  },
                  {
                    header: '来源 / 模板 / 编码',
                    render: (r) => (
                      <span className="text-xs">
                        {r.source} · {r.parser_template_version} ({r.detected_encoding ?? r.file_format})
                      </span>
                    ),
                  },
                  {
                    header: '行数明细（总/入账/标重/跳过/异常）',
                    render: (r) => (
                      <span className="tabular-nums text-xs">
                        共 {r.total_rows} · 入 {r.imported_rows} · 重 {r.duplicate_rows} · 跳 {r.skipped_rows ?? 0} · 错{' '}
                        {r.error_rows ?? 0}
                      </span>
                    ),
                  },
                  {
                    header: '状态',
                    render: (r) => (
                      <span className="text-xs font-semibold">
                        {r.status}
                        {r.error_message ? ` (${r.error_message})` : ''}
                      </span>
                    ),
                  },
                  {
                    header: '导入时间',
                    render: (r) => (
                      <span className="tabular-nums text-xs text-[#5b645e]">
                        {formatAdminDateTime(r.created_at)}
                      </span>
                    ),
                  },
                  {
                    header: '临时对象清理',
                    render: (r) =>
                      r.cleaned_at ? (
                        <span className="tabular-nums text-xs text-[#1d6b52]">
                          已清理 ({formatAdminDateTime(r.cleaned_at)})
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCleanJobId(r.id)}
                          className="rounded-lg bg-[#b85d3b] px-2.5 py-1 text-xs font-semibold text-white"
                        >
                          强制清理临时对象
                        </button>
                      ),
                  },
                ]}
                rows={importsQuery.data?.jobs ?? []}
              />
            ),
          },
          {
            id: 'templates',
            label: '解析模板在线回归测试与热发布',
            content: (
              <div className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
                <div className="flex flex-wrap gap-3">
                  {(['alipay_offline', 'wechat_offline'] as const).map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setTplSource(src)}
                      className={`rounded-xl px-4 py-2 text-xs font-semibold ${
                        tplSource === src ? 'bg-[#1d6b52] text-white' : 'bg-[#efede6] text-[#18201b]'
                      }`}
                    >
                      {src === 'alipay_offline' ? '支付宝离线模板' : '微信支付离线模板'}（当前线上{' '}
                      {templatesQuery.data?.templates.find((t) => t.source === src)?.version ?? 'v1.0'}）
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5b645e]">
                    编码探测优先级
                    <input
                      type="text"
                      value={encodingPriority}
                      onChange={(e) => setEncodingPriority(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm font-mono"
                    />
                  </label>
                </div>

                <div>
                  <label htmlFor={sampleCsvId} className="block text-xs font-medium text-[#5b645e]">
                    脱敏样本 CSV 在线回归测试
                  </label>
                  <textarea
                    id={sampleCsvId}
                    rows={5}
                    value={sampleCsv}
                    onChange={(e) => setSampleCsv(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-3 font-mono text-xs"
                  />
                </div>

                {testResultText ? (
                  <div className="rounded-xl bg-[#e5f1ec] px-4 py-2.5 text-xs font-semibold text-[#1d6b52]">
                    {testResultText}
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => void handleTestTemplate()}
                    className="rounded-xl border border-[#1d6b52] px-4 py-2 text-sm font-semibold text-[#1d6b52]"
                  >
                    运行样本回归测试
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPublishTplModal(true)}
                    className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white"
                  >
                    热发布新版本解析模板
                  </button>
                </div>
              </div>
            ),
          },
        ]}
      />

      <HighRiskConfirmDialog
        open={showRecalcModal}
        title="受控重算月度预算桶汇总缓存"
        description={`将依据账本 ${ledgerIdInput} 已确认的原始流水重新聚合 monthly_budgets.cached_spent_cents，不修改任何原始交易金额。`}
        loading={recalcMutation.isPending}
        onClose={() => setShowRecalcModal(false)}
        onConfirm={(reason) => recalcMutation.mutate({ ledgerId: ledgerIdInput.trim(), reason })}
      />

      <HighRiskConfirmDialog
        open={showExportModal}
        title="导出脱敏聚合月报 CSV"
        description={`即将导出 ${exportMonth} 平台 5 大预算桶聚合统计报表（不含任何个人流水明细）。`}
        loading={exportAggMutation.isPending}
        onClose={() => setShowExportModal(false)}
        onConfirm={(reason) => exportAggMutation.mutate({ month: exportMonth, reason })}
      />

      <HighRiskConfirmDialog
        open={cleanJobId !== null}
        title="强制清理滞留临时账单对象"
        description={`确认立即物理删除并标记导入任务 ${cleanJobId ?? ''} 关联的临时上传文件？`}
        danger
        loading={cleanTempMutation.isPending}
        onClose={() => setCleanJobId(null)}
        onConfirm={(reason) => {
          if (cleanJobId) cleanTempMutation.mutate({ id: cleanJobId, reason });
        }}
      />

      <HighRiskConfirmDialog
        open={showPublishTplModal}
        title="热发布账单解析模板"
        description="新模板发布后立即对后续小程序离线账单导入生效，历史已入账流水不受影响。"
        loading={publishTplMutation.isPending}
        onClose={() => setShowPublishTplModal(false)}
        onConfirm={(reason) => publishTplMutation.mutate(reason)}
      />
    </div>
  );
}
