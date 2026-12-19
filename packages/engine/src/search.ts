import {
  type Board, type Color, type GameState, type Move, type PieceType, PIECE_TYPES,
  type Rules, fileOf, inCheck, legalMoves, makeMove, other, rankOf, targets, targetsInto,
} from './chess';
import type { Rng } from './rng';

// ---------------------------------------------------------------------------
// Level 1: a bot that works for ANY ruleset without training on it.
//   - Piece values come from the rules: how many squares a movement reaches on
//     an empty board, on average. Nothing is hard-coded per piece name.
//   - Alpha-beta search uses the real move generator, so it knows the rules.
// Level 2: the handful of numbers in EvalParams are tuned by self-play on
// random rulesets (ml/tune.ts), so they are good on average across all rules.
// ---------------------------------------------------------------------------

export interface EvalParams {
  /** value of a movement = 3 * (reach / knightReach) ^ valueExp */
  valueExp: number;
  /** points per square a piece attacks */
  mobility: number;
  /** points per rank a pawn (identity) has advanced: it is closer to promoting */
  pawnAdvance: number;
  /** points per square next to the enemy king that a piece attacks */
  kingPressure: number;
}

/** Hand-picked: level 1 ships with these. */
export const DEFAULT_PARAMS: EvalParams = { valueExp: 1, mobility: 0.05, pawnAdvance: 0.1, kingPressure: 0.2 };

export const PARAM_KEYS = Object.keys(DEFAULT_PARAMS) as (keyof EvalParams)[];

/** Average number of squares a movement reaches on an otherwise empty board. */
export const REACH: Record<PieceType, number> = (() => {
  const out = {} as Record<PieceType, number>;
  for (const m of PIECE_TYPES) {
    let sum = 0, n = 0;
    for (let s = 0; s < 64; s++) {
      if (m === 'p' && (rankOf(s) === 0 || rankOf(s) === 7)) continue;
      const board: Board = Array(64).fill(null);
      board[s] = { type: 'p', color: 'w', moved: true };
      // a pawn-movement piece threatens 2 diagonals and can also step forward
      sum += m === 'p' ? targets(board, s, 'p', true).length + 1 : targets(board, s, m).length;
      n++;
    }
    out[m] = sum / n;
  }
  return out;
})();

export function movementValue(m: PieceType, p: EvalParams): number {
  return 3 * Math.pow(REACH[m] / REACH.n, p.valueExp);
}

/** NEAR[a * 64 + b]: are squares a and b the same or adjacent? */
const NEAR = Uint8Array.from({ length: 64 * 64 }, (_, i) => {
  const a = Math.floor(i / 64), b = i % 64;
  return Math.abs(rankOf(a) - rankOf(b)) <= 1 && Math.abs(fileOf(a) - fileOf(b)) <= 1 ? 1 : 0;
});

/** Piece values for a ruleset, computed once per (params, rules) pair: the same numbers every time. */
const valueCache = new WeakMap<EvalParams, WeakMap<Rules, Record<PieceType, number>>>();
function pieceValues(rules: Rules, p: EvalParams): Record<PieceType, number> {
  let byRules = valueCache.get(p);
  if (!byRules) valueCache.set(p, (byRules = new WeakMap()));
  let value = byRules.get(rules);
  if (!value) {
    value = {} as Record<PieceType, number>;
    for (const t of PIECE_TYPES) value[t] = movementValue(rules[t], p);
    byRules.set(rules, value);
  }
  return value;
}

const reachBuf: number[] = [];

/**
 * Static evaluation, in pawns-ish, from the point of view of the side to move.
 * Assumes rules and params are not mutated after first use (values are cached per object).
 */
export function evaluate(state: GameState, p: EvalParams): number {
  const { board, rules } = state;
  const value = pieceValues(rules, p);
  const kings: Record<Color, number> = { w: -1, b: -1 };
  for (let s = 0; s < 64; s++) if (board[s]?.type === 'k') kings[board[s]!.color] = s;

  let score = 0;
  for (let s = 0; s < 64; s++) {
    const piece = board[s];
    if (!piece) continue;
    const reach = targetsInto(board, s, rules[piece.type], true, reachBuf);
    let v = p.mobility * reach.length;
    if (piece.type !== 'k') v += value[piece.type];
    if (piece.type === 'p') v += p.pawnAdvance * (piece.color === 'w' ? rankOf(s) - 1 : 6 - rankOf(s));
    const enemyKing = kings[other(piece.color)];
    if (enemyKing >= 0) for (let i = 0; i < reach.length; i++) if (NEAR[reach[i] * 64 + enemyKing]) v += p.kingPressure;
    score += piece.color === state.turn ? v : -v;
  }
  return score;
}

