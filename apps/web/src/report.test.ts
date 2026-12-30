import { GameReportRequest } from '@brainrot/contracts';
import { CLASSIC_RULES, type GameState, botMove, decodeRules, makeMove, newGame, seededRng } from '@brainrot/engine';
import { describe, expect, it } from 'vitest';
import { buildReport } from './report';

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

const GAME = '33333333-3333-4333-8333-333333333333';

describe('game report', () => {
  it('matches the API contract and lists the Chaos rule changes', () => {
    const h = playGame(12, 'rep-1', 6);
    const r = buildReport({ gameId: GAME, mode: 'bot', opponent: 'ai1', chaos: true }, h);
    expect(GameReportRequest.safeParse(r).success).toBe(true);
    expect(r.rules).toBe('nnbrqk');
    expect(r.moves).toHaveLength(h.length - 1);
    expect(r.changes).toEqual([{ ply: 6, rules: 'pnbrqk' }]);
  });

  it('sends no opponent for a two-player game', () => {
    const r = buildReport({ gameId: GAME, mode: 'pvp', opponent: 'hard', chaos: false }, playGame(4, 'rep-2'));
    expect(r.opponent).toBeNull();
    expect(GameReportRequest.safeParse(r).success).toBe(true);
  });
});
