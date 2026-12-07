import type { DailyService } from '../daily-service';
import { addDays } from '../day';

/** Nightly work: keep a week of challenges ready and refresh yesterday's and today's stats. */
export async function runDailyJob(daily: DailyService) {
  const rows = await daily.ensureUpcoming();
  const stats = [];
  for (const day of [addDays(daily.today(), -1), daily.today()]) {
    const s = await daily.computeStats(day).catch(() => null);
    if (s) stats.push(s);
  }
  return { challenges: rows.map((r) => ({ day: r.day, number: r.number, rules: r.rulesetCode })), stats };
}
