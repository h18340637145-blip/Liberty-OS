import { randomBytes, randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import {
  ConfirmFamilyTransferSchema,
  CreateFamilyChangeRequestSchema,
  CreateFamilySpaceSchema,
  CreateFamilyTransactionSchema,
  CreateFamilyTransferSchema,
  DEFAULT_BUDGET_BUCKETS,
  JoinFamilySpaceSchema,
  ReviewFamilyChangeRequestSchema,
  UpdateFamilySettingsSchema,
  UpsertFamilyWishSchema,
  buildPairFingerprint,
  computeBudgetAllocation,
  computeFamilyMonthlyOverview,
  computeTotalSavingsCents,
  resolveEffectiveSalaryCents,
} from '@liberty/shared';
import type { BudgetBucketCode, FamilyMemberBudgetInput } from '@liberty/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { DbQueryExecutor } from '../../db/client';
import type { AppVariables } from '../../middleware/auth';
import { loadAccountsWithBalance, toIsoDate } from '../../services/ledger-helpers';

export const mpFamilyRoutes = new Hono<{ Variables: AppVariables }>();

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateInviteCode(len = 6): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += INVITE_ALPHABET[(bytes[i] ?? 0) % INVITE_ALPHABET.length];
  }
  return out;
}

async function getActiveFamilyMembership(db: DbQueryExecutor, userId: string) {
  const rows = await db.query<{
    family_id: string;
    role: 'initiator' | 'partner';
    share_summary_to_ai: boolean;
    name: string;
    joint_ledger_id: string;
    pair_fingerprint: string | null;
    effective_month: string;
    joint_rent_budget_cents: number | null;
    invite_code: string | null;
    invite_expires_at: string | null;
    status: 'active' | 'archived';
  }>(
    `SELECT fm.family_id, fm.role, fm.share_summary_to_ai,
            fs.name, fs.joint_ledger_id, fs.pair_fingerprint, fs.effective_month,
            fs.joint_rent_budget_cents, fs.invite_code, fs.invite_expires_at, fs.status
     FROM public.family_members fm
     JOIN public.family_spaces fs ON fs.id = fm.family_id
     WHERE fm.user_id = $1 AND fm.status = 'active' AND fs.status = 'active'
     LIMIT 1`,
    [userId]
  );
  return rows[0] ?? null;
}

