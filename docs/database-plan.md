# Database plan: Daily Challenge

Status: **Implemented** (migrations in `packages/db/drizzle/`: `0000_init`, `0001` adds `daily_attempts`). The decisions in section 7 were filled in with the recommended defaults; review them.
Last updated: 2026-12-06

## 1. Scope

This plan covers the **Daily Challenge**: one ruleset per day, the same for everyone, played against the bot, with a leaderboard, streaks and daily stats.

The schema is built so that online multiplayer and replays can reuse it later (`games` and `moves` are shared). Those features are not part of this plan.

## 2. Provider: Neon (serverless Postgres)

**Chosen:** Neon Free plan.

**Region:** AWS us-east-2, because the players are in the US. The API runs as a Neon Function in the same region, so each move is one short hop to the database.

**Why Neon:**
- Free with no time limit, no credit card.
- 1 GB storage per project.
- Does not pause the project after days of inactivity, unlike Supabase. An idle database only *suspends compute*, so the first query after idle is a little slower.
- Standard Postgres, so it works with Drizzle and is portable. Moving to Aiven or RDS means `pg_dump` + `pg_restore` + changing one env var.
- Branching gives each feature branch its own database copy for testing migrations.

**Alternatives considered:**

| Option | Why not (for now) |
|---|---|
| Aiven Free | Good second choice: always-on, no op quota. But only 1 free service per account and not meant for production. **Fallback if Neon limits are hit.** |
| Prisma Postgres Free | 2 GB, but capped at ~200k operations/month. Per-move writes in multiplayer could hit that at roughly 165 games/day. |
| Supabase Free | Project pauses after 7 days of inactivity. 0.5 GB. |
| AWS RDS | Free only through time-limited credits. Kept for the Terraform "deploy into a customer account" module, not for day-to-day running. |

Free-tier terms change often. Check the provider's pricing page again before relying on these numbers.

## 3. Anti-cheat: the server is the referee

**Implemented: approach A, server-side referee, one request per move.** For each move, the server:
1. locks the game row (`select … for update`) so concurrent requests for the same game run one after another;
2. replays the move log with the shared engine (`@brainrot/engine`);
3. checks the human move is legal;
4. plays the bot's reply with a **seeded** PRNG (seed = `gameId:ply`);
5. stores both moves in the same transaction.

**Why not approach B?** B was the original recommendation: the client plays offline, the server replays the submitted game. Implementing it exposed a hole: with B, **refreshing the page restarts the game against the exact same bot**, so a player can retry until they win and only submit that run. With A:
- every move is recorded as it happens, so a refresh *resumes* the game instead of granting a retry;
- the extra latency is hidden by the bot's existing ~450 ms "thinking" pause;
- the same per-move, server-authoritative design is what online multiplayer needs, so it gets reused there.

The bot stays seeded, so any stored game can be re-derived and checked: given the log, the bot's moves are reproducible.

**Reset the game** is allowed, but only the first game of the day is ranked: resetting it counts as a loss, and later games are practice (see `daily_attempts`, decision 6). Practice games are still refereed move by move.

**Known limits**
- The player id is anonymous and acts like a password. Anyone who has it can play as that player, and clearing browser storage gives a new identity (decision 4).
- The bot is deterministic, so a player could explore lines in the offline mode with the same rules. Acceptable for a friendly leaderboard.

## 4. Schema

```
players ──┬──< daily_entries  >── daily_challenges ──> rulesets
          ├──< daily_attempts >──┘
          │         │
          └──< games ┘──< moves
```

### `players`: anonymous, no login
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | Generated on the client, stored in localStorage |
| display_name | text, nullable | Optional |
| created_at | timestamptz, default now() | |

### `rulesets`
| Column | Type | Notes |
|---|---|---|
| code | char(6) PK | Movement per identity in order p,n,b,r,q,k, e.g. `nnbrqk` |
| is_broken | boolean, nullable | Filled in later by tablebase analysis |
| first_played_by | uuid → players, nullable | For the future "multiverse" feature |
| first_played_at | timestamptz, nullable | |

### `daily_challenges`
| Column | Type | Notes |
|---|---|---|
| day | date PK | |
| number | int, unique | Shown to players as #127 |
| ruleset_code | char(6) → rulesets | |
| bot_level | smallint | Lets bot difficulty change later |
| created_at | timestamptz | |

### `games`: every game (daily now; online and bot later)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | Also part of the bot seed |
| mode | enum `daily`, `online`, `bot` | |
| ruleset_code | char(6) → rulesets | Ruleset at the start of the game |
| white_player_id | uuid → players, nullable | null = bot |
| black_player_id | uuid → players, nullable | null = bot |
| result | enum `white`, `black`, `draw`, nullable | null = unfinished |
| end_reason | text | checkmate, stalemate, draw-50, resign… |
| ply_count | smallint | |
| started_at / finished_at | timestamptz | |

### `moves`: append-only event log, the source of truth
| Column | Type | Notes |
|---|---|---|
| game_id | uuid → games | PK part 1 |
| ply | smallint | PK part 2. Half-move number, starting at 1 |
| from_sq | smallint | 0–63, index = rank × 8 + file (same as the engine) |
| to_sq | smallint | 0–63 |
| rules_after | char(6), nullable | Set only when Chaos mode changed the rules after this move |

Rows are never updated or deleted. Game state, replays, cheat checks and stats are all *derived* from this table.

### `daily_entries`
Created when the player **starts** today's challenge, not when they finish. That is what makes "one attempt per day" mean one *start* per day. `won`, `ply_count`, `score` and `finished_at` are filled in when the game ends.

