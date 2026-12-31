import { describe, expect, it } from 'vitest';
import { checkName } from './names';

const ok = (n: string) => checkName(n).ok;

describe('leaderboard names', () => {
  it('accepts ordinary names in any script, tidied up', () => {
    for (const n of ['Hieu', 'Nguyễn Văn A', 'knight_rider', 'Mr. Pawn', 'Di', 'Long', 'grape', 'Peacock', 'edit', 'Dickens'].filter((n) => [...n].length >= 3)) {
      expect(ok(n), n).toBe(true);
    }
    expect(checkName('  Magnus   the  Pawn ')).toEqual({ ok: true, name: 'Magnus the Pawn' });
  });

  it('enforces length and characters', () => {
    expect(ok('ab')).toBe(false);
    expect(ok('a'.repeat(17))).toBe(false);
    expect(ok('a'.repeat(16))).toBe(true);
    expect(ok('<script>')).toBe(false);
    expect(ok('hi\u200bthere')).toBe(false); // zero-width space
    expect(ok('12345')).toBe(false); // needs a letter
  });

  it('blocks slurs and swear words, also spelled with l33t, dots or accents', () => {
    for (const n of ['fuck', 'FuCk_you', 'f.u.c.k', 'sh1t head', 'đụ má', 'du ma', 'Địt', 'dit me', 'lồn', 'vcl', 'n1gger', 'rape', 'kys']) {
      expect(ok(n), n).toBe(false);
    }
  });

  it('blocks a few harmless words too, because accents are folded away (các = cặc): a known trade-off', () => {
    expect(ok('Các Mác')).toBe(false);
  });

  it('does not let a name pose as an anonymous player or the site', () => {
    for (const n of ['anon-1a2b', 'ANON_x', 'admin', 'Admin', 'Brainrot', 'BrainrotChess', 'brainrot official', 'Moderator']) {
      expect(ok(n), n).toBe(false);
    }
  });

  it('refuses look-alike letters from two alphabets, but allows any one alphabet', () => {
    expect(ok('\u041cagnus')).toBe(false); // Cyrillic М + Latin "agnus"
    expect(ok('p\u0430wn')).toBe(false); // Cyrillic а inside a Latin word
    expect(ok('Магнус')).toBe(true); // all Cyrillic
    expect(ok('王小明')).toBe(true); // all Han
    expect(ok('Trần Hiếu')).toBe(true); // Vietnamese is Latin
  });
});
