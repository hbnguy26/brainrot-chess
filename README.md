# Brainrot Chess ♞

**Play:** https://brainrot-chess.vercel.app

Chess, but you decide how every piece moves. Pawns that jump like knights. A king that slides like a queen. Pick a cursed ruleset, send the link to a friend, and suffer.

## Features
- **Custom movement per piece**: any piece can use any other piece's movement. Check, checkmate, stalemate and promotion all follow the custom rules.
- **Daily Challenge**: one cursed ruleset per day, the same for everyone, starting at midnight New York time. Beat the bot in as few moves as possible. Leaderboard, "Top X%", streaks and a result you can paste into a group chat.
  - **Reset the game** to replay today's rules. Only the first game counts: resetting it before it ends is a loss, later games are practice.
- **Presets** (Horse Pawns, Everyone is a Queen, Upside Down, …) and a 🎲 full-random button.
- **Chaos mode**: the rules re-roll every 3 moves.
- **Share links**: the ruleset is encoded in the URL hash (`#r-nnbrqk-chaos`).
- **Pass & play** or **vs Bot**: Easy, Medium (alpha-beta, piece values derived from the rules), Hard (deeper search), Expert (4-ply search, runs in a Web Worker) and, once a model is shipped, **AI**: a neural network that reads the rules from the board and plays rulesets it never saw. See [ml/README.md](ml/README.md).

## Architecture

```
packages/engine     Rules engine: pure, deterministic, seeded bot. Runs in the browser AND on the server.
                    Also the AI's search (alpha-beta, MCTS) and its input encoding.
ml/                 AI training pipeline: self-play data, PyTorch training, Kaggle notebook, arena.
packages/contracts  API request schemas (Zod) and response types shared by web and server.
packages/db         Drizzle schema + SQL migrations (Postgres / Neon).
apps/web            React + Vite client.
apps/server         Hono API. Domain logic (daily-service) is separate from HTTP (app.ts).
```

- **The server is the referee.** For each move it locks the game row, replays the move log with the shared engine, checks the move, plays the bot's reply with a seeded PRNG, and stores both in one transaction. A refresh resumes the game; it never grants a retry.
- **Moves are an append-only event log.** Replays, cheat checks and stats are all derived from it.
- **The database enforces the rules that matter**: one ranked attempt per player per day (primary key), one new game per reset (primary key), one write per ply (primary key), valid squares and results (check constraints).
- Design notes and trade-offs: [docs/database-plan.md](docs/database-plan.md).

## Run locally

Requires Node 22+.

```bash
npm install
npm test                 # engine + server tests (server tests run on embedded Postgres)
```

### Without a database (quickest)
```bash
DATABASE_URL=pglite npm run dev   # embedded in-memory Postgres, wiped on restart
                                  # API on :8787, web on :5173 (proxies /api)
```

### With Neon
The repo is linked to a Neon project (`neon.ts`, region AWS us-east-2, close to US players).
```bash
npm i -g neon        # Neon CLI
neon login
neon env pull        # writes DATABASE_URL (pooled) + DATABASE_URL_UNPOOLED (direct) into .env.local
npm run db:check     # can we connect? do the tables exist?
npm run db:migrate   # create the tables (uses the direct URL)
npm run job:daily    # create the next 7 daily challenges (optional: the API also self-heals)
npm run dev
```
- The app uses the **pooled** URL; migrations use the **direct** one.
- To try a migration safely, work on a branch: `neon checkout dev --create`, then `neon env pull`.
- Without the CLI: copy `.env.example` to `.env` and paste the connection strings from the Neon dashboard. If both files exist, `.env.local` wins.

### Other commands
| Command | What it does |
|---|---|
| `npm run typecheck` | Type-check every package |
| `npm run build` | Type-check + production build of the web app (`apps/web/dist`) |
| `npm run db:generate` | Generate a new migration after editing `packages/db/src/schema.ts` |
| `npm run db:studio` | Browse the database |
| `npm run job:daily` | Keep a week of challenges ready + refresh stats (run nightly) |

## Deployment

```
Browser → Vercel (static web, rewrites /api/*) → Neon Function "api" (Hono, us-east-2) → Neon Postgres
                                                  ↑ Function Trigger "daily-job" (cron, 05:15 UTC)
```

- **Web:** Vercel serves `apps/web/dist` and forwards `/api/*` to the Neon Function (`vercel.json`), so the browser talks to one origin and no CORS is needed.
- **API:** `apps/server/src/function.ts` runs on Neon Functions, next to the database. Neon injects `DATABASE_URL`.
- **Nightly job:** a Neon Function Trigger POSTs to `/cron`, which tops up challenges and refreshes stats. Only real Neon deliveries are accepted. The API also creates missing challenges on demand.
- Both are declared as code: `neon.ts` (function + trigger) and `vercel.json` (build + rewrite).

```bash
neon deploy --env .env.local      # API + trigger
npx vercel deploy --prod          # web
```
Run `npm run db:migrate` before deploying code that needs a schema change.

## Rules notes
- A piece keeps its **identity** (king, pawn, …) but moves with the **movement** the ruleset gives that identity. Checkmate is about the piece that *is* the king; promotion applies to pieces that *are* pawns.
- No castling or en passant on purpose: they stop meaning much once movement is remixed.
