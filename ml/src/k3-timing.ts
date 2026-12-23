// Time per move of the AI level settings on this machine, one thread (same work as the Neon benchmark).
//   npm run ml:timing -- [--positions 12] [--levels k3,k3_400,net_only_400] [--model runs/v3/model.onnx]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { loadNet } from './lib/net';
import { BENCH_LEVELS, samplePositions, timeLevel } from './lib/timing';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };

const net = await loadNet(path.resolve(root, flag('model', 'runs/v3/model.onnx')));
const positions = samplePositions(Number(flag('positions', '12')), 'timing-v1');
console.log(`${os.cpus()[0].model}, node ${process.version}, ${positions.length} positions`);
for (const name of flag('levels', Object.keys(BENCH_LEVELS).join(',')).split(',')) {
  const r = await timeLevel(net, BENCH_LEVELS[name], positions);
  console.log(`${name.padEnd(14)} mean ${r.msMean} ms  median ${r.msMedian}  p90 ${r.msP90}  max ${r.msMax}`);
}
