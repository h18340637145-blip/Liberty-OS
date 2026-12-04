-- ============================================================================
-- LIBERTY OS 2026-12-04 PRD Refactor Migration:
--   1. life_goals.quantify_by_amount (+ historical backfill for amount goals)
--   2. goal_daily_marks (PRD §19 Monthly Goal Calendar: achieved / missed)
--   3. transactions.advance_category_code (4 dedicated work-advance categories)
--   4. linked_tx_id index for historical-refund deletion guard
-- Migration: 20261204000100_goal_calendar_and_finance_refactor
-- Compatible with Standard PostgreSQL 15+, CloudBase PostgreSQL, and PGlite
-- ============================================================================

-- 1. Optional amount quantification switch on public.life_goals (default OFF)
ALTER TABLE public.life_goals
  ADD COLUMN IF NOT EXISTS quantify_by_amount boolean NOT NULL DEFAULT false;

-- Backfill historical goals that already carried an amount target (> 0)
UPDATE public.life_goals
SET quantify_by_amount = true
WHERE quantify_by_amount = false
  AND target_cents IS NOT NULL
  AND target_cents > 0
  AND metric_type <> 'qualitative_milestone';

-- 2. Monthly goal calendar daily marks (PRD §3 & §19)
--    Tri-state semantics: row('achieved') | row('missed') | row absent (unmarked)
CREATE TABLE IF NOT EXISTS public.goal_daily_marks (
  id varchar(64) PRIMARY KEY,
  goal_id varchar(64) NOT NULL REFERENCES public.life_goals(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  mark_date date NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('achieved', 'missed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (goal_id, mark_date)
);

CREATE INDEX IF NOT EXISTS idx_goal_daily_marks_user_date
  ON public.goal_daily_marks(user_id, mark_date);

CREATE INDEX IF NOT EXISTS idx_goal_daily_marks_goal_date
  ON public.goal_daily_marks(goal_id, mark_date);

DO $rls_goal_calendar$
BEGIN
  ALTER TABLE public.goal_daily_marks ENABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.goal_daily_marks FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.goal_daily_marks FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.goal_daily_marks TO service_role;
  END IF;
END
$rls_goal_calendar$;

-- 3. Dedicated 4 work-advance categories on public.transactions (PRD §4)
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS advance_category_code varchar(32);

DO $adv_cat_chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_transactions_advance_category_code'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_advance_category_code
      CHECK (
        advance_category_code IS NULL
        OR advance_category_code IN ('adv_transport', 'adv_dining', 'adv_supplies', 'adv_labor')
      );
  END IF;
END
$adv_cat_chk$;

-- 4. Index for fast historical-refund lookup during original-payment deletion preview/guard
CREATE INDEX IF NOT EXISTS idx_transactions_linked_tx_id
  ON public.transactions(linked_tx_id)
  WHERE linked_tx_id IS NOT NULL;
