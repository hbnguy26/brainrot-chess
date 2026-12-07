import { CLASSIC_RULES, PIECE_TYPES, type PieceType, type Rules, legalMoves, newGame } from './chess';
import type { Rng } from './rng';

/** 6-char code, movement per identity in order p,n,b,r,q,k. Classic = "pnbrqk". */
export const encodeRules = (r: Rules) => PIECE_TYPES.map((t) => r[t]).join('');

export function decodeRules(s: string): Rules | null {
  if (!/^[pnbrqk]{6}$/.test(s)) return null;
  const r = {} as Rules;
  PIECE_TYPES.forEach((t, i) => (r[t] = s[i] as PieceType));
  return r;
}

export const sameRules = (a: Rules, b: Rules) => encodeRules(a) === encodeRules(b);

export function randomRules(rng: Rng = Math.random): Rules {
  const r = {} as Rules;
  for (const t of PIECE_TYPES) r[t] = PIECE_TYPES[Math.floor(rng() * 6)];
  return r;
}

/** How many identities move differently from classic chess. */
export const cursedCount = (r: Rules) => PIECE_TYPES.filter((t) => r[t] !== CLASSIC_RULES[t]).length;

/**
 * A ruleset worth giving everyone for a day: at least 2 pieces changed,
 * and White has a real choice of opening moves.
 */
export function randomDailyRules(rng: Rng): Rules {
  for (let i = 0; i < 1000; i++) {
    const r = randomRules(rng);
    if (cursedCount(r) >= 2 && legalMoves(newGame(r)).length >= 8) return r;
  }
  return { ...CLASSIC_RULES, p: 'n', k: 'q' };
}
