import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type GameState, type Move, type PieceType, type Rules,
  CLASSIC_RULES, type Difficulty, PIECE_TYPES, getStatus, inCheck, legalMoves, makeMove, newGame, other,
} from '@brainrot/engine';
import { Board, useMemeFx } from './Board';
import { AccountCard } from './Account';
import { DailyCard, DailyGame } from './Daily';
import { COLOR_NAME, GLYPH, NAME, PRESETS, decodeRules, encodeRules, randomRules, sameRules } from './meta';
import { useCopy } from './util';
import { botMoveAsync, cancelBotMove } from './bot-client';
import { ON_CRAZYGAMES } from './target';
import { type SavedGame, gameText, loadGame, saveGame } from './game-record';
import { buildReport, sendReport } from './report';

type Mode = 'pvp' | 'bot';
type Level = Difficulty | 'ai';
interface Config {
  rules: Rules;
  chaos: boolean;
  mode: Mode;
  level: Level;
}

const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: 'easy', label: 'Easy', hint: 'Grabs stuff, blunders a lot' },
  { id: 'medium', label: 'Medium', hint: 'Looks 2 moves ahead' },
  { id: 'hard', label: 'Hard', hint: 'Looks 3 moves ahead, never hangs pieces' },
  { id: 'expert', label: 'Expert', hint: 'Looks 4 moves ahead, wins 7 games in 10 against Hard' },
  { id: 'ai', label: 'AI Level 1', hint: 'A neural network that learned from 591,230 positions across thousands of rulesets. Thinks several seconds per move' },
];

const CHAOS_EVERY = 6; // plies = 3 full moves. Keep in step with CHAOS_EVERY in @brainrot/contracts (the server checks it)

// Ruleset lives in the hash, e.g. #r-nnbrqk or #r-nnbrqk-chaos, so links work on any static host.
function readUrl(): { config: Config; shared: boolean } {
  const m = /^#r-([pnbrqk]{6})(-chaos)?$/.exec(location.hash);
  const rules = m ? decodeRules(m[1]) : null;
  return { config: { rules: rules ?? CLASSIC_RULES, chaos: !!m?.[2], mode: 'pvp', level: 'medium' }, shared: !!rules };
}

function shareUrl(config: Config) {
  const u = new URL(location.href);
  u.hash = `r-${encodeRules(config.rules)}${config.chaos ? '-chaos' : ''}`;
  return u.toString();
}

export default function App() {
  const [initial] = useState(readUrl);
  const [config, setConfig] = useState(initial.config);
  const [gameId, setGameId] = useState(0);
  const [screen, setScreen] = useState<'setup' | 'game' | 'daily'>('setup');
  // a game restored from this device (Resume), used once as the Game's starting history
  const [resume, setResume] = useState<{ history: GameState[]; gameId?: string } | null>(null);
  const saved = useMemo(() => (screen === 'setup' ? loadGame<Config>() : null), [screen]);

  if (screen === 'daily') return <DailyGame onExit={() => setScreen('setup')} />;
  if (screen === 'setup') {
    return (
      <Setup
        config={config}
        setConfig={setConfig}
        shared={initial.shared}
        onDaily={() => setScreen('daily')}
        saved={saved && getStatus(saved.history[saved.history.length - 1]).kind === 'playing' ? saved : null}
        onResume={() => {
          if (!saved) return;
          setConfig(saved.config);
          setResume({ history: saved.history, gameId: saved.gameId });
          setGameId((g) => g + 1);
          setScreen('game');
        }}
        onStart={() => {
          setResume(null);
          setGameId((g) => g + 1);
          setScreen('game');
        }}
      />
    );
  }
  return (
    <Game
      key={gameId}
      config={config}
      initialHistory={resume?.history ?? null}
      initialGameId={resume?.gameId}
      onRematch={() => {
        setResume(null);
        setGameId((g) => g + 1);
      }}
      onExit={() => setScreen('setup')}
    />
  );
}

/* ---------------------------------------------------------------- setup */

// Is a trained model shipped with the site? Asked once per page, starting on the home screen,
// so the answer is usually ready by the time the player opens "Play the bot".
let aiCheck: Promise<boolean> | null = null;
function checkAi(): Promise<boolean> {
  aiCheck ??= import('./ai').then((ai) => ai.modelAvailable()).catch(() => false);
  return aiCheck;
}

