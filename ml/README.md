# Brainrot Chess AI

There are 6⁶ = **46,656 rulesets** (each piece can move like any piece), so training one bot per ruleset doesn't scale.
Every level below is built once and plays **any** ruleset, including ones it never saw.

| Level | In the game | How it works | Learned numbers |
|---|---|---|---|
| Easy | 🍼 Easy | Greedy 1-ply bot, 1 move in 3 random | 0 |
| 1 | 🧠 Medium | Alpha-beta search (2 plies). Piece values **derived from the rules**: how many squares a movement reaches on an empty board | 0 |
| 2 | 🔥 Hard | Same search, 3 plies. Evaluation weights **tuned by self-play** (SPSA) on random training rulesets | 4 |
| 3 | 🤖 AI | ResNet (463k params) that sees the board **and the rules on each square**, + MCTS. Imitates level 2 first, then improves by self-play | ~463k |

## Generalization is measured, not assumed

`packages/engine/src/split.ts` holds out ~10% of all rulesets (hash of the ruleset code).
Held-out rulesets are **never** used for tuning or training. They are used only to measure the result.
A bot that only does well on rulesets it trained on has memorized them, not learned chess.

## Pipeline

```
① encode     packages/engine/src/encode.ts   19 planes of 8x8: my pieces, their pieces,
                                              HOW the piece on each square moves, unmoved flag
② network    ml/train/model.py              ResNet 6x64, policy head (from*64+to) + value head
③ bootstrap  npm run ml:bootstrap           level-2 bot plays itself  -> data/bootstrap   (laptop CPU)
④ train      ml/train/train.py              PyTorch, resumable checkpoints         (Kaggle GPU)
             ml/train/export.py             -> model.onnx (+ parity vector)
             npm run ml:check               onnxruntime-web == PyTorch?
⑤ self-play  npm run ml:selfplay            network + MCTS plays itself -> data/sp-N (laptop CPU)
             back to ④ with --init <previous best.pt>
⑥ arena      npm run ml:arena               vs Hard on held-out rulesets, 95% CI   (laptop CPU)
⑦ ship       apps/web/public/models/brainrot.onnx   runs in the player's browser, $0 to serve
```

Rules live in one place: the TypeScript engine. Python only trains. It reads the records the TS
engine writes (`ml/src/lib/records.ts`), so there is no second implementation of the rules to drift.

## Commands

```bash
# level 2: tune evaluation weights (~10 min on 11 cores)
npm run ml:tune -- 150 22

# level 3
npm run ml:bootstrap -- 20000 data/bootstrap         # ~1h on 11 cores, ~1.9M positions
bash ml/kaggle/make-upload.sh data/bootstrap         # zip for Kaggle
#   -> upload as a Kaggle Dataset, run ml/kaggle/brainrot-train.ipynb on a GPU,
#      download runs/v1/ into ml/runs/v1/
npm run ml:check -- runs/v1/model.onnx
npm run ml:arena -- runs/v1/model.onnx --vs hard --rulesets 50 --train-too
npm run ml:selfplay -- runs/v1/model.onnx data/sp-1 --games 2000
#   -> train v2 on data/bootstrap + data/sp-1 with --init runs/v1/best.pt, arena v2 vs v1 ...
cp ml/runs/vN/model.onnx apps/web/public/models/brainrot.onnx   # ship it

# AI Challenge (docs/ai-challenge-design.md)
npm run ml:timing -- --positions 12          # time per move of K3 and cheaper settings, this machine
npm run ml:sprt -- --s0 0.5 --s1 0.65 --alpha 0.05 --beta 0.05 --max-pairs 30   # simulated SPRT matches
node ml/bench/build.mjs                      # Neon Function that runs the same timing / determinism probe
```

Local Python (Intel Mac: torch 2.2.2 is the last x86_64 build, needs Python ≤ 3.12):

```bash
python3.12 -m venv ml/.venv && ml/.venv/bin/pip install "torch==2.2.2" "numpy<2" "onnx<1.17"
```

## Results (honest log)

**Engine speed.** Alpha-beta was unusable at first (675 ms/move at depth 2). Three changes:
attack detection looks outward from the target square instead of scanning 64 squares,
legal-move checks try moves in place instead of copying the board, and the hot helpers
are no longer closures. Result: **18 ms/move** (~36x faster). Parity tests check that the
fast code gives exactly the same answers as the old code on >100k positions.

**Level 2 tuning** (150 SPSA iterations × 22 games, then 400 validation games on 200 held-out rulesets):

```
tuned vs hand-picked: +170 =80 -150  score 52.5% (95% CI 47.6%–57.3%), ≈ +17 Elo
```

