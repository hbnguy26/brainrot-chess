// A game as text (the "Copy game" button) and the game in progress, saved on this device after every
// move so a reload or a closed tab does not lose it. Nothing here leaves the player's browser.
import { type GameState, type Move, type Rules, getStatus, legalMoves, makeMove } from '@brainrot/engine';
import { COLOR_NAME, NAME, encodeRules } from './meta';

export interface RecordInfo {
  rules: Rules;
  chaos: boolean;
  /** what plays Black: 'pvp' for two humans, else the bot level's label */
  black: string;
}

const sqName = (s: number) => 'abcdefgh'[s % 8] + (Math.floor(s / 8) + 1);

const sameBoard = (a: GameState['board'], b: GameState['board']) =>
  a.every((p, i) => {
    const q = b[i];
    return p === q || (!!p && !!q && p.type === q.type && p.color === q.color);
  });

/** The move played between each pair of states (found by replaying, so no move list has to be kept). */
export function movesOf(history: GameState[]): Move[] {
  const out: Move[] = [];
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1];
    const m = legalMoves(prev).find((m) => sameBoard(makeMove(prev, m).board, history[i].board));
    if (!m) break;
    out.push(m);
  }
  return out;
}

/** Human-readable game plus a replay code that the engine can rebuild exactly. */
export function gameText(info: RecordInfo, history: GameState[], today = new Date()): string {
  const moves = movesOf(history);
  const code = encodeRules(info.rules);
  const cursed = (Object.keys(info.rules) as (keyof Rules)[])
    .filter((p) => info.rules[p] !== p)
    .map((p) => `${NAME[p]} moves like ${NAME[info.rules[p]]}`);
  const lines: string[] = [];
  const changes: string[] = [];
  moves.forEach((m, i) => {
    const before = history[i];
    const note = before.board[m.to] ? 'x' : '-';
    let san = `${sqName(m.from)}${note}${sqName(m.to)}`;
    const after = history[i + 1];
    const newRules = encodeRules(after.rules);
    if (newRules !== encodeRules(before.rules)) {
      san += ` {rules now ${newRules}}`;
      changes.push(`${i + 1}=${newRules}`);
    }
    if (i % 2 === 0) lines.push(`${i / 2 + 1}. ${san}`);
    else lines[lines.length - 1] += ` ${san}`;
  });
  const last = history[history.length - 1];
  const st = getStatus(last);
  const result = st.kind === 'checkmate' ? `checkmate, ${COLOR_NAME[st.winner]} wins`
    : st.kind === 'stalemate' ? 'stalemate'
    : st.kind === 'draw' ? `draw (${st.reason})`
    : `in progress, ${COLOR_NAME[last.turn]} to move`;
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return [
    `Brainrot Chess game, ${date}`,
    `White: player. Black: ${info.black === 'pvp' ? 'player' : info.black}`,
    `Rules: ${code}${cursed.length ? ` (${cursed.join(', ')})` : ' (classic)'}`,
    `Chaos mode: ${info.chaos ? 'on' : 'off'}`,
    `Moves:`,
    ...(lines.length ? lines : ['(none yet)']),
    `Result: ${result}`,
    `Replay code: v1;${code};${moves.map((m) => `${m.from}-${m.to}`).join(',')};${changes.join(',')}`,
  ].join('\n');
}

/* ---------------------------------------------------- saved game in progress */

const KEY = 'brainrot-chess:game:v1';

export interface SavedGame<C> {
  config: C;
  history: GameState[];
  savedAt: number;
  /** id of the game in usage statistics, so a resumed game stays one game (missing in older saves) */
  gameId?: string;
}

export function saveGame<C>(config: C, history: GameState[], gameId?: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ config, history, savedAt: Date.now(), gameId } satisfies SavedGame<C>));
  } catch {
    // storage full or blocked (private mode, some iframes): the game still plays, it just isn't saved
  }
}

export function loadGame<C>(): SavedGame<C> | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const g = JSON.parse(raw) as SavedGame<C>;
    const ok = Array.isArray(g.history) && g.history.length > 1
      && g.history.every((s) => Array.isArray(s?.board) && s.board.length === 64 && !!s.rules && (s.turn === 'w' || s.turn === 'b'));
    return ok && g.config ? g : null;
  } catch {
    return null;
  }
}

export function clearGame() {
  try { localStorage.removeItem(KEY); } catch { /* nothing saved */ }
}
