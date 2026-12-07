import { type GameState, type Move, type PieceType, getStatus, inCheck, isAttacked, legalMoves, makeMove } from './chess';
import type { Rng } from './rng';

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
