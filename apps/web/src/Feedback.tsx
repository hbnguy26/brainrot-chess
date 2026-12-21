import { useState } from 'react';
import { ApiError, api } from './api';

const MAX = 2000;

/** Small "Feedback" button on every screen; opens a one-box form. Messages go to the API, never straight to an email. */
export function Feedback() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  function close() {
    setOpen(false);
    if (state === 'sent') {
      setText('');
      setState('idle');
    }
    setError(null);
  }

  async function send() {
    setState('sending');
    setError(null);
    try {
      await api.feedback(text.trim());
      setState('sent');
    } catch (e) {
      setState('idle');
      setError(e instanceof ApiError && e.status !== 500 ? e.message : "Couldn't send it. Please try again.");
    }
  }

  return (
    <>
      <button className="feedback-btn" onClick={() => setOpen(true)}>Feedback</button>
      {open && (
        <div className="modal-bg" onClick={close}>
          <div className="modal feedback" role="dialog" aria-modal="true" aria-labelledby="fb-title" onClick={(e) => e.stopPropagation()}>
            {state === 'sent' ? (
              <>
                <h2 id="fb-title">Thank you</h2>
                <p>Your message reached the developer. Every one gets read.</p>
                <div className="modal-actions">
                  <span />
                  <button className="primary" onClick={close}>Close</button>
                </div>
              </>
            ) : (
              <>
                <h2 id="fb-title">Send feedback</h2>
                <p className="fine">What was fun, what broke, what you wish it did. Please don't include personal details.</p>
                <textarea
                  autoFocus
                  value={text}
                  maxLength={MAX}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="The pawns moving like knights is..."
                />
                <p className="fine count">{text.length} / {MAX}</p>
                {error && <p className="error">{error}</p>}
                <div className="modal-actions">
                  <button onClick={close}>Cancel</button>
                  <button className="primary" disabled={!text.trim() || state === 'sending'} onClick={() => void send()}>
                    {state === 'sending' ? 'Sending…' : 'Send'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
