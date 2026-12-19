// Level 2: tune the evaluation weights by self-play on random TRAINING rulesets (SPSA),
// then check on HELD-OUT rulesets that the tuned bot beats the hand-picked one.
//
//   npm run ml:tune -- [iterations=60] [gamesPerIteration=22]
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_PARAMS, type EvalParams, PARAM_KEYS, seededRng } from '@brainrot/engine';
import { Pool } from './lib/pool';
import { heldOutRules, trainingRules } from './lib/rulesets';
import { report } from './lib/stats';

const iterations = Number(process.argv[2] ?? 60);
const gamesPerIter = Number(process.argv[3] ?? 22);
const VALIDATION_RULESETS = 200;
const DEPTH = 2, NODES = 3_000; // cheap games: tuning needs many, not deep ones

/** How far each weight is nudged when testing a direction, and its allowed range. */
const STEP: EvalParams = { valueExp: 0.15, mobility: 0.02, pawnAdvance: 0.05, kingPressure: 0.08 };
const RANGE: Record<keyof EvalParams, [number, number]> = {
  valueExp: [0.3, 1.8], mobility: [0, 0.3], pawnAdvance: [0, 0.6], kingPressure: [0, 1],
};

const runs = path.resolve(import.meta.dirname, '../runs');
fs.mkdirSync(runs, { recursive: true });
const log = fs.createWriteStream(path.join(runs, 'tune.jsonl'), { flags: 'a' });

const rng = seededRng(`tune:${Date.now()}`);

const pool = new Pool();
console.log(`tuning on ${pool.size} workers: ${iterations} iterations x ${gamesPerIter} games`);

/** Play pairs of games (colours swapped, same opening); returns a's average result in [-1, 1]. */
async function match(a: EvalParams, b: EvalParams, rulesets: string[], tag: string) {
  const games = rulesets.flatMap((rules, i) =>
    [true, false].map((aWhite) =>
      pool.run('paramsMatch', { a, b, aWhite, rules, seed: `${tag}:${i}`, depth: DEPTH, nodeBudget: NODES })));
  return Promise.all(games);
}

let theta: EvalParams = { ...DEFAULT_PARAMS };
const t0 = Date.now();
for (let k = 0; k < iterations; k++) {
  // SPSA: nudge every weight up or down at random, play theta+delta against theta-delta,
  // and move theta toward whichever side won. Step sizes shrink over time.
  const gain = 1 / Math.pow(1 + k / 10, 0.6);
  const delta = {} as EvalParams;
  for (const key of PARAM_KEYS) delta[key] = (rng() < 0.5 ? -1 : 1) * STEP[key];
  const plus = {} as EvalParams, minus = {} as EvalParams;
  for (const key of PARAM_KEYS) (plus[key] = theta[key] + delta[key]), (minus[key] = theta[key] - delta[key]);

  const results = await match(plus, minus, Array.from({ length: gamesPerIter / 2 }, () => trainingRules(rng)), `it${k}`);
  const s = results.reduce((a, r) => a + r.result, 0) / results.length;
  for (const key of PARAM_KEYS) {
    const [lo, hi] = RANGE[key];
    theta[key] = Math.min(hi, Math.max(lo, theta[key] + gain * s * delta[key]));
  }
  for (const key of PARAM_KEYS) theta[key] = +theta[key].toFixed(4);
  log.write(JSON.stringify({ k, s, theta }) + '\n');
  const eta = ((Date.now() - t0) / (k + 1)) * (iterations - k - 1) / 60000;
  console.log(`#${k + 1} plus-vs-minus ${s >= 0 ? '+' : ''}${s.toFixed(2)}  theta ${JSON.stringify(theta)}  (~${eta.toFixed(1)} min left)`);
}

// Validation on rulesets the tuner never saw.
const results = await match(theta, DEFAULT_PARAMS, heldOutRules(VALIDATION_RULESETS), 'validate');
const r = report('tuned vs hand-picked, held-out rulesets',
  results.filter((x) => x.result === 1).length, results.filter((x) => x.result === 0).length,
  results.filter((x) => x.result === -1).length);
console.log(r.text);
console.log(`adjudicated by material after 160 plies: ${results.filter((x) => x.adjudicated).length}/${results.length}`);
log.write(JSON.stringify({ validation: r, theta }) + '\n');

// Only ship weights that are better with 95% confidence, not just lucky.
if (r.low > 0.5) {
  const file = path.resolve(import.meta.dirname, '../../packages/engine/src/tuned-params.ts');
  fs.writeFileSync(file, `import type { EvalParams } from './search';

// Level 2: written by \`npm run ml:tune\` (SPSA self-play on random training rulesets).
// Validation on ${results.length} games over ${VALIDATION_RULESETS} held-out rulesets vs the hand-picked weights:
//   ${r.text.replace(/^[^:]+: /, '')}
export const TUNED_PARAMS: EvalParams = ${JSON.stringify(theta).replace(/"/g, '').replace(/,/g, ', ').replace(/:/g, ': ').replace('{', '{ ').replace('}', ' }')};
`);
  console.log(`wrote ${path.relative(process.cwd(), file)}`);
} else {
  console.log('not clearly better than the hand-picked weights on held-out rules: tuned-params.ts left unchanged');
}
await pool.close();
