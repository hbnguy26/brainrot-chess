// API contract shared by apps/server (validates requests) and apps/web (types responses).
// Change a shape here and both sides fail to compile until they agree.
import { z } from 'zod';

export const API_VERSION = 1;

const square = z.number().int().min(0).max(63);
const playerId = z.uuid();
const rulesCode = z.string().regex(/^[pnbrqk]{6}$/);
export const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/* ----------------------------------------------------------- requests */

export const StartDailyRequest = z.object({ playerId });
export type StartDailyRequest = z.infer<typeof StartDailyRequest>;

export const DailyMoveRequest = z.object({ playerId, from: square, to: square });
export type DailyMoveRequest = z.infer<typeof DailyMoveRequest>;

export const PlayerQuery = z.object({ playerId });

/** Give up the current game and start today's rules again. gameId = the game being reset (idempotency). */
export const ResetDailyRequest = z.object({ playerId, gameId: z.uuid() });
export type ResetDailyRequest = z.infer<typeof ResetDailyRequest>;

/** A player's message from the in-app feedback form. Keep the limit in step with FEEDBACK_MAX_LENGTH in @brainrot/db. */
export const FeedbackRequest = z.object({ message: z.string().trim().min(1).max(2000) });
export type FeedbackRequest = z.infer<typeof FeedbackRequest>;

/** Most plies a reported game may hold (a real game ends long before: 50 quiet moves is a draw). */
export const MAX_REPORT_PLIES = 1000;
/** Chaos mode re-rolls the rules after every 6th ply (3 full moves). Keep in step with apps/web. */
export const CHAOS_EVERY = 6;

/**
 * Anonymous record of a game played in the browser (two players, or against a bot), for usage
 * statistics. Sent when the game ends or the player leaves it; sent again with the same gameId if
 * the game goes on. The server replays the moves itself and works out the result: the client's
 * word is never taken for it.
 */
export const GameReportRequest = z
  .object({
    playerId,
    gameId: z.uuid(),
    mode: z.enum(['pvp', 'bot']),
    /** the bot level for mode 'bot'; null for two players */
    opponent: z.enum(['easy', 'medium', 'hard', 'expert', 'ai1']).nullable(),
    rules: rulesCode,
    chaos: z.boolean(),
    moves: z.array(z.tuple([square, square])).max(MAX_REPORT_PLIES),
    /** Chaos mode only: the rules in force after the given ply. */
    changes: z.array(z.object({ ply: z.number().int().min(1), rules: rulesCode })).max(MAX_REPORT_PLIES / CHAOS_EVERY),
  })
  .refine((r) => (r.mode === 'pvp') === (r.opponent === null), { message: 'opponent is set exactly for bot games' });
export type GameReportRequest = z.infer<typeof GameReportRequest>;

/* ---------------------------------------------------------- responses */

export type GameResult = 'white' | 'black' | 'draw';

export interface MoveDTO {
  from: number;
  to: number;
}

export interface DailyChallengeDTO {
  day: string;
  number: number;
  /** 6-char ruleset code, see encodeRules in @brainrot/engine */
  rules: string;
}

export interface FinishedDTO {
  result: GameResult;
  /** checkmate, stalemate, …, or "reset" when the player gave up the game with Reset. */
  endReason: string;
  score: number;
}

export interface DailyGameDTO {
  gameId: string;
  challenge: DailyChallengeDTO;
  moves: MoveDTO[];
  finished: FinishedDTO | null;
  /** 1 = today's first game, the only one that counts. 2+ = practice after a reset. */
  attempt: number;
  ranked: boolean;
}

export interface DailyMoveResponse {
  /** Black's reply, or null if the game ended on White's move. */
  botMove: MoveDTO | null;
  plyCount: number;
  finished: FinishedDTO | null;
  /** Set when this move ended today's ranked game: the all-time rating before and after it. */
  rating?: RatingChangeDTO | null;
}

export interface RatingChangeDTO {
  before: number | null;
  after: number;
  provisional: boolean;
}

/** All-time Daily rating (Glicko). Sorted by rating minus twice its uncertainty. */
export interface RatingRowDTO {
  rank: number;
  name: string;
  rating: number;
  /** Few games or a long break: the rating is still uncertain, shown as "1540?". */
  provisional: boolean;
  /** Finished ranked Daily games. */
  days: number;
}

export interface RatingsDTO {
  top: RatingRowDTO[];
  /** The asking player's row, if they have a rating (also when outside the top). */
  me: RatingRowDTO | null;
  /** Players with a rating. */
  total: number;
}

export interface MyDailyDTO {
  challenge: DailyChallengeDTO;
  played: boolean;
  finished: FinishedDTO | null;
  plyCount: number | null;
  /** 1-based rank among finished entries today, null if not finished. */
  rank: number | null;
  total: number;
  /** "Top 23%": rank / total as a percentage, rounded up. */
  topPercent: number | null;
  streak: number;
  /** Games started today, including practice resets. */
  attempts: number;
}

export interface DailyStatsDTO {
  day: string;
  games: number;
  finished: number;
  wins: number;
  /** Wilson 95% interval for the human win rate, null if no finished games. */
  winRate: { low: number; high: number } | null;
  avgPlies: number | null;
  computedAt: string;
}

export interface LeaderboardRowDTO {
  rank: number;
  name: string;
  result: GameResult;
  plies: number;
}

export interface LeaderboardDTO {
  challenge: DailyChallengeDTO;
  top: LeaderboardRowDTO[];
  stats: DailyStatsDTO;
}

export type ErrorCode =
  | 'bad_request' | 'not_found' | 'forbidden' | 'conflict' | 'illegal_move' | 'rate_limited' | 'internal';

export interface ErrorDTO {
  error: ErrorCode;
  message: string;
}
