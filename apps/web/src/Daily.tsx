import type {
  DailyChallengeDTO, DailyGameDTO, FinishedDTO, LeaderboardDTO, MyDailyDTO, RatingChangeDTO, RatingRowDTO, RatingsDTO,
} from '@brainrot/contracts';
import { type GameState, decodeRules, findMove, getStatus, legalMoves, makeMove, replay } from '@brainrot/engine';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api, getPlayerId } from './api';
import { Board, useMemeFx } from './Board';
import { GLYPH, NAME, cursedPairs, cursedSummary } from './meta';
import { useCopy } from './util';
import { NameForm, PlayerName } from './Account';
import type { AccountDTO } from '@brainrot/contracts';
import { ON_CRAZYGAMES } from './target';

const BOT_THINK_MS = 450;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------- home card */

/** Today's rules in words: "♟ Pawn moves like ♜ Rook". */
export function RuleChips({ rules }: { rules: Parameters<typeof cursedPairs>[0] }) {
  const pairs = cursedPairs(rules);
  if (!pairs.length) return <div className="daily-rules"><span>Classic rules</span></div>;
  return (
    <div className="daily-rules">
      {pairs.map(([t, m]) => (
        <span key={t}>
          <span className="glyph">{GLYPH[t]}</span> {NAME[t]} moves like <span className="glyph">{GLYPH[m]}</span> {NAME[m]}
        </span>
      ))}
    </div>
  );
}

/** Shown on the setup screen. Renders nothing if the API is unreachable (e.g. static hosting). */
export function DailyCard({ onPlay }: { onPlay: () => void }) {
  const [me, setMe] = useState<MyDailyDTO | null>(null);
  const [ratings, setRatings] = useState<RatingsDTO | null>(null);
  const [today, setToday] = useState<LeaderboardDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setFailed(false);
    api.me(getPlayerId()).then((m) => {
      setMe(m);
      api.leaderboard(m.challenge.day).then(setToday).catch(() => {}); // the boards are a bonus: no error if they fail
    }).catch(() => setFailed(true));
    api.ratings(getPlayerId()).then(setRatings).catch(() => {});
  }, [tries]);
  if (!me) {
    return (
      <section className="daily-card daily-wait" aria-live="polite">
        <div className="daily-title"><small>Daily Challenge</small>Today's cursed rules</div>
        {failed ? (
          <div className="daily-meta">
            Couldn't load today's challenge.{' '}
            <button className="link" onClick={() => setTries((t) => t + 1)}>Try again</button>
          </div>
        ) : (
          <div className="daily-meta loading-dots">Loading today's challenge</div>
        )}
      </section>
    );
  }

  const rules = decodeRules(me.challenge.rules)!;
  const label = me.attempts > 1 ? 'Keep practicing' : me.finished ? "See today's results" : me.played ? 'Continue today’s game' : "Play today's challenge";
  return (
    <section className="daily-card">
      <div className="daily-title"><small>Daily Challenge · No. {me.challenge.number}</small>Today's cursed rules</div>
      <RuleChips rules={rules} />
      <div className="daily-meta">
        Same rules for everyone today. Beat the bot in as few moves as possible.
        {me.streak > 0 && <> · {me.streak}-day streak</>}
      </div>
      <button className="start small" onClick={onPlay}>{label}</button>
      {(ratings || today) && <Boards ratings={ratings} today={today} finished={!!me.finished} />}
    </section>
  );
}

/**
 * Today's board and the all-time top 5 on the home screen, for everyone: seeing the number to beat is the
 * reason to play. Opens on Today when someone has finished today's challenge, else on All-time.
 */
function Boards({ ratings, today, finished }: { ratings: RatingsDTO | null; today: LeaderboardDTO | null; finished: boolean }) {
  const [picked, setPicked] = useState<'today' | 'all' | null>(null);
  const tab = picked ?? (today && today.top.length > 0 ? 'today' : 'all');
  return (
    <div className="top-players">
      <div className="lb-tabs" role="tablist" aria-label="Leaderboards">
        <button role="tab" aria-selected={tab === 'today'} className={tab === 'today' ? 'on' : ''} onClick={() => setPicked('today')}>Today</button>
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setPicked('all')}>All-time</button>
      </div>
      {tab === 'today'
        ? today ? <TodayTop lb={today} /> : <p className="fine loading-dots">Loading</p>
        : ratings ? <TopPlayers ratings={ratings} finished={finished} /> : <p className="fine loading-dots">Loading</p>}
    </div>
  );
}

