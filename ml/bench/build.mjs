// Builds bench/dist for `neon functions deploy`: the bundled handler, the model, and the
// two onnxruntime-web WASM files it loads at run time (the JS part of onnxruntime is bundled).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const out = path.join(here, 'dist');
const model = path.resolve(repo, process.argv[2] ?? 'ml/runs/v3/model.onnx');

fs.rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [path.join(here, 'function.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node24',
  outfile: path.join(out, 'index.mjs'),
});
fs.copyFileSync(model, path.join(out, 'model.onnx'));
const ortDist = path.join(repo, 'node_modules/onnxruntime-web/dist');
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) fs.copyFileSync(path.join(ortDist, f), path.join(out, f));
console.log(`built ${path.relative(repo, out)} (model ${path.relative(repo, model)})`);
