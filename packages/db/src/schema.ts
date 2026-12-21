// Database schema. See docs/database-plan.md for the reasoning behind each table.
import { sql } from 'drizzle-orm';
import {
  boolean, char, check, date, index, integer, pgEnum, pgTable, primaryKey, real, smallint, text, timestamp, uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const rulesetCode = (name: string) => char(name, { length: 6 });

export const gameMode = pgEnum('game_mode', ['daily', 'online', 'bot']);
export const gameResult = pgEnum('game_result', ['white', 'black', 'draw']);

/** Anonymous players: the id is generated in the browser. No personal data. */
export const players = pgTable('players', {
  id: uuid('id').primaryKey(),
  displayName: text('display_name'),
  createdAt: createdAt(),
});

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
