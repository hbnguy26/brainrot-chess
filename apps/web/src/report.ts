// Anonymous usage statistics: when a game ends, or the player leaves it, the moves are sent to the
// server, which replays them and records the game. No names, no emails: only the anonymous id this
// browser already uses for the Daily Challenge. A failed report is dropped; the game never waits on it.
import type { GameReportRequest } from '@brainrot/contracts';
import type { GameState } from '@brainrot/engine';
import { getPlayerId } from './api';
import { movesOf } from './game-record';
import { encodeRules } from './meta';

const BASE: string = import.meta.env.VITE_API_URL ?? '';

export function buildReport(
  game: { gameId: string; mode: 'pvp' | 'bot'; opponent: GameReportRequest['opponent']; chaos: boolean },
  history: GameState[],
): GameReportRequest {
  const changes: GameReportRequest['changes'] = [];
  for (let i = 1; i < history.length; i++) {
    const code = encodeRules(history[i].rules);
    if (code !== encodeRules(history[i - 1].rules)) changes.push({ ply: i, rules: code });
  }
  return {
    playerId: getPlayerId(),
    gameId: game.gameId,
    mode: game.mode,
    opponent: game.mode === 'pvp' ? null : game.opponent,
    rules: encodeRules(history[0].rules),
    chaos: game.chaos,
    moves: movesOf(history).map((m) => [m.from, m.to] as [number, number]),
    changes,
  };
}

/** Fire and forget. keepalive lets the request finish while the tab is closing. */
export function sendReport(report: GameReportRequest) {
  try {
    void fetch(`${BASE}/api/games/report`, {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
    }).catch(() => {});
  } catch {
    // reporting must never break the game
  }
}
