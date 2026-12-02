-- ============================================================================
-- LIBERTY OS Architecture Audit: Portability, Atomic Batch RPC & Stage 2/3 Schema
-- Migration: 20261202000100_portable_extensible_schema
-- Compatible with Standard PostgreSQL 15+, CloudBase PostgreSQL, and PGlite
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Atomic Multi-Statement Batch RPC for Stateless HTTP Gateway Transactions
--    Guarantees business writes + cache updates + immutable admin_audit_logs
--    commit or roll back together in a single PostgreSQL transaction.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.liberty_backend_batch_exec(statements jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog, public
AS $liberty_batch$
DECLARE
  jwt_role text;
  item jsonb;
  stmt text;
  want_rows boolean;
  one_rows jsonb;
  results jsonb := '[]'::jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    jwt_role := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role';
    IF current_user <> 'service_role' OR jwt_role IS DISTINCT FROM 'service_role' THEN
      RAISE insufficient_privilege USING MESSAGE = 'FORBIDDEN: 仅 LIBERTY 后端服务角色允许调用批量事务函数';
    END IF;
  END IF;

  IF jsonb_typeof(statements) IS DISTINCT FROM 'array' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'INVALID_BATCH_PAYLOAD: statements 必须为 JSON 数组';
  END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(statements)
  LOOP
    stmt := regexp_replace(COALESCE(item->>'statement', ''), ';\s*$', '');
    want_rows := COALESCE((item->>'return_rows')::boolean, false);

    IF stmt !~* '^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\s+' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'UNSUPPORTED_SQL: 批量事务仅允许 DML 与查询语句';
    END IF;

    IF want_rows THEN
      EXECUTE format(
        'WITH q AS (%s) SELECT COALESCE(jsonb_agg(to_jsonb(q)), ''[]''::jsonb) FROM q',
        stmt
      ) INTO one_rows;
      results := results || jsonb_build_array(COALESCE(one_rows, '[]'::jsonb));
    ELSE
      EXECUTE stmt;
      results := results || jsonb_build_array('[]'::jsonb);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('results', results);
END;
$liberty_batch$;

DO $batch_rpc_grants$
BEGIN
  REVOKE ALL ON FUNCTION public.liberty_backend_batch_exec(jsonb) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.liberty_backend_batch_exec(jsonb) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.liberty_backend_batch_exec(jsonb) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.liberty_backend_batch_exec(jsonb) TO service_role;
  END IF;
END
$batch_rpc_grants$;

-- ----------------------------------------------------------------------------
-- 2. Stage 1 Schema Refinements & Forward-Compatible Transaction Columns
-- ----------------------------------------------------------------------------
-- Normalize initial v1.0 config_versions snapshot so rollback restores full state
UPDATE public.config_versions
SET
  snapshot = jsonb_build_object(
    'buckets', jsonb_build_array(
      jsonb_build_object('code', 'essential', 'ratioBp', 3600),
      jsonb_build_object('code', 'flexible', 'ratioBp', 1700),
      jsonb_build_object('code', 'protection', 'ratioBp', 400),
      jsonb_build_object('code', 'growth', 'ratioBp', 350),
      jsonb_build_object('code', 'savings', 'ratioBp', 3950)
    ),
    'disabledCategoryCodes', '[]'::jsonb,
    'systemParams', jsonb_build_object(
      'simMaxSalaryCents', 4000000,
      'simMaxExpenseCents', 3000000,
      'simMaxYears', 10,
      'projectWipLimit', 2,
      'projectStaleDays', 30,
      'aiMinRecordedDays', 7,
      'sleepAlertHours', 6.5,
      'renewalAdvanceDays', 3
    )
  ),
  diff_summary = '初始化 5 大预算桶（36/17/4/3.5/39.5%）与 10 项标准细分类默认基线'
WHERE version = 'v1.0';

-- Forward-compatible columns on public.transactions for Stage 2 cross-month refunds,
-- advances/reimbursements, family internal transfers, and reversible lump-sum deductions
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS tx_kind varchar(32) NOT NULL DEFAULT 'regular'
    CHECK (tx_kind IN ('regular', 'refund', 'advance_out', 'reimbursement_in', 'family_transfer', 'calibration_diff')),
  ADD COLUMN IF NOT EXISTS linked_tx_id varchar(64) REFERENCES public.transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reimbursement_status varchar(24) NOT NULL DEFAULT 'none'
    CHECK (reimbursement_status IN ('none', 'pending', 'partial', 'settled', 'converted_expense')),
  ADD COLUMN IF NOT EXISTS deducted_lump_sum_cents bigint NOT NULL DEFAULT 0
    CHECK (deducted_lump_sum_cents >= 0);

CREATE INDEX IF NOT EXISTS idx_transactions_linked_tx_id
  ON public.transactions(linked_tx_id)
  WHERE linked_tx_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_project_id
  ON public.transactions(project_id)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_created
  ON public.ai_usage_logs(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_module_created
  ON public.admin_audit_logs(module, created_at DESC);

-- Unified temporary object ledger for 24h physical storage cleanup (voice & offline imports)
CREATE TABLE IF NOT EXISTS public.storage_objects (
  id varchar(64) PRIMARY KEY,
  bucket_id varchar(64) NOT NULL,
  object_key varchar(256) NOT NULL,
  owner_user_id varchar(64) REFERENCES public.master_users(id) ON DELETE SET NULL,
  purpose varchar(32) NOT NULL DEFAULT 'voice_temp'
    CHECK (purpose IN ('voice_temp', 'import_temp', 'export_temp')),
  byte_size integer NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  mime_type varchar(64) NOT NULL DEFAULT 'application/octet-stream',
  status varchar(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'cleaned', 'delete_failed')),
  expires_at timestamptz NOT NULL,
  cleaned_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket_id, object_key)
);

