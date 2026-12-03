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
    mpModules: '四层目标树、双人家庭共同空间、未来人生模拟器、跨月退款与垫付、7天门控月度复盘',
    adminModules: '双人家庭归档诊断、6项账务对账、AI 月度复盘门控监控',
    dbStatus: '已上线并运行（v1.2.0 · 6份迁移全部生效）',
  },
  {
    stage: '三期 · 事业、健康与主动预警',
    mpModules: '职业技能树与项目看板、每周 168h 作息实记、主动预警与微信订阅消息',
    adminModules: '项目工时对账、预警补偿调度、消息投递日志、备份巡检',
    dbStatus: '前瞻表结构与 RLS 已就绪（personal_projects / time_blocks / user_notifications）',
  },
] as const;

export default function OverviewPage() {
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => adminFetch<OverviewResponse>('/overview'),
  });

  const m = data?.metrics;
  const rt = data?.runtime;

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--ink-strong)]">平台运行与脱敏聚合总览</h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            仅统计平台级脱敏聚合指标（零私密账单备注、零明文账户余额）· 最近同步：
            <span className="tabular-nums">{formatAdminDateTime(data?.updatedAt)}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          className="min-h-10 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2 text-sm font-medium text-[var(--ink-strong)] hover:bg-[var(--surface-subtle)]"
        >
          <span className={`btn-label-morph ${isFetching ? 'is-busy' : ''}`}>
            {isFetching ? '正在同步指标…' : '刷新实时指标'}
          </span>
        </button>
      </header>

      <section className="enter-stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Link
          href="/users"
          className="m-card-link block rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5"
        >
          <div className="flex items-center justify-between text-[13px] font-medium text-[var(--ink-muted)]">
            <span>累计小程序注册用户</span>
            <span className="m-arrow text-[var(--brand-color)]" aria-hidden="true">→</span>
          </div>
          <div className="mt-2.5 text-3xl font-bold tracking-tight tabular-nums text-[var(--ink-strong)]">
            {m?.totalUsers ?? '--'}
          </div>
          <div className="mt-1.5 text-[13px] text-[var(--brand-color)] tabular-nums">
            正常活跃账号：{m?.activeUsers ?? '--'} 人
          </div>
        </Link>

        <Link
          href="/reconcile"
          className="m-card-link block rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5"
        >
          <div className="flex items-center justify-between text-[13px] font-medium text-[var(--ink-muted)]">
            <span>平台累计记账笔数</span>
            <span className="m-arrow text-[var(--brand-color)]" aria-hidden="true">→</span>
          </div>
          <div className="mt-2.5 text-3xl font-bold tracking-tight tabular-nums text-[var(--ink-strong)]">
            {m?.totalTransactions ?? '--'}
          </div>
          <div className="mt-1.5 text-[13px] text-[var(--ink-muted)]">
            含手动录入、语音拆卡、跨月退款与离线导入
          </div>
        </Link>

        <Link
          href="/reconcile"
          className="m-card-link block rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5"
        >
          <div className="flex items-center justify-between text-[13px] font-medium text-[var(--ink-muted)]">
            <span>离线账单解析成功率</span>
            <span className="m-arrow text-[var(--brand-color)]" aria-hidden="true">→</span>
          </div>
          <div className="mt-2.5 text-3xl font-bold tracking-tight tabular-nums text-[var(--brand-color)]">
            {m ? `${m.importSuccessRate}%` : '--'}
          </div>
          <div className="mt-1.5 text-[13px] text-[var(--ink-muted)] tabular-nums">
            总任务 {m?.importTotal ?? 0} 次 · 失败 {m?.importFailed ?? 0} 次
          </div>
        </Link>

        <Link
          href="/ai"
          className="m-card-link block rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5"
        >
          <div className="flex items-center justify-between text-[13px] font-medium text-[var(--ink-muted)]">
            <span>AI 分类、语音与复盘调用</span>
            <span className="m-arrow text-[var(--brand-color)]" aria-hidden="true">→</span>
          </div>
          <div className="mt-2.5 text-3xl font-bold tracking-tight tabular-nums text-[var(--ink-strong)]">
            {m?.aiTotal ?? '--'}
          </div>
          <div className="mt-1.5 text-[13px] text-[var(--ink-muted)] tabular-nums">
            降级率 {m ? `${m.aiDegradeRate}%` : '--'}（降级 {m?.aiDegraded ?? 0} · 异常 {m?.aiError ?? 0}）
          </div>
        </Link>

        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
          <div className="text-[13px] font-medium text-[var(--ink-muted)]">多云可移植驱动与语音路由</div>
          <div className="mt-2.5 text-sm font-bold text-[var(--brand-color)]">
            DB: <code>{rt?.dbDriver ?? '--'}</code> · 存储: <code>{rt?.storageDriver ?? '--'}</code>
          </div>
          <div className="mt-1.5 text-[13px] text-[var(--ink-muted)] tabular-nums">
            ASR: {rt?.activeAsrSummary ?? '--'} · 已建库表 {rt?.totalSchemaTables ?? '--'} 张
          </div>
        </div>

        <Link
          href="/jobs"
          className="m-card-link block rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-ink-band)] p-5 text-[#fcfbf8]"
        >
          <div className="flex items-center justify-between text-[13px] font-medium text-[#c5d7ce]">
            <span>合规边界与临时对象巡检</span>
            <span className="m-arrow text-[#8cd4b9]" aria-hidden="true">→</span>
          </div>
          <div className="mt-2 text-sm font-semibold text-white">
            纯微信 OpenID · 零支付直连 · AppID <code className="text-[#a5e1cb]">{rt?.wechatMiniappAppId ?? '--'}</code>
          </div>
          <div className="mt-2 text-[13px] text-[#c5d7ce] tabular-nums">
            待物理清理临时音频/账单对象：<strong className="text-white">{m?.pendingTempObjects ?? 0}</strong> 个
          </div>
        </Link>
      </section>

      <ResponsiveDataTable
        caption="产品分阶段功能演进与数据库扩展表就绪矩阵"
        rowKey={(r) => r.stage}
        rowHeader={{
          header: '演进阶段',
          render: (r) => <span className="text-[13px] font-semibold text-[var(--ink-strong)]">{r.stage}</span>,
        }}
        columns={[
          { header: '小程序 C 端模块范围', render: (r) => <span className="text-[13px]">{r.mpModules}</span> },
          { header: 'Web 后台治理模块范围', render: (r) => <span className="text-[13px]">{r.adminModules}</span> },
          {
            header: '底层表结构与运行状态',
            render: (r) => <span className="text-[13px] font-medium text-[var(--brand-color)]">{r.dbStatus}</span>,
          },
        ]}
        rows={STAGE_ROADMAP_ROWS}
      />
    </div>
  );
}
