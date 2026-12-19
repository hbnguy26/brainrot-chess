// Verify an exported model gives the same outputs in onnxruntime-web as in PyTorch
// (export.py writes <model>.check.json). Catches layout/export mistakes before they
// silently ruin a match or the web game.
//
//   npm run ml:check -- runs/v1/model.onnx
import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-web';

ort.env.wasm.numThreads = 1;
const model = path.resolve(import.meta.dirname, '..', process.argv[2] ?? '');
const check = JSON.parse(fs.readFileSync(model.replace(/\.onnx$/, '.check.json'), 'utf8'));
const session = await ort.InferenceSession.create(fs.readFileSync(model), { executionProviders: ['wasm'] });
const out = await session.run({ planes: new ort.Tensor('float32', Float32Array.from(check.input), [2, 19, 8, 8]) });
const policy = out.policy.data as Float32Array, value = out.value.data as Float32Array;
let worst = 0;
for (let b = 0; b < 2; b++) {
  for (let i = 0; i < 16; i++) worst = Math.max(worst, Math.abs(policy[b * 4096 + i] - check.policy[b * 16 + i]));
  worst = Math.max(worst, Math.abs(value[b] - check.value[b]));
  const argmax = policy.subarray(b * 4096, (b + 1) * 4096).reduce((best, x, i, a) => (x > a[best] ? i : best), 0);
  if (argmax !== check.policyArgmax[b]) throw new Error(`policy argmax differs: ${argmax} vs ${check.policyArgmax[b]}`);
}
if (worst > 1e-3) throw new Error(`outputs differ from PyTorch by ${worst}`);
console.log(`ok: onnxruntime-web matches PyTorch (max diff ${worst.toExponential(1)})`);
