# Brainrot Chess: project journal

<!-- For Claude (any session): keep this file updated after every milestone, in the format described in
     CLAUDE.md ("Project journal"). Real measured numbers only, with confidence intervals. -->

A running record of what was built, why, what was measured and what went wrong.
It is the source for interviews and recruiter conversations: every number here comes from a real run in this repo.

Live: https://brainrot-chess.vercel.app

---

## 1. The project in one paragraph

Brainrot Chess is chess where any piece can be told to move like any other piece (a pawn that moves like a queen,
a king that moves like a knight). That gives 6⁶ = **46,656 possible rulesets**. On top of the game I built:
a **Daily Challenge** for US players (one ruleset per day for everyone, a server-refereed game, a leaderboard and streaks),
deployed on **Neon Postgres + Neon Functions + Vercel**; and an **AI** that plays any ruleset, including rulesets it
never saw, built in three levels: rule-derived search, self-play tuning, and a neural network trained with an
AlphaZero-style pipeline on a free Kaggle GPU.

## 2. How it was built (say this plainly)

I built it with **Claude Code (an AI coding agent) as the implementer**, and I was the person directing it.
I chose the product (the game, the Daily Challenge, the reset rule, one AI for all rulesets) and the design options
when there were real trade-offs, such as how to encode the rules for the network. I ran the cloud parts (Neon,
Vercel, Kaggle training), read the results, and decided what to do next. The agent wrote the code and the tests
and ran the local experiments.

Be upfront about this in interviews. The skills it shows are real and current: specifying work for an AI agent,
reviewing what it produced, setting up measurements so nothing is taken on faith, and making product and engineering
calls. Being able to explain every decision below is what makes it your project.

## 3. Timeline

