import { describe, expect, it } from 'vitest';
import {
  CLASSIC_RULES, DEFAULT_PARAMS, INPUT_SIZE, type GameState, MATE, POLICY_SIZE, REACH, allRulesets, botMove,
  canonicalSquare, encodeState, evaluate, isHeldOut, legalMoves, makeMove, mcts, moveIndex, movementValue,
  TranspositionTable, newGame, pickByVisits, positionKey, search, seededRng, square,
} from './index';

const empty = (): GameState['board'] => Array(64).fill(null);
const at = (f: number, r: number) => square(f, r);

/** White Kg1-ish, black king on h8, white queen-movement piece ready to mate. */
function mateInOne(): GameState {
  const board = empty();
  board[at(7, 7)] = { type: 'k', color: 'b', moved: true };
  board[at(5, 5)] = { type: 'k', color: 'w', moved: true }; // f6 covers g7, g8? no: covers g7, e7, ...
  board[at(0, 6)] = { type: 'q', color: 'w', moved: true }; // a7: Qa8# or Qg7#
  return { board, turn: 'w', rules: { ...CLASSIC_RULES }, halfmoveClock: 0, lastMove: null };
}

describe('level 1: values come from the rules', () => {
  it('derives classic piece order from reach alone', () => {
    expect(REACH.q).toBeGreaterThan(REACH.r);
    expect(REACH.r).toBeGreaterThan(REACH.b);
    expect(REACH.b).toBeGreaterThan(REACH.n);
    expect(movementValue('n', DEFAULT_PARAMS)).toBeCloseTo(3);
  });

  it('a pawn that moves like a queen is worth like a queen', () => {
    const classic = newGame(CLASSIC_RULES);
    const queenPawns = newGame({ ...CLASSIC_RULES, p: 'q' });
    // remove one black pawn in both: White's edge must be much bigger when pawns are queens
    const drop = (s: GameState): GameState => ({ ...s, board: s.board.map((p, i) => (i === at(0, 6) ? null : p)) });
    expect(evaluate(drop(queenPawns), DEFAULT_PARAMS)).toBeGreaterThan(evaluate(drop(classic), DEFAULT_PARAMS) + 3);
  });

  it('finds mate in one, under any rules where it exists', () => {
    const r = search(mateInOne(), { depth: 2, params: DEFAULT_PARAMS });
    const next = makeMove(mateInOne(), r.move!);
    expect(legalMoves(next)).toHaveLength(0);
    expect(r.score).toBeGreaterThan(MATE - 100);
  });

  it('takes a free queen', () => {
    const board = empty();
    board[at(4, 0)] = { type: 'k', color: 'w', moved: true };
    board[at(4, 7)] = { type: 'k', color: 'b', moved: true };
    board[at(0, 0)] = { type: 'r', color: 'w', moved: true };
    board[at(0, 5)] = { type: 'q', color: 'b', moved: true };
    const s: GameState = { board, turn: 'w', rules: { ...CLASSIC_RULES }, halfmoveClock: 0, lastMove: null };
    const m = search(s, { depth: 2, params: DEFAULT_PARAMS }).move!;
    expect([m.from, m.to]).toEqual([at(0, 0), at(0, 5)]);
  });

  it('is deterministic without rng, and every difficulty returns a legal move', () => {
    const s = newGame({ ...CLASSIC_RULES, n: 'q', k: 'n' });
    const a = search(s, { depth: 2, params: DEFAULT_PARAMS }).move!;
    const b = search(s, { depth: 2, params: DEFAULT_PARAMS }).move!;
    expect([a.from, a.to]).toEqual([b.from, b.to]);
    for (const d of ['easy', 'medium', 'hard'] as const) {
      const m = botMove(s, d, seededRng(d))!;
      expect(legalMoves(s).some((x) => x.from === m.from && x.to === m.to)).toBe(true);
    }
  });
});

