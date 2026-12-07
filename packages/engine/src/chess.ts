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

/**
 * Squares the piece on `from` can move to using `movement`.
 * attacksOnly: only squares it threatens (pawn-style movement threatens diagonals, not forward).
 */
export function targets(board: Board, from: number, movement: PieceType, attacksOnly = false): number[] {
  const piece = board[from];
  if (!piece) return [];
  const f = fileOf(from);
  const r = rankOf(from);
  const out: number[] = [];

  const step = (offsets: number[][]) => {
    for (const [dx, dy] of offsets) {
      const x = f + dx, y = r + dy;
      if (!inBounds(x, y)) continue;
      const t = board[square(x, y)];
      if (!t || t.color !== piece.color) out.push(square(x, y));
    }
  };
  const slide = (dirs: number[][]) => {
    for (const [dx, dy] of dirs) {
      let x = f + dx, y = r + dy;
      while (inBounds(x, y)) {
        const t = board[square(x, y)];
        if (!t) out.push(square(x, y));
        else {
          if (t.color !== piece.color) out.push(square(x, y));
          break;
        }
        x += dx;
        y += dy;
      }
    }
  };

  switch (movement) {
    case 'n': step(KNIGHT); break;
    case 'k': step(KING); break;
    case 'b': slide(DIAG); break;
    case 'r': slide(ORTHO); break;
    case 'q': slide(DIAG); slide(ORTHO); break;
    case 'p': {
      const dir = piece.color === 'w' ? 1 : -1;
      for (const dx of [-1, 1]) {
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

export function isAttacked(board: Board, target: number, by: Color, rules: Rules): boolean {
  for (let s = 0; s < 64; s++) {
    const p = board[s];
    if (p && p.color === by && targets(board, s, rules[p.type], true).includes(target)) return true;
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

/** Legal moves for the side to move (optionally only from one square). */
export function legalMoves(state: GameState, from?: number): Move[] {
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
