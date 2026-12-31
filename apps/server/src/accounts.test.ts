import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { type Db, dailyEntries, games, migrationsFolder, players, schema } from '@brainrot/db';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccountsService, type AccountsService } from './accounts';
import { createApp } from './app';
import { DEFAULT_DAILY } from './config';
import { type DailyService, anonName, createDailyService } from './daily-service';
import { addDays } from './day';
import { DomainError } from './errors';

async function freshDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

let db: Db;
let accounts: AccountsService;
let daily: DailyService;
const clock = new Date('2026-12-20T17:00:00Z'); // 12:00 in New York

// Fake providers: a "credential" or "code" is just the account id, or "bad" to fail like a forged token.
const identity = {
  google: async (credential: string) => {
    if (credential.startsWith('bad')) throw new DomainError('forbidden', 'Google sign-in could not be verified. Try again.');
    return credential.replace(/^google:/, '');
  },
  lichess: async ({ code }: { code: string }) => {
    if (code === 'bad') throw new DomainError('forbidden', 'Lichess sign-in could not be verified. Try again.');
    return code;
  },
};

beforeEach(async () => {
  db = await freshDb();
  accounts = createAccountsService({ db, identity });
  daily = createDailyService({ db, config: DEFAULT_DAILY, now: () => clock });
});

const row = async (id: string) => (await db.select().from(players).where(eq(players.id, id)))[0];

describe('names', () => {
  it('sets a name for a brand-new player, shows it, and lets them change it', async () => {
    const p = randomUUID();
    expect(await accounts.account(p)).toEqual({ name: null, shownAs: anonName(p), google: false, lichess: false });
    expect(await accounts.setName(p, '  Pawn   Storm ')).toMatchObject({ name: 'Pawn Storm', shownAs: 'Pawn Storm' });
    expect(await accounts.setName(p, 'Pawn Storm II')).toMatchObject({ name: 'Pawn Storm II' });
    expect((await row(p)).displayName).toBe('Pawn Storm II');
  });

  it('keeps names unique ignoring case, but a player may re-save their own', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await accounts.setName(a, 'Knightmare');
    await expect(accounts.setName(b, 'knightMARE')).rejects.toMatchObject({ code: 'conflict' });
    await expect(accounts.setName(a, 'KNIGHTMARE')).resolves.toMatchObject({ name: 'KNIGHTMARE' });
  });

  it('rejects names that break the rules, without touching the stored one', async () => {
    const p = randomUUID();
    await accounts.setName(p, 'Good Name');
    for (const bad of ['ab', 'anon-1234', 'admin', 'f.u.c.k', '<b>hi</b>']) {
      await expect(accounts.setName(p, bad)).rejects.toMatchObject({ code: 'bad_request' });
    }
    expect((await row(p)).displayName).toBe('Good Name');
  });

  it('shows the chosen name on both leaderboards', async () => {
    const p = randomUUID();
    await accounts.setName(p, 'Board Name');
    const day = (await daily.todayChallenge()).day;
    const id = randomUUID();
    await db.insert(games).values({ id, mode: 'daily', rulesetCode: (await daily.todayChallenge()).rules, whitePlayerId: p, result: 'white', plyCount: 9, finishedAt: clock });
    await db.insert(dailyEntries).values({ day, playerId: p, gameId: id, won: true, plyCount: 9, score: 2_999_991, finishedAt: clock });
    await db.update(players).set({ rating: 1600, ratingRd: 200, ratedDays: 1, ratedDay: day }).where(eq(players.id, p));
    expect((await daily.leaderboard(day)).top[0].name).toBe('Board Name');
    expect((await daily.ratings()).top[0].name).toBe('Board Name');
  });
});

