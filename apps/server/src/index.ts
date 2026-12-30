import { serve } from '@hono/node-server';
import { createDb } from '@brainrot/db';
import { createApp } from './app';
import { loadConfig } from './config';
import { createDailyService } from './daily-service';
import { createFeedbackService } from './feedback';
import { createPlayedGamesService } from './played-games';

const config = loadConfig();
const { db, close } = await createDb(config.databaseUrl);
const daily = createDailyService({ db, config: config.daily });
const feedback = createFeedbackService({ db, config: config.feedback });
const playedGames = createPlayedGamesService({ db });
const app = createApp(daily, { corsOrigins: config.corsOrigins, feedback, playedGames });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Brainrot Chess API on http://localhost:${info.port}  (daily day = ${daily.today()})`);
});

const shutdown = () => {
  server.close();
  void close();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