| Column | Type | Notes |
|---|---|---|
| day | date → daily_challenges | PK part 1 |
| player_id | uuid → players | PK part 2. **The database enforces one attempt per player per day** |
| game_id | uuid → games, unique | |
| won | boolean | |
| ply_count | smallint | |
| score | int | Formula: see section 7 |
| created_at | timestamptz | |

### `daily_attempts`: every game started on a day, for "Reset the game"
One row per game a player starts on a day's challenge. Attempt 1 is the ranked game (the same game as `daily_entries.game_id`). "Reset the game" adds attempt 2, 3, … which are **practice only**. The latest attempt is the game a refresh resumes.

| Column | Type | Notes |
|---|---|---|
| day | date → daily_challenges | PK part 1 |
| player_id | uuid → players | PK part 2 |
| attempt | smallint | PK part 3. 1 = ranked. Check: between 1 and 20 (`MAX_DAILY_ATTEMPTS`) |
| game_id | uuid → games, unique | |
| created_at | timestamptz | |

Resetting attempt 1 before it ends finishes that game as a loss (`end_reason = 'reset'`) and fills its `daily_entries` row with the loss score. So a reset never escapes a losing ranked game, and the leaderboard, streaks and stats only ever read `daily_entries`. The primary key makes a double-clicked reset create exactly one new game. Migration `0001` backfills attempt 1 for every existing entry.

### `daily_stats`: read model, written by a job
| Column | Type | Notes |
|---|---|---|
| day | date PK | |
| games | int | |
| wins | int | |
| win_rate_low / win_rate_high | real | Wilson 95% confidence interval |
| avg_plies | real | |
| computed_at | timestamptz | |

## 5. Key queries and indexes

| Need | How |
|---|---|
| "Top 23% today" | `percent_rank() over (order by score)` filtered by day. Index `daily_entries (day, score)` |
| Streak | Derive from `daily_entries` with a gaps-and-islands query (consecutive days per player). Cache in a column only if it gets slow |
| Daily stats | Job aggregates `daily_entries` into `daily_stats`. Pages read `daily_stats`, never aggregate on request |
| Replay | `select … from moves where game_id = $1 order by ply`, served by the PK index |
| Games by ruleset | Index `games (ruleset_code)` |

## 6. Operations

- **Pre-generate 7 days of challenges.** If the nightly job fails, the game still has rulesets to serve. The job tops the list back up to 7 days ahead. In production it runs as a Neon Function Trigger (`daily-job` in `neon.ts`, 05:15 UTC).
- **Ruleset selection** skips rulesets marked `is_broken` (once the tablebase exists).
- **Secrets:** the connection string lives only in env vars or a secret manager, never in git. Always connect with SSL (`sslmode=require`).
- **Migrations:** Drizzle, written in TypeScript. Test each migration on a Neon branch before applying it to the main branch.
- **Local development without Neon:** `DATABASE_URL=pglite` runs an embedded Postgres (PGlite) with the same migrations. The test suite uses this too, so SQL, locks and constraints are tested against real Postgres semantics.
- **Self-healing:** if the scheduled job never ran, the first request of the day creates the challenges (`ensureUpcoming` is idempotent and seeded by the date).
- **Stats read model:** `daily_stats` is served from cache and recomputed on read when older than 5 minutes. `npm run job:daily` also refreshes yesterday's and today's stats.
- **Privacy:** no personal data. Players are identified only by an anonymous UUID.

### Capacity estimate (rough, measure later)
About 90 bytes per `moves` row, including Postgres overhead and the index.

| Load | Growth | 1 GB lasts |
|---|---|---|
| 100 games/day × 40 plies | ~0.36 MB/day | years |
| 4,000 games/day × 40 plies | ~14 MB/day | ~70 days |

If growth becomes a problem, either:
- move to a paid plan, or
- compress finished games into one `bytea` column, 2 bytes per move ≈ 80 bytes per game, about 40× smaller than separate rows.

## 7. Decisions

These were filled in with the recommended defaults while implementing. **Review them**: if you disagree, change the code and write down why.

| # | Question | Decision | Why |
|---|---|---|---|
| 1 | When does a "day" start? | Midnight **America/New_York**, the same moment for everyone (`DAILY_TIMEZONE`) | The players are in the US. One clock keeps a single leaderboard per day. US Eastern is the largest US time zone by population; the West Coast gets the new challenge at 9 pm. An IANA zone (not a fixed offset) because the US observes daylight saving time |
| 2 | Score formula | `win: 3,000,000 − plies` · `draw: 2,000,000` · `loss: 1,000,000 + plies` (`dailyScore` in the engine) | Any win beats any draw, which beats any loss. Faster wins and longer survival rank higher |
| 3 | Anti-cheat | **A: server-side referee per move** (changed from the original B recommendation) | See section 3: B allowed unlimited retries by refreshing |
| 4 | Anonymous ids | Accepted for now | Login adds friction that hurts sharing. Revisit if cheating or lost streaks become real problems |
| 5 | Separate `moves` table? | Yes | Needed for per-move writes (decision 3) and shared with multiplayer |
| 6 | "Reset the game" button? | Yes, but **only the first game counts**. Resetting it before it ends records a loss; later games are practice. Max 20 games per player per day | Players want to replay a fun ruleset. If resets were ranked, anyone could reset until they win and the leaderboard would mean nothing. The cap bounds storage per player |

## 8. Out of scope

- Accounts and login (see decision 4)
- Multiplayer-specific tables (rooms, spectators)
- Analytics events: these go to the analytics tool, not this database
