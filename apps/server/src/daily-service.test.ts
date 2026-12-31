import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { type Db, MAX_DAILY_ATTEMPTS, dailyEntries, games, migrationsFolder, moves, players, schema } from '@brainrot/db';
import { CLASSIC_RULES, decodeRules, getStatus, legalMoves, pickBotMove, replay, seededRng } from '@brainrot/engine';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { DEFAULT_DAILY } from './config';
import { type DailyService, createDailyService } from './daily-service';
import { addDays, dayFor, dayNumber } from './day';
import { DomainError } from './errors';
import { wilson } from './stats';

// A real Postgres (PGlite, in-process) with the real migrations: tests check actual SQL and constraints.
async function freshDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

let clock = new Date('2026-12-10T05:00:00Z'); // midnight in New York (EST, UTC-5)
let db: Db;
let daily: DailyService;

beforeEach(async () => {
  clock = new Date('2026-12-10T05:00:00Z');
  db = await freshDb();
  daily = createDailyService({ db, config: DEFAULT_DAILY, now: () => clock });
});

const rejectsWith = async (p: Promise<unknown>, code: string) => {
  await expect(p).rejects.toBeInstanceOf(DomainError);
  await expect(p).rejects.toMatchObject({ code });
};

/** Play White with the engine's own bot until the server says the game is over. */
async function playToEnd(playerId: string) {
  const game = await daily.start(playerId);
  const rules = decodeRules(game.challenge.rules)!;
  for (let i = 0; i < 2000; i++) {
    const log = await db.select({ from: moves.fromSq, to: moves.toSq }).from(moves)
      .where(eq(moves.gameId, game.gameId)).orderBy(asc(moves.ply));
    const state = replay(rules, log);
    const m = pickBotMove(state, seededRng(`white:${i}`))!;
    const res = await daily.move(game.gameId, { playerId, from: m.from, to: m.to });
    if (res.finished) return { game, res };
  }
  throw new Error('game did not finish');
}

