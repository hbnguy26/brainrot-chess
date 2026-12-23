// The neural AI levels players meet: network + MCTS with a short alpha-beta search at each new leaf
// ("hybrid"). Shared by the web app (apps/web/src/ai-worker.ts) and the ML scripts (ml/src/lib/timing.ts),
// so what players get is exactly what was measured. The engine still knows nothing about ONNX: the
// caller passes the network as an Evaluator.
import type { GameState } from './chess';
import { type Evaluator, type MctsResult, mcts } from './mcts';
import { MATE, TranspositionTable, evaluateMaterial, search } from './search';
import { TUNED_PARAMS } from './tuned-params';

export interface AiSettings {
  /** MCTS simulations per move */
  sims: number;
  /** leaf value = (1 - mix) * network + mix * alpha-beta; 0 = network only */
  mix: number;
  leafDepth: number;
  leafNodes: number;
  /** MCTS leaves sent to the network together */
  batch: number;
}

/**
 * AI Level 1 = K3: model v3, 800 sims, fast hybrid leaves (depth 2, 4,000 nodes, material-only
 * evaluation, check-only horizon). Measured: 43.5% vs Hard on training rulesets (ml/README.md).
 * Frozen: changing it makes a different level.
 */
export const AI_LEVEL_1: AiSettings = { sims: 800, mix: 0.5, leafDepth: 2, leafNodes: 4000, batch: 8 };

/** Alpha-beta opinion of a leaf, squashed to [-1, 1] for the side to move (same as the arena's fast hybrid). */
export function hybridLeafValue(s: GameState, settings: AiSettings, tt?: TranspositionTable): number {
  const r = search(s, {
    depth: settings.leafDepth, params: TUNED_PARAMS, nodeBudget: settings.leafNodes, tt, fastHorizon: true, materialOnly: true,
  });
  const score = r.depth > 0 ? r.score : evaluateMaterial(s, TUNED_PARAMS);
  if (Math.abs(score) >= MATE - 1000) return Math.sign(score);
  return Math.tanh(score / 3);
}

/**
 * One AI search. Pass the same `tt` for every move of a game (the arena does), and a fresh one when
 * the rules change: its keys do not include the rules.
 */
export function aiSearch(state: GameState, net: Evaluator, settings: AiSettings, tt?: TranspositionTable): Promise<MctsResult> {
  const leaf = settings.mix > 0
    ? { leafMix: settings.mix, leafValue: (s: GameState) => hybridLeafValue(s, settings, tt) }
    : {};
  return mcts(state, net, { simulations: settings.sims, batch: settings.batch, ...leaf });
}
