import {
  DEFAULT_BUDGET_BUCKETS,
  computeBudgetAllocation,
  computeRunway,
  computeTotalSavingsCents,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { getLumpSumCalibrationState, loadAccountsWithBalance } from '../../services/ledger-helpers';

export const mpConsoleRoutes = new Hono<{ Variables: AppVariables }>();

mpConsoleRoutes.get('/console', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const currentMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);

  const [accounts, profiles, salaries, monthBudgets, subs, anns, lumpState, activeFamRows, goalCounts] =
    await Promise.all([
      loadAccountsWithBalance(db, mp.ledgerId),
      db.query<{ confirmed_necessary_cost_cents: number | null; display_name: string }>(
        'SELECT confirmed_necessary_cost_cents, display_name FROM public.user_profiles WHERE user_id = $1',
        [mp.userId]
      ),
      db.query<{ effective_month: string; net_salary_cents: number }>(
        'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
        [mp.userId]
      ),
      db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
        'SELECT bucket_code, ratio_bp FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
        [mp.ledgerId, currentMonth]
      ),
      db.query<{ amount_cents: number; cycle: 'monthly' | 'quarterly' | 'yearly'; category_code: string }>(
        "SELECT amount_cents, cycle, category_code FROM public.subscriptions WHERE ledger_id = $1 AND status = 'active'",
        [mp.ledgerId]
      ),
      db.query<{ id: string; title: string; announcement_type: string }>(
        "SELECT id, title, announcement_type FROM public.system_announcements WHERE status = 'active' ORDER BY created_at DESC LIMIT 1"
      ),
      getLumpSumCalibrationState(db, mp.ledgerId, currentMonth),
      db.query<{
        family_id: string;
        name: string;
        pending_incoming_transfers: number | string;
        pending_change_approvals: number | string;
      }>(
        `SELECT fs.id AS family_id, fs.name,
                (SELECT count(*)::int FROM public.family_internal_transfers ft
                 WHERE ft.family_id = fs.id AND ft.to_user_id = $1 AND ft.status = 'pending_confirm') AS pending_incoming_transfers,
                (SELECT count(*)::int FROM public.family_change_requests fc
                 WHERE fc.family_id = fs.id AND fc.requested_by <> $1 AND fc.status = 'pending') AS pending_change_approvals
         FROM public.family_members fm
         JOIN public.family_spaces fs ON fs.id = fm.family_id
         WHERE fm.user_id = $1 AND fm.status = 'active' AND fs.status = 'active'
         LIMIT 1`,
        [mp.userId]
      ),
      db.query<{ active_goals: number | string; pending_actions: number | string }>(
        `SELECT
           (SELECT count(*)::int FROM public.life_goals WHERE user_id = $1 AND status = 'active') AS active_goals,
           (SELECT count(*)::int FROM public.goal_actions WHERE user_id = $1 AND status = 'todo') AS pending_actions`,
        [mp.userId]
      ),
    ]);

  const savings = computeTotalSavingsCents(accounts);
  const salaryCents = resolveEffectiveSalaryCents(
    currentMonth,
    salaries.map((s) => ({ effectiveMonth: s.effective_month.trim(), netSalaryCents: Number(s.net_salary_cents) }))
  );

  const bucketInputs =
    monthBudgets.length === 5
      ? monthBudgets.map((b) => ({ code: b.bucket_code, ratioBp: Number(b.ratio_bp) }))
      : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));
  const allocation = salaryCents !== null ? computeBudgetAllocation(salaryCents, bucketInputs) : null;

  const confirmedNecessary =
    profiles[0]?.confirmed_necessary_cost_cents !== null && profiles[0]?.confirmed_necessary_cost_cents !== undefined
      ? Number(profiles[0].confirmed_necessary_cost_cents)
      : null;

  const essentialMonthlyBudgetCents =
    allocation?.buckets.find((b) => b.code === 'essential')?.monthlyAmountCents ?? null;

  const runway = computeRunway({
    accounts,
    periodicNecessaryItems: subs
      .filter((s) => ['housing', 'insurance', 'dining', 'transport'].includes(s.category_code))
      .map((s) => ({ amountCents: Number(s.amount_cents), cycle: s.cycle })),
    confirmedMonthlyNecessaryCents: confirmedNecessary,
    essentialMonthlyBudgetCents,
  });

  const fam = activeFamRows[0];
  return c.json({
    currentMonth,
    totalSavingsCents: savings.totalSavingsCents,
    pendingInitialAccountCount: savings.pendingInitialCount,
    lumpSumCalibrationPending: lumpState.lumpSumCalibrationPending,
    lumpSumResidualCents: lumpState.lumpSumResidualCents,
    lumpSumSupplementMode: lumpState.supplementMode,
    salaryCents,
    estimatedExpenseCents: allocation ? allocation.expenseBudgetCents : null,
    estimatedSurplusCents: allocation ? allocation.estimatedSurplusCents : null,
    surplusPendingReason: salaryCents === null ? '待补充预计月到手工资' : null,
    runway,
    announcement: anns[0] ?? null,
    familyContext: fam
      ? {
          hasActiveFamily: true,
          familyId: fam.family_id,
          familyName: fam.name,
          pendingIncomingTransferCount: Number(fam.pending_incoming_transfers),
          pendingChangeApprovalCount: Number(fam.pending_change_approvals),
        }
      : {
          hasActiveFamily: false,
          familyId: null,
          familyName: null,
          pendingIncomingTransferCount: 0,
          pendingChangeApprovalCount: 0,
        },
    goalSummary: {
      activeGoalCount: Number(goalCounts[0]?.active_goals ?? 0),
      pendingActionCount: Number(goalCounts[0]?.pending_actions ?? 0),
    },
  });
});
