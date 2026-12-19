// Exact search outputs on many positions: run before and after an engine speed-up, outputs must be identical.
import fs from 'node:fs';
import { DEFAULT_PARAMS, TUNED_PARAMS, decodeRules, evaluate, legalMoves, makeMove, newGame, search, seededRng, type GameState } from '@brainrot/engine';
import { trainingRules, heldOutRules } from './lib/rulesets';
const rng = seededRng('golden:v1');
const positions: GameState[] = [];
const rules = [...heldOutRules(10), ...Array.from({ length: 30 }, () => trainingRules(rng))];
for (const code of rules) {
  let s = newGame(decodeRules(code)!);
  for (let ply = 0; ply < 70; ply++) {
    const moves = legalMoves(s);
    if (!moves.length) break;
    if (ply % 5 === 0) positions.push(s);
    s = makeMove(s, moves[Math.floor(rng() * moves.length)]);
  }
}
const out = positions.map((s) => {
  const a = search(s, { depth: 2, params: DEFAULT_PARAMS, nodeBudget: 8000 });
  const b = search(s, { depth: 3, params: TUNED_PARAMS, nodeBudget: 30000, rng: seededRng('g') });
  const mv = (m: any) => (m ? `${m.from}-${m.to}` : null);
  return [mv(a.move), a.score, a.depth, a.nodes, mv(b.move), b.score, b.depth, b.nodes, evaluate(s, TUNED_PARAMS),
    legalMoves(s).map((m) => `${m.from}-${m.to}`).join(',')];
});
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log(`${positions.length} positions -> ${process.argv[2]}`);
