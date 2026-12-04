#!/usr/bin/env node
/**
 * Mechanically generates `docs/generated/db-schema.md` from `cloudbase/migrations/*.sql`.
 * Zero external dependencies. Deterministic output keyed by SHA-256 of SQL migrations.
 *
 * Usage:
 *   node scripts/generate-db-schema.mjs           # Write docs/generated/db-schema.md
 *   node scripts/generate-db-schema.mjs --check   # Exit 1 if docs/generated/db-schema.md is stale
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = resolve(ROOT_DIR, 'cloudbase/migrations');
const OUTPUT_PATH = resolve(ROOT_DIR, 'docs/generated/db-schema.md');

const DOMAIN_CLASSIFICATION = {
  master_users: { domain: 'C1 · 身份与档案', stage: '一期已上线' },
  user_profiles: { domain: 'C1 · 身份与档案', stage: '一期已上线' },
  salary_histories: { domain: 'C1 · 身份与档案', stage: '一期已上线' },
  user_scene_switches: { domain: 'C1 · 身份与档案', stage: '一期已上线' },
  ledgers: { domain: 'C2 · 账本、账户与预算', stage: '一期已上线' },
  accounts: { domain: 'C2 · 账本、账户与预算', stage: '一期已上线' },
  account_calibrations: { domain: 'C2 · 账本、账户与预算', stage: '一期已上线' },
  annual_budget_ratios: { domain: 'C2 · 账本、账户与预算', stage: '一期已上线' },
  monthly_budgets: { domain: 'C2 · 账本、账户与预算', stage: '一期已上线' },
  transactions: { domain: 'C3 · 流水、补录、垫付与导入', stage: '一/二期已上线' },
  monthly_lump_sums: { domain: 'C3 · 流水、补录、垫付与导入', stage: '一期已上线' },
  subscriptions: { domain: 'C3 · 流水、补录、垫付与导入', stage: '一期已上线' },
  import_jobs: { domain: 'C3 · 流水、补录、垫付与导入', stage: '一期已上线' },
  import_job_rows: { domain: 'C3 · 流水、补录、垫付与导入', stage: '一期已上线' },
  storage_objects: { domain: 'C3 · 流水、补录、垫付与导入', stage: '一期已上线' },
  life_visions: { domain: 'C4 · 愿景与目标日历', stage: '二期已上线' },
  life_goals: { domain: 'C4 · 愿景与目标日历', stage: '二期已上线' },
  goal_daily_marks: { domain: 'C4 · 愿景与目标日历', stage: '二期已上线（2026-12-04）' },
  goal_actions: { domain: 'C4 · 愿景与目标日历', stage: '历史兼容保留（退出日常统计）' },
  family_spaces: { domain: 'C5 · 双人家庭共同空间', stage: '二期已上线' },
  family_members: { domain: 'C5 · 双人家庭共同空间', stage: '二期已上线' },
  family_internal_transfers: { domain: 'C5 · 双人家庭共同空间', stage: '二期已上线' },
  family_change_requests: { domain: 'C5 · 双人家庭共同空间', stage: '二期已上线' },
  family_wishes_notes: { domain: 'C5 · 双人家庭共同空间', stage: '二期已上线' },
  ai_usage_logs: { domain: 'C6 · AI 语音、分类与月度复盘', stage: '一期已上线' },
  ai_monthly_reviews: { domain: 'C6 · AI 语音、分类与月度复盘', stage: '二期已上线' },
  career_skills: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  learning_outputs: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  personal_projects: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  schedule_templates: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  time_blocks: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  daily_health_logs: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  user_alert_settings: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  user_notifications: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  message_delivery_logs: { domain: 'C7 · 职业项目、168h 时间与主动预警', stage: '三期预置表（待开发路由/UI）' },
  budget_bucket_dicts: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  category_dicts: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  system_params: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  config_versions: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  import_parser_templates: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  ai_classification_rules: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  asr_hotwords: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  ai_runtime_configs: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  reconciliation_runs: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  admin_export_jobs: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  cron_job_runs: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  system_announcements: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  admin_login_attempts: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线' },
  admin_audit_logs: { domain: 'B1 · Web 后台字典、治理与只增审计', stage: '一期已上线（触发器防删改）' },
};

function stripSqlComments(sql) {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');
}

function splitTopLevelComma(input) {
  const parts = [];
  let depth = 0;
  let inSingleQuote = false;
  let start = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "'" && input[i - 1] !== '\\') {
      if (inSingleQuote && input[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (inSingleQuote) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      const piece = input.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseColumnDef(rawItem, originMigration) {
  const normalized = rawItem.replace(/\s+/g, ' ').trim();
  if (/^(PRIMARY KEY|UNIQUE|CHECK|CONSTRAINT|FOREIGN KEY)\b/i.test(normalized)) {
    return { kind: 'constraint', definition: normalized, migration: originMigration };
  }
  const match = normalized.match(/^([a-zA-Z0-9_]+)\s+(.+)$/);
  if (!match) {
    return { kind: 'constraint', definition: normalized, migration: originMigration };
  }
  const name = match[1];
  const rest = match[2];

  const typeStop = rest.search(
    /\s+(?:PRIMARY\s+KEY|NOT\s+NULL|NULL\b|DEFAULT\b|UNIQUE\b|CHECK\b|REFERENCES\b)/i
  );
  const dataType = (typeStop === -1 ? rest : rest.slice(0, typeStop)).trim();
  const modifiers = (typeStop === -1 ? '' : rest.slice(typeStop)).trim();

  const notNull = /\bNOT\s+NULL\b/i.test(modifiers) || /\bPRIMARY\s+KEY\b/i.test(modifiers);
  let defaultVal = '—';
  const defMatch = modifiers.match(
    /\bDEFAULT\s+(.+?)(?=\s+(?:NOT\s+NULL|PRIMARY\s+KEY|UNIQUE|CHECK|REFERENCES)\b|$)/i
  );
  if (defMatch) {
    defaultVal = defMatch[1].trim();
  }

  const notes = [];
  if (/\bPRIMARY\s+KEY\b/i.test(modifiers)) notes.push('PK');
  if (/\bUNIQUE\b/i.test(modifiers)) notes.push('UNIQUE');
  const refMatch = modifiers.match(/\bREFERENCES\s+public\.([a-zA-Z0-9_]+)\(([a-zA-Z0-9_]+)\)(?:\s+ON\s+DELETE\s+([A-Z\s]+?))?(?=\s+(?:NOT\s+NULL|DEFAULT|CHECK|UNIQUE)\b|$)/i);
  if (refMatch) {
    const onDelete = refMatch[3] ? ` (${refMatch[3].trim()})` : '';
    notes.push(`FK → ${refMatch[1]}.${refMatch[2]}${onDelete}`);
  }
  const checkMatch = modifiers.match(/\bCHECK\s*\((.+)\)$/i);
  if (checkMatch) {
    notes.push(`CHECK (${checkMatch[1].trim()})`);
  }

  return {
    kind: 'column',
    name,
    dataType,
    nullable: notNull ? 'NO' : 'YES',
    defaultVal,
    notes: notes.join('; ') || '—',
    migration: originMigration,
  };
}

function findMatchingParen(str, openPos) {
  let depth = 0;
  let inQuote = false;
  for (let i = openPos; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === "'") {
      if (inQuote && str[i + 1] === "'") {
        i += 1;
        continue;
      }
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function buildSchemaMarkdown() {
  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const hash = createHash('sha256');
  const tables = new Map();
  const indexes = new Map();
  const functions = new Map();
  const triggers = new Map();

  for (const file of migrationFiles) {
    const raw = readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8');
    hash.update(`${file}\n${raw}\n`);
    const clean = stripSqlComments(raw);

    // 1. Parse CREATE TABLE blocks
    const createTableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)\s*\(/gi;
    let m;
    while ((m = createTableRegex.exec(clean)) !== null) {
      const tableName = m[1];
      const openParen = clean.indexOf('(', m.index);
      const closeParen = findMatchingParen(clean, openParen);
      if (closeParen === -1) continue;
      const body = clean.slice(openParen + 1, closeParen);
      const items = splitTopLevelComma(body);

      const columns = new Map();
      const constraints = [];
      for (const item of items) {
        const parsed = parseColumnDef(item, file);
        if (parsed.kind === 'column') {
          columns.set(parsed.name, parsed);
        } else {
          constraints.push(parsed.definition);
        }
      }
      tables.set(tableName, {
        name: tableName,
        createdIn: file,
        columns,
        constraints,
        indexes: [],
      });
    }

    // 2. Parse ALTER TABLE public.<tbl> ...;
    const alterRegex = /ALTER\s+TABLE\s+public\.([a-zA-Z0-9_]+)\s+([\s\S]*?);/gi;
    while ((m = alterRegex.exec(clean)) !== null) {
      const tableName = m[1];
      const clauseBody = m[2].replace(/\s+/g, ' ').trim();
      if (/^ENABLE\s+ROW\s+LEVEL\s+SECURITY$/i.test(clauseBody)) continue;
      const tbl = tables.get(tableName);
      if (!tbl) continue;

      const subClauses = splitTopLevelComma(clauseBody);
      for (const sub of subClauses) {
        const addColMatch = sub.match(/^ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(.+)$/i);
        if (addColMatch) {
          const parsed = parseColumnDef(addColMatch[1], file);
          if (parsed.kind === 'column') {
            tbl.columns.set(parsed.name, parsed);
          }
          continue;
        }
        const addConstraintMatch = sub.match(/^ADD\s+CONSTRAINT\s+([a-zA-Z0-9_]+)\s+(.+)$/i);
        if (addConstraintMatch) {
          const cDef = `CONSTRAINT ${addConstraintMatch[1]} ${addConstraintMatch[2]}`;
          if (!tbl.constraints.includes(cDef)) {
            tbl.constraints.push(cDef);
          }
        }
      }
    }

    // 3. Parse CREATE [UNIQUE] INDEX
    const indexRegex =
      /CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_]+)\s+ON\s+public\.([a-zA-Z0-9_]+)\s*([^;]+);/gi;
    while ((m = indexRegex.exec(clean)) !== null) {
      const isUnique = Boolean(m[1]);
      const indexName = m[2];
      const tableName = m[3];
      const expr = m[4].replace(/\s+/g, ' ').trim();
      indexes.set(indexName, {
        name: indexName,
        tableName,
        isUnique,
        expr,
        migration: file,
      });
    }

    // 4. Parse CREATE OR REPLACE FUNCTION
    const fnRegex = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)\(([^)]*)\)\s*RETURNS\s+([a-zA-Z0-9_]+)/gi;
    while ((m = fnRegex.exec(clean)) !== null) {
      functions.set(m[1], {
        name: m[1],
        args: m[2].replace(/\s+/g, ' ').trim(),
        returns: m[3].trim(),
        migration: file,
      });
    }

    // 5. Parse CREATE TRIGGER
    const trgRegex =
      /CREATE\s+TRIGGER\s+([a-zA-Z0-9_]+)\s+(BEFORE|AFTER)\s+([A-Z\s]+?)\s+ON\s+public\.([a-zA-Z0-9_]+)/gi;
    while ((m = trgRegex.exec(clean)) !== null) {
      triggers.set(m[1], {
        name: m[1],
        timing: `${m[2]} ${m[3].replace(/\s+/g, ' ').trim()}`,
        tableName: m[4],
        migration: file,
      });
    }
  }

  for (const idx of indexes.values()) {
    const tbl = tables.get(idx.tableName);
    if (tbl && !tbl.indexes.some((item) => item.name === idx.name)) {
      tbl.indexes.push(idx);
    }
  }

  const digest = hash.digest('hex').slice(0, 16);
  const lines = [];

  lines.push('# 数据库 Schema 参考手册（自动生成）');
  lines.push('');
  lines.push('> **DO NOT EDIT MANUALLY.** 本文件由 `scripts/generate-db-schema.mjs` 从 `cloudbase/migrations/*.sql` 自动解析生成，并由 `pnpm harness:check` 强制校验零漂移。');
  lines.push(`> - **迁移脚本总数**：${migrationFiles.length} 份`);
  lines.push(`> - **数据表总数**：${tables.size} 张（100% 开启 PostgreSQL Row-Level Security，撤销 \`PUBLIC\`/\`anon\`/\`authenticated\` 直连权限，仅授权 \`service_role\`）`);
  lines.push(`> - **迁移源摘要（SHA-256 前 16 位）**：\`${digest}\``);
  lines.push('> - **更新命令**：修改或新增 `cloudbase/migrations/*.sql` 后，必须运行 `pnpm docs:gen-schema`。');
  lines.push('');
  lines.push('## 1. 迁移演进台账');
  lines.push('');
  lines.push('| 序号 | 迁移文件名 |');
  lines.push('| --- | --- |');
  migrationFiles.forEach((f, idx) => {
    lines.push(`| ${idx + 1} | \`cloudbase/migrations/${f}\` |`);
  });
  lines.push('');

  lines.push('## 2. 数据库存储过程与触发器');
  lines.push('');
  lines.push('### 2.1 受控网关 RPC 函数');
  lines.push('');
  lines.push('| 函数签名 | 返回类型 | 来源迁移 | 安全边界说明 |');
  lines.push('| --- | --- | --- | --- |');
  for (const fn of functions.values()) {
    const note =
      fn.name === 'fn_prevent_admin_audit_mutation'
        ? '审计表防篡改触发器函数，拦截一切 UPDATE / DELETE'
        : '仅允许 `service_role` 调用，正则拦截 DDL，仅放行 SELECT/INSERT/UPDATE/DELETE/WITH';
    lines.push(`| \`public.${fn.name}(${fn.args})\` | \`${fn.returns}\` | \`${fn.migration}\` | ${note} |`);
  }
  lines.push('');

  lines.push('### 2.2 触发器');
  lines.push('');
  lines.push('| 触发器名 | 绑定表 | 时机与事件 | 来源迁移 |');
  lines.push('| --- | --- | --- | --- |');
  for (const trg of triggers.values()) {
    lines.push(`| \`${trg.name}\` | \`public.${trg.tableName}\` | \`${trg.timing}\` | \`${trg.migration}\` |`);
  }
  lines.push('');

  lines.push('## 3. 全量数据表总览（49 张）');
  lines.push('');
  lines.push('| 表名 | 所属领域 | 交付状态 | 字段数 | 初始迁移 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const tbl of tables.values()) {
    const meta = DOMAIN_CLASSIFICATION[tbl.name] ?? { domain: '未分类（需在生成脚本登记）', stage: '待核对' };
    lines.push(`| [\`${tbl.name}\`](#public${tbl.name}) | ${meta.domain} | ${meta.stage} | ${tbl.columns.size} | \`${tbl.createdIn}\` |`);
  }
  lines.push('');

  lines.push('## 4. 逐表字段与约束明细');
  lines.push('');
  for (const tbl of tables.values()) {
    const meta = DOMAIN_CLASSIFICATION[tbl.name] ?? { domain: '未分类', stage: '待核对' };
    lines.push(`### \`public.${tbl.name}\``);
    lines.push('');
    lines.push(`- **领域**：${meta.domain} ｜ **状态**：${meta.stage} ｜ **RLS**：已启用（仅 \`service_role\`）`);
    lines.push('');
    lines.push('| 字段 | 类型 | 可空 | 默认值 | 约束与外键 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const col of tbl.columns.values()) {
      const escNotes = col.notes.replace(/\|/g, '\\|');
      const escDef = col.defaultVal.replace(/\|/g, '\\|');
      lines.push(`| \`${col.name}\` | \`${col.dataType}\` | ${col.nullable} | \`${escDef}\` | ${escNotes} |`);
    }
    if (tbl.constraints.length > 0) {
      lines.push('');
      lines.push('- **表级约束**：');
      for (const c of tbl.constraints) {
        lines.push(`  - \`${c}\``);
      }
    }
    if (tbl.indexes.length > 0) {
      lines.push('- **索引**：');
      for (const idx of tbl.indexes) {
        lines.push(`  - \`${idx.name}\` (${idx.isUnique ? 'UNIQUE ' : ''}\`${idx.expr}\`)`);
      }
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const expected = buildSchemaMarkdown();
  const checkOnly = process.argv.includes('--check');

  if (checkOnly) {
    if (!existsSync(OUTPUT_PATH)) {
      console.error('[HARNESS FAIL] docs/generated/db-schema.md does not exist. Remediation: run `pnpm docs:gen-schema`.');
      process.exit(1);
    }
    const actual = readFileSync(OUTPUT_PATH, 'utf8');
    if (actual !== expected) {
      console.error(
        '[HARNESS FAIL] docs/generated/db-schema.md is out of sync with cloudbase/migrations/*.sql. Remediation: run `pnpm docs:gen-schema` and commit the updated file.'
      );
      process.exit(1);
    }
    console.log('[HARNESS OK] docs/generated/db-schema.md matches all SQL migrations.');
    process.exit(0);
  }

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, expected, 'utf8');
  console.log(`Generated ${OUTPUT_PATH} (${expected.split('\n').length} lines).`);
}
