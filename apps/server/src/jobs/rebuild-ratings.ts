// Recompute every all-time Daily rating from daily_entries: npm run ratings:rebuild
// Run it once after adding ratings (backfill) and after any change to rating.ts.
// Safe to run again: it starts from scratch each time and only writes rating columns.
import { createDb } from '@brainrot/db';
import { loadConfig } from '../config';
import { createDailyService } from '../daily-service';

const config = loadConfig();
const { db, close } = await createDb(config.databaseUrl);
try {
  const daily = createDailyService({ db, config: config.daily });
  const { games, players } = await daily.rebuildRatings();
  console.log(`Rated ${games} finished ranked Daily games for ${players} players.`);
  const { top } = await daily.ratings();
  for (const r of top.slice(0, 10)) console.log(`  ${r.rank}. ${r.name}  ${r.rating}${r.provisional ? '?' : ''}  (${r.days} ${r.days === 1 ? 'day' : 'days'})`);
} catch (e) {
  const cause = (e as { cause?: unknown }).cause;
  const text = [e, cause].filter(Boolean).map((x) => (x as Error).message ?? String(x)).join('\n   cause: ');
  console.error('❌', text.replace(/npg_\w+/g, 'npg_***'));
  process.exitCode = 1;
} finally {
  await close();
}
