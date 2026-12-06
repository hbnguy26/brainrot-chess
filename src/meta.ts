import { CLASSIC_RULES, PIECE_TYPES, type PieceType, type Rules } from './engine/chess';

export const GLYPH: Record<PieceType, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' };
export const NAME: Record<PieceType, string> = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };

const all = (m: PieceType): Rules => ({ p: m, n: m, b: m, r: m, q: m, k: m });

export const PRESETS: { name: string; rules: Rules }[] = [
  { name: '😴 Classic (boring)', rules: CLASSIC_RULES },
  { name: '🐴 Horse Pawns', rules: { ...CLASSIC_RULES, p: 'n' } },
  { name: '👑 Everyone is a Queen', rules: all('q') },
  { name: '🏇 Horse Kingdom', rules: all('n') },
  { name: '🙃 Upside Down', rules: { p: 'q', q: 'p', n: 'b', b: 'n', r: 'k', k: 'r' } },
  { name: '🚀 Speedrun Pawns', rules: { ...CLASSIC_RULES, p: 'r' } },
  { name: '🐌 Pawn Gang', rules: { ...all('p'), k: 'k' } },
];

export function randomRules(): Rules {
  const r = {} as Rules;
  for (const t of PIECE_TYPES) r[t] = PIECE_TYPES[Math.floor(Math.random() * 6)];
  return r;
}

export const encodeRules = (r: Rules) => PIECE_TYPES.map((t) => r[t]).join('');

export function decodeRules(s: string): Rules | null {
  if (!/^[pnbrqk]{6}$/.test(s)) return null;
  const r = {} as Rules;
  PIECE_TYPES.forEach((t, i) => (r[t] = s[i] as PieceType));
  return r;
}

export const sameRules = (a: Rules, b: Rules) => encodeRules(a) === encodeRules(b);

export const CAPTIONS = {
  capture: [
    'EMOTIONAL DAMAGE 💀', 'L + ratio', "he's cooked 💀", 'skill issue', 'bro got deleted',
    'absolutely unhinged', "that's crazy 😭", 'no cap, sigma move', 'not the main character 😭',
  ],
  check: ['CHECK. lock in. 🔒', 'king is NOT vibing', 'aura -1000', 'the king is sweating 😰'],
  promo: ['pawn ascended 👑', 'glow up arc ✨', 'from nobody to QUEEN'],
  chaos: ['🌀 RULES RE-ROLLED 🌀', '🌀 physics changed 🌀', '🌀 brainrot intensifies 🌀'],
};

export const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
