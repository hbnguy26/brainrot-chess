// Daily Challenge domain logic. It talks to the database through Drizzle only,
// gets "now" injected (so tests can time travel), and knows nothing about HTTP.
import { randomUUID } from 'node:crypto';
import type {
  DailyChallengeDTO, DailyGameDTO, DailyMoveRequest, DailyMoveResponse, DailyStatsDTO, FinishedDTO, LeaderboardDTO,
  BadgesDTO, LeaderboardRowDTO, MyDailyDTO, RatingChangeDTO, RatingRowDTO, RatingsDTO, ResetDailyRequest,
} from '@brainrot/contracts';
import {
  type Db, MAX_DAILY_ATTEMPTS, dailyAttempts, dailyChallenges, dailyEntries, dailyStats, games, moves, players, rulesets,
} from '@brainrot/db';
import {
  dailyScore, decodeRules, encodeRules, findMove, getStatus, hashString, makeMove, pickBotMove, randomDailyRules,
  replay, resultOf, seededRng,
} from '@brainrot/engine';
import { and, asc, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import type { DailyConfig } from './config';
import { addDays, dayFor, dayNumber, daysBetween } from './day';
import { DomainError, isUniqueViolation } from './errors';
import {
  PROVISIONAL_RD, RD_GROWTH_PER_DAY_SQ, START_RATING, START_RD, performance, rateGame, rdAfter,
} from './rating';
import { wilson } from './stats';

export interface DailyServiceDeps {
  db: Db;
  config: DailyConfig;
  now?: () => Date;
}

export type DailyService = ReturnType<typeof createDailyService>;

/** Public, non-reversible nickname for anonymous players (never leak the id itself). */
export const anonName = (playerId: string) => `anon-${hashString(playerId).toString(36).padStart(4, '0').slice(0, 4)}`;

export function createDailyService({ db, config, now = () => new Date() }: DailyServiceDeps) {
  const today = () => dayFor(now(), config.timeZone);

  /** Make sure challenges exist for `from` and the next days. Safe to run any number of times. */
  async function ensureUpcoming(from = today()) {
    const days = Array.from({ length: config.daysAhead }, (_, i) => addDays(from, i));
    // Seeded by the date, so every run (and every server) picks the same ruleset for a day.
    const rows = days.map((day) => ({
      day,
      number: dayNumber(day, config.epoch),
      rulesetCode: encodeRules(randomDailyRules(seededRng(`daily:${day}`))),
    }));
    await db.insert(rulesets).values(rows.map((r) => ({ code: r.rulesetCode }))).onConflictDoNothing();
    await db.insert(dailyChallenges).values(rows).onConflictDoNothing();
    return rows;
  }

  async function getChallenge(day: string, createIfMissing: boolean): Promise<DailyChallengeDTO> {
    const find = () => db.select().from(dailyChallenges).where(eq(dailyChallenges.day, day));
    let [row] = await find();
    if (!row && createIfMissing) {
      // Self-healing: if the scheduled job never ran, the first visitor creates the challenges.
      await ensureUpcoming(day);
      [row] = await find();
    }
    if (!row) throw new DomainError('not_found', `No challenge for ${day}`);
    return { day: row.day, number: row.number, rules: row.rulesetCode };
  }

  const todayChallenge = () => getChallenge(today(), true);

  /** Result of a finished game, ranked or practice. The score uses the same formula as the leaderboard. */
  async function finishedOf(gameId: string): Promise<FinishedDTO | null> {
    const [row] = await db
      .select({ result: games.result, endReason: games.endReason, plyCount: games.plyCount })
      .from(games)
      .where(eq(games.id, gameId));
    if (!row?.result) return null;
    return { result: row.result, endReason: row.endReason ?? '', score: dailyScore(row.result, row.plyCount) };
  }

  async function loadGame(gameId: string, challenge: DailyChallengeDTO, attempt: number): Promise<DailyGameDTO> {
    const log = await db
      .select({ from: moves.fromSq, to: moves.toSq })
      .from(moves)
      .where(eq(moves.gameId, gameId))
      .orderBy(asc(moves.ply));
    return { gameId, challenge, moves: log, finished: await finishedOf(gameId), attempt, ranked: attempt === 1 };
  }

  type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

  /** The player's most recent attempt today: the game a refresh resumes. */
  async function latestAttempt(q: Db | Tx, day: string, playerId: string, lock = false) {
    const query = q
      .select({ attempt: dailyAttempts.attempt, gameId: dailyAttempts.gameId })
      .from(dailyAttempts)
      .where(and(eq(dailyAttempts.day, day), eq(dailyAttempts.playerId, playerId)))
      .orderBy(desc(dailyAttempts.attempt))
      .limit(1);
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  /**
   * Rate a finished ranked game (Glicko-1, see rating.ts). Locks the day before the player, always in
   * that order, so two players finishing the same day queue up instead of deadlocking.
   */
  async function rateFinished(
    tx: Tx, day: string, playerId: string, result: 'white' | 'black' | 'draw', plies: number,
  ): Promise<RatingChangeDTO> {
    const [d] = await tx.select({ rating: dailyChallenges.rating, rd: dailyChallenges.ratingRd })
      .from(dailyChallenges).where(eq(dailyChallenges.day, day)).for('update');
    const [p] = await tx.select({ rating: players.rating, rd: players.ratingRd, days: players.ratedDays, last: players.ratedDay })
      .from(players).where(eq(players.id, playerId)).for('update');
    const away = p.last ? daysBetween(p.last, day) : 0;
    const before = p.rating === null || p.rd === null
      ? { rating: START_RATING, rd: START_RD }
      : { rating: p.rating, rd: rdAfter(p.rd, away) };
    const next = rateGame(before, d, performance(result, plies));
    // A ranked game just ended: today's cached numbers (games, wins) are stale. The next read recomputes them.
    await tx.delete(dailyStats).where(eq(dailyStats.day, day));
    await tx.update(dailyChallenges).set({ rating: next.day.rating, ratingRd: next.day.rd }).where(eq(dailyChallenges.day, day));
    await tx.update(players)
      .set({ rating: next.player.rating, ratingRd: next.player.rd, ratedDays: p.days + 1, ratedDay: day })
      .where(eq(players.id, playerId));
    return {
      before: p.rating === null ? null : Math.round(p.rating),
      after: Math.round(next.player.rating),
      provisional: next.player.rd > PROVISIONAL_RD,
    };
  }

  async function newGame(tx: Tx, challenge: DailyChallengeDTO, playerId: string, attempt: number) {
    const id = randomUUID();
    await tx.insert(games).values({ id, mode: 'daily', rulesetCode: challenge.rules, whitePlayerId: playerId });
    // (day, player_id, attempt) primary key: a raced duplicate fails here instead of making two games.
    await tx.insert(dailyAttempts).values({ day: challenge.day, playerId, attempt, gameId: id });
    return id;
  }

  /**
   * Start today's challenge, or return the latest game already started today (with its moves)
   * so a refresh resumes the same game instead of granting a retry.
   */
  async function start(playerId: string): Promise<DailyGameDTO> {
    const challenge = await todayChallenge();
    const attempt = async () => {
      const current = await db.transaction(async (tx) => {
        await tx.insert(players).values({ id: playerId }).onConflictDoNothing();
        const latest = await latestAttempt(tx, challenge.day, playerId);
        if (latest) return latest;
        const gameId = await newGame(tx, challenge, playerId, 1);
        // The (day, player_id) primary key makes a second ranked entry for today impossible.
        await tx.insert(dailyEntries).values({ day: challenge.day, playerId, gameId });
        await tx.delete(dailyStats).where(eq(dailyStats.day, challenge.day)); // "N played today" is stale now
        return { attempt: 1, gameId };
      });
      return loadGame(current.gameId, challenge, current.attempt);
    };
    try {
      return await attempt();
    } catch (e) {
      // Two starts raced (double click, two tabs): the loser re-reads the winner's game.
      if (isUniqueViolation(e)) return attempt();
      throw e;
    }
  }

  /**
   * "Reset the game": give up the current game and start today's rules again.
   * Only attempt 1 is ranked. Resetting it before it ends records it as a loss, so a reset can
   * never be used to escape a losing ranked game. Every later attempt is practice.
   * Idempotent on gameId: resetting a game that was already reset returns the newer game.
   */
  async function reset(req: ResetDailyRequest): Promise<DailyGameDTO> {
    const challenge = await todayChallenge();
    const run = async () => {
      const current = await db.transaction(async (tx) => {
        // Lock the latest attempt row: concurrent resets for this player run one after another.
        const latest = await latestAttempt(tx, challenge.day, req.playerId, true);
        if (!latest) throw new DomainError('not_found', "You haven't started today's challenge yet");
        if (latest.gameId !== req.gameId) return latest; // already reset (double click, other tab)
        if (latest.attempt >= MAX_DAILY_ATTEMPTS) {
          throw new DomainError('conflict', `That's ${MAX_DAILY_ATTEMPTS} games today. Come back tomorrow!`);
        }

        const [game] = await tx.select().from(games).where(eq(games.id, latest.gameId)).for('update');
        if (!game.result) {
          const finishedAt = now();
          await tx
            .update(games)
            .set({ result: 'black', endReason: 'reset', finishedAt })
            .where(eq(games.id, game.id));
          if (latest.attempt === 1) {
            await tx
              .update(dailyEntries)
              .set({ won: false, plyCount: game.plyCount, score: dailyScore('black', game.plyCount), finishedAt })
              .where(eq(dailyEntries.gameId, game.id));
            await rateFinished(tx, challenge.day, req.playerId, 'black', game.plyCount);
          }
        }
        const attempt = latest.attempt + 1;
        return { attempt, gameId: await newGame(tx, challenge, req.playerId, attempt) };
      });
      return loadGame(current.gameId, challenge, current.attempt);
    };
    try {
      return await run();
    } catch (e) {
      // Lost a race to another reset of the same game: return the game it created.
      if (isUniqueViolation(e)) return run();
      throw e;
    }
  }

  /**
   * The server is the referee: it checks the human move against the move log,
   * plays the bot's reply with a seeded rng, and stores both in one transaction.
   */
  async function move(gameId: string, req: DailyMoveRequest): Promise<DailyMoveResponse> {
    try {
      return await db.transaction(async (tx) => {
        // Row lock: concurrent requests for the same game wait here and then see the new state.
        const [game] = await tx.select().from(games).where(eq(games.id, gameId)).for('update');
        if (!game || game.mode !== 'daily') throw new DomainError('not_found', 'Game not found');
        if (game.whitePlayerId !== req.playerId) throw new DomainError('forbidden', 'Not your game');
        if (game.result) throw new DomainError('conflict', 'This game is already over');

        const log = await tx
          .select({ from: moves.fromSq, to: moves.toSq })
          .from(moves)
          .where(eq(moves.gameId, gameId))
          .orderBy(asc(moves.ply));
        let state = replay(decodeRules(game.rulesetCode)!, log);
        if (state.turn !== 'w') throw new DomainError('conflict', 'Not your turn');

        const human = findMove(state, req.from, req.to);
        if (!human) throw new DomainError('illegal_move', 'That move is not legal in this position');
        state = makeMove(state, human);
        const newMoves = [{ gameId, ply: log.length + 1, fromSq: req.from, toSq: req.to }];

        let status = getStatus(state);
        let botMove: DailyMoveResponse['botMove'] = null;
        if (status.kind === 'playing') {
          const ply = log.length + 2;
          const bot = pickBotMove(state, seededRng(`${gameId}:${ply}`))!;
          state = makeMove(state, bot);
          botMove = { from: bot.from, to: bot.to };
          newMoves.push({ gameId, ply, fromSq: bot.from, toSq: bot.to });
          status = getStatus(state);
        }
        await tx.insert(moves).values(newMoves);

        const plyCount = log.length + newMoves.length;
        const end = resultOf(status);
        if (!end) {
          await tx.update(games).set({ plyCount }).where(eq(games.id, gameId));
          return { botMove, plyCount, finished: null };
        }
        const score = dailyScore(end.result, plyCount);
        const finishedAt = now();
        await tx
          .update(games)
          .set({ plyCount, result: end.result, endReason: end.endReason, finishedAt })
          .where(eq(games.id, gameId));
        // Only attempt 1 has an entry, so practice games update nothing here and are never rated.
        const [entry] = await tx
          .update(dailyEntries)
          .set({ won: end.result === 'white', plyCount, score, finishedAt })
          .where(eq(dailyEntries.gameId, gameId))
          .returning({ day: dailyEntries.day, playerId: dailyEntries.playerId });
        const rating = entry ? await rateFinished(tx, entry.day, entry.playerId, end.result, plyCount) : null;
        return { botMove, plyCount, finished: { ...end, score }, rating };
      });
    } catch (e) {
      // Backstop: the (game_id, ply) primary key rejected a duplicate write.
      if (isUniqueViolation(e)) throw new DomainError('conflict', 'That move was already made. Refresh the game.');
      throw e;
    }
  }

  /** Consecutive days with a finished challenge, ending today or yesterday ("gaps and islands"). */
  async function streakFor(playerId: string, day: string): Promise<number> {
    const res = await db.execute(sql`
      with d as (
        select day from daily_entries
        where player_id = ${playerId} and finished_at is not null and day <= ${day}::date
      ),
      islands as (
        select day, day - (row_number() over (order by day))::int as island from d
      )
      select count(*)::int as streak, max(day)::text as last_day
      from islands group by island order by max(day) desc limit 1
    `);
    const rows = ((res as { rows?: unknown[] }).rows ?? res) as { streak: number; last_day: string }[];
    const last = rows[0];
    if (!last) return 0;
    return last.last_day === day || last.last_day === addDays(day, -1) ? last.streak : 0;
  }

  /** Minimum streak worth a badge. */
  const STREAK_BADGE = 3;

  /**
   * Badges for the players on a board, worked out from data that is already stored (nothing is kept for
   * them): a streak of finished Dailies ending today or yesterday, the crown for yesterday's best winning
   * score, and a linked Lichess account. Three queries for the whole board, not three per row.
   */
  async function badgesFor(ids: string[]): Promise<Map<string, BadgesDTO>> {
    const out = new Map<string, BadgesDTO>();
    if (ids.length === 0) return out;
    const day = today();
    const yesterday = addDays(day, -1);
    const list = sql.join([...new Set(ids)].map((id) => sql`${id}::uuid`), sql`, `);
    const rows = async <T>(q: ReturnType<typeof sql>) => {
      const res = await db.execute(q);
      return ((res as { rows?: unknown[] }).rows ?? res) as T[];
    };
    const add = (id: string, b: BadgesDTO) => out.set(id, { ...out.get(id), ...b });

    const streaks = await rows<{ player_id: string; n: number; last_day: string }>(sql`
      with d as (
        select player_id, day from daily_entries
         where player_id in (${list}) and finished_at is not null and day <= ${day}::date
      ),
      islands as (
        select player_id, day, day - (row_number() over (partition by player_id order by day))::int as island from d
      ),
      runs as (select player_id, count(*)::int as n, max(day) as last_day from islands group by player_id, island)
      select distinct on (player_id) player_id, n, last_day::text from runs order by player_id, last_day desc`);
    for (const r of streaks) {
      if (r.n >= STREAK_BADGE && (r.last_day === day || r.last_day === yesterday)) add(r.player_id, { streak: r.n });
    }

    const crowns = await rows<{ player_id: string }>(sql`
      select player_id from daily_entries
       where day = ${yesterday}::date and won and player_id in (${list})
         and score = (select max(score) from daily_entries where day = ${yesterday}::date and won)`);
    for (const r of crowns) add(r.player_id, { crown: true });

    const linked = await rows<{ id: string }>(sql`select id from players where id in (${list}) and lichess_id is not null`);
    for (const r of linked) add(r.id, { lichess: true });
    return out;
  }

  async function me(playerId: string): Promise<MyDailyDTO> {
    const challenge = await todayChallenge();
    const [entry] = await db
      .select({ gameId: dailyEntries.gameId, plyCount: dailyEntries.plyCount, score: dailyEntries.score })
      .from(dailyEntries)
      .where(and(eq(dailyEntries.day, challenge.day), eq(dailyEntries.playerId, playerId)));
    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(dailyEntries)
      .where(and(eq(dailyEntries.day, challenge.day), isNotNull(dailyEntries.score)));

    const [{ attempts }] = await db
      .select({ attempts: sql<number>`count(*)::int` })
      .from(dailyAttempts)
      .where(and(eq(dailyAttempts.day, challenge.day), eq(dailyAttempts.playerId, playerId)));

    let rank: number | null = null;
    if (entry?.score != null) {
      const [{ better }] = await db
        .select({ better: sql<number>`count(*)::int` })
        .from(dailyEntries)
        .where(and(eq(dailyEntries.day, challenge.day), gt(dailyEntries.score, entry.score)));
      rank = better + 1;
    }
    return {
      challenge,
      played: !!entry,
      finished: entry ? await finishedOf(entry.gameId) : null,
      plyCount: entry?.plyCount ?? null,
      rank,
      total,
      topPercent: rank && total ? Math.max(1, Math.ceil((rank / total) * 100)) : null,
      streak: await streakFor(playerId, challenge.day),
      attempts,
    };
  }

  async function computeStats(day: string): Promise<DailyStatsDTO> {
    const [agg] = await db
      .select({
        games: sql<number>`count(*)::int`,
        finished: sql<number>`count(${dailyEntries.score})::int`,
        wins: sql<number>`(count(*) filter (where ${dailyEntries.won}))::int`,
        avgPlies: sql<number | null>`(avg(${dailyEntries.plyCount}) filter (where ${dailyEntries.score} is not null))::float8`,
      })
      .from(dailyEntries)
      .where(eq(dailyEntries.day, day));
    const ci = wilson(agg.wins, agg.finished);
    const row = {
      day,
      games: agg.games,
      finished: agg.finished,
      wins: agg.wins,
      winRateLow: ci?.low ?? null,
      winRateHigh: ci?.high ?? null,
      avgPlies: agg.avgPlies,
      computedAt: now(),
    };
    await db.insert(dailyStats).values(row).onConflictDoUpdate({ target: dailyStats.day, set: row });
    return statsDTO(row);
  }

  /** Read model with a TTL: serve the cached row, recompute only when it is stale. */
  async function getStats(day: string): Promise<DailyStatsDTO> {
    const [row] = await db.select().from(dailyStats).where(eq(dailyStats.day, day));
    if (row && now().getTime() - row.computedAt.getTime() < config.statsTtlMs) return statsDTO(row);
    return computeStats(day);
  }

  async function leaderboard(day: string): Promise<LeaderboardDTO> {
    const challenge = await getChallenge(day, day === today());
    const rows = await db
      .select({
        playerId: dailyEntries.playerId,
        displayName: players.displayName,
        result: games.result,
        plies: dailyEntries.plyCount,
        score: dailyEntries.score,
      })
      .from(dailyEntries)
      .innerJoin(games, eq(games.id, dailyEntries.gameId))
      .innerJoin(players, eq(players.id, dailyEntries.playerId))
      .where(and(eq(dailyEntries.day, day), isNotNull(dailyEntries.score)))
      .orderBy(desc(dailyEntries.score), asc(dailyEntries.finishedAt))
      .limit(10);

    // Standard competition ranking: equal scores share a rank (1, 2, 2, 4).
    const top: LeaderboardRowDTO[] = [];
    const badges = await badgesFor(rows.map((r) => r.playerId));
    rows.forEach((r, i) => {
      const rank = i > 0 && r.score === rows[i - 1].score ? top[i - 1].rank : i + 1;
      top.push({
        rank, name: r.displayName ?? anonName(r.playerId), result: r.result!, plies: r.plies ?? 0,
        ...(badges.has(r.playerId) && { badges: badges.get(r.playerId) }),
      });
    });
    return { challenge, top, stats: await getStats(day) };
  }

  /**
   * All-time board. RD grows while a player is away, so it is worked out for today in SQL.
   * A full scan of rated players: fine for thousands; cache it like daily_stats if it ever gets slow.
   */
  async function ratings(playerId?: string, limit = 20): Promise<RatingsDTO> {
    const res = await db.execute(sql`
      with r as (
        select id, display_name, rating, rated_days,
               least(${START_RD}::float8, sqrt(rating_rd * rating_rd
                 + ${RD_GROWTH_PER_DAY_SQ}::float8 * greatest(0, ${today()}::date - rated_day))) as rd
          from players where rating is not null
      ),
      ranked as (
        select *, rank() over (order by round((rating - 2 * rd)::numeric, 1) desc) as pos, count(*) over () as total
          from r
      )
      select id, display_name, rating, rd, rated_days, pos::int, total::int from ranked
       where pos <= ${limit} or id = ${playerId ?? null}::uuid
       order by pos, rated_days desc, id`);
    type Row = { id: string; display_name: string | null; rating: number; rd: number; rated_days: number; pos: number; total: number };
    const rows = ((res as { rows?: unknown[] }).rows ?? res) as Row[];
    const badges = await badgesFor(rows.map((r) => r.id));
    const dto = (r: Row): RatingRowDTO => ({
      rank: r.pos,
      name: r.display_name ?? anonName(r.id),
      rating: Math.round(r.rating),
      provisional: r.rd > PROVISIONAL_RD,
      days: r.rated_days,
      ...(badges.has(r.id) && { badges: badges.get(r.id) }),
    });
    const mine = rows.find((r) => r.id === playerId);
    return {
      top: rows.filter((r) => r.pos <= limit).slice(0, limit).map(dto),
      me: mine ? dto(mine) : null,
      total: rows[0]?.total ?? 0,
    };
  }

  /** Recompute every rating from daily_entries, in the order games finished. For a formula change or a backfill. */
  async function rebuildRatings(): Promise<{ games: number; players: number }> {
    return db.transaction(async (tx) => {
      await tx.update(players).set({ rating: null, ratingRd: null, ratedDays: 0, ratedDay: null });
      await tx.update(dailyChallenges).set({ rating: START_RATING, ratingRd: START_RD });
      const done = await tx
        .select({ day: dailyEntries.day, playerId: dailyEntries.playerId, result: games.result, plies: games.plyCount })
        .from(dailyEntries)
        .innerJoin(games, eq(games.id, dailyEntries.gameId))
        .where(and(isNotNull(dailyEntries.finishedAt), isNotNull(games.result)))
        .orderBy(asc(dailyEntries.finishedAt), asc(dailyEntries.gameId));
      for (const g of done) await rateFinished(tx, g.day, g.playerId, g.result!, g.plies);
      return { games: done.length, players: new Set(done.map((g) => g.playerId)).size };
    });
  }

  return {
    today, todayChallenge, ensureUpcoming, start, reset, move, me, leaderboard, getStats, computeStats, streakFor,
    ratings, rebuildRatings, badgesFor,
  };
}

function statsDTO(row: {
  day: string; games: number; finished: number; wins: number; winRateLow: number | null; winRateHigh: number | null;
  avgPlies: number | null; computedAt: Date;
}): DailyStatsDTO {
  return {
    day: row.day,
    games: row.games,
    finished: row.finished,
    wins: row.wins,
    winRate: row.winRateLow === null || row.winRateHigh === null ? null : { low: row.winRateLow, high: row.winRateHigh },
    avgPlies: row.avgPlies,
    computedAt: row.computedAt.toISOString(),
  };
}