describe('hybrid leaf search options (experimental AI only)', () => {
  const freeQueen = (): GameState => {
    const board = empty();
    board[at(4, 0)] = { type: 'k', color: 'w', moved: true };
    board[at(4, 7)] = { type: 'k', color: 'b', moved: true };
    board[at(0, 0)] = { type: 'r', color: 'w', moved: true };
    board[at(0, 5)] = { type: 'q', color: 'b', moved: true };
    return { board, turn: 'w', rules: { ...CLASSIC_RULES }, halfmoveClock: 0, lastMove: null };
  };

  it('with a shared table, fast horizon and material-only eval: still mates and still takes the free queen', () => {
    const tt = new TranspositionTable();
    const fast = { depth: 2, params: DEFAULT_PARAMS, tt, fastHorizon: true, materialOnly: true };
    for (let rep = 0; rep < 2; rep++) { // second pass answers from the table
      const mate = search(mateInOne(), fast);
      expect(legalMoves(makeMove(mateInOne(), mate.move!))).toHaveLength(0);
      expect(mate.score).toBeGreaterThan(MATE - 100);
      const q = search(freeQueen(), fast).move!;
      expect([q.from, q.to]).toEqual([at(0, 0), at(0, 5)]);
    }
    expect(tt.hits).toBeGreaterThan(0);
  });

  it('root scores for training data: every move listed, the best exact and equal to the result', () => {
    const s = freeQueen();
    const plain = search(s, { depth: 3, params: DEFAULT_PARAMS });
    const r = search(s, { depth: 3, params: DEFAULT_PARAMS, rootMargin: 1, rootScores: true });
    expect([r.move!.from, r.move!.to]).toEqual([plain.move!.from, plain.move!.to]);
    expect(r.score).toBe(plain.score);
    expect(r.rootScores).toHaveLength(legalMoves(s).length);
    const best = r.rootScores!.find((x) => x.move === r.move)!;
    expect(best.exact).toBe(true);
    expect(best.score).toBe(r.score);
    for (const x of r.rootScores!) if (x.exact) expect(x.score).toBeLessThanOrEqual(r.score);
    expect(search(s, { depth: 3, params: DEFAULT_PARAMS }).rootScores).toBeUndefined();
  });

  it('expert level: finds mate in one, and a time limit still returns a legal move', () => {
    const m = botMove(mateInOne(), 'expert', seededRng('x'))!;
    expect(legalMoves(makeMove(mateInOne(), m))).toHaveLength(0);
    const s = newGame(CLASSIC_RULES);
    const quick = botMove(s, 'expert', seededRng('y'), { timeLimitMs: 0 })!;
    expect(legalMoves(s).some((x) => x.from === quick.from && x.to === quick.to)).toBe(true);
  });

  it('position keys tell apart side to move and unmoved pieces', () => {
    const s = newGame(CLASSIC_RULES);
    expect(positionKey(s)).not.toBe(positionKey({ ...s, turn: 'b' }));
    const moved = s.board.slice();
    moved[at(4, 1)] = { ...moved[at(4, 1)]!, moved: true };
    expect(positionKey(s)).not.toBe(positionKey({ ...s, board: moved }));
    expect(positionKey(s)).toBe(positionKey(newGame(CLASSIC_RULES)));
  });
});

describe('held-out rulesets', () => {
  it('holds out about 10% of all 46,656 rulesets, never classic', () => {
    const all = allRulesets();
    expect(all).toHaveLength(46_656);
    const held = all.filter(isHeldOut).length / all.length;
    expect(held).toBeGreaterThan(0.08);
    expect(held).toBeLessThan(0.12);
    expect(isHeldOut(CLASSIC_RULES)).toBe(false);
  });
});

