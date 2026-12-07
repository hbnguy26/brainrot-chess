import { type GameState, type Move, type Rules, legalMoves, makeMove, newGame } from './chess';

export interface MoveRecord {
  from: number;
  to: number;
}

export class IllegalMoveError extends Error {
  constructor(public ply: number, public move: MoveRecord) {
    super(`Illegal move at ply ${ply}: ${move.from}->${move.to}`);
  }
}

export function findMove(state: GameState, from: number, to: number): Move | null {
  return legalMoves(state, from).find((m) => m.to === to) ?? null;
}

/**
 * Rebuild a game from its move log (the source of truth in the database).
 * Throws IllegalMoveError if any move is not legal at that point.
 */
export function replay(rules: Rules, moves: MoveRecord[]): GameState {
  let state = newGame(rules);
  moves.forEach((m, i) => {
    const move = findMove(state, m.from, m.to);
    if (!move) throw new IllegalMoveError(i + 1, m);
    state = makeMove(state, move);
  });
  return state;
}
