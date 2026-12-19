// Step 6: does the network generalize? Play it against a fixed opponent on HELD-OUT
// rulesets (never used for tuning or training), colours swapped, and report the score
// with a 95% confidence interval. Optionally also on training rulesets, to see the gap.
//
//   npm run ml:arena -- runs/v1/model.onnx [--vs hard|medium|teacher|<other.onnx>] [--rulesets 50] [--sims 100] [--train-too]
//   npm run ml:arena -- teacher --vs hard      (baseline: a bot instead of a network)
//   npm run ml:arena -- ab:4:150000 --vs hard  (any alpha-beta bot: depth, node budget)
//   npm run ml:arena -- runs/v3/model.onnx --mix 0.5 --leaf-depth 1 --leaf-nodes 2000   (hybrid MCTS leaves)
//   --split train   evaluate on TRAINING rulesets only: use this while tuning, never tune on held-out
import fs from 'node:fs';
import path from 'node:path';
import { seededRng } from '@brainrot/engine';
import { Pool } from './lib/pool';
import { heldOutRules, trainingRules } from './lib/rulesets';
import { report } from './lib/stats';
import type { Hybrid, Opponent } from './lib/tasks';

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const root = path.resolve(import.meta.dirname, '..');
const BOTS = ['easy', 'medium', 'hard', 'expert', 'teacher'] as const;
/** A named bot, or `ab:<depth>:<nodes>` for any alpha-beta bot with tuned params. */
function parseBot(x: string): Opponent | null {
  if ((BOTS as readonly string[]).includes(x)) return { kind: x as (typeof BOTS)[number] };
  const m = /^ab:(\d+):(\d+)$/.exec(x);
  return m ? { kind: 'ab', depth: Number(m[1]), nodes: Number(m[2]) } : null;
}
const isBot = (x: string) => parseBot(x) !== null;
const playerArg = argv[0] ?? '';
const model = path.resolve(root, playerArg);
if (!isBot(playerArg) && !fs.existsSync(model)) throw new Error(`usage: npm run ml:arena -- <model.onnx|easy|medium|hard|expert|teacher> [--vs hard]  (got ${playerArg})`);
const vsArg = flag('vs', 'hard');
const sims = Number(flag('sims', '100'));
const rulesets = Number(flag('rulesets', '50'));
const mix = Number(flag('mix', '0'));
const hybrid: Hybrid | undefined = mix > 0
  ? { mix, depth: Number(flag('leaf-depth', '1')), nodes: Number(flag('leaf-nodes', '2000')), tt: argv.includes('--tt'), fast: argv.includes('--fast'), batch: Number(flag('batch', '1')), uniformPolicy: argv.includes('--uniform-policy') } : undefined;
const split = flag('split', 'held-out');
if (split !== 'held-out' && split !== 'train') throw new Error('--split held-out|train');
const vs: Opponent = parseBot(vsArg) ?? { kind: 'net', model: path.resolve(root, vsArg), sims };
const tag = hybrid ? `-mix${hybrid.mix}-d${hybrid.depth}-n${hybrid.nodes}${hybrid.tt ? '-tt' : ''}${hybrid.fast ? '-fast' : ''}${(hybrid.batch ?? 1) > 1 ? `-b${hybrid.batch}` : ''}${hybrid.uniformPolicy ? '-uniformpolicy' : ''}` : '';
const who = isBot(playerArg) ? playerArg : `${path.basename(model)} (${sims} sims${hybrid ? `, hybrid mix ${hybrid.mix} depth ${hybrid.depth} ${hybrid.nodes} nodes${hybrid.tt ? ' tt' : ''}${hybrid.fast ? ' fast' : ''}${(hybrid.batch ?? 1) > 1 ? ` batch ${hybrid.batch}` : ''}${hybrid.uniformPolicy ? ' UNIFORM POLICY' : ''}` : ''})`;

const pool = new Pool();
async function run(label: string, codes: string[]) {
  const t0 = Date.now();
  let done = 0;
  const tally = { w: 0, d: 0, l: 0 };
  const games = await Promise.all(codes.flatMap((rules, i) => [true, false].map(async (netWhite) => {
    const seed = `arena:${i}`;
    const r = isBot(playerArg)
      ? await pool.run('botMatch', { player: parseBot(playerArg)!, vs, playerWhite: netWhite, rules, seed })
      : await pool.run('netMatch', { model, sims, hybrid, vs, netWhite, rules, seed });
    tally[r.result === 1 ? 'w' : r.result === 0 ? 'd' : 'l']++;
    if (++done % 10 === 0) {
      console.log(`  ${label}: ${done}/${codes.length * 2} games (${((Date.now() - t0) / 1000).toFixed(0)}s), ` +
        `so far +${tally.w} =${tally.d} -${tally.l} (provisional, not a result)`);
    }
    return r;
  })));
  const count = (x: number) => games.filter((g) => g.result === x).length;
  const r = report(`${who} vs ${vsArg}, ${label}`, count(1), count(0), count(-1));
  const secs = (Date.now() - t0) / 1000, plies = games.reduce((n, g) => n + g.plies, 0);
  console.log(`\n${r.text}\n  adjudicated by material: ${games.filter((g) => g.adjudicated).length}/${games.length}` +
    `; ${plies} plies in ${secs.toFixed(0)}s (${((secs * pool.size * 1000) / plies).toFixed(0)} ms/ply per worker, both sides)`);
  return r;
}

console.log(`arena on ${pool.size} workers`);
const trainSet = () => {
  const rng = seededRng('arena:train:v1');
  return Array.from({ length: rulesets }, () => trainingRules(rng));
};
const results = split === 'train'
  ? [await run(`${rulesets} training rulesets`, trainSet())]
  : [await run(`${rulesets} held-out rulesets`, heldOutRules(rulesets))];
if (split === 'held-out' && argv.includes('--train-too')) results.push(await run(`${rulesets} training rulesets`, trainSet()));
const out = isBot(playerArg)
  ? path.join(root, 'runs', `arena-${playerArg.replaceAll(':', '-')}-vs-${path.basename(vsArg, '.onnx').replaceAll(':', '-')}.json`)
  : path.join(path.dirname(model), `arena-${path.basename(model, '.onnx')}-${sims}sims${tag}-vs-${path.basename(vsArg, '.onnx')}${split === 'train' ? '-trainsplit' : ''}.json`);
fs.writeFileSync(out, JSON.stringify({ player: isBot(playerArg) ? playerArg : path.relative(root, model), vs: vsArg, sims, hybrid, split, results, at: new Date().toISOString() }, null, 2));
console.log(`saved ${path.relative(process.cwd(), out)}`);
await pool.close();
