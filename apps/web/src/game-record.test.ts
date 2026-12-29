import { describe, expect, it } from 'vitest';
import { CLASSIC_RULES, type GameState, botMove, decodeRules, encodeRules, legalMoves, makeMove, newGame, seededRng } from '@brainrot/engine';
import { gameText, movesOf } from './game-record';

function playGame(plies: number, seed: string, chaosAt?: number): GameState[] {
  const rng = seededRng(seed);
  const h = [newGame(decodeRules('nnbrqk')!)];
  for (let i = 0; i < plies; i++) {
    const s = h[h.length - 1];
    const m = botMove(s, 'easy', rng);
    if (!m) break;
    let next = makeMove(s, m);
    if (i + 1 === chaosAt) next = { ...next, rules: CLASSIC_RULES };
    h.push(next);
  }
  return h;
}

/** Rebuild a game from the "Replay code" line, the way an analysis script would. */
function replay(text: string): GameState {
  const [, code, moves, changes] = text.split('\n').at(-1)!.replace('Replay code: ', '').split(';');
  const at = new Map(changes ? changes.split(',').map((c) => c.split('=') as [string, string]) : []);
  let s = newGame(decodeRules(code)!);
  moves.split(',').filter(Boolean).forEach((mv, i) => {
    const [from, to] = mv.split('-').map(Number);
    const m = legalMoves(s).find((m) => m.from === from && m.to === to)!;
    s = makeMove(s, m);
    const r = at.get(String(i + 1));
    if (r) s = { ...s, rules: decodeRules(r)! };
  });
  return s;
}

describe('game record', () => {
  it('recovers every move from the history', () => {
    const h = playGame(30, 'rec-1');
    const moves = movesOf(h);
    expect(moves).toHaveLength(h.length - 1);
    moves.forEach((m, i) => expect(makeMove(h[i], m).board).toEqual(h[i + 1].board));
  });

  it('replay code rebuilds the exact final position, chaos changes included', () => {
    const h = playGame(24, 'rec-2', 6);
    const text = gameText({ rules: h[0].rules, chaos: true, black: 'AI Level 1' }, h);
    expect(text).toContain('Rules: nnbrqk (Pawn moves like Knight)');
    expect(text).toContain('{rules now pnbrqk}');
    const end = replay(text);
    expect(end.board).toEqual(h[h.length - 1].board);
    expect(encodeRules(end.rules)).toBe(encodeRules(h[h.length - 1].rules));
  });

  it('survives a JSON round trip, as saved on the device', () => {
    const h = playGame(10, 'rec-3');
    const back = JSON.parse(JSON.stringify(h)) as GameState[];
    expect(movesOf(back)).toHaveLength(h.length - 1);
  });
});