CREATE INDEX IF NOT EXISTS idx_storage_objects_cleanup
  ON public.storage_objects(status, expires_at);

-- ----------------------------------------------------------------------------
-- 3. Stage 2 Extensible Tables: Life Visions & Multi-Level Goal Tree (PRD §3)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.life_visions (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  dimension varchar(24) NOT NULL CHECK (dimension IN ('finance', 'career', 'family', 'health')),
  vision_statement text NOT NULL DEFAULT '',
  five_year_goal text NOT NULL DEFAULT '',
  target_year integer CHECK (target_year IS NULL OR target_year BETWEEN 2020 AND 2100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dimension)
);

CREATE TABLE IF NOT EXISTS public.life_goals (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  vision_id varchar(64) REFERENCES public.life_visions(id) ON DELETE SET NULL,
  parent_goal_id varchar(64) REFERENCES public.life_goals(id) ON DELETE CASCADE,
  level varchar(20) NOT NULL CHECK (level IN ('five_year', 'annual', 'quarterly', 'monthly')),
  scope varchar(20) NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'family')),
  title varchar(160) NOT NULL,
  metric_type varchar(32) NOT NULL DEFAULT 'qualitative_milestone'
    CHECK (metric_type IN ('total_savings_stock', 'period_net_savings', 'income_target', 'qualitative_milestone')),
  target_cents bigint CHECK (target_cents IS NULL OR target_cents >= 0),
  period_key varchar(16) NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_life_goals_user_level ON public.life_goals(user_id, level, status);
CREATE INDEX IF NOT EXISTS idx_life_goals_parent ON public.life_goals(parent_goal_id);