describe('sign-in', () => {
  it('links the current player on first sign-in, and stores only the account id', async () => {
    const p = randomUUID();
    await accounts.setName(p, 'Linker');
    const res = await accounts.signInGoogle(p, 'google:111');
    expect(res).toMatchObject({ playerId: p, switched: false, account: { name: 'Linker', google: true, lichess: false } });
    const r = await row(p);
    expect(r.googleSub).toBe('111');
    expect(r.lichessId).toBeNull();
  });

  it('on another device, switches to the player the account already has', async () => {
    const home = randomUUID();
    await accounts.setName(home, 'Traveller');
    await accounts.signInGoogle(home, 'google:222');
    const phone = randomUUID(); // a fresh browser
    const res = await accounts.signInGoogle(phone, 'google:222');
    expect(res).toMatchObject({ playerId: home, switched: true, account: { name: 'Traveller', google: true } });
    expect(await row(phone)).toBeUndefined(); // nothing was created for the phone's throwaway id
  });

  it('signing in again on the same device is a no-op', async () => {
    const p = randomUUID();
    await accounts.signInLichess(p, { code: 'fan', codeVerifier: 'x', redirectUri: 'x' });
    expect(await accounts.signInLichess(p, { code: 'fan', codeVerifier: 'x', redirectUri: 'x' })).toMatchObject({ playerId: p, switched: false });
  });

  it('one player can link both Google and Lichess, and either brings it back', async () => {
    const p = randomUUID();
    await accounts.signInGoogle(p, 'google:333');
    await accounts.signInLichess(p, { code: 'both', codeVerifier: 'x', redirectUri: 'x' });
    expect(await accounts.account(p)).toMatchObject({ google: true, lichess: true });
    expect((await accounts.signInLichess(randomUUID(), { code: 'both', codeVerifier: 'x', redirectUri: 'x' })).playerId).toBe(p);
    expect((await accounts.signInGoogle(randomUUID(), 'google:333')).playerId).toBe(p);
  });

  it('a second Google account on a linked browser gets its own player, never overwrites the first', async () => {
    const p = randomUUID();
    await accounts.signInGoogle(p, 'google:A');
    const res = await accounts.signInGoogle(p, 'google:B');
    expect(res.switched).toBe(true);
    expect(res.playerId).not.toBe(p);
    expect((await row(p)).googleSub).toBe('A');
    expect((await row(res.playerId)).googleSub).toBe('B');
  });

  it('a forged token changes nothing', async () => {
    const p = randomUUID();
    await expect(accounts.signInGoogle(p, 'bad-token')).rejects.toMatchObject({ code: 'forbidden' });
    expect(await row(p)).toBeUndefined();
  });

  it('two devices signing in to the same new account at once end up on one player', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const [ra, rb] = await Promise.all([accounts.signInGoogle(a, 'google:race'), accounts.signInGoogle(b, 'google:race')]);
    expect(ra.playerId).toBe(rb.playerId);
    expect((await db.select().from(players).where(eq(players.googleSub, 'race')))).toHaveLength(1);
  });

  it('says so when a provider is not set up', async () => {
    const bare = createAccountsService({ db, identity: {} });
    await expect(bare.signInGoogle(randomUUID(), 'google:1')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('badges', () => {
  async function finish(p: string, day: string, score: number, won = true) {
    const id = randomUUID();
    await daily.ensureUpcoming(day);
    const [c] = await db.select().from(schema.dailyChallenges).where(eq(schema.dailyChallenges.day, day));
    await db.insert(players).values({ id: p }).onConflictDoNothing();
    await db.insert(games).values({ id, mode: 'daily', rulesetCode: c.rulesetCode, whitePlayerId: p, result: won ? 'white' : 'black', plyCount: 10, finishedAt: clock });
    await db.insert(dailyEntries).values({ day, playerId: p, gameId: id, won, plyCount: 10, score, finishedAt: clock });
  }

  it('streak from 3 days ending today or yesterday, crown for yesterday\'s best win, Lichess when linked', async () => {
    const today = daily.today();
    const y = addDays(today, -1);
    const [streaker, crowned, broken, plain] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const d of [addDays(today, -3), addDays(today, -2), y]) await finish(streaker, d, 2_999_980); // 3 days to yesterday
    await finish(crowned, y, 2_999_995); // best win yesterday
    for (const d of [addDays(today, -6), addDays(today, -5), addDays(today, -4)]) await finish(broken, d, 2_999_990); // ended 4 days ago
    await finish(plain, today, 1_000_010, false);
    await accounts.signInLichess(plain, { code: 'plainfan', codeVerifier: 'x', redirectUri: 'x' });

    const b = await daily.badgesFor([streaker, crowned, broken, plain]);
    expect(b.get(streaker)).toEqual({ streak: 3 });
    expect(b.get(crowned)).toEqual({ crown: true });
    expect(b.get(broken)).toBeUndefined();
    expect(b.get(plain)).toEqual({ lichess: true });
  });

  it('no crown for the best of the losers', async () => {
    const y = addDays(daily.today(), -1);
    const p = randomUUID();
    await finish(p, y, 1_000_050, false);
    expect((await daily.badgesFor([p])).get(p)).toBeUndefined();
  });

  it('badges reach the boards; an empty board needs no query', async () => {
    const today = daily.today();
    const p = randomUUID();
    await accounts.signInLichess(p, { code: 'boardfan', codeVerifier: 'x', redirectUri: 'x' });
    await finish(p, today, 2_999_990);
    expect((await daily.leaderboard(today)).top[0].badges).toEqual({ lichess: true });
    expect((await daily.badgesFor([])).size).toBe(0);
  });
});

describe('HTTP', () => {
  const app = () => createApp(daily, { accounts, auth: { googleClientId: 'cid', lichess: true } });
  const post = (path: string, body: unknown) =>
    app().request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('serves config, account, name and sign-in, with the right status codes', async () => {
    expect(await (await app().request('/api/auth/config')).json()).toEqual({ googleClientId: 'cid', lichess: true });
    const p = randomUUID();
    expect((await post('/api/players/name', { playerId: p, name: 'Http Hero' })).status).toBe(200);
    expect((await post('/api/players/name', { playerId: randomUUID(), name: 'http hero' })).status).toBe(409);
    expect((await post('/api/players/name', { playerId: p, name: 'admin' })).status).toBe(400);
    expect((await post('/api/players/name', { playerId: 'nope', name: 'Valid' })).status).toBe(400);
    expect(await (await app().request(`/api/players/me?playerId=${p}`)).json()).toMatchObject({ name: 'Http Hero' });

    const g = await post('/api/auth/google', { playerId: p, credential: 'google:http-user-000000000' });
    expect(g.status).toBe(200);
    expect(await g.json()).toMatchObject({ playerId: p, switched: false, account: { google: true } });
    expect((await post('/api/auth/google', { playerId: p, credential: 'bad-credential-000000000000' })).status).toBe(403);
    expect((await post('/api/auth/google', { playerId: p, credential: 'short' })).status).toBe(400);

    const l = await post('/api/auth/lichess', { playerId: p, code: 'httpfan', codeVerifier: 'a'.repeat(43), redirectUri: 'https://brainrot-chess.vercel.app/' });
    expect(l.status).toBe(200);
    expect((await post('/api/auth/lichess', { playerId: p, code: 'x', codeVerifier: 'short', redirectUri: 'https://x.y/' })).status).toBe(400);
  });

  it('has no account routes when accounts are not wired', async () => {
    expect((await createApp(daily).request('/api/auth/config')).status).toBe(404);
  });
});
