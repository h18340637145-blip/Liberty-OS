import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export type SqlParam = string | number | boolean | null | Record<string, unknown> | readonly unknown[];

export type DbDriverKind = 'postgres_tcp' | 'cloudbase_gateway' | 'pglite';

export interface DbQueryExecutor {
  query<T extends Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  exec(sql: string, params?: readonly SqlParam[]): Promise<void>;
}

export interface DbAdapter extends DbQueryExecutor {
  readonly driver: DbDriverKind;
  transaction<R>(fn: (tx: DbQueryExecutor) => Promise<R>): Promise<R>;
  close(): Promise<void>;
}

function escapeSqlLiteral(val: SqlParam): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new Error('INVALID_SQL_NUMBER');
    return String(val);
  }
  if (typeof val === 'object') {
    const json = JSON.stringify(val).replace(/'/g, "''");
    return `'${json}'::jsonb`;
  }
  const escaped = String(val).replace(/'/g, "''");
  return `'${escaped}'`;
}

export function interpolateSql(sql: string, params: readonly SqlParam[] = []): string {
  if (params.length === 0) return sql;
  return sql.replace(/\$(\d+)/g, (_, idxStr: string) => {
    const idx = Number(idxStr) - 1;
    if (idx < 0 || idx >= params.length) {
      throw new Error(`MISSING_SQL_PARAM_$${idxStr}`);
    }
    return escapeSqlLiteral(params[idx] ?? null);
  });
}

export function findMigrationsDir(): string {
  const candidates = [
    resolve(process.cwd(), 'cloudbase/migrations'),
    resolve(process.cwd(), '../../cloudbase/migrations'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../../cloudbase/migrations'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../cloudbase/migrations'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  throw new Error('MIGRATIONS_DIR_NOT_FOUND');
}

function normalizeDriverParams(params: readonly SqlParam[]): unknown[] {
  return params.map((p) => (p !== null && typeof p === 'object' ? JSON.stringify(p) : p));
}

export async function createPgliteAdapter(dataDir?: string): Promise<DbAdapter> {
  if (dataDir && dataDir !== 'memory://') {
    mkdirSync(dataDir, { recursive: true });
  }
  const db = dataDir && dataDir !== 'memory://' ? new PGlite(dataDir) : new PGlite();

  await db.exec(`
    CREATE TABLE IF NOT EXISTS public._local_migrations (
      filename varchar(160) PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  const migDir = findMigrationsDir();
  const files = readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const check = await db.query<{ filename: string }>(
      'SELECT filename FROM public._local_migrations WHERE filename = $1',
      [file]
    );
    if (check.rows.length === 0) {
      const sqlContent = readFileSync(resolve(migDir, file), 'utf8');
      await db.exec(sqlContent);
      await db.query('INSERT INTO public._local_migrations (filename) VALUES ($1)', [file]);
    }
  }

  let txChain: Promise<void> = Promise.resolve();

  const baseExecutor: DbQueryExecutor = {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
      const res = await db.query<T>(sql, normalizeDriverParams(params));
      return res.rows;
    },
    async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
      if (params.length === 0) {
        await db.exec(sql);
      } else {
        await db.query(sql, normalizeDriverParams(params));
      }
    },
  };

  return {
    driver: 'pglite',
    query: baseExecutor.query,
    exec: baseExecutor.exec,
    async transaction<R>(fn: (tx: DbQueryExecutor) => Promise<R>): Promise<R> {
      let release!: () => void;
      const prev = txChain;
      txChain = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      try {
        await db.exec('BEGIN');
        try {
          const result = await fn(baseExecutor);
          await db.exec('COMMIT');
          return result;
        } catch (err) {
          await db.exec('ROLLBACK').catch(() => undefined);
          throw err;
        }
      } finally {
        release();
      }
    },
    async close(): Promise<void> {
      await db.close();
    },
  };
}

/**
 * 标准 PostgreSQL TCP 连接池适配器（适用于自建 Docker / AWS RDS / Supabase / 腾讯云 PostgreSQL 直连等任意环境）
 */
export async function createPostgresPoolAdapter(
  connectionString: string,
  options?: { autoMigrate?: boolean }
): Promise<DbAdapter> {
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
  });

  if (options?.autoMigrate ?? process.env.AUTO_MIGRATE_ON_START === '1') {
    await applySqlMigrationsToPgPool(pool);
  }

  return {
    driver: 'postgres_tcp',
    async query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
      const res = await pool.query<T>(sql, normalizeDriverParams(params));
      return res.rows;
    },
    async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
      await pool.query(sql, normalizeDriverParams(params));
    },
    async transaction<R>(fn: (tx: DbQueryExecutor) => Promise<R>): Promise<R> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const txExecutor: DbQueryExecutor = {
          async query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
            const res = await client.query<T>(sql, normalizeDriverParams(params));
            return res.rows;
          },
          async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
            await client.query(sql, normalizeDriverParams(params));
          },
        };
        const result = await fn(txExecutor);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export async function applySqlMigrationsToPgPool(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS public._local_migrations (
        filename varchar(160) PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const migDir = findMigrationsDir();
    const files = readdirSync(migDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const check = await client.query<{ filename: string }>(
        'SELECT filename FROM public._local_migrations WHERE filename = $1',
        [file]
      );
      if (check.rows.length === 0) {
        const sqlContent = readFileSync(resolve(migDir, file), 'utf8');
        await client.query('BEGIN');
        try {
          await client.query(sqlContent);
          await client.query('INSERT INTO public._local_migrations (filename) VALUES ($1)', [file]);
          await client.query('COMMIT');
          applied.push(file);
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        }
      }
    }
  } finally {
    client.release();
  }
  return applied;
}

export function createCloudBaseGatewayAdapter(envId: string, apiKey: string): DbAdapter {
  const singleEndpoint = `https://${envId}.api.tcloudbasegateway.com/v1/rdb/rest/rpc/liberty_backend_exec`;
  const batchEndpoint = `https://${envId}.api.tcloudbasegateway.com/v1/rdb/rest/rpc/liberty_backend_batch_exec`;

  async function callSingleRpc<T extends Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[],
    returnRows: boolean
  ): Promise<T[]> {
    const statement = interpolateSql(sql, params);
    const resp = await fetch(singleEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        statement,
        return_rows: returnRows,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      throw new Error(`CLOUDBASE_PG_RPC_ERROR (${resp.status}): ${errBody}`);
    }

    if (!returnRows) return [];
    const data = (await resp.json()) as { rows?: T[] };
    return Array.isArray(data.rows) ? data.rows : [];
  }

  async function callBatchRpc(statements: ReadonlyArray<{ statement: string; return_rows: boolean }>): Promise<void> {
    if (statements.length === 0) return;
    if (statements.length === 1) {
      const only = statements[0]!;
      await callSingleRpc(only.statement, [], only.return_rows);
      return;
    }

    const resp = await fetch(batchEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ statements }),
    });

    if (resp.status === 404) {
      // Fallback if batch RPC migration has not been applied on remote environment yet
      for (const s of statements) {
        await callSingleRpc(s.statement, [], s.return_rows);
      }
      return;
    }

    if (!resp.ok) {
      const errBody = await resp.text();
      throw new Error(`CLOUDBASE_PG_BATCH_RPC_ERROR (${resp.status}): ${errBody}`);
    }
  }

  return {
    driver: 'cloudbase_gateway',
    query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
      return callSingleRpc<T>(sql, params, true);
    },
    async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
      await callSingleRpc<Record<string, unknown>>(sql, params, false);
    },
    async transaction<R>(fn: (tx: DbQueryExecutor) => Promise<R>): Promise<R> {
      // Buffer consecutive exec writes and flush atomically via single PL/pgSQL transaction RPC
      const pendingWrites: Array<{ statement: string; return_rows: boolean }> = [];

      const flushPendingWrites = async () => {
        if (pendingWrites.length === 0) return;
        const batch = pendingWrites.splice(0, pendingWrites.length);
        await callBatchRpc(batch);
      };

      const txExecutor: DbQueryExecutor = {
        async query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
          await flushPendingWrites();
          return callSingleRpc<T>(sql, params, true);
        },
        async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
          pendingWrites.push({
            statement: interpolateSql(sql, params),
            return_rows: false,
          });
        },
      };

      const result = await fn(txExecutor);
      await flushPendingWrites();
      return result;
    },
    async close(): Promise<void> {
      // Stateless HTTP gateway
    },
  };
}

export async function createDefaultDbAdapter(): Promise<DbAdapter> {
  const forceLocal = process.env.LIBERTY_FORCE_PGLITE === '1';
  if (forceLocal) {
    const pgliteDir = process.env.PGLITE_DATA_DIR?.trim() || '.data/pglite';
    return createPgliteAdapter(pgliteDir);
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    return createPostgresPoolAdapter(databaseUrl);
  }

  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const apiKey = process.env.CLOUDBASE_API_KEY?.trim();
  if (envId && apiKey && process.env.NODE_ENV === 'production') {
    return createCloudBaseGatewayAdapter(envId, apiKey);
  }

  const pgliteDir = process.env.PGLITE_DATA_DIR?.trim() || '.data/pglite';
  return createPgliteAdapter(pgliteDir);
}
