// Leaderboard names. Anyone can pick one (no sign-in needed); the server checks every rule here.
// The list of blocked words is short on purpose: it catches the common slurs and swear words in English
// and Vietnamese, including l33t spellings and spaces or dots between letters. It is not a full
// moderation system; a name can still be cleared by the owner in the database.

export const NAME_MIN = 3;
export const NAME_MAX = 16;

/** Letters (any script, so Vietnamese works), digits, space, dot, dash, underscore. */
const ALLOWED = /^[\p{L}\p{M}\p{N} ._-]+$/u;

/** Blocked anywhere in the folded name: long enough that they are not hiding inside ordinary words. */
const BLOCKED_ANYWHERE = [
  'fuck', 'shit', 'cunt', 'bitch', 'pussy', 'whore', 'slut', 'nazi', 'hitler', 'nigg', 'faggot', 'retard',
  'porn', 'penis', 'vagina', 'asshole',
  'dume', 'duma', 'cailon', 'occho', 'dmm', 'vcl', 'vkl', 'dcm', 'clgt', // Vietnamese, accents folded away
];
/** Blocked only as a whole word, because they hide inside real words and names (grape, peacock, edit, Long). */
const BLOCKED_WORDS = new Set(['rape', 'cock', 'dick', 'fag', 'kys', 'dit', 'lon', 'cac', 'buoi', 'deo']);
/** Names that would look official or pose as the anonymous placeholder. */
const RESERVED = ['admin', 'moderator', 'mod', 'staff', 'official', 'system', 'support', 'brainrot', 'brainrotchess', 'owner', 'anon', 'anonymous', 'bot', 'null', 'undefined'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i' };

/** Lowercase, strip accents (đ -> d), undo l33t, keep letters only: "Đ.1.T" -> "dit". */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[0-9@$!]/g, (c) => LEET[c] ?? c)
    .replace(/[^a-z]/g, '');
}

export type NameCheck = { ok: true; name: string } | { ok: false; reason: string };

/** Clean up and check a name. On success returns the name as it will be stored and shown. */
export function checkName(raw: string): NameCheck {
  const name = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  const length = [...name].length;
  if (length < NAME_MIN || length > NAME_MAX) {
    return { ok: false, reason: `Names are ${NAME_MIN} to ${NAME_MAX} characters.` };
  }
  if (!ALLOWED.test(name)) return { ok: false, reason: 'Use letters, numbers, spaces, dots, dashes or underscores.' };
  if (!/\p{L}/u.test(name)) return { ok: false, reason: 'A name needs at least one letter.' };
  if (/^anon[-_ .]/i.test(name)) return { ok: false, reason: 'That name looks like an anonymous player.' };
  // Look-alike letters from two scripts ("Мagnus" with a Cyrillic М) could pose as another player.
  // Latin includes Vietnamese; any one other script on its own is fine.
  const letters = [...name].filter((c) => /\p{L}/u.test(c));
  if (letters.some((c) => /\p{Script=Latin}/u.test(c)) && letters.some((c) => !/\p{Script=Latin}/u.test(c))) {
    return { ok: false, reason: "Use one alphabet for a name: don't mix, say, Latin and Cyrillic letters." };
  }

  const whole = fold(name);
  if (RESERVED.some((r) => whole === r || (r.length >= 5 && whole.startsWith(r)))) {
    return { ok: false, reason: 'That name is reserved.' };
  }
  const words = name.split(/[ ._-]+/).map(fold).filter(Boolean);
  const bad = BLOCKED_ANYWHERE.some((w) => whole.includes(w)) || words.some((w) => BLOCKED_WORDS.has(w));
  if (bad) return { ok: false, reason: "That name isn't allowed. Try another one." };
  return { ok: true, name };
}
