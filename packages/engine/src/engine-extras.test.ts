import { describe, expect, it } from 'vitest';
import {
  CLASSIC_RULES, type MoveRecord, IllegalMoveError, cursedCount, dailyScore, getStatus, legalMoves, makeMove,
  newGame, pickBotMove, randomDailyRules, replay, resultOf, seededRng, square,
} from './index';

describe('seeded rng', () => {
  it('same seed, same sequence; different seed, different sequence', () => {
    const a = seededRng('game-1:2'), b = seededRng('game-1:2'), c = seededRng('game-1:4');
    const seqA = [a(), a(), a()], seqB = [b(), b(), b()], seqC = [c(), c(), c()];
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const x of seqA) expect(x).toBeGreaterThanOrEqual(0), expect(x).toBeLessThan(1);
  });

  it('makes the bot reproducible', () => {
    const s = newGame({ ...CLASSIC_RULES, p: 'n' });
    const after = makeMove(s, legalMoves(s)[3]);
    const m1 = pickBotMove(after, seededRng('x'));
    const m2 = pickBotMove(after, seededRng('x'));
    expect(m1 && [m1.from, m1.to]).toEqual(m2 && [m2.from, m2.to]);
  });
});

describe('replay', () => {
  it("rebuilds fool's mate from the move log", () => {
    const log: MoveRecord[] = [
      { from: square(5, 1), to: square(5, 2) },
      { from: square(4, 6), to: square(4, 4) },
      { from: square(6, 1), to: square(6, 3) },
      { from: square(3, 7), to: square(7, 3) },
    ];
    const s = replay(CLASSIC_RULES, log);
    expect(getStatus(s)).toEqual({ kind: 'checkmate', winner: 'b' });
  });

  it('rejects an illegal move and says which ply', () => {
    const log: MoveRecord[] = [{ from: square(0, 1), to: square(0, 5) }];
    expect(() => replay(CLASSIC_RULES, log)).toThrow(IllegalMoveError);
  });

  it('bot-vs-bot games always replay to the same position', () => {
    for (let g = 0; g < 5; g++) {
      const rules = randomDailyRules(seededRng(`rules-${g}`));
      let s = newGame(rules);
      const log: MoveRecord[] = [];
      for (let ply = 1; ply <= 40 && getStatus(s).kind === 'playing'; ply++) {
        const m = pickBotMove(s, seededRng(`g${g}:${ply}`))!;
        log.push({ from: m.from, to: m.to });
        s = makeMove(s, m);
      }
      expect(replay(rules, log).board).toEqual(s.board);
    }
  });
});

describe('daily rules and score', () => {
  it('daily rulesets are cursed enough and deterministic per seed', () => {
    for (let i = 0; i < 50; i++) {
      const r = randomDailyRules(seededRng(`daily:${i}`));
      expect(cursedCount(r)).toBeGreaterThanOrEqual(2);
      expect(randomDailyRules(seededRng(`daily:${i}`))).toEqual(r);
    }
  });

  it('ranks any win > any draw > any loss, fast wins and long losses first', () => {
    expect(dailyScore('white', 10)).toBeGreaterThan(dailyScore('white', 30));
    expect(dailyScore('white', 999)).toBeGreaterThan(dailyScore('draw', 1));
    expect(dailyScore('draw', 1)).toBeGreaterThan(dailyScore('black', 999));
    expect(dailyScore('black', 60)).toBeGreaterThan(dailyScore('black', 20));
  });

  it('maps statuses to stored results', () => {
    expect(resultOf({ kind: 'playing', inCheck: false })).toBeNull();
    expect(resultOf({ kind: 'checkmate', winner: 'w' })).toEqual({ result: 'white', endReason: 'checkmate' });
    expect(resultOf({ kind: 'stalemate' })?.result).toBe('draw');
  });
});
