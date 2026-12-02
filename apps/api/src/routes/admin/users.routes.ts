import { zValidator } from '@hono/zod-validator';
import { AdminFreezeUserSchema, AdminHighRiskReasonSchema } from '@liberty/shared';
import { Hono } from 'hono';
import type { AppVariables } from '../../middleware/auth';
import { getClientIp, writeAuditLog } from '../../services/audit-logger';
import { maskOpenid } from '../../utils/sanitize';

export const adminUsersRoutes = new Hono<{ Variables: AppVariables }>();

adminUsersRoutes.get('/users', async (c) => {
  const db = c.get('db');
  const statusFilter = c.req.query('status');
  const rows = await db.query<{
    id: string;
    wechat_openid: string;
    status: string;
    created_at: string;
    ledger_id: string | null;
    tx_count: number | string;
    account_count: number | string;
    has_salary: boolean;
  }>(
    `SELECT u.id, u.wechat_openid, u.status, u.created_at,
            l.id AS ledger_id,
            (SELECT count(*)::int FROM public.transactions t WHERE t.user_id = u.id) AS tx_count,
            (SELECT count(*)::int FROM public.accounts a WHERE a.user_id = u.id) AS account_count,
            EXISTS(SELECT 1 FROM public.salary_histories s WHERE s.user_id = u.id) AS has_salary
     FROM public.master_users u
     LEFT JOIN public.ledgers l ON l.owner_user_id = u.id AND l.type = 'personal_default'
     ORDER BY u.created_at DESC LIMIT 200`
  );

  const filtered = statusFilter ? rows.filter((r) => r.status === statusFilter) : rows;
  return c.json({
    users: filtered.map((u) => ({
      id: u.id,
      openidMasked: maskOpenid(u.wechat_openid),
      ledgerId: u.ledger_id,
      status: u.status,
      txCount: Number(u.tx_count),
      accountCount: Number(u.account_count),
      hasSalarySetup: Boolean(u.has_salary),
      createdAt: u.created_at,
    })),
  });
});

// PRD §12 Stage 2 Extension: Privacy-safe Two-Person Family Space Diagnostics (zero private notes/balances)
adminUsersRoutes.get('/families', async (c) => {
  const db = c.get('db');
  const statusFilter = c.req.query('status');
  try {
    const spaces = await db.query<{
      id: string;
      joint_ledger_id: string;
      effective_month: string;
      status: string;
      has_rent_budget: boolean;
      member_count: number | string;
      pending_transfer_count: number | string;
      pending_change_count: number | string;
      voided_count: number | string;
      archived_at: string | null;
      created_at: string;
    }>(
      `SELECT fs.id, fs.joint_ledger_id, fs.effective_month, fs.status,
              (fs.joint_rent_budget_cents IS NOT NULL) AS has_rent_budget,
              (SELECT count(*)::int FROM public.family_members fm WHERE fm.family_id = fs.id AND fm.status = 'active') AS member_count,
              (SELECT count(*)::int FROM public.family_internal_transfers ft WHERE ft.family_id = fs.id AND ft.status = 'pending_confirm') AS pending_transfer_count,
              (SELECT count(*)::int FROM public.family_change_requests fc WHERE fc.family_id = fs.id AND fc.status = 'pending') AS pending_change_count,
              (
                (SELECT count(*)::int FROM public.family_internal_transfers ft WHERE ft.family_id = fs.id AND ft.status = 'voided_on_exit')
                +
                (SELECT count(*)::int FROM public.family_change_requests fc WHERE fc.family_id = fs.id AND fc.status = 'voided_on_exit')
              ) AS voided_count,
              fs.archived_at,
              fs.created_at
       FROM public.family_spaces fs
       ORDER BY fs.created_at DESC LIMIT 100`
    );
    const filtered = statusFilter ? spaces.filter((s) => s.status === statusFilter) : spaces;
    return c.json({
      schemaReady: true,
      spaces: filtered.map((s) => ({
        id: s.id,
        jointLedgerId: s.joint_ledger_id,
        effectiveMonth: s.effective_month.trim(),
        status: s.status,
        hasRentBudget: Boolean(s.has_rent_budget),
        memberCount: Number(s.member_count),
        pendingTransferCount: Number(s.pending_transfer_count),
        pendingChangeCount: Number(s.pending_change_count),
        voidedCount: Number(s.voided_count),
        archivedAt: s.archived_at,
        createdAt: s.created_at,
      })),
    });
  } catch {
    return c.json({ schemaReady: false, spaces: [] });
  }
});

adminUsersRoutes.post('/users/:id/unmask', zValidator('json', AdminHighRiskReasonSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const userId = c.req.param('id');
  const { reason } = c.req.valid('json');

  const rows = await db.query<{ id: string; wechat_openid: string }>(
    'SELECT id, wechat_openid FROM public.master_users WHERE id = $1',
    [userId]
  );
  const user = rows[0];
  if (!user) return c.json({ error: 'USER_NOT_FOUND', message: '用户不存在' }, 404);

  await writeAuditLog(db, {
    actor,
    sourceIp: ip,
    module: '用户与家庭',
    action: '临时敏感核对',
    targetId: userId,
    reason,
    beforeSnapshot: { openidMasked: maskOpenid(user.wechat_openid) },
    afterSnapshot: { viewedField: 'wechat_openid' },
  });

  return c.json({ userId: user.id, wechatOpenid: user.wechat_openid });
});

adminUsersRoutes.post('/users/:id/freeze', zValidator('json', AdminFreezeUserSchema), async (c) => {
  const db = c.get('db');
  const actor = c.get('adminActor')!;
  const ip = getClientIp(c.req.header('X-Forwarded-For'));
  const userId = c.req.param('id');
  const { freeze, reason } = c.req.valid('json');

  const rows = await db.query<{ id: string; status: string; token_version: number }>(
    'SELECT id, status, token_version FROM public.master_users WHERE id = $1',
    [userId]
  );
  const user = rows[0];
  if (!user) return c.json({ error: 'USER_NOT_FOUND', message: '用户不存在' }, 404);

  const nextStatus = freeze ? 'frozen' : 'active';
  const nextTv = Number(user.token_version) + 1;

  await db.transaction(async (tx) => {
    await tx.exec(
      'UPDATE public.master_users SET status = $2, frozen_reason = $3, token_version = $4, updated_at = now() WHERE id = $1',
      [userId, nextStatus, freeze ? reason : null, nextTv]
    );

    await writeAuditLog(tx, {
      actor,
      sourceIp: ip,
      module: '用户与家庭',
      action: freeze ? '账号冻结' : '账号解冻',
      targetId: userId,
      reason,
      beforeSnapshot: { status: user.status, tokenVersion: Number(user.token_version) },
      afterSnapshot: { status: nextStatus, tokenVersion: nextTv },
    });
  });

  return c.json({ ok: true, status: nextStatus, tokenVersion: nextTv });
});
