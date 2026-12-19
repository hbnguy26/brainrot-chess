// Level 3 in the browser: the trained network + MCTS, run on the player's own device
// (onnxruntime-web, WebAssembly). Loaded only when someone picks the AI level, so the
// ~4 MB runtime never slows down the normal game.
import { type Evaluator, type GameState, type Move, batchedEvaluator, mcts, pickByVisits } from '@brainrot/engine';

export const MODEL_URL = `${import.meta.env.BASE_URL}models/brainrot.onnx`;
const SIMULATIONS = 200;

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

let net: Promise<Evaluator> | null = null;

function loadNet(): Promise<Evaluator> {
  net ??= (async () => {
    const [ort, { default: wasm }, { default: mjs }] = await Promise.all([
      import('onnxruntime-web/wasm'),
      import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url'),
      import('onnxruntime-web/ort-wasm-simd-threaded.mjs?url'),
    ]);
    ort.env.wasm.wasmPaths = { wasm, mjs };
    ort.env.wasm.numThreads = 1; // multi-threading needs cross-origin isolation headers
    const session = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'] });
    return batchedEvaluator(async (input, n) => {
      const out = await session.run({ planes: new ort.Tensor('float32', input, [n, 19, 8, 8]) });
      return { policy: out.policy.data as Float32Array, value: out.value.data as Float32Array };
    });
  })();
  net.catch(() => (net = null)); // allow a retry after a failed download
  return net;
}

export async function aiMove(state: GameState): Promise<Move | null> {
  const res = await mcts(state, await loadNet(), { simulations: SIMULATIONS });
  return pickByVisits(res, 0, Math.random);
}
