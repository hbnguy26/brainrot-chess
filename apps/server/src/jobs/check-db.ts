// Quick connectivity check: npm run db:check
import { createDb, dailyChallenges } from '@brainrot/db';
import { sql } from 'drizzle-orm';
import { loadConfig } from '../config';

const { db, close } = await createDb(loadConfig().databaseUrl);
try {
  const res = await db.execute(sql`select version() as v`);
  const rows = ((res as { rows?: unknown[] }).rows ?? res) as { v: string }[];
  console.log('✅ Connected:', rows[0]?.v.split(',')[0]);
  try {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(dailyChallenges);
    console.log(`✅ Tables exist (${n} daily challenges).`);
  } catch {
    console.log('❌ Tables are missing. Run: npm run db:migrate');
    process.exitCode = 1;
  }
} catch (e) {
  console.log('❌ Could not connect:', (e as Error).message);
  console.log('   Check DATABASE_URL in .env.local or .env (use the *pooled* Neon string, with sslmode=require).');
  process.exitCode = 1;
} finally {
  await close();
}
