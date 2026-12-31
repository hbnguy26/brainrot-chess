// Database schema. See docs/database-plan.md for the reasoning behind each table.
import { sql } from 'drizzle-orm';
import {
  boolean, char, check, date, index, integer, pgEnum, pgTable, primaryKey, real, smallint, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const rulesetCode = (name: string) => char(name, { length: 6 });

export const gameMode = pgEnum('game_mode', ['daily', 'online', 'bot']);
export const gameResult = pgEnum('game_result', ['white', 'black', 'draw']);

/** Anonymous players: the id is generated in the browser. No personal data. */
export const players = pgTable('players', {
  id: uuid('id').primaryKey(),
  /** Chosen by the player for the leaderboards (rules in apps/server/src/names.ts). Null = shown as anon-xxxx. */
  displayName: text('display_name'),
  /**
   * Sign-in: only the provider's account id is kept (Google's "sub", Lichess's user id), so a player can
   * come back on another device. No email, picture or tokens are stored, and there is no sessions table.
   */
  googleSub: text('google_sub'),
  lichessId: text('lichess_id'),
  /** The owner's and test browsers: left out of usage statistics (npm run stats). */
  excludedFromStats: boolean('excluded_from_stats').notNull().default(false),
  /** All-time Daily rating (Glicko-1, apps/server/src/rating.ts). Null until the first finished ranked game. */
  rating: real('rating'),
  ratingRd: real('rating_rd'),
  /** Finished ranked Daily games, and the day of the last one (RD grows back while away). */
  ratedDays: smallint('rated_days').notNull().default(0),
  ratedDay: date('rated_day', { mode: 'string' }),
  createdAt: createdAt(),
}, (t) => [
  // Partial indexes: anonymous players (nulls) take no index space.
  uniqueIndex('players_google_sub_idx').on(t.googleSub).where(sql`${t.googleSub} is not null`),
  uniqueIndex('players_lichess_id_idx').on(t.lichessId).where(sql`${t.lichessId} is not null`),
  // Names are unique ignoring case, so nobody can pose as "Magnus" next to "magnus".
  uniqueIndex('players_display_name_idx').on(sql`lower(${t.displayName})`).where(sql`${t.displayName} is not null`),
]);

export const rulesets = pgTable(
  'rulesets',
  {
    code: rulesetCode('code').primaryKey(),
    isBroken: boolean('is_broken'),
    firstPlayedBy: uuid('first_played_by').references(() => players.id),
    firstPlayedAt: timestamp('first_played_at', { withTimezone: true }),
  },
  (t) => [check('rulesets_code_format', sql`${t.code} ~ '^[pnbrqk]{6}$'`)],
);

export const dailyChallenges = pgTable('daily_challenges', {
  day: date('day', { mode: 'string' }).primaryKey(),
  number: integer('number').notNull().unique(),
  rulesetCode: rulesetCode('ruleset_code').notNull().references(() => rulesets.code),
  botLevel: smallint('bot_level').notNull().default(1),
  /** The day's own Glicko rating: hard days drift up as players lose to them, easy days drift down. */
  rating: real('rating').notNull().default(1500),
  ratingRd: real('rating_rd').notNull().default(350),
  createdAt: createdAt(),
});

export const games = pgTable(
  'games',
  {
    id: uuid('id').primaryKey(),
    mode: gameMode('mode').notNull(),
    rulesetCode: rulesetCode('ruleset_code').notNull().references(() => rulesets.code),
    whitePlayerId: uuid('white_player_id').references(() => players.id),
    blackPlayerId: uuid('black_player_id').references(() => players.id),
    result: gameResult('result'),
    endReason: text('end_reason'),
    plyCount: smallint('ply_count').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('games_ruleset_idx').on(t.rulesetCode),
    // A game is finished exactly when it has a result.
    check('games_result_finished', sql`(${t.result} is null) = (${t.finishedAt} is null)`),
  ],
);

/** Append-only event log: the source of truth for every game. */
export const moves = pgTable(
  'moves',
  {
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    ply: smallint('ply').notNull(),
    fromSq: smallint('from_sq').notNull(),
    toSq: smallint('to_sq').notNull(),
    /** Only set when Chaos mode changed the rules after this move. */
    rulesAfter: rulesetCode('rules_after'),
    createdAt: createdAt(),
  },
  (t) => [
    // Two requests trying to write the same ply cannot both succeed.
    primaryKey({ columns: [t.gameId, t.ply] }),
    check('moves_ply_positive', sql`${t.ply} >= 1`),
    check('moves_squares_on_board', sql`${t.fromSq} between 0 and 63 and ${t.toSq} between 0 and 63`),
  ],
);

/**
 * One row per player per day, created when the player STARTS today's challenge.
 * The primary key is what enforces "one attempt per day".
 */
export const dailyEntries = pgTable(
  'daily_entries',
  {
    day: date('day', { mode: 'string' }).notNull().references(() => dailyChallenges.day),
    playerId: uuid('player_id').notNull().references(() => players.id),
    gameId: uuid('game_id').notNull().unique().references(() => games.id),
    won: boolean('won'),
    plyCount: smallint('ply_count'),
    score: integer('score'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.playerId] }),
    index('daily_entries_day_score_idx').on(t.day, t.score),
    index('daily_entries_player_day_idx').on(t.playerId, t.day),
  ],
);

