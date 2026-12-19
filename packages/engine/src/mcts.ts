import { type GameState, type Move, inCheck, legalMoves, makeMove } from './chess';
import { INPUT_SIZE, POLICY_SIZE, encodeState, moveIndex } from './encode';
import type { Rng } from './rng';

// ---------------------------------------------------------------------------
// Level 3 search: AlphaZero-style MCTS (PUCT) guided by a neural network.
// The engine does not know about ONNX: the caller passes an Evaluator that
// turns 19x8x8 planes into (policy logits, value). The browser plugs in
// onnxruntime-web, the self-play scripts plug in onnxruntime-node.
// ---------------------------------------------------------------------------

export interface NetOutput {
  /** POLICY_SIZE logits, canonical (from*64+to) */
  logits: Float32Array;
  /** expected result for the side to move, in [-1, 1] */
  value: number;
}
export type Evaluator = (planes: Float32Array) => Promise<NetOutput>;

export interface MctsOptions {
  simulations: number;
  /** exploration constant */
  cpuct?: number;
  /** Dirichlet noise on the root priors (self-play only: makes it explore) */
  noise?: { alpha: number; eps: number; rng: Rng };
  /**
   * Hybrid leaf evaluation: a second opinion on each new leaf (e.g. a short alpha-beta
   * search that sees tactics the network misses), in [-1, 1] for the side to move.
   * The leaf value becomes (1 - leafMix) * network + leafMix * leafValue.
   */
  leafValue?: (state: GameState) => number;
  leafMix?: number;
  /**
   * Evaluate up to this many leaves together ("virtual loss": a leaf being evaluated counts as
   * a loss so the next pick goes elsewhere). Fewer, larger network calls; slightly different
   * search. Default 1: one leaf at a time, the original algorithm exactly.
   */
  batch?: number;
}

export interface MctsResult {
  moves: Move[];
  visits: number[];
  /** root value estimate for the side to move */
  value: number;
}

/** Game over from the side to move's point of view: -1 lost, 0 draw, null still playing. */
export function terminalValue(state: GameState, moves: Move[]): number | null {
  if (moves.length === 0) return inCheck(state.board, state.turn, state.rules) ? -1 : 0;
  if (state.halfmoveClock >= 100) return 0;
  if (state.board.every((p) => !p || p.type === 'k')) return 0;
  return null;
}

class Node {
  readonly moves: Move[];
  readonly terminal: number | null;
  priors: Float32Array | null = null;
  readonly n: Float64Array;
  readonly w: Float64Array;
  readonly children: (Node | null)[];
  total = 0;
  constructor(readonly state: GameState) {
    this.moves = legalMoves(state);
    this.terminal = terminalValue(state, this.moves);
    this.n = new Float64Array(this.moves.length);
    this.w = new Float64Array(this.moves.length);
    this.children = Array(this.moves.length).fill(null);
  }
}