CREATE TABLE IF NOT EXISTS public.goal_actions (
  id varchar(64) PRIMARY KEY,
  goal_id varchar(64) NOT NULL REFERENCES public.life_goals(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  title varchar(200) NOT NULL,
  scheduled_date date NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done', 'skipped')),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_goal_actions_user_date ON public.goal_actions(user_id, scheduled_date);

-- ----------------------------------------------------------------------------
-- 4. Stage 2 Extensible Tables: Two-Person Family Space & Dual-Approval (PRD §6, §12)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.family_spaces (
  id varchar(64) PRIMARY KEY,
  name varchar(80) NOT NULL DEFAULT '我们的共同空间',
  joint_ledger_id varchar(64) NOT NULL UNIQUE REFERENCES public.ledgers(id) ON DELETE RESTRICT,
  pair_fingerprint varchar(160),
  effective_month char(7) NOT NULL,
  joint_rent_budget_cents bigint CHECK (joint_rent_budget_cents IS NULL OR joint_rent_budget_cents >= 0),
  status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE RESTRICT,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.family_members (
  id varchar(64) PRIMARY KEY,
  family_id varchar(64) NOT NULL REFERENCES public.family_spaces(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  role varchar(20) NOT NULL DEFAULT 'partner' CHECK (role IN ('initiator', 'partner')),
  status varchar(20) NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'left')),
  share_summary_to_ai boolean NOT NULL DEFAULT false,
  joined_at timestamptz,
  left_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (family_id, user_id)
);

-- PRD §6: Each user can belong to at most 1 active family space simultaneously
CREATE UNIQUE INDEX IF NOT EXISTS uniq_family_members_one_active_per_user
  ON public.family_members(user_id)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.family_internal_transfers (
  id varchar(64) PRIMARY KEY,
  family_id varchar(64) NOT NULL REFERENCES public.family_spaces(id) ON DELETE CASCADE,
  from_user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE RESTRICT,
  from_account_id varchar(64) NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  to_user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE RESTRICT,
  to_account_id varchar(64) REFERENCES public.accounts(id) ON DELETE RESTRICT,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  occurred_on date NOT NULL,
  related_joint_tx_id varchar(64) REFERENCES public.transactions(id) ON DELETE SET NULL,
  status varchar(24) NOT NULL DEFAULT 'pending_confirm'
    CHECK (status IN ('pending_confirm', 'confirmed', 'cancelled', 'voided_on_exit')),
  note varchar(200),
  idempotency_key varchar(128) NOT NULL UNIQUE,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_transfers_family_status
  ON public.family_internal_transfers(family_id, status);

CREATE TABLE IF NOT EXISTS public.family_change_requests (
  id varchar(64) PRIMARY KEY,
  family_id varchar(64) NOT NULL REFERENCES public.family_spaces(id) ON DELETE CASCADE,
  target_type varchar(32) NOT NULL CHECK (target_type IN ('joint_transaction', 'internal_transfer')),
  target_id varchar(64) NOT NULL,
  action varchar(20) NOT NULL CHECK (action IN ('update', 'delete')),
  requested_by varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE RESTRICT,
  reviewed_by varchar(64) REFERENCES public.master_users(id) ON DELETE RESTRICT,
  proposed_patch jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL DEFAULT '',
  status varchar(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'voided_on_exit')),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Prevent duplicate pending change requests on the same target record
CREATE UNIQUE INDEX IF NOT EXISTS uniq_family_pending_change_target
  ON public.family_change_requests(family_id, target_type, target_id)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.family_wishes_notes (
  id varchar(64) PRIMARY KEY,
  family_id varchar(64) REFERENCES public.family_spaces(id) ON DELETE CASCADE,
  author_user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  entry_kind varchar(24) NOT NULL CHECK (entry_kind IN ('wish', 'monthly_consensus')),
  year_month char(7),
  title varchar(160) NOT NULL,
  content text NOT NULL DEFAULT '',
  is_shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Stage 2 Extensible Table: Liberty AI Monthly Reviews with 7-Day Gate (PRD §9)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_monthly_reviews (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  review_month char(7) NOT NULL,
  version_no integer NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  authorized_scopes jsonb NOT NULL DEFAULT '["finance"]'::jsonb,
  recorded_days_by_scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  gate_passed boolean NOT NULL DEFAULT false,
  budget_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  report_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_drafts jsonb NOT NULL DEFAULT '[]'::jsonb,
  model_name varchar(64) NOT NULL DEFAULT 'glm-4-plus',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, review_month, version_no)
);

-- ----------------------------------------------------------------------------
-- 6. Stage 3 Extensible Tables: Career Skills, Personal Projects & 168h Health/Time (PRD §7, §8)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.career_skills (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  target_role varchar(80) NOT NULL DEFAULT '',
  transition_months integer CHECK (transition_months IS NULL OR transition_months BETWEEN 1 AND 120),
  skill_name varchar(64) NOT NULL,
  current_level integer NOT NULL DEFAULT 1 CHECK (current_level BETWEEN 1 AND 5),
  target_level integer NOT NULL DEFAULT 3 CHECK (target_level BETWEEN 1 AND 5),
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, skill_name)
);

CREATE TABLE IF NOT EXISTS public.learning_outputs (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  skill_id varchar(64) REFERENCES public.career_skills(id) ON DELETE SET NULL,
  title varchar(160) NOT NULL,
  progress_percent integer NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  artifact_url varchar(512),
  last_studied_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.personal_projects (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'ideation'
    CHECK (status IN ('ideation', 'validating', 'running', 'paused', 'archived')),
  hypothesis text NOT NULL DEFAULT '',
  stage_feedback text NOT NULL DEFAULT '',
  last_active_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_personal_projects_user_status
  ON public.personal_projects(user_id, status);

CREATE TABLE IF NOT EXISTS public.schedule_templates (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  day_type varchar(16) NOT NULL CHECK (day_type IN ('workday', 'restday')),
  blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, day_type)
);

CREATE TABLE IF NOT EXISTS public.time_blocks (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  record_date date NOT NULL,
  category varchar(24) NOT NULL
    CHECK (category IN ('sleep', 'work_commute', 'family_social', 'chores', 'autonomous')),
  sub_type varchar(24)
    CHECK (sub_type IS NULL OR sub_type IN ('study', 'project', 'exercise', 'rest')),
  project_id varchar(64) REFERENCES public.personal_projects(id) ON DELETE SET NULL,
  start_minute integer CHECK (start_minute IS NULL OR start_minute BETWEEN 0 AND 1439),
  end_minute integer CHECK (end_minute IS NULL OR end_minute BETWEEN 1 AND 1440),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
  is_confirmed boolean NOT NULL DEFAULT false,
  source varchar(20) NOT NULL DEFAULT 'manual'
    CHECK (source IN ('template_draft', 'manual', 'voice')),
  note varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_time_blocks_user_date
  ON public.time_blocks(user_id, record_date);

CREATE INDEX IF NOT EXISTS idx_time_blocks_project_confirmed
  ON public.time_blocks(project_id)
  WHERE project_id IS NOT NULL AND is_confirmed = TRUE;

CREATE TABLE IF NOT EXISTS public.daily_health_logs (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  record_date date NOT NULL,
  sleep_hours numeric(4,1) CHECK (sleep_hours IS NULL OR (sleep_hours >= 0 AND sleep_hours <= 24)),
  exercise_summary varchar(160) NOT NULL DEFAULT '',
  exercise_minutes integer NOT NULL DEFAULT 0 CHECK (exercise_minutes BETWEEN 0 AND 1440),
  energy_state varchar(20) NOT NULL DEFAULT 'energetic'
    CHECK (energy_state IN ('energetic', 'tired', 'sick')),
  medical_memo text,
  is_confirmed boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, record_date)
);

-- ----------------------------------------------------------------------------
-- 7. Stage 3 Extensible Tables: Proactive Alerts & Message Delivery Governance (PRD §10, §16)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_alert_settings (
  user_id varchar(64) PRIMARY KEY REFERENCES public.master_users(id) ON DELETE CASCADE,
  renewal_advance_days integer NOT NULL DEFAULT 3 CHECK (renewal_advance_days BETWEEN 1 AND 30),
  runway_warn_months numeric(4,1) NOT NULL DEFAULT 3.0 CHECK (runway_warn_months >= 0 AND runway_warn_months <= 60),
  wechat_sub_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  category varchar(24) NOT NULL
    CHECK (category IN ('finance_alert', 'family_collab', 'system_notice', 'custom_reminder')),
  title varchar(160) NOT NULL,
  summary text NOT NULL DEFAULT '',
  target_route varchar(200),
  dedupe_key varchar(160) NOT NULL UNIQUE,
  is_read boolean NOT NULL DEFAULT false,
  trigger_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_unread
  ON public.user_notifications(user_id, is_read, trigger_at DESC);

CREATE TABLE IF NOT EXISTS public.message_delivery_logs (
  id varchar(64) PRIMARY KEY,
  notification_id varchar(64) REFERENCES public.user_notifications(id) ON DELETE SET NULL,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  channel varchar(24) NOT NULL CHECK (channel IN ('in_app', 'wechat_subscribe')),
  template_id varchar(96),
  status varchar(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'cancelled')),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  error_message text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_message_delivery_logs_status
  ON public.message_delivery_logs(status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 8. Row-Level Security & Service-Role Hardening on All New Tables
-- ----------------------------------------------------------------------------
DO $rls_ext$
DECLARE
  tbl text;
  new_tables text[] := ARRAY[
    'storage_objects',
    'life_visions',
    'life_goals',
    'goal_actions',
    'family_spaces',
    'family_members',
    'family_internal_transfers',
    'family_change_requests',
    'family_wishes_notes',
    'ai_monthly_reviews',
    'career_skills',
    'learning_outputs',
    'personal_projects',
    'schedule_templates',
    'time_blocks',
    'daily_health_logs',
    'user_alert_settings',
    'user_notifications',
    'message_delivery_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY new_tables
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', tbl);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);
    END IF;
  END LOOP;
END
$rls_ext$;
