'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { adminFetch } from '@/lib/admin-api';

interface OverviewResponse {
  updatedAt: string;
  metrics: {
    totalUsers: number;
    activeUsers: number;
    totalTransactions: number;
    importTotal: number;
    importFailed: number;
    importSuccessRate: number;
    aiTotal: number;
    aiDegraded: number;
    aiDegradeRate: number;
  };
}

export default function OverviewPage() {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => adminFetch<OverviewResponse>('/overview'),
  });

  const m = data?.metrics;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#18201b]">后台数据总览</h1>
          <p className="mt-1 text-sm text-[#5b645e]">
            仅展示平台级脱敏聚合指标（零私密账单备注、零明文账户余额）。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          className="rounded-xl border border-[#d4d0c4] bg-[#fdfcf9] px-4 py-2 text-sm font-medium hover:bg-[#efede6]"
        >
          {isLoading ? '刷新中...' : '刷新实时指标'}
        </button>
      </header>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">累计小程序注册用户</div>
          <div className="mt-2 text-3xl font-bold tabular-nums text-[#18201b]">{m?.totalUsers ?? '--'}</div>
          <div className="mt-1 text-xs text-[#1d6b52] tabular-nums">正常活跃状态：{m?.activeUsers ?? '--'} 人</div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">平台累计记账笔数（聚合计数）</div>
          <div className="mt-2 text-3xl font-bold tabular-nums text-[#18201b]">
            {m?.totalTransactions ?? '--'}
          </div>
          <div className="mt-1 text-xs text-[#5b645e]">含手动录入、语音拆卡与离线导入</div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">离线账单解析成功率</div>
          <div className="mt-2 text-3xl font-bold tabular-nums text-[#1d6b52]">
            {m ? `${m.importSuccessRate}%` : '--'}
          </div>
          <div className="mt-1 text-xs text-[#5b645e] tabular-nums">
            总任务 {m?.importTotal ?? 0} 次 · 失败 {m?.importFailed ?? 0} 次
          </div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">AI 分类与语音调用总数</div>
          <div className="mt-2 text-3xl font-bold tabular-nums text-[#18201b]">{m?.aiTotal ?? '--'}</div>
          <div className="mt-1 text-xs text-[#5b645e] tabular-nums">
            6s 熔断/紧急降级率：{m ? `${m.aiDegradeRate}%` : '--'}（{m?.aiDegraded ?? 0} 次）
          </div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">C 端合规边界状态</div>
          <div className="mt-2 text-lg font-bold text-[#1d6b52]">纯微信身份 · 零支付直连</div>
          <div className="mt-1 text-xs text-[#5b645e]">AppID: wxadb53ec0d8e81759</div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">治理待办快速下钻</div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
            <Link href="/reconcile" className="rounded-lg bg-[#e5f1ec] px-3 py-1.5 text-[#1d6b52]">
              去核对导入与对账 →
            </Link>
            <Link href="/ai" className="rounded-lg bg-[#efede6] px-3 py-1.5 text-[#18201b]">
              测试 AI 冲突规则 →
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
