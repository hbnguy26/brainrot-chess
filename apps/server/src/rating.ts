// All-time Daily rating: Glicko-1, the way chess sites rate puzzles.
// Each day's challenge is an "opponent" with its own rating. Everyone plays the same position against
// the same bot, so beating a day most players lose to is worth more than beating an easy one.
// A player's rating is two numbers (rating, rd), and so is a day's: no rating history is stored,
// and `rebuildRatings` can recompute everything from daily_entries if the formula ever changes.

export const START_RATING = 1500;
export const START_RD = 350;
/** Lowest uncertainty: ratings keep moving a little, so a player can always climb. */
export const MIN_RD = 50;
/** RD grows back with inactivity: about one year without playing takes 50 back to 350. */
export const RD_GROWTH_PER_DAY_SQ = (START_RD ** 2 - MIN_RD ** 2) / 365;
/** Above this RD the rating is shown as provisional ("1540?"), as on Lichess. */
export const PROVISIONAL_RD = 110;

const Q = Math.LN10 / 400;
const g = (rd: number) => 1 / Math.sqrt(1 + (3 * Q * Q * rd * rd) / (Math.PI * Math.PI));

export interface Rating { rating: number; rd: number }

/**
 * How well a ranked game went, from 0 to 1. A win is always worth more than a draw (0.5), and a
 * quicker win more than a slow one: 1 for an instant win, down to 0.6 at 200 plies (100 moves) or more.
 */
export function performance(result: 'white' | 'black' | 'draw', plies: number): number {
  if (result === 'black') return 0;
  if (result === 'draw') return 0.5;
  return 1 - (0.4 * Math.min(Math.max(plies, 0), 200)) / 200;
}

/** Uncertainty after `days` without a rated game. */
export function rdAfter(rd: number, days: number): number {
  return Math.min(START_RD, Math.sqrt(rd * rd + RD_GROWTH_PER_DAY_SQ * Math.max(0, days)));
}

/** One Glicko-1 rating period with a single game. `score` is in [0, 1]. */
export function update(me: Rating, opp: Rating, score: number): Rating {
  const go = g(opp.rd);
  const e = 1 / (1 + 10 ** ((-go * (me.rating - opp.rating)) / 400));
  const d2 = 1 / (Q * Q * go * go * e * (1 - e));
  const denom = 1 / (me.rd * me.rd) + 1 / d2;
  return {
    rating: me.rating + (Q / denom) * go * (score - e),
    rd: Math.max(MIN_RD, Math.sqrt(1 / denom)),
  };
}

/** Rate one finished ranked game: the player and the day move in opposite directions. */
export function rateGame(player: Rating, day: Rating, score: number): { player: Rating; day: Rating } {
  return { player: update(player, day, score), day: update(day, player, 1 - score) };
}

/** What the all-time board sorts by: a few lucky days with a high RD don't put anyone on top. */
export const conservative = (r: Rating) => r.rating - 2 * r.rd;
