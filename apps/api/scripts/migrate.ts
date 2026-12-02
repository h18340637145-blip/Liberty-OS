import pg from 'pg';
import { applySqlMigrationsToPgPool, createPgliteAdapter } from '../src/db/client';

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    try {
      const applied = await applySqlMigrationsToPgPool(pool);
      console.log(
        applied.length > 0
          ? `[db:migrate] Applied ${applied.length} PostgreSQL migration(s): ${applied.join(', ')}`
          : '[db:migrate] PostgreSQL schema is already up to date.'
      );
    } finally {
      await pool.end();
    }
    return;
  }

  const pgliteDir = process.env.PGLITE_DATA_DIR?.trim() || '.data/pglite';
  const adapter = await createPgliteAdapter(pgliteDir);
  await adapter.close();
  console.log(`[db:migrate] PGlite schema at "${pgliteDir}" verified and up to date.`);
}

void main();
