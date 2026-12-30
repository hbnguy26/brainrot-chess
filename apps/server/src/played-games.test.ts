import { PGlite } from '@electric-sql/pglite';
import { type Db, migrationsFolder, playedGames, players, schema } from '@brainrot/db';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { DEFAULT_DAILY } from './config';
import { createDailyService } from './daily-service';
import { createPlayedGamesService } from './played-games';

async function freshDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});

function appWith(maxNewPerHour = 60) {
  const daily = createDailyService({ db, config: DEFAULT_DAILY });
  return createApp(daily, { playedGames: createPlayedGamesService({ db, config: { maxNewPerHour } }) });
}

const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request('/api/games/report', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const G1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const G2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const G3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

// Fool's mate: 1. f3 e5 2. g4 Qh4#  (square = rank * 8 + file)
const FOOLS_MATE: [number, number][] = [[13, 21], [52, 36], [14, 30], [59, 31]];
const base = { playerId: P1, gameId: G1, mode: 'pvp', opponent: null, rules: 'pnbrqk', chaos: false, changes: [] };

describe('game reports', () => {
  it('replays the game and stores the result the server worked out', async () => {
    const res = await post(appWith(), { ...base, moves: FOOLS_MATE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, plies: 4, result: 'black' });
    const [row] = await db.select().from(playedGames);
    expect(row).toMatchObject({ playerId: P1, mode: 'pvp', plies: 4, result: 'black', endReason: 'checkmate' });
    expect(row.replay).toBe('v1;pnbrqk;13-21,52-36,14-30,59-31;');
    expect(row.finishedAt).not.toBeNull();
    expect(await db.select().from(players)).toHaveLength(1);
  });

  it('updates the same game as it goes on, and stores an unfinished game without a result', async () => {
    const app = appWith();
    expect((await post(app, { ...base, mode: 'bot', opponent: 'ai1', moves: FOOLS_MATE.slice(0, 2) })).status).toBe(200);
    let [row] = await db.select().from(playedGames);
    expect(row).toMatchObject({ plies: 2, result: null, finishedAt: null, opponent: 'ai1' });
    expect((await post(app, { ...base, mode: 'bot', opponent: 'ai1', moves: FOOLS_MATE })).status).toBe(200);
    [row] = await db.select().from(playedGames);
    expect(row).toMatchObject({ plies: 4, result: 'black' });
    expect(await db.select().from(playedGames)).toHaveLength(1);
  });

  it('rejects an illegal move and stores nothing', async () => {
    const res = await post(appWith(), { ...base, moves: [[13, 37]] }); // f2-f5: pawns don't jump three squares
    expect(res.status).toBe(422);
    expect(await db.select().from(playedGames)).toHaveLength(0);
  });

  it('rejects moves after the game is over', async () => {
    const res = await post(appWith(), { ...base, moves: [...FOOLS_MATE, [12, 28]] });
    expect(res.status).toBe(422);
  });

  it('accepts a Chaos re-roll after ply 6 only', async () => {
    const opening: [number, number][] = [[12, 28], [52, 36], [6, 21], [57, 42], [5, 26], [62, 45]];
    const chaos = { ...base, chaos: true, moves: opening };
    const ok = await post(appWith(), { ...chaos, changes: [{ ply: 6, rules: 'nnbrqk' }] });
    expect(ok.status).toBe(200);
    expect((await db.select().from(playedGames))[0].replay).toBe('v1;pnbrqk;12-28,52-36,6-21,57-42,5-26,62-45;6=nnbrqk');

    const early = await post(appWith(), { ...chaos, gameId: G2, changes: [{ ply: 4, rules: 'nnbrqk' }] });
    expect(early.status).toBe(400);
    const notChaos = await post(appWith(), { ...base, gameId: G3, moves: opening, changes: [{ ply: 6, rules: 'nnbrqk' }] });
    expect(notChaos.status).toBe(400);
  });

  it("does not let another player overwrite a game", async () => {
    const app = appWith();
    await post(app, { ...base, moves: FOOLS_MATE.slice(0, 2) });
    const res = await post(app, { ...base, playerId: P2, moves: FOOLS_MATE });
    expect(res.status).toBe(403);
    expect((await db.select().from(playedGames))[0]).toMatchObject({ playerId: P1, plies: 2 });
  });

  it('limits new games per player per hour, but not updates', async () => {
    const app = appWith(2);
    expect((await post(app, { ...base, gameId: G1, moves: [] })).status).toBe(200);
    expect((await post(app, { ...base, gameId: G2, moves: [] })).status).toBe(200);
    expect((await post(app, { ...base, gameId: G3, moves: [] })).status).toBe(429);
    expect((await post(app, { ...base, gameId: G1, moves: FOOLS_MATE })).status).toBe(200);
  });

  it('rejects a bot game without a level, and a two-player game with one', async () => {
    expect((await post(appWith(), { ...base, mode: 'bot', moves: [] })).status).toBe(400);
    expect((await post(appWith(), { ...base, opponent: 'hard', moves: [] })).status).toBe(400);
  });
});
