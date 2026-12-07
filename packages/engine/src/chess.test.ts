import { describe, expect, it } from 'vitest';
import {
  type Board, type GameState, type Rules, CLASSIC_RULES, getStatus, inCheck, legalMoves, makeMove, newGame, square,
} from './chess';
import { decodeRules, encodeRules } from './rules';

const play = (s: GameState, from: number, to: number) => {
  const m = legalMoves(s, from).find((m) => m.to === to);
  if (!m) throw new Error(`illegal move ${from}->${to}`);
  return makeMove(s, m);
};

const emptyState = (rules: Rules, pieces: [number, string][]): GameState => {
  const board: Board = Array(64).fill(null);
  for (const [s, code] of pieces) {
    board[s] = { color: code[0] as 'w' | 'b', type: code[1] as never, moved: true };
  }
  return { board, turn: 'w', rules, halfmoveClock: 0, lastMove: null };
};

describe('engine', () => {
  it('classic opening has 20 moves', () => {
    expect(legalMoves(newGame(CLASSIC_RULES))).toHaveLength(20);
  });

  it('pawns that move like knights: 26 pawn moves + 4 knight moves', () => {
    expect(legalMoves(newGame({ ...CLASSIC_RULES, p: 'n' }))).toHaveLength(30);
  });

  it("detects fool's mate", () => {
    let s = newGame(CLASSIC_RULES);
    s = play(s, square(5, 1), square(5, 2));
    s = play(s, square(4, 6), square(4, 4));
    s = play(s, square(6, 1), square(6, 3));
    s = play(s, square(3, 7), square(7, 3));
    expect(getStatus(s)).toEqual({ kind: 'checkmate', winner: 'b' });
  });

  it('check follows the custom movement, not the identity', () => {
    const pieces: [number, string][] = [[square(4, 0), 'wk'], [square(0, 7), 'bk'], [square(7, 3), 'br']];
    expect(inCheck(emptyState(CLASSIC_RULES, pieces).board, 'w', CLASSIC_RULES)).toBe(false);
    const rookIsBishop = { ...CLASSIC_RULES, r: 'b' } as Rules;
    expect(inCheck(emptyState(rookIsBishop, pieces).board, 'w', rookIsBishop)).toBe(true);
  });

  it('a king that moves like a knight jumps like one', () => {
    const rules = { ...CLASSIC_RULES, k: 'n' } as Rules;
    const s = emptyState(rules, [[square(3, 3), 'wk'], [square(7, 7), 'bk']]);
    expect(legalMoves(s, square(3, 3))).toHaveLength(8);
  });

  it('pawns promote to queens', () => {
    const s = emptyState(CLASSIC_RULES, [[square(0, 6), 'wp'], [square(4, 0), 'wk'], [square(7, 5), 'bk']]);
    const next = play(s, square(0, 6), square(0, 7));
    expect(next.board[square(0, 7)]?.type).toBe('q');
  });

  it('rules survive a share-link round trip', () => {
    const rules: Rules = { p: 'n', n: 'q', b: 'k', r: 'p', q: 'b', k: 'r' };
    expect(decodeRules(encodeRules(rules))).toEqual(rules);
    expect(decodeRules('zzz')).toBeNull();
  });
});
