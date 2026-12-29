# Plan: Brainrot Chess on Reddit

Status: on hold (owner's decision, 2026-12-23). Nothing in this plan is built. If it restarts, the owner
decides the open questions in section 8 first.

## 1. Goal

Find a long-lived community on a platform that already has players. On Reddit the community is a subreddit the
owner moderates (r/BrainrotChess). Its members and posts stay even if the app changes or is removed, and the
owner can always reach members with a normal post. CrazyGames cannot offer that: a game that stays in Basic
Launch is removed at CrazyGames' discretion (`docs/crazygames.md`).

The game runs inside Reddit posts through Devvit, Reddit's developer platform. One post per day is the Daily
Challenge, and the comments under it are the discussion.

## 2. What Reddit allows (from the Devvit docs, read 2026-12-23)

Source: the official docs repository, github.com/reddit/devvit-docs (`docs/`). developers.reddit.com could not
be fetched directly.

| Topic | What the docs say | Effect on this plan |
|---|---|---|
| Links out | "Apps should not link out to other apps, or promote other versions of the app on external platforms" (`devvit_rules.md`) | No link to brainrot-chess.vercel.app inside the app. The subreddit itself (sidebar, posts) is ordinary Reddit content |
| External API | Personal domains "will not be approved"; only public APIs and a short list of cloud providers (Supabase, Firebase, S3…) (`http-fetch-policy.md`) | **The Reddit app cannot call our Neon API.** Daily runs on Reddit's own server and storage |
| Client requests | "You can't have any external requests other than the app's webview domain" (`devvit_web_overview.mdx`) | Model and WASM files must ship inside the app |
| Server | Serverless Node, 30 s per request, 4 MB payload, no `fs`, no native packages | The rules engine is plain TypeScript, so it runs there unchanged |
| Storage | Redis per installation (per subreddit): strings, hashes, sorted sets. 100 MB unpublished, 5 GB published | Leaderboards are sorted sets. Each subreddit has its own data |
| Scheduler | Cron jobs on `/internal/...` endpoints | Creates the Daily post at midnight |
| Identity | `context.userId` when logged in; logged-out users can play | Reddit accounts replace anonymous IDs. Ranked Daily needs a login |
| localStorage | Cleared on every app update | Keep nothing important in the browser |
| Files | Uploads up to 100 MB; Unity WebAssembly builds are documented | AI Level 1 (1.9 MB model + 14.8 MB WASM) probably fits; to be checked in step 0 |
| Review | `npx devvit publish` sends every version to review, usually 1–2 business days; published apps are unlisted by default | Batch releases weekly. Reviews pause over some holidays, so expect a slow start in late December |
| Data deletion | On post or account deletion, delete the related data, including in external systems | Handle `PostDelete` and account deletion in Redis |
| Money | Developer Funds pay by engagement | **Do not enroll** (owner is on F-1). Hackathon prizes: ask UH ISSS first |

## 3. Architecture

A new workspace `apps/reddit` (Devvit Web: `src/client`, `src/server`, `devvit.json`) in the same monorepo.

```
packages/engine      rules, bots, AI search      reused as is
packages/contracts   request/response types      reused as is
apps/web components  Board, setup screen         reused through a shared folder
apps/reddit/client   React webview               new: Reddit entry points, inline and expanded modes
apps/reddit/server   Daily endpoints             new: same game logic, Redis instead of Postgres
```

Consequences to accept:

- **Two separate Daily leaderboards**: the website (Neon) and Reddit (Redis). The daily ruleset should be the
  same on both, since it comes from the date, so players can still compare results in comments.
- **Bot parity**: the Reddit server replays games with the same `pickBotMove` and seed, so the same moves give the
  same result on both sites.

### What is reused and what is rewritten

| Part | Lines today | Plan |
|---|---|---|
| Rules engine, bots, AI search (`packages/engine`) | unchanged | Reuse |
| Board and setup UI (`Board.tsx`, `App.tsx`) | about 410 | Reuse; adapt to Reddit's inline and expanded view modes |
| Daily UI (`Daily.tsx`) | 280 | Adapt: Reddit username instead of `anon-xxxx`, no share link |
| Daily service (`daily-service.ts`) | 370, 28 database calls | Keep the game logic; rewrite storage for Redis (no SQL, no row locks: use Redis transactions) |
| Feedback form | 75 | Drop: comments under the post do this job |
| Nightly job | small | Scheduler cron creates the day's post |

### Redis layout (sketch)

```
daily:{day}                  hash   ruleset, number, postId
game:{gameId}                hash   day, userId, attempt, status, result
game:{gameId}:moves          string compact move list (2 bytes per move)
player:{userId}:{day}        hash   latest attempt, best result
lb:{day}                     zset   userId → score (ranked results only)
streak:{userId}              hash   current, best, lastDay
```

Retention: delete game move lists after 30 days, keep results and leaderboards.

## 4. Experience on Reddit

- **Daily post** (created by the scheduler at midnight New York time): the inline view shows today's ruleset
  and a Play button; Play opens expanded mode with the board. Below it: rank, streak, today's leaderboard.
- **Logged out**: can play the Daily and practice; the result is not ranked, with a prompt to log in to save it.
- **Practice**: a pinned post with the full setup screen (choose rules, bots, AI Level 1 if step 0 allows it).
- **Score sharing**: a "Post my result" button that writes a comment as the user (the rules require it to be from
  the user's account, clearly labelled).

## 5. Steps

Each step ends with something the owner can check.

| Step | Work | Done when |
|---|---|---|
| 0. Spike | Template app in a private test subreddit; import `packages/engine`; check that a Web Worker and the onnxruntime WASM load inside the webview | Board plays against Medium in a Reddit post; AI Level 1 works or is ruled out, with the reason recorded |
| 1. Practice post | Port the setup screen and bot games | Owner plays a full game on desktop and phone in the test subreddit |
| 2. Daily on Redis | Daily service over Redis, server replay with `pickBotMove`, scheduler post, leaderboard, streaks; tests against the same cases as `daily-service.test.ts` | Two test accounts play the same Daily, the leaderboard ranks them, and a replayed game matches the website's result for the same moves |
| 3. Compliance | Privacy policy and terms pages (Reddit does not accept links to its own), README with required sections, deletion handlers | Review checklist in `devvit_rules.md` passes |
| 4. Publish | `npx devvit publish`, review, then r/BrainrotChess goes public | App approved; first Daily post live |
| 5. Outreach | Post in r/AnarchyChess under its self-promotion rules; later ask its moderators whether they want the Daily installed | Owner's decision at each step |

Rough size: steps 0–2 are the bulk of the work; 3–4 are mostly writing and waiting for review.

## 6. Risks

- **WebAssembly or workers blocked** in the webview: AI Level 1 then stays website-only. Bots run in plain
  JavaScript, so the game itself is not at risk.
- **Review rejection**: the rules give Reddit discretion. Keep the app strictly inside Reddit (no links out, no
  external accounts, no outside requests).
- **Redis limits**: 100 MB before publishing is enough for testing; the 30-day cleanup keeps published storage
  small.
- **Two codebases for Daily**: every Daily rule change must be made in both services. Shared tests on the game logic
  keep them in step.
- **Empty subreddit at the start**: growth depends on step 5.

## 7. What stays the same

The website keeps running as it is, with its own Daily, leaderboard and AI Level 1. The CrazyGames build stays
optional (`docs/crazygames.md`).

## 8. Open questions for the owner

1. Subreddit name: r/BrainrotChess (check availability). App name: 3–20 lowercase characters, e.g. `brainrot-chess`.
2. Daily timing: same midnight (New York) as the website, so both sites have the same ruleset each day?
3. AI Level 1 on Reddit: worth the extra download (about 4 MB compressed) if step 0 shows it works?
4. When to start, given the holiday review pause.
5. Hackathons: Reddit runs game hackathons with cash prizes. Entering needs a check with UH ISSS first (F-1).
