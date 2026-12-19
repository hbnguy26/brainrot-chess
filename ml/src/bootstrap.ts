// Step 3: imitation data. An alpha-beta teacher plays itself on random TRAINING rulesets;
// every position becomes a record (state, move it chose, how the game ended).
// The network learns to imitate this teacher, then improves past it with self-play.
//
//   npm run ml:bootstrap -- [outDir=data/bootstrap] [--games 20000] [--depth 2] [--nodes 4000] [--hours 7.5] [--soft 1]
//
// data/bootstrap was made with depth 2, 4,000 nodes (the v1 teacher). The stronger teacher
// (depth 4, 150,000 nodes: 80% vs Hard) is ~25x slower, so this is built to run unattended
// overnight: --hours stops starting new games after that long, a game that fails is logged
// and skipped, and meta.json is rewritten as games finish, so a cut-off run is still usable.
import fs from 'node:fs';
import path from 'node:path';
import { seededRng } from '@brainrot/engine';
import { Pool } from './lib/pool';
import { FORMAT_V2, RECORD_SIZE_V2, RecordWriter } from './lib/records';
import { trainingRules } from './lib/rulesets';

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const root = path.resolve(import.meta.dirname, '..');
const outDir = path.resolve(root, argv[0] && !argv[0].startsWith('--') ? argv[0] : 'data/bootstrap');
if (fs.existsSync(path.join(outDir, 'meta.json'))) throw new Error(`${outDir} already has data: pick a new directory`);
const games = Number(flag('games', '20000'));
const DEPTH = Number(flag('depth', '2'));
const NODES = Number(flag('nodes', '4000'));
const OPENING = 4; // random opening plies: varied games, not recorded
const deadline = Date.now() + Number(flag('hours', '1000')) * 3600_000;
// --soft MARGIN: brainrot-v2 records (teacher score per position, every move within MARGIN points of the best)
const SOFT = argv.includes('--soft') ? Number(flag('soft', '1')) : 0;

const pool = new Pool();
const writer = new RecordWriter(outDir, {
  source: 'teacher', teacher: `alpha-beta depth ${DEPTH}, ${NODES} nodes, tuned params`, depth: DEPTH, nodes: NODES, openingPlies: OPENING,
  ...(SOFT ? { rootMargin: SOFT, valueTarget: 'teacher score tanh(score/3)', policyTarget: 'score loss vs best move, thousandths' } : {}),
}, 200_000, SOFT ? RECORD_SIZE_V2 : undefined, SOFT ? FORMAT_V2 : undefined);
const rng = seededRng(`bootstrap:${Date.now()}`);
const t0 = Date.now();
const results = { white: 0, black: 0, draw: 0, adjudicated: 0, plies: 0 };
let done = 0, failed = 0, next = 0, lastLog = 0;
const stamp = () => new Date().toLocaleTimeString('en-GB');
const status = (extra = {}) => ({ games: done, failedGames: failed, results, seconds: Math.round((Date.now() - t0) / 1000), ...extra });
console.log(`[${stamp()}] up to ${games} teacher games (depth ${DEPTH}, ${NODES} nodes) on ${pool.size} workers, ` +
  `stopping new games at ${new Date(deadline).toLocaleTimeString('en-GB')} -> ${path.relative(process.cwd(), outDir)}`);

// One loop per worker: take the next game until the target or the deadline.
await Promise.all(Array.from({ length: pool.size }, async () => {
  while (next < games && Date.now() < deadline) {
    const i = next++;
    try {
      const job = { rules: trainingRules(rng), seed: `boot:${t0}:${i}`, depth: DEPTH, nodeBudget: NODES, openingPlies: OPENING };
      const g = SOFT ? await pool.run('teacherGameV2', { ...job, margin: SOFT }) : await pool.run('teacherGame', job);
      writer.write(g.records);
      results[g.result === 1 ? 'white' : g.result === -1 ? 'black' : 'draw']++;
      if (g.adjudicated) results.adjudicated++;
      results.plies += g.plies;
      done++;
      if (Date.now() - lastLog > 60_000 || done === games) {
        lastLog = Date.now();
        writer.checkpoint(status({ finished: false }));
        const perHour = done / ((Date.now() - t0) / 3600_000);
        console.log(`[${stamp()}] ${done} games, ${writer.count} positions, ${perHour.toFixed(0)} games/h, ` +
          `avg ${(results.plies / done).toFixed(0)} plies, adjudicated ${((100 * results.adjudicated) / done).toFixed(0)}%`);
      }
    } catch (e) {
      failed++;
      console.error(`[${stamp()}] game ${i} failed, skipped:`, e instanceof Error ? e.message.split('\n')[0] : e);
    }
  }
}));
writer.close(status({ finished: true, stoppedBy: next >= games ? 'game target' : 'time limit' }));
console.log(`[${stamp()}] done:`, status());
await pool.close();
