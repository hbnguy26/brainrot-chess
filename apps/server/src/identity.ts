// Checks a sign-in with the provider itself and returns only the account id. Nothing else is kept:
// no email, no picture, no tokens. Injected into the accounts service, so tests use fakes.
import { type JWTVerifyGetKey, createRemoteJWKSet, jwtVerify } from 'jose';
import { DomainError } from './errors';

export interface LichessCode { code: string; codeVerifier: string; redirectUri: string }

export interface IdentityProviders {
  /** Google's stable account id ("sub") from a verified ID token. Undefined when Google is not configured. */
  google?: (credential: string) => Promise<string>;
  /** Lichess user id (lowercase username) for an OAuth code. */
  lichess?: (req: LichessCode) => Promise<string>;
}

/** The public client id Lichess sees. Lichess needs no app registration for OAuth with PKCE. */
export const LICHESS_CLIENT_ID = 'brainrot-chess';
const LICHESS = 'https://lichess.org';
const TIMEOUT_MS = 8000;

/** Google's signing keys, fetched and cached by jose. Created on first use, so tests never touch the network. */
let googleKeys: JWTVerifyGetKey | undefined;
const GOOGLE_KEYS: JWTVerifyGetKey = (...args) =>
  (googleKeys ??= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')))(...args);

export function googleVerifier(clientId: string, keys: JWTVerifyGetKey = GOOGLE_KEYS) {
  return async (credential: string): Promise<string> => {
    try {
      // Checks the signature against Google's published keys, the issuer, the audience (our client id) and expiry.
      const { payload } = await jwtVerify(credential, keys, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: clientId,
      });
      if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('no sub');
      return payload.sub;
    } catch {
      throw new DomainError('forbidden', 'Google sign-in could not be verified. Try again.');
    }
  };
}

/** Lichess returns to these origins only: our site, its previews and local development. */
export function allowedRedirect(uri: string, origins: string[]): boolean {
  try {
    const u = new URL(uri);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return true;
    return u.protocol === 'https:' && origins.includes(u.origin);
  } catch {
    return false;
  }
}

export function lichessVerifier(origins: string[], fetch: typeof globalThis.fetch = globalThis.fetch) {
  return async ({ code, codeVerifier, redirectUri }: LichessCode): Promise<string> => {
    if (!allowedRedirect(redirectUri, origins)) throw new DomainError('bad_request', 'Unexpected sign-in return address.');
    const fail = () => new DomainError('forbidden', 'Lichess sign-in could not be verified. Try again.');
    const tokenRes = await fetch(`${LICHESS}/api/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: redirectUri, client_id: LICHESS_CLIENT_ID,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
    if (!tokenRes?.ok) throw fail();
    const { access_token: token } = (await tokenRes.json()) as { access_token?: string };
    if (!token) throw fail();
    const auth = { authorization: `Bearer ${token}` };
    try {
      const acc = await fetch(`${LICHESS}/api/account`, { headers: auth, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      if (!acc?.ok) throw fail();
      const { id } = (await acc.json()) as { id?: string };
      if (typeof id !== 'string' || !/^[a-z0-9_-]{2,30}$/.test(id)) throw fail();
      return id;
    } finally {
      // We only needed the id: revoke the token right away so nothing usable is left anywhere.
      await fetch(`${LICHESS}/api/token`, { method: 'DELETE', headers: auth, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {});
    }
  };
}
