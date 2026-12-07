// Nightly job, by hand: npm run job:daily
// In production a Neon Function Trigger runs the same work (POST /cron, see function.ts).
import { createDb } from '@brainrot/db';
import { loadConfig } from '../config';
import { createDailyService } from '../daily-service';
import { runDailyJob } from './run-daily';

const config = loadConfig();
const { db, close } = await createDb(config.databaseUrl);
const daily = createDailyService({ db, config: config.daily });

try {
  const { challenges, stats } = await runDailyJob(daily);
  console.log(`Challenges ready: ${challenges.map((c) => `#${c.number} ${c.day} ${c.rules}`).join(', ')}`);
  for (const s of stats) console.log(`Stats ${s.day}: ${s.finished}/${s.games} finished, ${s.wins} human wins`);
} finally {
  await close();
}
