// Browser side of sign-in. The server checks everything; this only gets a Google ID token or a Lichess
// OAuth code into its hands. Nothing from the providers is kept in the browser either.
import { ApiError, api, getPlayerId, switchPlayer } from './api';

/* ------------------------------------------------------------------ Google */

interface GoogleId {
  initialize(opts: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: 'popup'; auto_select?: boolean; itp_support?: boolean }): void;
  renderButton(el: HTMLElement, opts: Record<string, string | number>): void;
}
declare global {
  interface Window { google?: { accounts?: { id?: GoogleId } } }
}

let gsi: Promise<GoogleId> | null = null;

/** Google Identity Services, loaded once and only when a sign-in button is shown. */
function loadGoogle(): Promise<GoogleId> {
  return (gsi ??= new Promise<GoogleId>((resolve, reject) => {
    const done = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('Google sign-in did not load')));
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = done;
    s.onerror = () => { gsi = null; reject(new Error('Google sign-in did not load')); };
    document.head.appendChild(s);
  }));
}

let initializedFor: string | null = null;
let reportGoogle: (error: string | null) => void = () => {};

/**
 * Draw Google's own button into `el` (replacing anything drawn there before). `onResult` gets an error
 * message, or null once signed in. Google is initialized once per page; later calls only redraw.
 */
export async function renderGoogleButton(el: HTMLElement, clientId: string, onResult: (error: string | null) => void) {
  const google = await loadGoogle();
  reportGoogle = onResult;
  if (initializedFor !== clientId) {
    initializedFor = clientId;
    google.initialize({
      client_id: clientId,
      ux_mode: 'popup',
      auto_select: false,
      itp_support: true,
      callback: async ({ credential }) => {
        if (!credential) return reportGoogle('Google sign-in was cancelled.');
        try {
          const res = await api.signInGoogle(getPlayerId(), credential);
          reportGoogle(null);
          switchPlayer(res.playerId);
        } catch (e) {
          reportGoogle(e instanceof ApiError ? e.message : 'Google sign-in failed. Try again.');
        }
      },
    });
  }
  el.replaceChildren();
  google.renderButton(el, { type: 'standard', theme: 'outline', size: 'medium', shape: 'pill', text: 'signin_with', logo_alignment: 'left' });
}

/* ----------------------------------------------------------------- Lichess */

const LICHESS = 'https://lichess.org';
export const LICHESS_CLIENT_ID = 'brainrot-chess'; // must match apps/server/src/identity.ts
const PENDING = 'brainrot.lichessPending';

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n: number) => base64url(crypto.getRandomValues(new Uint8Array(n)));

/** Where Lichess sends the player back: this page, without its query string. */
const redirectUri = () => `${location.origin}${location.pathname}`;

/** Go to Lichess to sign in (OAuth with PKCE, no scopes: we only learn the account id). */
export async function startLichess() {
  const verifier = randomString(48); // 64 characters
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = randomString(16);
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, redirectUri: redirectUri() }));
  const q = new URLSearchParams({
    response_type: 'code', client_id: LICHESS_CLIENT_ID, redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, state,
  });
  location.assign(`${LICHESS}/oauth?${q}`);
}

/**
 * Finish a Lichess sign-in if this page load is the return trip. Returns null when there was nothing to
 * do, else an error message for the player (or switches player and reloads on success).
 */
let lichessOnce: Promise<string | null> | null = null;

/** finishLichess runs at most once per page load, however many times a component asks (React may mount twice). */
export function finishLichessOnce(): Promise<string | null> {
  return (lichessOnce ??= finishLichess().catch(() => 'Lichess sign-in failed. Try again.'));
}

async function finishLichess(): Promise<string | null> {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return null;
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');
  // Drop code/state from the address bar either way, so a reload or a shared link never replays them.
  for (const k of ['code', 'state', 'error', 'error_description']) params.delete(k);
  const rest = params.toString();
  history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);

  const raw = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  if (!raw) return null; // not a sign-in this tab started (old tab, or someone else's link): ignore quietly
  let pending: { verifier: string; state: string; redirectUri: string };
  try {
    pending = JSON.parse(raw);
  } catch {
    return 'Lichess sign-in failed. Try again.';
  }
  if (error) return error === 'access_denied' ? 'Lichess sign-in was cancelled.' : 'Lichess sign-in failed. Try again.';
  // state must be the one this tab sent: a code from anywhere else is refused (login CSRF).
  if (!code || state !== pending.state) return 'Lichess sign-in failed. Try again.';
  try {
    const res = await api.signInLichess({ playerId: getPlayerId(), code, codeVerifier: pending.verifier, redirectUri: pending.redirectUri });
    switchPlayer(res.playerId);
    return null;
  } catch (e) {
    return e instanceof ApiError ? e.message : 'Lichess sign-in failed. Try again.';
  }
}
