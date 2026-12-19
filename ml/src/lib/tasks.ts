import {
  DEFAULT_PARAMS, botMove, type EvalParams, type Evaluator, type GameState, MATE, POLICY_SIZE, TUNED_PARAMS, TranspositionTable, decodeRules, evaluate, evaluateMaterial, mcts, pickByVisits, search, seededRng,
} from '@brainrot/engine';
import { loadNet } from './net';
import { type Player, playGame } from './play';
import { RECORD_SIZE, RECORD_SIZE_V2, policyIndex, writeRecord, writeRecordV2 } from './records';

/** The alpha-beta bot used for tuning and as the baseline opponent. */
export function alphaBeta(params: EvalParams, depth: number, nodeBudget: number, seed: string): Player {
  const rng = seededRng(seed);
  return (s) => search(s, { depth, params, nodeBudget, rng }).move;
}

/** Opponents a network can be measured against. */
export type Opponent =
  | { kind: 'medium' } | { kind: 'hard' } | { kind: 'net'; model: string; sims: number; hybrid?: Hybrid }
  /** the web app's easy and expert levels, through the engine's own botMove (what players meet) */
  | { kind: 'easy' } | { kind: 'expert' }
  /** the alpha-beta bot that generated the bootstrap data (bootstrap.ts settings) */
  | { kind: 'teacher' }
  /** any alpha-beta bot with tuned params, e.g. a stronger teacher candidate (arena: `ab:4:150000`) */
  | { kind: 'ab'; depth: number; nodes: number };

/** The bots players actually meet (same settings as botMove in the engine). */
function opponent(o: Opponent, seed: string): Promise<Player> | Player {
  if (o.kind === 'medium') return alphaBeta(DEFAULT_PARAMS, 2, 8_000, seed);
  if (o.kind === 'hard') return alphaBeta(TUNED_PARAMS, 3, 30_000, seed);
  if (o.kind === 'teacher') return alphaBeta(TUNED_PARAMS, 2, 4_000, seed);
  if (o.kind === 'ab') return alphaBeta(TUNED_PARAMS, o.depth, o.nodes, seed);
  if (o.kind === 'easy' || o.kind === 'expert') {
    const rng = seededRng(seed), level = o.kind;
    return (s) => botMove(s, level, rng);
  }
  return netPlayer(o.model, o.sims, o.hybrid);
}

/** Hybrid MCTS: blend the network's leaf value with a short alpha-beta search. */
export interface Hybrid {
  mix: number; depth: number; nodes: number;
  /** share a transposition table between leaf searches (one per game) */
  tt?: boolean;
  /** fast leaf search: no full move generation at the horizon unless in check, material-only evaluation */
  fast?: boolean;
  /** MCTS leaves per network call (virtual loss); 1 = original algorithm */
  batch?: number;
  /** ablation: ignore the network's policy (uniform priors over legal moves) */
  uniformPolicy?: boolean;
}

/** Alpha-beta score of a position squashed to [-1, 1] for the side to move (1 knight ahead ≈ 0.76). */
export function tacticalValue(s: GameState, depth: number, nodes: number, tt?: TranspositionTable, fastHorizon = false): number {
  const r = search(s, { depth, params: TUNED_PARAMS, nodeBudget: nodes, tt, fastHorizon, materialOnly: fastHorizon });
  const score = r.depth > 0 ? r.score : fastHorizon ? evaluateMaterial(s, TUNED_PARAMS) : evaluate(s, TUNED_PARAMS);
  if (Math.abs(score) >= MATE - 1000) return Math.sign(score);
  return Math.tanh(score / 3);
}

