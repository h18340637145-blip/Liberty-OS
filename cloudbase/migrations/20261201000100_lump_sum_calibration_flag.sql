-- ============================================================================
-- LIBERTY OS Stage 1 Incremental Migration
-- Migration: 20261201000100_lump_sum_calibration_flag
-- Tracks whether a monthly lump-sum residual still awaits account calibration
-- ============================================================================

ALTER TABLE public.monthly_lump_sums
  ADD COLUMN IF NOT EXISTS needs_calibration boolean NOT NULL DEFAULT true;
