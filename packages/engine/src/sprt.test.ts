import { describe, expect, it } from 'vitest';
import { type Pair, type SprtParams, bounds, llr, sprtVerdict } from './sprt';

const P: SprtParams = { s0: 0.5, s1: 0.65, alpha: 0.05, beta: 0.05, maxPairs: 30, model: 'pairs', prior: 0.5 };
const rep = (pair: Pair, n: number): Pair[] => Array.from({ length: n }, () => pair);

describe('sprt', () => {
  it('uses Wald bounds', () => {
    const { lower, upper } = bounds(P);
    expect(upper).toBeCloseTo(Math.log(19), 10);
    expect(lower).toBeCloseTo(-Math.log(19), 10);
  });

  it('is 0 before any game and continues', () => {
    expect(llr([], P)).toBe(0);
    expect(sprtVerdict([], P)).toBe('continue');
  });

  it('passes a player who wins every game, fails one who loses every game', () => {
    expect(sprtVerdict(rep([1, 1], 30), P)).toBe('pass');
    expect(sprtVerdict(rep([0, 0], 30), P)).toBe('fail');
  });

  it('LLR rises with wins and falls with losses', () => {
    const base = rep([1, 0], 6);
    expect(llr([...base, [1, 1]], P)).toBeGreaterThan(llr(base, P));
    expect(llr([...base, [0, 0]], P)).toBeLessThan(llr(base, P));
  });

  it('stops as not proven at the cap when the evidence stays in between', () => {
    // one win + one loss per pair = 50%, halfway between s0 = 0.45 and s1 = 0.55: LLR stays at 0
    expect(sprtVerdict(rep([1, 0], P.maxPairs), { ...P, s0: 0.45, s1: 0.55 })).toBe('not_proven');
  });

  it('the games model counts each game', () => {
    const g = { ...P, model: 'games' as const };
    expect(llr(rep([1, 1], 3), g)).not.toBe(llr(rep([1, 1], 3), P));
  });
});
