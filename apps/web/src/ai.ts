// AI Level 1 in the browser: the trained network + hybrid MCTS (K3), run in a Web Worker
// (ai-worker.ts) on the player's own device. The worker, the ~15 MB runtime and the 1.9 MB model
// load only when someone picks the AI level, so they never slow down the normal game.
import { type GameState, type Move, legalMoves } from '@brainrot/engine';
import type { AiReply, AiRequest } from './ai-worker';

export const MODEL_URL = new URL(`${import.meta.env.BASE_URL}models/brainrot.onnx`, location.href).href;

/** True if a trained model has been shipped (public/models/brainrot.onnx). */
export async function modelAvailable(): Promise<boolean> {
  try {
    const r = await fetch(MODEL_URL, { method: 'HEAD' });
    // dev servers answer unknown paths with index.html
    return r.ok && !(r.headers.get('content-type') ?? '').includes('text/html');
  } catch {
    return false;
  }
}

let worker: Worker | null = null;
let pending: { id: number; resolve: (m: Move | null) => void; reject: (e: Error) => void; state: GameState } | null = null;
let nextId = 0;

function start(): Worker {
  const w = new Worker(new URL('./ai-worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<AiReply>) => {
    const r = e.data;
    if (!pending || r.id !== pending.id) return;
    const { resolve, reject, state } = pending;
    pending = null;
    if ('error' in r) return reject(new Error(r.error));
    resolve('none' in r ? null : legalMoves(state).find((m) => m.from === r.from && m.to === r.to) ?? null);
  };
  return w;
}

/** Stop a search in progress (Undo, Rematch, leaving the game). The model reloads from the browser cache. */
export function cancelAiMove() {
  if (!pending) return;
  worker?.terminate();
  worker = null;
  pending.resolve(null);
  pending = null;
}

export function aiMove(state: GameState): Promise<Move | null> {
  cancelAiMove();
  worker ??= start();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending = { id, resolve, reject, state };
    worker!.postMessage({ id, state, modelUrl: MODEL_URL } satisfies AiRequest);
  });
}
