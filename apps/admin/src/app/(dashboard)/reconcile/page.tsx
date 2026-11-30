'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { AccessibleTabs } from '@/components/AccessibleTabs';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, downloadCsvText } from '@/lib/admin-api';

interface ImportJobRow {
  id: string;
  ledger_id: string;
  source: string;
  file_format: string;
  parser_template_version: string;
  detected_encoding: string | null;
  total_rows: number;
  imported_rows: number;
  duplicate_rows: number;
  status: string;
  cleaned_at: string | null;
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
    },
  });

  const checkMutation = useMutation({
    mutationFn: (ledgerId: string) =>
      adminFetch<{ ledgerId: string; hasDiff: boolean; items: ReconcileCheckItem[] }>('/reconcile/check', {
        method: 'POST',
        jsonBody: { ledgerId },
      }),
    onSuccess: (res) => setCheckResult(res),
  });

  const recalcMutation = useMutation({
    mutationFn: ({ ledgerId, reason }: { ledgerId: string; reason: string }) =>
      adminFetch('/reconcile/recalculate', {
        method: 'POST',
        jsonBody: { ledgerId, reason },
      }),
    onSuccess: () => {
      setShowRecalcModal(false);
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
    },
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">离线账单导入监控与一期账务核对</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          支持一期 4 项只读一致性校验、仅重算派生汇总缓存（严禁手工篡改用户原始流水金额）及热发布解析模板。
        </p>
      </header>

      <AccessibleTabs
        ariaLabel="导入与账务核对功能切换"
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            id: 'reconcile',
            label: '一期 4 项一致性校验与脱敏报表',
            content: (
              <div className="space-y-6">
                <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
                  <h2 className="text-base font-semibold text-[#18201b]">账本只读一致性检查与受控汇总重算</h2>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <div className="min-w-[260px] flex-1">
                      <label htmlFor={ledgerInputId} className="block text-xs font-medium text-[#5b645e]">
                        目标账本 ID（可从「用户与默认账本」复制）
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
                      {checkMutation.isPending ? '校验中...' : '执行 4 项只读校验'}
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

                <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
                  <h2 className="text-base font-semibold text-[#18201b]">导出平台级脱敏月度聚合 CSV</h2>
                  <p className="mt-1 text-xs text-[#5b645e]">
                    仅按 5 大预算桶汇总平台笔数与总额，零个人明细、零用户标识。
                  </p>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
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
                </section>
              </div>
            ),
          },
          {
            id: 'imports',
            label: '离线账单导入任务监控',
            content: (
              <ResponsiveDataTable
                caption="离线微信与支付宝账单导入监控记录"
                rowKey={(r) => r.id}
                rowHeader={{
                  header: '任务 ID',
                  render: (r) => <span className="font-mono text-xs">{r.id}</span>,
                }}
                columns={[
                  {
                    header: '来源 / 模板版本',
                    render: (r) => (
                      <span className="text-xs">
                        {r.source} · {r.parser_template_version} ({r.detected_encoding ?? r.file_format})
                      </span>
                    ),
                  },
                  {
                    header: '行数统计',
                    render: (r) => (
                      <span className="tabular-nums text-xs">
                        共 {r.total_rows} / 入账 {r.imported_rows} / 标重 {r.duplicate_rows}
                      </span>
                    ),
                  },
                  {
                    header: '状态',
                    render: (r) => <span className="text-xs font-semibold">{r.status}</span>,
                  },
                  {
                    header: '临时文件清理',
                    render: (r) =>
                      r.cleaned_at ? (
                        <span className="text-xs text-[#1d6b52]">已清理</span>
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
        description={`确认立即标记并清理导入任务 ${cleanJobId ?? ''} 关联的临时上传文件？`}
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
