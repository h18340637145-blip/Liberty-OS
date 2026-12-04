#!/usr/bin/env node
/**
 * LIBERTY OS Mechanical Harness Gate (`pnpm harness:check`)
 *
 * Enforces:
 *   1. Complete Harness directory & document topology
 *   2. AGENTS.md context budget (<= 120 lines)
 *   3. Relative Markdown link & GFM heading anchor integrity across root & docs/
 *   4. Zero drift between `cloudbase/migrations/*.sql` and `docs/generated/db-schema.md` + 100% RLS coverage
 *   5. Unidirectional package import boundaries, static-export guard, zero-payment guard & shared sync parity
 *   6. Design-system anti-slop CSS/WXSS guard (no `transition: all`)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSchemaMarkdown } from './generate-db-schema.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function fail(rule, location, detail, remediation) {
  failures.push({ rule, location, detail, remediation });
}

function walkFiles(dir, predicate = () => true) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.turbo' || entry.name === 'out' || entry.name === 'dist') {
      continue;
    }
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, predicate));
    } else if (entry.isFile() && predicate(full)) {
      results.push(full);
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// 1. Required Harness Topology & Non-Empty Files
// ---------------------------------------------------------------------------
const REQUIRED_FILES = [
  'AGENTS.md',
  'ARCHITECTURE.md',
  'docs/DESIGN.md',
  'docs/FRONTEND.md',
  'docs/PLANS.md',
  'docs/PRODUCT_SENSE.md',
  'docs/QUALITY_SCORE.md',
  'docs/RELIABILITY.md',
  'docs/SECURITY.md',
  'docs/LIBERTY产品需求文档.md',
  'docs/design-docs/index.md',
  'docs/design-docs/core-beliefs.md',
  'docs/exec-plans/tech-debt-tracker.md',
  'docs/generated/db-schema.md',
  'docs/product-specs/index.md',
  'docs/product-specs/new-user-onboarding.md',
  'docs/references/design-system-reference-llms.txt',
];

for (const relPath of REQUIRED_FILES) {
  const abs = resolve(ROOT, relPath);
  if (!existsSync(abs)) {
    fail('TOPOLOGY_MISSING', relPath, 'Required Harness document is missing.', `Create ${relPath} and link it from its index.`);
  } else if (statSync(abs).size < 80) {
    fail('TOPOLOGY_EMPTY', relPath, 'Required Harness document is empty or stub-sized (<80 bytes).', `Populate ${relPath} with authoritative repository facts.`);
  }
}

for (const dirCheck of [
  { dir: 'docs/exec-plans/active', ext: '.md', min: 1 },
  { dir: 'docs/exec-plans/completed', ext: '.md', min: 1 },
  { dir: 'docs/design-docs', ext: '.md', min: 4 },
  { dir: 'docs/product-specs', ext: '.md', min: 6 },
  { dir: 'docs/references', ext: '.txt', min: 4 },
]) {
  const files = walkFiles(resolve(ROOT, dirCheck.dir), (f) => f.endsWith(dirCheck.ext));
  if (files.length < dirCheck.min) {
    fail(
      'TOPOLOGY_COUNT',
      dirCheck.dir,
      `Expected >= ${dirCheck.min} *${dirCheck.ext} files, found ${files.length}.`,
      `Add missing domain files under ${dirCheck.dir}.`
    );
  }
}

// ---------------------------------------------------------------------------
// 2. AGENTS.md Context Window Line Budget (<= 120 lines)
// ---------------------------------------------------------------------------
const agentsPath = resolve(ROOT, 'AGENTS.md');
if (existsSync(agentsPath)) {
  const lineCount = readFileSync(agentsPath, 'utf8').split('\n').length;
  if (lineCount > 120) {
    fail(
      'AGENTS_LINE_BUDGET',
      'AGENTS.md',
      `AGENTS.md has ${lineCount} lines, exceeding the strict 120-line progressive-disclosure ceiling.`,
      'Move detailed explanations into docs/*.md and keep AGENTS.md strictly as a concise navigation map.'
    );
  }
}

// ---------------------------------------------------------------------------
// 3. Relative Markdown Link & Anchor Verification
// ---------------------------------------------------------------------------
function slugifyGfmHeading(rawHeading) {
  return rawHeading
    .trim()
    .replace(/`+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

const headingCache = new Map();
function getHeadingsForMarkdown(absFile) {
  if (headingCache.has(absFile)) return headingCache.get(absFile);
  const content = readFileSync(absFile, 'utf8');
  const slugs = new Set();
  let inFence = false;
  for (const line of content.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^#{1,6}\s+(.+)$/);
    if (m) {
      slugs.add(slugifyGfmHeading(m[1]));
    }
  }
  headingCache.set(absFile, slugs);
  return slugs;
}

const mdFiles = [
  resolve(ROOT, 'AGENTS.md'),
  resolve(ROOT, 'ARCHITECTURE.md'),
  resolve(ROOT, 'README.md'),
  ...walkFiles(resolve(ROOT, 'docs'), (f) => f.endsWith('.md')),
].filter((f) => existsSync(f));

for (const mdFile of mdFiles) {
  const relSource = relative(ROOT, mdFile);
  const lines = readFileSync(mdFile, 'utf8').split('\n');
  let inFence = false;

  lines.forEach((line, idx) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;

    const strippedInlineCode = line.replace(/`[^`]*`/g, '');
    const linkRegex = /\[[^\]]*\]\(([^)]+)\)/g;
    let m;
    while ((m = linkRegex.exec(strippedInlineCode)) !== null) {
      const rawTarget = m[1].trim();
      if (
        !rawTarget ||
        rawTarget.startsWith('http://') ||
        rawTarget.startsWith('https://') ||
        rawTarget.startsWith('mailto:') ||
        rawTarget.startsWith('file://') ||
        rawTarget.startsWith('conversation://')
      ) {
        continue;
      }

      const [pathPart, anchorPart] = rawTarget.split('#');
      const targetAbs = pathPart ? resolve(dirname(mdFile), decodeURIComponent(pathPart)) : mdFile;

      if (!existsSync(targetAbs)) {
        fail(
          'BROKEN_DOC_LINK',
          `${relSource}:${idx + 1}`,
          `Link target "${rawTarget}" does not exist on disk.`,
          `Fix the relative path in ${relSource}:${idx + 1}.`
        );
        continue;
      }

      if (anchorPart && targetAbs.endsWith('.md') && statSync(targetAbs).isFile()) {
        const expectedSlug = decodeURIComponent(anchorPart).toLowerCase();
        const slugs = getHeadingsForMarkdown(targetAbs);
        if (!slugs.has(expectedSlug)) {
          fail(
            'BROKEN_DOC_ANCHOR',
            `${relSource}:${idx + 1}`,
            `Heading anchor "#${anchorPart}" not found in ${relative(ROOT, targetAbs)}.`,
            `Update "#${anchorPart}" in ${relSource}:${idx + 1} to match an actual Markdown heading.`
          );
        }
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 4. Database Schema Drift & 100% RLS Verification
// ---------------------------------------------------------------------------
const dbSchemaPath = resolve(ROOT, 'docs/generated/db-schema.md');
if (existsSync(dbSchemaPath)) {
  const expectedSchema = buildSchemaMarkdown();
  const actualSchema = readFileSync(dbSchemaPath, 'utf8');
  if (actualSchema !== expectedSchema) {
    fail(
      'DB_SCHEMA_DRIFT',
      'docs/generated/db-schema.md',
      'Generated schema documentation is out of sync with cloudbase/migrations/*.sql.',
      'Run `pnpm docs:gen-schema` and commit the updated docs/generated/db-schema.md.'
    );
  }
}

const migrationFiles = walkFiles(resolve(ROOT, 'cloudbase/migrations'), (f) => f.endsWith('.sql')).sort();
const allMigrationSql = migrationFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
const createdTables = new Set();
for (const m of allMigrationSql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi)) {
  createdTables.add(m[1]);
}
const hasDynamicPublicLoopRls = /FROM\s+pg_tables\s+WHERE\s+schemaname\s*=\s*'public'[\s\S]*?ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(
  allMigrationSql
);
if (!hasDynamicPublicLoopRls) {
  fail(
    'RLS_MISSING_BASE_LOCKDOWN',
    'cloudbase/migrations',
    'Missing base Row-Level Security lockdown block across public schema.',
    'Ensure stage-one migration enables RLS on all public tables.'
  );
}
// Every table created AFTER the first migration must explicitly appear in an RLS block
for (const migFile of migrationFiles.slice(1)) {
  const sql = readFileSync(migFile, 'utf8');
  for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi)) {
    const tbl = m[1];
    const hasExplicitRls =
      new RegExp(`ALTER\\s+TABLE\\s+public\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i').test(sql) ||
      new RegExp(`'${tbl}'[\\s\\S]*?ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i').test(sql);
    if (!hasExplicitRls) {
      fail(
        'RLS_UNPROTECTED_TABLE',
        relative(ROOT, migFile),
        `Table "public.${tbl}" is created without enabling Row-Level Security in the same migration.`,
        `Add ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY and revoke PUBLIC/anon/authenticated grants in ${relative(ROOT, migFile)}.`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Architectural Layering, Compliance Guards & Shared Sync Parity
// ---------------------------------------------------------------------------
function extractSpecifiers(code) {
  const specs = [];
  for (const m of code.matchAll(/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
    specs.push(m[1]);
  }
  for (const m of code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    specs.push(m[1]);
  }
  return specs;
}

const codeExt = new Set(['.ts', '.tsx', '.js', '.mjs']);

// 5a. packages/shared/src purity
for (const file of walkFiles(resolve(ROOT, 'packages/shared/src'), (f) => codeExt.has(extname(f)))) {
  const rel = relative(ROOT, file);
  const code = readFileSync(file, 'utf8');
  for (const spec of extractSpecifiers(code)) {
    if (
      spec.startsWith('node:') ||
      ['fs', 'path', 'crypto', 'http', 'https', 'hono', 'pg', 'next', 'react'].includes(spec) ||
      spec.includes('apps/')
    ) {
      fail(
        'LAYER_VIOLATION_SHARED',
        rel,
        `Forbidden dependency "${spec}" inside pure @liberty/shared package.`,
        'Keep packages/shared pure (only zod and relative imports allowed); move I/O to apps/api.'
      );
    }
  }
  if (/\bwx\./.test(code) || /\bwindow\./.test(code) || /\bdocument\./.test(code)) {
    fail(
      'PLATFORM_GLOBAL_IN_SHARED',
      rel,
      'Platform-specific global (wx / window / document) referenced in @liberty/shared.',
      'Pass plain values into @liberty/shared pure functions instead of reading runtime globals.'
    );
  }
}

// 5b. apps/api/src isolation
for (const file of walkFiles(resolve(ROOT, 'apps/api/src'), (f) => codeExt.has(extname(f)))) {
  const rel = relative(ROOT, file);
  const code = readFileSync(file, 'utf8');
  for (const spec of extractSpecifiers(code)) {
    if (
      spec.includes('apps/admin') ||
      spec.includes('apps/miniprogram') ||
      spec.startsWith('@liberty/admin') ||
      spec.startsWith('@liberty/miniprogram') ||
      spec.includes('xidong-cat-video')
    ) {
      fail('LAYER_VIOLATION_API', rel, `Forbidden cross-app import "${spec}" in @liberty/api.`, 'Share types/logic via @liberty/shared instead.');
    }
  }
}

// 5c. apps/admin/src isolation + Next.js static export guard
for (const file of walkFiles(resolve(ROOT, 'apps/admin/src'), (f) => codeExt.has(extname(f)))) {
  const rel = relative(ROOT, file);
  const code = readFileSync(file, 'utf8');
  for (const spec of extractSpecifiers(code)) {
    if (
      spec.includes('apps/api') ||
      spec.includes('apps/miniprogram') ||
      spec.startsWith('@liberty/api') ||
      spec.startsWith('@liberty/miniprogram') ||
      spec.includes('xidong-cat-video')
    ) {
      fail('LAYER_VIOLATION_ADMIN', rel, `Forbidden cross-app import "${spec}" in @liberty/admin.`, 'Call HTTP /api/admin/v1 endpoints via admin-api.ts and share contracts via @liberty/shared.');
    }
  }
  if (/['"]use server['"]/.test(code)) {
    fail(
      'ADMIN_STATIC_EXPORT_VIOLATION',
      rel,
      'Found "use server" directive inside static-export @liberty/admin app.',
      'Remove Server Actions; apps/admin uses Next.js output: "export" and communicates exclusively with Hono API.'
    );
  }
}

// 5d. apps/miniprogram isolation + zero-payment compliance guard
for (const file of walkFiles(resolve(ROOT, 'apps/miniprogram/miniprogram'), (f) => codeExt.has(extname(f)))) {
  const rel = relative(ROOT, file);
  const code = readFileSync(file, 'utf8');
  for (const spec of extractSpecifiers(code)) {
    if (
      spec.startsWith('node:') ||
      spec.includes('packages/shared/src') ||
      spec.includes('apps/api') ||
      spec.includes('apps/admin') ||
      spec.includes('xidong-cat-video')
    ) {
      fail(
        'LAYER_VIOLATION_MINIPROGRAM',
        rel,
        `Forbidden import "${spec}" in WeChat Miniprogram.`,
        'Import shared helpers from relative miniprogram/shared output after running `pnpm --filter @liberty/shared build`.'
      );
    }
  }
  if (/\bwx\.requestPayment\b/.test(code)) {
    fail(
      'COMPLIANCE_ZERO_PAYMENT',
      rel,
      'Detected forbidden wx.requestPayment call in Miniprogram.',
      'Remove all payment API calls; LIBERTY strictly forbids WeChat Pay and real fund transfers.'
    );
  }
}

// 5e. Shared CJS sync parity with Miniprogram
const sharedDistCjs = resolve(ROOT, 'packages/shared/dist/index.cjs');
const sharedDistDts = resolve(ROOT, 'packages/shared/dist/index.d.ts');
const mpSyncedJs = resolve(ROOT, 'apps/miniprogram/miniprogram/shared/index.js');
const mpSyncedDts = resolve(ROOT, 'apps/miniprogram/miniprogram/shared/index.d.ts');

if (existsSync(sharedDistCjs) && existsSync(mpSyncedJs)) {
  if (readFileSync(sharedDistCjs, 'utf8') !== readFileSync(mpSyncedJs, 'utf8') ||
      readFileSync(sharedDistDts, 'utf8') !== readFileSync(mpSyncedDts, 'utf8')) {
    fail(
      'SHARED_SYNC_STALE',
      'apps/miniprogram/miniprogram/shared/',
      'Miniprogram synced shared bundle differs from packages/shared/dist.',
      'Run `pnpm --filter @liberty/shared build` to resync miniprogram/shared.'
    );
  }
}

// ---------------------------------------------------------------------------
// 6. Design System CSS/WXSS Guard (no `transition: all`)
// ---------------------------------------------------------------------------
const styleFiles = [
  ...walkFiles(resolve(ROOT, 'apps/admin/src'), (f) => f.endsWith('.css')),
  ...walkFiles(resolve(ROOT, 'apps/miniprogram/miniprogram'), (f) => f.endsWith('.wxss')),
];
for (const sf of styleFiles) {
  const rel = relative(ROOT, sf);
  const lines = readFileSync(sf, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    const noComments = line.replace(/\/\*.*?\*\//g, '');
    if (/transition\s*:\s*all\b/i.test(noComments)) {
      fail(
        'DESIGN_TRANSITION_ALL',
        `${rel}:${idx + 1}`,
        'Detected forbidden `transition: all` in stylesheet.',
        'Specify exact animated properties (e.g. transform, opacity, background-color, border-color) per docs/DESIGN.md.'
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Report Summary
// ---------------------------------------------------------------------------
if (failures.length > 0) {
  console.error(`\n[HARNESS FAILED] ${failures.length} invariant violation(s) detected:\n`);
  for (const [i, f] of failures.entries()) {
    console.error(`  ${i + 1}. [${f.rule}] ${f.location}`);
    console.error(`     Problem:     ${f.detail}`);
    console.error(`     Remediation: ${f.remediation}\n`);
  }
  process.exit(1);
}

console.log(
  `[HARNESS OK] Verified ${REQUIRED_FILES.length} core docs, ${mdFiles.length} Markdown files (0 broken links/anchors), ${createdTables.size} RLS SQL tables (0 schema drift), and all package/design boundaries.`
);