| Date | Milestone |
|---|---|
| 2026-12-06 | Playable prototype: rules engine, board UI, pass & play, greedy bot, shareable ruleset links |
| 2026-12-06 | Daily Challenge on Neon Postgres: server-authoritative games, leaderboard, streaks |
| 2026-12-06 | Deployed: API as a Neon Function (us-east-2), web on Vercel, nightly cron trigger |
| 2026-12-06 | "Reset the game": first attempt is ranked, later ones are practice |
| 2026-12-10 | AI levels 1 and 2: rule-derived alpha-beta, engine made ~36x faster, self-play tuner |
| 2026-12-10 | Level 3 pipeline: encoding, ResNet, data generation, training, MCTS, arena, ONNX in the browser |
| 2026-12-10 | 20,000 teacher games generated (1.88M positions, 54 min on 11 CPU cores) |
| 2026-12-13 | v1 network trained on Kaggle T4 GPU (6 epochs) |
| 2026-12-14 | v1 evaluated: generalizes to unseen rulesets; reached its teacher; needs self-play to go further |
| 2026-12-15 | Self-play script hardened for unattended runs (time limit, per-batch failure isolation, incremental metadata) |
| 2026-12-15 | Self-play generation 1, overnight: v1 played itself for 6.3 h at 300 MCTS sims/move: 1,136 games, 126k positions, 0 failed batches; v2 training package built |
| 2026-12-15 | v2 trained on Kaggle (T4, 9 min) from v1 on the newest 500k positions (all 126k self-play + 374k imitation); ONNX parity max diff 4.3e-6 |
| 2026-12-15 | Arena: v2 shows no measurable gain (vs Hard 8.0%, same as v1; vs v1 46.0%, CI 36.6–55.7%). v2 not adopted |
| 2026-12-15 | Stronger teacher found: alpha-beta depth 4 (150k-node budget) beats Hard 80.0% (CI 71.1–86.7%); data generator hardened for overnight runs |
| 2026-12-16 | Depth-4 teacher data, overnight (survived an editor restart and a reboot by resuming into new directories): 591k positions, 0 failed games; v3 package built from a consistent snapshot while generation kept running |
| 2026-12-16 | v3 trained on Kaggle (T4, 8 epochs) from v1 on 591k depth-4 teacher positions; arena: no measurable gain over v1 (100 sims 4.5%, 400 sims 19.0% vs Hard). Not adopted |
| 2026-12-16 | Hybrid MCTS (v3 network + short alpha-beta at the leaves, no retraining), tuned on training rulesets: 6.0% → 19.0% vs Hard at 100 sims, 38.5% (CI 29.6–48.3%) at 400 sims. First real gain for the neural AI; still below Hard |
| 2026-12-16 | Profiled hybrid MCTS: 75% of its time is the alpha-beta leaf search. Engine speed-up #2 (precomputed square tables, allocation-free evaluation, cached piece values): 9.0 → 7.5 µs/node, outputs byte-identical to before on 550 positions at Medium and Hard settings |
| 2026-12-16 | Faster hybrid (opt-in for the AI only: shared transposition table, check-only horizon, material-only leaf eval, batched network calls): 2.2x faster per move; at 400 sims same strength on training rulesets (37.5% vs 38.5%) |
| 2026-12-16 | Fast hybrid at 800 sims vs Hard (training rulesets): 43.5% (CI 34.2–53.3%, n=100), up from 37.5% at 400 sims but not significant; still not above Hard |
| 2026-12-16 | Fast hybrid with a deeper leaf search (400 sims, depth-3 leaves) vs Hard (training rulesets): 36.5% (CI 27.7–46.3%, n=100), no better than depth-2 leaves and 2x slower. Conclusion: more simulations helped a little, deeper leaves did not; the hybrid stays below Hard |
| 2026-12-16 | Ablation of the hybrid (which parts of the network help?): without the network's policy 9.0%, without its value 37.0%, without both 14.5%, vs 37.5% with both. The policy carries all the gain; the value head adds nothing measurable |
| 2026-12-16 | Started v4: new training-data format (brainrot-v2) with the teacher's score per position and soft policy over every move within 1 point of the best; overnight depth-4 generation in this format (Medium/Hard outputs unchanged on the 550-position check) |
| 2026-12-17 | Data generation moved partly to Kaggle's free CPUs (owner looked up the limits: 12 h per run, 5 background CPU runs at once, no weekly CPU quota): the engine and generator ship as a 39 KB package and a notebook, so up to 20 extra cores make data while the laptop is off |
| 2026-12-17 | v4 package built (362k brainrot-v2 positions, init from v1). A pre-upload test run caught a local training bug (PyTorch's MPS backend on the Mac's AMD GPU trained the network backwards); fixed by defaulting to CUDA or CPU |
| 2026-12-17 | v4 trained on Kaggle (T4, 8 epochs from v1, 362k brainrot-v2 positions, temperature 0.3, value mix 0.75): validation policy 3.07 → 2.88 over 8 epochs, top-1 28.7%, train/validation gap 0.20 (v3: 0.44); browser runtime matches PyTorch (max diff 6.7e-6) |
| 2026-12-17 | Arena: v4 in the hybrid (400 sims, training rulesets) vs Hard 34.0% (CI 25.5–43.7%, n=100), vs v3's 37.5% in the same setup: no measurable gain. The richer targets trained cleanly but did not make a stronger player; not adopted |
| 2026-12-17 | Phase 0 of the plan to beat Hard: new **Expert** level (depth-4 alpha-beta, 150k nodes) in the web app, all bots moved to a Web Worker with a 3 s cap. Whole ladder measured on held-out rulesets: Medium beats Easy 99.0%, Hard beats Medium 73.0%, Expert beats Hard 80.0%; every step significant. Medium/Hard outputs unchanged (550-position check), so Daily Challenge replays are safe |
| 2026-12-17 | Data generation for the next model stopped by the owner at 557,530 depth-4 positions (5,625 games, 0 failed) after v4 showed no gain; kept for the learned-evaluation phase |
| 2026-12-19 | Phase 0 deployed to production (Expert level, bots in a Web Worker); first deploy attempt stalled uploading 2 GB of local training data, fixed by excluding ML folders from the upload |
| 2026-12-19 | Visual redesign deployed: the owner judged the first look (dark purple, neon green, emoji on every button) as generic "AI-made" and chose a minimal, classical style drawn from chess's Indian origin: ivory, sandstone and teak, indigo accents, serif headings; live board preview on the home page, rules written in words, phone overflow fixed |
| 2026-12-20 | Player feedback form (owner's request): one free-text box on every screen; each message is saved in Postgres first, then emailed to the owner through Resend; plain text only, 2,000-character limit, 30 messages/hour cap; the owner's address lives in a server setting, not in the code. 5 new tests (54 total). Deployed the same day (migration, API, web) and checked end to end on the live site |
| 2026-12-21 | Designed the AI Challenge (docs/ai-challenge-design.md): a second track of neural-network levels; to unlock the next level a player must prove they are stronger on random rulesets, in color-swapped pairs, decided by a sequential test (SPRT). Owner's decisions: SPRT rather than a fixed number of games, one overall verdict (no breakdown by ruleset group yet), passing unlocks the next level |
| 2026-12-21 | Owner opened the AI track with K3 (hybrid, 800 sims) as AI Level 1, separate from the bots; strength comparisons left to a later model-vs-bot feature |
| 2026-12-21 | Measured before building the AI Challenge: K3 takes 7.0 s per move on the laptop and 16.9 s inside a Neon Function (same code, test branch), so the server cannot play the bot. A determinism probe found the network and the whole search bit-identical on x64 and arm64 (8 of 8 positions), so the server can instead spot-check bot moves the browser played. Also built the SPRT (`packages/engine/src/sprt.ts`, 6 tests) and a simulator of challenge matches for the owner to choose thresholds |
| 2026-12-23 | Policy probe on the owner's chess idea ("a long-range piece belongs on open lines"): K3's network already prefers the more open of two quiet, safe squares for sliding pieces 68–73% of the time (66% with centralization controlled), equally on held-out rulesets, so the idea is already learned implicitly; checked before building anything |
| 2026-12-23 | **AI Level 1 (K3) live in production** (owner's decision). The hybrid's settings moved into the engine (`AI_LEVEL_1`), so the web app and the ML scripts run the same code; bit-identical to the measured K3 on 8 of 8 probe positions. Runs in its own Web Worker: in headless Chrome on the laptop about 6 s per move (5.4–6.6 s over 4 moves) with the page fully responsive; Undo during a search cancels it cleanly. Checked on the live site after deploy |
| 2026-12-23 | Code published on GitHub, public: github.com/hbnguy26/brainrot-chess (owner's decision). History scanned first for secrets and personal data (none found); commit emails switched to GitHub's no-reply address before the first push |
| 2026-12-23 | CrazyGames build prepared (owner's request): `npm run build:crazygames` makes a 5.7 MB zip (17 MB unpacked, 9 files, under the 20 MB mobile-homepage limit) that calls the API directly; the API gained a CORS allowlist with `*.crazygames.com` support, deployed and checked on production (allowed for crazygames.com origins, refused for a look-alike domain). Share links hidden in that build. Tested in a cross-origin iframe at 1080×607: AI Level 1 loads and replies in 7.6 s. Covers and 18 s preview videos made with Playwright and ffmpeg. Submission text and checklist in `docs/crazygames.md` |
| 2026-12-23 | Plan for a Reddit version written (`docs/reddit-plan.md`), after the owner chose a long-lived community over a portal. Checked against Reddit's developer rules first: apps may not link out, and personal API domains are not approved, so the Reddit version would run its own Daily on Reddit's storage. Proposal only, nothing built |
| 2026-12-23 | Reddit plan put on hold (owner's decision). Nothing built; the plan stays in `docs/reddit-plan.md` |
| 2026-12-25 | Interactive explainer of AI Level 1 (`docs/explainer/ai-level-1.html`, owner's request): the real K3 run on two training-ruleset positions, recorded by `ml/src/explainer-data.ts` (network prior, visit counts after 8 to 800 simulations, the 19 input planes, both leaf opinions). In one position the search overrules the network's favourite after 256 simulations (final: 238 of 800 visits for a move the network gave 6%); in the other it confirms the network's 32% favourite, a queen capture, with 697 of 800 visits. Network size counted from the layer shapes: 463,427 numbers. Added the same week: flow diagrams of training and of one move, a diagram of the network's layers, and a list of improvement levers, each tied to the experiment that tested it |
| 2026-12-26 | "Copy game" button and a saved game in progress (owner's request, after AI Level 1 blundered pieces in a live game and the game could not be recorded): every move is saved on the player's device only, a Resume card brings the game back after a reload, and Copy game gives the rules, the moves and a replay code the engine rebuilds exactly (Chaos rule changes included). 3 new tests (66 total); checked in a browser (two moves, reload, Resume, Copy). Deployed the same day and checked the same way on the live site |
| 2026-12-26 | First analysis of a real game against AI Level 1 (the owner's, classic rules, copied with the new button; `ml/src/analyze-game.ts`). Two failure modes found, one game only, so hypotheses for the arena, not results: (1) while winning, K3 missed a threat because the saving moves had network priors under 1% (one got 0 of 800 visits) and the network's value was over-optimistic (+0.76 where the look-ahead saw −0.99), so their average hid the danger; (2) once more than about 9 pawns behind, every move scores −1.00 (both the network and the look-ahead's tanh(score/3) saturate), so the search cannot tell losing a pawn from losing the queen and plays by prior |
| 2026-12-27 | Waiting states (owner's report: the Daily card and the AI Level 1 button appeared only after a silent delay). Measured on the live site: the Daily API took 0.7–2.2 s and the model check 1.8 s. Now the Daily card shows "Loading today's challenge…" and a Try again link on failure, the AI Level 1 button shows as loading until the model check answers (the check now starts on the home screen), and the first AI move says it is loading the AI. Checked in a browser with the network slowed on purpose; deployed the same day and checked on the live site with the real AI |
| 2026-12-27 | Usage check and visitor counting. A read-only query on the production database showed one player so far (the owner): 3 Daily games started, none finished, 0 practice resets. Games against the bot are not stored on the server, and visits were not counted at all. Added Vercel Web Analytics (cookieless page views; left out of the CrazyGames build). It only went live on 2026-12-29: enabling it in the Vercel dashboard needs one more deploy before the script is served |
| 2026-12-29 | Fixed Chaos-mode captions (owner's report): the "rules re-rolled" caption stayed on the board instead of fading. Checked in a browser, with and without reduced motion; deployed the same day and checked on the live site |
| 2026-12-29 | First outside visitors: the owner shared the game on LinkedIn; about 2 hours later Vercel Analytics showed 4 visitors from LinkedIn. None of them started a Daily Challenge (database check); bot and pass & play games are not recorded, so what they did on the site is unknown |
| 2026-12-29 | Real-player measurement (owner's request): anonymous game reports for two-player and bot games, replayed and checked by the server (`played_games` table, 8 server tests), a privacy note on the home screen, and `npm run stats` for players, returning players, games and humans vs AI Level 1. Checked end to end in a browser against a local database, then deployed (additive migration, API, web); a test report on the live site was stored and scored correctly. The owner's and test browsers are excluded, so the count starts at zero on 2026-12-29 |
| 2026-12-30 | First players recorded by `npm run stats`: 3 unique browsers in the first day (2 Daily Challenge games, 1 two-player game, all between 00:53 and 03:16 New York time), owner and test browsers excluded. Too few to say anything about retention |
| 2026-12-30 | All-time Daily rating (owner's idea; Claude chose the method): Glicko-1, the way chess sites rate puzzles. Each day's challenge has its own rating, so a win on a day most players lose counts for more; the board sorts by rating minus twice its uncertainty. Stored as 4 columns per player and 2 per day, no history table; `npm run ratings:rebuild` recomputes everything from Daily entries. 10 new tests (86 in all), checked in a browser against a local database, then deployed (additive migration, API, web) and backfilled from existing Daily games: 2 players rated |
| 2026-12-30 | All-time top 5 on the home screen for every visitor, not only after a finished Daily (owner: newcomers should see the number to beat). Shows the visitor's own rank when they have one |
| 2026-12-30 | Today / All-time tabs on the home screen (owner's request), so a visitor can see today's board without finishing the challenge. Opens on Today once someone has finished, else on All-time |
| 2026-12-30 | Names, earned badges and optional sign-in with Google or Lichess (owner's request; Claude designed it). Leaderboard names with server-side rules (length, characters, slurs in English and Vietnamese, reserved and look-alike names, unique ignoring case); badges for a streak, yesterday's best win and a Lichess account, worked out on read; sign-in stores only the provider's account id. A privacy page. 115 unit and integration tests, plus a 19-check browser run against fake Google and Lichess; Lichess's real endpoints accept the request shape. Deployed (additive migration, API, web); on the live site the Lichess button reaches lichess.org's login with PKCE and our return address. Google waits for the owner's OAuth client id. `npm run stats` now also prints database size against the 1 GB Free plan (8.2 MB, 0.8%) |

## 4. Architecture

```
packages/engine     Pure TypeScript rules engine. The same code runs in the browser, on the server
                    and in the training scripts, so the rules exist in exactly one place.
                    Also: alpha-beta search, MCTS, the network's input encoding.
packages/contracts  zod schemas shared by API and web (one source of truth for request shapes)
packages/db         Drizzle schema + SQL migrations for Neon Postgres
apps/server         Hono API: Daily Challenge referee, leaderboard, stats; deployed as a Neon Function
apps/web            React 19 + Vite. Calls /api on the same origin (Vercel rewrites to the Function)
ml/                 Self-play data, PyTorch training, Kaggle notebook, arena (evaluation)
```

```
Browser ──/api──► Vercel (static + rewrite) ──► Neon Function (Hono) ──► Neon Postgres (us-east-2)
                                                     ▲
                                Neon cron trigger ───┘ 05:15 UTC: create upcoming challenges, compute stats
```

## 5. Key decisions and why

**Product**
- **Minimal, classical look inspired by chess's Indian origin (owner's decision).** The first design looked like a
  default AI-generated app, which works against a portfolio piece. A calm, classical frame makes the absurd rules the
  joke, instead of the interface.
- **Daily Challenge day boundary at midnight New York time.** The audience is American players.
- **Only the first game of the day is ranked; resets are practice.** Resetting an unfinished ranked game records a
  loss, otherwise "reset until lucky" would break the leaderboard. Practice is capped at 20 attempts a day.
- **Rulesets live in the URL** (`#r-nnbrqk`), so any ruleset can be shared as a link without a backend.

**Backend**
- **The server is the referee.** Every move locks the game row (`SELECT … FOR UPDATE`), replays the move log with
  the shared engine, validates the move, plays the bot's reply and stores both in one transaction. The client is
  never trusted. A refresh resumes the game; it never grants a retry.
- **The bot is deterministic** (seeded PRNG keyed by game id and ply), so any game can be replayed and audited.
- **Invariants enforced by the database**, not only by code: primary keys and check constraints (one ranked entry
  per player per day, attempt numbers 1–20). Reset is idempotent: a double click can't create two games.
- **Statistics that don't lie with small numbers**: win rates shown with a Wilson confidence interval.
- **Migrations tested on a throwaway Neon branch** before production.

**AI**
- **Never train one bot per ruleset.** With 46,656 rulesets that can't scale. Every AI level reads the rules as
  input and plays any ruleset.
- **Level 1 derives piece values from the rules**: a movement's value comes from how many squares it reaches on an
  empty board, so a pawn that moves like a queen is automatically valued like a queen.
- **Held-out rulesets.** About 10% of all rulesets (chosen by a hash of the ruleset code) are never used for
  tuning or training, only for evaluation. This is the train/test split of this project.
- **Ship only what is statistically better.** The tuner and the arena report 95% confidence intervals, and the
  tuner refuses to ship weights unless the lower bound beats the old ones.
- **Network input: the rules painted on each square** (my choice of three options). Besides "which piece is here",
  the network sees "how the piece on this square moves today". The alternative, a separate ruleset vector, would
  force the network to learn the link between rules and pieces by itself.
- **Rules in one language.** Self-play and evaluation run the TypeScript engine; Python only trains. A second
  implementation of the rules in Python would drift.
- **Training cost ≠ serving cost.** Training runs once on a free Kaggle GPU. The model (1.9 MB, 463k parameters)
  runs in the player's browser with onnxruntime-web, so serving costs nothing however many people play.
- **Parity check between PyTorch and the browser runtime** on every export (max difference 2.4e-7 to 6.9e-6),
  so a layout mistake can't silently ruin the model.
- **Ship a stronger search level before the AI is ready** (owner's decision). Four network versions did not beat
  Hard, while depth-4 alpha-beta beat it 80% of the time. Players get a harder level now; the neural AI stays hidden
  until it beats Hard on held-out rulesets. (Superseded 2026-12-21, see the AI Challenge decision below.)
- **Teach the value head from the teacher's score, not the game result** (owner approved, after the ablation).
  A game result is one label for ~100 positions, and many games end by a move cap; the ablation showed the value
  head learned nothing useful from it. The new data format (brainrot-v2) stores, for every position, the depth-4
  teacher's own score and how far each good move scored below the best (soft policy). Old data still loads, so
  the trainer can mix both and decide the blend at training time.
- **AI Challenge: "stronger across the rules" is decided by a sequential test on random rulesets** (owner's
  decisions: SPRT, one overall verdict, passing unlocks the next level). No one can play 46,656 rulesets, but a
  random sample the player cannot choose, played in color-swapped pairs, can be tested. SPRT stops as soon as the
  evidence is enough, so a much stronger player passes in few games. The owner sets and checks the SPRT
  thresholds by simulation. Measured, then proposed (not yet decided): the browser plays the bot and the
  server recomputes a few random bot moves per game. Playing every bot move on the server was measured at 17 s
  per move, too slow; the spot check works because the computation was measured bit-identical across machines.
- **Open the AI track now with K3 as AI Level 1** (owner's decision, 2026-12-21; replaces "hide the AI until it
  beats Hard"). The AI levels are a separate track, a ladder to climb, not a step above the bots, so the page does
  not compare them with Hard. Comparing models and bots (with measured win rates) is planned as its own feature.

- **Ship K3 as AI Level 1 now, though it is not stronger than Hard** (owner's decision, 2026-12-23). The repo
  rule "ship a model only on a significant arena gain" is about replacing one model with another; this is the
  first model shipped, as the first rung of a separate AI track. Settings are frozen in `AI_LEVEL_1`; a future level
  must beat it significantly on held-out rulesets.

- **Also publish on CrazyGames, keeping the Daily Challenge** (owner's request, 2026-12-23). A portal brings
  players the site cannot reach on its own. The CrazyGames build talks to the same API, so both sites share one
  leaderboard; only share links are removed, since a link to the portal's iframe would not open for a friend and
  the portal does not allow links out. Basic Launch only: no ads and no revenue share, because the owner is on an
  F-1 visa.

- **Aim for a long-lived community on Reddit rather than a portal** (owner's direction, 2026-12-23). Reading the
  CrazyGames Developer Terms showed that a game left in Basic Launch stays only until CrazyGames removes it, and
  staying longer means Full Launch with ad revenue, which the owner's F-1 status rules out for now. On Reddit the
  community is a subreddit the owner moderates, which outlives any single app version. Plan in `docs/reddit-plan.md`; on hold since 2026-12-23 (owner's decision).

- **Measure real players, not page views, and never take the browser's word for a result** (owner's request,
  2026-12-29: numbers that can go on a resume). Page views say little, so every game played in the browser is
  reported anonymously (rules, moves, result; no names or emails) to `POST /api/games/report`. The server replays
  the moves with the rules engine and works out the result itself, so a stored game is always a legal game; Chaos
  re-rolls are checked too (only after every 6th ply, never leaving the mover in check). `npm run stats` reports
  players, returning players, active players, games by mode and humans vs AI Level 1 with a 95% interval, and
  leaves out the owner's and test browsers. A "player" is a browser (anonymous id), which is what the numbers
  should be called.
- **Sign-in keeps only an account id; no auth service, no sessions table** (owner: "save database space";
  Claude chose the design). The player is still the random id in the browser, and signing in only ties it to
  Google's account id or a Lichess user id, so the same player comes back on another device. A full auth
  system would store emails, sessions and tokens (roughly 1–2 KB a user); this stores about 30 bytes, in
  partial unique indexes that cost nothing for anonymous players. The server verifies everything itself:
  Google ID tokens against Google's keys, issuer, audience and expiry; Lichess codes by swapping them for a
  token (PKCE, no scopes), reading the id, and revoking the token at once. Google and Lichess were picked by
  the owner: Lichess needs no app registration and fits chess players; Facebook needs a Meta app plus a
  data-deletion flow, and Chess.com OAuth needs an application and approval, so both wait. Names do not
  require sign-in, so a new player can get on the board at once.
- **Badges are earned, never chosen, and never stored** (owner's choice). A streak of 3+ days, a crown for
  yesterday's best winning score, and a mark for a Lichess account are worked out from existing rows when a
  board is read (three queries per board, not per row).
- **An all-time Daily rating with Glicko-1, not a points total or a win count** (owner asked for a fair,
  skill-based ranking that stays small in the database; Claude chose the method). A points total rewards
  playing every day more than playing well, and win counts ignore that some rulesets are much harder than
  others. Everyone plays the same position against the same bot each day, so each day is rated as an opponent,
  as chess sites do for puzzles: losing to an easy day costs more than losing to a hard one. A quick win scores
  higher than a slow one (from 1 down to 0.6 at 100 moves), and a ranked game given up with Reset counts as a
  loss. The board sorts by rating minus twice its uncertainty (RD), so one lucky day does not top it, and RD
  grows back while a player is away. Storage: rating and RD are 4 bytes each, so a player costs about 14 more
  bytes and a day 8; no rating history is kept, because it can be rebuilt from Daily entries in finish order
  (a test checks that the rebuild matches the live updates).

## 6. Results (all measured)

**Engine performance.** Alpha-beta started at 675 ms per move (depth 2), too slow to play or to generate data.
Profiling showed most time was not chess logic but closures created on every call, plus full-board scans.
Three fixes (attack detection that looks outward from the target square, trying moves in place instead of
copying the board, hoisting the helpers) brought it to **18 ms per move, about 36x faster**. Parity tests compare
the fast code with the original on more than 100,000 positions.

**Difficulty ladder** (each level vs the one below, 50 held-out rulesets × 2 colours, the exact code players meet):

| Match | Win / draw / loss | Score | 95% CI | ≈ Elo gap |
|---|---|---|---|---|
| Medium vs Easy | 99 / 0 / 1 | 99.0% | 94.6–99.8% | +800 (capped: near-certain) |
| Hard vs Medium | 65 / 16 / 19 | 73.0% | 63.6–80.7% | +173 |
| Expert vs Hard | 72 / 16 / 12 | 80.0% | 71.1–86.7% | +241 |

Every step is a significant improvement. Expert costs ~0.5 s per move on one laptop core (Hard ~0.08 s); the web
app runs it in a Web Worker with a 3-second safety cap for slow phones.

**Level 2 tuning** (SPSA, 150 iterations × 22 games, validated with 400 games on 200 held-out rulesets):
tuned vs hand-picked weights **52.5% (95% CI 47.6–57.3%)**. Not significant, so it was not shipped, and Hard is
stronger only because it searches deeper. This is a deliberate "no": a lucky +2.5% would have been easy to ship.

**Level 3, v1** (imitates the level-1 bot; 1.88M positions; Kaggle T4, 6 epochs):

| | Result |
|---|---|
| Validation policy loss | 8.3 (random) → **2.21** |
| Picks the teacher's exact move (of ~4,096) | **42.8%** |
| v1 (100 sims) vs Hard, **held-out** rulesets | 8.0% (CI 4.1–15.0%) |
| v1 (100 sims) vs Hard, training rulesets | 10.0% (CI 5.5–17.4%) |
| v1 (400 sims) vs Hard, held-out | 17.5% (CI 11.3–26.1%) |
| Teacher (the bot v1 imitated) vs Hard, held-out | 21.0% (CI 14.2–30.0%) |

What it means:
1. **It generalizes.** Unseen rulesets score the same as training rulesets, so the encoding works.
2. **Its intuition is useful.** 4x more search doubles the score.
3. **It has caught up with its teacher**, so imitation is done. Beating Hard needs self-play.

**Self-play generation 1** (overnight, unattended): 1,136 games, 126,422 positions, 179 games/hour on 11 cores,
no failed batches. Policy targets are MCTS visit distributions (15 moves per position on average; the top
move gets 48% of the visits), richer than the single teacher move used for v1. 54% of games still end at the
move cap and are scored by material.

v2 training (Kaggle T4, 6 epochs, 9 min, initialised from v1, LR 1e-3, newest 500k positions = all 126k self-play + 374k imitation): val policy 2.142, value 0.264, top-1 47.1%. These are **not comparable** to v1's 42.8%: the validation set is different (25% self-play) and most of it is imitation data v1 had already trained on. Whether v2 is stronger is decided only by the arena.

Arena for v2 (100 sims, 50 held-out rulesets × 2 colours, same openings as v1's arena):

| Match | Win / draw / loss | Score | 95% CI |
|---|---|---|---|
| v2 vs Hard | 6 / 4 / 90 | 8.0% | 4.1–15.0% |
| v1 vs Hard (for comparison) | 4 / 8 / 88 | 8.0% | 4.1–15.0% |
| v2 vs v1 | 29 / 34 / 37 | 46.0% | 36.6–55.7% |

**No measurable improvement**: v2 equals v1 against Hard, and the head-to-head interval includes 50%. v2 is not
adopted. Likely causes, not yet tested: self-play was only 25% of v2's training mix, so the imitation data pulled
it back toward the teacher; 1,136 games is very little for 46,656 rulesets; and over half the self-play games were
scored by material, so value labels are noisy (55% of v2-vs-v1 games were also decided by material).

What this taught: imitation learning caps the network at its teacher's level, and one small self-play generation on
a laptop is not enough to break that cap. The next plan is a stronger teacher (a deeper alpha-beta search than Hard)
for imitation data, then self-play from that stronger start.

**Stronger teacher candidate** (measured before spending a night on data). Cost of a full depth-4 search, 67 sampled
positions: median 55k nodes / 0.56 s, 90th percentile 386k nodes / 4.4 s, so the teacher is capped at 150k nodes
(about three quarters of moves finish depth 4; the rest use depth 3, the same budget mechanism Hard uses).

| Match (50 held-out rulesets × 2) | Win / draw / loss | Score | 95% CI |
|---|---|---|---|
| Alpha-beta depth 4, 150k nodes vs Hard | 72 / 16 / 12 | **80.0%** | 71.1–86.7% |
| Old teacher (depth 2, 4k nodes) vs Hard | 15 / 12 / 73 | 21.0% | 14.2–30.0% |

The new teacher is clearly stronger than Hard, so imitating it is worth the compute. It is about 25x slower than the
old teacher: a smoke run made 11 games in 117 s on 11 workers (≈340 games/hour, ≈92 positions per game).

**v3: imitating the depth-4 teacher.** Data: 591,230 positions from about 6,000 teacher games, generated overnight on
the laptop. Kaggle T4, 8 epochs, initialised from v1, LR 1e-3, no old-teacher data. Validation: policy 2.49, top-1
35.2% (the deeper teacher is harder to predict; not comparable to v1's 42.8%). Train policy 2.05 vs validation 2.49,
a much wider gap than v1's (2.00 vs 2.21), and validation stopped improving after epoch 6: the network is starting to
memorize, a sign of too little data for this teacher.

| vs Hard (50 held-out rulesets × 2) | Win / draw / loss | Score | 95% CI |
|---|---|---|---|
| v1, 100 sims | 4 / 8 / 88 | 8.0% | 4.1–15.0% |
| v3, 100 sims | 3 / 3 / 94 | 4.5% | 1.9–10.5% |
| v1, 400 sims | – | 17.5% | 11.3–26.1% |
| v3, 400 sims | 13 / 12 / 75 | 19.0% | 12.5–27.8% |
| Depth-4 teacher itself | 72 / 16 / 12 | 80.0% | 71.1–86.7% |

**No measurable gain**: all intervals overlap v1's. A much stronger teacher did not make a stronger network. Three
attempts (imitation of a weak teacher, one self-play generation, imitation of a strong teacher) all land at the same
level, which points at the approach rather than the data: a small network plus a few hundred MCTS simulations misses
tactics that alpha-beta with quiescence search sees, and AlphaZero-style training needs orders of magnitude more games
than a laptop can produce. Candidate next directions: ship the depth-4 search as a playable "Expert" level now, and
use the collected data to learn an evaluation function *inside* alpha-beta (the NNUE idea Stockfish adopted), which
keeps alpha-beta's tactical sharpness.

**Hybrid MCTS (v3 network + short alpha-beta at the leaves).** No retraining: the leaf value blends the network's
value with a depth-2 alpha-beta score. Tuned on training rulesets only (held-out rulesets untouched).

| vs Hard (50 training rulesets × 2) | Win / draw / loss | Score | 95% CI |
|---|---|---|---|
| network only, 100 sims | – | 6.0% | – |
| hybrid, 400 sims | 22 / 31 / 47 | 37.5% | 28.6–47.3% |
| hybrid, 800 sims | 31 / 25 / 44 | 43.5% | 34.2–53.3% |
| hybrid, 400 sims, depth-3 leaves | 22 / 29 / 49 | 36.5% | 27.7–46.3% |

More simulations helped a little (not significant); deeper leaves did not. Still below Hard.

**Ablation: which part of the network helps?** Same hybrid (400 sims), removing one part at a time:

| Removed | Win / draw / loss | Score | 95% CI |
|---|---|---|---|
| nothing (baseline) | 22 / 31 / 47 | 37.5% | 28.6–47.3% |
| network policy (uniform priors) | 3 / 12 / 85 | 9.0% | 4.8–16.2% |
| network value (alpha-beta only at leaves) | 19 / 36 / 45 | 37.0% | 28.2–46.8% |
| both (no network at all) | 4 / 21 / 75 | 14.5% | 8.9–22.7% |

The network's **policy** is what makes the hybrid work: without it the score falls from 37.5% to 9.0%
(non-overlapping intervals). Its **value** head adds nothing measurable (37.0% vs 37.5%). This explains why
v2 and v3 did not improve: the value head learns from game results only, one noisy label per ~100 positions.
Next: train value on the teacher's per-position search score and policy on the teacher's scores for all moves.

**Does the network know "pieces belong on open lines"?** (owner's idea as a chess player, probed 2026-12-23,
`npm run ml:probe`, details in ml/README.md). Share of position pairs where the policy ranks the more open of two
quiet, safe squares higher (50% = no preference):

| Rulesets | Piece moves like | v3, all pairs | v1, all pairs | v3, equal distance from centre |
|---|---|---|---|---|
| classic | rook / bishop / queen | 73.4% (71.7–75.1, n=2533) | 77.0% (75.3–78.6) | 66.7% (64.4–69.0, n=1634) |
| training | rook / bishop / queen | 68.4% (66.0–70.7, n=1528) | 71.9% (69.6–74.1) | 65.6% (62.6–68.5, n=968) |
| held-out | rook / bishop / queen | 69.6% (67.2–71.9, n=1516) | 75.6% (73.4–77.7) | 65.8% (62.8–68.8, n=960) |
| classic | knight / pawn / king | 93.3% (91.5–94.7, n=910) | 95.4% (93.8–96.6) | 92.9% (68.5–98.7, n=14) |
| training | knight / pawn / king | 95.7% (94.4–96.7, n=1187) | 96.1% (94.9–97.1) | 99.5% (97.0–99.9, n=183) |
| held-out | knight / pawn / king | 96.1% (94.8–97.1, n=1204) | 96.8% (95.6–97.6) | 98.1% (95.2–99.3, n=209) |

Yes, implicitly, and it generalizes to rulesets the network never saw. So this idea is not the missing piece for
K3; the probe saved building a feature the model already has.

## 7. Problems I hit and how they were solved

| Problem | What happened | Fix |
|---|---|---|
| Bot too slow | 675 ms/move | Profiled; hot-path rewrite with parity tests (~36x) |
| Production deploy refused | The installed Vercel CLI (35.2) was too old for Vercel's API | Deployed with the current CLI through npx, without changing the global install |
| PyTorch on an Intel Mac | No wheels for Python 3.13 / x86_64 after torch 2.2 | Separate Python 3.12 venv with torch 2.2.2; real training on Kaggle |
| onnxruntime-node | Dropped Intel Mac binaries | Used onnxruntime-web (WebAssembly) in Node too: the same runtime players use |
| Kaggle's newer PyTorch | Checkpoint loading and ONNX export defaults changed | Code works on both old and new versions |
| Self-play gen 1 gave no gain | v2 = v1 vs Hard (8.0% both) and 46.0% head-to-head (CI 36.6–55.7%) | Not shipped; diagnosed likely causes (25% self-play mix, too few games, noisy labels); next: stronger teacher |
| Overnight job killed mid-run | The depth-4 data job ran as a child of the editor session and died with it at 23:00 (SIGTERM), after 1,816 games | Checkpointed data was intact (182,373 whole records); the rest was resumed into a second directory as a detached process (own session), so closing the editor no longer stops it |
| Deploy hung | The production deploy created no build for minutes | The CLI was uploading the whole repo folder, including 1 GB of training data and the 866 MB Python environment, because `.vercelignore` predated the ML work. Excluded `ml/data`, `ml/runs`, `ml/.venv` and the Kaggle packages; the redeploy built in 12 s |
| Feedback saved but never emailed | After the first deploy, messages reached the database but no email arrived, and the logs showed no error | `neon deploy --env <file>` only loads the file to evaluate `neon.ts`; a Function receives only the variables declared there, so the server never had the address or the key and skipped the email by design. Declared both in `neon.ts` as required on the production branch, so a deploy without them now fails loudly instead of silently not emailing |
| Local training got worse at every step | A short test run on the laptop before uploading v4: the network's move predictions on unseen positions got worse with each step, even at a tiny learning rate, while an identical hand-written loop improved them | Bisected one difference at a time (data window, shuffling, gradient clipping, LR schedule, batch sampling), all ruled out; the last difference was the device: train.py picked Apple's MPS backend (AMD Radeon Pro 5300M, PyTorch 2.2.2). Same run on CPU: policy loss 3.61 → 3.13 instead of → 4.35. Auto device is now CUDA or CPU; MPS only on request. Kaggle runs (v1–v3, CUDA) were never affected |
| Long games | ~43% of games hit the 160-ply cap and were scored by material | Documented as a source of noisy labels; a target for future work |
| Postgres SSL warning | `sslmode=require` deprecation | Normalized to `verify-full` everywhere |
| Background jobs and npm | Flags were swallowed by npm | Script wrappers forward arguments with `--` |
| Grey band in preview videos | Playwright's recording in headless Chrome showed an 88 px grey band at the bottom of every frame, at any size | Recorded 88 px taller than needed and cropped the band off with ffmpeg, then scaled to 1080p |
| Chaos caption never went away | The "rules re-rolled" caption used the same style as the game-over caption, which is made to stay; with reduced motion on, every caption stayed | A separate `stay` flag for game-over captions only; under reduced motion captions fade without moving |
| Badges drawn as tiny circles | Name badges reused the class name `badge`, which the board already uses for the small mark on a piece (absolutely positioned, 20 px circle), so "✓ Lichess" shrank into the corner of the row. Found by checking the element's size in the browser test, not by eye | Renamed to `name-badge`; the browser test now checks the badge's box sits next to the name |
| Lichess sign-in error not shown | In development React mounts components twice; the first run read and cleared the pending sign-in, then its result was thrown away, so a forged return showed no message (it was still refused) | The return trip is handled once per page load (a shared promise), whatever mounts |
| "0 played today" next to two finished games | Today's numbers are cached for 5 minutes; computed before anyone played, they stayed at 0 while the board below already listed players | Starting or finishing a ranked Daily clears that day's cached numbers, so the next read recomputes them (test added; the old test asserted the stale behaviour and was rewritten) |

## 8. Interview stories (STAR)

**"Tell me about a performance problem."** The search bot took 675 ms a move, which blocked both play and data
generation. I profiled instead of guessing: 60% of the time was function allocation, not chess. Three targeted
changes made it 36x faster, and parity tests over 100k positions proved the behaviour didn't change.

**"Tell me about a time you decided not to ship."** Self-play tuning produced weights that won 52.5% of 400 games.
The 95% interval included 50%, so I kept the old weights. I'd rather report "no significant gain" than ship noise.

**"How do you know your model works?"** I held out 10% of rulesets from the start and never trained on them. The
network scores the same on unseen and seen rulesets, so it generalizes, and I can tell "weak" apart from "memorized".

**"Tell me about a time you debugged an ML model."** Three training runs gave no gain, and more data didn't help.
Instead of a fourth run, I ran an ablation: remove the network's policy, then its value, then both, each measured over
100 games with confidence intervals. Removing the policy dropped the score from 37.5% to 9.0%; removing the value
changed nothing. So the value head was dead weight, which pointed to its noisy training signal as the next thing to fix.

**"Tell me about a bug that was hard to find."** Before spending GPU hours on a new model, I ran a tiny training
job on the laptop, and the network got worse with every step. Same code, same data, a hand-written loop improved
it. I changed one difference at a time (data window, shuffling, clipping, learning-rate schedule, batch sampling)
and each test ruled one out, until the only one left was the device: PyTorch was silently using the Mac's AMD
GPU through Apple's MPS backend, and training there was broken. On CPU the same run improved the model. The cloud
runs had always used NVIDIA GPUs, so past results stood; the fix was to stop auto-selecting MPS.

**"Tell me about a design trade-off."** The network has to know the rules. I chose to paint each piece's movement
onto its square rather than pass a separate ruleset vector, so the network sees the rule exactly where it applies.

**"How do you think about cost?"** Training is one-time on a free GPU; inference runs client-side in WebAssembly,
so serving cost doesn't grow with users. I measured on the laptop first (training would take ~3.9 h on CPU) and
moved only the GPU-heavy step to Kaggle.

**"How do you keep a multiplayer leaderboard honest?"** The server replays every game from its move log with the
same engine the client uses, under a row lock, and the database enforces one ranked entry per player per day.

**"Tell me about measuring before building."** My first design had the server play the AI's moves, so nobody
could cheat. Before writing it, I deployed the exact bot code as a test function: 17 s per move, about 11 minutes
of waiting per game. Instead of dropping cheat protection, I tested whether two different CPUs (x64 laptop, arm64
cloud) compute the network bit for bit the same. They did, on every position, because both run the same
WebAssembly. That opens a cheaper design (proposed, not built yet): the browser plays the bot and the server
re-checks a few random moves per game; by calculation, a player who alters 5% of the bot's moves over a 20-game
match would be caught about 95% of the time.

## 9. Honest limitations

- The neural AI does not beat Hard. Network alone: 19.0% at 400 sims (v3); hybrid with alpha-beta leaves: 43.5% at 800 sims (training rulesets, not significant vs 50%). Three training attempts (v1 imitation, v2 self-play, v3 imitation of a 4x deeper teacher) are statistically level.
- The network's value head adds nothing measurable (ablation); only its policy helps.
- v4 (trained on the teacher's per-position score and soft policy) is no stronger than v3 in the hybrid (34.0% vs 37.5%, intervals overlap). Four training attempts now land at the same level.
- Level-2 tuning did not produce a significant improvement.
- Many games are decided by material at a move cap, which makes training labels noisy.
- K3's strength (43.5% vs Hard) was measured on training rulesets only; it has not been measured on held-out
  rulesets yet.
- AI Level 1 takes about 6 s per move on a laptop; speed on phones has not been measured.
- The page layout was made for a browser tab; inside the CrazyGames iframe it scrolls at small sizes, which their
  QA may ask to change. The CrazyGames build has no way to share a ruleset with a friend yet.
- The AI Challenge (SPRT matches, unlocking levels, server spot-checks) is designed but not built; AI Level 1 is
  a normal bot level for now.
- Training/validation split is by position, not by game, so validation loss is slightly optimistic; the arena on
  held-out rulesets is the real measure.
- Few real users yet: one player in the database (the owner) and 4 visitors from LinkedIn on 2026-12-29.
  Visitor counting started on 2026-12-29; games against the bot were not recorded before game reports
  (2026-12-29). A "player" in `npm run stats` is a browser, so one person on two devices counts twice.
- Name rules are a short word list, not moderation: some harmless words are blocked because accents are
  folded away (các and cặc fold to the same letters), and new slurs will get through. Anyone can create a
  player and claim a free name; there is no limit on name changes.
- Sign-in has been tested against fake Google and Lichess servers and the real Lichess endpoints' request
  shape, not yet with a real Google or Lichess account. Google needs an OAuth client id from the owner.
  Signing in on a second device switches to the account's player; anonymous games played in that browser
  before stay with its old id. Not offered in the CrazyGames build.
- The all-time rating is only as good as the number of players per day: with a handful of players a day's own
  rating moves a lot, and early players of a day face a less certain opponent. The board query scans every
  rated player on each request (fine for thousands; needs a cached table beyond that). The speed bonus
  (1 down to 0.6) is a judgment call, not fitted to data.

## 10. How to keep this up to date

After every milestone: add a row to the timeline, record results with confidence intervals in section 6, and
add problems to section 7. Details of the ML pipeline live in [ml/README.md](../ml/README.md); database design
lives in [database-plan.md](database-plan.md).
