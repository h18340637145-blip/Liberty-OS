'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, formatAdminDateTime } from '@/lib/admin-api';

interface AiRuleRow {
  id: string;
  rule_kind: string;
  keywords: string[] | string;
  target_category_code: string;
  target_sub_category: string;
  reason: string;
  enabled?: boolean;
}

interface AiSettingsPayload {
  asrModel?: string;
  asrPrimaryModel?: string | null;
  asrFallbackModel?: string | null;
  activeAsrSummary?: string;
  runtimeConfig: {
    fast_model: string;
    pro_model: string;
    timeout_ms: number;
    emergency_fallback: boolean;
    daily_user_quota: number;
  } | null;
  rules: AiRuleRow[];
  hotwords: string[];
}

interface AiUsageLogRow {
  id: string;
  request_id: string;
  task_type: string;
  model_name: string;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  status: string;
  degrade_reason: string | null;
  sanitized_hits: number;
  created_at: string;
}

interface AiReviewsSummaryPayload {
  metrics: {
    totalReviews: number;
    gatePassedCount: number;
    gateBlockedCount: number;
    regeneratedCount: number;
    avgLatencyMs: number;
  };
  reviews: Array<{
    id: string;
    userIdMasked: string;
    reviewMonth: string;
    versionNo: number;
    authorizedScopes: string[];
    recordedDaysByScope: Record<string, number>;
    gatePassed: boolean;
    modelName: string;
    createdAt: string;
  }>;
}

