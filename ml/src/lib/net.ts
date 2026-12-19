import fs from 'node:fs';
import { type Evaluator, batchedEvaluator } from '@brainrot/engine';
import * as ort from 'onnxruntime-web';

// The same WebAssembly runtime the browser uses, so matches measure what players get.
// One thread per worker: the pool already uses every core.
ort.env.wasm.numThreads = 1;

const cache = new Map<string, Promise<Evaluator>>();

/** Load an exported model (ml/train/export.py) once per worker. */
export function loadNet(modelPath: string): Promise<Evaluator> {
  let net = cache.get(modelPath);
  if (!net) {
    net = (async () => {
      const session = await ort.InferenceSession.create(fs.readFileSync(modelPath), { executionProviders: ['wasm'] });
      return batchedEvaluator(async (input, n) => {
        const out = await session.run({ planes: new ort.Tensor('float32', input, [n, 19, 8, 8]) });
        return { policy: out.policy.data as Float32Array, value: out.value.data as Float32Array };
      });
    })();
    cache.set(modelPath, net);
  }
  return net;
}