// The first AI move of a page visit also downloads the runtime and the model.
let aiWarm = false;

function LevelPicker(props: { level: Level; setLevel: (l: Level) => void }) {
  // The AI level appears once a trained model is found; until the check answers, its button waits.
  const [ai, setAi] = useState<'checking' | 'ready' | 'none'>('checking');
  useEffect(() => {
    let live = true;
    checkAi().then((ok) => live && setAi(ok ? 'ready' : 'none'));
    return () => { live = false; };
  }, []);
  const levels = LEVELS.filter((l) => l.id !== 'ai' || ai !== 'none');
  const current = levels.find((l) => l.id === props.level && (l.id !== 'ai' || ai === 'ready')) ?? levels[1];
  return (
    <div className="level">
      <div className="seg">
        {levels.map((l) => {
          const waiting = l.id === 'ai' && ai === 'checking';
          return (
            <button
              key={l.id}
              className={`${current.id === l.id ? 'on' : ''}${waiting ? ' loading-dots' : ''}`}
              disabled={waiting}
              title={waiting ? 'Loading AI Level 1' : undefined}
              onClick={() => props.setLevel(l.id)}
            >
              {l.label}
            </button>
          );
        })}
      </div>
      <p className="fine">{current.hint}</p>
    </div>
  );
}

