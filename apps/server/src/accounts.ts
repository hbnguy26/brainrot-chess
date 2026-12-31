// Names and sign-in for players. A player is still the anonymous id kept in the browser; signing in only
// ties that id to a Google or Lichess account id, so the same player can be picked up on another device.
import { randomUUID } from 'node:crypto';
import type { AccountDTO, SignInResponse } from '@brainrot/contracts';
import { type Db, players } from '@brainrot/db';
import { eq, sql } from 'drizzle-orm';
import { anonName } from './daily-service';
import { DomainError, isUniqueViolation } from './errors';
import type { IdentityProviders, LichessCode } from './identity';
import { checkName } from './names';

export type Provider = 'google' | 'lichess';
export type AccountsService = ReturnType<typeof createAccountsService>;

const column = { google: players.googleSub, lichess: players.lichessId } as const;
const field = { google: 'googleSub', lichess: 'lichessId' } as const;

export function createAccountsService({ db, identity }: { db: Db; identity: IdentityProviders }) {
  type Row = typeof players.$inferSelect;
  const dto = (id: string, row?: Row): AccountDTO => ({
    name: row?.displayName ?? null,
    shownAs: row?.displayName ?? anonName(id),
    google: !!row?.googleSub,
    lichess: !!row?.lichessId,
  });
  const load = async (id: string) => (await db.select().from(players).where(eq(players.id, id)))[0];

  async function account(playerId: string): Promise<AccountDTO> {
    return dto(playerId, await load(playerId));
  }

  async function setName(playerId: string, raw: string): Promise<AccountDTO> {
    const check = checkName(raw);
    if (!check.ok) throw new DomainError('bad_request', check.reason);
    try {
      await db.insert(players).values({ id: playerId, displayName: check.name })
        .onConflictDoUpdate({ target: players.id, set: { displayName: check.name } });
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError('conflict', 'That name is taken. Try another one.');
      throw e;
    }
    return account(playerId);
  }

  /**
   * Tie the browser's player to a provider account, or switch to the player that account already has.
   *  - account already has a player: use that one (this browser's anonymous games stay with the old id);
   *  - this player is free for that provider: link it;
   *  - this player is linked to a different account of the same provider: start a fresh player for the new one.
   */
  async function link(provider: Provider, playerId: string, accountId: string): Promise<SignInResponse> {
    const col = column[provider];
    const attempt = async (): Promise<SignInResponse> => {
      const [owner] = await db.select().from(players).where(eq(col, accountId));
      if (owner) return { playerId: owner.id, switched: owner.id !== playerId, account: dto(owner.id, owner) };

      const current = await load(playerId);
      if (current?.[field[provider]]) {
        const fresh = randomUUID();
        await db.insert(players).values({ id: fresh, [field[provider]]: accountId });
        return { playerId: fresh, switched: true, account: dto(fresh, await load(fresh)) };
      }
      // Only fill the column while it is still empty, so two sign-ins racing on one player cannot overwrite each other.
      await db.insert(players).values({ id: playerId, [field[provider]]: accountId })
        .onConflictDoUpdate({ target: players.id, set: { [field[provider]]: accountId }, setWhere: sql`${col} is null` });
      const row = await load(playerId);
      if (row?.[field[provider]] !== accountId) throw new DomainError('conflict', 'This player was just linked to another account.');
      return { playerId, switched: false, account: dto(playerId, row) };
    };
    try {
      return await attempt();
    } catch (e) {
      // Two devices signing in to the same new account at once: the unique index let one win; use it.
      if (isUniqueViolation(e)) return attempt();
      throw e;
    }
  }

  async function signInGoogle(playerId: string, credential: string) {
    if (!identity.google) throw new DomainError('not_found', 'Google sign-in is not set up.');
    return link('google', playerId, await identity.google(credential));
  }

  async function signInLichess(playerId: string, req: LichessCode) {
    if (!identity.lichess) throw new DomainError('not_found', 'Lichess sign-in is not set up.');
    return link('lichess', playerId, await identity.lichess(req));
  }

  return { account, setName, signInGoogle, signInLichess, link };
}