export const MATE = 100_000;

export interface SearchOptions {
  /** plies to look ahead (iterative deepening up to this) */
  depth: number;
  params: EvalParams;
  /** stop deepening after this many nodes: keeps the bot fast and deterministic */
  nodeBudget?: number;
  /**
   * Also stop at this time (Date.now() ms), checked every 1,024 nodes. Makes play machine-dependent,
   * so only the web app uses it (a safety cap on slow phones); the arena measures node budgets alone.
   */
  deadline?: number;
  /** small random tie-break at the root so games vary; omit for fully deterministic play */
  rng?: Rng;
  /**
   * Optional transposition table shared between searches (the hybrid AI's leaf searches).
   * Changes which nodes are searched, so the bots players meet (Medium, Hard) never use it.
   */
  tt?: TranspositionTable;
  /**
   * At the horizon, look for checkmate only when in check (it is impossible otherwise) and go
   * straight to the capture search: skips a full legal-move generation per horizon node, at
   * the cost of not seeing stalemate there. Experimental hybrid AI only, like `tt`.
   */
  fastHorizon?: boolean;
  /**
   * Score positions by material (and pawn advance) only, without mobility or king pressure:
   * no move generation per evaluation. For the hybrid AI, whose network already judges
   * position and only needs the search for tactics. Experimental, like `tt`.
   */
  materialOnly?: boolean;
  /**
   * Root moves scoring within this margin of the best get exact scores (default: the jitter,
   * 0.05). Training data uses a wider margin (e.g. 1) to learn from every good move, not one.
   */
  rootMargin?: number;
  /** Return the score of every root move from the last completed depth (`rootScores`). */
  rootScores?: boolean;
}

/** Material + pawn advance only, side-to-move point of view (see SearchOptions.materialOnly). */
export function evaluateMaterial(state: GameState, p: EvalParams): number {
  const { board } = state;
  const value = pieceValues(state.rules, p);
  let score = 0;
  for (let s = 0; s < 64; s++) {
    const piece = board[s];
    if (!piece || piece.type === 'k') continue;
    let v = value[piece.type];
    if (piece.type === 'p') v += p.pawnAdvance * (piece.color === 'w' ? rankOf(s) - 1 : 6 - rankOf(s));
    score += piece.color === state.turn ? v : -v;
  }
  return score;
}

// ---------------------------------------------------------------------------
// Transposition table: remembers scores of positions already searched, keyed by a
// Zobrist hash of (board, side to move). Rules are not in the key: one table must only
// be used within one game. The 50-move counter is not in the key either (a rare,
// accepted approximation: the table is only used by the experimental hybrid AI).
// ---------------------------------------------------------------------------

const ZOBRIST = (() => {
  let x = 0x9e3779b9;
  const next = () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return x >>> 0;
  };
  // [square][color * 12 + type * 2 + moved] -> two 26-bit halves (52-bit keys stay exact as numbers)
  const lo = new Uint32Array(64 * 24), hi = new Uint32Array(64 * 24);
  for (let i = 0; i < lo.length; i++) (lo[i] = next() & 0x3ffffff), (hi[i] = next() & 0x3ffffff);
  return { lo, hi, turnLo: next() & 0x3ffffff, turnHi: next() & 0x3ffffff };
})();
const TYPE_INDEX: Record<PieceType, number> = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };

/** 52-bit Zobrist key of a position (board + side to move). */
export function positionKey(state: GameState): number {
  let lo = state.turn === 'b' ? ZOBRIST.turnLo : 0, hi = state.turn === 'b' ? ZOBRIST.turnHi : 0;
  const board = state.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    const i = sq * 24 + (p.color === 'w' ? 0 : 12) + TYPE_INDEX[p.type] * 2 + (p.moved ? 1 : 0);
    lo ^= ZOBRIST.lo[i];
    hi ^= ZOBRIST.hi[i];
  }
  return hi * 0x4000000 + lo;
}

const EXACT = 0, LOWER = 1, UPPER = 2;
interface TTEntry { depth: number; score: number; flag: number }

export class TranspositionTable {
  private map = new Map<number, TTEntry>();
  hits = 0;
  constructor(private maxEntries = 500_000) {}
  get(key: number): TTEntry | undefined { return this.map.get(key); }
  set(key: number, e: TTEntry) {
    if (this.map.size >= this.maxEntries) this.map.clear(); // simple, and rare
    this.map.set(key, e);
  }
  get size() { return this.map.size; }
}

export interface SearchResult {
  move: Move | null;
  /** score of the chosen move, side-to-move point of view */
  score: number;
  depth: number;
  nodes: number;
  /** with `rootScores`: each root move's score; `exact` false means "at most this" (outside the margin) */
  rootScores?: { move: Move; score: number; exact: boolean }[];
}

