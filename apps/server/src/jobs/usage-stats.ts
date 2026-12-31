// Usage numbers you can stand behind (resume, interviews): npm run stats
//   npm run stats -- --exclude <playerId>   leave a browser out (the owner's, test runs)
//   npm run stats -- --include <playerId>   count it again
// A "player" is a browser that made at least one move (anonymous id, kept in localStorage): one person
// on two devices counts twice, and clearing site data starts a new id. Say "unique browsers" if asked.
// Read-only apart from --exclude / --include.
import { createDb, players } from '@brainrot/db';
import { type SQL, sql } from 'drizzle-orm';
import { loadConfig } from '../config';
import { wilson } from '../stats';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const { db, close } = await createDb(loadConfig().databaseUrl);
const rows = async <T>(q: SQL): Promise<T[]> => {
  const res = await db.execute(q);
  return ((res as { rows?: unknown[] }).rows ?? res) as T[];
};

try {
  for (const [name, value] of [['--exclude', true], ['--include', false]] as const) {
    const id = flag(name);
    if (id === undefined) continue;
    if (!UUID.test(id)) throw new Error(`${name} needs a player id (a UUID).`);
    await db.insert(players).values({ id, excludedFromStats: value })
      .onConflictDoUpdate({ target: players.id, set: { excludedFromStats: value } });
    console.log(`${value ? 'Excluded' : 'Included'} ${id.slice(0, 8)}…\n`);
  }

  // Every game with at least one move: browser games (two players / bot) and Daily Challenge attempts.
  // Days are counted in New York time, like the Daily Challenge.
  const activity = sql`
    with activity as (
      select player_id, started_at as at, mode, opponent, plies, result, rules_code
        from played_games where plies > 0
      union all
      select a.player_id, g.started_at, 'daily', null, g.ply_count, g.result::game_result, g.ruleset_code
        from daily_attempts a join games g on g.id = a.game_id where g.ply_count > 0
    ),
    counted as (
      select *, (at at time zone 'America/New_York')::date as day from activity
       where player_id not in (select id from players where excluded_from_stats)
    )`;

  const [t] = await rows<{
    first: string | null; players: number; games: number; finished: number; returning: number;
    active7: number; active30: number; median_plies: number | null; excluded: number;
  }>(sql`${activity}
    select min(day)::text as first,
           count(distinct player_id)::int as players,
           count(*)::int as games,
           count(result)::int as finished,
           (select count(*)::int from (select player_id from counted group by player_id having count(distinct day) >= 2) r) as returning,
           count(distinct player_id) filter (where at > now() - interval '7 days')::int as active7,
           count(distinct player_id) filter (where at > now() - interval '30 days')::int as active30,
           (percentile_cont(0.5) within group (order by plies) filter (where result is not null))::int as median_plies,
           (select count(*)::int from players where excluded_from_stats) as excluded
      from counted`);

  const pct = (a: number, b: number) => (b ? ` (${Math.round((100 * a) / b)}%)` : '');
  console.log('Brainrot Chess usage');
  console.log('====================');
  // Storage against Neon's Free plan (1 GB per project). The whole database, including Postgres's own
  // catalog (about 8 MB even when empty), because that is what the limit counts.
  const [size] = await rows<{ bytes: string }>(sql`select pg_database_size(current_database())::text as bytes`);
  const bytes = Number(size.bytes);
  const FREE_PLAN_BYTES = 1024 ** 3;
  const mb = (b: number) => `${(b / 1024 ** 2).toFixed(1)} MB`;
  const used = (100 * bytes) / FREE_PLAN_BYTES;
  console.log(`Database              ${mb(bytes)} of 1 GB (${used < 0.1 ? '<0.1' : used.toFixed(1)}%, Neon Free plan)${used >= 70 ? '  ⚠ time to clean up old moves or upgrade' : ''}\n`);
  if (!t.games) {
    console.log(`No games yet${t.excluded ? ` (${t.excluded} browser(s) excluded)` : ''}.`);
  } else {
    console.log(`Measured since        ${t.first}  (New York time)`);
    console.log(`Players               ${t.players}   (unique browsers that made at least one move)`);
    console.log(`Returning players     ${t.returning}${pct(t.returning, t.players)}   (played on 2+ different days)`);
    console.log(`Active, last 7 days   ${t.active7}`);
    console.log(`Active, last 30 days  ${t.active30}`);
    console.log(`Games                 ${t.games}   (${t.finished} played to the end${pct(t.finished, t.games)})`);
    console.log(`Median game length    ${t.median_plies ?? '-'} plies (finished games)`);
    console.log(`Excluded browsers     ${t.excluded}   (owner and tests)`);

    console.log('\nGames by mode');
    const modes = await rows<{ mode: string; games: number; players: number }>(sql`${activity}
      select case when mode = 'bot' then 'bot: ' || opponent else mode end as mode,
             count(*)::int as games, count(distinct player_id)::int as players
        from counted group by 1 order by games desc`);
    for (const m of modes) console.log(`  ${m.mode.padEnd(14)} ${String(m.games).padStart(6)} games  ${m.players} players`);

    const [ai] = await rows<{ won: number; drawn: number; lost: number }>(sql`${activity}
      select count(*) filter (where result = 'white')::int as won,
             count(*) filter (where result = 'draw')::int as drawn,
             count(*) filter (where result = 'black')::int as lost
        from counted where mode = 'bot' and opponent = 'ai1'`);
    const n = ai.won + ai.drawn + ai.lost;
    if (n) {
      const ci = wilson(ai.won, n)!;
      console.log(`\nHumans vs AI Level 1 (finished games): ${ai.won} human wins, ${ai.drawn} draws, ${ai.lost} AI wins`);
      console.log(`  human win rate ${Math.round((100 * ai.won) / n)}%, 95% CI ${Math.round(100 * ci.low)}-${Math.round(100 * ci.high)}% (n=${n})`);
    }

    console.log('\nPlayers per day, last 14 days (New York time)');
    const days = await rows<{ day: string; players: number; games: number }>(sql`${activity}
      select day::text, count(distinct player_id)::int as players, count(*)::int as games
        from counted where day > (now() at time zone 'America/New_York')::date - 14
       group by day order by day`);
    for (const d of days) console.log(`  ${d.day}  ${String(d.players).padStart(4)} players  ${d.games} games`);

    console.log('\nMost played starting rules');
    const top = await rows<{ rules: string; games: number }>(sql`${activity}
      select rules_code as rules, count(*)::int as games from counted group by 1 order by games desc limit 5`);
    for (const r of top) console.log(`  ${r.rules}  ${r.games} games`);
  }
} catch (e) {
  // Drizzle wraps the driver error: print its cause too, or a failure only shows the query.
  const cause = (e as { cause?: unknown }).cause;
  const text = [e, cause].filter(Boolean).map((x) => (x as Error).message ?? String(x)).join('\n   cause: ');
  console.error('❌', text.replace(/npg_\w+/g, 'npg_***'));
  process.exitCode = 1;
} finally {
  await close();
}
