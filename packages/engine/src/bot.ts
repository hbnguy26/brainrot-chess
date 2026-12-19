import { type GameState, type Move, type PieceType, getStatus, inCheck, isAttacked, legalMoves, makeMove } from './chess';
import type { Rng } from './rng';
import { DEFAULT_PARAMS, search } from './search';
import { TUNED_PARAMS } from './tuned-params';

// A piece is worth what it can DO, so value comes from its movement, not its name.
const MOVEMENT_VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 2 };

/**
 * Greedy 1-ply bot: grabs material, avoids hanging pieces, never misses mate-in-1.
 * Pass a seeded rng to make its choices reproducible (the server does).
 */
export function pickBotMove(state: GameState, rng: Rng = Math.random): Move | null {
  const moves = legalMoves(state);
  let best: Move | null = null;
  let bestScore = -Infinity;
  const value = (t: PieceType) => MOVEMENT_VALUE[state.rules[t]];

  for (const m of moves) {
    const next = makeMove(state, m);
    let score = rng() * 0.6;
    if (m.captured) score += value(m.captured.type);
    if (m.promotion) score += 8;
    const status = getStatus(next);
    if (status.kind === 'checkmate') score += 1000;
    if (status.kind === 'stalemate' || status.kind === 'draw') score -= 3;
    if (inCheck(next.board, next.turn, next.rules)) score += 0.3;
    if (isAttacked(next.board, m.to, next.turn, next.rules)) {
      score -= m.piece.type === 'k' ? 0 : value(m.piece.type) * 0.9;
    }
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'expert'];

export interface BotOptions {
  /** stop searching after this long (ms) even if the node budget isn't used up; for slow devices */
  timeLimitMs?: number;
}

/**
 * easy:   the greedy 1-ply bot above, and 1 move in 3 is random
 * medium: level 1 — alpha-beta 2 plies, piece values derived from the rules, hand-picked weights
 * hard:   level 2 — alpha-beta up to 3 plies with weights tuned by self-play on random rulesets
 * expert: alpha-beta up to 4 plies, 150,000 nodes (the depth-4 teacher: beats hard 80% in the arena)
 * (The neural "AI" level lives outside the engine: it needs a model file, see mcts.ts.)
 */
export function botMove(state: GameState, difficulty: Difficulty, rng: Rng = Math.random, opts: BotOptions = {}): Move | null {
  if (difficulty === 'easy') {
    const moves = legalMoves(state);
    if (moves.length && rng() < 1 / 3) return moves[Math.floor(rng() * moves.length)];
    return pickBotMove(state, rng);
  }
  if (difficulty === 'medium') return search(state, { depth: 2, params: DEFAULT_PARAMS, nodeBudget: 8_000, rng }).move;
  if (difficulty === 'hard') return search(state, { depth: 3, params: TUNED_PARAMS, nodeBudget: 30_000, rng }).move;
  const deadline = opts.timeLimitMs === undefined ? undefined : Date.now() + opts.timeLimitMs;
  return search(state, { depth: 4, params: TUNED_PARAMS, nodeBudget: 150_000, rng, deadline }).move;
}
