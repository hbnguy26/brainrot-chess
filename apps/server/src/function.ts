// Entry point for the Neon Function (declared in neon.ts). Neon injects DATABASE_URL (pooled).
// Local development still uses index.ts (npm run dev).
import { schema, strictSsl } from '@brainrot/db';
import { attachDatabasePool } from '@neon/functions';
import { parseTrigger } from '@neon/functions/hono';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { createAccountsService } from './accounts';
import { createApp } from './app';
import { loadConfig } from './config';
import { createDailyService } from './daily-service';
import { createFeedbackService } from './feedback';
import { createPlayedGamesService } from './played-games';
import { googleVerifier, lichessVerifier } from './identity';
import { runDailyJob } from './jobs/run-daily';

const config = loadConfig();

// One small pool per isolate, reused across requests.
const pool = new pg.Pool({ connectionString: strictSsl(config.databaseUrl), max: 5 });
attachDatabasePool(pool); // an idle disconnect must not crash the isolate
const db = drizzle(pool, { schema });

const daily = createDailyService({ db, config: config.daily });
const feedback = createFeedbackService({ db, config: config.feedback });
const playedGames = createPlayedGamesService({ db });
const accounts = createAccountsService({
  db,
  identity: {
    google: config.googleClientId ? googleVerifier(config.googleClientId) : undefined,
    lichess: lichessVerifier(config.siteOrigins),
  },
});
const auth = { googleClientId: config.googleClientId ?? null, lichess: true };
const app = createApp(daily, { corsOrigins: config.corsOrigins, feedback, playedGames, accounts, auth });

// Nightly schedule (Function Trigger in neon.ts). parseTrigger rejects anything that is not a
// real Neon delivery: the platform strips client-sent x-neon-* headers.
app.post('/cron', async (c) => {
  const invocation = await parseTrigger(c);
  const result = await runDailyJob(daily);
  console.log('daily job', invocation.invocationId, JSON.stringify(result.challenges.at(-1)));
  return c.json({ ok: true, ...result });
});

export default app;
