// Brainrot Chess engine.
// A piece keeps its *identity* (pawn, king, ...) but moves using whatever
// *movement* the ruleset assigns to that identity. Identity still matters for:
//   - the king (checkmate is about the piece that IS a king)
//   - promotion (a piece that IS a pawn becomes a queen on the last rank)

export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export interface Piece {
  type: PieceType;
  color: Color;
  moved: boolean;
}
/** 64 squares, index = rank * 8 + file. rank 0 = white's back rank. */
export type Board = (Piece | null)[];
/** identity -> movement it uses */
export type Rules = Record<PieceType, PieceType>;

export interface Move {
  from: number;
  to: number;
  piece: Piece;
  captured: Piece | null;
  promotion: boolean;
}

export interface GameState {
  board: Board;
  turn: Color;
  rules: Rules;
  halfmoveClock: number;
  lastMove: Move | null;
}

export type Status =
  | { kind: 'playing'; inCheck: boolean }
  | { kind: 'checkmate'; winner: Color }
  | { kind: 'stalemate' }
  | { kind: 'draw'; reason: string };

export const PIECE_TYPES: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k'];
export const CLASSIC_RULES: Rules = { p: 'p', n: 'n', b: 'b', r: 'r', q: 'q', k: 'k' };

export const square = (file: number, rank: number) => rank * 8 + file;
export const fileOf = (s: number) => s % 8;
export const rankOf = (s: number) => Math.floor(s / 8);
export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export function initialBoard(): Board {
  const board: Board = Array(64).fill(null);
  const back: PieceType[] = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (let f = 0; f < 8; f++) {
    board[square(f, 0)] = { type: back[f], color: 'w', moved: false };
    board[square(f, 1)] = { type: 'p', color: 'w', moved: false };
    board[square(f, 6)] = { type: 'p', color: 'b', moved: false };
    board[square(f, 7)] = { type: back[f], color: 'b', moved: false };
  }
  return board;
}

export function newGame(rules: Rules): GameState {
  return { board: initialBoard(), turn: 'w', rules: { ...rules }, halfmoveClock: 0, lastMove: null };
}

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const inBounds = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;

// Precomputed square tables: for every square, the squares a jump reaches and the squares
// along each ray, in the same order as the offset lists above. The search asks for these
// millions of times, so they are computed once instead of from coordinates on every call.
function jumps(offsets: number[][]): number[][] {
  return Array.from({ length: 64 }, (_, s) =>
    offsets.filter(([dx, dy]) => inBounds(fileOf(s) + dx, rankOf(s) + dy)).map(([dx, dy]) => square(fileOf(s) + dx, rankOf(s) + dy)));
}
function rays(dirs: number[][]): number[][][] {
  return Array.from({ length: 64 }, (_, s) => dirs.map(([dx, dy]) => {
    const out: number[] = [];
    for (let x = fileOf(s) + dx, y = rankOf(s) + dy; inBounds(x, y); x += dx, y += dy) out.push(square(x, y));
    return out;
  }));
}
const KNIGHT_SQ = jumps(KNIGHT), KING_SQ = jumps(KING);
const DIAG_RAYS = rays(DIAG), ORTHO_RAYS = rays(ORTHO);

// Move-pattern helpers live at module level (not as closures inside targets())
// because targets() runs millions of times during a bot search.
function step(board: Board, color: Color, squares: number[], out: number[]) {
  for (let i = 0; i < squares.length; i++) {
    const t = board[squares[i]];
    if (!t || t.color !== color) out.push(squares[i]);
  }
}

function slide(board: Board, color: Color, rayList: number[][], out: number[]) {
  for (let d = 0; d < rayList.length; d++) {
    const ray = rayList[d];
    for (let i = 0; i < ray.length; i++) {
      const t = board[ray[i]];
      if (!t) out.push(ray[i]);
      else {
        if (t.color !== color) out.push(ray[i]);
        break;
      }
    }
  }
}

