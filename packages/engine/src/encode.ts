import { type GameState, type Move, type PieceType, fileOf, rankOf, square } from './chess';

// ---------------------------------------------------------------------------
// Level 3 input: the position AND the ruleset as 19 planes of 8x8.
//
// The board is always seen from the side to move ("canonical"): if Black is to
// move, ranks are flipped and colours swapped, so the network only ever has to
// learn to play "up the board". Pawn movement flips with it, so it stays correct.
//
//   planes  0-5   my pieces, by identity      p n b r q k
//   planes  6-11  their pieces, by identity   p n b r q k
//   planes 12-17  HOW the piece on this square moves (its ruleset movement),
//                 any colour                  p n b r q k
//   plane  18     piece has not moved yet (pawn-style movement may double-step)
//
// Planes 12-17 are the "rules on each square" choice: the network sees, right
// where a piece stands, how that piece moves today. That is what lets one
// network play rulesets it was never trained on.
// ---------------------------------------------------------------------------

export const PLANES = 19;
export const PLANE_SIZE = 64;
export const INPUT_SIZE = PLANES * PLANE_SIZE; // 1216
/** Policy output: one logit per (from, to) pair in canonical coordinates. */
export const POLICY_SIZE = 64 * 64; // 4096

const IDX: Record<PieceType, number> = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };

/** Square as seen from the side to move. Its own inverse. */
export const canonicalSquare = (s: number, blackToMove: boolean) =>
  blackToMove ? square(fileOf(s), 7 - rankOf(s)) : s;

/** Fill `out` (length INPUT_SIZE, zeroed by this function) with 0/1 planes. */
export function encodeState(state: GameState, out: Float32Array = new Float32Array(INPUT_SIZE)): Float32Array {
  out.fill(0);
  const flip = state.turn === 'b';
  for (let s = 0; s < 64; s++) {
    const p = state.board[s];
    if (!p) continue;
    const c = canonicalSquare(s, flip);
    const mine = p.color === state.turn;
    out[(mine ? IDX[p.type] : 6 + IDX[p.type]) * 64 + c] = 1;
    out[(12 + IDX[state.rules[p.type]]) * 64 + c] = 1;
    if (!p.moved) out[18 * 64 + c] = 1;
  }
  return out;
}

/** Index of a move in the policy vector, in canonical coordinates. */
export function moveIndex(move: Pick<Move, 'from' | 'to'>, blackToMove: boolean): number {
  return canonicalSquare(move.from, blackToMove) * 64 + canonicalSquare(move.to, blackToMove);
}

/** Pack 0/1 planes into bits (1216 -> 152 bytes) for compact training files. */
export function packBits(planes: ArrayLike<number>, out = new Uint8Array(INPUT_SIZE / 8)) {
  out.fill(0);
  for (let i = 0; i < INPUT_SIZE; i++) if (planes[i]) out[i >> 3] |= 1 << (i & 7);
  return out;
}
