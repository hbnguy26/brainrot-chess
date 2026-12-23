# AI Challenge: design

Status: design only, nothing built yet. Written 2026-12-21.

## 1. What it is

The game has two tracks of opponents:

- **Search bots** (Easy, Medium, Hard, Expert): fixed. Played freely, as today.
- **AI levels** (AI Level 1, 2, 3, …): neural-network bots that get stronger over time. To unlock AI Level k+1,
  a player must **prove** they are stronger than AI Level k across the rules, not just win one game.

## 2. Owner's decisions (2026-12-21)

0. **AI Level 1 = K3**, opened now. The AI track is separate from the bots; no strength comparison on the page yet.
1. A challenge match ends with an **SPRT** (sequential test), not a fixed number of games.
2. **No breakdown by ruleset group** in the first version. One overall verdict.
3. **Passing unlocks the next level.**

## 3. What "stronger across the rules" means

> A player beats AI Level k if, on rulesets drawn **at random** from the whole rule space, their expected
> score against it is above 50%, decided by the SPRT below.

The player never picks the rules. Random rules are what make "across the rules" testable: 46,656 rulesets
cannot all be played, but a fair random sample can.

## 4. Match format

- **Rules are drawn by the server**, uniformly from rulesets not marked broken (`rulesets.is_broken`). A ruleset
  not yet classified is checked on first draw by the same test the Daily Challenge uses.
- **Each ruleset is played twice, colors swapped.** Many cursed rulesets favour one color heavily; the pair
  cancels that out. The SPRT only looks at the result after a pair is complete.
- **No Undo.** Every move goes through the server.
- **The bot's strength is fixed in compute, not time**: a set number of MCTS simulations per move. A
  time limit would make the bot weaker on slow devices and the verdicts would not be comparable.
- One match in progress per player per level. Abandoning a game scores it as a loss (otherwise a player could
  quit every losing game and keep only the wins).

## 5. The SPRT (owner's part)

This is the statistics task the owner kept for themself. The code will call one pure function, and everything
around it (database, API, UI) treats it as a black box:

```ts
type Pair = readonly [number, number];                        // player's score in each game of a pair
type Verdict = 'pass' | 'fail' | 'continue' | 'not_proven';
function sprtVerdict(pairs: readonly Pair[], params: SprtParams): Verdict;  // packages/engine/src/sprt.ts
```

Built 2026-12-21: `packages/engine/src/sprt.ts` (generalized SPRT, normal approximation, the method chess-engine
testing uses) and the simulator `npm run ml:sprt` (`ml/src/sprt-sim.ts`). Both take the parameters below as
inputs; none are chosen yet.

Decisions the owner makes and justifies in `docs/sprt.md`:

| Decision | Question |
|---|---|
| H0 and H1 | Which score means "not stronger" (e.g. 50%) and which means "clearly stronger" (e.g. 65%)? |
| α and β | How often may a player who is not stronger pass by luck? How often may a stronger one fail? |
| Model of a pair | Count each game (trinomial: win/draw/loss) or each pair (pentanomial: 0 to 2 points)? Paired games are not independent; the pentanomial model accounts for that. |
| Cap | SPRT can run long when the player is close to the bot. After how many pairs does the match stop with "not proven", and how does the cap change the real α and β? |
| Prior | How many pseudo-results (`prior`) to add to each outcome before estimating the variance? With 0, a first pair of two wins gives variance 0 and an instant pass; larger values make early verdicts more cautious. |

**How it is checked** (Claude builds the harness, the owner reads the numbers): a simulation plays 100,000
virtual matches for a range of true player strengths (40%, 50%, 55%, 60%, 65%, 75%) and reports the pass rate
and the average and 95th-percentile number of games. The measured pass rate at H0 must be at most α, and at H1
at least 1 − β. Those curves go in `docs/sprt.md` and in the journal.

Until `docs/sprt.md` exists, nothing is built that depends on the thresholds.

## 6. AI levels

- **Each level is a frozen model plus fixed settings** (network file, simulations, hybrid on/off). It never
  changes once released, so "X% of players beat AI Level 2" keeps its meaning. Stored with a hash of the model.
- **AI Level k+1 is released only if it beats AI Level k significantly in the arena on held-out rulesets**
  (the rule already used for K1, K2, K3).
