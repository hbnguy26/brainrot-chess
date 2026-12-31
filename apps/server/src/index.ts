import { serve } from '@hono/node-server';
import { createDb } from '@brainrot/db';
import { createAccountsService } from './accounts';
import { createApp } from './app';
import { loadConfig } from './config';
import { createDailyService } from './daily-service';
import { createFeedbackService } from './feedback';
import { createPlayedGamesService } from './played-games';
import { googleVerifier, lichessVerifier } from './identity';

const config = loadConfig();
const { db, close } = await createDb(config.databaseUrl);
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

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Brainrot Chess API on http://localhost:${info.port}  (daily day = ${daily.today()})`);
});

const shutdown = () => {
  server.close();
  void close();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
