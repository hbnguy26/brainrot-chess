import { useEffect, useMemo, useState } from 'react';
import {
  type GameState, type Move, type PieceType, type Rules,
  CLASSIC_RULES, PIECE_TYPES, fileOf, getStatus, inCheck, kingSquare, legalMoves, makeMove, newGame, other, rankOf, square,
} from './engine/chess';
import { pickBotMove } from './engine/bot';
import { CAPTIONS, GLYPH, NAME, PRESETS, decodeRules, encodeRules, pick, randomRules, sameRules } from './meta';

type Mode = 'pvp' | 'bot';
interface Config {
  rules: Rules;
  chaos: boolean;
  mode: Mode;
}

const CHAOS_EVERY = 6; // plies = 3 full moves
const COLOR_NAME = { w: 'White', b: 'Black' } as const;

// Ruleset lives in the hash, e.g. #r-nnbrqk or #r-nnbrqk-chaos, so links work on any static host.
function readUrl(): { config: Config; shared: boolean } {
  const m = /^#r-([pnbrqk]{6})(-chaos)?$/.exec(location.hash);
  const rules = m ? decodeRules(m[1]) : null;
  return { config: { rules: rules ?? CLASSIC_RULES, chaos: !!m?.[2], mode: 'pvp' }, shared: !!rules };
}

function shareUrl(config: Config) {
  const u = new URL(location.href);
  u.hash = `r-${encodeRules(config.rules)}${config.chaos ? '-chaos' : ''}`;
  return u.toString();
}

function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      window.prompt('Copy this link:', text);
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return { copied, copy };
}

