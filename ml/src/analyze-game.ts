// Analyze a game a player copied from the web app ("Copy game" -> Replay code). For every move of the
// AI side: a deep alpha-beta check of how much the move lost, and for the bad ones, what K3 itself saw
// (network prior, visit counts, root value) and whether its leaf searches finished their depth.
//   npx tsx src/analyze-game.ts "v1;pnbrqk;12-28,62-45,..." [--side b] [--threshold 1.5]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AI_LEVEL_1, type GameState, hybridLeafValue, type Move, TUNED_PARAMS, TranspositionTable, aiSearch, decodeRules, encodeState,
  isHeldOut, legalMoves, makeMove, moveIndex, newGame, search,
} from '@brainrot/engine';
import { loadNet } from './lib/net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const side = flag('side', 'b');
const threshold = Number(flag('threshold', '1.5'));

const [v, code, moveList, changes = ''] = argv[0].replace(/^Replay code:\s*/, '').split(';');
if (v !== 'v1') throw new Error('unknown replay code version');
const rules = decodeRules(code);
if (!rules) throw new Error('bad rules code');
const at = new Map(changes.split(',').filter(Boolean).map((c) => c.split('=') as [string, string]));

const sq = (s: number) => 'abcdefgh'[s % 8] + (Math.floor(s / 8) + 1);
const LETTER: Record<string, string> = { p: '', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' };
const name = (_s: GameState, m: Move) => `${LETTER[m.piece.type]}${sq(m.from)}${m.captured ? 'x' : '-'}${sq(m.to)}`;

// replay (rules may change mid-game in Chaos mode, as "ply=code" in the 4th field or "from-to=code" inline)
const states: GameState[] = [newGame(rules)];
const moves: Move[] = [];
moveList.split(',').filter(Boolean).forEach((tok, i) => {
  const [mv, inline] = tok.split('=');
  const [from, to] = mv.split('-').map(Number);
  const s = states[states.length - 1];
  const m = legalMoves(s).find((m) => m.from === from && m.to === to);
  if (!m) throw new Error(`illegal move at ply ${i + 1}: ${tok}`);
  let next = makeMove(s, m);
  const r = inline ?? at.get(String(i + 1));
  if (r) next = { ...next, rules: decodeRules(r)! };
  moves.push(m); states.push(next);
});

console.log(`Rules ${code}${isHeldOut(rules) ? ' (HELD-OUT ruleset)' : ' (training ruleset)'}, ${moves.length} plies`);
console.log(moves.map((m, i) => (i % 2 ? '' : `${i / 2 + 1}. `) + name(states[i], m)).join(' '));

// deep check: Expert-like depth, full evaluation, scores in pawns for the side to move
const deep = (s: GameState, depth: number) => search(s, { depth, params: TUNED_PARAMS, nodeBudget: 400_000 });
const bad: number[] = [];
console.log(`\nPly  Move         best    played  loss   (depth-4 alpha-beta, pawns, ${side === 'b' ? 'Black' : 'White'}'s view)`);
for (let i = 0; i < moves.length; i++) {
  if (states[i].turn !== side) continue;
  const before = deep(states[i], 4);
  const after = deep(states[i + 1], 3);
  const played = -after.score;
  const loss = before.score - played;
  const flagged = loss >= threshold;
  if (flagged) bad.push(i);
  console.log(`${String(i + 1).padStart(3)}  ${name(states[i], moves[i]).padEnd(11)} ${before.score.toFixed(1).padStart(6)}  ${played.toFixed(1).padStart(6)}  ${loss.toFixed(1).padStart(5)}${flagged ? `  <- best was ${before.move ? name(states[i], before.move) : '?'}` : ''}`);
}

// for the bad moves: what did K3 see?
const net = await loadNet(path.resolve(root, 'runs/v3/model.onnx'));
for (const i of bad) {
  const s = states[i];
  const out = await net(encodeState(s));
  const legal = legalMoves(s);
  const black = s.turn === 'b';
  const logits = legal.map((m) => out.logits[moveIndex(m, black)]);
  const mx = Math.max(...logits);
  const ex = logits.map((l) => Math.exp(l - mx));
  const sum = ex.reduce((a, b) => a + b, 0);
  const prior = (m: Move) => ex[legal.findIndex((x) => x.from === m.from && x.to === m.to)] / sum;
  const res = await aiSearch(s, net, AI_LEVEL_1, new TranspositionTable());
  const total = res.visits.reduce((a, b) => a + b, 0);
  const ranked = res.moves.map((m, k) => ({ m, n: res.visits[k] })).sort((a, b) => b.n - a.n);
  const played = moves[i];
  const pv = ranked.find((r) => r.m.from === played.from && r.m.to === played.to)?.n ?? 0;
  // the leaf search K3 runs on the position after its move: did it finish depth 2 in 4,000 nodes?
  const leaf = search(states[i + 1], { depth: AI_LEVEL_1.leafDepth, params: TUNED_PARAMS, nodeBudget: AI_LEVEL_1.leafNodes, fastHorizon: true, materialOnly: true });
  console.log(`\nPly ${i + 1} ${name(s, played)}: network value ${out.value.toFixed(2)}, K3 root value ${res.value.toFixed(2)}`);
  console.log(`  played move: prior ${(prior(played) * 100).toFixed(1)}%, ${pv} of ${total} visits`);
  console.log(`  K3 now: ${ranked.slice(0, 5).map((r) => `${name(s, r.m)} ${r.n} (P ${(prior(r.m) * 100).toFixed(0)}%)`).join(', ')}`);
  console.log(`  leaf search after the move: finished depth ${leaf.depth} of ${AI_LEVEL_1.leafDepth}, ${leaf.nodes} nodes, score ${(-leaf.score).toFixed(1)} for the mover`);
  // the two opinions K3 averages at a leaf, for the played move and for the deep search's best move
  const best = deep(s, 4).move;
  for (const [label, m] of [['played', played], ['deep best', best]] as const) {
    if (!m) continue;
    const after = makeMove(s, m);
    const nv = -(await net(encodeState(after))).value; // mover's view
    const ab = -hybridLeafValue(after, AI_LEVEL_1, new TranspositionTable());
    const n = ranked.find((r) => r.m.from === m.from && r.m.to === m.to)?.n ?? 0;
    console.log(`  ${label.padEnd(9)} ${name(s, m).padEnd(10)} P ${(prior(m) * 100).toFixed(1).padStart(5)}%  visits ${String(n).padStart(3)}  network ${nv.toFixed(2).padStart(5)}  look-ahead ${ab.toFixed(3).padStart(6)}  leaf value ${(0.5 * nv + 0.5 * ab).toFixed(2).padStart(5)}`);
  }
}
