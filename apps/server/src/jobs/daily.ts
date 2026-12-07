// Nightly job: keep a week of challenges ready and refresh the stats read model.
// Run it on a schedule (e.g. GitHub Actions cron) or by hand: npm run job:daily
import { createDb } from '@brainrot/db';
import { loadConfig } from '../config';
import { createDailyService } from '../daily-service';
import { addDays } from '../day';

const config = loadConfig();
const { db, close } = await createDb(config.databaseUrl);
const daily = createDailyService({ db, config: config.daily });

try {
  const rows = await daily.ensureUpcoming();
  console.log(`Challenges ready: ${rows.map((r) => `#${r.number} ${r.day} ${r.rulesetCode}`).join(', ')}`);
  for (const day of [addDays(daily.today(), -1), daily.today()]) {
    const s = await daily.computeStats(day).catch(() => null);
    if (s) console.log(`Stats ${day}: ${s.finished}/${s.games} finished, ${s.wins} human wins`);
  }
} finally {
  await close();
}