/**
 * Squares the piece on `from` can move to using `movement`.
 * attacksOnly: only squares it threatens (pawn-style movement threatens diagonals, not forward).
 */
export function targets(board: Board, from: number, movement: PieceType, attacksOnly = false): number[] {
  return targetsInto(board, from, movement, attacksOnly, []);
}

/** targets() into a caller-owned array (cleared first): no allocation in hot loops. */
export function targetsInto(board: Board, from: number, movement: PieceType, attacksOnly: boolean, out: number[]): number[] {
  out.length = 0;
  const piece = board[from];
  if (!piece) return out;
  const f = fileOf(from);
  const r = rankOf(from);

  switch (movement) {
    case 'n': step(board, piece.color, KNIGHT_SQ[from], out); break;
    case 'k': step(board, piece.color, KING_SQ[from], out); break;
    case 'b': slide(board, piece.color, DIAG_RAYS[from], out); break;
    case 'r': slide(board, piece.color, ORTHO_RAYS[from], out); break;
    case 'q': slide(board, piece.color, DIAG_RAYS[from], out); slide(board, piece.color, ORTHO_RAYS[from], out); break;
    case 'p': {
      const dir = piece.color === 'w' ? 1 : -1;
      for (let dx = -1; dx <= 1; dx += 2) {
        const x = f + dx, y = r + dir;
        if (!inBounds(x, y)) continue;
        const t = board[square(x, y)];
        if (attacksOnly || (t && t.color !== piece.color)) out.push(square(x, y));
      }
      if (attacksOnly) break;
      if (inBounds(f, r + dir) && !board[square(f, r + dir)]) {
        out.push(square(f, r + dir));
        if (!piece.moved && inBounds(f, r + 2 * dir) && !board[square(f, r + 2 * dir)]) {
          out.push(square(f, r + 2 * dir));
        }
      }
      break;
    }
  }
  return out;
}

/** Reference version: ask every piece of `by` for its targets. Slow; kept to test the fast one. */
export function isAttackedSlow(board: Board, target: number, by: Color, rules: Rules): boolean {
  for (let s = 0; s < 64; s++) {
    const p = board[s];
    if (p && p.color === by && targets(board, s, rules[p.type], true).includes(target)) return true;
  }
  return false;
}

/**
 * Is `target` attacked by any piece of `by`? Looks outward from the target instead of
 * asking all 64 squares (attack patterns are symmetric), so it is ~10x faster.
 * Same answer as isAttackedSlow on every position.
 */
export function isAttacked(board: Board, target: number, by: Color, rules: Rules): boolean {
  const f = fileOf(target), r = rankOf(target);
  // a pawn-style attacker threatens diagonally forward even onto its own pieces
  const back = by === 'w' ? -1 : 1;
  if (attackerAt(board, f - 1, r + back, by, rules, 'p') || attackerAt(board, f + 1, r + back, by, rules, 'p')) return true;
  if (board[target]?.color === by) return false; // nothing else can attack its own side
  if (jumper(board, KNIGHT_SQ[target], by, rules, 'n') || jumper(board, KING_SQ[target], by, rules, 'k')) return true;
  return ray(board, DIAG_RAYS[target], by, rules, 'b') || ray(board, ORTHO_RAYS[target], by, rules, 'r');
}

function jumper(board: Board, squares: number[], by: Color, rules: Rules, movement: PieceType): boolean {
  for (let i = 0; i < squares.length; i++) {
    const p = board[squares[i]];
    if (p && p.color === by && rules[p.type] === movement) return true;
  }
  return false;
}

function attackerAt(board: Board, x: number, y: number, by: Color, rules: Rules, movement: PieceType): boolean {
  if (!inBounds(x, y)) return false;
  const p = board[square(x, y)];
  return !!p && p.color === by && rules[p.type] === movement;
}

