import { CLASSIC_RULES, PIECE_TYPES, type Move, type PieceType, type Rules, type Status } from '@brainrot/engine';

export { decodeRules, encodeRules, randomRules, sameRules } from '@brainrot/engine';

export const GLYPH: Record<PieceType, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' };
export const NAME: Record<PieceType, string> = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
export const COLOR_NAME = { w: 'White', b: 'Black' } as const;

const all = (m: PieceType): Rules => ({ p: m, n: m, b: m, r: m, q: m, k: m });

export const PRESETS: { name: string; rules: Rules }[] = [
  { name: 'Classic (boring)', rules: CLASSIC_RULES },
  { name: 'Horse Pawns', rules: { ...CLASSIC_RULES, p: 'n' } },
  { name: 'Everyone is a Queen', rules: all('q') },
  { name: 'Horse Kingdom', rules: all('n') },
  { name: 'Upside Down', rules: { p: 'q', q: 'p', n: 'b', b: 'n', r: 'k', k: 'r' } },
  { name: 'Speedrun Pawns', rules: { ...CLASSIC_RULES, p: 'r' } },
  { name: 'Pawn Gang', rules: { ...all('p'), k: 'k' } },
];

/** The pieces that move differently from classic chess, e.g. [['p', 'r'], ['k', 'n']]. */
export const cursedPairs = (r: Rules): [PieceType, PieceType][] =>
  PIECE_TYPES.filter((t) => r[t] !== t).map((t) => [t, r[t]]);

/** "♟→♜ ♚→♞": compact form for share text. */
export const cursedSummary = (r: Rules) =>
  PIECE_TYPES.filter((t) => r[t] !== t).map((t) => `${GLYPH[t]}→${GLYPH[r[t]]}`).join(' ') || 'classic (??)';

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

/** The meme caption for a move that just happened (null = say nothing). */
/**
 * `big` = larger text; `stay` = it stays on the board (only when the game is over).
 * Every other caption pops up and fades away by itself.
 */
export function captionFor(move: Move, status: Status, rerolled = false): { text: string; big: boolean; stay?: boolean } | null {
  if (status.kind === 'checkmate') return { text: `${COLOR_NAME[status.winner]} wins. touch grass 🌱`, big: true, stay: true };
  if (status.kind === 'stalemate') return { text: 'STALEMATE. nobody won. very sigma.', big: true, stay: true };
  if (status.kind === 'draw') return { text: `DRAW — ${status.reason}`, big: true, stay: true };
  if (rerolled) return { text: pick(CAPTIONS.chaos), big: true };
  if (move.promotion) return { text: pick(CAPTIONS.promo), big: false };
  if (move.captured) return { text: pick(CAPTIONS.capture), big: false };
  if (status.inCheck) return { text: pick(CAPTIONS.check), big: false };
  return null;
}
