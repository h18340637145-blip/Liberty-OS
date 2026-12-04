-- ============================================================================
-- LIBERTY OS v1.4 Incremental Migration: Stage 3 Notification Revocation & Overtime
-- Migration: 20261205000100_stage_three_enhancements
-- Compatible with Standard PostgreSQL 15+, CloudBase PostgreSQL, and PGlite
-- ============================================================================

-- 1. Notification lifecycle & display metric columns on public.user_notifications (PRD §10)
ALTER TABLE public.user_notifications
  ADD COLUMN IF NOT EXISTS status varchar(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'cancelled')),
  ADD COLUMN IF NOT EXISTS source_ref_id varchar(64),
  ADD COLUMN IF NOT EXISTS metric_label varchar(64);

CREATE INDEX IF NOT EXISTS idx_user_notifications_source_ref
  ON public.user_notifications(user_id, source_ref_id, status)
  WHERE source_ref_id IS NOT NULL;

-- 2. Explicit overtime marker on public.time_blocks (PRD §8 two-week overtime squeeze check)
ALTER TABLE public.time_blocks
  ADD COLUMN IF NOT EXISTS is_overtime boolean NOT NULL DEFAULT false;
