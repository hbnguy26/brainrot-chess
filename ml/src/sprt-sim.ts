// Simulated AI Challenge matches: how often does the SPRT pass a player of a given true strength,
// and after how many games? Used to choose and check the thresholds (docs/sprt.md).
//   npm run ml:sprt -- --s0 0.5 --s1 0.65 --alpha 0.05 --beta 0.05 --max-pairs 30 [--model pairs|games]
//                      [--prior 0.5] [--draw 0.25] [--bias 0.25] [--matches 100000] [--strengths 0.4,0.5,...]
//
// Game model (an assumption, stated so it can be questioned): each pair gets a ruleset whose color
// bias b is uniform in [-bias, +bias]. The player's expected score is p + b in one game and p - b in the
// other (clamped to [0, 1]), so the pair's average is p. A game is a draw with probability `draw`
// (less if the expected score is near 0 or 1), otherwise a win or a loss with the right mean.
import { type Pair, type SprtParams, bounds, mulberry32, sprtVerdict } from '@brainrot/engine';

const argv = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };

const params: SprtParams = {
  s0: Number(flag('s0', '0.5')), s1: Number(flag('s1', '0.65')),
  alpha: Number(flag('alpha', '0.05')), beta: Number(flag('beta', '0.05')),
  maxPairs: Number(flag('max-pairs', '30')), model: flag('model', 'pairs') as SprtParams['model'],
  prior: Number(flag('prior', '0.5')),
};
const draw = Number(flag('draw', '0.25'));
const bias = Number(flag('bias', '0.25'));
const matches = Number(flag('matches', '100000'));
const strengths = flag('strengths', '0.3,0.4,0.45,0.5,0.55,0.6,0.65,0.7,0.8,0.9').split(',').map(Number);
const rng = mulberry32(Number(flag('seed', '1')));

function game(expected: number): number {
  const e = Math.min(1, Math.max(0, expected));
  const d = Math.min(draw, 2 * Math.min(e, 1 - e));
  const win = e - d / 2;
  const u = rng();
  return u < win ? 1 : u < win + d ? 0.5 : 0;
}

function match(p: number) {
  const pairs: Pair[] = [];
  for (;;) {
    const b = (rng() * 2 - 1) * bias;
    pairs.push([game(p + b), game(p - b)]);
    const v = sprtVerdict(pairs, params);
    if (v !== 'continue') return { v, games: pairs.length * 2 };
  }
}

const { lower, upper } = bounds(params);
console.log(`SPRT ${JSON.stringify(params)}  bounds [${lower.toFixed(3)}, ${upper.toFixed(3)}]`);
console.log(`game model: draw ${draw}, ruleset color bias ±${bias}; ${matches} matches per strength\n`);
console.log('true score | pass   | fail   | not proven | games: mean  median  p95');
for (const p of strengths) {
  const n = { pass: 0, fail: 0, not_proven: 0 };
  const games: number[] = [];
  for (let i = 0; i < matches; i++) {
    const r = match(p);
    n[r.v as keyof typeof n]++;
    games.push(r.games);
  }
  games.sort((a, b) => a - b);
  const pct = (k: number) => `${((100 * k) / matches).toFixed(2)}%`.padStart(7);
  const mean = games.reduce((a, b) => a + b, 0) / matches;
  console.log(`${p.toFixed(2).padStart(10)} | ${pct(n.pass)} | ${pct(n.fail)} | ${pct(n.not_proven).padStart(10)} | ${mean.toFixed(1).padStart(11)}  ${String(games[matches >> 1]).padStart(6)}  ${String(games[Math.floor(matches * 0.95)]).padStart(4)}`);
}