async function loadMemberBudgetSnapshot(
  db: DbQueryExecutor,
  userId: string,
  targetMonth: string
): Promise<FamilyMemberBudgetInput> {
  const ledgerRows = await db.query<{ id: string }>(
    "SELECT id FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default' LIMIT 1",
    [userId]
  );
  const ledgerId = ledgerRows[0]?.id;
  if (!ledgerId) {
    return {
      userId,
      confirmedSavingsCents: 0,
      monthlySalaryCents: 0,
      essentialBudgetCents: 0,
      personalRentBudgetCents: 0,
      totalExpenseBudgetCents: 0,
    };
  }

  const [accounts, salaries, monthBudgets, housingSubs, housingRentTxs] = await Promise.all([
    loadAccountsWithBalance(db, ledgerId),
    db.query<{ effective_month: string; net_salary_cents: number }>(
      'SELECT effective_month, net_salary_cents FROM public.salary_histories WHERE user_id = $1',
      [userId]
    ),
    db.query<{ bucket_code: BudgetBucketCode; ratio_bp: number }>(
      'SELECT bucket_code, ratio_bp FROM public.monthly_budgets WHERE ledger_id = $1 AND year_month = $2',
      [ledgerId, targetMonth]
    ),
    db.query<{ amount_cents: number; cycle: 'monthly' | 'quarterly' | 'yearly'; sub_category_name: string }>(
      "SELECT amount_cents, cycle, sub_category_name FROM public.subscriptions WHERE ledger_id = $1 AND status = 'active' AND category_code = 'housing'",
      [ledgerId]
    ),
    db.query<{ total_rent: number | string }>(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total_rent
       FROM public.transactions
       WHERE ledger_id = $1 AND budget_month = $2
         AND direction = 'expense' AND tx_kind = 'regular'
         AND category_code = 'housing' AND sub_category_name = '房租'`,
      [ledgerId, targetMonth]
    ),
  ]);

  const savings = computeTotalSavingsCents(accounts);
  const salaryCents =
    resolveEffectiveSalaryCents(
      targetMonth,
      salaries.map((s) => ({ effectiveMonth: s.effective_month.trim(), netSalaryCents: Number(s.net_salary_cents) }))
    ) ?? 0;

  const bucketInputs =
    monthBudgets.length === 5
      ? monthBudgets.map((b) => ({ code: b.bucket_code, ratioBp: Number(b.ratio_bp) }))
      : DEFAULT_BUDGET_BUCKETS.map((b) => ({ code: b.code, ratioBp: b.defaultRatioBp }));
  const alloc = computeBudgetAllocation(salaryCents, bucketInputs);
  const essentialBudgetCents = alloc.buckets.find((b) => b.code === 'essential')?.monthlyAmountCents ?? 0;

  let personalRentBudgetCents = 0;
  const rentSubs = housingSubs.filter((s) => s.sub_category_name === '房租' || housingSubs.length > 0);
  if (rentSubs.length > 0) {
    for (const sub of rentSubs) {
      const amt = Number(sub.amount_cents);
      personalRentBudgetCents +=
        sub.cycle === 'yearly' ? Math.round(amt / 12) : sub.cycle === 'quarterly' ? Math.round(amt / 3) : amt;
    }
  } else {
    personalRentBudgetCents = Number(housingRentTxs[0]?.total_rent ?? 0);
  }

  return {
    userId,
    confirmedSavingsCents: savings.totalSavingsCents,
    monthlySalaryCents: salaryCents,
    essentialBudgetCents,
    personalRentBudgetCents,
    totalExpenseBudgetCents: alloc.expenseBudgetCents,
  };
}

mpFamilyRoutes.get('/family/overview', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const targetMonth = c.req.query('month') ?? new Date().toISOString().slice(0, 7);

  const active = await getActiveFamilyMembership(db, mp.userId);

  // Read-only archived family spaces this user previously participated in
  const archivedRows = await db.query<{
    id: string;
    name: string;
    joint_ledger_id: string;
    effective_month: string;
    archived_at: string | null;
  }>(
    `SELECT fs.id, fs.name, fs.joint_ledger_id, fs.effective_month, fs.archived_at
     FROM public.family_members fm
     JOIN public.family_spaces fs ON fs.id = fm.family_id
     WHERE fm.user_id = $1 AND fs.status = 'archived'
     ORDER BY fs.archived_at DESC NULLS LAST LIMIT 10`,
    [mp.userId]
  );

  const archivedSpaces = await Promise.all(
    archivedRows.map(async (ar) => {
      const jointTxs = await db.query<{
        id: string;
        user_id: string;
        amount_cents: number;
        category_code: string;
        sub_category_name: string;
        occurred_on: string;
        title: string;
      }>(
        `SELECT id, user_id, amount_cents, category_code, sub_category_name, occurred_on, title
         FROM public.transactions
         WHERE ledger_id = $1 AND scope = 'family'
         ORDER BY occurred_on DESC LIMIT 50`,
        [ar.joint_ledger_id]
      );
      return {
        id: ar.id,
        name: ar.name,
        effectiveMonth: ar.effective_month.trim(),
        archivedAt: ar.archived_at,
        readOnly: true,
        jointTransactions: jointTxs.map((t) => ({
          id: t.id,
          paidBySelf: t.user_id === mp.userId,
          amountCents: Number(t.amount_cents),
          categoryCode: t.category_code,
          subCategoryName: t.sub_category_name,
          occurredOn: toIsoDate(t.occurred_on),
          title: t.title,
        })),
      };
    })
  );

  if (!active) {
    // Also return user's standalone personal wishes (family_id IS NULL) if any
    const personalWishes = await db.query<{
      id: string;
      entry_kind: string;
      year_month: string | null;
      title: string;
      content: string;
      is_shared: boolean;
      created_at: string;
    }>(
      'SELECT id, entry_kind, year_month, title, content, is_shared, created_at FROM public.family_wishes_notes WHERE author_user_id = $1 AND family_id IS NULL ORDER BY created_at DESC',
      [mp.userId]
    );
    return c.json({
      activeSpace: null,
      members: [],
      overview: null,
      jointTransactions: [],
      internalTransfers: [],
      pendingIncomingTransfers: [],
      pendingChangeRequests: [],
      wishesAndNotes: personalWishes.map((w) => ({
        id: w.id,
        authorUserId: mp.userId,
        isOwn: true,
        entryKind: w.entry_kind,
        yearMonth: w.year_month ? w.year_month.trim() : null,
        title: w.title,
        content: w.content,
        isShared: Boolean(w.is_shared),
      })),
      archivedSpaces,
    });
  }

  const [memberRows, myAccounts, jointTxRows, transferRows, changeReqRows, wishRows] = await Promise.all([
    db.query<{
      user_id: string;
      role: 'initiator' | 'partner';
      share_summary_to_ai: boolean;
      joined_at: string | null;
      display_name: string | null;
    }>(
      `SELECT fm.user_id, fm.role, fm.share_summary_to_ai, fm.joined_at, up.display_name
       FROM public.family_members fm
       LEFT JOIN public.user_profiles up ON up.user_id = fm.user_id
       WHERE fm.family_id = $1 AND fm.status = 'active'
       ORDER BY fm.created_at ASC`,
      [active.family_id]
    ),
    db.query<{ id: string; name: string }>(
      'SELECT id, name FROM public.accounts WHERE ledger_id = $1',
      [mp.ledgerId]
    ),
    db.query<{
      id: string;
      user_id: string;
      account_id: string;
      amount_cents: number;
      category_code: string;
      sub_category_name: string;
      occurred_on: string;
      budget_month: string;
      title: string;
      note: string | null;
    }>(
      `SELECT id, user_id, account_id, amount_cents, category_code, sub_category_name, occurred_on, budget_month, title, note
       FROM public.transactions
       WHERE ledger_id = $1 AND scope = 'family'
       ORDER BY occurred_on DESC, created_at DESC LIMIT 100`,
      [active.joint_ledger_id]
    ),
    db.query<{
      id: string;
      from_user_id: string;
      from_account_id: string;
      to_user_id: string;
      to_account_id: string | null;
      amount_cents: number;
      occurred_on: string;
      related_joint_tx_id: string | null;
      status: string;
      note: string | null;
      confirmed_at: string | null;
      created_at: string;
    }>(
      `SELECT id, from_user_id, from_account_id, to_user_id, to_account_id, amount_cents,
              occurred_on, related_joint_tx_id, status, note, confirmed_at, created_at
       FROM public.family_internal_transfers
       WHERE family_id = $1
       ORDER BY created_at DESC LIMIT 100`,
      [active.family_id]
    ),
    db.query<{
      id: string;
      target_type: 'joint_transaction' | 'internal_transfer';
      target_id: string;
      action: 'update' | 'delete';
      requested_by: string;
      reviewed_by: string | null;
      proposed_patch: Record<string, unknown>;
      reason: string;
      status: string;
      created_at: string;
    }>(
      `SELECT id, target_type, target_id, action, requested_by, reviewed_by, proposed_patch, reason, status, created_at
       FROM public.family_change_requests
       WHERE family_id = $1
       ORDER BY created_at DESC LIMIT 50`,
      [active.family_id]
    ),
    db.query<{
      id: string;
      author_user_id: string;
      entry_kind: 'wish' | 'monthly_consensus';
      year_month: string | null;
      title: string;
      content: string;
      is_shared: boolean;
      created_at: string;
    }>(
      `SELECT id, author_user_id, entry_kind, year_month, title, content, is_shared, created_at
       FROM public.family_wishes_notes
       WHERE family_id = $1
         AND (author_user_id = $2 OR is_shared = TRUE OR entry_kind = 'monthly_consensus')
       ORDER BY created_at DESC`,
      [active.family_id, mp.userId]
    ),
  ]);

  const myAccNameMap = new Map(myAccounts.map((a) => [a.id, a.name]));
  const memberNameMap = new Map(
    memberRows.map((m) => [
      m.user_id,
      m.display_name?.trim() || (m.role === 'initiator' ? '发起成员' : '伴侣成员'),
    ])
  );

  const memberSnapshots = await Promise.all(
    memberRows.map((m) => loadMemberBudgetSnapshot(db, m.user_id, targetMonth))
  );

  const overview = computeFamilyMonthlyOverview({
    targetMonth,
    effectiveMonth: active.effective_month.trim(),
    jointRentBudgetCents:
      active.joint_rent_budget_cents !== null ? Number(active.joint_rent_budget_cents) : null,
    members: memberSnapshots,
  });

  // Mask partner's private account IDs & names strictly per PRD §6
  const jointTransactions = jointTxRows.map((t) => {
    const isSelf = t.user_id === mp.userId;
    return {
      id: t.id,
      payerUserId: t.user_id,
      payerDisplayName: memberNameMap.get(t.user_id) ?? '家庭成员',
      paidBySelf: isSelf,
      payerAccountId: isSelf ? t.account_id : null,
      payerAccountName: isSelf ? (myAccNameMap.get(t.account_id) ?? '我的账户') : '伴侣个人账户（隐私保护）',
      amountCents: Number(t.amount_cents),
      categoryCode: t.category_code,
      subCategoryName: t.sub_category_name,
      occurredOn: toIsoDate(t.occurred_on),
      budgetMonth: t.budget_month.trim(),
      title: t.title,
      note: isSelf ? t.note : null,
    };
  });

  const internalTransfers = transferRows.map((tr) => {
    const isFromSelf = tr.from_user_id === mp.userId;
    const isToSelf = tr.to_user_id === mp.userId;
    return {
      id: tr.id,
      fromUserId: tr.from_user_id,
      fromDisplayName: memberNameMap.get(tr.from_user_id) ?? '家庭成员',
      fromAccountId: isFromSelf ? tr.from_account_id : null,
      fromAccountName: isFromSelf ? (myAccNameMap.get(tr.from_account_id) ?? '我的付款卡') : '伴侣付款账户',
      toUserId: tr.to_user_id,
      toDisplayName: memberNameMap.get(tr.to_user_id) ?? '家庭成员',
      toAccountId: isToSelf ? tr.to_account_id : null,
      toAccountName:
        isToSelf && tr.to_account_id
          ? (myAccNameMap.get(tr.to_account_id) ?? '我的收款卡')
          : tr.to_account_id
            ? '伴侣收款账户'
            : null,
      amountCents: Number(tr.amount_cents),
      occurredOn: toIsoDate(tr.occurred_on),
      relatedJointTxId: tr.related_joint_tx_id,
      status: tr.status,
      note: tr.note,
      confirmedAt: tr.confirmed_at,
      canConfirm: isToSelf && tr.status === 'pending_confirm',
      canCancel: (isFromSelf || isToSelf) && tr.status === 'pending_confirm',
    };
  });

  const pendingIncomingTransfers = internalTransfers.filter((t) => t.canConfirm);
  const pendingChangeRequests = changeReqRows
    .filter((r) => r.status === 'pending')
    .map((r) => ({
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      action: r.action,
      requestedBy: r.requested_by,
      requestedByName: memberNameMap.get(r.requested_by) ?? '家庭成员',
      proposedPatch: r.proposed_patch,
      reason: r.reason,
      status: r.status,
      canApprove: r.requested_by !== mp.userId,
      createdAt: r.created_at,
    }));

  const monthJointSpentCents = jointTransactions
    .filter((jt) => jt.budgetMonth === targetMonth)
    .reduce((s, jt) => s + jt.amountCents, 0);

  return c.json({
    activeSpace: {
      id: active.family_id,
      name: active.name,
      effectiveMonth: active.effective_month.trim(),
      jointRentBudgetCents:
        active.joint_rent_budget_cents !== null ? Number(active.joint_rent_budget_cents) : null,
      inviteCode: memberRows.length < 2 ? active.invite_code : null,
      inviteExpiresAt: memberRows.length < 2 ? active.invite_expires_at : null,
      memberCount: memberRows.length,
      myRole: active.role,
      myShareSummaryToAi: Boolean(active.share_summary_to_ai),
    },
    members: memberRows.map((m) => ({
      userId: m.user_id,
      displayName: memberNameMap.get(m.user_id) ?? '家庭成员',
      role: m.role,
      isSelf: m.user_id === mp.userId,
      shareSummaryToAi: Boolean(m.share_summary_to_ai),
    })),
    overview: {
      ...overview,
      monthJointSpentCents,
    },
    jointTransactions,
    internalTransfers,
    pendingIncomingTransfers,
    pendingChangeRequests,
    wishesAndNotes: wishRows.map((w) => ({
      id: w.id,
      authorUserId: w.author_user_id,
      authorDisplayName: memberNameMap.get(w.author_user_id) ?? '家庭成员',
      isOwn: w.author_user_id === mp.userId,
      entryKind: w.entry_kind,
      yearMonth: w.year_month ? w.year_month.trim() : null,
      title: w.title,
      content: w.content,
      isShared: Boolean(w.is_shared),
    })),
    archivedSpaces,
  });
});

mpFamilyRoutes.post('/family/create', zValidator('json', CreateFamilySpaceSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');

  const existing = await getActiveFamilyMembership(db, mp.userId);
  if (existing) {
    return c.json(
      { error: 'ALREADY_IN_FAMILY', message: '每位用户同时最多加入 1 个有效家庭空间，请先退出当前空间' },
      409
    );
  }

  const familyId = `fam_${randomUUID().slice(0, 12)}`;
  const jointLedgerId = `ldg_fam_${randomUUID().slice(0, 12)}`;
  const memberId = `fmem_${randomUUID().slice(0, 12)}`;
  const effectiveMonth = body.effectiveMonth ?? new Date().toISOString().slice(0, 7);
  const inviteCode = generateInviteCode(6);
  const inviteExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  await db.transaction(async (tx) => {
    await tx.exec(
      `INSERT INTO public.ledgers (id, owner_user_id, type, name)
       VALUES ($1, $2, 'family_joint', $3)`,
      [jointLedgerId, mp.userId, `${body.name} · 共同账本`]
    );

    await tx.exec(
      `INSERT INTO public.family_spaces
        (id, name, joint_ledger_id, effective_month, joint_rent_budget_cents, status, created_by, invite_code, invite_expires_at)
       VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8)`,
      [
        familyId,
        body.name,
        jointLedgerId,
        effectiveMonth,
        body.jointRentBudgetCents ?? null,
        mp.userId,
        inviteCode,
        inviteExpiresAt,
      ]
    );

    await tx.exec(
      `INSERT INTO public.family_members (id, family_id, user_id, role, status, share_summary_to_ai, joined_at)
       VALUES ($1, $2, $3, 'initiator', 'active', FALSE, now())`,
      [memberId, familyId, mp.userId]
    );
  });

  return c.json({ familyId, jointLedgerId, effectiveMonth, inviteCode, inviteExpiresAt }, 201);
});

mpFamilyRoutes.post('/family/invite-code', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const active = await getActiveFamilyMembership(db, mp.userId);
  if (!active) {
    return c.json({ error: 'NO_ACTIVE_FAMILY', message: '请先创建双人家庭空间' }, 404);
  }

  const cntRows = await db.query<{ cnt: number | string }>(
    "SELECT count(*)::int AS cnt FROM public.family_members WHERE family_id = $1 AND status = 'active'",
    [active.family_id]
  );
  if (Number(cntRows[0]?.cnt ?? 0) >= 2) {
    return c.json({ error: 'FAMILY_FULL', message: '家庭空间已满 2 人，无需生成新邀请码' }, 409);
  }

  const inviteCode = generateInviteCode(6);
  const inviteExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  await db.exec(
    'UPDATE public.family_spaces SET invite_code = $2, invite_expires_at = $3, updated_at = now() WHERE id = $1',
    [active.family_id, inviteCode, inviteExpiresAt]
  );

  return c.json({ inviteCode, inviteExpiresAt });
});

mpFamilyRoutes.post('/family/join', zValidator('json', JoinFamilySpaceSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const code = c.req.valid('json').inviteCode.trim().toUpperCase();

  const existing = await getActiveFamilyMembership(db, mp.userId);
  if (existing) {
    return c.json(
      { error: 'ALREADY_IN_FAMILY', message: '你已在另一个有效家庭空间中，不可同时加入多个空间' },
      409
    );
  }

  const spaceRows = await db.query<{
    id: string;
    joint_ledger_id: string;
    created_by: string;
    status: string;
    invite_expires_at: string | null;
    joint_rent_budget_cents: number | null;
  }>(
    `SELECT id, joint_ledger_id, created_by, status, invite_expires_at, joint_rent_budget_cents
     FROM public.family_spaces
     WHERE invite_code = $1 AND status = 'active' LIMIT 1`,
    [code]
  );
  const targetSpace = spaceRows[0];
  if (!targetSpace) {
    return c.json({ error: 'INVITE_NOT_FOUND', message: '邀请码无效或家庭空间已满员/失效' }, 404);
  }

  if (targetSpace.invite_expires_at && new Date(targetSpace.invite_expires_at).getTime() < Date.now()) {
    return c.json({ error: 'INVITE_EXPIRED', message: '该微信好友邀请码已超过 24 小时有效期，请让伴侣刷新' }, 410);
  }

  const activeMembers = await db.query<{ user_id: string }>(
    "SELECT user_id FROM public.family_members WHERE family_id = $1 AND status = 'active'",
    [targetSpace.id]
  );
  if (activeMembers.some((m) => m.user_id === mp.userId)) {
    return c.json({ error: 'CANNOT_JOIN_SELF', message: '你已是该家庭空间的创建成员' }, 400);
  }
  if (activeMembers.length >= 2) {
    return c.json({ error: 'FAMILY_FULL', message: '家庭空间仅限 2 人协作，该空间成员已满' }, 409);
  }

  const initiatorUserId = activeMembers[0]?.user_id ?? targetSpace.created_by;
  const pairFingerprint = buildPairFingerprint(initiatorUserId, mp.userId);

  // PRD §6 原两人重新组家恢复规则：自动识别并恢复原归档家庭空间，不新建重复历史记录
  const archivedMatchRows = await db.query<{
    id: string;
    joint_ledger_id: string;
  }>(
    `SELECT id, joint_ledger_id
     FROM public.family_spaces
     WHERE pair_fingerprint = $1 AND status = 'archived'
     ORDER BY archived_at DESC NULLS LAST LIMIT 1`,
    [pairFingerprint]
  );
  const archivedSpace = archivedMatchRows[0];

  const tempTxCnt = await db.query<{ cnt: number | string }>(
    'SELECT count(*)::int AS cnt FROM public.transactions WHERE ledger_id = $1',
    [targetSpace.joint_ledger_id]
  );

  if (archivedSpace && Number(tempTxCnt[0]?.cnt ?? 0) === 0) {
    await db.transaction(async (tx) => {
      // Remove empty temporary invite space and its unused joint ledger
      await tx.exec('DELETE FROM public.family_spaces WHERE id = $1', [targetSpace.id]);
      await tx.exec('DELETE FROM public.ledgers WHERE id = $1', [targetSpace.joint_ledger_id]);

      // Restore historical archived family space
      await tx.exec(
        `UPDATE public.family_spaces
         SET status = 'active', archived_at = NULL, invite_code = NULL, invite_expires_at = NULL,
             joint_rent_budget_cents = COALESCE($2, joint_rent_budget_cents), updated_at = now()
         WHERE id = $1`,
        [archivedSpace.id, targetSpace.joint_rent_budget_cents]
      );

      for (const [uid, role] of [
        [initiatorUserId, 'initiator'],
        [mp.userId, 'partner'],
      ] as const) {
        await tx.exec(
          `INSERT INTO public.family_members (id, family_id, user_id, role, status, share_summary_to_ai, joined_at, left_at)
           VALUES ($1, $2, $3, $4, 'active', FALSE, now(), NULL)
           ON CONFLICT (family_id, user_id)
           DO UPDATE SET status = 'active', left_at = NULL, joined_at = now()`,
          [`fmem_${randomUUID().slice(0, 12)}`, archivedSpace.id, uid, role]
        );
      }
    });

    return c.json({
      ok: true,
      familyId: archivedSpace.id,
      restoredFromArchive: true,
    });
  }

  await db.transaction(async (tx) => {
    await tx.exec(
      `INSERT INTO public.family_members (id, family_id, user_id, role, status, share_summary_to_ai, joined_at, left_at)
       VALUES ($1, $2, $3, 'partner', 'active', FALSE, now(), NULL)
       ON CONFLICT (family_id, user_id)
       DO UPDATE SET status = 'active', left_at = NULL, joined_at = now()`,
      [`fmem_${randomUUID().slice(0, 12)}`, targetSpace.id, mp.userId]
    );

    await tx.exec(
      `UPDATE public.family_spaces
       SET pair_fingerprint = $2, invite_code = NULL, invite_expires_at = NULL, updated_at = now()
       WHERE id = $1`,
      [targetSpace.id, pairFingerprint]
    );
  });

  return c.json({
    ok: true,
    familyId: targetSpace.id,
    restoredFromArchive: false,
  });
});

mpFamilyRoutes.put('/family/settings', zValidator('json', UpdateFamilySettingsSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const active = await getActiveFamilyMembership(db, mp.userId);
  if (!active) {
    return c.json({ error: 'NO_ACTIVE_FAMILY', message: '未找到有效的双人家庭空间' }, 404);
  }

  await db.transaction(async (tx) => {
    if (body.name !== undefined || body.jointRentBudgetCents !== undefined) {
      await tx.exec(
        `UPDATE public.family_spaces
         SET name = $2, joint_rent_budget_cents = $3, updated_at = now()
         WHERE id = $1`,
        [
          active.family_id,
          body.name ?? active.name,
          body.jointRentBudgetCents !== undefined
            ? body.jointRentBudgetCents
            : active.joint_rent_budget_cents,
        ]
      );
    }
    if (body.shareSummaryToAi !== undefined) {
      await tx.exec(
        `UPDATE public.family_members
         SET share_summary_to_ai = $3
         WHERE family_id = $1 AND user_id = $2`,
        [active.family_id, mp.userId, body.shareSummaryToAi]
      );
    }
  });

  return c.json({ ok: true });
});

mpFamilyRoutes.post(
  '/family/transactions',
  zValidator('json', CreateFamilyTransactionSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const body = c.req.valid('json');
    const active = await getActiveFamilyMembership(db, mp.userId);
    if (!active) {
      return c.json({ error: 'NO_ACTIVE_FAMILY', message: '请先创建或加入双人家庭空间' }, 404);
    }

    const existing = await db.query<{ id: string }>(
      'SELECT id FROM public.transactions WHERE idempotency_key = $1',
      [body.idempotencyKey]
    );
    if (existing[0]) {
      return c.json({ id: existing[0].id, idempotentHit: true });
    }

    // Verify payerAccountId belongs strictly to caller's personal ledger
    const accRows = await db.query<{ id: string }>(
      'SELECT id FROM public.accounts WHERE id = $1 AND ledger_id = $2',
      [body.payerAccountId, mp.ledgerId]
    );
    if (!accRows[0]) {
      return c.json({ error: 'INVALID_PAYER_ACCOUNT', message: '付款账户必须属于你本人的资金账户' }, 400);
    }

    const catRows = await db.query<{ bucket_code: string }>(
      'SELECT bucket_code FROM public.category_dicts WHERE code = $1',
      [body.categoryCode]
    );
    const bucketCode = catRows[0]?.bucket_code ?? 'essential';
    const txId = `jtx_${randomUUID().slice(0, 12)}`;
    const budgetMonth = body.occurredOn.slice(0, 7);

    await db.exec(
      `INSERT INTO public.transactions
        (id, ledger_id, user_id, direction, tx_kind, reimbursement_status,
         amount_cents, category_code, sub_category_name, bucket_code, occurred_on, occurred_at,
         budget_month, account_id, title, note, source, scope, idempotency_key)
       VALUES ($1, $2, $3, 'expense', 'regular', 'none', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'manual', 'family', $14)`,
      [
        txId,
        active.joint_ledger_id,
        mp.userId,
        body.amountCents,
        body.categoryCode,
        body.subCategoryName,
        bucketCode,
        body.occurredOn,
        `${body.occurredOn}T12:00:00.000Z`,
        budgetMonth,
        body.payerAccountId,
        body.title,
        body.note ?? null,
        body.idempotencyKey,
      ]
    );

    return c.json({ id: txId, ok: true }, 201);
  }
);

mpFamilyRoutes.post(
  '/family/transfers',
  zValidator('json', CreateFamilyTransferSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const body = c.req.valid('json');
    const active = await getActiveFamilyMembership(db, mp.userId);
    if (!active) {
      return c.json({ error: 'NO_ACTIVE_FAMILY', message: '请先加入双人家庭空间' }, 404);
    }

    const existing = await db.query<{ id: string; status: string }>(
      'SELECT id, status FROM public.family_internal_transfers WHERE idempotency_key = $1',
      [body.idempotencyKey]
    );
    if (existing[0]) {
      return c.json({ id: existing[0].id, status: existing[0].status, idempotentHit: true });
    }

    const partnerRows = await db.query<{ user_id: string }>(
      "SELECT user_id FROM public.family_members WHERE family_id = $1 AND status = 'active' AND user_id <> $2 LIMIT 1",
      [active.family_id, mp.userId]
    );
    const partner = partnerRows[0];
    if (!partner) {
      return c.json({ error: 'PARTNER_NOT_JOINED', message: '伴侣尚未加入家庭空间，暂时无法发起内部转账' }, 400);
    }

    const accRows = await db.query<{ id: string }>(
      'SELECT id FROM public.accounts WHERE id = $1 AND ledger_id = $2',
      [body.fromAccountId, mp.ledgerId]
    );
    if (!accRows[0]) {
      return c.json({ error: 'INVALID_FROM_ACCOUNT', message: '付款账户必须属于你本人的资金账户' }, 400);
    }

    const transferId = `ftr_${randomUUID().slice(0, 12)}`;
    await db.exec(
      `INSERT INTO public.family_internal_transfers
        (id, family_id, from_user_id, from_account_id, to_user_id, to_account_id,
         amount_cents, occurred_on, related_joint_tx_id, status, note, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, 'pending_confirm', $9, $10)`,
      [
        transferId,
        active.family_id,
        mp.userId,
        body.fromAccountId,
        partner.user_id,
        body.amountCents,
        body.occurredOn,
        body.relatedJointTxId ?? null,
        body.note ?? null,
        body.idempotencyKey,
      ]
    );

    return c.json({ id: transferId, status: 'pending_confirm', ok: true }, 201);
  }
);

mpFamilyRoutes.post(
  '/family/transfers/:id/confirm',
  zValidator('json', ConfirmFamilyTransferSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const transferId = c.req.param('id');
    const { toAccountId } = c.req.valid('json');
    const active = await getActiveFamilyMembership(db, mp.userId);
    if (!active) {
      return c.json({ error: 'NO_ACTIVE_FAMILY', message: '未找到有效的家庭空间' }, 404);
    }

    const trRows = await db.query<{
      id: string;
      from_user_id: string;
      from_account_id: string;
      to_user_id: string;
      amount_cents: number;
      occurred_on: string;
      related_joint_tx_id: string | null;
      status: string;
      note: string | null;
    }>(
      'SELECT * FROM public.family_internal_transfers WHERE id = $1 AND family_id = $2',
      [transferId, active.family_id]
    );
    const tr = trRows[0];
    if (!tr) {
      return c.json({ error: 'TRANSFER_NOT_FOUND', message: '未找到该笔内部转账记录' }, 404);
    }
    if (tr.to_user_id !== mp.userId) {
      return c.json({ error: 'ONLY_RECIPIENT_CAN_CONFIRM', message: '仅收款方本人可选择收款卡并确认入账' }, 403);
    }
    if (tr.status === 'confirmed') {
      return c.json({ ok: true, status: 'confirmed', idempotentHit: true });
    }
    if (tr.status !== 'pending_confirm') {
      return c.json({ error: 'TRANSFER_NOT_PENDING', message: '该笔内部转账已取消或已失效' }, 400);
    }

    const toAccRows = await db.query<{ id: string }>(
      'SELECT id FROM public.accounts WHERE id = $1 AND ledger_id = $2',
      [toAccountId, mp.ledgerId]
    );
    if (!toAccRows[0]) {
      return c.json({ error: 'INVALID_TO_ACCOUNT', message: '收款卡必须属于你本人的资金账户' }, 400);
    }

    const fromLedgerRows = await db.query<{ id: string }>(
      "SELECT id FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default' LIMIT 1",
      [tr.from_user_id]
    );
    const fromLedgerId = fromLedgerRows[0]?.id;
    if (!fromLedgerId) {
      return c.json({ error: 'SENDER_LEDGER_MISSING', message: '未找到付款方账本' }, 500);
    }

    const occurredOn = toIsoDate(tr.occurred_on);
    const budgetMonth = occurredOn.slice(0, 7);
    const outTxId = `ftx_out_${tr.id}`;
    const inTxId = `ftx_in_${tr.id}`;

    await db.transaction(async (tx) => {
      await tx.exec(
        `UPDATE public.family_internal_transfers
         SET to_account_id = $2, status = 'confirmed', confirmed_at = now()
         WHERE id = $1 AND status = 'pending_confirm'`,
        [tr.id, toAccountId]
      );

      // Sender cash outflow (does not inflate personal monthly_budgets expense)
      await tx.exec(
        `INSERT INTO public.transactions
          (id, ledger_id, user_id, direction, tx_kind, linked_tx_id, reimbursement_status,
           amount_cents, category_code, sub_category_name, bucket_code, occurred_on, occurred_at,
           budget_month, account_id, title, note, source, scope, idempotency_key)
         SELECT $1, $2, $3, 'expense', 'family_transfer', $4, 'none', $5, 'transfer', '家庭内部转账', 'transfer',
                $6, $7, $8, $9, '家庭内部转账分摊支出', $10, 'manual', 'personal', $11
         WHERE EXISTS (SELECT 1 FROM public.family_internal_transfers WHERE id = $12 AND status = 'confirmed')
         ON CONFLICT (id) DO NOTHING`,
        [
          outTxId,
          fromLedgerId,
          tr.from_user_id,
          tr.related_joint_tx_id,
          Number(tr.amount_cents),
          occurredOn,
          `${occurredOn}T12:00:00.000Z`,
          budgetMonth,
          tr.from_account_id,
          tr.note ?? null,
          `ft_out:${tr.id}`,
          tr.id,
        ]
      );

      // Recipient cash inflow (does not inflate personal regular income / income_target)
      await tx.exec(
        `INSERT INTO public.transactions
          (id, ledger_id, user_id, direction, tx_kind, linked_tx_id, reimbursement_status,
           amount_cents, category_code, sub_category_name, bucket_code, occurred_on, occurred_at,
           budget_month, account_id, title, note, source, scope, idempotency_key)
         SELECT $1, $2, $3, 'income', 'family_transfer', $4, 'none', $5, 'transfer', '家庭内部转账', 'transfer',
                $6, $7, $8, $9, '家庭内部转账分摊收款', $10, 'manual', 'personal', $11
         WHERE EXISTS (SELECT 1 FROM public.family_internal_transfers WHERE id = $12 AND status = 'confirmed' AND to_account_id = $9::varchar)
         ON CONFLICT (id) DO NOTHING`,
        [
          inTxId,
          mp.ledgerId,
          mp.userId,
          tr.related_joint_tx_id,
          Number(tr.amount_cents),
          occurredOn,
          `${occurredOn}T12:00:00.000Z`,
          budgetMonth,
          toAccountId,
          tr.note ?? null,
          `ft_in:${tr.id}`,
          tr.id,
        ]
      );
    });

    const [updated] = await db.query<{ status: string }>(
      'SELECT status FROM public.family_internal_transfers WHERE id = $1',
      [tr.id]
    );
    if (updated?.status !== 'confirmed') {
      return c.json({ error: 'TRANSFER_NOT_PENDING', message: '该笔内部转账已取消或已失效' }, 400);
    }
    return c.json({ ok: true, status: 'confirmed', outTxId, inTxId });
  }
);

mpFamilyRoutes.post('/family/transfers/:id/cancel', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const transferId = c.req.param('id');
  const active = await getActiveFamilyMembership(db, mp.userId);
  if (!active) return c.json({ error: 'NO_ACTIVE_FAMILY', message: '未找到有效的家庭空间' }, 404);

  const cancelled = await db.query<{ id: string }>(
    `UPDATE public.family_internal_transfers SET status = 'cancelled'
     WHERE id = $1 AND family_id = $2 AND status = 'pending_confirm'
       AND (from_user_id = $3 OR to_user_id = $3)
     RETURNING id`,
    [transferId, active.family_id, mp.userId]
  );
  if (!cancelled.length) {
    return c.json({ error: 'TRANSFER_NOT_PENDING', message: '转账不存在或已处理，请刷新记录' }, 400);
  }
  return c.json({ ok: true, status: 'cancelled' });
});

mpFamilyRoutes.post(
  '/family/change-requests',
  zValidator('json', CreateFamilyChangeRequestSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const body = c.req.valid('json');
    const active = await getActiveFamilyMembership(db, mp.userId);
    if (!active) return c.json({ error: 'NO_ACTIVE_FAMILY', message: '未找到有效家庭空间' }, 404);

    if (body.targetType === 'joint_transaction') {
      const jt = await db.query<{ id: string }>(
        "SELECT id FROM public.transactions WHERE id = $1 AND ledger_id = $2 AND scope = 'family'",
        [body.targetId, active.joint_ledger_id]
      );
      if (!jt[0]) return c.json({ error: 'TARGET_NOT_FOUND', message: '未找到该笔家庭共同账单' }, 404);
    } else {
      const tr = await db.query<{ id: string }>(
        "SELECT id FROM public.family_internal_transfers WHERE id = $1 AND family_id = $2 AND status = 'confirmed'",
        [body.targetId, active.family_id]
      );
      if (!tr[0]) return c.json({ error: 'TARGET_NOT_FOUND', message: '未找到已确认的内部转账记录' }, 404);
    }

    const dup = await db.query<{ id: string }>(
      "SELECT id FROM public.family_change_requests WHERE family_id = $1 AND target_type = $2 AND target_id = $3 AND status = 'pending'",
      [active.family_id, body.targetType, body.targetId]
    );
    if (dup[0]) {
      return c.json({ error: 'DUPLICATE_PENDING_CHANGE', message: '该记录已有一条待伴侣审批的变更申请' }, 409);
    }

    const reqId = `fcr_${randomUUID().slice(0, 12)}`;
    await db.exec(
      `INSERT INTO public.family_change_requests
        (id, family_id, target_type, target_id, action, requested_by, proposed_patch, reason, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')`,
      [
        reqId,
        active.family_id,
        body.targetType,
        body.targetId,
        body.action,
        mp.userId,
        body.proposedPatch,
        body.reason,
      ]
    );

    return c.json({ id: reqId, status: 'pending', ok: true }, 201);
  }
);

mpFamilyRoutes.post(
  '/family/change-requests/:id/review',
  zValidator('json', ReviewFamilyChangeRequestSchema),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const reqId = c.req.param('id');
    const { decision } = c.req.valid('json');
    const active = await getActiveFamilyMembership(db, mp.userId);
    if (!active) return c.json({ error: 'NO_ACTIVE_FAMILY', message: '未找到有效家庭空间' }, 404);

    const reqRows = await db.query<{
      id: string;
      target_type: 'joint_transaction' | 'internal_transfer';
      target_id: string;
      action: 'update' | 'delete';
      requested_by: string;
      proposed_patch: {
        title?: string;
        amountCents?: number;
        categoryCode?: string;
        subCategoryName?: string;
        occurredOn?: string;
      };
      status: string;
    }>(
      'SELECT * FROM public.family_change_requests WHERE id = $1 AND family_id = $2',
      [reqId, active.family_id]
    );
    const req = reqRows[0];
    if (!req) return c.json({ error: 'REQUEST_NOT_FOUND', message: '未找到该变更申请' }, 404);
    if (req.status !== 'pending') {
      return c.json({ error: 'REQUEST_NOT_PENDING', message: '该变更申请已处理或已作废' }, 400);
    }
    if (req.requested_by === mp.userId) {
      return c.json(
        { error: 'SELF_APPROVAL_FORBIDDEN', message: '共同记录变更须由伴侣审批，发起人不可自行通过' },
        403
      );
    }

    if (decision === 'rejected') {
      await db.exec(
        `UPDATE public.family_change_requests
         SET status = 'rejected', reviewed_by = $2, reviewed_at = now()
         WHERE id = $1`,
        [reqId, mp.userId]
      );
      return c.json({ ok: true, status: 'rejected' });
    }

    await db.transaction(async (tx) => {
      await tx.exec(
        `UPDATE public.family_change_requests
         SET status = 'approved', reviewed_by = $2, reviewed_at = now()
         WHERE id = $1`,
        [reqId, mp.userId]
      );

      if (req.target_type === 'joint_transaction') {
        if (req.action === 'delete') {
          await tx.exec(
            "DELETE FROM public.transactions WHERE id = $1 AND ledger_id = $2 AND scope = 'family'",
            [req.target_id, active.joint_ledger_id]
          );
        } else {
          const curRows = await tx.query<{
            title: string;
            amount_cents: number;
            category_code: string;
            sub_category_name: string;
            occurred_on: string;
          }>(
            "SELECT title, amount_cents, category_code, sub_category_name, occurred_on FROM public.transactions WHERE id = $1 AND ledger_id = $2 AND scope = 'family'",
            [req.target_id, active.joint_ledger_id]
          );
          const cur = curRows[0];
          if (cur) {
            const patch = req.proposed_patch ?? {};
            const nextDate = patch.occurredOn ?? toIsoDate(cur.occurred_on);
            await tx.exec(
              `UPDATE public.transactions
               SET title = $2, amount_cents = $3, category_code = $4, sub_category_name = $5,
                   occurred_on = $6, budget_month = $7, updated_at = now()
               WHERE id = $1 AND ledger_id = $8`,
              [
                req.target_id,
                patch.title ?? cur.title,
                patch.amountCents ?? Number(cur.amount_cents),
                patch.categoryCode ?? cur.category_code,
                patch.subCategoryName ?? cur.sub_category_name,
                nextDate,
                nextDate.slice(0, 7),
                active.joint_ledger_id,
              ]
            );
          }
        }
      } else {
        // internal_transfer
        if (req.action === 'delete') {
          await tx.exec('DELETE FROM public.transactions WHERE id IN ($1, $2)', [
            `ftx_out_${req.target_id}`,
            `ftx_in_${req.target_id}`,
          ]);
          await tx.exec(
            "UPDATE public.family_internal_transfers SET status = 'cancelled' WHERE id = $1 AND family_id = $2",
            [req.target_id, active.family_id]
          );
        } else {
          const patch = req.proposed_patch ?? {};
          if (patch.amountCents) {
            await tx.exec(
              'UPDATE public.family_internal_transfers SET amount_cents = $2 WHERE id = $1 AND family_id = $3',
              [req.target_id, patch.amountCents, active.family_id]
            );
            await tx.exec(
              'UPDATE public.transactions SET amount_cents = $2, updated_at = now() WHERE id IN ($1, $3)',
              [`ftx_out_${req.target_id}`, patch.amountCents, `ftx_in_${req.target_id}`]
            );
          }
        }
      }
    });

    return c.json({ ok: true, status: 'approved' });
  }
);

