import { PIECE_TYPES, type Rules } from './chess';
import { hashString } from './rng';
import { decodeRules, encodeRules } from './rules';

/** Every possible ruleset: 6 identities x 6 movements = 46,656. */
export function allRulesets(): Rules[] {
  const out: Rules[] = [];
  for (let i = 0; i < 6 ** 6; i++) {
    let n = i, code = '';
    for (let k = 0; k < 6; k++) (code += PIECE_TYPES[n % 6]), (n = Math.floor(n / 6));
    out.push(decodeRules(code)!);
  }
  return out;
}

/**
 * ~10% of rulesets are held out: no tuning, no training data, ever.
 * They exist only to measure whether a bot generalizes to rules it never saw.
 * Classic chess is always in the training split.
 */
export function isHeldOut(rules: Rules): boolean {
  const code = encodeRules(rules);
  return code !== 'pnbrqk' && hashString(`split:v1:${code}`) % 10 === 0;
}