function Setup(props: {
  config: Config;
  setConfig: (c: Config) => void;
  shared: boolean;
  onStart: () => void;
  onDaily: () => void;
  saved: SavedGame<Config> | null;
  onResume: () => void;
}) {
  const { config, setConfig } = props;
  const { copied, copy } = useCopy();
  const setRules = (rules: Rules) => setConfig({ ...config, rules });
  const preview = useMemo(() => newGame(config.rules), [config.rules]);
  useEffect(() => { void checkAi(); }, []);

  return (
    <main className="setup">
      <header className="masthead">
        <h1 className="logo"><i>Brainrot</i> Chess</h1>
        <p className="tag">Chess, but you decide how every piece moves. It's stupid. It's perfect.</p>
      </header>
      {props.shared && <div className="banner">Someone sent you a cursed ruleset. Good luck.</div>}

      <div className="home-grid">
      <div className="home-left">
        <DailyCard onPlay={props.onDaily} />
        {!ON_CRAZYGAMES && <AccountCard />}
        {props.saved && <ResumeCard saved={props.saved} onResume={props.onResume} />}
        <div className="preview">
          <Board state={preview} status={getStatus(preview)} selected={null} targets={[]} onSquare={() => {}} caption={null} shake={0} />
        </div>
        <p className="fine">The small mark on a piece shows how it moves under your rules.</p>
      </div>

      <div className="home-right">
      <h2 className="section-label">Make your own rules</h2>
      <section className="presets">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            className={`chip ${sameRules(p.rules, config.rules) ? 'on' : ''}`}
            onClick={() => setRules(p.rules)}
          >
            {p.name}
          </button>
        ))}
        <button className="chip dice" onClick={() => setRules(randomRules())}>Full chaos (random)</button>
      </section>

      <section className="rules">
        {PIECE_TYPES.map((t) => (
          <div className="rule-row" key={t}>
            <div className="who">
              <span className="glyph">{GLYPH[t]}</span> {NAME[t]} <em>moves like</em>
            </div>
            <div className="choices">
              {PIECE_TYPES.map((m) => (
                <button
                  key={m}
                  title={NAME[m]}
                  className={`choice ${config.rules[t] === m ? 'on' : ''}`}
                  onClick={() => setRules({ ...config.rules, [t]: m })}
                >
                  {GLYPH[m]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="options">
        <div className="seg">
          <button className={config.mode === 'pvp' ? 'on' : ''} onClick={() => setConfig({ ...config, mode: 'pvp' })}>
            Pass &amp; play
          </button>
          <button className={config.mode === 'bot' ? 'on' : ''} onClick={() => setConfig({ ...config, mode: 'bot' })}>
            Play the bot
          </button>
        </div>
        {config.mode === 'bot' && <LevelPicker level={config.level} setLevel={(level) => setConfig({ ...config, level })} />}
        <label className="toggle">
          <input type="checkbox" checked={config.chaos} onChange={(e) => setConfig({ ...config, chaos: e.target.checked })} />
          Chaos mode: rules re-roll every 3 moves
        </label>
      </section>

      <div className="actions">
        <button className="start" onClick={props.onStart}>Play</button>
        {!ON_CRAZYGAMES && (
          <button className="ghost" onClick={() => copy(shareUrl(config))}>
            {copied ? 'Link copied' : 'Send these rules to a friend'}
          </button>
        )}
      </div>
      <p className="fine privacy">
        Games are counted anonymously (rules, moves, result) so we can see how the game is played.
        {ON_CRAZYGAMES
          ? ' No names, no emails. '
          : ' Your name is only what you choose for the leaderboards. Signing in is optional and keeps only an account id from Google or Lichess: no email, no picture. '}
        <a href="privacy.html">Privacy</a>
      </p>
      </div>
      </div>
    </main>
  );
}

/* ----------------------------------------------------------------- game */

function rerollSafely(next: GameState): Rules | null {
  // The player who just moved must not be left in check (the opponent could take the king).
  for (let i = 0; i < 100; i++) {
    const r = randomRules();
    if (!inCheck(next.board, other(next.turn), r)) return r;
  }
  return null;
}

function ResumeCard(props: { saved: SavedGame<Config>; onResume: () => void }) {
  const { config, history } = props.saved;
  const opponent = config.mode === 'pvp' ? 'two players' : `vs ${LEVELS.find((l) => l.id === config.level)?.label ?? 'bot'}`;
  return (
    <div className="resume">
      <p>
        <b>Game in progress</b>, {opponent}, move {Math.ceil((history.length - 1) / 2)}. Saved on this device.
      </p>
      <button onClick={props.onResume}>Resume</button>
    </div>
  );
}

function Game(props: {
  config: Config;
  initialHistory: GameState[] | null;
  initialGameId?: string;
  onRematch: () => void;
  onExit: () => void;
}) {
  const { config } = props;
  const [history, setHistory] = useState<GameState[]>(() => props.initialHistory ?? [newGame(config.rules)]);
  const [gameId] = useState(() => props.initialGameId ?? crypto.randomUUID());
  // Save after every move, on this device only, so a reload or closed tab does not lose the game.
  useEffect(() => {
    if (history.length > 1) saveGame(config, history, gameId);
  }, [config, history, gameId]);

  // Anonymous usage statistics (see report.ts): sent when the game ends, and when the player leaves it
  // (Home, Rematch, closing or hiding the tab). Sent again only if the game changed since.
  const latest = useRef(history);
  latest.current = history;
  const sentPlies = useRef(0);
  const report = useRef(() => {});
  report.current = () => {
    const h = latest.current;
    if (h.length < 2 || h.length - 1 === sentPlies.current) return;
    sentPlies.current = h.length - 1;
    sendReport(buildReport(
      { gameId, mode: config.mode, opponent: config.level === 'ai' ? 'ai1' : config.level, chaos: config.chaos },
      h,
    ));
  };
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && report.current();
    const onPageHide = () => report.current();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      report.current();
    };
  }, []);
  const record = useCopy();
  const state = history[history.length - 1];
  const [selected, setSelected] = useState<number | null>(null);
  const fx = useMemeFx();
  const { copied, copy } = useCopy();
  const [confirmExit, setConfirmExit] = useState(false);

  const status = useMemo(() => getStatus(state), [state]);
  const moves = useMemo(() => (selected === null ? [] : legalMoves(state, selected)), [state, selected]);
  const over = status.kind !== 'playing';
  useEffect(() => {
    if (over) report.current();
  }, [over]);
  const humanTurn = config.mode === 'pvp' || state.turn === 'w';

  function play(move: Move) {
    let next = makeMove(state, move);
    let rerolled = false;
    if (config.chaos && history.length % CHAOS_EVERY === 0) {
      const r = rerollSafely(next);
      if (r) {
        next = { ...next, rules: r };
        rerolled = true;
      }
    }
    setHistory([...history, next]);
    setSelected(null);

    fx.react(move, getStatus(next), rerolled);
  }

  // Bot plays black. The AI level is async (it runs a neural network); a stale answer
  // (you pressed Undo or Rematch while it was thinking) is thrown away.
  const [thinking, setThinking] = useState(false);
  const [botError, setBotError] = useState<string | null>(null);
  useEffect(() => {
    if (config.mode !== 'bot' || state.turn !== 'b' || over) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setThinking(true);
      try {
        const m = config.level === 'ai'
          ? await import('./ai').then((ai) => ai.aiMove(state))
          : await botMoveAsync(state, config.level);
        if (config.level === 'ai' && m) aiWarm = true;
        if (m && !cancelled) play(m);
      } catch {
        if (!cancelled) setBotError("The AI couldn't load. Check your connection, or pick another level.");
      } finally {
        if (!cancelled) setThinking(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(t);
      cancelBotMove();
      if (config.level === 'ai') void import('./ai').then((ai) => ai.cancelAiMove());
      setThinking(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function onSquare(s: number) {
    if (over || !humanTurn) return;
    const m = moves.find((m) => m.to === s);
    if (m) return play(m);
    const p = state.board[s];
    setSelected(p && p.color === state.turn && s !== selected ? s : null);
  }

  function undo() {
    const n = config.mode === 'bot' && state.turn === 'w' ? 2 : 1;
    setHistory(history.slice(0, Math.max(1, history.length - n)));
    setSelected(null);
    fx.clear();
  }

  const plies = history.length - 1;
  const untilChaos = CHAOS_EVERY - (plies % CHAOS_EVERY);

  let statusText: string;
  if (status.kind === 'checkmate') statusText = `Checkmate — ${COLOR_NAME[status.winner]} wins`;
  else if (status.kind === 'stalemate') statusText = 'Stalemate';
  else if (status.kind === 'draw') statusText = `Draw — ${status.reason}`;
  else if (thinking && config.level === 'ai' && !aiWarm) statusText = 'Loading AI Level 1 (first move takes longer)…';
  else if (thinking) statusText = `Bot (${LEVELS.find((l) => l.id === config.level)!.label}) is thinking…`;
  else statusText = `${COLOR_NAME[state.turn]} to move${status.inCheck ? ' · CHECK' : ''}`;

  // Built-in dialog: window.confirm is blocked inside sandboxed frames.
  function goHome() {
    if (plies > 0 && !over) setConfirmExit(true);
    else props.onExit();
  }

  return (
    <main className="game">
      <button className="home-btn" onClick={goHome} title="Back to main menu">← Home</button>
      {confirmExit && (
        <div className="modal-bg" onClick={() => setConfirmExit(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p>Leave this game? It stays saved on this device: Resume it from the home screen until you start a new one.</p>
            <div className="modal-actions">
              <button onClick={() => setConfirmExit(false)}>Stay</button>
              <button className="danger" onClick={props.onExit}>Leave</button>
            </div>
          </div>
        </div>
      )}
      <div className="board-area">
        <Board state={state} status={status} selected={selected} targets={moves} onSquare={onSquare} caption={fx.caption} shake={fx.shake} />
      </div>

      <aside className="side">
        <h2 className="logo small"><i>Brainrot</i> Chess</h2>
        <div className={`status ${over ? 'over' : ''}`}>{statusText}</div>
        {botError && <div className="chaos-meter">{botError}</div>}
        {config.chaos && !over && <div className="chaos-meter">Rules re-roll in {untilChaos} ply</div>}

        <ul className="sheet">
          {PIECE_TYPES.map((t: PieceType) => (
            <li key={t} className={state.rules[t] !== t ? 'cursed' : ''}>
              <span className="glyph">{GLYPH[t]}</span> {NAME[t]} → <span className="glyph">{GLYPH[state.rules[t]]}</span>{' '}
              {NAME[state.rules[t]]}
            </li>
          ))}
        </ul>
        <p className="fine">The small icon on a piece shows how it moves. Pawns still promote. No castling, no en passant — this is brainrot, not FIDE.</p>

        <div className="side-actions">
          <button onClick={undo} disabled={history.length === 1}>Undo</button>
          <button
            onClick={() => record.copy(gameText({
              rules: history[0].rules,
              chaos: config.chaos,
              black: config.mode === 'pvp' ? 'pvp' : LEVELS.find((l) => l.id === config.level)!.label,
            }, history))}
          >
            {record.copied ? 'Game copied' : 'Copy game'}
          </button>
          <button onClick={props.onRematch}>Rematch</button>
          {!ON_CRAZYGAMES && <button onClick={() => copy(shareUrl(config))}>{copied ? 'Copied' : 'Share rules'}</button>}
          <button onClick={props.onExit}>Change rules</button>
        </div>
      </aside>
    </main>
  );
}
