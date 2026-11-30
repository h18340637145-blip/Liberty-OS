import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

export type SqlParam = string | number | boolean | null | Record<string, unknown> | readonly unknown[];

export interface DbAdapter {
  query<T extends Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  exec(sql: string, params?: readonly SqlParam[]): Promise<void>;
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

function findMigrationsDir(): string {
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

export async function createPgliteAdapter(dataDir?: string): Promise<DbAdapter> {
  if (dataDir && dataDir !== 'memory://') {
    mkdirSync(dataDir, { recursive: true });
  }
  const pg = dataDir && dataDir !== 'memory://' ? new PGlite(dataDir) : new PGlite();

  await pg.exec(`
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
    const check = await pg.query<{ filename: string }>(
      'SELECT filename FROM public._local_migrations WHERE filename = $1',
      [file]
    );
    if (check.rows.length === 0) {
      const sqlContent = readFileSync(resolve(migDir, file), 'utf8');
      await pg.exec(sqlContent);
      await pg.query('INSERT INTO public._local_migrations (filename) VALUES ($1)', [file]);
    }
  }

  return {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
      const normalizedParams = params.map((p) =>
        p !== null && typeof p === 'object' ? JSON.stringify(p) : p
      );
      const res = await pg.query<T>(sql, normalizedParams);
      return res.rows;
    },
    async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
      if (params.length === 0) {
        await pg.exec(sql);
      } else {
        const normalizedParams = params.map((p) =>
          p !== null && typeof p === 'object' ? JSON.stringify(p) : p
        );
        await pg.query(sql, normalizedParams);
      }
    },
    async close(): Promise<void> {
      await pg.close();
    },
  };
}

export function createCloudBaseGatewayAdapter(envId: string, apiKey: string): DbAdapter {
  const endpoint = `https://${envId}.api.tcloudbasegateway.com/v1/rdb/rest/rpc/liberty_backend_exec`;

  async function callRpc<T extends Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[],
    returnRows: boolean
  ): Promise<T[]> {
    const statement = interpolateSql(sql, params);
    const resp = await fetch(endpoint, {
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

  return {
    query<T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
      return callRpc<T>(sql, params, true);
    },
    async exec(sql: string, params: readonly SqlParam[] = []): Promise<void> {
      await callRpc<Record<string, unknown>>(sql, params, false);
    },
    async close(): Promise<void> {
      // Stateless HTTP gateway
    },
  };
}

export async function createDefaultDbAdapter(): Promise<DbAdapter> {
  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const apiKey = process.env.CLOUDBASE_API_KEY?.trim();
  const forceLocal = process.env.LIBERTY_FORCE_PGLITE === '1';

  if (!forceLocal && envId && apiKey && process.env.NODE_ENV === 'production') {
    return createCloudBaseGatewayAdapter(envId, apiKey);
  }
  const pgliteDir = process.env.PGLITE_DATA_DIR?.trim() || '.data/pglite';
  return createPgliteAdapter(pgliteDir);
}
