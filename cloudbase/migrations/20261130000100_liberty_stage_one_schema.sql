-- ============================================================================
-- LIBERTY OS Stage 1 Core Schema & Initial Seeds
-- Migration: 20261130000100_liberty_stage_one_schema
-- Compatible with both CloudBase SHARED PostgreSQL and local PGlite
-- ============================================================================

-- 1. C-End Core Tables
CREATE TABLE public.master_users (
  id varchar(64) PRIMARY KEY,
  wechat_openid varchar(128) NOT NULL UNIQUE,
  status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen', 'deleting')),
  frozen_reason text,
  token_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.user_profiles (
  user_id varchar(64) PRIMARY KEY REFERENCES public.master_users(id) ON DELETE CASCADE,
  display_name varchar(64) NOT NULL DEFAULT '',
  gender varchar(20) NOT NULL DEFAULT 'unspecified',
  birthday date,
  work_status varchar(40) NOT NULL DEFAULT '',
  role_title varchar(80) NOT NULL DEFAULT '',
  confirmed_necessary_cost_cents bigint CHECK (confirmed_necessary_cost_cents IS NULL OR confirmed_necessary_cost_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.salary_histories (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  effective_month char(7) NOT NULL,
  net_salary_cents bigint NOT NULL CHECK (net_salary_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, effective_month)
);

CREATE TABLE public.user_scene_switches (
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  scene_code varchar(32) NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scene_code)
);

CREATE TABLE public.ledgers (
  id varchar(64) PRIMARY KEY,
  owner_user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  type varchar(32) NOT NULL DEFAULT 'personal_default' CHECK (type IN ('personal_default', 'family_joint')),
  name varchar(64) NOT NULL DEFAULT '个人默认账本',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uniq_ledgers_personal_default
  ON public.ledgers(owner_user_id)
  WHERE type = 'personal_default';

CREATE TABLE public.accounts (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  name varchar(64) NOT NULL,
  account_type varchar(20) NOT NULL CHECK (account_type IN ('debit_card', 'cash')),
  pending_initial boolean NOT NULL DEFAULT true,
  include_in_savings boolean NOT NULL DEFAULT true,
  include_in_runway boolean NOT NULL DEFAULT true,
  initial_balance_cents bigint,
  baseline_balance_cents bigint NOT NULL DEFAULT 0,
  baseline_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_accounts_ledger_id ON public.accounts(ledger_id);

CREATE TABLE public.account_calibrations (
  id varchar(64) PRIMARY KEY,
  account_id varchar(64) NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  book_balance_cents bigint NOT NULL,
  actual_balance_cents bigint NOT NULL,
  diff_cents bigint NOT NULL,
  include_diff_in_uncategorized boolean NOT NULL DEFAULT false,
  note text,
  calibrated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.annual_budget_ratios (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  year integer NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  bucket_code varchar(32) NOT NULL,
  ratio_bp integer NOT NULL CHECK (ratio_bp BETWEEN 0 AND 10000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ledger_id, year, bucket_code)
);

CREATE TABLE public.monthly_budgets (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  year_month char(7) NOT NULL,
  bucket_code varchar(32) NOT NULL,
  ratio_bp integer NOT NULL CHECK (ratio_bp BETWEEN 0 AND 10000),
  effective_salary_cents bigint NOT NULL DEFAULT 0,
  cached_spent_cents bigint NOT NULL DEFAULT 0,
  game_sub_budget_cents bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ledger_id, year_month, bucket_code)
);

CREATE TABLE public.transactions (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  direction varchar(20) NOT NULL CHECK (direction IN ('income', 'expense', 'self_transfer')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  category_code varchar(40) NOT NULL,
  sub_category_name varchar(40) NOT NULL,
  bucket_code varchar(32) NOT NULL,
  occurred_on date NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  budget_month char(7) NOT NULL,
  bonus_period varchar(16),
  account_id varchar(64) NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  counterparty_account_id varchar(64) REFERENCES public.accounts(id) ON DELETE RESTRICT,
  title varchar(160) NOT NULL,
  note text,
  source varchar(20) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'voice', 'import')),
  import_source varchar(32),
  external_tx_id varchar(128),
  scope varchar(20) NOT NULL DEFAULT 'personal' CHECK (scope IN ('personal', 'family')),
  project_id varchar(64),
  beneficiary varchar(40),
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  idempotency_key varchar(128) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_transactions_ledger_month ON public.transactions(ledger_id, budget_month);
CREATE UNIQUE INDEX uniq_transactions_import_ext
  ON public.transactions(ledger_id, import_source, external_tx_id)
  WHERE import_source IS NOT NULL AND external_tx_id IS NOT NULL;

CREATE TABLE public.monthly_lump_sums (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  year_month char(7) NOT NULL,
  category_scope varchar(40) NOT NULL DEFAULT 'all',
  input_total_cents bigint NOT NULL CHECK (input_total_cents >= 0),
  residual_cents bigint NOT NULL CHECK (residual_cents >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ledger_id, year_month, category_scope)
);

CREATE TABLE public.subscriptions (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  name varchar(100) NOT NULL,
  category_code varchar(40) NOT NULL,
  sub_category_name varchar(40) NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  cycle varchar(20) NOT NULL CHECK (cycle IN ('monthly', 'quarterly', 'yearly')),
  next_renewal_date date,
  status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  last_tx_id varchar(64),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.import_jobs (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL REFERENCES public.ledgers(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  source varchar(32) NOT NULL CHECK (source IN ('wechat_offline', 'alipay_offline')),
  file_format varchar(16) NOT NULL CHECK (file_format IN ('csv', 'xlsx')),
  parser_template_version varchar(32) NOT NULL,
  storage_key varchar(256),
  detected_encoding varchar(32) NOT NULL DEFAULT 'UTF-8',
  total_rows integer NOT NULL DEFAULT 0,
  imported_rows integer NOT NULL DEFAULT 0,
  skipped_rows integer NOT NULL DEFAULT 0,
  duplicate_rows integer NOT NULL DEFAULT 0,
  error_rows integer NOT NULL DEFAULT 0,
  status varchar(24) NOT NULL CHECK (status IN ('parsing', 'preview_ready', 'completed', 'failed', 'cleaned')),
  error_message text,
  cleaned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.import_job_rows (
  id varchar(64) PRIMARY KEY,
  job_id varchar(64) NOT NULL REFERENCES public.import_jobs(id) ON DELETE CASCADE,
  row_no integer NOT NULL,
  occurred_on date,
  direction varchar(20) NOT NULL DEFAULT 'expense',
  amount_cents bigint NOT NULL DEFAULT 0,
  counterparty varchar(160) NOT NULL DEFAULT '',
  goods_desc varchar(200) NOT NULL DEFAULT '',
  payment_method varchar(80) NOT NULL DEFAULT '',
  mapped_account_id varchar(64),
  external_tx_id varchar(128),
  suggested_category_code varchar(40) NOT NULL DEFAULT 'lifestyle',
  suggested_sub_category varchar(40) NOT NULL DEFAULT '兴趣体验',
  row_status varchar(24) NOT NULL CHECK (row_status IN ('ready', 'duplicate', 'incomplete', 'imported', 'skipped')),
  candidate_tx_id varchar(64),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ai_usage_logs (
  id varchar(64) PRIMARY KEY,
  request_id varchar(64) NOT NULL,
  user_id varchar(64),
  task_type varchar(40) NOT NULL,
  model_name varchar(64) NOT NULL,
  latency_ms integer NOT NULL DEFAULT 0,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  status varchar(24) NOT NULL CHECK (status IN ('success', 'timeout_degraded', 'gate_blocked', 'error')),
  degrade_reason text,
  sanitized_hits integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. B-End Web Admin Governance & Configuration Tables
CREATE TABLE public.budget_bucket_dicts (
  code varchar(32) PRIMARY KEY,
  name varchar(64) NOT NULL,
  cycle varchar(32) NOT NULL CHECK (cycle IN ('monthly', 'annual_rollover', 'target_only')),
  default_ratio_bp integer NOT NULL CHECK (default_ratio_bp BETWEEN 0 AND 10000),
  is_savings boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.category_dicts (
  code varchar(40) PRIMARY KEY,
  name varchar(64) NOT NULL,
  bucket_code varchar(32) NOT NULL REFERENCES public.budget_bucket_dicts(code),
  optional_scene_code varchar(32),
  is_active boolean NOT NULL DEFAULT true,
  sub_categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  examples text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.system_params (
  id varchar(32) PRIMARY KEY,
  config_version varchar(32) NOT NULL DEFAULT 'v1.0',
  sim_max_salary_cents bigint NOT NULL DEFAULT 4000000,
  sim_max_expense_cents bigint NOT NULL DEFAULT 3000000,
  sim_max_years integer NOT NULL DEFAULT 10,
  project_wip_limit integer NOT NULL DEFAULT 2,
  project_stale_days integer NOT NULL DEFAULT 30,
  ai_min_recorded_days integer NOT NULL DEFAULT 7,
  sleep_alert_hours numeric(4,1) NOT NULL DEFAULT 6.5,
  renewal_advance_days integer NOT NULL DEFAULT 3,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.config_versions (
  version varchar(32) PRIMARY KEY,
  snapshot jsonb NOT NULL,
  diff_summary text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  published_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.import_parser_templates (
  id varchar(64) PRIMARY KEY,
  source varchar(32) NOT NULL CHECK (source IN ('wechat_offline', 'alipay_offline')),
  version varchar(32) NOT NULL,
  encoding_priority varchar(80) NOT NULL DEFAULT 'UTF-8,GBK',
  header_rules jsonb NOT NULL,
  column_mapping jsonb NOT NULL,
  ignored_statuses jsonb NOT NULL DEFAULT '[]'::jsonb,
  status varchar(20) NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ai_classification_rules (
  id varchar(64) PRIMARY KEY,
  rule_kind varchar(24) NOT NULL CHECK (rule_kind IN ('conflict', 'clear', 'ambiguous')),
  keywords jsonb NOT NULL,
  target_category_code varchar(40) NOT NULL,
  target_sub_category varchar(40) NOT NULL,
  reason text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.asr_hotwords (
  word varchar(64) PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ai_runtime_configs (
  id varchar(32) PRIMARY KEY,
  fast_model varchar(64) NOT NULL DEFAULT 'glm-4-flash',
  pro_model varchar(64) NOT NULL DEFAULT 'glm-4-plus',
  timeout_ms integer NOT NULL DEFAULT 6000,
  emergency_fallback boolean NOT NULL DEFAULT false,
  daily_user_quota integer NOT NULL DEFAULT 100,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.reconciliation_runs (
  id varchar(64) PRIMARY KEY,
  ledger_id varchar(64) NOT NULL,
  run_mode varchar(20) NOT NULL CHECK (run_mode IN ('readonly_check', 'controlled_recalc')),
  has_diff boolean NOT NULL DEFAULT false,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.admin_export_jobs (
  id varchar(64) PRIMARY KEY,
  report_month char(7) NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.cron_job_runs (
  id varchar(64) PRIMARY KEY,
  job_code varchar(64) NOT NULL,
  job_name varchar(80) NOT NULL,
  cron_expr varchar(40) NOT NULL,
  business_date date NOT NULL DEFAULT CURRENT_DATE,
  scanned_count integer NOT NULL DEFAULT 0,
  affected_count integer NOT NULL DEFAULT 0,
  status varchar(20) NOT NULL CHECK (status IN ('success', 'partial_failed', 'failed')),
  run_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.system_announcements (
  id varchar(64) PRIMARY KEY,
  title varchar(160) NOT NULL,
  announcement_type varchar(32) NOT NULL CHECK (announcement_type IN ('notice', 'feature', 'import_tip', 'maintenance')),
  position varchar(24) NOT NULL DEFAULT 'top_bar' CHECK (position IN ('top_bar', 'modal')),
  status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'offline')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.admin_login_attempts (
  key varchar(64) PRIMARY KEY,
  failed_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.admin_audit_logs (
  id varchar(64) PRIMARY KEY,
  actor varchar(64) NOT NULL,
  source_ip varchar(64) NOT NULL DEFAULT 'unknown',
  module varchar(40) NOT NULL,
  action varchar(64) NOT NULL,
  target_id varchar(128) NOT NULL,
  reason text NOT NULL,
  before_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Immutable Audit Log Enforcement Trigger (blocks UPDATE and DELETE in all environments)
CREATE OR REPLACE FUNCTION public.fn_prevent_admin_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $audit_guard$
BEGIN
  RAISE EXCEPTION 'ADMIN_AUDIT_LOGS_IMMUTABLE: 审计日志只读，禁止修改或删除';
END;
$audit_guard$;

CREATE TRIGGER trg_prevent_admin_audit_mutation
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_admin_audit_mutation();

-- 3. Seed Initial Scheme-A Dictionaries, Templates & Rules
INSERT INTO public.budget_bucket_dicts (code, name, cycle, default_ratio_bp, is_savings, sort_order, description) VALUES
  ('essential', '基础必要生活', 'monthly', 3600, false, 1, '刚性日常开销，直接对应经济安全周期基线，桶内自然弹性互补'),
  ('flexible', '弹性生活与出行', 'monthly', 1700, false, 2, '体验与弹性消费池，平时结余可用于旅行与探亲'),
  ('protection', '保障与防风险', 'annual_rollover', 400, false, 3, '低频刚性兜底支出，按月计提、按全年累计判断超支，避免单月交保费误报'),
  ('growth', '成长与个人事业', 'monthly', 350, false, 4, '职业进阶与副业试错独立预算池，可关联项目成本'),
  ('savings', '储蓄目标', 'target_only', 3950, true, 5, '计划储蓄额，不计入支出预算，与 4 个支出桶合计 ≤ 100%');

INSERT INTO public.category_dicts (code, name, bucket_code, optional_scene_code, is_active, sub_categories, examples, sort_order) VALUES
  ('housing', '居住', 'essential', NULL, true, '["房租","物业","水电燃气"]'::jsonb, '房租、物业费、水电燃气费', 1),
  ('dining', '餐饮', 'essential', NULL, true, '["日常用餐","食材","聚餐"]'::jsonb, '午餐、外卖、买菜、聚餐', 2),
  ('transport', '交通', 'essential', NULL, true, '["公共交通","打车","用车"]'::jsonb, '公交、地铁、网约车、油费、停车费', 3),
  ('cat', '养猫', 'essential', 'cat', true, '["主粮","零食","驱虫与用药","就诊"]'::jsonb, '猫粮、猫零食、驱虫药、宠物医院检查和治疗', 4),
  ('lifestyle', '生活与娱乐', 'flexible', NULL, true, '["美妆","衣鞋","零食","兴趣体验","游戏","数字内容"]'::jsonb, '化妆品、衣服、鞋子、兴趣班、游戏充值、影音会员', 5),
  ('travel', '旅行', 'flexible', NULL, true, '["交通","住宿","游玩"]'::jsonb, '旅行车票、酒店、景点门票', 6),
  ('homecoming', '回家探亲', 'flexible', NULL, true, '["往返交通","途中住宿"]'::jsonb, '回家的火车票、机票及途中住宿', 7),
  ('insurance', '保险', 'protection', NULL, true, '["本人","长辈","猫"]'::jsonb, '个人保费、长辈保费、猫保险保费', 8),
  ('medical', '医疗', 'protection', NULL, true, '["药品","门诊检查","治疗"]'::jsonb, '人用药品、医院挂号、检查和治疗费用', 9),
  ('startup', '个人创业', 'growth', NULL, true, '["服务器","域名","SaaS 与工具"]'::jsonb, '云服务器租费、域名续费、创业项目工具订阅', 10),
  ('learning', '个人提升', 'growth', NULL, true, '["课程","知识付费","学习工具"]'::jsonb, '技能课程、知识社群、学习工具订阅', 11);

INSERT INTO public.system_params (id, config_version) VALUES ('global', 'v1.0');

INSERT INTO public.config_versions (version, snapshot, diff_summary, is_active) VALUES
  ('v1.0', '{"ratios":"36/17/4/3.5/39.5","catDefault":false}'::jsonb, '初始化方案 A 5 大预算桶与 11 细分类默认基线', true);

INSERT INTO public.import_parser_templates (id, source, version, encoding_priority, header_rules, column_mapping, ignored_statuses, status) VALUES
  (
    'tpl_wechat_v1',
    'wechat_offline',
    'v1.0',
    'UTF-8,GBK',
    '["交易时间","收/支","金额(元)","交易对方","支付方式","当前状态","交易单号"]'::jsonb,
    '{"date":"交易时间","direction":"收/支","amount":"金额(元)","counterparty":"交易对方","goods":"商品","paymentMethod":"支付方式","status":"当前状态","txId":"交易单号"}'::jsonb,
    '["已关闭","未付款","对方已退还"]'::jsonb,
    'published'
  ),
  (
    'tpl_alipay_v1',
    'alipay_offline',
    'v1.0',
    'GBK,UTF-8',
    '["交易时间","收/支","金额","交易对方","收/付款方式","交易状态","交易订单号"]'::jsonb,
    '{"date":"交易时间","direction":"收/支","amount":"金额","counterparty":"交易对方","goods":"商品说明","paymentMethod":"收/付款方式","status":"交易状态","txId":"交易订单号"}'::jsonb,
    '["交易关闭","等待付款"]'::jsonb,
    'published'
  );

INSERT INTO public.ai_classification_rules (id, rule_kind, keywords, target_category_code, target_sub_category, reason, enabled) VALUES
  ('RULE-01', 'conflict', '["猫保险","宠物险","猫险"]'::jsonb, 'insurance', '猫', '描述含保费属性，提醒改选「保险 → 猫」并标记保障对象为猫（保费与就诊分别统计）', true),
  ('RULE-02', 'clear', '["驱虫","猫粮","猫砂","宠物医院"]'::jsonb, 'cat', '驱虫与用药', '消费对象明确为猫，归入「养猫」场景细分类', true),
  ('RULE-03', 'ambiguous', '["买药","药店","处方"]'::jsonb, 'medical', '药品', '请核对分类：请确认是人用药（医疗 → 药品）还是猫用药（养猫 → 驱虫与用药）', true);

INSERT INTO public.asr_hotwords (word, enabled) VALUES
  ('LIBERTY', true), ('GPT Plus', true), ('Gemini', true), ('百万医疗险', true), ('驱虫药', true), ('C++', true), ('QNX', true), ('Android', true);

INSERT INTO public.ai_runtime_configs (id, fast_model, pro_model, timeout_ms, emergency_fallback, daily_user_quota)
VALUES ('global', 'glm-4-flash', 'glm-4-plus', 6000, false, 100);

INSERT INTO public.cron_job_runs (id, job_code, job_name, cron_expr, scanned_count, affected_count, status)
VALUES ('CRON-INIT-1', 'cos_temp_cleanup', 'COS 临时账单／录音 24h 清理巡检', '0 3 * * *', 0, 0, 'success');

INSERT INTO public.system_announcements (id, title, announcement_type, position, status)
VALUES ('ANN-INIT-1', '欢迎使用 LIBERTY：小程序支持微信会话导入离线账单与语音跨卡记账', 'import_tip', 'top_bar', 'active');

-- 4. Lock Down Direct Client Access & Enable Row-Level Security on All Tables
DO $rls_lockdown$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.tablename);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl.tablename);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl.tablename);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', tbl.tablename);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', tbl.tablename);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.admin_audit_logs FROM service_role;
  END IF;
END
$rls_lockdown$;
