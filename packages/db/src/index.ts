import { fileURLToPath } from 'node:url';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as schema from './schema';

export * from './schema';
export { schema };

/** Any Postgres-backed Drizzle database (node-postgres in prod, PGlite in tests and local dev). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = PgDatabase<PgQueryResultHKT, typeof schema, any>;

/** Absolute path of the generated SQL migrations. */
export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/**
 * Neon URLs say sslmode=require. node-postgres 8 already treats that as verify-full (check the
 * certificate and host), but v9 will switch to libpq's weaker meaning. Pin the strict mode explicitly.
 */
export function strictSsl(url: string): string {
  return url.replace(/([?&]sslmode=)(prefer|require|verify-ca)\b/, '$1verify-full');
}

/**
 * Connect to the database.
 * - A postgres:// URL (Neon pooled string): real Postgres over the network, SSL required by Neon.
 * - "pglite" or "pglite:<dir>": embedded Postgres (in memory or in a folder) with migrations applied,
 *   so the app runs locally with zero setup.
 */
export async function createDb(url: string): Promise<{ db: Db; close: () => Promise<void> }> {
  if (url.startsWith('pglite')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    const dir = url.slice('pglite:'.length) || undefined;
    const client = new PGlite(dir);
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder });
    return { db: db as unknown as Db, close: () => client.close() };
  }
  const pool = new pg.Pool({ connectionString: strictSsl(url), max: 5 });
  const db = drizzleNodePg(pool, { schema }) as unknown as Db;
  return { db, close: () => pool.end() };
}
