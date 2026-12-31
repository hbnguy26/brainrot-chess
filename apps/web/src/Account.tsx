// Names, badges and sign-in on the home screen. Signing in is optional: it only keeps the same player
// (name, rating, streak) on another device. Not shown in the CrazyGames build.
import type { AccountDTO, AuthConfigDTO, BadgesDTO } from '@brainrot/contracts';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, getPlayerId, switchPlayer } from './api';
import { finishLichessOnce, renderGoogleButton, startLichess } from './sign-in';

/** A leaderboard name with the badges it has earned. */
export function PlayerName({ name, badges, you }: { name: string; badges?: BadgesDTO; you?: boolean }) {
  return (
    <span className="player-name">
      {name}
      {you && <span className="you"> (you)</span>}
      {badges?.crown && <span className="name-badge crown" title="Won yesterday's challenge with the best score" aria-label="Yesterday's winner">👑</span>}
      {badges?.streak && <span className="name-badge streak" title={`${badges.streak} days in a row`} aria-label={`${badges.streak}-day streak`}>🔥{badges.streak}</span>}
      {badges?.lichess && <span className="name-badge lichess" title="Signed in with a Lichess account" aria-label="Lichess account">✓ Lichess</span>}
    </span>
  );
}

/** Pick or change the leaderboard name. The server has the final say on every rule. */
export function NameForm({ initial, onSaved, label = 'Save' }: { initial?: string | null; onSaved: (a: AccountDTO) => void; label?: string }) {
  const [name, setName] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.setName(getPlayerId(), name));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the name. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="name-form" onSubmit={save}>
      <input
        aria-label="Your name on the leaderboard"
        placeholder="Your name"
        value={name}
        maxLength={16}
        autoComplete="nickname"
        onChange={(e) => setName(e.target.value)}
      />
      <button className="start small" disabled={busy || name.trim().length < 3}>{busy ? 'Saving…' : label}</button>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="fine">3 to 16 letters, numbers, spaces, dots, dashes or underscores. Shown on the leaderboards.</p>
    </form>
  );
}

export function AccountCard() {
  const [account, setAccount] = useState<AccountDTO | null>(null);
  const [config, setConfig] = useState<AuthConfigDTO | null>(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const googleEl = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      // A return trip from Lichess is finished first: on success it switches player and reloads.
      const lichessError = await finishLichessOnce();
      if (!alive) return;
      if (lichessError) setNotice(lichessError);
      api.account(getPlayerId()).then((a) => alive && setAccount(a)).catch(() => {});
      api.authConfig().then((c) => alive && setConfig(c)).catch(() => {});
    })();
    return () => { alive = false; };
  }, []);

  const signedIn = !!account && (account.google || account.lichess);
  // Redraw Google's button only when it appears, not on every change to the account (a new name, say).
  const showGoogle = !!config?.googleClientId && !!account && !signedIn;
  useEffect(() => {
    if (!showGoogle || !googleEl.current || !config?.googleClientId) return;
    renderGoogleButton(googleEl.current, config.googleClientId, (err) => {
      if (err) { setBusy(false); setNotice(err); } else setBusy(true);
    }).catch(() => setNotice("Google sign-in couldn't load here. Try Lichess, or another browser."));
  }, [showGoogle, config?.googleClientId]);

  if (!account) return null; // the API is down or still loading: the Daily card already says so

  return (
    <section className="account-card" aria-label="Your player">
      <div className="account-line">
        Playing as <b><PlayerName name={account.shownAs} badges={account.lichess ? { lichess: true } : undefined} /></b>
        {!editing && (
          <button className="link" onClick={() => setEditing(true)}>{account.name ? 'Change name' : 'Set your name'}</button>
        )}
      </div>
      {editing && (
        <NameForm initial={account.name} onSaved={(a) => { setAccount(a); setEditing(false); }} />
      )}

      {!signedIn && config && (config.googleClientId || config.lichess) && (
        <div className="sign-in">
          <p className="fine">
            Sign in to keep your name, rating and streak on any device. Optional. We keep only an account id
            from Google or Lichess: no email, no picture. <a href="/privacy.html">Privacy</a>
          </p>
          <div className="sign-in-buttons">
            {config.googleClientId && <div ref={googleEl} className="google-button" />}
            {config.lichess && (
              <button className="lichess-button" onClick={() => { setBusy(true); void startLichess(); }} disabled={busy}>
                <span aria-hidden>♞</span> Sign in with Lichess
              </button>
            )}
          </div>
        </div>
      )}
      {signedIn && (
        <div className="account-line fine">
          Signed in with {[account.google && 'Google', account.lichess && 'Lichess'].filter(Boolean).join(' and ')}.
          {!account.lichess && config?.lichess && <button className="link" onClick={() => void startLichess()}>Also link Lichess</button>}
          {!confirmOut ? (
            <button className="link" onClick={() => setConfirmOut(true)}>Sign out</button>
          ) : (
            <span className="confirm-out">
              Sign out? This browser starts as a new anonymous player; sign in again to get yours back.{' '}
              <button className="link danger" onClick={() => switchPlayer(crypto.randomUUID())}>Sign out</button>
              <button className="link" onClick={() => setConfirmOut(false)}>Cancel</button>
            </span>
          )}
        </div>
      )}
      {busy && <p className="fine loading-dots" aria-live="polite">Signing in</p>}
      {notice && <p className="form-error" role="alert">{notice}</p>}
    </section>
  );
}