The interval includes 50%, so the tuned weights are **not shown to be better**. The tuner only ships
weights whose 95% lower bound beats 50%, so Hard still uses the hand-picked weights and plays stronger
only because it searches deeper. Likely causes: the hand-picked weights were already reasonable,
22 games per iteration is a noisy signal, and 43% of games ended by the 160-ply cap and were
adjudicated by material.

**Level 3, v1** (imitation of the teacher, trained 6 epochs on Kaggle T4; val policy loss 2.21,
picks the teacher's exact move 42.8% of the time). Every match: 50 rulesets × 2 games, colours swapped,
same openings.

| Player | vs Hard, held-out rulesets | vs Hard, training rulesets |
|---|---|---|
| v1, 100 MCTS sims | 8.0% (CI 4.1–15.0%) | 10.0% (CI 5.5–17.4%) |
| v1, 400 MCTS sims | 17.5% (CI 11.3–26.1%) | – |
| Teacher (alpha-beta depth 2, the bot v1 imitated) | 21.0% (CI 14.2–30.0%) | – |

What this says:
- **No memorization.** Held-out and training rulesets score the same, so encoding the rules on each
  square works: the network plays rulesets it never saw as well as the ones it trained on.
- **Search helps a lot.** 4× more simulations doubles the score, so the network's move priors and
  evaluation are useful, not noise.
- **v1 has reached its teacher.** At 400 sims it is level with the teacher. Imitation can't take it
  further; to beat Hard it needs a better teacher, which is what self-play (step 5) provides.

### Self-play generation 1 and v2

- Self-play (`data/sp-1`): v1 at 300 sims/move, 6.3 h on the laptop: 1,136 games, 126,422 positions,
  0 failed batches. 54% of games hit the 160-ply limit and were adjudicated by material.
- v2 (`runs/v2`): Kaggle T4, 6 epochs, 9 min, `--init` v1, LR 1e-3, `--max-records 500000` (all self-play
  + the newest 374k imitation positions). Val policy 2.142, value 0.264, top-1 47.1%: not comparable to
  v1's numbers (different validation set, mostly positions v1 trained on). ONNX parity: max diff 4.3e-6.
- Arena (100 sims, 50 held-out rulesets × 2): v2 vs Hard +6 =4 -90, 8.0% (CI 4.1–15.0%), same as v1;
  v2 vs v1 +29 =34 -37, 46.0% (CI 36.6–55.7%), 55/100 adjudicated. **No measurable gain; v2 not adopted.**
  Suspects: self-play only 25% of the mix, too few games, noisy material-adjudicated value labels.
  Run time on the laptop: 6m50s vs Hard, 23m vs v1 (both sides run the network).

### Stronger teacher

- Full depth-4 search cost (67 positions): median 55k nodes / 0.56 s; p90 386k / 4.4 s; p95 791k / 7.6 s.
- `npm run ml:arena -- ab:4:150000 --vs hard`: +72 =16 -12, **80.0% (CI 71.1–86.7%)**, 37/100 adjudicated.
  The old teacher (depth 2, 4k nodes) scored 21.0% against the same opponent.
- Data: `npm run ml:bootstrap -- data/teacher-d4 --depth 4 --nodes 150000 --hours 8`
  (≈340 games/hour on 11 workers; time-limited, checkpointed, failures skipped).

### v3: imitation of the depth-4 teacher

- Data: `data/teacher-d4`, `-d4b`, `-d4c`, `-d4d-snap` (591,230 positions). Kaggle T4, 8 epochs, `--init` v1, LR 1e-3.
  Val policy 2.49 / value 0.244 / top-1 35.2%; train policy 2.05 (gap 0.45 vs v1's 0.21: starting to memorize).
- Arena vs Hard (held-out): 100 sims +3 =3 -94, 4.5% (CI 1.9–10.5%); 400 sims +13 =12 -75, 19.0% (CI 12.5–27.8%).
  Level with v1 (8.0% / 17.5%). **No measurable gain; not adopted.**
- Conclusion so far: network + MCTS at this scale plateaus around 5–8% (100 sims) / 18–19% (400 sims) vs Hard
  whatever the teacher. Next idea: a learned evaluation inside alpha-beta (NNUE-style) instead of replacing it.

### Hybrid MCTS (v3 network + short alpha-beta at the leaves), tuning on TRAINING rulesets

Leaf value = (1 − mix) × network value + mix × tanh(alpha-beta score / 3). No retraining. Tuned with
`--split train` (50 training rulesets × 2 vs Hard, 100 sims); held-out rulesets untouched until the final check.

| Leaf evaluation | W / D / L | Score | 95% CI |
|---|---|---|---|
| network only | 3 / 6 / 91 | 6.0% | 2.8–12.5% |
| mix 0.5, alpha-beta depth 1, 2k nodes | 9 / 12 / 79 | 15.0% | 9.3–23.3% |
| mix 0.5, depth 2, 4k nodes | 13 / 12 / 75 | 19.0% | 12.5–27.8% |
| mix 0.8, depth 2, 4k nodes | 11 / 19 / 70 | 20.5% | 13.8–29.4% |

Tactical leaf search roughly triples the score at 100 sims; mix 0.5 vs 0.8 is indistinguishable, so 0.5 is kept
(the network keeps more of the evaluation, and it chooses which moves get searched either way).

Same hybrid (mix 0.5, depth 2, 4k nodes) at **400 sims**, training rulesets: +23 =31 -46, **38.5% (CI 29.6–48.3%)**,
49/100 adjudicated. Network-only at 400 sims scored 19.0% (held-out). Cost: 4,904 s for 100 games on 11 workers,
~5.3 s per ply per worker counting both sides: too slow for a phone as it stands.

**Faster hybrid** (opt-in options, Medium/Hard byte-identical on the 550-position golden check): transposition
table shared by the leaf searches, full move generation at the horizon only when in check, material-only
evaluation in the leaf search, MCTS batches of 8 leaves per network call (virtual loss). Time per move at 100 sims,
27 sampled moves, one thread: 1,579 → 725 ms (table −5%, horizon −9%, material-only −35%, batching −19%).

| Training rulesets vs Hard | W / D / L | Score | 95% CI | Arena time (100 games, 11 workers) |
|---|---|---|---|---|
| slow hybrid, 100 sims | 13 / 12 / 75 | 19.0% | 12.5–27.8% | ~19 min |
| fast hybrid, 100 sims | 7 / 11 / 82 | 12.5% | 7.4–20.4% | 9 min |
| slow hybrid, 400 sims | 23 / 31 / 46 | 38.5% | 29.6–48.3% | 82 min |
| fast hybrid, 400 sims | 22 / 31 / 47 | 37.5% | 28.6–47.3% | 36 min |
| fast hybrid, 800 sims | 31 / 25 / 44 | 43.5% | 34.2–53.3% | 69 min |
| fast hybrid, 400 sims, depth-3 leaves (20k nodes) | 22 / 29 / 49 | 36.5% | 27.7–46.3% | 116 min |

At 400 sims the fast hybrid is as strong as the slow one at 2.2x the speed; at 100 sims it may be a little weaker
(intervals overlap, not significant).

More simulations helped a little (800 sims 43.5%, not significant vs 37.5%); a deeper leaf search did not
(36.5%) and cost 2x the time. No hybrid configuration is above Hard yet.

**Ablation** (fast hybrid, 400 sims, depth-2 leaves, training rulesets vs Hard; `--uniform-policy` replaces the
network's policy with uniform priors, `--mix 1` drops its value):

| Removed | W / D / L | Score | 95% CI |
|---|---|---|---|
| nothing | 22 / 31 / 47 | 37.5% | 28.6–47.3% |
| policy | 3 / 12 / 85 | 9.0% | 4.8–16.2% |
| value | 19 / 36 / 45 | 37.0% | 28.2–46.8% |
| both | 4 / 21 / 75 | 14.5% | 8.9–22.7% |

The policy carries the whole gain; the value head contributes nothing measurable. Its training target (the game
result) is the likely cause. Next data run should record the teacher's search score per position (value target)
and its scores for all root moves (soft policy target).

### v4: richer targets (brainrot-v2 data)

Data: 362,099 positions from the depth-4 teacher (150k nodes), recorded with the teacher's own score per position
and the score of every root move within 1 point of the best (10.9 moves per position on average). Kaggle T4,
8 epochs from v1, LR 1e-3, temperature 0.3, value target 0.75 x teacher score + 0.25 x result. Validation policy
3.07 → 2.88, top-1 28.7%, train/validation gap 0.20 (v3: 0.44).

| Hybrid, 400 sims, depth-2 leaves, training rulesets vs Hard | W / D / L | Score | 95% CI |
|---|---|---|---|
| v3 | 22 / 31 / 47 | 37.5% | 28.6–47.3% |
| v4 | 21 / 26 / 53 | 34.0% | 25.5–43.7% |

No measurable gain. Training was clean (no memorization), so the targets were learned; they just did not turn into
better play inside the hybrid.

Found on the way: training on the laptop picked PyTorch's MPS backend (AMD Radeon Pro 5300M, torch 2.2.2) and made
the network worse at every step; the same run on CPU improved it. `train.py` now uses CUDA or CPU unless
`--device mps` is given. Kaggle runs use CUDA and were never affected.

### AI Challenge: where can K3 run? (2026-12-21)

Same timing code on the laptop (`npm run ml:timing`) and as a Neon Function on a test branch (`ml/bench/`),
onnxruntime-web WASM, one thread, sampled positions on training rulesets (laptop 12, Neon 8):

| Settings | Laptop i7-9750H, mean (p90) | Neon Function, Neoverse-V2 arm64, mean (p90) |
|---|---|---|
| K3: hybrid, 800 sims | 7.0 s (8.7 s) | 16.9 s (22.5 s) |
| hybrid, 400 sims | 3.5 s (4.8 s) | 8.5 s (11.1 s) |
| network only, 400 sims | 1.7 s (1.9 s) | 4.0 s (4.4 s) |

Neon is ~2.4x slower per move than the laptop, so the server cannot play K3's moves (about 11 minutes of
waiting per 40-move game). **Determinism:** hashes of the raw network output, the MCTS visit counts and the chosen
move were identical on the laptop (x64) and on Neon (arm64) for 8 of 8 positions (K3 settings, 100 sims). The
browser runs the same WASM file, so the server can check a bot move by recomputing it (not yet checked in a
real browser).

### Policy probe: does the network like open lines? (2026-12-23, owner's question)

The owner, a tournament player, proposed "a rook belongs on an open file", restated by movement: a piece that
slides along lines should stand where its lines are open. Before building anything, we asked the network
(`npm run ml:probe`): in positions from quick games (3,000 games, positions at plies 10/20/30/40), take one piece
with two quiet, safe moves (no capture, no check, destination not attacked) whose reach after the move differs by
4+ squares, and check which one the policy ranks higher. 50% = no preference. 95% Wilson intervals.

| Rulesets | Piece moves like | v3, all pairs | v1, all pairs | v3, equal distance from centre |
|---|---|---|---|---|
| classic | rook / bishop / queen | 73.4% (71.7–75.1, n=2533) | 77.0% (75.3–78.6) | 66.7% (64.4–69.0, n=1634) |
| training | rook / bishop / queen | 68.4% (66.0–70.7, n=1528) | 71.9% (69.6–74.1) | 65.6% (62.6–68.5, n=968) |
| held-out | rook / bishop / queen | 69.6% (67.2–71.9, n=1516) | 75.6% (73.4–77.7) | 65.8% (62.8–68.8, n=960) |
| classic | knight / pawn / king | 93.3% (91.5–94.7, n=910) | 95.4% (93.8–96.6) | 92.9% (68.5–98.7, n=14) |
| training | knight / pawn / king | 95.7% (94.4–96.7, n=1187) | 96.1% (94.9–97.1) | 99.5% (97.0–99.9, n=183) |
| held-out | knight / pawn / king | 96.1% (94.8–97.1, n=1204) | 96.8% (95.6–97.6) | 98.1% (95.2–99.3, n=209) |

The policy clearly prefers the more open square, and it does so just as much on held-out rulesets as on classic
chess, so it is a learned, general habit rather than memorized chess. With centralization controlled (both squares
equally far from the centre, so only open vs blocked lines differ) the preference for sliding pieces is still
about two thirds. v1 (taught by the depth-2 teacher) shows it slightly more than v3. Conclusion: K3 already has
this idea, implicitly, through its policy; it is not a missing piece. A preference of 100% is not the goal (the
less open square is sometimes the better move), so the probe cannot say whether two thirds is too little.

### First real game against AI Level 1 (2026-12-26, owner's game)

Classic rules (a training ruleset), 53 plies, K3 lost. `npx tsx src/analyze-game.ts "<replay code>"` replays it,
scores every K3 move with a depth-4 alpha-beta (400k nodes) and re-runs K3 on the bad ones; K3 reproduced each move.
One game: these are hypotheses for the arena, not results.

- **Turning point while winning** (+4.7 pawns, plies 26–28): the moves that held were given priors of 0.9% (Bf8-b4:
  0 of 800 visits) and 24.0% (Qb2-b1: 51 visits). After the played Bf8-d6 the look-ahead saw the loss (−0.994) but the
  network said +0.76 for Black, so the averaged leaf was −0.12, not an alarm. Loss: 11.5 pawns.
- **Indifferent once lost** (from about −9): the look-ahead's tanh(score / 3) maps −8.7 to −0.994 and −21.5 to −1.000,
  and the network value is −0.99 to −1.00, so every move looks equally lost and the search follows the prior
  (ply 34: b5-b4, prior 73.4%, drops the queen; plies 36 and 50: all leaf values −1.00).
- Correction to an earlier guess: the fast leaf search does follow captures (quiescence, 4 plies); its fast horizon
  only skips mate and stalemate detection at depth 0.

Experiments this suggests (training rulesets for tuning, held-out for the final check): a wider squash
(tanh(score / 8)), a minimum prior for captures and checks, and a higher exploration constant.

