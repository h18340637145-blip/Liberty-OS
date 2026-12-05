# 数据库 Schema 参考手册（自动生成）

> **DO NOT EDIT MANUALLY.** 本文件由 `scripts/generate-db-schema.mjs` 从 `cloudbase/migrations/*.sql` 自动解析生成，并由 `pnpm harness:check` 强制校验零漂移。
> - **迁移脚本总数**：9 份
> - **数据表总数**：50 张（100% 开启 PostgreSQL Row-Level Security，撤销 `PUBLIC`/`anon`/`authenticated` 直连权限，仅授权 `service_role`）
> - **迁移源摘要（SHA-256 前 16 位）**：`8f10a0bba0996bd5`
> - **更新命令**：修改或新增 `cloudbase/migrations/*.sql` 后，必须运行 `pnpm docs:gen-schema`。

## 1. 迁移演进台账

| 序号 | 迁移文件名 |
| --- | --- |
| 1 | `cloudbase/migrations/20261130000100_liberty_stage_one_schema.sql` |
| 2 | `cloudbase/migrations/20261130000200_liberty_stage_one_rpc.sql` |
| 3 | `cloudbase/migrations/20261201000100_lump_sum_calibration_flag.sql` |
| 4 | `cloudbase/migrations/20261201000200_prd_ten_categories_and_supplement_mode.sql` |
| 5 | `cloudbase/migrations/20261202000100_portable_extensible_schema.sql` |
| 6 | `cloudbase/migrations/20261203000100_stage_two_workflows.sql` |
| 7 | `cloudbase/migrations/20261204000100_goal_calendar_and_finance_refactor.sql` |
| 8 | `cloudbase/migrations/20261205000100_stage_three_enhancements.sql` |
| 9 | `cloudbase/migrations/20261205000200_time_block_day_overrides.sql` |

## 2. 数据库存储过程与触发器

### 2.1 受控网关 RPC 函数

| 函数签名 | 返回类型 | 来源迁移 | 安全边界说明 |
| --- | --- | --- | --- |
| `public.fn_prevent_admin_audit_mutation()` | `trigger` | `20261130000100_liberty_stage_one_schema.sql` | 审计表防篡改触发器函数，拦截一切 UPDATE / DELETE |
| `public.liberty_backend_exec(statement text, return_rows boolean DEFAULT true)` | `jsonb` | `20261130000200_liberty_stage_one_rpc.sql` | 仅允许 `service_role` 调用，正则拦截 DDL，仅放行 SELECT/INSERT/UPDATE/DELETE/WITH |
| `public.liberty_backend_batch_exec(statements jsonb)` | `jsonb` | `20261202000100_portable_extensible_schema.sql` | 仅允许 `service_role` 调用，正则拦截 DDL，仅放行 SELECT/INSERT/UPDATE/DELETE/WITH |

### 2.2 触发器

| 触发器名 | 绑定表 | 时机与事件 | 来源迁移 |
| --- | --- | --- | --- |
| `trg_prevent_admin_audit_mutation` | `public.admin_audit_logs` | `BEFORE UPDATE OR DELETE` | `20261130000100_liberty_stage_one_schema.sql` |

## 3. 全量数据表总览（49 张）

