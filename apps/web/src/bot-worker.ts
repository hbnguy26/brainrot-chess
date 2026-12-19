// Runs the search bots off the main thread, so the board stays responsive while Expert thinks.
import { type Difficulty, type GameState, botMove } from '@brainrot/engine';

export interface BotRequest { id: number; state: GameState; level: Difficulty; timeLimitMs: number }
export type BotReply = { id: number; from: number; to: number } | { id: number; none: true };

self.onmessage = (e: MessageEvent<BotRequest>) => {
  const { id, state, level, timeLimitMs } = e.data;
  const m = botMove(state, level, Math.random, { timeLimitMs });
  postMessage((m ? { id, from: m.from, to: m.to } : { id, none: true }) satisfies BotReply);
};
