// Anonymous usage statistics for games played in the browser (two players, or against a bot).
// The browser reports the moves; the server replays them with the rules engine and works out the
// result itself, so every stored game is a legal game and no result is taken on the client's word.
import { CHAOS_EVERY, type GameReportRequest } from '@brainrot/contracts';
import { type Db, playedGames, players } from '@brainrot/db';
import {
  type GameState, decodeRules, findMove, getStatus, inCheck, makeMove, newGame, other, resultOf,
} from '@brainrot/engine';
import { and, count, eq, gt } from 'drizzle-orm';
import { DomainError } from './errors';

export interface PlayedGamesConfig {
  /** Most new games one player may report per hour (an Undo-and-replay player stays far below). */
  maxNewPerHour: number;
}

export const DEFAULT_PLAYED_GAMES: PlayedGamesConfig = { maxNewPerHour: 60 };

export interface VerifiedGame {
  final: GameState;
  plies: number;
  result: ReturnType<typeof resultOf>;
  /** same format as the in-app replay code */
  replay: string;
}

/** Replay a reported game. Throws a DomainError if any move or rule change could not have happened. */
export function verifyReport(r: GameReportRequest): VerifiedGame {
  const rules = decodeRules(r.rules);
  if (!rules) throw new DomainError('bad_request', 'Unknown rules.');
  if (!r.chaos && r.changes.length) throw new DomainError('bad_request', 'Rule changes need Chaos mode.');

  const changes = new Map<number, string>();
  let lastPly = 0;
  for (const c of r.changes) {
    if (c.ply <= lastPly || c.ply % CHAOS_EVERY !== 0 || c.ply > r.moves.length) {
      throw new DomainError('bad_request', `Rules cannot change after ply ${c.ply}.`);
    }
    changes.set(c.ply, c.rules);
    lastPly = c.ply;
  }

  let state = newGame(rules);
  r.moves.forEach(([from, to], i) => {
    const ply = i + 1;
    const move = getStatus(state).kind === 'playing' ? findMove(state, from, to) : null;
    if (!move) throw new DomainError('illegal_move', `Illegal move at ply ${ply}.`);
    state = makeMove(state, move);
    const code = changes.get(ply);
    if (code) {
      const next = decodeRules(code);
      // Same rule as the app: a re-roll never leaves the player who just moved in check.
      if (!next || inCheck(state.board, other(state.turn), next)) {
        throw new DomainError('illegal_move', `Impossible rule change after ply ${ply}.`);
      }
      state = { ...state, rules: next };
    }
  });

  const replay = `v1;${r.rules};${r.moves.map(([f, t]) => `${f}-${t}`).join(',')};${r.changes
    .map((c) => `${c.ply}=${c.rules}`)
    .join(',')}`;
  return { final: state, plies: r.moves.length, result: resultOf(getStatus(state)), replay };
}

export interface PlayedGamesService {
  report(r: GameReportRequest): Promise<{ plies: number; result: string | null }>;
}

export function createPlayedGamesService(deps: {
  db: Db;
  config?: PlayedGamesConfig;
  now?: () => Date;
}): PlayedGamesService {
  const { db } = deps;
  const config = deps.config ?? DEFAULT_PLAYED_GAMES;
  const now = deps.now ?? (() => new Date());

  return {
    async report(r) {
      const game = verifyReport(r);
      const at = now();

      const [existing] = await db
        .select({ playerId: playedGames.playerId })
        .from(playedGames)
        .where(eq(playedGames.id, r.gameId));
      if (existing && existing.playerId !== r.playerId) {
        throw new DomainError('forbidden', 'This game belongs to another player.');
      }
      if (!existing) {
        const hourAgo = new Date(at.getTime() - 3_600_000);
        const [{ n }] = await db
          .select({ n: count() })
          .from(playedGames)
          .where(and(eq(playedGames.playerId, r.playerId), gt(playedGames.startedAt, hourAgo)));
        if (n >= config.maxNewPerHour) throw new DomainError('rate_limited', 'Too many games reported this hour.');
        await db.insert(players).values({ id: r.playerId }).onConflictDoNothing();
      }

      const row = {
        plies: game.plies,
        result: game.result?.result ?? null,
        endReason: game.result?.endReason ?? null,
        replay: game.replay,
        updatedAt: at,
        finishedAt: game.result ? at : null,
      };
      await db
        .insert(playedGames)
        .values({
          id: r.gameId,
          playerId: r.playerId,
          mode: r.mode,
          opponent: r.opponent,
          rulesCode: r.rules,
          chaos: r.chaos,
          startedAt: at,
          ...row,
        })
        .onConflictDoUpdate({ target: playedGames.id, set: row, setWhere: eq(playedGames.playerId, r.playerId) });

      return { plies: game.plies, result: row.result };
    },
  };
}
