-- ============================================================================
-- LIBERTY OS Stage 2 Incremental Migration: Family Invite & Advance Reimburse
-- Migration: 20261203000100_stage_two_workflows
-- Compatible with Standard PostgreSQL 15+, CloudBase PostgreSQL, and PGlite
-- ============================================================================

-- 1. Family space WeChat friend invite code (24h TTL) & pair fingerprint index
ALTER TABLE public.family_spaces
  ADD COLUMN IF NOT EXISTS invite_code varchar(16) UNIQUE,
  ADD COLUMN IF NOT EXISTS invite_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_family_spaces_pair_fingerprint
  ON public.family_spaces(pair_fingerprint)
  WHERE pair_fingerprint IS NOT NULL;

-- 2. Advance / reimbursement principal cap columns on public.transactions
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS reimbursed_cents bigint NOT NULL DEFAULT 0
    CHECK (reimbursed_cents >= 0),
  ADD COLUMN IF NOT EXISTS converted_expense_cents bigint NOT NULL DEFAULT 0
    CHECK (converted_expense_cents >= 0);

DO $reimburse_chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_reimburse_not_exceed_principal'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_reimburse_not_exceed_principal
      CHECK (reimbursed_cents + converted_expense_cents <= amount_cents);
  END IF;
END
$reimburse_chk$;
