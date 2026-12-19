// Asks the bot worker for a move. One worker, one question at a time: a newer question (Undo,
// Rematch) replaces an older one by restarting the worker, so a long Expert search never blocks it.
import { type Difficulty, type GameState, type Move, botMove, legalMoves } from '@brainrot/engine';
import type { BotReply, BotRequest } from './bot-worker';

/** Expert stops thinking after this long even on a slow phone (it usually needs ~1 s on a laptop). */
export const TIME_LIMIT_MS = 3000;

let worker: Worker | null = null;
let pending: { id: number; resolve: (m: Move | null) => void; state: GameState } | null = null;
let nextId = 0;

function start(): Worker {
  const w = new Worker(new URL('./bot-worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<BotReply>) => {
    const r = e.data;
    if (!pending || r.id !== pending.id) return;
    const { resolve, state } = pending;
    pending = null;
    // the worker sends squares; hand back the main thread's own Move object
    resolve('none' in r ? null : legalMoves(state).find((m) => m.from === r.from && m.to === r.to) ?? null);
  };
  return w;
}

export function botMoveAsync(state: GameState, level: Difficulty): Promise<Move | null> {
  if (typeof Worker === 'undefined') return Promise.resolve(botMove(state, level, Math.random, { timeLimitMs: TIME_LIMIT_MS }));
  if (pending) {
    // a question is still being worked on: drop it and its worker
    worker?.terminate();
    worker = null;
    pending.resolve(null);
    pending = null;
  }
  worker ??= start();
  const id = nextId++;
  return new Promise((resolve) => {
    pending = { id, resolve, state };
    worker!.postMessage({ id, state, level, timeLimitMs: TIME_LIMIT_MS } satisfies BotRequest);
  });
}

/** Stop any search in progress (the answer is no longer wanted). */
export function cancelBotMove() {
  if (!pending) return;
  worker?.terminate();
  worker = null;
  pending.resolve(null);
  pending = null;
}