function parseKeywords(raw: string[] | string): string[] {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export default function AiGovernancePage() {
  const qc = useQueryClient();
  const testInputId = useId();
  const testFormRef = useRef<HTMLFormElement | null>(null);

  const [testPhrase, setTestPhrase] = useState('父母百万医疗险续费 380');
  const [selectedCat, setSelectedCat] = useState('medical');
  const [testResult, setTestResult] = useState<{
    status: string;
    suggestedCategoryCode: string;
    suggestedSubCategory: string;
    reason: string;
  } | null>(null);

  const [fastModel, setFastModel] = useState('glm-4-flash');
  const [proModel, setProModel] = useState('glm-4-plus');
  const [timeoutMs, setTimeoutMs] = useState(6000);
  const [emergencyFallback, setEmergencyFallback] = useState(false);
  const [dailyQuota, setDailyQuota] = useState(100);
  const [hotwordsText, setHotwordsText] = useState('');
  const [showSaveModal, setShowSaveModal] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['admin-ai-settings'],
    queryFn: () => adminFetch<AiSettingsPayload>('/ai/settings'),
  });

  const logsQuery = useQuery({
    queryKey: ['admin-ai-logs'],
    queryFn: () => adminFetch<{ logs: AiUsageLogRow[] }>('/ai/logs'),
  });

  const reviewsSummaryQuery = useQuery({
    queryKey: ['admin-ai-reviews-summary'],
    queryFn: () => adminFetch<AiReviewsSummaryPayload>('/ai/reviews-summary'),
  });

  useEffect(() => {
    const cfg = settingsQuery.data?.runtimeConfig;
    if (cfg) {
      setFastModel(cfg.fast_model);
      setProModel(cfg.pro_model);
      setTimeoutMs(Number(cfg.timeout_ms));
      setEmergencyFallback(Boolean(cfg.emergency_fallback));
      setDailyQuota(Number(cfg.daily_user_quota));
    }
    if (settingsQuery.data?.hotwords) {
      setHotwordsText(settingsQuery.data.hotwords.join(', '));
    }
  }, [settingsQuery.data]);

  const handleRunRuleTest = async (e: FormEvent) => {
    e.preventDefault();
    if (!testPhrase.trim()) return;
    const res = await adminFetch<{
      status: string;
      suggestedCategoryCode: string;
      suggestedSubCategory: string;
      reason: string;
    }>('/ai/test-rule', {
      method: 'POST',
      jsonBody: {
        text: testPhrase.trim(),
        selectedCategoryCode: selectedCat || undefined,
      },
    });
    setTestResult(res);
    void qc.invalidateQueries({ queryKey: ['admin-ai-logs'] });
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      testFormRef.current?.requestSubmit();
    }
  };

  const saveSettingsMutation = useMutation({
    mutationFn: (reason: string) =>
      adminFetch('/ai/settings', {
        method: 'PUT',
        jsonBody: {
          fastModel,
          proModel,
          timeoutMs,
          emergencyFallback,
          dailyUserQuota: dailyQuota,
          hotwords: hotwordsText
            .split(/[,，\n]+/)
            .map((w) => w.trim())
            .filter(Boolean),
          reason,
        },
      }),
    onSuccess: () => {
      setShowSaveModal(false);
      void qc.invalidateQueries({ queryKey: ['admin-ai-settings'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
  });

  const asrSummary =
    settingsQuery.data?.activeAsrSummary ?? settingsQuery.data?.asrModel ?? 'glm-asr-2512（主）';

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">AI 服务、语音/文本快记与归类规则管理</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          小程序录音存入私有 <code>voice</code> 桶，优先调用智谱语音识别（<code>glm-asr-2512</code>，支持 MP3 直传与 M4A/AAC 自动转码）并在异常时回退腾讯云一句话识别；全站 10 个模块的语音转写与备忘录粘贴「文本快记」共用脱敏管道（<code>sanitizeTextForAi</code>）与智谱文本快模型输出多笔待确认草稿卡。
        </p>
      </header>

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <h2 className="text-base font-semibold text-[#18201b]">
          关键词与冲突纠错在线测试台（支持中文输入法安全回车提交）
        </h2>
        <form ref={testFormRef} onSubmit={(e) => void handleRunRuleTest(e)} className="mt-3 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label htmlFor={testInputId} className="block text-xs font-medium text-[#5b645e]">
                测试消费短语（按 Enter 直接测试，Shift+Enter 换行）
              </label>
              <textarea
                id={testInputId}
                rows={2}
                value={testPhrase}
                onChange={(e) => setTestPhrase(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                placeholder="输入如：父母百万医疗险续费 380 / 今天花 5 块钱买了两根油条 / 买资料 80"
                className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5b645e]">
                模拟用户当前手选分类
                <select
                  value={selectedCat}
                  onChange={(e) => setSelectedCat(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm"
                >
                  <option value="medical">医疗 (medical)</option>
                  <option value="insurance">保险 (insurance)</option>
                  <option value="dining">餐饮 (dining)</option>
                  <option value="housing">居住 (housing)</option>
                  <option value="transport">交通 (transport)</option>
                  <option value="lifestyle">生活与娱乐 (lifestyle)</option>
                  <option value="travel">旅行 (travel)</option>
                  <option value="homecoming">回家探亲 (homecoming)</option>
                  <option value="startup">个人创业 (startup)</option>
                  <option value="learning">个人提升 (learning)</option>
                </select>
              </label>
              <button
                type="submit"
                className="mt-3 w-full rounded-xl bg-[#1d6b52] py-2 text-sm font-semibold text-white"
              >
                立即测试规则命中
              </button>
            </div>
          </div>
        </form>

        {testResult ? (
          <div className="mt-4 rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-4 text-sm">
            <span className="font-semibold text-[#1d6b52]">判定状态：{testResult.status}</span> · 建议归入{' '}
            <code>
              {testResult.suggestedCategoryCode} → {testResult.suggestedSubCategory}
            </code>
            <p className="mt-1 text-xs text-[#5b645e]">{testResult.reason}</p>
          </div>
        ) : null}
      </section>

      <ResponsiveDataTable
        caption="确定性归类与冲突纠错规则表"
        rowKey={(r) => r.id}
        rowHeader={{
          header: '规则 ID',
          render: (r) => <span className="font-mono text-xs font-bold">{r.id}</span>,
        }}
        columns={[
          {
            header: '规则类型',
            render: (r) => (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  r.rule_kind === 'conflict'
                    ? 'bg-[#faeae3] text-[#b85d3b]'
                    : r.rule_kind === 'ambiguous'
                      ? 'bg-[#efede6] text-[#5b645e]'
                      : 'bg-[#e5f1ec] text-[#1d6b52]'
                }`}
              >
                {r.rule_kind}
              </span>
            ),
          },
          {
            header: '触发关键词',
            render: (r) => (
              <div className="flex flex-wrap gap-1">
                {parseKeywords(r.keywords).map((kw) => (
                  <code key={kw} className="rounded bg-[#f5f4ef] px-1.5 py-0.5 text-xs">
                    {kw}
                  </code>
                ))}
              </div>
            ),
          },
          {
            header: '指向分类 → 子类',
            render: (r) => (
              <span className="font-mono text-xs font-semibold text-[#1d6b52]">
                {r.target_category_code} → {r.target_sub_category}
              </span>
            ),
          },
          {
            header: '建议说明',
            render: (r) => <span className="text-xs">{r.reason}</span>,
          },
        ]}
        rows={settingsQuery.data?.rules ?? []}
      />

      <section className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">模型路由、超时熔断与 ASR 记账热词</h2>
            <p className="mt-0.5 text-xs text-[#5b645e]">
              当前服务端语音转写 (ASR) 实际路由：<code className="font-mono">{asrSummary}</code>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSaveModal(true)}
            className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white"
          >
            保存运行时与热词配置
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-medium text-[#5b645e]">
            实时语音/文本快记拆卡与分类快模型
            <input
              type="text"
              value={fastModel}
              onChange={(e) => setFastModel(e.target.value)}
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            高阶月度客观复盘模型（7天实记门控）
            <input
              type="text"
              value={proModel}
              onChange={(e) => setProModel(e.target.value)}
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            超时熔断阈值（毫秒）
            <input
              type="number"
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value) || 6000)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <label className="block text-xs font-medium text-[#5b645e]">
            单用户日调用配额上限
            <input
              type="number"
              value={dailyQuota}
              onChange={(e) => setDailyQuota(Number(e.target.value) || 100)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm tabular-nums"
            />
          </label>
        </div>

        <label className="branded-check inline-flex items-center gap-2 text-sm font-medium text-[#b85d3b]">
          <input
            type="checkbox"
            checked={emergencyFallback}
            onChange={(e) => setEmergencyFallback(e.target.checked)}
            className="visually-hidden h-4 w-4"
          />
          <span>开启全局 AI 紧急降级保护总开关（开启后语音转写提示暂不可用，语音/文本快记自动切换本地确定性规则与手填模式，不阻断记账与规划）</span>
        </label>

        <div>
          <label className="block text-xs font-medium text-[#5b645e]">
            语音识别 (ASR) 记账热词（智谱与腾讯云共用，用逗号分隔）
            <textarea
              rows={2}
              value={hotwordsText}
              onChange={(e) => setHotwordsText(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-3 text-xs"
            />
          </label>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#18201b]">
              二期 · Liberty AI 月度复盘门控与快照版本监控（零财务明文）
            </h2>
            <p className="mt-0.5 text-xs text-[#5b645e]">
              仅统计 7 天自然日实记门控放行/拦截与预算快照重算版本数，严格不采集任何用户复盘正文与金额明细。
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs tabular-nums">
            <span className="rounded-full bg-[#efede6] px-3 py-1 font-semibold">
              总复盘 {reviewsSummaryQuery.data?.metrics.totalReviews ?? 0} 次
            </span>
            <span className="rounded-full bg-[#e5f1ec] px-3 py-1 font-semibold text-[#1d6b52]">
              达标通过 {reviewsSummaryQuery.data?.metrics.gatePassedCount ?? 0} 次
            </span>
            <span className="rounded-full bg-[#faeae3] px-3 py-1 font-semibold text-[#b85d3b]">
              7天门控拦截 {reviewsSummaryQuery.data?.metrics.gateBlockedCount ?? 0} 次
            </span>
            <span className="rounded-full bg-[#efede6] px-3 py-1 font-semibold">
              多版本重算 {reviewsSummaryQuery.data?.metrics.regeneratedCount ?? 0} 次 · 均耗{' '}
              {reviewsSummaryQuery.data?.metrics.avgLatencyMs ?? 0} ms
            </span>
          </div>
        </div>

        <ResponsiveDataTable
          caption="Liberty AI 月度客观复盘门控状态与快照版本脱敏监控表"
          rowKey={(r) => r.id}
          emptyText="当前暂无用户生成的月度客观复盘记录"
          rowHeader={{
            header: '复盘版本 ID',
            render: (r) => <span className="font-mono text-xs">{r.id}</span>,
          }}
          columns={[
            {
              header: '脱敏用户 / 复盘月 / 版本',
              render: (r) => (
                <span className="tabular-nums text-xs font-semibold">
                  <code>{r.userIdMasked}</code> · {r.reviewMonth} · v{r.versionNo}
                </span>
              ),
            },
            {
              header: '授权读取维度',
              render: (r) => (
                <span className="font-mono text-xs">{(r.authorizedScopes ?? []).join(', ')}</span>
              ),
            },
            {
              header: '当月实记自然日天数',
              render: (r) => (
                <span className="tabular-nums text-xs text-[#5b645e]">
                  财务 {r.recordedDaysByScope?.finance ?? 0}天 · 家庭 {r.recordedDaysByScope?.family ?? 0}天 · 职业{' '}
                  {r.recordedDaysByScope?.career ?? 0}天 · 精力 {r.recordedDaysByScope?.health ?? 0}天
                </span>
              ),
            },
            {
              header: '7天硬门控判定',
              render: (r) => (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    r.gatePassed ? 'bg-[#e5f1ec] text-[#1d6b52]' : 'bg-[#faeae3] text-[#b85d3b]'
                  }`}
                >
                  {r.gatePassed ? '全维度达标放行' : '未满门控拦截猜测'}
                </span>
              ),
            },
            {
              header: '模型 / 生成时间',
              render: (r) => (
                <span className="tabular-nums text-xs text-[#5b645e]">
                  <code>{r.modelName}</code> · {formatAdminDateTime(r.createdAt)}
                </span>
              ),
            },
          ]}
          rows={reviewsSummaryQuery.data?.reviews ?? []}
        />
      </section>

      <ResponsiveDataTable
        caption="AI 与语音转写脱敏调用监控日志表（零原文存储）"
        rowKey={(r) => r.id}
        rowHeader={{
          header: '请求 ID',
          render: (r) => <span className="font-mono text-xs">{r.request_id}</span>,
        }}
        columns={[
          {
            header: '调用时间',
            render: (r) => (
              <span className="tabular-nums text-xs text-[#5b645e]">{formatAdminDateTime(r.created_at)}</span>
            ),
          },
          { header: '任务类型', render: (r) => <span className="text-xs">{r.task_type}</span> },
          { header: '实际调用模型', render: (r) => <span className="font-mono text-xs">{r.model_name}</span> },
          {
            header: '耗时 / Token / 脱敏',
            render: (r) => (
              <span className="tabular-nums text-xs">
                {r.latency_ms} ms · {r.input_tokens}/{r.output_tokens} tok · 脱敏 {r.sanitized_hits} 处
              </span>
            ),
          },
          {
            header: '执行状态与降级说明',
            render: (r) => (
              <span className="text-xs">
                <strong className={r.status === 'success' ? 'text-[#1d6b52]' : 'text-[#b85d3b]'}>
                  {r.status}
                </strong>
                {r.degrade_reason ? ` (${r.degrade_reason})` : ''}
              </span>
            ),
          },
        ]}
        rows={logsQuery.data?.logs ?? []}
      />

      <HighRiskConfirmDialog
        open={showSaveModal}
        title="保存 AI 运行时路由、熔断与 ASR 热词"
        description={`快模型 ${fastModel}，复盘模型 ${proModel}，超时阈值 ${timeoutMs}ms，全局紧急降级：${
          emergencyFallback ? '开启' : '关闭'
        }。`}
        danger={emergencyFallback}
        loading={saveSettingsMutation.isPending}
        onClose={() => setShowSaveModal(false)}
        onConfirm={(reason) => saveSettingsMutation.mutate(reason)}
      />
    </div>
  );
}
