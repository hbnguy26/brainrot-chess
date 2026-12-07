import { serve } from '@hono/node-server';
import { createDb } from '@brainrot/db';
import { createApp } from './app';
import { loadConfig } from './config';
import { createDailyService } from './daily-service';

const config = loadConfig();
const { db, close } = await createDb(config.databaseUrl);
const daily = createDailyService({ db, config: config.daily });
const app = createApp(daily, { corsOrigin: config.corsOrigin });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Brainrot Chess API on http://localhost:${info.port}  (daily day = ${daily.today()})`);
});

const shutdown = () => {
  server.close();
  void close();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
