import {
  DEFAULT_PARAMS, type GameState, type Move, type Rng, type Rules, evaluate, legalMoves, makeMove, newGame,
  terminalValue,
} from '@brainrot/engine';

export type Player = (state: GameState) => Move | null | Promise<Move | null>;

export interface GameRecord {
  /** 1 White won, 0 draw, -1 Black won */
  result: 1 | 0 | -1;
  /** every position a move was played from, and the move */
  positions: GameState[];
  moves: Move[];
  /** true if the game hit maxPlies and was decided by material, not checkmate */
  adjudicated: boolean;
}

export interface PlayOptions {
  maxPlies?: number;
  /** random opening moves so games differ; same rng seed = same opening */
  openingPlies?: number;
  openingRng?: Rng;
  /** record positions (needed for training data, not for matches) */
  record?: boolean;
}

/** Score that counts as a decisive advantage when a game runs too long (~a rook). */
const ADJUDICATE_AT = 4;

export async function playGame(rules: Rules, white: Player, black: Player, opts: PlayOptions = {}): Promise<GameRecord> {
  const { maxPlies = 160, openingPlies = 0, openingRng = Math.random, record = false } = opts;
  let state = newGame(rules);
  const positions: GameState[] = [], moves: Move[] = [];
  for (let ply = 0; ply < maxPlies; ply++) {
    const legal = legalMoves(state);
    const end = terminalValue(state, legal);
    if (end !== null) {
      // end is from the side to move's view: -1 means the side to move is mated
      const result = end === 0 ? 0 : state.turn === 'w' ? -1 : 1;
      return { result, positions, moves, adjudicated: false };
    }
    const move = ply < openingPlies ? legal[Math.floor(openingRng() * legal.length)] : await (state.turn === 'w' ? white : black)(state);
    if (!move) throw new Error('player returned no move in a live position');
    if (record) positions.push(state);
    moves.push(move);
    state = makeMove(state, move);
  }
  const e = evaluate(state, DEFAULT_PARAMS) * (state.turn === 'w' ? 1 : -1);
  return { result: e >= ADJUDICATE_AT ? 1 : e <= -ADJUDICATE_AT ? -1 : 0, positions, moves, adjudicated: true };
}