describe('day helpers and stats', () => {
  it('starts a new day at midnight New York time, including across daylight saving time', () => {
    const ny = 'America/New_York';
    // Winter (EST, UTC-5): midnight is 05:00 UTC.
    expect(dayFor(new Date('2026-12-10T04:59:59Z'), ny)).toBe('2026-12-09');
    expect(dayFor(new Date('2026-12-10T05:00:00Z'), ny)).toBe('2026-12-10');
    // Summer (EDT, UTC-4): midnight is 04:00 UTC. A fixed offset would get this wrong.
    expect(dayFor(new Date('2027-07-01T03:59:59Z'), ny)).toBe('2027-06-30');
    expect(dayFor(new Date('2027-07-01T04:00:00Z'), ny)).toBe('2027-07-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dayNumber('2026-12-06', '2026-12-06')).toBe(1);
  });

  it('wilson interval is honest about tiny samples', () => {
    expect(wilson(0, 0)).toBeNull();
    const one = wilson(1, 1)!;
    expect(one.high).toBe(1);
    expect(one.low).toBeLessThan(0.25);
    const many = wilson(500, 1000)!;
    expect(many.high - many.low).toBeLessThan(0.07);
  });
});

describe('challenges', () => {
  it('creates a week of challenges on first visit, idempotently, and deterministically', async () => {
    const c = await daily.todayChallenge();
    expect(c).toMatchObject({ day: '2026-12-10', number: 5 });
    await daily.ensureUpcoming();
    await daily.ensureUpcoming();
    const other = createDailyService({ db: await freshDb(), config: DEFAULT_DAILY, now: () => clock });
    expect((await other.todayChallenge()).rules).toBe(c.rules); // same ruleset on any server
    const count = await db.$count(schema.dailyChallenges);
    expect(count).toBe(7);
  });
});

describe('start', () => {
  it('a second start (refresh, second tab) resumes the same game instead of granting a retry', async () => {
    const p = randomUUID();
    const a = await daily.start(p);
    const move = legalMoves(replay(decodeRules(a.challenge.rules)!, []))[0];
    await daily.move(a.gameId, { playerId: p, from: move.from, to: move.to });
    const b = await daily.start(p);
    expect(b.gameId).toBe(a.gameId);
    expect(b.moves).toHaveLength(2);
    expect(await db.$count(dailyEntries)).toBe(1);
  });

  it('racing starts still give exactly one entry', async () => {
    const p = randomUUID();
    const [a, b] = await Promise.all([daily.start(p), daily.start(p)]);
    expect(a.gameId).toBe(b.gameId);
    expect(await db.$count(dailyEntries)).toBe(1);
  });

  it('the database itself refuses a second entry for the same day', async () => {
    const p = randomUUID();
    const g = await daily.start(p);
    const sneaky = randomUUID();
    await db.insert(games).values({ id: sneaky, mode: 'daily', rulesetCode: g.challenge.rules, whitePlayerId: p });
    await expect(
      db.insert(dailyEntries).values({ day: g.challenge.day, playerId: p, gameId: sneaky }),
    ).rejects.toThrow();
  });
});

describe('moves', () => {
  it('stores the human move and a reproducible bot reply', async () => {
    const p = randomUUID();
    const g = await daily.start(p);
    const rules = decodeRules(g.challenge.rules)!;
    const m = legalMoves(replay(rules, []))[0];
    const res = await daily.move(g.gameId, { playerId: p, from: m.from, to: m.to });
    expect(res.plyCount).toBe(2);
    expect(res.botMove).not.toBeNull();
    // Same seed => anyone can re-derive the bot's choice from the log.
    const afterHuman = replay(rules, [{ from: m.from, to: m.to }]);
    const expected = pickBotMove(afterHuman, seededRng(`${g.gameId}:2`))!;
    expect(res.botMove).toEqual({ from: expected.from, to: expected.to });
  });

  it('rejects illegal moves, other players and unknown games', async () => {
    const p = randomUUID();
    const g = await daily.start(p);
    await rejectsWith(daily.move(g.gameId, { playerId: p, from: 0, to: 63 }), 'illegal_move');
    const m = legalMoves(replay(decodeRules(g.challenge.rules)!, []))[0];
    await rejectsWith(daily.move(g.gameId, { playerId: randomUUID(), from: m.from, to: m.to }), 'forbidden');
    await rejectsWith(daily.move(randomUUID(), { playerId: p, from: m.from, to: m.to }), 'not_found');
  });

  it('a double-submitted move is applied once', async () => {
    const p = randomUUID();
    const g = await daily.start(p);
    const m = legalMoves(replay(decodeRules(g.challenge.rules)!, []))[0];
    const results = await Promise.allSettled([
      daily.move(g.gameId, { playerId: p, from: m.from, to: m.to }),
      daily.move(g.gameId, { playerId: p, from: m.from, to: m.to }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.$count(moves, eq(moves.gameId, g.gameId))).toBe(2);
  });
});

describe('reset the game', () => {
  const firstMove = (rules: string) => legalMoves(replay(decodeRules(rules)!, []))[0];

  it('resetting the ranked game records it as a loss and starts a practice game', async () => {
    const p = randomUUID();
    const a = await daily.start(p);
    expect(a).toMatchObject({ attempt: 1, ranked: true });
    const m = firstMove(a.challenge.rules);
    await daily.move(a.gameId, { playerId: p, from: m.from, to: m.to });

    const b = await daily.reset({ playerId: p, gameId: a.gameId });
    expect(b).toMatchObject({ attempt: 2, ranked: false, moves: [], finished: null });
    expect(b.gameId).not.toBe(a.gameId);

    // The ranked attempt is now a finished loss: no escaping a bad game with Reset.
    const [entry] = await db.select().from(dailyEntries).where(eq(dailyEntries.playerId, p));
    expect(entry).toMatchObject({ gameId: a.gameId, won: false, plyCount: 2, score: 1_000_002 });
    const [old] = await db.select().from(games).where(eq(games.id, a.gameId));
    expect(old).toMatchObject({ result: 'black', endReason: 'reset' });

    // A refresh resumes the practice game, and the old game takes no more moves.
    expect((await daily.start(p)).gameId).toBe(b.gameId);
    await rejectsWith(daily.move(a.gameId, { playerId: p, from: m.from, to: m.to }), 'conflict');
    const me = await daily.me(p);
    expect(me).toMatchObject({ played: true, rank: 1, total: 1, attempts: 2 });
    expect(me.finished).toMatchObject({ result: 'black', endReason: 'reset' });
  });

  it('practice games are played and refereed but never touch the leaderboard', async () => {
    const p = randomUUID();
    const { game } = await playToEnd(p);
    const ranked = (await db.select().from(dailyEntries).where(eq(dailyEntries.playerId, p)))[0];

    const practice = await daily.reset({ playerId: p, gameId: game.gameId });
    expect(practice.ranked).toBe(false);
    await rejectsWith(daily.move(practice.gameId, { playerId: p, from: 0, to: 63 }), 'illegal_move');
    const m = firstMove(practice.challenge.rules);
    const res = await daily.move(practice.gameId, { playerId: p, from: m.from, to: m.to });
    expect(res.plyCount).toBe(2);

    expect(await db.$count(dailyEntries)).toBe(1);
    expect((await db.select().from(dailyEntries).where(eq(dailyEntries.playerId, p)))[0]).toEqual(ranked);
    const lb = await daily.leaderboard(game.challenge.day);
    expect(lb.top).toHaveLength(1);
  });

  it('a double-clicked reset creates exactly one new game', async () => {
    const p = randomUUID();
    const a = await daily.start(p);
    const [x, y] = await Promise.all([
      daily.reset({ playerId: p, gameId: a.gameId }),
      daily.reset({ playerId: p, gameId: a.gameId }),
    ]);
    expect(x.gameId).toBe(y.gameId);
    expect(await db.$count(schema.dailyAttempts)).toBe(2);
  });

  it('refuses resets for other players, before starting, and past the daily cap', async () => {
    const p = randomUUID();
    await rejectsWith(daily.reset({ playerId: p, gameId: randomUUID() }), 'not_found');
    let g = await daily.start(p);
    // Someone else's id: they have no game today, so there is nothing of theirs to reset.
    await rejectsWith(daily.reset({ playerId: randomUUID(), gameId: g.gameId }), 'not_found');
    for (let i = 1; i < MAX_DAILY_ATTEMPTS; i++) g = await daily.reset({ playerId: p, gameId: g.gameId });
    expect(g.attempt).toBe(MAX_DAILY_ATTEMPTS);
    await rejectsWith(daily.reset({ playerId: p, gameId: g.gameId }), 'conflict');
  });
});

describe('finishing, ranking, streaks, stats', () => {
  it('finishes a full game, scores it, and ranks it', async () => {
    const p = randomUUID();
    const { game, res } = await playToEnd(p);
    expect(res.finished?.score).toBeGreaterThan(0);

    // The stored log replays to a finished position.
    const log = await db.select({ from: moves.fromSq, to: moves.toSq }).from(moves)
      .where(eq(moves.gameId, game.gameId)).orderBy(asc(moves.ply));
    expect(getStatus(replay(decodeRules(game.challenge.rules)!, log)).kind).not.toBe('playing');

    await rejectsWith(daily.move(game.gameId, { playerId: p, from: 0, to: 1 }), 'conflict');

    const me = await daily.me(p);
    expect(me).toMatchObject({ played: true, rank: 1, total: 1, topPercent: 100, streak: 1 });

    const lb = await daily.leaderboard(me.challenge.day);
    expect(lb.top).toHaveLength(1);
    expect(lb.top[0].name).toMatch(/^anon-/);
    expect(lb.top[0].name).not.toContain(p.slice(0, 4));
    expect(lb.stats).toMatchObject({ games: 1, finished: 1 });
  });

  it('counts consecutive days and resets after a missed day', async () => {
    const p = randomUUID();
    await db.insert(players).values({ id: p });
    await daily.ensureUpcoming('2026-12-01');
    await daily.ensureUpcoming('2026-12-08');
    const finishOn = async (day: string) => {
      const id = randomUUID();
      await db.insert(games).values({
        id, mode: 'daily', rulesetCode: 'nnbrqk', whitePlayerId: p, result: 'white', finishedAt: new Date(),
      }).onConflictDoNothing();
      await db.insert(schema.rulesets).values({ code: 'nnbrqk' }).onConflictDoNothing();
      await db.insert(dailyEntries).values({ day, playerId: p, gameId: id, won: true, plyCount: 20, score: 1, finishedAt: new Date() });
    };
    await db.insert(schema.rulesets).values({ code: 'nnbrqk' }).onConflictDoNothing();
    for (const d of ['2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09']) await finishOn(d);

    expect(await daily.streakFor(p, '2026-12-09')).toBe(3); // 7, 8, 9
    expect(await daily.streakFor(p, '2026-12-10')).toBe(3); // today not played yet: still alive
    expect(await daily.streakFor(p, '2026-12-11')).toBe(0); // missed the 10th
    expect(await daily.streakFor(p, '2026-12-04')).toBe(2); // 3, 4
  });

  it('stats are cached and refreshed after the TTL', async () => {
    const day = (await daily.todayChallenge()).day;
    const first = await daily.getStats(day);
    expect(first.games).toBe(0);
    expect(first.winRate).toBeNull();
    // Nothing changed: the cached row is served as it is.
    expect((await daily.getStats(day)).computedAt).toBe(first.computedAt);
    clock = new Date(clock.getTime() + 60_000);
    expect((await daily.getStats(day)).computedAt).toBe(first.computedAt);
    // Past the TTL it is recomputed even without a change.
    clock = new Date(clock.getTime() + DEFAULT_DAILY.statsTtlMs + 1);
    expect((await daily.getStats(day)).computedAt).not.toBe(first.computedAt);
  });
});

describe('HTTP', () => {
  it('validates input and maps errors to status codes', async () => {
    const app = createApp(daily);
    expect((await app.request('/api/health')).status).toBe(200);
    expect((await app.request('/api/daily')).status).toBe(200);

    const bad = await app.request('/api/daily/start', { method: 'POST', body: JSON.stringify({ playerId: 'nope' }), headers: { 'content-type': 'application/json' } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'bad_request' });

    const malformed = await app.request('/api/daily/start', { method: 'POST', body: '{"playerId":', headers: { 'content-type': 'application/json' } });
    expect(malformed.status).toBe(400);

    const p = randomUUID();
    const started = await app.request('/api/daily/start', { method: 'POST', body: JSON.stringify({ playerId: p }), headers: { 'content-type': 'application/json' } });
    expect(started.status).toBe(200);
    const { gameId } = (await started.json()) as { gameId: string };

    const illegal = await app.request(`/api/daily/games/${gameId}/moves`, {
      method: 'POST', body: JSON.stringify({ playerId: p, from: 0, to: 63 }), headers: { 'content-type': 'application/json' },
    });
    expect(illegal.status).toBe(422);

    const reset = await app.request('/api/daily/reset', {
      method: 'POST', body: JSON.stringify({ playerId: p, gameId }), headers: { 'content-type': 'application/json' },
    });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toMatchObject({ attempt: 2, ranked: false });
    const badReset = await app.request('/api/daily/reset', {
      method: 'POST', body: JSON.stringify({ playerId: p }), headers: { 'content-type': 'application/json' },
    });
    expect(badReset.status).toBe(400);

    expect((await app.request('/api/daily/2026-12-01/leaderboard')).status).toBe(404);
    expect((await app.request(`/api/daily/me?playerId=${p}`)).status).toBe(200);
  });
});

it('classic rules are never the daily ruleset', async () => {
  for (let i = 0; i < 30; i++) {
    const rows = await daily.ensureUpcoming(addDays('2027-01-01', i * 7));
    for (const r of rows) expect(r.rulesetCode).not.toBe('pnbrqk');
  }
  expect(CLASSIC_RULES.p).toBe('p');
});

describe('all-time rating', () => {
  it('rates only the ranked game, reports the change, and puts the player on the board', async () => {
    const p = randomUUID();
    const { game, res } = await playToEnd(p);
    expect(res.rating).toMatchObject({ before: null, provisional: true });
    const [row] = await db.select().from(players).where(eq(players.id, p));
    expect(row).toMatchObject({ ratedDays: 1, ratedDay: game.challenge.day });
    expect(Math.round(row.rating!)).toBe(res.rating!.after);

    const board = await daily.ratings(p);
    expect(board.total).toBe(1);
    expect(board.top[0]).toMatchObject({ rank: 1, days: 1, provisional: true, rating: res.rating!.after });
    expect(board.top[0].name).toMatch(/^anon-/);
    expect(board.me).toEqual(board.top[0]);

    // A practice game after a reset is played and refereed but never rated.
    const practice = await daily.reset({ playerId: p, gameId: game.gameId });
    expect(practice.ranked).toBe(false);
    const rules = decodeRules(practice.challenge.rules)!;
    for (let i = 0; i < 2000; i++) {
      const log = await db.select({ from: moves.fromSq, to: moves.toSq }).from(moves)
        .where(eq(moves.gameId, practice.gameId)).orderBy(asc(moves.ply));
      const m = pickBotMove(replay(rules, log), seededRng(`p:${i}`))!;
      const r = await daily.move(practice.gameId, { playerId: p, from: m.from, to: m.to });
      if (r.finished) { expect(r.rating).toBeNull(); break; }
    }
    const [after] = await db.select().from(players).where(eq(players.id, p));
    expect(after).toMatchObject({ rating: row.rating, ratedDays: 1 });
  });

  it('rates a ranked game given up with Reset as a loss', async () => {
    const p = randomUUID();
    const game = await daily.start(p);
    const m = legalMoves(replay(decodeRules(game.challenge.rules)!, []))[0];
    await daily.move(game.gameId, { playerId: p, from: m.from, to: m.to });
    await daily.reset({ playerId: p, gameId: game.gameId });
    const [row] = await db.select().from(players).where(eq(players.id, p));
    expect(row.ratedDays).toBe(1);
    expect(row.rating!).toBeLessThan(1500);
  });

  it('rebuilding from daily_entries gives the same ratings as the live updates', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const [i, p] of ids.entries()) {
      clock = new Date(clock.getTime() + 60_000);
      if (i === 1) {
        const g = await daily.start(p);
        const m = legalMoves(replay(decodeRules(g.challenge.rules)!, []))[0];
        await daily.move(g.gameId, { playerId: p, from: m.from, to: m.to });
        await daily.reset({ playerId: p, gameId: g.gameId });
      } else {
        await playToEnd(p);
      }
    }
    // Next day: one of them plays again, so the day's own rating and RD growth both matter.
    clock = new Date(clock.getTime() + 24 * 3600_000);
    await playToEnd(ids[0]);

    const live = await db.select({ id: players.id, r: players.rating, rd: players.ratingRd, n: players.ratedDays }).from(players);
    const liveDays = await db.select({ day: schema.dailyChallenges.day, r: schema.dailyChallenges.rating }).from(schema.dailyChallenges);
    expect(await daily.rebuildRatings()).toEqual({ games: 4, players: 3 });
    const rebuilt = await db.select({ id: players.id, r: players.rating, rd: players.ratingRd, n: players.ratedDays }).from(players);
    const rebuiltDays = await db.select({ day: schema.dailyChallenges.day, r: schema.dailyChallenges.rating }).from(schema.dailyChallenges);
    const byId = <T extends { id: string }>(a: T[]) => [...a].sort((x, y) => x.id.localeCompare(y.id));
    const byDay = <T extends { day: string }>(a: T[]) => [...a].sort((x, y) => x.day.localeCompare(y.day));
    expect(byId(rebuilt)).toEqual(byId(live));
    expect(byDay(rebuiltDays)).toEqual(byDay(liveDays));
    expect((await daily.ratings()).top.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('serves the board over HTTP, with or without a player id', async () => {
    const app = createApp(daily);
    const p = randomUUID();
    await playToEnd(p);
    const all = await (await app.request('/api/ratings')).json();
    expect(all).toMatchObject({ total: 1, me: null });
    const mine = await (await app.request(`/api/ratings?playerId=${p}`)).json();
    expect(mine.me).toMatchObject({ rank: 1 });
    expect((await app.request('/api/ratings?playerId=nope')).status).toBe(400);
  });
});

describe('cached daily numbers', () => {
  it('a new ranked game or a finished one makes the cached numbers recompute at once', async () => {
    const day = (await daily.todayChallenge()).day;
    expect((await daily.getStats(day)).games).toBe(0); // cached as 0
    const p = randomUUID();
    await daily.start(p);
    expect((await daily.getStats(day)).games).toBe(1);
    expect((await daily.getStats(day)).finished).toBe(0);
    const q = randomUUID();
    await playToEnd(q);
    expect(await daily.getStats(day)).toMatchObject({ games: 2, finished: 1 });
  });
});

