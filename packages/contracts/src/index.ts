// API contract shared by apps/server (validates requests) and apps/web (types responses).
// Change a shape here and both sides fail to compile until they agree.
import { z } from 'zod';

export const API_VERSION = 1;

const square = z.number().int().min(0).max(63);
const playerId = z.uuid();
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
