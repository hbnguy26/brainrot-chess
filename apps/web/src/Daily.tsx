import type { DailyChallengeDTO, FinishedDTO, LeaderboardDTO, MyDailyDTO } from '@brainrot/contracts';
import { type GameState, decodeRules, findMove, getStatus, legalMoves, makeMove, replay } from '@brainrot/engine';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api, getPlayerId } from './api';
import { Board, useMemeFx } from './Board';
import { cursedSummary } from './meta';
import { useCopy } from './util';

const BOT_THINK_MS = 450;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------- home card */

/** Shown on the setup screen. Renders nothing if the API is unreachable (e.g. static hosting). */
export function DailyCard({ onPlay }: { onPlay: () => void }) {
  const [me, setMe] = useState<MyDailyDTO | null>(null);
  useEffect(() => {
    api.me(getPlayerId()).then(setMe).catch(() => setMe(null));
  }, []);
  if (!me) return null;

  const rules = decodeRules(me.challenge.rules)!;
  const label = me.finished ? "See today's results" : me.played ? 'Continue today’s game' : "Play today's challenge";
  return (
    <section className="daily-card">
      <div>
        <div className="daily-title">🗓️ Daily Challenge #{me.challenge.number}</div>
        <div className="daily-rules">{cursedSummary(rules)}</div>
        <div className="daily-meta">
          Same cursed rules for everyone today · beat the bot in as few moves as possible
          {me.streak > 0 && <> · 🔥 {me.streak}-day streak</>}
        </div>
      </div>
      <button className="start small" onClick={onPlay}>{label} ▶</button>
    </section>
  );
}

/* ------------------------------------------------------- the game */

export function DailyGame({ onExit }: { onExit: () => void }) {
  const playerId = getPlayerId();
  const [challenge, setChallenge] = useState<DailyChallengeDTO | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [state, setState] = useState<GameState | null>(null);
  const [finished, setFinished] = useState<FinishedDTO | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fx = useMemeFx();

  async function load() {
    setError(null);
    try {
      const g = await api.start(playerId);
      setChallenge(g.challenge);
      setGameId(g.gameId);
      setState(replay(decodeRules(g.challenge.rules)!, g.moves));
      setFinished(g.finished);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reach the server.');
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const status = useMemo(() => (state ? getStatus(state) : null), [state]);
  const targets = useMemo(
    () => (state && selected !== null ? legalMoves(state, selected) : []),
    [state, selected],
  );

  async function onSquare(s: number) {
    if (!state || !gameId || busy || finished || state.turn !== 'w') return;
    const human = targets.find((m) => m.to === s);
    if (!human) {
      const p = state.board[s];
      setSelected(p && p.color === 'w' && s !== selected ? s : null);
      return;
    }

    // Optimistic: show the move now, let the server (the referee) confirm it.
    let next = makeMove(state, human);
    setState(next);
    setSelected(null);
    fx.react(human, getStatus(next));
    setBusy(true);
    const t0 = Date.now();
    try {
      const res = await api.move(gameId, { playerId, from: human.from, to: human.to });
      if (res.botMove) {
        await sleep(Math.max(0, BOT_THINK_MS - (Date.now() - t0)));
        const bot = findMove(next, res.botMove.from, res.botMove.to);
        if (!bot) throw new Error('Out of sync with the server');
        next = makeMove(next, bot);
        setState(next);
        fx.react(bot, getStatus(next));
      }
      if (res.finished) setFinished(res.finished);
    } catch (e) {
      fx.say('server said no 🤨');
      if (e instanceof ApiError && e.code === 'illegal_move') console.warn(e.message);
      await load(); // resync with the source of truth
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <main className="setup">
        <button className="home-btn" onClick={onExit}>🏠 Home</button>
        <div className="banner">😵 {error}</div>
        <button className="ghost" onClick={() => void load()}>Try again</button>
      </main>
    );
  }
  if (!state || !status || !challenge) return <main className="setup loading">Loading today's chaos…</main>;

  const rules = decodeRules(challenge.rules)!;
  const statusText = finished
    ? 'Game over'
    : busy
      ? 'Bot is thinking… 🤔'
      : `Your move${status.kind === 'playing' && status.inCheck ? ' · CHECK' : ''}`;

  return (
    <main className="game">
      <button className="home-btn" onClick={onExit} title="Back to main menu">🏠 Home</button>
      <div className="board-area">
        <Board state={state} status={status} selected={selected} targets={targets} onSquare={onSquare} caption={fx.caption} shake={fx.shake} />
      </div>
      <aside className="side">
        <h2 className="logo small">DAILY #{challenge.number}</h2>
        <div className={`status ${finished ? 'over' : ''}`}>{statusText}</div>
        <div className="daily-rules big">{cursedSummary(rules)}</div>
        {finished ? (
          <DailyResult challenge={challenge} finished={finished} />
        ) : (
          <p className="fine">
            You are White. One attempt per day; refreshing continues the same game. Fewer moves to checkmate = higher rank.
          </p>
        )}
      </aside>
    </main>
  );
}

/* ------------------------------------------------------- results */

function resultLine(f: FinishedDTO, plies: number | null) {
  const moves = plies ? Math.ceil(plies / 2) : 0;
  if (f.result === 'white') return `✅ Won in ${moves} moves 💀`;
  if (f.result === 'draw') return `🤝 Draw (${f.endReason})`;
  return `💀 Lost after ${moves} moves`;
}

function DailyResult({ challenge, finished }: { challenge: DailyChallengeDTO; finished: FinishedDTO }) {
  const [me, setMe] = useState<MyDailyDTO | null>(null);
  const [lb, setLb] = useState<LeaderboardDTO | null>(null);
  const { copied, copy } = useCopy();

  useEffect(() => {
    api.me(getPlayerId()).then(setMe).catch(() => {});
    api.leaderboard(challenge.day).then(setLb).catch(() => {});
  }, [challenge.day]);

  const rules = decodeRules(challenge.rules)!;
  const line = resultLine(finished, me?.plyCount ?? null);
  const shareText = [
    `Brainrot Chess #${challenge.number} ${cursedSummary(rules)}`,
    line,
    me?.topPercent ? `Top ${me.topPercent}% today${me.streak > 1 ? ` · 🔥 ${me.streak}-day streak` : ''}` : '',
    location.origin,
  ].filter(Boolean).join('\n');

  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return (
    <div className="daily-result">
      <div className="result-line">{line}</div>
      {me?.rank && (
        <div className="fine">
          Rank {me.rank} of {me.total} · Top {me.topPercent}%{me.streak > 0 && <> · 🔥 {me.streak}-day streak</>}
        </div>
      )}
      <button className="start small" onClick={() => copy(shareText)}>{copied ? '✅ Copied' : '📋 Copy result'}</button>
      {lb && (
        <>
          <table className="lb">
            <tbody>
              {lb.top.map((r, i) => (
                <tr key={i}>
                  <td>{r.rank}</td>
                  <td>{r.name}</td>
                  <td className="num">{r.result === 'white' ? '✅' : r.result === 'draw' ? '🤝' : '💀'} {Math.ceil(r.plies / 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fine">
            {lb.stats.games} played today
            {lb.stats.winRate && <> · humans beat the bot {pct(lb.stats.winRate.low)}–{pct(lb.stats.winRate.high)} of the time (95% CI)</>}
          </p>
        </>
      )}
    </div>
  );
}