/** Most attempts (1 ranked + practice resets) one player can make on one day. */
export const MAX_DAILY_ATTEMPTS = 20;

/**
 * Every game a player starts on a day's challenge, in order. Attempt 1 is the ranked one
 * (the same game as daily_entries.game_id); later attempts come from "Reset the game" and are
 * practice only. The latest attempt is the game a refresh resumes.
 */
export const dailyAttempts = pgTable(
  'daily_attempts',
  {
    day: date('day', { mode: 'string' }).notNull().references(() => dailyChallenges.day),
    playerId: uuid('player_id').notNull().references(() => players.id),
    attempt: smallint('attempt').notNull(),
    gameId: uuid('game_id').notNull().unique().references(() => games.id),
    createdAt: createdAt(),
  },
  (t) => [
    // Two resets of the same game cannot both create the next attempt.
    primaryKey({ columns: [t.day, t.playerId, t.attempt] }),
    check('daily_attempts_range', sql`${t.attempt} between 1 and ${sql.raw(String(MAX_DAILY_ATTEMPTS))}`),
  ],
);

/** Read model, refreshed by the stats job / on read with a TTL. */
export const dailyStats = pgTable('daily_stats', {
  day: date('day', { mode: 'string' }).primaryKey().references(() => dailyChallenges.day),
  games: integer('games').notNull(),
  finished: integer('finished').notNull(),
  wins: integer('wins').notNull(),
  winRateLow: real('win_rate_low'),
  winRateHigh: real('win_rate_high'),
  avgPlies: real('avg_plies'),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Most characters one feedback message may hold. */
export const FEEDBACK_MAX_LENGTH = 2000;

/** Player feedback from the in-app form. Free text only: no player id, no contact details. */
export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    message: text('message').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('feedback_created_at_idx').on(t.createdAt),
    check('feedback_message_length', sql`char_length(${t.message}) between 1 and ${sql.raw(String(FEEDBACK_MAX_LENGTH))}`),
  ],
);

/**
 * Games played in the browser (two players, or against a bot), reported anonymously for usage
 * statistics. One row per game, updated if the game goes on. The server replayed every move and
 * computed the result itself, so a row is always a legal game. Daily Challenge games live in `games`.
 */
export const playedGames = pgTable(
  'played_games',
  {
    /** generated in the browser, one per game */
    id: uuid('id').primaryKey(),
    playerId: uuid('player_id').notNull().references(() => players.id),
    mode: text('mode').notNull(),
    /** bot level ('easy' | 'medium' | 'hard' | 'expert' | 'ai1'); null for two players */
    opponent: text('opponent'),
    /** rules at the start (Chaos mode changes them later; see `replay`) */
    rulesCode: rulesetCode('rules_code').notNull(),
    chaos: boolean('chaos').notNull(),
    plies: smallint('plies').notNull(),
    /** set once the game is over (as replayed by the server) */
    result: gameResult('result'),
    endReason: text('end_reason'),
    /** the whole game: "v1;<rules>;<from>-<to>,...;<ply>=<rules>,..." (same as the in-app replay code) */
    replay: text('replay').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('played_games_player_idx').on(t.playerId, t.startedAt),
    index('played_games_started_idx').on(t.startedAt),
    check('played_games_mode', sql`${t.mode} in ('pvp', 'bot')`),
    check('played_games_opponent', sql`(${t.mode} = 'pvp') = (${t.opponent} is null)`),
    check('played_games_result_finished', sql`(${t.result} is null) = (${t.finishedAt} is null)`),
  ],
);