/** First piece along each ray: does it slide like `slider` (or a queen)? */
function ray(board: Board, rayList: number[][], by: Color, rules: Rules, slider: PieceType): boolean {
  for (let d = 0; d < rayList.length; d++) {
    const squares = rayList[d];
    for (let i = 0; i < squares.length; i++) {
      const p = board[squares[i]];
      if (p) {
        if (p.color === by && (rules[p.type] === slider || rules[p.type] === 'q')) return true;
        break;
      }
    }
  }
  return false;
}

export const kingSquare = (board: Board, color: Color) =>
  board.findIndex((p) => p?.type === 'k' && p.color === color);

export function inCheck(board: Board, color: Color, rules: Rules): boolean {
  const k = kingSquare(board, color);
  return k >= 0 && isAttacked(board, k, other(color), rules);
}

function applyToBoard(board: Board, from: number, to: number) {
  const next = board.slice();
  const piece = board[from]!;
  const captured = board[to];
  const promotion = piece.type === 'p' && rankOf(to) === (piece.color === 'w' ? 7 : 0);
  next[to] = { ...piece, type: promotion ? 'q' : piece.type, moved: true };
  next[from] = null;
  return { board: next, captured, promotion };
}

/** Reference version (copies the board per move). Slow; kept to test the fast one. */
export function legalMovesSlow(state: GameState, from?: number): Move[] {
  const { board, turn, rules } = state;
  const out: Move[] = [];
  const squares = from === undefined ? [...Array(64).keys()] : [from];
  for (const s of squares) {
    const p = board[s];
    if (!p || p.color !== turn) continue;
    for (const to of targets(board, s, rules[p.type])) {
      const r = applyToBoard(board, s, to);
      if (!inCheck(r.board, turn, rules)) {
        out.push({ from: s, to, piece: p, captured: r.captured, promotion: r.promotion });
      }
    }
  }
  return out;
}

/**
 * Legal moves for the side to move (optionally only from one square, or only
 * captures and promotions). Tries each move on the board in place and undoes it,
 * instead of copying the board. Same result, same order as legalMovesSlow.
 */
export function legalMoves(state: GameState, from?: number, capturesOnly = false): Move[] {
  const { board, turn, rules } = state;
  const out: Move[] = [];
  const king = kingSquare(board, turn);
  const enemy = other(turn);
  const lo = from ?? 0, hi = from ?? 63;
  for (let s = lo; s <= hi; s++) {
    const p = board[s];
    if (!p || p.color !== turn) continue;
    const lastRank = turn === 'w' ? 7 : 0;
    for (const to of targets(board, s, rules[p.type])) {
      const captured = board[to];
      const promotion = p.type === 'p' && rankOf(to) === lastRank;
      if (capturesOnly && !captured && !promotion) continue;
      // a promoting pawn is never a king, so its new type can't change whether our king is attacked
      board[to] = p;
      board[s] = null;
      const safe = king < 0 && p.type !== 'k' ? true : !isAttacked(board, p.type === 'k' ? to : king, enemy, rules);
      board[s] = p;
      board[to] = captured;
      if (safe) out.push({ from: s, to, piece: p, captured, promotion });
    }
  }
  return out;
}

export function makeMove(state: GameState, move: Move): GameState {
  const r = applyToBoard(state.board, move.from, move.to);
  const resetClock = !!r.captured || move.piece.type === 'p';
  return {
    ...state,
    board: r.board,
    turn: other(state.turn),
    halfmoveClock: resetClock ? 0 : state.halfmoveClock + 1,
    lastMove: move,
  };
}

export function getStatus(state: GameState): Status {
  const check = inCheck(state.board, state.turn, state.rules);
  if (legalMoves(state).length === 0) {
    return check ? { kind: 'checkmate', winner: other(state.turn) } : { kind: 'stalemate' };
  }
  if (state.board.every((p) => !p || p.type === 'k')) return { kind: 'draw', reason: 'only kings left' };
  if (state.halfmoveClock >= 100) return { kind: 'draw', reason: '50 moves of absolutely nothing' };
  return { kind: 'playing', inCheck: check };
}
