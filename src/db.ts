import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export type Db = pg.Pool;

export function createDb(databaseUrl: string): Db {
  return new pg.Pool({ connectionString: databaseUrl, max: 10 });
}

/** Applies every SQL file in /migrations that has not run yet, in name order. */
export async function migrate(db: Db, dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations')): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(await readFile(path.join(dir, file), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      applied.push(file);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  return applied;
}

export function monthStart(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export async function incrementUsage(db: Db, tenantId: string, metric: string, by = 1, at = new Date()): Promise<void> {
  await db.query(
    `INSERT INTO usage_counters (tenant_id, month, metric, count) VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, month, metric) DO UPDATE SET count = usage_counters.count + EXCLUDED.count`,
    [tenantId, monthStart(at), metric, by],
  );
}

export async function audit(db: Db, actor: string, action: string, tenantId: string | null, details?: unknown): Promise<void> {
  await db.query('INSERT INTO audit_log (tenant_id, actor, action, details) VALUES ($1, $2, $3, $4)', [tenantId, actor, action, details ?? null]);
}