/** Network + MCTS, strongest move (no noise, temperature 0). */
async function netPlayer(model: string, sims: number, hybrid?: Hybrid): Promise<Player> {
  const raw = await loadNet(model);
  const net: Evaluator = hybrid?.uniformPolicy
    ? async (planes) => ({ logits: new Float32Array(POLICY_SIZE), value: (await raw(planes)).value })
    : raw;
  const batch = hybrid?.batch ?? 1;
  const tt = hybrid?.tt ? new TranspositionTable() : undefined;
  const leaf = hybrid && hybrid.mix > 0
    ? { leafMix: hybrid.mix, leafValue: (s: GameState) => tacticalValue(s, hybrid.depth, hybrid.nodes, tt, hybrid.fast) }
    : {};
  return async (s: GameState) => pickByVisits(await mcts(s, net, { simulations: sims, batch, ...leaf }), 0, Math.random);
}

export const tasks = {
  /** One game between two parameter sets. Returns the result for `a`: 1 win, 0 draw, -1 loss. */
  async paramsMatch(args: { a: EvalParams; b: EvalParams; aWhite: boolean; rules: string; seed: string; depth: number; nodeBudget: number }) {
    const rules = decodeRules(args.rules)!;
    const a = alphaBeta(args.a, args.depth, args.nodeBudget, `${args.seed}:a`);
    const b = alphaBeta(args.b, args.depth, args.nodeBudget, `${args.seed}:b`);
    const g = await playGame(rules, args.aWhite ? a : b, args.aWhite ? b : a, {
      openingPlies: 2, openingRng: seededRng(`${args.seed}:opening`),
    });
    return { result: args.aWhite ? g.result : -g.result, adjudicated: g.adjudicated, plies: g.moves.length };
  },


  /**
   * One teacher game (level-2 bot vs itself) turned into training records:
   * policy target = the move the teacher played, value target = how the game ended.
   */
  async teacherGame(args: { rules: string; seed: string; depth: number; nodeBudget: number; openingPlies: number }) {
    const rules = decodeRules(args.rules)!;
    const bot = alphaBeta(TUNED_PARAMS, args.depth, args.nodeBudget, args.seed);
    const g = await playGame(rules, bot, bot, {
      openingPlies: args.openingPlies, openingRng: seededRng(`${args.seed}:opening`), record: true,
    });
    const n = g.positions.length - args.openingPlies; // random opening moves teach nothing
    const out = new Uint8Array(Math.max(0, n) * RECORD_SIZE);
    for (let i = args.openingPlies, k = 0; i < g.positions.length; i++, k++) {
      const s = g.positions[i];
      const value = (s.turn === 'w' ? g.result : -g.result) as -1 | 0 | 1;
      writeRecord(out, k * RECORD_SIZE, s, value, [[policyIndex(s, g.moves[i]), 1]]);
    }
    return { records: out, result: g.result, plies: g.moves.length, adjudicated: g.adjudicated };
  },

  /**
   * One teacher game recorded in brainrot-v2: besides the move played and the game result, each
   * position keeps the teacher's own score (value target) and how much worse every good move scored
   * (soft policy target). `margin`: root moves within this many points of the best are scored exactly.
   */
  async teacherGameV2(args: { rules: string; seed: string; depth: number; nodeBudget: number; openingPlies: number; margin: number }) {
    const rules = decodeRules(args.rules)!;
    const rng = seededRng(args.seed);
    const seen = new Map<GameState, { value: number; losses: [number, number][] }>();
    const teacher: Player = (s) => {
      const r = search(s, { depth: args.depth, params: TUNED_PARAMS, nodeBudget: args.nodeBudget, rng, rootMargin: args.margin, rootScores: true });
      const score = r.depth > 0 ? r.score : evaluate(s, TUNED_PARAMS);
      const value = Math.abs(score) >= MATE - 1000 ? Math.sign(score) : Math.tanh(score / 3);
      const exact = (r.rootScores ?? []).filter((x) => x.exact);
      const best = Math.max(...exact.map((x) => x.score));
      const losses: [number, number][] = exact.length
        ? exact.map((x) => [policyIndex(s, x.move), Math.min(65, best - x.score)])
        : r.move ? [[policyIndex(s, r.move), 0]] : [];
      seen.set(s, { value, losses });
      return r.move;
    };
    const g = await playGame(rules, teacher, teacher, {
      openingPlies: args.openingPlies, openingRng: seededRng(`${args.seed}:opening`), record: true,
    });
    const n = g.positions.length - args.openingPlies;
    const out = new Uint8Array(Math.max(0, n) * RECORD_SIZE_V2);
    for (let i = args.openingPlies, k = 0; i < g.positions.length; i++, k++) {
      const s = g.positions[i];
      const info = seen.get(s)!;
      const result = (s.turn === 'w' ? g.result : -g.result) as -1 | 0 | 1;
      writeRecordV2(out, k * RECORD_SIZE_V2, s, result, info.losses, info.value);
    }
    return { records: out, result: g.result, plies: g.moves.length, adjudicated: g.adjudicated };
  },

  /** Baseline: one game between two bots, same setup as netMatch. Result for `player`. */
  async botMatch(args: { player: Opponent; vs: Opponent; playerWhite: boolean; rules: string; seed: string }) {
    const rules = decodeRules(args.rules)!;
    const me = await opponent(args.player, `${args.seed}:me`);
    const other = await opponent(args.vs, `${args.seed}:opp`);
    const g = await playGame(rules, args.playerWhite ? me : other, args.playerWhite ? other : me, {
      openingPlies: 2, openingRng: seededRng(`${args.seed}:opening`),
    });
    return { result: args.playerWhite ? g.result : -g.result, adjudicated: g.adjudicated, plies: g.moves.length };
  },

  /** Step 6: one game, network vs an opponent. Result for the network: 1 win, 0 draw, -1 loss. */
  async netMatch(args: { model: string; sims: number; hybrid?: Hybrid; vs: Opponent; netWhite: boolean; rules: string; seed: string }) {
    const rules = decodeRules(args.rules)!;
    const net = await netPlayer(args.model, args.sims, args.hybrid);
    const other = await opponent(args.vs, `${args.seed}:opp`);
    const g = await playGame(rules, args.netWhite ? net : other, args.netWhite ? other : net, {
      openingPlies: 2, openingRng: seededRng(`${args.seed}:opening`),
    });
    return { result: args.netWhite ? g.result : -g.result, adjudicated: g.adjudicated, plies: g.moves.length };
  },

  /**
   * Step 5: self-play games with network + MCTS, played concurrently so they share
   * network calls. Policy target = MCTS visit counts, value target = game result.
   */
  async selfplayGames(args: { model: string; rules: string[]; seed: string; sims: number; temperaturePlies: number }) {
    const net = await loadNet(args.model);
    const games = await Promise.all(args.rules.map(async (code, gi) => {
      const rng = seededRng(`${args.seed}:${gi}`);
      const visits: [number, number][][] = [];
      let ply = 0;
      const player: Player = async (s) => {
        const res = await mcts(s, net, { simulations: args.sims, noise: { alpha: 0.3, eps: 0.25, rng } });
        visits.push(res.moves.map((m, i) => [policyIndex(s, m), res.visits[i]] as [number, number]).filter(([, n]) => n > 0));
        return pickByVisits(res, ply++ < args.temperaturePlies ? 1 : 0, rng);
      };
      const g = await playGame(decodeRules(code)!, player, player, { record: true });
      return { g, visits };
    }));
    const total = games.reduce((n, x) => n + x.g.positions.length, 0);
    const out = new Uint8Array(total * RECORD_SIZE);
    let k = 0;
    const results = { white: 0, black: 0, draw: 0, adjudicated: 0, plies: 0 };
    for (const { g, visits } of games) {
      g.positions.forEach((s, i) => {
        const value = (s.turn === 'w' ? g.result : -g.result) as -1 | 0 | 1;
        writeRecord(out, k++ * RECORD_SIZE, s, value, visits[i]);
      });
      results[g.result === 1 ? 'white' : g.result === -1 ? 'black' : 'draw']++;
      if (g.adjudicated) results.adjudicated++;
      results.plies += g.moves.length;
    }
    return { records: out, results };
  },
};

export type Tasks = typeof tasks;
export type TaskName = keyof Tasks;
