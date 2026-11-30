'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { HighRiskConfirmDialog } from '@/components/HighRiskConfirmDialog';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch } from '@/lib/admin-api';

interface AiSettingsPayload {
  runtimeConfig: {
    fast_model: string;
    pro_model: string;
    timeout_ms: number;
    emergency_fallback: boolean;
    daily_user_quota: number;
  } | null;
  rules: Array<{
    id: string;
    rule_kind: string;
    keywords: string[];
    target_category_code: string;
    target_sub_category: string;
    reason: string;
  }>;
  hotwords: string[];
}

interface AiUsageLogRow {
  id: string;
  request_id: string;
  task_type: string;
  model_name: string;
  latency_ms: number;
  status: string;
  degrade_reason: string | null;
  sanitized_hits: number;
}

export default function AiGovernancePage() {
  const qc = useQueryClient();
  const testInputId = useId();
  const testFormRef = useRef<HTMLFormElement | null>(null);

  const [testPhrase, setTestPhrase] = useState('猫保险续费 380');
  const [selectedCat, setSelectedCat] = useState('cat');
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
  };

  // IME-safe Enter-to-submit for Chinese/Japanese/Korean input methods (including Safari keyCode 229 fallback)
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
    },
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-[#18201b]">AI 分类纠错规则、ASR 热词与熔断治理</h1>
        <p className="mt-1 text-sm text-[#5b645e]">
          调用日志严格零原文、零音频落盘，仅记录脱敏命中次数、耗时与 6s 超时熔断原因。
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
                placeholder="输入如：猫保险续费 380 / 驱虫药 / 买药"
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
                  <option value="cat">养猫 (cat)</option>
                  <option value="insurance">保险 (insurance)</option>
                  <option value="dining">餐饮 (dining)</option>
                  <option value="lifestyle">生活与娱乐 (lifestyle)</option>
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

      <section className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">模型路由、6s 超时熔断与 ASR 记账热词</h2>
          <button
            type="button"
            onClick={() => setShowSaveModal(true)}
            className="rounded-xl bg-[#1d6b52] px-4 py-2 text-sm font-semibold text-white"
          >
            保存运行时与热词配置
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block text-xs font-medium text-[#5b645e]">
            实时拆卡/分类快模型
            <input
              type="text"
              value={fastModel}
              onChange={(e) => setFastModel(e.target.value)}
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
          <span>开启全局 AI 紧急降级保护总开关（开启后小程序立即切换纯手填模式，不阻断记账）</span>
        </label>

        <div>
          <label className="block text-xs font-medium text-[#5b645e]">
            腾讯云 ASR 语音热词表（逗号分隔）
            <textarea
              rows={2}
              value={hotwordsText}
              onChange={(e) => setHotwordsText(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] p-3 text-xs"
            />
          </label>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">AI 脱敏调用监控日志（零原文存储）</h2>
        <ResponsiveDataTable
          caption="AI 与语音拆卡脱敏调用日志"
          rowKey={(r) => r.id}
          rowHeader={{
            header: '请求 ID',
            render: (r) => <span className="font-mono text-xs">{r.request_id}</span>,
          }}
          columns={[
            { header: '任务类型', render: (r) => <span className="text-xs">{r.task_type}</span> },
            { header: '模型', render: (r) => <span className="font-mono text-xs">{r.model_name}</span> },
            {
              header: '耗时 / 脱敏命中',
              render: (r) => (
                <span className="tabular-nums text-xs">
                  {r.latency_ms} ms · 拦截敏感词 {r.sanitized_hits} 处
                </span>
              ),
            },
            {
              header: '状态与降级说明',
              render: (r) => (
                <span className="text-xs">
                  {r.status} {r.degrade_reason ? `(${r.degrade_reason})` : ''}
                </span>
              ),
            },
          ]}
          rows={logsQuery.data?.logs ?? []}
        />
      </section>

      <HighRiskConfirmDialog
        open={showSaveModal}
        title="保存 AI 运行时路由、熔断与 ASR 热词"
        description={`快模型 ${fastModel}，超时阈值 ${timeoutMs}ms，全局紧急降级：${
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
