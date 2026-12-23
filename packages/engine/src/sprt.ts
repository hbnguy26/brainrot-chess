// Sequential test (SPRT) for the AI Challenge: is the player stronger than an AI level?
// Design: docs/ai-challenge-design.md §5. The thresholds (s0, s1, alpha, beta, cap) are the owner's
// choice, justified in docs/sprt.md and checked with `npm run ml:sprt` (simulated matches).
//
// Method: generalized SPRT with a normal approximation (the one chess-engine testing uses), on
// observations x in [0, 1]:
//   - model 'pairs': one observation per color-swapped pair, x = pair points / 2 (pentanomial).
//     The two games of a pair share a ruleset, so they are not independent; a pair is.
//   - model 'games': one observation per game (trinomial), ignoring that dependence.
// LLR = n * (s1 - s0) * (mean - (s0 + s1) / 2) / variance.
// Stop with 'pass' when LLR >= ln((1 - beta) / alpha), 'fail' when LLR <= ln(beta / (1 - alpha)).
// The verdict is only taken after whole pairs.

/** One color-swapped pair: the player's score in each game (win 1, draw 0.5, loss 0). */
export type Pair = readonly [number, number];

export type Verdict = 'pass' | 'fail' | 'continue' | 'not_proven';

export interface SprtParams {
  /** H0: the player's expected score if they are NOT stronger (e.g. 0.5) */
  s0: number;
  /** H1: the expected score that counts as clearly stronger (e.g. 0.65) */
  s1: number;
  /** chance a player at s0 passes (false pass) */
  alpha: number;
  /** chance a player at s1 fails (false fail) */
  beta: number;
  /** stop with 'not_proven' after this many pairs */
  maxPairs: number;
  model: 'pairs' | 'games';
  /**
   * Pseudo-observations added to every possible outcome before estimating the variance. Without it,
   * a run of identical results (all wins) has variance 0 and the LLR is infinite after one pair.
   */
  prior: number;
}

/** Possible observation values per model (pairs: 0, 0.25, ..., 1; games: 0, 0.5, 1). */
const OUTCOMES: Record<SprtParams['model'], readonly number[]> = { pairs: [0, 0.25, 0.5, 0.75, 1], games: [0, 0.5, 1] };

export function observations(pairs: readonly Pair[], model: SprtParams['model']): number[] {
  return model === 'pairs' ? pairs.map(([a, b]) => (a + b) / 2) : pairs.flatMap(([a, b]) => [a, b]);
}

/** Log-likelihood ratio of H1 vs H0 for these results. */
export function llr(pairs: readonly Pair[], p: SprtParams): number {
  const xs = observations(pairs, p.model);
  if (xs.length === 0) return 0;
  const outcomes = OUTCOMES[p.model];
  const w = p.prior;
  const total = xs.length + w * outcomes.length;
  const sum = xs.reduce((a, b) => a + b, 0) + w * outcomes.reduce((a, b) => a + b, 0);
  const sumSq = xs.reduce((a, b) => a + b * b, 0) + w * outcomes.reduce((a, b) => a + b * b, 0);
  const meanReg = sum / total;
  const variance = sumSq / total - meanReg * meanReg;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length; // the data's own mean drives the test
  return (xs.length * (p.s1 - p.s0) * (mean - (p.s0 + p.s1) / 2)) / variance;
}

export function bounds(p: SprtParams): { lower: number; upper: number } {
  return { lower: Math.log(p.beta / (1 - p.alpha)), upper: Math.log((1 - p.beta) / p.alpha) };
}

export function sprtVerdict(pairs: readonly Pair[], p: SprtParams): Verdict {
  const l = llr(pairs, p);
  const { lower, upper } = bounds(p);
  if (l >= upper) return 'pass';
  if (l <= lower) return 'fail';
  return pairs.length >= p.maxPairs ? 'not_proven' : 'continue';
}