| 表名 | 所属领域 | 交付状态 | 字段数 | 初始迁移 |
| --- | --- | --- | --- | --- |
| [`master_users`](#publicmaster_users) | C1 · 身份与档案 | 一期已上线 | 7 | `20261130000100_liberty_stage_one_schema.sql` |
| [`user_profiles`](#publicuser_profiles) | C1 · 身份与档案 | 一期已上线 | 8 | `20261130000100_liberty_stage_one_schema.sql` |
| [`salary_histories`](#publicsalary_histories) | C1 · 身份与档案 | 一期已上线 | 5 | `20261130000100_liberty_stage_one_schema.sql` |
| [`user_scene_switches`](#publicuser_scene_switches) | C1 · 身份与档案 | 一期已上线 | 4 | `20261130000100_liberty_stage_one_schema.sql` |
| [`ledgers`](#publicledgers) | C2 · 账本、账户与预算 | 一期已上线 | 7 | `20261130000100_liberty_stage_one_schema.sql` |
| [`accounts`](#publicaccounts) | C2 · 账本、账户与预算 | 一期已上线 | 13 | `20261130000100_liberty_stage_one_schema.sql` |
| [`account_calibrations`](#publicaccount_calibrations) | C2 · 账本、账户与预算 | 一期已上线 | 9 | `20261130000100_liberty_stage_one_schema.sql` |
| [`annual_budget_ratios`](#publicannual_budget_ratios) | C2 · 账本、账户与预算 | 一期已上线 | 6 | `20261130000100_liberty_stage_one_schema.sql` |
| [`monthly_budgets`](#publicmonthly_budgets) | C2 · 账本、账户与预算 | 一期已上线 | 9 | `20261130000100_liberty_stage_one_schema.sql` |
| [`transactions`](#publictransactions) | C3 · 流水、补录、垫付与导入 | 一/二期已上线 | 33 | `20261130000100_liberty_stage_one_schema.sql` |
| [`monthly_lump_sums`](#publicmonthly_lump_sums) | C3 · 流水、补录、垫付与导入 | 一期已上线 | 9 | `20261130000100_liberty_stage_one_schema.sql` |
| [`subscriptions`](#publicsubscriptions) | C3 · 流水、补录、垫付与导入 | 一期已上线 | 13 | `20261130000100_liberty_stage_one_schema.sql` |
| [`import_jobs`](#publicimport_jobs) | C3 · 流水、补录、垫付与导入 | 一期已上线 | 17 | `20261130000100_liberty_stage_one_schema.sql` |
| [`import_job_rows`](#publicimport_job_rows) | C3 · 流水、补录、垫付与导入 | 一期已上线 | 16 | `20261130000100_liberty_stage_one_schema.sql` |
| [`ai_usage_logs`](#publicai_usage_logs) | C6 · AI 语音、分类与月度复盘 | 一期已上线 | 12 | `20261130000100_liberty_stage_one_schema.sql` |
| [`budget_bucket_dicts`](#publicbudget_bucket_dicts) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 8 | `20261130000100_liberty_stage_one_schema.sql` |
| [`category_dicts`](#publiccategory_dicts) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 9 | `20261130000100_liberty_stage_one_schema.sql` |
| [`system_params`](#publicsystem_params) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 11 | `20261130000100_liberty_stage_one_schema.sql` |
| [`config_versions`](#publicconfig_versions) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 5 | `20261130000100_liberty_stage_one_schema.sql` |
| [`import_parser_templates`](#publicimport_parser_templates) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 9 | `20261130000100_liberty_stage_one_schema.sql` |
| [`ai_classification_rules`](#publicai_classification_rules) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 8 | `20261130000100_liberty_stage_one_schema.sql` |
| [`asr_hotwords`](#publicasr_hotwords) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 3 | `20261130000100_liberty_stage_one_schema.sql` |
| [`ai_runtime_configs`](#publicai_runtime_configs) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 7 | `20261130000100_liberty_stage_one_schema.sql` |
| [`reconciliation_runs`](#publicreconciliation_runs) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 7 | `20261130000100_liberty_stage_one_schema.sql` |
| [`admin_export_jobs`](#publicadmin_export_jobs) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 5 | `20261130000100_liberty_stage_one_schema.sql` |
| [`cron_job_runs`](#publiccron_job_runs) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 9 | `20261130000100_liberty_stage_one_schema.sql` |
| [`system_announcements`](#publicsystem_announcements) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 7 | `20261130000100_liberty_stage_one_schema.sql` |
| [`admin_login_attempts`](#publicadmin_login_attempts) | B1 · Web 后台字典、治理与只增审计 | 一期已上线 | 4 | `20261130000100_liberty_stage_one_schema.sql` |
| [`admin_audit_logs`](#publicadmin_audit_logs) | B1 · Web 后台字典、治理与只增审计 | 一期已上线（触发器防删改） | 10 | `20261130000100_liberty_stage_one_schema.sql` |
| [`storage_objects`](#publicstorage_objects) | C3 · 流水、补录、垫付与导入 | 一期已上线 | 12 | `20261202000100_portable_extensible_schema.sql` |
| [`life_visions`](#publiclife_visions) | C4 · 愿景与目标日历 | 二期已上线 | 7 | `20261202000100_portable_extensible_schema.sql` |
| [`life_goals`](#publiclife_goals) | C4 · 愿景与目标日历 | 二期已上线 | 17 | `20261202000100_portable_extensible_schema.sql` |
| [`goal_actions`](#publicgoal_actions) | C4 · 愿景与目标日历 | 历史兼容保留（退出日常统计） | 9 | `20261202000100_portable_extensible_schema.sql` |
| [`family_spaces`](#publicfamily_spaces) | C5 · 双人家庭共同空间 | 二期已上线 | 13 | `20261202000100_portable_extensible_schema.sql` |
| [`family_members`](#publicfamily_members) | C5 · 双人家庭共同空间 | 二期已上线 | 9 | `20261202000100_portable_extensible_schema.sql` |
| [`family_internal_transfers`](#publicfamily_internal_transfers) | C5 · 双人家庭共同空间 | 二期已上线 | 14 | `20261202000100_portable_extensible_schema.sql` |
| [`family_change_requests`](#publicfamily_change_requests) | C5 · 双人家庭共同空间 | 二期已上线 | 12 | `20261202000100_portable_extensible_schema.sql` |
| [`family_wishes_notes`](#publicfamily_wishes_notes) | C5 · 双人家庭共同空间 | 二期已上线 | 10 | `20261202000100_portable_extensible_schema.sql` |
| [`ai_monthly_reviews`](#publicai_monthly_reviews) | C6 · AI 语音、分类与月度复盘 | 二期已上线 | 13 | `20261202000100_portable_extensible_schema.sql` |
| [`career_skills`](#publiccareer_skills) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 9 | `20261202000100_portable_extensible_schema.sql` |
| [`learning_outputs`](#publiclearning_outputs) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 9 | `20261202000100_portable_extensible_schema.sql` |
| [`personal_projects`](#publicpersonal_projects) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 10 | `20261202000100_portable_extensible_schema.sql` |
| [`schedule_templates`](#publicschedule_templates) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 5 | `20261202000100_portable_extensible_schema.sql` |
| [`time_blocks`](#publictime_blocks) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 15 | `20261202000100_portable_extensible_schema.sql` |
| [`daily_health_logs`](#publicdaily_health_logs) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 11 | `20261202000100_portable_extensible_schema.sql` |
| [`user_alert_settings`](#publicuser_alert_settings) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 5 | `20261202000100_portable_extensible_schema.sql` |
| [`user_notifications`](#publicuser_notifications) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 14 | `20261202000100_portable_extensible_schema.sql` |
| [`message_delivery_logs`](#publicmessage_delivery_logs) | C7 · 职业项目、168h 时间与主动预警 | 三期已上线（v1.4） | 10 | `20261202000100_portable_extensible_schema.sql` |
| [`goal_daily_marks`](#publicgoal_daily_marks) | C4 · 愿景与目标日历 | 二期已上线（2026-12-04） | 7 | `20261204000100_goal_calendar_and_finance_refactor.sql` |
| [`time_block_day_overrides`](#publictime_block_day_overrides) | 未分类（需在生成脚本登记） | 待核对 | 3 | `20261205000200_time_block_day_overrides.sql` |

## 4. 逐表字段与约束明细

### `public.master_users`

- **领域**：C1 · 身份与档案 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `wechat_openid` | `varchar(128)` | NO | `—` | UNIQUE |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'frozen', 'deleting')) |
| `frozen_reason` | `text` | YES | `—` | — |
| `token_version` | `integer` | NO | `1` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.user_profiles`

- **领域**：C1 · 身份与档案 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `user_id` | `varchar(64)` | NO | `—` | PK; FK → master_users.id (CASCADE) |
| `display_name` | `varchar(64)` | NO | `''` | — |
| `gender` | `varchar(20)` | NO | `'unspecified'` | — |
| `birthday` | `date` | YES | `—` | — |
| `work_status` | `varchar(40)` | NO | `''` | — |
| `role_title` | `varchar(80)` | NO | `''` | — |
| `confirmed_necessary_cost_cents` | `bigint` | YES | `—` | CHECK (confirmed_necessary_cost_cents IS NULL OR confirmed_necessary_cost_cents >= 0) |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.salary_histories`

- **领域**：C1 · 身份与档案 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `effective_month` | `char(7)` | NO | `—` | — |
| `net_salary_cents` | `bigint` | NO | `—` | CHECK (net_salary_cents >= 0) |
| `created_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (user_id, effective_month)`

### `public.user_scene_switches`

- **领域**：C1 · 身份与档案 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `scene_code` | `varchar(32)` | NO | `—` | — |
| `enabled` | `boolean` | NO | `false` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `PRIMARY KEY (user_id, scene_code)`

### `public.ledgers`

- **领域**：C2 · 账本、账户与预算 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `owner_user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `type` | `varchar(32)` | NO | `'personal_default'` | CHECK (type IN ('personal_default', 'family_joint')) |
| `name` | `varchar(64)` | NO | `'个人默认账本'` | — |
| `version` | `integer` | NO | `1` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `uniq_ledgers_personal_default` (UNIQUE `(owner_user_id) WHERE type = 'personal_default'`)

### `public.accounts`

- **领域**：C2 · 账本、账户与预算 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `name` | `varchar(64)` | NO | `—` | — |
| `account_type` | `varchar(20)` | NO | `—` | CHECK (account_type IN ('debit_card', 'cash')) |
| `pending_initial` | `boolean` | NO | `true` | — |
| `include_in_savings` | `boolean` | NO | `true` | — |
| `include_in_runway` | `boolean` | NO | `true` | — |
| `initial_balance_cents` | `bigint` | YES | `—` | — |
| `baseline_balance_cents` | `bigint` | NO | `0` | — |
| `baseline_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_accounts_ledger_id` (`(ledger_id)`)

### `public.account_calibrations`

- **领域**：C2 · 账本、账户与预算 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `account_id` | `varchar(64)` | NO | `—` | FK → accounts.id (CASCADE) |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `book_balance_cents` | `bigint` | NO | `—` | — |
| `actual_balance_cents` | `bigint` | NO | `—` | — |
| `diff_cents` | `bigint` | NO | `—` | — |
| `include_diff_in_uncategorized` | `boolean` | NO | `false` | — |
| `note` | `text` | YES | `—` | — |
| `calibrated_at` | `timestamptz` | NO | `now()` | — |

### `public.annual_budget_ratios`

- **领域**：C2 · 账本、账户与预算 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `year` | `integer` | NO | `—` | CHECK (year BETWEEN 2020 AND 2100) |
| `bucket_code` | `varchar(32)` | NO | `—` | — |
| `ratio_bp` | `integer` | NO | `—` | CHECK (ratio_bp BETWEEN 0 AND 10000) |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (ledger_id, year, bucket_code)`

### `public.monthly_budgets`

- **领域**：C2 · 账本、账户与预算 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `year_month` | `char(7)` | NO | `—` | — |
| `bucket_code` | `varchar(32)` | NO | `—` | — |
| `ratio_bp` | `integer` | NO | `—` | CHECK (ratio_bp BETWEEN 0 AND 10000) |
| `effective_salary_cents` | `bigint` | NO | `0` | — |
| `cached_spent_cents` | `bigint` | NO | `0` | — |
| `game_sub_budget_cents` | `bigint` | YES | `—` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (ledger_id, year_month, bucket_code)`

### `public.transactions`

- **领域**：C3 · 流水、补录、垫付与导入 ｜ **状态**：一/二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `direction` | `varchar(20)` | NO | `—` | CHECK (direction IN ('income', 'expense', 'self_transfer')) |
| `amount_cents` | `bigint` | NO | `—` | CHECK (amount_cents > 0) |
| `category_code` | `varchar(40)` | NO | `—` | — |
| `sub_category_name` | `varchar(40)` | NO | `—` | — |
| `bucket_code` | `varchar(32)` | NO | `—` | — |
| `occurred_on` | `date` | NO | `—` | — |
| `occurred_at` | `timestamptz` | NO | `now()` | — |
| `budget_month` | `char(7)` | NO | `—` | — |
| `bonus_period` | `varchar(16)` | YES | `—` | — |
| `account_id` | `varchar(64)` | NO | `—` | FK → accounts.id (RESTRICT) |
| `counterparty_account_id` | `varchar(64)` | YES | `—` | FK → accounts.id (RESTRICT) |
| `title` | `varchar(160)` | NO | `—` | — |
| `note` | `text` | YES | `—` | — |
| `source` | `varchar(20)` | NO | `'manual'` | CHECK (source IN ('manual', 'voice', 'import')) |
| `import_source` | `varchar(32)` | YES | `—` | — |
| `external_tx_id` | `varchar(128)` | YES | `—` | — |
| `scope` | `varchar(20)` | NO | `'personal'` | CHECK (scope IN ('personal', 'family')) |
| `project_id` | `varchar(64)` | YES | `—` | — |
| `beneficiary` | `varchar(40)` | YES | `—` | — |
| `tags` | `jsonb` | NO | `'[]'::jsonb` | — |
| `idempotency_key` | `varchar(128)` | NO | `—` | UNIQUE |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
| `tx_kind` | `varchar(32)` | NO | `'regular'` | CHECK (tx_kind IN ('regular', 'refund', 'advance_out', 'reimbursement_in', 'family_transfer', 'calibration_diff')) |
| `linked_tx_id` | `varchar(64)` | YES | `—` | FK → transactions.id (SET NULL) |
| `reimbursement_status` | `varchar(24)` | NO | `'none'` | CHECK (reimbursement_status IN ('none', 'pending', 'partial', 'settled', 'converted_expense')) |
| `deducted_lump_sum_cents` | `bigint` | NO | `0` | CHECK (deducted_lump_sum_cents >= 0) |
| `reimbursed_cents` | `bigint` | NO | `0` | CHECK (reimbursed_cents >= 0) |
| `converted_expense_cents` | `bigint` | NO | `0` | CHECK (converted_expense_cents >= 0) |
| `advance_category_code` | `varchar(32)` | YES | `—` | — |

- **表级约束**：
  - `CONSTRAINT chk_reimburse_not_exceed_principal CHECK (reimbursed_cents + converted_expense_cents <= amount_cents)`
  - `CONSTRAINT chk_transactions_advance_category_code CHECK ( advance_category_code IS NULL OR advance_category_code IN ('adv_transport', 'adv_dining', 'adv_supplies', 'adv_labor') )`
- **索引**：
  - `idx_transactions_ledger_month` (`(ledger_id, budget_month)`)
  - `uniq_transactions_import_ext` (UNIQUE `(ledger_id, import_source, external_tx_id) WHERE import_source IS NOT NULL AND external_tx_id IS NOT NULL`)
  - `idx_transactions_linked_tx_id` (`(linked_tx_id) WHERE linked_tx_id IS NOT NULL`)
  - `idx_transactions_project_id` (`(project_id) WHERE project_id IS NOT NULL`)

### `public.monthly_lump_sums`

- **领域**：C3 · 流水、补录、垫付与导入 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `year_month` | `char(7)` | NO | `—` | — |
| `category_scope` | `varchar(40)` | NO | `'all'` | — |
| `input_total_cents` | `bigint` | NO | `—` | CHECK (input_total_cents >= 0) |
| `residual_cents` | `bigint` | NO | `—` | CHECK (residual_cents >= 0) |
| `updated_at` | `timestamptz` | NO | `now()` | — |
| `needs_calibration` | `boolean` | NO | `true` | — |
| `supplement_mode` | `varchar(16)` | NO | `'full'` | CHECK (supplement_mode IN ('full', 'diff')) |

- **表级约束**：
  - `UNIQUE (ledger_id, year_month, category_scope)`

### `public.subscriptions`

- **领域**：C3 · 流水、补录、垫付与导入 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `name` | `varchar(100)` | NO | `—` | — |
| `category_code` | `varchar(40)` | NO | `—` | — |
| `sub_category_name` | `varchar(40)` | NO | `—` | — |
| `amount_cents` | `bigint` | NO | `—` | CHECK (amount_cents > 0) |
| `cycle` | `varchar(20)` | NO | `—` | CHECK (cycle IN ('monthly', 'quarterly', 'yearly')) |
| `next_renewal_date` | `date` | YES | `—` | — |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'cancelled')) |
| `last_tx_id` | `varchar(64)` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.import_jobs`

- **领域**：C3 · 流水、补录、垫付与导入 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `source` | `varchar(32)` | NO | `—` | CHECK (source IN ('wechat_offline', 'alipay_offline')) |
| `file_format` | `varchar(16)` | NO | `—` | CHECK (file_format IN ('csv', 'xlsx')) |
| `parser_template_version` | `varchar(32)` | NO | `—` | — |
| `storage_key` | `varchar(256)` | YES | `—` | — |
| `detected_encoding` | `varchar(32)` | NO | `'UTF-8'` | — |
| `total_rows` | `integer` | NO | `0` | — |
| `imported_rows` | `integer` | NO | `0` | — |
| `skipped_rows` | `integer` | NO | `0` | — |
| `duplicate_rows` | `integer` | NO | `0` | — |
| `error_rows` | `integer` | NO | `0` | — |
| `status` | `varchar(24)` | NO | `—` | CHECK (status IN ('parsing', 'preview_ready', 'completed', 'failed', 'cleaned')) |
| `error_message` | `text` | YES | `—` | — |
| `cleaned_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

### `public.import_job_rows`

- **领域**：C3 · 流水、补录、垫付与导入 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `job_id` | `varchar(64)` | NO | `—` | FK → import_jobs.id (CASCADE) |
| `row_no` | `integer` | NO | `—` | — |
| `occurred_on` | `date` | YES | `—` | — |
| `direction` | `varchar(20)` | NO | `'expense'` | — |
| `amount_cents` | `bigint` | NO | `0` | — |
| `counterparty` | `varchar(160)` | NO | `''` | — |
| `goods_desc` | `varchar(200)` | NO | `''` | — |
| `payment_method` | `varchar(80)` | NO | `''` | — |
| `mapped_account_id` | `varchar(64)` | YES | `—` | — |
| `external_tx_id` | `varchar(128)` | YES | `—` | — |
| `suggested_category_code` | `varchar(40)` | NO | `'lifestyle'` | — |
| `suggested_sub_category` | `varchar(40)` | NO | `'兴趣体验'` | — |
| `row_status` | `varchar(24)` | NO | `—` | CHECK (row_status IN ('ready', 'duplicate', 'incomplete', 'imported', 'skipped')) |
| `candidate_tx_id` | `varchar(64)` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

### `public.ai_usage_logs`

- **领域**：C6 · AI 语音、分类与月度复盘 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `request_id` | `varchar(64)` | NO | `—` | — |
| `user_id` | `varchar(64)` | YES | `—` | — |
| `task_type` | `varchar(40)` | NO | `—` | — |
| `model_name` | `varchar(64)` | NO | `—` | — |
| `latency_ms` | `integer` | NO | `0` | — |
| `input_tokens` | `integer` | NO | `0` | — |
| `output_tokens` | `integer` | NO | `0` | — |
| `status` | `varchar(24)` | NO | `—` | CHECK (status IN ('success', 'timeout_degraded', 'gate_blocked', 'error')) |
| `degrade_reason` | `text` | YES | `—` | — |
| `sanitized_hits` | `integer` | NO | `0` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_ai_usage_logs_user_created` (`(user_id, created_at DESC)`)

### `public.budget_bucket_dicts`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `code` | `varchar(32)` | NO | `—` | PK |
| `name` | `varchar(64)` | NO | `—` | — |
| `cycle` | `varchar(32)` | NO | `—` | CHECK (cycle IN ('monthly', 'annual_rollover', 'target_only')) |
| `default_ratio_bp` | `integer` | NO | `—` | CHECK (default_ratio_bp BETWEEN 0 AND 10000) |
| `is_savings` | `boolean` | NO | `false` | — |
| `sort_order` | `integer` | NO | `0` | — |
| `description` | `text` | NO | `''` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.category_dicts`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `code` | `varchar(40)` | NO | `—` | PK |
| `name` | `varchar(64)` | NO | `—` | — |
| `bucket_code` | `varchar(32)` | NO | `—` | FK → budget_bucket_dicts.code |
| `optional_scene_code` | `varchar(32)` | YES | `—` | — |
| `is_active` | `boolean` | NO | `true` | — |
| `sub_categories` | `jsonb` | NO | `'[]'::jsonb` | — |
| `examples` | `text` | NO | `''` | — |
| `sort_order` | `integer` | NO | `0` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.system_params`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(32)` | NO | `—` | PK |
| `config_version` | `varchar(32)` | NO | `'v1.0'` | — |
| `sim_max_salary_cents` | `bigint` | NO | `4000000` | — |
| `sim_max_expense_cents` | `bigint` | NO | `3000000` | — |
| `sim_max_years` | `integer` | NO | `10` | — |
| `project_wip_limit` | `integer` | NO | `2` | — |
| `project_stale_days` | `integer` | NO | `30` | — |
| `ai_min_recorded_days` | `integer` | NO | `7` | — |
| `sleep_alert_hours` | `numeric(4,1)` | NO | `6.5` | — |
| `renewal_advance_days` | `integer` | NO | `3` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.config_versions`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `version` | `varchar(32)` | NO | `—` | PK |
| `snapshot` | `jsonb` | NO | `—` | — |
| `diff_summary` | `text` | NO | `—` | — |
| `is_active` | `boolean` | NO | `false` | — |
| `published_at` | `timestamptz` | NO | `now()` | — |

### `public.import_parser_templates`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `source` | `varchar(32)` | NO | `—` | CHECK (source IN ('wechat_offline', 'alipay_offline')) |
| `version` | `varchar(32)` | NO | `—` | — |
| `encoding_priority` | `varchar(80)` | NO | `'UTF-8,GBK'` | — |
| `header_rules` | `jsonb` | NO | `—` | — |
| `column_mapping` | `jsonb` | NO | `—` | — |
| `ignored_statuses` | `jsonb` | NO | `'[]'::jsonb` | — |
| `status` | `varchar(20)` | NO | `'published'` | CHECK (status IN ('draft', 'published', 'archived')) |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.ai_classification_rules`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `rule_kind` | `varchar(24)` | NO | `—` | CHECK (rule_kind IN ('conflict', 'clear', 'ambiguous')) |
| `keywords` | `jsonb` | NO | `—` | — |
| `target_category_code` | `varchar(40)` | NO | `—` | — |
| `target_sub_category` | `varchar(40)` | NO | `—` | — |
| `reason` | `text` | NO | `—` | — |
| `enabled` | `boolean` | NO | `true` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.asr_hotwords`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `word` | `varchar(64)` | NO | `—` | PK |
| `enabled` | `boolean` | NO | `true` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

### `public.ai_runtime_configs`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(32)` | NO | `—` | PK |
| `fast_model` | `varchar(64)` | NO | `'glm-4-flash'` | — |
| `pro_model` | `varchar(64)` | NO | `'glm-4-plus'` | — |
| `timeout_ms` | `integer` | NO | `6000` | — |
| `emergency_fallback` | `boolean` | NO | `false` | — |
| `daily_user_quota` | `integer` | NO | `100` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.reconciliation_runs`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | — |
| `run_mode` | `varchar(20)` | NO | `—` | CHECK (run_mode IN ('readonly_check', 'controlled_recalc')) |
| `has_diff` | `boolean` | NO | `false` | — |
| `items` | `jsonb` | NO | `'[]'::jsonb` | — |
| `reason` | `text` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

### `public.admin_export_jobs`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `report_month` | `char(7)` | NO | `—` | — |
| `row_count` | `integer` | NO | `0` | — |
| `reason` | `text` | NO | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

### `public.cron_job_runs`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `job_code` | `varchar(64)` | NO | `—` | — |
| `job_name` | `varchar(80)` | NO | `—` | — |
| `cron_expr` | `varchar(40)` | NO | `—` | — |
| `business_date` | `date` | NO | `CURRENT_DATE` | — |
| `scanned_count` | `integer` | NO | `0` | — |
| `affected_count` | `integer` | NO | `0` | — |
| `status` | `varchar(20)` | NO | `—` | CHECK (status IN ('success', 'partial_failed', 'failed')) |
| `run_at` | `timestamptz` | NO | `now()` | — |

### `public.system_announcements`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `title` | `varchar(160)` | NO | `—` | — |
| `announcement_type` | `varchar(32)` | NO | `—` | CHECK (announcement_type IN ('notice', 'feature', 'import_tip', 'maintenance')) |
| `position` | `varchar(24)` | NO | `'top_bar'` | CHECK (position IN ('top_bar', 'modal')) |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'offline')) |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.admin_login_attempts`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `key` | `varchar(64)` | NO | `—` | PK |
| `failed_count` | `integer` | NO | `0` | — |
| `locked_until` | `timestamptz` | YES | `—` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.admin_audit_logs`

- **领域**：B1 · Web 后台字典、治理与只增审计 ｜ **状态**：一期已上线（触发器防删改） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `actor` | `varchar(64)` | NO | `—` | — |
| `source_ip` | `varchar(64)` | NO | `'unknown'` | — |
| `module` | `varchar(40)` | NO | `—` | — |
| `action` | `varchar(64)` | NO | `—` | — |
| `target_id` | `varchar(128)` | NO | `—` | — |
| `reason` | `text` | NO | `—` | — |
| `before_snapshot` | `jsonb` | NO | `'{}'::jsonb` | — |
| `after_snapshot` | `jsonb` | NO | `'{}'::jsonb` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_admin_audit_logs_module_created` (`(module, created_at DESC)`)

### `public.storage_objects`

- **领域**：C3 · 流水、补录、垫付与导入 ｜ **状态**：一期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `bucket_id` | `varchar(64)` | NO | `—` | — |
| `object_key` | `varchar(256)` | NO | `—` | — |
| `owner_user_id` | `varchar(64)` | YES | `—` | FK → master_users.id (SET NULL) |
| `purpose` | `varchar(32)` | NO | `'voice_temp'` | CHECK (purpose IN ('voice_temp', 'import_temp', 'export_temp')) |
| `byte_size` | `integer` | NO | `0` | CHECK (byte_size >= 0) |
| `mime_type` | `varchar(64)` | NO | `'application/octet-stream'` | — |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'cleaned', 'delete_failed')) |
| `expires_at` | `timestamptz` | NO | `—` | — |
| `cleaned_at` | `timestamptz` | YES | `—` | — |
| `last_error` | `text` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (bucket_id, object_key)`
- **索引**：
  - `idx_storage_objects_cleanup` (`(status, expires_at)`)

### `public.life_visions`

- **领域**：C4 · 愿景与目标日历 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `dimension` | `varchar(24)` | NO | `—` | CHECK (dimension IN ('finance', 'career', 'family', 'health')) |
| `vision_statement` | `text` | NO | `''` | — |
| `five_year_goal` | `text` | NO | `''` | — |
| `target_year` | `integer` | YES | `—` | CHECK (target_year IS NULL OR target_year BETWEEN 2020 AND 2100) |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (user_id, dimension)`

### `public.life_goals`

- **领域**：C4 · 愿景与目标日历 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `vision_id` | `varchar(64)` | YES | `—` | FK → life_visions.id (SET NULL) |
| `parent_goal_id` | `varchar(64)` | YES | `—` | FK → life_goals.id (CASCADE) |
| `level` | `varchar(20)` | NO | `—` | CHECK (level IN ('five_year', 'annual', 'quarterly', 'monthly')) |
| `scope` | `varchar(20)` | NO | `'personal'` | CHECK (scope IN ('personal', 'family')) |
| `title` | `varchar(160)` | NO | `—` | — |
| `metric_type` | `varchar(32)` | NO | `'qualitative_milestone'` | CHECK (metric_type IN ('total_savings_stock', 'period_net_savings', 'income_target', 'qualitative_milestone')) |
| `target_cents` | `bigint` | YES | `—` | CHECK (target_cents IS NULL OR target_cents >= 0) |
| `period_key` | `varchar(16)` | NO | `—` | — |
| `start_date` | `date` | NO | `—` | — |
| `end_date` | `date` | NO | `—` | — |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'completed', 'archived')) |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
| `quantify_by_amount` | `boolean` | NO | `false` | — |

- **表级约束**：
  - `CHECK (end_date >= start_date)`
- **索引**：
  - `idx_life_goals_user_level` (`(user_id, level, status)`)
  - `idx_life_goals_parent` (`(parent_goal_id)`)

### `public.goal_actions`

- **领域**：C4 · 愿景与目标日历 ｜ **状态**：历史兼容保留（退出日常统计） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `goal_id` | `varchar(64)` | NO | `—` | FK → life_goals.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `title` | `varchar(200)` | NO | `—` | — |
| `scheduled_date` | `date` | NO | `—` | — |
| `status` | `varchar(20)` | NO | `'todo'` | CHECK (status IN ('todo', 'done', 'skipped')) |
| `completed_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_goal_actions_user_date` (`(user_id, scheduled_date)`)

### `public.family_spaces`

- **领域**：C5 · 双人家庭共同空间 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `name` | `varchar(80)` | NO | `'我们的共同空间'` | — |
| `joint_ledger_id` | `varchar(64)` | NO | `—` | UNIQUE; FK → ledgers.id (RESTRICT) |
| `pair_fingerprint` | `varchar(160)` | YES | `—` | — |
| `effective_month` | `char(7)` | NO | `—` | — |
| `joint_rent_budget_cents` | `bigint` | YES | `—` | CHECK (joint_rent_budget_cents IS NULL OR joint_rent_budget_cents >= 0) |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'archived')) |
| `created_by` | `varchar(64)` | NO | `—` | FK → master_users.id (RESTRICT) |
| `archived_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
| `invite_code` | `varchar(16)` | YES | `—` | UNIQUE |
| `invite_expires_at` | `timestamptz` | YES | `—` | — |
- **索引**：
  - `idx_family_spaces_pair_fingerprint` (`(pair_fingerprint) WHERE pair_fingerprint IS NOT NULL`)

### `public.family_members`

- **领域**：C5 · 双人家庭共同空间 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `family_id` | `varchar(64)` | NO | `—` | FK → family_spaces.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `role` | `varchar(20)` | NO | `'partner'` | CHECK (role IN ('initiator', 'partner')) |
| `status` | `varchar(20)` | NO | `'invited'` | CHECK (status IN ('invited', 'active', 'left')) |
| `share_summary_to_ai` | `boolean` | NO | `false` | — |
| `joined_at` | `timestamptz` | YES | `—` | — |
| `left_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (family_id, user_id)`
- **索引**：
  - `uniq_family_members_one_active_per_user` (UNIQUE `(user_id) WHERE status = 'active'`)

### `public.family_internal_transfers`

- **领域**：C5 · 双人家庭共同空间 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `family_id` | `varchar(64)` | NO | `—` | FK → family_spaces.id (CASCADE) |
| `from_user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (RESTRICT) |
| `from_account_id` | `varchar(64)` | NO | `—` | FK → accounts.id (RESTRICT) |
| `to_user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (RESTRICT) |
| `to_account_id` | `varchar(64)` | YES | `—` | FK → accounts.id (RESTRICT) |
| `amount_cents` | `bigint` | NO | `—` | CHECK (amount_cents > 0) |
| `occurred_on` | `date` | NO | `—` | — |
| `related_joint_tx_id` | `varchar(64)` | YES | `—` | FK → transactions.id (SET NULL) |
| `status` | `varchar(24)` | NO | `'pending_confirm'` | CHECK (status IN ('pending_confirm', 'confirmed', 'cancelled', 'voided_on_exit')) |
| `note` | `varchar(200)` | YES | `—` | — |
| `idempotency_key` | `varchar(128)` | NO | `—` | UNIQUE |
| `confirmed_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_family_transfers_family_status` (`(family_id, status)`)

### `public.family_change_requests`

- **领域**：C5 · 双人家庭共同空间 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `family_id` | `varchar(64)` | NO | `—` | FK → family_spaces.id (CASCADE) |
| `target_type` | `varchar(32)` | NO | `—` | CHECK (target_type IN ('joint_transaction', 'internal_transfer')) |
| `target_id` | `varchar(64)` | NO | `—` | — |
| `action` | `varchar(20)` | NO | `—` | CHECK (action IN ('update', 'delete')) |
| `requested_by` | `varchar(64)` | NO | `—` | FK → master_users.id (RESTRICT) |
| `reviewed_by` | `varchar(64)` | YES | `—` | FK → master_users.id (RESTRICT) |
| `proposed_patch` | `jsonb` | NO | `'{}'::jsonb` | — |
| `reason` | `text` | NO | `''` | — |
| `status` | `varchar(24)` | NO | `'pending'` | CHECK (status IN ('pending', 'approved', 'rejected', 'voided_on_exit')) |
| `reviewed_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `uniq_family_pending_change_target` (UNIQUE `(family_id, target_type, target_id) WHERE status = 'pending'`)

### `public.family_wishes_notes`

- **领域**：C5 · 双人家庭共同空间 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `family_id` | `varchar(64)` | YES | `—` | FK → family_spaces.id (CASCADE) |
| `author_user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `entry_kind` | `varchar(24)` | NO | `—` | CHECK (entry_kind IN ('wish', 'monthly_consensus')) |
| `year_month` | `char(7)` | YES | `—` | — |
| `title` | `varchar(160)` | NO | `—` | — |
| `content` | `text` | NO | `''` | — |
| `is_shared` | `boolean` | NO | `false` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.ai_monthly_reviews`

- **领域**：C6 · AI 语音、分类与月度复盘 ｜ **状态**：二期已上线 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `review_month` | `char(7)` | NO | `—` | — |
| `version_no` | `integer` | NO | `1` | CHECK (version_no >= 1) |
| `authorized_scopes` | `jsonb` | NO | `'["finance"]'::jsonb` | — |
| `recorded_days_by_scope` | `jsonb` | NO | `'{}'::jsonb` | — |
| `gate_passed` | `boolean` | NO | `false` | — |
| `budget_snapshot` | `jsonb` | NO | `'{}'::jsonb` | — |
| `report_payload` | `jsonb` | NO | `'{}'::jsonb` | — |
| `action_drafts` | `jsonb` | NO | `'[]'::jsonb` | — |
| `model_name` | `varchar(64)` | NO | `'glm-4-plus'` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (user_id, review_month, version_no)`

### `public.career_skills`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `target_role` | `varchar(80)` | NO | `''` | — |
| `transition_months` | `integer` | YES | `—` | CHECK (transition_months IS NULL OR transition_months BETWEEN 1 AND 120) |
| `skill_name` | `varchar(64)` | NO | `—` | — |
| `current_level` | `integer` | NO | `1` | CHECK (current_level BETWEEN 1 AND 5) |
| `target_level` | `integer` | NO | `3` | CHECK (target_level BETWEEN 1 AND 5) |
| `sort_order` | `integer` | NO | `0` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (user_id, skill_name)`

### `public.learning_outputs`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `skill_id` | `varchar(64)` | YES | `—` | FK → career_skills.id (SET NULL) |
| `title` | `varchar(160)` | NO | `—` | — |
| `progress_percent` | `integer` | NO | `0` | CHECK (progress_percent BETWEEN 0 AND 100) |
| `artifact_url` | `varchar(512)` | YES | `—` | — |
| `last_studied_on` | `date` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.personal_projects`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `ledger_id` | `varchar(64)` | NO | `—` | FK → ledgers.id (CASCADE) |
| `name` | `varchar(120)` | NO | `—` | — |
| `status` | `varchar(20)` | NO | `'ideation'` | CHECK (status IN ('ideation', 'validating', 'running', 'paused', 'archived')) |
| `hypothesis` | `text` | NO | `''` | — |
| `stage_feedback` | `text` | NO | `''` | — |
| `last_active_on` | `date` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_personal_projects_user_status` (`(user_id, status)`)

### `public.schedule_templates`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `day_type` | `varchar(16)` | NO | `—` | CHECK (day_type IN ('workday', 'restday')) |
| `blocks` | `jsonb` | NO | `'[]'::jsonb` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (user_id, day_type)`

### `public.time_blocks`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `record_date` | `date` | NO | `—` | — |
| `category` | `varchar(24)` | NO | `—` | CHECK (category IN ('sleep', 'work_commute', 'family_social', 'chores', 'autonomous')) |
| `sub_type` | `varchar(24)` | YES | `—` | CHECK (sub_type IS NULL OR sub_type IN ('study', 'project', 'exercise', 'rest')) |
| `project_id` | `varchar(64)` | YES | `—` | FK → personal_projects.id (SET NULL) |
| `start_minute` | `integer` | YES | `—` | CHECK (start_minute IS NULL OR start_minute BETWEEN 0 AND 1439) |
| `end_minute` | `integer` | YES | `—` | CHECK (end_minute IS NULL OR end_minute BETWEEN 1 AND 1440) |
| `duration_minutes` | `integer` | NO | `—` | CHECK (duration_minutes BETWEEN 1 AND 1440) |
| `is_confirmed` | `boolean` | NO | `false` | — |
| `source` | `varchar(20)` | NO | `'manual'` | CHECK (source IN ('template_draft', 'manual', 'voice')) |
| `note` | `varchar(200)` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |
| `is_overtime` | `boolean` | NO | `false` | — |
- **索引**：
  - `idx_time_blocks_user_date` (`(user_id, record_date)`)
  - `idx_time_blocks_project_confirmed` (`(project_id) WHERE project_id IS NOT NULL AND is_confirmed = TRUE`)

### `public.daily_health_logs`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `record_date` | `date` | NO | `—` | — |
| `sleep_hours` | `numeric(4,1)` | YES | `—` | CHECK (sleep_hours IS NULL OR (sleep_hours >= 0 AND sleep_hours <= 24)) |
| `exercise_summary` | `varchar(160)` | NO | `''` | — |
| `exercise_minutes` | `integer` | NO | `0` | CHECK (exercise_minutes BETWEEN 0 AND 1440) |
| `energy_state` | `varchar(20)` | NO | `'energetic'` | CHECK (energy_state IN ('energetic', 'tired', 'sick')) |
| `medical_memo` | `text` | YES | `—` | — |
| `is_confirmed` | `boolean` | NO | `true` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (user_id, record_date)`

### `public.user_alert_settings`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `user_id` | `varchar(64)` | NO | `—` | PK; FK → master_users.id (CASCADE) |
| `renewal_advance_days` | `integer` | NO | `3` | CHECK (renewal_advance_days BETWEEN 1 AND 30) |
| `runway_warn_months` | `numeric(4,1)` | NO | `3.0` | CHECK (runway_warn_months >= 0 AND runway_warn_months <= 60) |
| `wechat_sub_enabled` | `boolean` | NO | `false` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

### `public.user_notifications`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `category` | `varchar(24)` | NO | `—` | CHECK (category IN ('finance_alert', 'family_collab', 'system_notice', 'custom_reminder')) |
| `title` | `varchar(160)` | NO | `—` | — |
| `summary` | `text` | NO | `''` | — |
| `target_route` | `varchar(200)` | YES | `—` | — |
| `dedupe_key` | `varchar(160)` | NO | `—` | UNIQUE |
| `is_read` | `boolean` | NO | `false` | — |
| `trigger_at` | `timestamptz` | NO | `now()` | — |
| `read_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `status` | `varchar(20)` | NO | `'active'` | CHECK (status IN ('active', 'cancelled')) |
| `source_ref_id` | `varchar(64)` | YES | `—` | — |
| `metric_label` | `varchar(64)` | YES | `—` | — |
- **索引**：
  - `idx_user_notifications_user_unread` (`(user_id, is_read, trigger_at DESC)`)
  - `idx_user_notifications_source_ref` (`(user_id, source_ref_id, status) WHERE source_ref_id IS NOT NULL`)

### `public.message_delivery_logs`

- **领域**：C7 · 职业项目、168h 时间与主动预警 ｜ **状态**：三期已上线（v1.4） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `notification_id` | `varchar(64)` | YES | `—` | FK → user_notifications.id (SET NULL) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `channel` | `varchar(24)` | NO | `—` | CHECK (channel IN ('in_app', 'wechat_subscribe')) |
| `template_id` | `varchar(96)` | YES | `—` | — |
| `status` | `varchar(20)` | NO | `'pending'` | CHECK (status IN ('pending', 'sent', 'failed', 'cancelled')) |
| `retry_count` | `integer` | NO | `0` | CHECK (retry_count >= 0) |
| `error_message` | `text` | YES | `—` | — |
| `sent_at` | `timestamptz` | YES | `—` | — |
| `created_at` | `timestamptz` | NO | `now()` | — |
- **索引**：
  - `idx_message_delivery_logs_status` (`(status, created_at DESC)`)

### `public.goal_daily_marks`

- **领域**：C4 · 愿景与目标日历 ｜ **状态**：二期已上线（2026-12-04） ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `id` | `varchar(64)` | NO | `—` | PK |
| `goal_id` | `varchar(64)` | NO | `—` | FK → life_goals.id (CASCADE) |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `mark_date` | `date` | NO | `—` | — |
| `status` | `varchar(16)` | NO | `—` | CHECK (status IN ('achieved', 'missed')) |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | — |

- **表级约束**：
  - `UNIQUE (goal_id, mark_date)`
- **索引**：
  - `idx_goal_daily_marks_user_date` (`(user_id, mark_date)`)
  - `idx_goal_daily_marks_goal_date` (`(goal_id, mark_date)`)

### `public.time_block_day_overrides`

- **领域**：未分类 ｜ **状态**：待核对 ｜ **RLS**：已启用（仅 `service_role`）

| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |
| --- | --- | --- | --- | --- |
| `user_id` | `varchar(64)` | NO | `—` | FK → master_users.id (CASCADE) |
| `record_date` | `date` | NO | `—` | — |
| `is_cleared` | `boolean` | NO | `—` | — |

- **表级约束**：
  - `PRIMARY KEY (user_id, record_date)`