mpFamilyRoutes.post('/family/wishes', zValidator('json', UpsertFamilyWishSchema), async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const body = c.req.valid('json');
  const active = await getActiveFamilyMembership(db, mp.userId);

  const id = `wish_${randomUUID().slice(0, 12)}`;
  const isShared = body.entryKind === 'monthly_consensus' ? true : Boolean(body.isShared);
  await db.exec(
    `INSERT INTO public.family_wishes_notes
      (id, family_id, author_user_id, entry_kind, year_month, title, content, is_shared)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      active?.family_id ?? null,
      mp.userId,
      body.entryKind,
      body.yearMonth ?? null,
      body.title,
      body.content,
      isShared,
    ]
  );

  return c.json({ id, isShared, ok: true }, 201);
});

mpFamilyRoutes.put(
  '/family/wishes/:id',
  zValidator(
    'json',
    z.object({
      title: z.string().trim().min(1).max(160).optional(),
      content: z.string().trim().max(600).optional(),
      isShared: z.boolean().optional(),
    })
  ),
  async (c) => {
    const db = c.get('db');
    const mp = c.get('mpUser')!;
    const wishId = c.req.param('id');
    const body = c.req.valid('json');

    const rows = await db.query<{ title: string; content: string; is_shared: boolean }>(
      'SELECT title, content, is_shared FROM public.family_wishes_notes WHERE id = $1 AND author_user_id = $2',
      [wishId, mp.userId]
    );
    const cur = rows[0];
    if (!cur) return c.json({ error: 'WISH_NOT_FOUND', message: '仅心愿作者本人可修改或切换分享开关' }, 404);

    await db.exec(
      `UPDATE public.family_wishes_notes
       SET title = $2, content = $3, is_shared = $4, updated_at = now()
       WHERE id = $1 AND author_user_id = $5`,
      [
        wishId,
        body.title ?? cur.title,
        body.content ?? cur.content,
        body.isShared !== undefined ? body.isShared : cur.is_shared,
        mp.userId,
      ]
    );

    return c.json({ ok: true });
  }
);

mpFamilyRoutes.post('/family/leave', async (c) => {
  const db = c.get('db');
  const mp = c.get('mpUser')!;
  const active = await getActiveFamilyMembership(db, mp.userId);
  if (!active) {
    return c.json({ error: 'NO_ACTIVE_FAMILY', message: '当前未加入任何有效双人家庭空间' }, 404);
  }

  let voidedTransfers = 0;
  let voidedChangeRequests = 0;

  await db.transaction(async (tx) => {
    const pTr = await tx.query<{ cnt: number | string }>(
      "SELECT count(*)::int AS cnt FROM public.family_internal_transfers WHERE family_id = $1 AND status = 'pending_confirm'",
      [active.family_id]
    );
    const pCr = await tx.query<{ cnt: number | string }>(
      "SELECT count(*)::int AS cnt FROM public.family_change_requests WHERE family_id = $1 AND status = 'pending'",
      [active.family_id]
    );
    voidedTransfers = Number(pTr[0]?.cnt ?? 0);
    voidedChangeRequests = Number(pCr[0]?.cnt ?? 0);

    await tx.exec(
      "UPDATE public.family_internal_transfers SET status = 'voided_on_exit' WHERE family_id = $1 AND status = 'pending_confirm'",
      [active.family_id]
    );
    await tx.exec(
      "UPDATE public.family_change_requests SET status = 'voided_on_exit' WHERE family_id = $1 AND status = 'pending'",
      [active.family_id]
    );
    await tx.exec(
      "UPDATE public.family_members SET status = 'left', left_at = now() WHERE family_id = $1 AND status IN ('active', 'invited')",
      [active.family_id]
    );
    await tx.exec(
      `UPDATE public.family_spaces
       SET status = 'archived', archived_at = now(), invite_code = NULL, invite_expires_at = NULL, updated_at = now()
       WHERE id = $1`,
      [active.family_id]
    );
  });

  return c.json({
    ok: true,
    archivedFamilyId: active.family_id,
    voidedTransfers,
    voidedChangeRequests,
  });
});
