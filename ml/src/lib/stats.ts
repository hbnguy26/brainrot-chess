/** Wilson 95% interval for a score in [0, 1] (win = 1, draw = 0.5) over n games. */
export function wilson(score: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.96, p = score / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [centre - half, centre + half];
}

/** Elo difference implied by an average score (0.5 = equal). */
export const elo = (p: number) => (p <= 0 ? -Infinity : p >= 1 ? Infinity : -400 * Math.log10(1 / p - 1));

export function report(label: string, wins: number, draws: number, losses: number) {
  const n = wins + draws + losses, score = wins + draws / 2;
  const [lo, hi] = wilson(score, n);
  const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
  return {
    label, games: n, wins, draws, losses, score: score / n, low: lo, high: hi, elo: Math.round(elo(score / n)),
    text: `${label}: +${wins} =${draws} -${losses}  score ${pct(score / n)} (95% CI ${pct(lo)}–${pct(hi)}), ≈ ${Math.round(elo(score / n))} Elo`,
  };
}