function TodayTop({ lb }: { lb: LeaderboardDTO }) {
  const top = lb.top.slice(0, 5);
  if (top.length === 0) return <p className="fine">Nobody has finished today's challenge yet. Be the first.</p>;
  return (
    <>
      <table className="lb compact">
        <tbody>
          {top.map((r, i) => (
            <tr key={i}>
              <td>{r.rank}</td>
              <td><PlayerName name={r.name} badges={r.badges} /></td>
              <td className="num">{r.result === 'white' ? 'Won in' : r.result === 'draw' ? 'Draw,' : 'Lost,'} {Math.ceil(r.plies / 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fine">
        {lb.stats.games} played today, {lb.stats.wins} beat the bot. Fastest wins first, then draws, then the longest losses.
      </p>
    </>
  );
}

/** The all-time top 5, with the visitor's own row when they are outside it. */
function TopPlayers({ ratings, finished }: { ratings: RatingsDTO; finished: boolean }) {
  const top = ratings.top.slice(0, 5);
  const mine = ratings.me;
  const inTop = !!mine && top.some((r) => r.rank === mine.rank && r.name === mine.name);
  return (
    <>
      {top.length === 0 ? (
        <p className="fine">No ratings yet. Finish today's challenge to be the first on the board.</p>
      ) : (
        <table className="lb compact">
          <tbody>
            {top.map((r, i) => (
              <tr key={i} className={inTop && r.rank === mine!.rank && r.name === mine!.name ? 'me' : ''}>
                <td>{r.rank}</td>
                <td><PlayerName name={r.name} badges={r.badges} /></td>
                <td className="num">{ratingText(r)}</td>
              </tr>
            ))}
            {mine && !inTop && (
              <tr className="me">
                <td>{mine.rank}</td>
                <td><PlayerName name={mine.name} badges={mine.badges} you /></td>
                <td className="num">{ratingText(mine)}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {top.length > 0 && (
        <p className="fine">
          {mine
            ? `You: ${ratingText(mine)}, #${mine.rank} of ${ratings.total}.`
            : finished
              ? 'Your rating appears after your first rated game.'
              : `${ratings.total} rated ${ratings.total === 1 ? 'player' : 'players'}. Your first game each day is rated: play to get on the board.`}
        </p>
      )}
    </>
  );
}

/* ------------------------------------------------------- the game */

export function DailyGame({ onExit }: { onExit: () => void }) {
  const playerId = getPlayerId();
  const [challenge, setChallenge] = useState<DailyChallengeDTO | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [state, setState] = useState<GameState | null>(null);
  const [finished, setFinished] = useState<FinishedDTO | null>(null);
  /** Rating before and after today's ranked game, when it ended in this visit. */
  const [change, setChange] = useState<RatingChangeDTO | null>(null);
  const [attempt, setAttempt] = useState(1);
  const [plies, setPlies] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fx = useMemeFx();
  const ranked = attempt === 1;

  function show(g: DailyGameDTO) {
    setChallenge(g.challenge);
    setGameId(g.gameId);
    setState(replay(decodeRules(g.challenge.rules)!, g.moves));
    setFinished(g.finished);
    setAttempt(g.attempt);
    setPlies(g.moves.length);
    setSelected(null);
  }

  async function load() {
    setError(null);
    try {
      show(await api.start(playerId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reach the server.');
    }
  }

  async function doReset() {
    if (!gameId) return;
    setConfirmReset(false);
    setNotice(null);
    setBusy(true);
    try {
      show(await api.reset({ playerId, gameId }));
      fx.say('fresh board, same cursed rules 🔄');
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : 'Could not reach the server.');
      await load();
    } finally {
      setBusy(false);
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
      setPlies(res.plyCount);
      if (res.rating) setChange(res.rating);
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
        <button className="home-btn" onClick={onExit}>← Home</button>
        <div className="banner">{error}</div>
        <button className="ghost" onClick={() => void load()}>Try again</button>
      </main>
    );
  }
  if (!state || !status || !challenge) return <main className="setup loading">Loading today's chaos…</main>;

  const rules = decodeRules(challenge.rules)!;
  const statusText = finished
    ? finished.endReason === 'reset' ? 'Given up' : 'Game over'
    : busy
      ? 'Bot is thinking…'
      : `Your move${status.kind === 'playing' && status.inCheck ? ' · CHECK' : ''}`;

  return (
    <main className="game">
      <button className="home-btn" onClick={onExit} title="Back to main menu">← Home</button>
      <div className="board-area">
        <Board state={state} status={status} selected={selected} targets={targets} onSquare={onSquare} caption={fx.caption} shake={fx.shake} />
      </div>
      <aside className="side">
        <h2 className="logo small">Daily <i>No. {challenge.number}</i></h2>
        {!ranked && <div className="practice-tag">Practice game {attempt - 1} · doesn't count</div>}
        <div className={`status ${finished ? 'over' : ''}`}>{statusText}</div>
        <RuleChips rules={rules} />
        {!ranked && finished && <div className="result-line">Practice: {resultLine(finished, plies)}</div>}
        {ranked && !finished && (
          <p className="fine">
            You are White. Your first game today is the one that counts; refreshing continues it. Fewer moves to
            checkmate = higher rank.
          </p>
        )}
        {notice && <div className="banner">{notice}</div>}
        <button className="ghost" disabled={busy} onClick={() => setConfirmReset(true)}>
          {finished ? 'Play again (practice)' : 'Reset the game'}
        </button>
        {(!ranked || finished) && <DailyResult challenge={challenge} change={change} />}
      </aside>
      {confirmReset && (
        <div className="modal-bg" onClick={() => setConfirmReset(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p>{resetWarning(ranked, !!finished)}</p>
            <div className="modal-actions">
              <button onClick={() => setConfirmReset(false)}>Cancel</button>
              <button className="danger" onClick={() => void doReset()}>{finished ? 'Play again' : 'Reset'}</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function resetWarning(ranked: boolean, finished: boolean) {
  if (ranked && !finished) {
    return "Give up this game? It's your ranked game for today, so it counts as a loss. Anything after this is practice.";
  }
  if (ranked) return 'Your result is saved. Play the same rules again just for practice?';
  return finished ? 'Another practice game with the same rules?' : 'Start this practice game over?';
}

/* ------------------------------------------------------- results */

function resultLine(f: FinishedDTO, plies: number | null) {
  const moves = plies ? Math.ceil(plies / 2) : 0;
  if (f.endReason === 'reset') return `Gave up after ${moves} moves`;
  if (f.result === 'white') return `Won in ${moves} moves`;
  if (f.result === 'draw') return `Draw (${f.endReason})`;
  return `Lost after ${moves} moves`;
}

/** Today's ranked result (attempt 1), with rank, share text and leaderboard. */
function DailyResult({ challenge, change }: { challenge: DailyChallengeDTO; change: RatingChangeDTO | null }) {
  const [me, setMe] = useState<MyDailyDTO | null>(null);
  const [lb, setLb] = useState<LeaderboardDTO | null>(null);
  const [ratings, setRatings] = useState<RatingsDTO | null>(null);
  const [tab, setTab] = useState<'today' | 'all'>('today');
  const [account, setAccount] = useState<AccountDTO | null>(null);
  const [refresh, setRefresh] = useState(0);
  const { copied, copy } = useCopy();

  useEffect(() => {
    api.me(getPlayerId()).then(setMe).catch(() => {});
    api.leaderboard(challenge.day).then(setLb).catch(() => {});
    api.ratings(getPlayerId()).then(setRatings).catch(() => {});
  }, [challenge.day, refresh]);
  useEffect(() => {
    if (!ON_CRAZYGAMES) api.account(getPlayerId()).then(setAccount).catch(() => {});
  }, []);

  if (!me?.finished) return null;
  const rules = decodeRules(challenge.rules)!;
  const line = resultLine(me.finished, me.plyCount);
  const shareText = [
    `Brainrot Chess #${challenge.number} ${cursedSummary(rules)}`,
    line,
    me?.topPercent ? `Top ${me.topPercent}% today${me.streak > 1 ? ` · ${me.streak}-day streak` : ''}` : '',
    ratings?.me ? `Rating ${ratingText(ratings.me)}` : '',
    ON_CRAZYGAMES ? '' : location.origin,
  ].filter(Boolean).join('\n');

  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return (
    <div className="daily-result">
      <div className="result-line">{line}</div>
      {me?.rank && (
        <div className="fine">
          Rank {me.rank} of {me.total} · Top {me.topPercent}%{me.streak > 0 && <> · {me.streak}-day streak</>}
        </div>
      )}
      {ratings?.me && (
        <div className="fine">
          All-time rating <b>{ratingText(ratings.me)}</b>
          {change && change.before !== null && change.after !== change.before && (
            <> ({change.after > change.before ? '+' : '−'}{Math.abs(change.after - change.before)})</>
          )}
          {' '}· #{ratings.me.rank} of {ratings.total}
        </div>
      )}
      {account && !account.name && (
        <div className="name-prompt">
          <div className="name-prompt-title">Put your name on the board</div>
          <p className="fine">You're shown as {account.shownAs} for now.</p>
          <NameForm label="Save name" onSaved={(a) => { setAccount(a); setRefresh((n) => n + 1); }} />
        </div>
      )}
      <button className="start small" onClick={() => copy(shareText)}>{copied ? 'Copied' : 'Copy result'}</button>
      <div className="lb-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'today'} className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}>Today</button>
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All-time</button>
      </div>
      {tab === 'all' && ratings && (
        <>
          <table className="lb">
            <tbody>
              {ratings.top.map((r, i) => (
                <tr key={i} className={ratings.me && r.rank === ratings.me.rank && r.name === ratings.me.name ? 'me' : ''}>
                  <td>{r.rank}</td>
                  <td><PlayerName name={r.name} badges={r.badges} /></td>
                  <td className="num">{ratingText(r)}</td>
                  <td className="num muted">{r.days} {r.days === 1 ? 'day' : 'days'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fine">
            Your first game each day counts. Beating a day most players lose to is worth more, and a quick win
            more than a slow one. Ranked by rating minus its uncertainty, so one lucky day won't top the board;
            "?" means not enough games yet.
          </p>
        </>
      )}
      {tab === 'today' && lb && (
        <>
          <table className="lb">
            <tbody>
              {lb.top.map((r, i) => (
                <tr key={i}>
                  <td>{r.rank}</td>
                  <td><PlayerName name={r.name} badges={r.badges} /></td>
                  <td className="num">{r.result === 'white' ? 'Won in' : r.result === 'draw' ? 'Draw,' : 'Lost,'} {Math.ceil(r.plies / 2)}</td>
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

const ratingText = (r: RatingRowDTO) => `${r.rating}${r.provisional ? '?' : ''}`;