describe('level 3 input encoding', () => {
  it('19 planes: identity, movement, unmoved', () => {
    const rules = { ...CLASSIC_RULES, k: 'q' as const };
    const x = encodeState(newGame(rules));
    expect(x).toHaveLength(INPUT_SIZE);
    const plane = (p: number, s: number) => x[p * 64 + s];
    expect(plane(5, at(4, 0))).toBe(1); // my king on e1
    expect(plane(12 + 4, at(4, 0))).toBe(1); // ...moves like a queen
    expect(plane(12 + 5, at(4, 0))).toBe(0);
    expect(plane(6 + 5, at(4, 7))).toBe(1); // their king on e8
    expect(plane(18, at(0, 1))).toBe(1); // unmoved pawn
    expect(x.reduce((a, b) => a + b, 0)).toBe(32 * 3);
  });

  it('Black to move sees the mirror image of White to move', () => {
    const w = newGame(CLASSIC_RULES);
    const mirrored: GameState = {
      ...w, turn: 'b',
      board: w.board.map((_, s) => {
        const p = w.board[canonicalSquare(s, true)];
        return p && { ...p, color: p.color === 'w' ? 'b' : 'w' };
      }),
    };
    expect(encodeState(mirrored)).toEqual(encodeState(w));
    const e2e4 = { from: at(4, 1), to: at(4, 3) }, e7e5 = { from: at(4, 6), to: at(4, 4) };
    expect(moveIndex(e7e5, true)).toBe(moveIndex(e2e4, false));
    expect(moveIndex(e2e4, false)).toBeLessThan(POLICY_SIZE);
  });
});

describe('level 3 search (MCTS)', () => {
  const uniform = async () => ({ logits: new Float32Array(POLICY_SIZE), value: 0 });

  it('finds mate in one even with a clueless network', async () => {
    const res = await mcts(mateInOne(), uniform, { simulations: 400 });
    const m = pickByVisits(res, 0, Math.random)!;
    expect(legalMoves(makeMove(mateInOne(), m))).toHaveLength(0);
    expect(res.visits.reduce((a, b) => a + b, 0)).toBe(400);
  });

  it('batched simulations (virtual loss) still find the mate and spend exactly the budget', async () => {
    const res = await mcts(mateInOne(), uniform, { simulations: 400, batch: 16 });
    const m = pickByVisits(res, 0, Math.random)!;
    expect(legalMoves(makeMove(mateInOne(), m))).toHaveLength(0);
    expect(res.visits.reduce((a, b) => a + b, 0)).toBe(400);
  });

  it('follows the policy when it has nothing else to go on', async () => {
    const s = newGame(CLASSIC_RULES);
    const target = moveIndex({ from: at(6, 0), to: at(5, 2) }, false); // Nf3
    const net = async () => {
      const logits = new Float32Array(POLICY_SIZE);
      logits[target] = 10;
      return { logits, value: 0 };
    };
    const m = pickByVisits(await mcts(s, net, { simulations: 50 }), 0, Math.random)!;
    expect([m.from, m.to]).toEqual([at(6, 0), at(5, 2)]);
  });
});

describe('fast move generation', () => {
  it('attacks and legal moves agree with the slow reference on thousands of positions from random rulesets', async () => {
    const { isAttacked, isAttackedSlow, legalMovesSlow, randomRules } = await import('./index');
    const rng = seededRng('attack-parity');
    let checked = 0;
    for (let g = 0; g < 40; g++) {
      let s = newGame(randomRules(rng));
      for (let ply = 0; ply < 60; ply++) {
        for (let t = 0; t < 64; t++)
          for (const by of ['w', 'b'] as const) {
            expect(isAttacked(s.board, t, by, s.rules)).toBe(isAttackedSlow(s.board, t, by, s.rules));
            checked++;
          }
        const key = (ms: { from: number; to: number; promotion: boolean; captured: unknown }[]) =>
          ms.map((m) => `${m.from}-${m.to}-${m.promotion}-${!!m.captured}`);
        expect(key(legalMoves(s))).toEqual(key(legalMovesSlow(s)));
        expect(key(legalMoves(s, undefined, true))).toEqual(key(legalMovesSlow(s).filter((m) => m.captured || m.promotion)));
        const moves = legalMoves(s);
        if (!moves.length) break;
        s = makeMove(s, moves[Math.floor(rng() * moves.length)]);
      }
    }
    expect(checked).toBeGreaterThan(100_000);
  });
});
