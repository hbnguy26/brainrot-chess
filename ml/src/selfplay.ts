// Step 5: one self-play generation. The current network plays itself with MCTS on random
// TRAINING rulesets; the visit counts become better policy targets than the raw network,
// so training on them makes the next network stronger.
//
//   npm run ml:selfplay -- runs/v1/model.onnx data/sp-1 [--games 2000] [--sims 200] [--hours 7.5]
//
// Built to run unattended overnight: --hours stops starting new games after that long,
// a game that fails is logged and skipped, and meta.json is rewritten after every batch,
// so whatever finished is usable even if the run is cut off.
import fs from 'node:fs';
import path from 'node:path';
import { seededRng } from '@brainrot/engine';
import { Pool } from './lib/pool';
import { RecordWriter } from './lib/records';
import { trainingRules } from './lib/rulesets';

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const root = path.resolve(import.meta.dirname, '..');
const model = path.resolve(root, argv[0] ?? '');
if (!argv[0] || !argv[1] || !fs.existsSync(model)) throw new Error('usage: npm run ml:selfplay -- <model.onnx> <outDir> [--games 2000] [--sims 200] [--hours 7.5]');
const outDir = path.resolve(root, argv[1]);
if (fs.existsSync(path.join(outDir, 'meta.json'))) throw new Error(`${outDir} already has data: pick a new directory`);
const games = Number(flag('games', '2000'));
const sims = Number(flag('sims', '100'));
const deadline = Date.now() + Number(flag('hours', '1000')) * 3600_000;
const PER_TASK = 8; // games played at once inside one worker, sharing network calls
const TEMPERATURE_PLIES = 12; // vary the openings, then play the best moves

const pool = new Pool();
const meta = { source: 'selfplay', model: path.relative(root, model), sims, temperaturePlies: TEMPERATURE_PLIES };
const writer = new RecordWriter(outDir, meta);
const rng = seededRng(`selfplay:${Date.now()}`);
const t0 = Date.now();
const totals = { white: 0, black: 0, draw: 0, adjudicated: 0, plies: 0 };
let done = 0, failed = 0, next = 0;
const tasks = Math.ceil(games / PER_TASK);
const stamp = () => new Date().toLocaleTimeString('en-GB');
const status = (extra = {}) => ({ games: done, failedTasks: failed, results: totals, seconds: Math.round((Date.now() - t0) / 1000), ...extra });
console.log(`[${stamp()}] up to ${games} self-play games (${sims} sims/move) on ${pool.size} workers, ` +
  `stopping new games at ${new Date(deadline).toLocaleTimeString('en-GB')} -> ${path.relative(process.cwd(), outDir)}`);

// One loop per worker: take the next batch of games until the target or the deadline.
await Promise.all(Array.from({ length: pool.size }, async () => {
  while (next < tasks && Date.now() < deadline) {
    const t = next++;
    const rules = Array.from({ length: Math.min(PER_TASK, games - t * PER_TASK) }, () => trainingRules(rng));
    try {
      const r = await pool.run('selfplayGames', { model, rules, seed: `sp:${t0}:${t}`, sims, temperaturePlies: TEMPERATURE_PLIES });
      writer.write(r.records);
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r.results[k];
      done += rules.length;
      writer.checkpoint(status({ finished: false }));
      const perHour = done / ((Date.now() - t0) / 3600_000);
      console.log(`[${stamp()}] ${done} games, ${writer.count} positions, ${perHour.toFixed(0)} games/h, ` +
        `avg ${(totals.plies / done).toFixed(0)} plies, adjudicated ${((100 * totals.adjudicated) / done).toFixed(0)}%`);
    } catch (e) {
      failed++;
      console.error(`[${stamp()}] batch ${t} failed, skipped:`, e instanceof Error ? e.message.split('\n')[0] : e);
    }
  }
}));
writer.close(status({ finished: true, stoppedBy: next >= tasks ? 'game target' : 'time limit' }));
console.log(`[${stamp()}] done:`, status());
await pool.close();
