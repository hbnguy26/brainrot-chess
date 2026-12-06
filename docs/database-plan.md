# Database plan: Daily Challenge

Status: **Draft**. Section 7 lists the decisions that are still open.
Last updated: 2026-12-06

## 1. Scope

This plan covers the **Daily Challenge**: one ruleset per day, the same for everyone, played against the bot, with a leaderboard, streaks and daily stats.

The schema is built so that online multiplayer and replays can reuse it later (`games` and `moves` are shared). Those features are not part of this plan.

## 2. Provider: Neon (serverless Postgres)

**Chosen:** Neon Free plan.

**Why:**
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

## 3. Prerequisite: games must be verifiable

The bot runs in the browser and currently uses `Math.random()`. Because of that, the server cannot check a submitted result: a player could make the bot play badly and submit "won in 5 moves".

**Recommended approach (B): deterministic replay**
- The bot uses a seeded PRNG. Seed = `day + game_id`.
- The client plays offline, then submits the full move list.
- The server replays the game with the same shared engine and the same seed. It rejects the game if any player move is illegal, or if any bot move differs from what the bot would have played.
- Requirement: the engine must give identical results in the browser and on the server, so no `Math.random()` and no dependence on the environment.

**Alternative (A):** run the bot on the server, one network round trip per move. Simpler to trust, but costs more and adds latency. See the open decisions in section 7.

## 4. Schema

```
players ──┬──< daily_entries >── daily_challenges ──> rulesets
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
| Column | Type | Notes |
|---|---|---|
| day | date → daily_challenges | PK part 1 |
| player_id | uuid → players | PK part 2. **The database enforces one attempt per player per day** |
| game_id | uuid → games, unique | |
| won | boolean | |
| ply_count | smallint | |
| score | int | Formula: see section 7 |
| created_at | timestamptz | |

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

- **Pre-generate 7 days of challenges.** If the nightly job fails, the game still has rulesets to serve. The job tops the list back up to 7 days ahead.
- **Ruleset selection** skips rulesets marked `is_broken` (once the tablebase exists).
- **Secrets:** the connection string lives only in env vars or a secret manager, never in git. Always connect with SSL (`sslmode=require`).
- **Migrations:** Drizzle, written in TypeScript. Test each migration on a Neon branch before applying it to the main branch.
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

## 7. Open decisions

Fill in **Decision** and **Why**, then move each item into the decision log.

| # | Question | Recommendation | Decision | Why |
|---|---|---|---|---|
| 1 | When does a "day" start: UTC or Vietnam time (UTC+7)? | Pick one fixed timezone for everyone (Wordle-style). Base it on where most players are | | |
| 2 | Score formula: how do losses and draws rank? | Win in fewer plies > win in more plies > draw > loss that lasted longer > shorter loss | | |
| 3 | Anti-cheat: (A) server-side bot or (B) seeded bot + replay? | B: cheaper, works offline, good engineering story | | |
| 4 | Anonymous ids: clearing localStorage loses the streak, and players can make new ids to replay. Accept for now? | Accept now; add optional login later only if cheating or lost streaks become real problems | | |
| 5 | Moves in a separate `moves` table, or an array inside `games`? | Separate table, shared with multiplayer (written move by move) | | |

## 8. Out of scope

- Accounts and login (see decision 4)
- Multiplayer-specific tables (rooms, spectators)
- Analytics events: these go to the analytics tool, not this database
