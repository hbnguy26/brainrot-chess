import type {
  AccountDTO, AuthConfigDTO, LichessSignInRequest, SignInResponse,
  DailyGameDTO, DailyMoveRequest, DailyMoveResponse, ErrorCode, ErrorDTO, LeaderboardDTO, RatingsDTO, MyDailyDTO, ResetDailyRequest,
} from '@brainrot/contracts';

// Same origin by default (Vite proxies /api to the server in dev). Override for a separate API host.
const BASE: string = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  constructor(public status: number, public code: ErrorCode, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, { ...init, headers: { 'content-type': 'application/json' } });
  const body = (await res.json().catch(() => null)) as (T & Partial<ErrorDTO>) | null;
  if (!res.ok || body === null) {
    throw new ApiError(res.status, body?.error ?? 'internal', body?.message ?? `HTTP ${res.status}`);
  }
  return body;
}

export const api = {
  me: (playerId: string) => call<MyDailyDTO>(`/api/daily/me?playerId=${encodeURIComponent(playerId)}`),
  start: (playerId: string) => call<DailyGameDTO>('/api/daily/start', { method: 'POST', body: JSON.stringify({ playerId }) }),
  reset: (body: ResetDailyRequest) =>
    call<DailyGameDTO>('/api/daily/reset', { method: 'POST', body: JSON.stringify(body) }),
  move: (gameId: string, body: DailyMoveRequest) =>
    call<DailyMoveResponse>(`/api/daily/games/${gameId}/moves`, { method: 'POST', body: JSON.stringify(body) }),
  leaderboard: (day: string) => call<LeaderboardDTO>(`/api/daily/${day}/leaderboard`),
  authConfig: () => call<AuthConfigDTO>('/api/auth/config'),
  account: (playerId: string) => call<AccountDTO>(`/api/players/me?playerId=${encodeURIComponent(playerId)}`),
  setName: (playerId: string, name: string) =>
    call<AccountDTO>('/api/players/name', { method: 'POST', body: JSON.stringify({ playerId, name }) }),
  signInGoogle: (playerId: string, credential: string) =>
    call<SignInResponse>('/api/auth/google', { method: 'POST', body: JSON.stringify({ playerId, credential }) }),
  signInLichess: (body: LichessSignInRequest) =>
    call<SignInResponse>('/api/auth/lichess', { method: 'POST', body: JSON.stringify(body) }),
  ratings: (playerId: string) => call<RatingsDTO>(`/api/ratings?playerId=${encodeURIComponent(playerId)}`),
  feedback: (message: string) =>
    call<{ ok: true }>('/api/feedback', { method: 'POST', body: JSON.stringify({ message }) }),
};

const KEY = 'brainrot.playerId';
let fallbackId: string | null = null;

/** Anonymous identity kept in this browser. Clearing site data starts a new player. */
export function getPlayerId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return (fallbackId ??= crypto.randomUUID());
  }
}

/**
 * Use another player id from now on: the one a sign-in returned, or a fresh anonymous one on sign-out.
 * Every screen reads the id when it loads, so the page reloads to pick it up everywhere at once.
 */
export function switchPlayer(id: string) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    fallbackId = id;
  }
  location.reload();
}
