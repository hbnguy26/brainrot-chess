// Real numbers for the AI Level 1 explainer page: one position on a training ruleset, what the network
// sees (19 planes), what it says (policy over legal moves, value), and how K3's search spends its
// simulations (visit counts after 8, 16, ... 800 simulations, each a fresh deterministic run).
//   npx tsx src/explainer-data.ts [--seed explainer-v1] [--pick 0] > out.json
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AI_LEVEL_1, TranspositionTable, aiSearch, encodeState, hybridLeafValue, isHeldOut, legalMoves, moveIndex,
} from '@brainrot/engine';
import { loadNet } from './lib/net';
import { samplePositions } from './lib/timing';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };

const net = await loadNet(path.resolve(root, 'runs/v3/model.onnx'));
const positions = samplePositions(8, flag('seed', 'explainer-v1'));
const state = positions[Number(flag('pick', '0'))];
if (isHeldOut(state.rules)) throw new Error('held-out ruleset');

const planes = encodeState(state);
const out = await net(planes);
const black = state.turn === 'b';
const moves = legalMoves(state);
const logits = moves.map((m) => out.logits[moveIndex(m, black)]);
const mx = Math.max(...logits);
const ex = logits.map((l) => Math.exp(l - mx));
const sum = ex.reduce((a, b) => a + b, 0);
const key = (m: { from: number; to: number; promotion?: unknown }) => `${m.from}-${m.to}${typeof m.promotion === 'string' ? m.promotion : ''}`;

const checkpoints = [8, 16, 32, 64, 128, 256, 400, 800];
const runs: { sims: number; visits: Record<string, number>; value: number; ms: number }[] = [];
for (const sims of checkpoints) {
  const t0 = performance.now();
  const r = await aiSearch(state, net, { ...AI_LEVEL_1, sims }, new TranspositionTable());
  const visits: Record<string, number> = {};
  r.moves.forEach((m, i) => { if (r.visits[i]) visits[key(m)] = r.visits[i]; });
  runs.push({ sims, visits, value: r.value, ms: Math.round(performance.now() - t0) });
}

console.log(JSON.stringify({
  board: state.board.map((p) => (p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.')).join(''),
  turn: state.turn,
  rules: state.rules,
  planes: Array.from({ length: 19 }, (_, k) => Array.from(planes.slice(k * 64, k * 64 + 64)).join('')),
  value: out.value,
  abValue: hybridLeafValue(state, AI_LEVEL_1, new TranspositionTable()),
  moves: moves.map((m, i) => ({ m: key(m), from: m.from, to: m.to, p: ex[i] / sum, capture: !!state.board[m.to] })),
  runs,
}));
