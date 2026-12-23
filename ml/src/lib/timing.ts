// How long the AI levels take per move. Shared by the laptop script (src/k3-timing.ts) and the
// Neon Function benchmark (bench/function.ts), so both measure exactly the same work.
// Imports only the engine (no fs, no worker pool) so it bundles into a Function.
import {
  AI_LEVEL_1, type AiSettings, type Evaluator, type GameState, TranspositionTable, aiSearch, botMove, encodeState, getStatus,
  isHeldOut, makeMove, newGame, pickByVisits, randomRules, seededRng,
} from '@brainrot/engine';

/** One AI level's settings (the engine's AiSettings). */
export type LevelSettings = AiSettings;

/** K3: model v3 in the fast hybrid at 800 sims (43.5% vs Hard, ml/README.md). AI Level 1 on the web. */
export const K3: LevelSettings = AI_LEVEL_1;

// fresh table per move: a slight overestimate vs a table kept for the whole game
const search_ = (state: GameState, net: Evaluator, level: LevelSettings) => aiSearch(state, net, level, new TranspositionTable());

/** One AI move with these settings; returns the time it took in ms. */
export async function timeMove(state: GameState, net: Evaluator, level: LevelSettings): Promise<number> {
  const t0 = performance.now();
  await search_(state, net, level);
  return performance.now() - t0;
}

/** FNV-1a over the raw bytes: equal hashes mean bit-identical numbers. */
function fnv(bytes: Uint8Array, h = 0x811c9dc5): number {
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h;
}

/**
 * Determinism probe: does this machine compute exactly what another one does? For each position:
 * a hash of the network's raw output bits, and the move K3's search picks (with a hash of its visit counts).
 * Run it on the laptop and in the Neon Function and compare (design §7: verifying bot moves by replay).
 */
export async function probe(net: Evaluator, positions: GameState[], level: LevelSettings) {
  const out = [];
  for (const s of positions) {
    const o = await net(encodeState(s));
    const netHash = fnv(new Uint8Array(o.logits.buffer, o.logits.byteOffset, o.logits.byteLength), fnv(new Uint8Array(new Float32Array([o.value]).buffer)));
    const res = await search_(s, net, level);
    const m = pickByVisits(res, 0, Math.random);
    out.push({ net: netHash.toString(16), move: m ? `${m.from}-${m.to}` : null, visits: fnv(new Uint8Array(new Int32Array(res.visits).buffer)).toString(16) });
  }
  return out;
}

/**
 * Realistic positions to time: a random training ruleset (never held-out), then 4 to 40 plies of
 * Medium vs Medium, so the sample covers openings and middlegames. Same seed = same positions.
 */
export function samplePositions(count: number, seed: string): GameState[] {
  const rng = seededRng(seed);
  const out: GameState[] = [];
  while (out.length < count) {
    let rules = randomRules(rng);
    while (isHeldOut(rules)) rules = randomRules(rng);
    let s = newGame(rules);
    const plies = 4 + Math.floor(rng() * 37);
    let ok = true;
    for (let i = 0; i < plies && ok; i++) {
      const m = getStatus(s).kind === 'playing' ? botMove(s, 'medium', rng) : null;
      if (m) s = makeMove(s, m); else ok = false;
    }
    if (ok && getStatus(s).kind === 'playing') out.push(s);
  }
  return out;
}

export interface TimingReport {
  level: LevelSettings;
  positions: number;
  msMean: number; msMedian: number; msP90: number; msMax: number;
}

export async function timeLevel(net: Evaluator, level: LevelSettings, positions: GameState[]): Promise<TimingReport> {
  await timeMove(positions[0], net, { ...level, sims: Math.min(level.sims, 50) }); // warm-up: JIT and model load
  const ms: number[] = [];
  for (const s of positions) ms.push(await timeMove(s, net, level));
  ms.sort((a, b) => a - b);
  const at = (q: number) => ms[Math.min(ms.length - 1, Math.floor(q * ms.length))];
  const round = (x: number) => Math.round(x);
  return {
    level, positions: ms.length,
    msMean: round(ms.reduce((a, b) => a + b, 0) / ms.length), msMedian: round(at(0.5)), msP90: round(at(0.9)), msMax: round(ms[ms.length - 1]),
  };
}

/** The settings compared in a benchmark run: K3, half its simulations, and the network alone. */
export const BENCH_LEVELS: Record<string, LevelSettings> = {
  k3: K3,
  k3_400: { ...K3, sims: 400 },
  net_only_400: { sims: 400, mix: 0, leafDepth: 0, leafNodes: 0, batch: 8 },
};
