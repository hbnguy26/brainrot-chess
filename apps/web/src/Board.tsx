import { type GameState, type Move, type Status, fileOf, kingSquare, rankOf, square } from '@brainrot/engine';
import { useState } from 'react';
import { GLYPH, captionFor } from './meta';

export interface Caption {
  text: string;
  id: number;
  big: boolean;
  /** Stays on the board instead of fading out (game over). */
  stay: boolean;
}

/** Caption + screen-shake state shared by every game screen. */
export function useMemeFx() {
  const [caption, setCaption] = useState<Caption | null>(null);
  const [shake, setShake] = useState(0);
  const say = (text: string, big = false, stay = false) => setCaption({ text, id: Math.random(), big, stay });
  const react = (move: Move, status: Status, rerolled = false) => {
    const c = captionFor(move, status, rerolled);
    if (c) say(c.text, c.big, c.stay);
    if (move.captured) setShake((s) => s + 1);
  };
  return { caption, shake, say, react, clear: () => setCaption(null) };
}

export function checkSquareOf(state: GameState, status: Status) {
  return status.kind === 'checkmate' || (status.kind === 'playing' && status.inCheck)
    ? kingSquare(state.board, state.turn)
    : -1;
}

export function Board(props: {
  state: GameState;
  status: Status;
  selected: number | null;
  targets: Move[];
  onSquare: (s: number) => void;
  caption: Caption | null;
  shake: number;
}) {
  const { state, selected, targets, caption, shake } = props;
  const checkSq = checkSquareOf(state, props.status);
  return (
    <div className={`board ${shake ? (shake % 2 ? 'shake-a' : 'shake-b') : ''}`}>
      {Array.from({ length: 64 }, (_, i) => {
        const s = square(i % 8, 7 - Math.floor(i / 8));
        const p = state.board[s];
        const target = targets.find((m) => m.to === s);
        const light = (fileOf(s) + rankOf(s)) % 2 === 1;
        const last = state.lastMove && (state.lastMove.from === s || state.lastMove.to === s);
        const cls = ['sq', light ? 'light' : 'dark', selected === s && 'sel', last && 'last', checkSq === s && 'check']
          .filter(Boolean)
          .join(' ');
        return (
          <button key={s} className={cls} onClick={() => props.onSquare(s)}>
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
        <div key={caption.id} className={['caption', caption.big && 'big', caption.stay && 'stay'].filter(Boolean).join(' ')}>
          {caption.text}
        </div>
      )}
    </div>
  );
}
