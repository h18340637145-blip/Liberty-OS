'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ResponsiveDataTable } from '@/components/ResponsiveDataTable';
import { adminFetch, formatAdminDateTime } from '@/lib/admin-api';

interface OverviewResponse {
  updatedAt: string;
  runtime?: {
    wechatMiniappAppId: string;
    dbDriver: string;
    storageDriver: string;
    activeAsrSummary: string;
    totalSchemaTables: number;
  };
  metrics: {
    totalUsers: number;
    activeUsers: number;
    totalTransactions: number;
    importTotal: number;
    importFailed: number;
    importSuccessRate: number;
    aiTotal: number;
    aiDegraded: number;
    aiError?: number;
    aiDegradeRate: number;
    pendingTempObjects?: number;
  };
}

const STAGE_ROADMAP_ROWS = [
  {
    stage: '一期 · 个人记账与基础运维',
    mpModules: '控制台、个人计划、财务中心、离线导入、语音快记',
    adminModules: '总览、用户账本、对账导入、字典参数、AI 热词、清理公告、只读审计',
    dbStatus: '已上线并运行',
  },
  {
    stage: '二期 · 人生与家庭规划',
    mpModules: '多级目标树、双人家庭共同空间、资产情景模拟、跨月退款与垫付、7天门控月度复盘',
    adminModules: '双人家庭空间诊断、退款报销对账、AI 复盘监控',
    dbStatus: '表结构与 RLS 已就绪（life_goals / family_* / ai_monthly_reviews）',
  },
  {
    stage: '三期 · 事业、健康与主动预警',
    mpModules: '职业技能树与项目看板、每周 168h 作息实记、主动预警与微信订阅消息',
    adminModules: '项目工时对账、预警补偿调度、消息投递日志、备份巡检',
    dbStatus: '表结构与 RLS 已就绪（personal_projects / time_blocks / user_notifications）',
  },
] as const;

export default function OverviewPage() {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => adminFetch<OverviewResponse>('/overview'),
  });

  const m = data?.metrics;
  const rt = data?.runtime;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#18201b]">后台数据总览</h1>
          <p className="mt-1 text-sm text-[#5b645e]">
            仅展示平台级脱敏聚合指标（零私密账单备注、零明文账户余额）· 最近刷新：
            <span className="tabular-nums">{formatAdminDateTime(data?.updatedAt)}</span>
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
            超时降级率：{m ? `${m.aiDegradeRate}%` : '--'}（降级 {m?.aiDegraded ?? 0} · 异常 {m?.aiError ?? 0}）
          </div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">多云可移植驱动与语音路由</div>
          <div className="mt-2 text-sm font-bold text-[#1d6b52]">
            DB: <code>{rt?.dbDriver ?? '--'}</code> · 存储: <code>{rt?.storageDriver ?? '--'}</code>
          </div>
          <div className="mt-1 text-xs text-[#5b645e]">
            ASR: {rt?.activeAsrSummary ?? '--'} · 已建库表 {rt?.totalSchemaTables ?? '--'} 张
          </div>
        </div>

        <div className="rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-5">
          <div className="text-xs font-medium text-[#5b645e]">合规边界与治理待办下钻</div>
          <div className="mt-1 text-xs text-[#5b645e]">
            纯微信身份 · 零支付直连 · AppID: <code>{rt?.wechatMiniappAppId ?? '--'}</code> · 待清理临时对象{' '}
            <span className="tabular-nums font-semibold">{m?.pendingTempObjects ?? 0}</span> 个
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
            <Link href="/reconcile" className="rounded-lg bg-[#e5f1ec] px-3 py-1.5 text-[#1d6b52]">
              去核对导入与对账 →
            </Link>
            <Link href="/ai" className="rounded-lg bg-[#efede6] px-3 py-1.5 text-[#18201b]">
              AI 与语音路由 →
            </Link>
            <Link href="/jobs" className="rounded-lg bg-[#efede6] px-3 py-1.5 text-[#18201b]">
              临时对象清理 →
            </Link>
          </div>
        </div>
      </section>

      <ResponsiveDataTable
        caption="产品分阶段功能演进与数据库扩展表就绪矩阵"
        rowKey={(r) => r.stage}
        rowHeader={{
          header: '演进阶段',
          render: (r) => <span className="text-xs font-semibold text-[#18201b]">{r.stage}</span>,
        }}
        columns={[
          { header: '小程序 C 端模块范围', render: (r) => <span className="text-xs">{r.mpModules}</span> },
          { header: 'Web 后台治理模块范围', render: (r) => <span className="text-xs">{r.adminModules}</span> },
          {
            header: '底层表结构与扩展状态',
            render: (r) => <span className="text-xs font-medium text-[#1d6b52]">{r.dbStatus}</span>,
          },
        ]}
        rows={STAGE_ROADMAP_ROWS}
      />
    </div>
  );
}
