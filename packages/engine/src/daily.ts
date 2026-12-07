import type { Status } from './chess';

export type GameResult = 'white' | 'black' | 'draw';

/** Map a finished status to a stored result. Returns null while the game is still on. */
export function resultOf(status: Status): { result: GameResult; endReason: string } | null {
  switch (status.kind) {
    case 'playing':
      return null;
    case 'checkmate':
      return { result: status.winner === 'w' ? 'white' : 'black', endReason: 'checkmate' };
    case 'stalemate':
      return { result: 'draw', endReason: 'stalemate' };
    case 'draw':
      return { result: 'draw', endReason: status.reason };
  }
}

/**
 * Daily Challenge score (the human always plays White). Higher is better:
 *   any win  > any draw > any loss
 *   win:  fewer plies is better
 *   loss: surviving longer is better
 */
export function dailyScore(result: GameResult, plies: number): number {
  if (result === 'white') return 3_000_000 - plies;
  if (result === 'draw') return 2_000_000;
  return 1_000_000 + plies;
}