class OutOfBudget extends Error {}

const JITTER = 0.05;

/** Iterative-deepening negamax alpha-beta with a captures-only quiescence search. */
export function search(state: GameState, opts: SearchOptions): SearchResult {
  const { params } = opts;
  const budget = opts.nodeBudget ?? 50_000;
  let nodes = 0;
  const vals = {} as Record<PieceType, number>;
  for (const t of PIECE_TYPES) vals[t] = t === 'k' ? 50 : movementValue(state.rules[t], params);
  // most valuable victim, least valuable attacker first
  const key = (m: Move) => (m.captured ? 10 * vals[m.captured.type] - vals[m.piece.type] : 0) + (m.promotion ? 80 : 0);
  const order = (moves: Move[]) => moves.sort((a, b) => key(b) - key(a));
  const deadline = opts.deadline;
  const tick = () => {
    if (++nodes > budget) throw new OutOfBudget();
    if (deadline !== undefined && (nodes & 1023) === 0 && Date.now() > deadline) throw new OutOfBudget();
  };

  const staticEval = opts.materialOnly ? evaluateMaterial : evaluate;

  function quiesce(s: GameState, alpha: number, beta: number, qdepth: number): number {
    tick();
    const stand = staticEval(s, params);
    if (stand >= beta || qdepth === 0) return stand;
    if (stand > alpha) alpha = stand;
    for (const m of order(legalMoves(s, undefined, true))) {
      const score = -quiesce(makeMove(s, m), -beta, -alpha, qdepth - 1);
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(s: GameState, depth: number, alpha: number, beta: number, ply: number): number {
    tick();
    const tt = opts.tt;
    let key = 0;
    const alpha0 = alpha;
    if (tt) {
      key = positionKey(s);
      const e = tt.get(key);
      if (e && e.depth >= depth &&
          (e.flag === EXACT || (e.flag === LOWER && e.score >= beta) || (e.flag === UPPER && e.score <= alpha))) {
        tt.hits++;
        return e.score;
      }
    }
    const best = negamaxBody(s, depth, alpha, beta, ply);
    if (tt) tt.set(key, { depth, score: best, flag: best <= alpha0 ? UPPER : best >= beta ? LOWER : EXACT });
    return best;
  }

  function negamaxBody(s: GameState, depth: number, alpha: number, beta: number, ply: number): number {
    if (depth === 0 && opts.fastHorizon && s.halfmoveClock < 100 && !inCheck(s.board, s.turn, s.rules)) {
      return quiesce(s, alpha, beta, 4);
    }
    const moves = legalMoves(s);
    if (moves.length === 0) return inCheck(s.board, s.turn, s.rules) ? -MATE + ply : 0;
    if (s.halfmoveClock >= 100) return 0;
    if (depth === 0) return quiesce(s, alpha, beta, 4);
    let best = -Infinity;
    for (const m of order(moves)) {
      const score = -negamax(makeMove(s, m), depth - 1, -beta, -alpha, ply + 1);
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  const rootMoves = order(legalMoves(state));
  const result: SearchResult = { move: rootMoves[0] ?? null, score: 0, depth: 0, nodes: 0 };
  if (rootMoves.length <= 1) return result;

  const margin = opts.rootMargin ?? JITTER;
  for (let depth = 1; depth <= opts.depth; depth++) {
    try {
      let bestScore = -Infinity, bestMove: Move | null = null, alpha = -Infinity;
      const scores: SearchResult['rootScores'] = opts.rootScores ? [] : undefined;
      for (const m of rootMoves) {
        const jitter = opts.rng ? opts.rng() * JITTER : 0;
        // widen the window by the jitter so near-equal moves still get exact scores
        const floor = alpha - margin;
        const score = -negamax(makeMove(state, m), depth - 1, -Infinity, -floor, 1);
        scores?.push({ move: m, score, exact: score > floor });
        if (score + jitter > bestScore) (bestScore = score + jitter), (bestMove = m);
        if (score > alpha) alpha = score;
      }
      if (scores) result.rootScores = scores;
      result.move = bestMove;
      result.score = bestScore;
      result.depth = depth;
      // search the best move first next iteration (better pruning)
      rootMoves.splice(rootMoves.indexOf(bestMove!), 1);
      rootMoves.unshift(bestMove!);
      if (Math.abs(bestScore) >= MATE - 100) break; // forced mate found either way
    } catch (e) {
      if (!(e instanceof OutOfBudget)) throw e;
      break;
    }
  }
  result.nodes = nodes;
  return result;
}
