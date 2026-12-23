// AI Level 1 (K3) off the main thread: the network (onnxruntime-web, WebAssembly) and the hybrid
// search run here, so the board stays responsive during the several seconds a move takes.
import {
  AI_LEVEL_1, type Evaluator, type GameState, TranspositionTable, aiSearch, batchedEvaluator, encodeRules, pickByVisits,
} from '@brainrot/engine';

export interface AiRequest { id: number; state: GameState; modelUrl: string }
export type AiReply = { id: number; from: number; to: number } | { id: number; none: true } | { id: number; error: string };

let net: Promise<Evaluator> | null = null;

function loadNet(modelUrl: string): Promise<Evaluator> {
  net ??= (async () => {
    const [ort, { default: wasm }, { default: mjs }] = await Promise.all([
      import('onnxruntime-web/wasm'),
      import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url'),
      import('onnxruntime-web/ort-wasm-simd-threaded.mjs?url'),
    ]);
    ort.env.wasm.wasmPaths = { wasm, mjs };
    ort.env.wasm.numThreads = 1; // multi-threading needs cross-origin isolation headers; also what was measured
    const session = await ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
    return batchedEvaluator(async (input, n) => {
      const out = await session.run({ planes: new ort.Tensor('float32', input, [n, 19, 8, 8]) });
      return { policy: out.policy.data as Float32Array, value: out.value.data as Float32Array };
    });
  })();
  net.catch(() => (net = null)); // allow a retry after a failed download
  return net;
}

// One table for the whole game, as in the arena; a new one when the rules change (Chaos mode),
// because its keys do not include the rules.
let tt = new TranspositionTable();
let ttRules = '';

self.onmessage = async (e: MessageEvent<AiRequest>) => {
  const { id, state, modelUrl } = e.data;
  try {
    const code = encodeRules(state.rules);
    if (code !== ttRules) { tt = new TranspositionTable(); ttRules = code; }
    const res = await aiSearch(state, await loadNet(modelUrl), AI_LEVEL_1, tt);
    const m = pickByVisits(res, 0, Math.random);
    postMessage((m ? { id, from: m.from, to: m.to } : { id, none: true }) satisfies AiReply);
  } catch (err) {
    postMessage({ id, error: String(err) } satisfies AiReply);
  }
};