/** Softmax of the network's logits over the legal moves only. */
function legalPriors(node: Node, logits: Float32Array): Float32Array {
  const black = node.state.turn === 'b';
  const out = new Float32Array(node.moves.length);
  let max = -Infinity;
  node.moves.forEach((m, i) => (out[i] = logits[moveIndex(m, black)], max = Math.max(max, out[i])));
  let sum = 0;
  for (let i = 0; i < out.length; i++) sum += out[i] = Math.exp(out[i] - max);
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

const planesBuf = () => new Float32Array(INPUT_SIZE);

async function expand(node: Node, evaluate: Evaluator, opts: MctsOptions): Promise<number> {
  const out = await evaluate(encodeState(node.state, planesBuf()));
  node.priors = legalPriors(node, out.logits);
  const mix = opts.leafValue ? (opts.leafMix ?? 0.5) : 0;
  return mix > 0 ? (1 - mix) * out.value + mix * opts.leafValue!(node.state) : out.value;
}

export async function mcts(root: GameState, evaluate: Evaluator, opts: MctsOptions): Promise<MctsResult> {
  const cpuct = opts.cpuct ?? 1.5;
  const tree = new Node(root);
  if (tree.terminal !== null || tree.moves.length === 0) return { moves: tree.moves, visits: [], value: tree.terminal ?? 0 };
  let rootValue = await expand(tree, evaluate, opts);
  if (opts.noise) addNoise(tree.priors!, opts.noise);

  if ((opts.batch ?? 1) > 1) await batchedSimulations(tree, evaluate, opts, cpuct);
  else for (let sim = 0; sim < opts.simulations; sim++) {
    const path: [Node, number][] = [];
    let node = tree;
    let v: number;
    for (;;) {
      if (node.terminal !== null) { v = node.terminal; break; }
      if (!node.priors) { v = await expand(node, evaluate, opts); break; }
      const a = select(node, cpuct);
      path.push([node, a]);
      node = node.children[a] ??= new Node(makeMove(node.state, node.moves[a]));
    }
    // v is from the point of view of the side to move at the leaf; flip on the way up
    for (let i = path.length - 1; i >= 0; i--) {
      v = -v;
      const [parent, a] = path[i];
      parent.n[a] += 1;
      parent.w[a] += v;
      parent.total += 1;
    }
  }
  let wsum = 0, nsum = 0;
  for (let i = 0; i < tree.moves.length; i++) (wsum += tree.w[i]), (nsum += tree.n[i]);
  if (nsum > 0) rootValue = wsum / nsum;
  return { moves: tree.moves, visits: Array.from(tree.n), value: rootValue };
}

/** The simulation loop with virtual loss: up to opts.batch leaves per network call. */
async function batchedSimulations(tree: Node, evaluate: Evaluator, opts: MctsOptions, cpuct: number) {
  const batch = opts.batch!;
  for (let sim = 0; sim < opts.simulations;) {
    const pending: { path: [Node, number][]; leaf: Node }[] = [];
    const waiting = new Set<Node>();
    const want = Math.min(batch, opts.simulations - sim);
    while (pending.length < want) {
      const path: [Node, number][] = [];
      let node = tree;
      while (node.terminal === null && node.priors) {
        const a = select(node, cpuct);
        path.push([node, a]);
        node = node.children[a] ??= new Node(makeMove(node.state, node.moves[a]));
      }
      if (waiting.has(node)) break; // this leaf is already being evaluated: send what we have
      for (const [parent, a] of path) (parent.n[a] += 1), (parent.w[a] -= 1), (parent.total += 1); // virtual loss
      pending.push({ path, leaf: node });
      if (node.terminal === null) waiting.add(node);
    }
    const values = await Promise.all(pending.map(({ leaf }) => leaf.terminal ?? expand(leaf, evaluate, opts)));
    pending.forEach(({ path }, i) => {
      let v = values[i];
      for (let j = path.length - 1; j >= 0; j--) {
        v = -v;
        const [parent, a] = path[j];
        parent.w[a] += 1 + v; // undo the virtual loss, add the real value (the visit was already counted)
      }
    });
    sim += pending.length;
  }
}

function select(node: Node, cpuct: number): number {
  const sqrt = Math.sqrt(node.total + 1);
  let best = 0, bestScore = -Infinity;
  for (let i = 0; i < node.moves.length; i++) {
    const q = node.n[i] > 0 ? node.w[i] / node.n[i] : 0;
    const u = q + (cpuct * node.priors![i] * sqrt) / (1 + node.n[i]);
    if (u > bestScore) (bestScore = u), (best = i);
  }
  return best;
}

/**
 * Choose a move from visit counts. temperature 0 = most visited (strongest),
 * 1 = proportional to visits (varied openings in self-play).
 */
export function pickByVisits(res: MctsResult, temperature: number, rng: Rng): Move | null {
  if (res.moves.length === 0) return null;
  if (res.visits.length === 0) return res.moves[0];
  if (temperature === 0) return res.moves[res.visits.indexOf(Math.max(...res.visits))];
  const weights = res.visits.map((n) => Math.pow(n, 1 / temperature));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) <= 0) return res.moves[i];
  return res.moves[res.moves.length - 1];
}

function addNoise(priors: Float32Array, { alpha, eps, rng }: { alpha: number; eps: number; rng: Rng }) {
  const g = Array.from(priors, () => gamma(alpha, rng));
  const sum = g.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < priors.length; i++) priors[i] = (1 - eps) * priors[i] + (eps * g[i]) / sum;
}

/** Gamma(alpha, 1) sample (Marsaglia–Tsang), for Dirichlet noise. */
function gamma(alpha: number, rng: Rng): number {
  if (alpha < 1) return gamma(alpha + 1, rng) * Math.pow(rng() || 1e-12, 1 / alpha);
  const d = alpha - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      x = Math.sqrt(-2 * Math.log(rng() || 1e-12)) * Math.cos(2 * Math.PI * rng());
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/**
 * Turn a batch runner (one ONNX call for many positions) into an Evaluator.
 * Positions requested while a batch is running are queued and sent together,
 * so many games played concurrently share each network call.
 */
export function batchedEvaluator(
  runBatch: (input: Float32Array, n: number) => Promise<{ policy: Float32Array; value: Float32Array }>,
  maxBatch = 32,
): Evaluator {
  const queue: { planes: Float32Array; resolve: (o: NetOutput) => void; reject: (e: unknown) => void }[] = [];
  let running = false;
  async function drain() {
    running = true;
    // let every game that is ready queue its request before the first batch goes out
    await new Promise((r) => setTimeout(r, 0));
    while (queue.length) {
      const batch = queue.splice(0, maxBatch);
      const input = new Float32Array(batch.length * INPUT_SIZE);
      batch.forEach((b, i) => input.set(b.planes, i * INPUT_SIZE));
      try {
        const { policy, value } = await runBatch(input, batch.length);
        batch.forEach((b, i) => b.resolve({ logits: policy.slice(i * POLICY_SIZE, (i + 1) * POLICY_SIZE), value: value[i] }));
      } catch (e) {
        batch.forEach((b) => b.reject(e));
      }
    }
    running = false;
  }
  return (planes) =>
    new Promise<NetOutput>((resolve, reject) => {
      queue.push({ planes, resolve, reject });
      if (!running) void drain();
    });
}
