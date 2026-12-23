// Does the network's policy prefer moves that leave a piece with MORE squares to reach?
// (Owner's question, 2026-12-23: "a rook belongs on an open file", restated by movement:
// a long-range piece should stand where its lines are open.)
//
//   npm run ml:probe -- [runs/v3/model.onnx] [--games 1500] [--diff 4] [--same-centre]
//
// For each sampled position, among moves of ONE piece that are quiet (no capture, no check, no
// promotion) and safe (the destination is not attacked by the opponent), take one random pair whose
// reach after the move differs by at least --diff squares, and ask: does the policy rank the
// higher-reach move higher? 50% = no preference. One pair per position and piece group, so the
// observations are close to independent; 95% Wilson intervals.
//
// Caveat: higher-reach squares are often more central, so a preference may come from that too.
// --same-centre removes most of it: both squares equally far from the centre, so the difference in
// reach comes from lines being open or blocked.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLASSIC_RULES, type GameState, type Move, type PieceType, type Rules, botMove, encodeState, getStatus, inCheck,
  isAttacked, isHeldOut, legalMoves, makeMove, moveIndex, newGame, other, randomRules, seededRng, targetsInto,
} from '@brainrot/engine';
import { loadNet } from './lib/net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const modelArg = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'runs/v3/model.onnx';
const GAMES = Number(flag('games', '1500'));
const DIFF = Number(flag('diff', '4'));
/** Control for centralization: only compare two squares at the same distance from the centre. */
const SAME_CENTRE = argv.includes('--same-centre');
const centre = (sq: number) => Math.max(Math.abs((sq % 8) - 3.5), Math.abs(Math.floor(sq / 8) - 3.5));

const LONG: PieceType[] = ['r', 'b', 'q']; // movements that slide along lines
const buf: number[] = [];

/** Squares the moved piece reaches from its new square, in the position after the move. */
function reachAfter(s: GameState, m: Move): number {
  const after = makeMove(s, m);
  return targetsInto(after.board, m.to, s.rules[m.piece.type], true, buf).length;
}

function quietAndSafe(s: GameState, m: Move): boolean {
  if (m.captured || m.promotion || m.piece.type === 'k') return false; // the king's square is about safety
  const after = makeMove(s, m);
  if (inCheck(after.board, other(s.turn), s.rules)) return false;
  return !isAttacked(after.board, m.to, other(s.turn), s.rules);
}

type Split = 'classic' | 'train' | 'heldout';
type Group = 'long' | 'short';
const results: Record<Split, Record<Group, number[]>> = {
  classic: { long: [], short: [] }, train: { long: [], short: [] }, heldout: { long: [], short: [] },
};

function wilson(k: number, n: number): [number, number] {
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}

const net = await loadNet(path.resolve(root, modelArg));
const rng = seededRng('policy-probe-v1');

for (let g = 0; g < GAMES; g++) {
  const split: Split = g % 3 === 0 ? 'classic' : g % 3 === 1 ? 'train' : 'heldout';
  let rules: Rules = CLASSIC_RULES;
  if (split !== 'classic') {
    rules = randomRules(rng);
    while (isHeldOut(rules) !== (split === 'heldout') || rules === CLASSIC_RULES) rules = randomRules(rng);
  }
  // A quick game (Easy vs Easy, random-ish), sampled at plies 10, 20, 30 and 40.
  let s = newGame(rules);
  for (let ply = 1; ply <= 40; ply++) {
    if (getStatus(s).kind !== 'playing') break;
    const m = botMove(s, 'easy', rng);
    if (!m) break;
    s = makeMove(s, m);
    if (ply % 10 !== 0 || getStatus(s).kind !== 'playing' || inCheck(s.board, s.turn, s.rules)) continue;

    const byPiece = new Map<number, { m: Move; reach: number }[]>();
    for (const mv of legalMoves(s)) {
      if (!quietAndSafe(s, mv)) continue;
      const list = byPiece.get(mv.from) ?? [];
      list.push({ m: mv, reach: reachAfter(s, mv) });
      byPiece.set(mv.from, list);
    }
    // candidate pairs, per group: same piece, reach differs by >= DIFF
    const pairs: Record<Group, [{ m: Move; reach: number }, { m: Move; reach: number }][]> = { long: [], short: [] };
    for (const list of byPiece.values()) {
      const group: Group = LONG.includes(s.rules[list[0].m.piece.type]) ? 'long' : 'short';
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if (SAME_CENTRE && centre(list[i].m.to) !== centre(list[j].m.to)) continue;
        if (Math.abs(list[i].reach - list[j].reach) >= DIFF) pairs[group].push([list[i], list[j]]);
      }
    }
    if (!pairs.long.length && !pairs.short.length) continue;
    const { logits } = await net(encodeState(s));
    const black = s.turn === 'b';
    for (const group of ['long', 'short'] as const) {
      if (!pairs[group].length) continue;
      const [a, b] = pairs[group][Math.floor(rng() * pairs[group].length)];
      const [hi, lo] = a.reach > b.reach ? [a, b] : [b, a];
      const lh = logits[moveIndex(hi.m, black)], ll = logits[moveIndex(lo.m, black)];
      results[split][group].push(lh > ll ? 1 : lh < ll ? 0 : 0.5);
    }
  }
}

console.log(`model ${modelArg}, ${GAMES} games, pairs differ by >= ${DIFF} reachable squares${SAME_CENTRE ? ', both squares equally far from the centre' : ''}\n`);
console.log('rulesets   | piece moves like      | prefers more open square | 95% CI          | n');
for (const split of ['classic', 'train', 'heldout'] as const) {
  for (const group of ['long', 'short'] as const) {
    const xs = results[split][group];
    if (!xs.length) continue;
    const k = xs.reduce((a, b) => a + b, 0);
    const [lo, hi] = wilson(k, xs.length);
    const label = group === 'long' ? 'rook/bishop/queen' : 'knight/pawn/king';
    console.log(`${split.padEnd(10)} | ${label.padEnd(21)} | ${(100 * k / xs.length).toFixed(1).padStart(23)}% | ${(100 * lo).toFixed(1)}–${(100 * hi).toFixed(1)}%`.padEnd(80) + ` | ${xs.length}`);
  }
}
