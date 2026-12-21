import { PGlite } from '@electric-sql/pglite';
import { type Db, feedback, migrationsFolder, schema } from '@brainrot/db';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { DEFAULT_DAILY } from './config';
import { createDailyService } from './daily-service';
import { DEFAULT_FEEDBACK, type FeedbackConfig, type SendMail, createFeedbackService } from './feedback';

async function freshDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

let db: Db;
let sent: Parameters<SendMail>[0][];
const okMail: SendMail = async (m) => void sent.push(m);
const config: FeedbackConfig = { ...DEFAULT_FEEDBACK, emailTo: 'owner@example.com', maxPerHour: 3 };

beforeEach(async () => {
  db = await freshDb();
  sent = [];
});

const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request('/api/feedback', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

function appWith(sendMail: SendMail, cfg = config) {
  const daily = createDailyService({ db, config: DEFAULT_DAILY });
  return createApp(daily, { feedback: createFeedbackService({ db, config: cfg, sendMail }) });
}

describe('feedback', () => {
  it('saves the message and emails it as plain text', async () => {
    const res = await post(appWith(okMail), { message: '  The knight-pawns broke my brain <b>lol</b>  ' });
    expect(res.status).toBe(200);
    const rows = await db.select().from(feedback);
    expect(rows.map((r) => r.message)).toEqual(['The knight-pawns broke my brain <b>lol</b>']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'owner@example.com' });
    expect(sent[0].text).toContain('<b>lol</b>');
    expect(sent[0]).not.toHaveProperty('html');
  });

  it('keeps the message when the email fails', async () => {
    const res = await post(appWith(async () => { throw new Error('mail down'); }), { message: 'still here?' });
    expect(res.status).toBe(200);
    expect(await db.select().from(feedback)).toHaveLength(1);
  });

  it('saves without emailing when no address is configured', async () => {
    const res = await post(appWith(okMail, { ...config, emailTo: undefined }), { message: 'hi' });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(0);
    expect(await db.select().from(feedback)).toHaveLength(1);
  });

  it('rejects empty and oversized messages', async () => {
    const app = appWith(okMail);
    expect((await post(app, { message: '   ' })).status).toBe(400);
    expect((await post(app, { message: 'x'.repeat(2001) })).status).toBe(400);
    expect((await post(app, {})).status).toBe(400);
    expect(await db.select().from(feedback)).toHaveLength(0);
  });

  it('caps messages per hour', async () => {
    const app = appWith(okMail);
    for (let i = 0; i < 3; i++) expect((await post(app, { message: `m${i}` })).status).toBe(200);
    const limited = await post(app, { message: 'one too many' });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: 'rate_limited' });
    expect(await db.select().from(feedback)).toHaveLength(3);
  });
});
