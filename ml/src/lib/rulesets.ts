import { type Rng, encodeRules, isHeldOut, randomRules, seededRng } from '@brainrot/engine';

/** A random ruleset code from the TRAINING split (never a held-out one). */
export function trainingRules(rng: Rng): string {
  for (;;) {
    const r = randomRules(rng);
    if (!isHeldOut(r)) return encodeRules(r);
  }
}

/** A fixed list of held-out ruleset codes: the same list every run, so results compare. */
export function heldOutRules(count: number, seed = 'validation:v1'): string[] {
  const rng = seededRng(seed), out: string[] = [];
  while (out.length < count) {
    const r = randomRules(rng);
    if (isHeldOut(r)) out.push(encodeRules(r));
  }
  return out;
}