export default function App() {
  const [initial] = useState(readUrl);
  const [config, setConfig] = useState(initial.config);
  const [gameId, setGameId] = useState(0);
  const [screen, setScreen] = useState<'setup' | 'game'>('setup');

  if (screen === 'setup') {
    return (
      <Setup
        config={config}
        setConfig={setConfig}
        shared={initial.shared}
        onStart={() => {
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
      onRematch={() => setGameId((g) => g + 1)}
      onExit={() => setScreen('setup')}
    />
  );
}

/* ---------------------------------------------------------------- setup */

function Setup(props: { config: Config; setConfig: (c: Config) => void; shared: boolean; onStart: () => void }) {
  const { config, setConfig } = props;
  const { copied, copy } = useCopy();
  const setRules = (rules: Rules) => setConfig({ ...config, rules });

  return (
    <main className="setup">
      <h1 className="logo">BRAINROT<br />CHESS</h1>
      <p className="tag">Chess, but you decide how every piece moves. It's stupid. It's perfect.</p>
      {props.shared && <div className="banner">🫵 Someone sent you a cursed ruleset. Good luck.</div>}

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
        <button className="chip dice" onClick={() => setRules(randomRules())}>🎲 Full chaos</button>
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
            👥 Pass &amp; play
          </button>
          <button className={config.mode === 'bot' ? 'on' : ''} onClick={() => setConfig({ ...config, mode: 'bot' })}>
            🤖 vs Bot
          </button>
        </div>
        <label className="toggle">
          <input type="checkbox" checked={config.chaos} onChange={(e) => setConfig({ ...config, chaos: e.target.checked })} />
          🌀 Chaos mode: rules re-roll every 3 moves
        </label>
      </section>

      <div className="actions">
        <button className="start" onClick={props.onStart}>PLAY ▶</button>
        <button className="ghost" onClick={() => copy(shareUrl(config))}>
          {copied ? '✅ Link copied' : '🔗 Send this ruleset to a friend'}
        </button>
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

function Game(props: { config: Config; onRematch: () => void; onExit: () => void }) {
  const { config } = props;
  const [history, setHistory] = useState<GameState[]>(() => [newGame(config.rules)]);
  const state = history[history.length - 1];
  const [selected, setSelected] = useState<number | null>(null);
  const [caption, setCaption] = useState<{ text: string; id: number; big: boolean } | null>(null);
  const [shake, setShake] = useState(0);
  const { copied, copy } = useCopy();
  const [confirmExit, setConfirmExit] = useState(false);

  const status = useMemo(() => getStatus(state), [state]);
  const moves = useMemo(() => (selected === null ? [] : legalMoves(state, selected)), [state, selected]);
  const over = status.kind !== 'playing';
  const humanTurn = config.mode === 'pvp' || state.turn === 'w';
  const say = (text: string, big = false) => setCaption({ text, id: Math.random(), big });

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

    const st = getStatus(next);
    if (st.kind === 'checkmate') say(`${COLOR_NAME[st.winner]} wins. touch grass 🌱`, true);
    else if (st.kind === 'stalemate') say('STALEMATE. nobody won. very sigma.', true);
    else if (st.kind === 'draw') say(`DRAW — ${st.reason}`, true);
    else if (rerolled) say(pick(CAPTIONS.chaos), true);
    else if (move.promotion) say(pick(CAPTIONS.promo));
    else if (move.captured) say(pick(CAPTIONS.capture));
    else if (st.inCheck) say(pick(CAPTIONS.check));
    if (move.captured) setShake((s) => s + 1);
  }

  // Bot plays black.
  useEffect(() => {
    if (config.mode !== 'bot' || state.turn !== 'b' || over) return;
    const t = setTimeout(() => {
      const m = pickBotMove(state);
      if (m) play(m);
    }, 550);
    return () => clearTimeout(t);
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
    setCaption(null);
  }

  const checkSq =
    status.kind === 'checkmate' || (status.kind === 'playing' && status.inCheck) ? kingSquare(state.board, state.turn) : -1;
  const plies = history.length - 1;
  const untilChaos = CHAOS_EVERY - (plies % CHAOS_EVERY);

  let statusText: string;
  if (status.kind === 'checkmate') statusText = `Checkmate — ${COLOR_NAME[status.winner]} wins`;
  else if (status.kind === 'stalemate') statusText = 'Stalemate';
  else if (status.kind === 'draw') statusText = `Draw — ${status.reason}`;
  else statusText = `${COLOR_NAME[state.turn]} to move${status.inCheck ? ' · CHECK' : ''}`;

  // Built-in dialog: window.confirm is blocked inside sandboxed frames.
  function goHome() {
    if (plies > 0 && !over) setConfirmExit(true);
    else props.onExit();
  }

  return (
    <main className="game">
      <button className="home-btn" onClick={goHome} title="Back to main menu">🏠 Home</button>
      {confirmExit && (
        <div className="modal-bg" onClick={() => setConfirmExit(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p>Leave this game? Progress will be lost.</p>
            <div className="modal-actions">
              <button onClick={() => setConfirmExit(false)}>Stay</button>
              <button className="danger" onClick={props.onExit}>Leave</button>
            </div>
          </div>
        </div>
      )}
      <div className="board-area">
        <div className={`board ${shake ? (shake % 2 ? 'shake-a' : 'shake-b') : ''}`}>
          {Array.from({ length: 64 }, (_, i) => {
            const s = square(i % 8, 7 - Math.floor(i / 8));
            const p = state.board[s];
            const target = moves.find((m) => m.to === s);
            const light = (fileOf(s) + rankOf(s)) % 2 === 1;
            const last = state.lastMove && (state.lastMove.from === s || state.lastMove.to === s);
            const cls = ['sq', light ? 'light' : 'dark', selected === s && 'sel', last && 'last', checkSq === s && 'check']
              .filter(Boolean)
              .join(' ');
            return (
              <button key={s} className={cls} onClick={() => onSquare(s)}>
                {p && (
                  <span className={`piece ${p.color}`}>
                    {GLYPH[p.type]}
                    {state.rules[p.type] !== p.type && <span className="badge">{GLYPH[state.rules[p.type]]}</span>}
                  </span>
                )}
                {target && <span className={target.captured ? 'ring' : 'dot'} />}
                {fileOf(s) === 0 && <span className="coord rank">{rankOf(s) + 1}</span>}
                {rankOf(s) === 0 && <span className="coord file">{'abcdefgh'[fileOf(s)]}</span>}
              </button>
            );
          })}
          {caption && (
            <div key={caption.id} className={`caption ${caption.big ? 'big' : ''}`}>
              {caption.text}
            </div>
          )}
        </div>
      </div>

      <aside className="side">
        <h2 className="logo small">BRAINROT CHESS</h2>
        <div className={`status ${over ? 'over' : ''}`}>{statusText}</div>
        {config.chaos && !over && <div className="chaos-meter">🌀 rules re-roll in {untilChaos} ply</div>}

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
          <button onClick={undo} disabled={history.length === 1}>↩ Undo</button>
          <button onClick={props.onRematch}>🔁 Rematch</button>
          <button onClick={() => copy(shareUrl(config))}>{copied ? '✅ Copied' : '🔗 Share rules'}</button>
          <button onClick={props.onExit}>⚙️ Change rules</button>
        </div>
      </aside>
    </main>
  );
}
