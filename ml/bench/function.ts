// Neon Function that times the AI levels on Neon's own hardware (design: docs/ai-challenge-design.md §7).
// Built by bench/build.mjs into bench/dist with the model and the onnxruntime-web WASM files next to it.
//   GET /?levels=k3,k3_400,net_only_400&positions=8
//   GET /?probe&positions=8&sims=100   (determinism check, compare with the same call run locally)
import os from 'node:os';
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { type Evaluator, batchedEvaluator } from '@brainrot/engine';
import { BENCH_LEVELS, probe, samplePositions, timeLevel } from '../src/lib/timing';

ort.env.wasm.numThreads = 1; // same as the arena and the browser
// The WASM files sit next to index.mjs (bench/build.mjs copies them there).
ort.env.wasm.wasmPaths = {
  mjs: new URL('./ort-wasm-simd-threaded.mjs', import.meta.url).href,
  wasm: new URL('./ort-wasm-simd-threaded.wasm', import.meta.url).href,
};

let net: Promise<Evaluator> | null = null;
function loadNet(): Promise<Evaluator> {
  net ??= (async () => {
    const model = readFileSync(new URL('./model.onnx', import.meta.url));
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
    return batchedEvaluator(async (input, n) => {
      const out = await session.run({ planes: new ort.Tensor('float32', input, [n, 19, 8, 8]) });
      return { policy: out.policy.data as Float32Array, value: out.value.data as Float32Array };
    });
  })();
  return net;
}

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const names = (url.searchParams.get('levels') ?? 'k3').split(',').filter((n) => n in BENCH_LEVELS);
    const count = Math.min(20, Math.max(1, Number(url.searchParams.get('positions') ?? '8') || 8));
    const t0 = performance.now();
    const evaluator = await loadNet();
    const loadMs = Math.round(performance.now() - t0);
    const positions = samplePositions(count, 'timing-v1');
    if (url.searchParams.has('probe')) {
      const sims = Math.min(800, Number(url.searchParams.get('sims') ?? '100') || 100);
      return Response.json({ arch: process.arch, probe: await probe(evaluator, positions, { ...BENCH_LEVELS.k3, sims }) });
    }
    const results: Record<string, unknown> = {};
    for (const name of names) results[name] = await timeLevel(evaluator, BENCH_LEVELS[name], positions);
    return Response.json({
      cpu: os.cpus()[0]?.model, cores: os.cpus().length, arch: process.arch, node: process.version,
      modelLoadMs: loadMs, results,
    });
  },
};