- "Upgraded with player data": challenge games are saved move by move, so they can become training data
  for the next level. Games on held-out rulesets are never used for training, as today.
- Each level shows: how many players tried it, how many passed, and the pass rate with its 95% interval.

## 7. Where the bot runs

**Measured 2026-12-21** (`npm run ml:timing` on the laptop; the same code as a Neon Function on a test branch,
`ml/bench/`; 12 and 8 sampled positions on training rulesets, one thread, onnxruntime-web WASM in both):

| Settings | Laptop (Intel i7-9750H) | Neon Function (Neoverse-V2, arm64) |
|---|---|---|
| K3: hybrid, 800 sims | mean 7.0 s/move (p90 8.7 s) | mean 16.9 s/move (p90 22.5 s) |
| hybrid, 400 sims | 3.5 s (p90 4.8 s) | 8.5 s (p90 11.1 s) |
| network only, 400 sims | 1.7 s (p90 1.9 s) | 4.0 s (p90 4.4 s) |

**Rejected: the server plays the bot's moves.** At 17 s per bot move, a 40-move game would keep the player
waiting about 11 minutes in total, and every game would cost that much Function compute.

**Measured: the computation is bit-identical across machines.** A probe (`GET /?probe`) hashed the network's raw
output bits, the MCTS visit counts and the chosen move for 8 positions (K3 settings, 100 sims). Laptop (x64) and
Neon (arm64) gave the same hashes for all 8. Both use the same onnxruntime-web WASM file the browser uses; WASM
floating point is deterministic by specification, which is what makes this work. (Not yet checked: the same
probe inside a real browser.)

**Proposal now: the browser plays the bot, the server spot-checks.** The browser runs K3 and sends each bot move
with the player's moves. After a game, the server recomputes a few bot moves chosen at random (e.g. 3 per game,
about 50 s of Function compute, run after the response) and voids the match if any differs. A player who altered
5% of the bot's moves would face about 60 checks over a 20-game match and be caught with probability
1 − 0.95^60 ≈ 95%. The cost: K3 takes about 7 s per move on a laptop and more on a phone.

## 8. Unlock and data

Players are anonymous (a browser-generated id). Progress is tied to that id, so clearing the browser loses it.
Accounts are out of scope for now.

New tables (sketch):

- `ai_levels`: level number, model hash, settings, released at.
- `ai_matches`: player, level, status (`playing` / `passed` / `failed` / `not_proven` / `abandoned`), started,
  finished.
- `ai_match_games`: match, pair index, color, ruleset, game id (the existing `games` and `moves` tables hold
  the moves).
- `ai_unlocks`: player, highest level unlocked. AI Level 1 is always open.

## 9. What this cannot prevent

- A player can get help from another engine. No public engine plays these rules, but our own Expert runs in
  any browser, and Expert is stronger than the current AI. The verdict proves "this account beat the bot",
  not "this person did it alone". The UI says so.
- A match lost on purpose costs nothing but time; it does not affect anyone else.

## 10. Open questions for the owner

1. ~~AI Level 1 is weaker than Hard today.~~ **Decided 2026-12-21 (owner): open the AI track now, with K3
   (hybrid, 800 simulations) as AI Level 1.** The AI track is separate from the search bots, so the page does not
   compare them. How the AI levels compare with the bots (and their win rates) comes later, in a planned feature
   that compares models and bots on the web.
2. **Bot speed in the browser.** K3 at 800 sims is about 7 s per move on a laptop (phones slower). Keep K3 exactly
   (its strength is measured), or measure a faster setting as AI Level 1 instead?
3. **Spot-check rate.** How many bot moves per game the server recomputes (compute cost vs chance of catching an
   altered move).

## 11. Build order (after the SPRT thresholds exist)

1. `sprt.ts` + simulation harness, with tests (owner sets the thresholds).
2. ~~Timing of the bot inside a Neon Function.~~ Done 2026-12-21 (§7). Remaining: the determinism probe in a browser.
3. Tables + migration; API: start match, play move, get match; with tests on PGlite.
4. Web: AI track screen, match progress (pairs played, current verdict), unlock state.
5. Arena check that AI Level 1 settings are frozen; release.
