/**
 * Settings (/admin/settings) — screen 09 of design/handoff/README.md.
 * Two cards and nothing else: the grown-up password (three fields in a row +
 * Change password) and Lock (the 15-minute line + Lock now). The old "Child's
 * voice" card is gone: read-aloud was removed from the whole app (handoff note 7).
 *
 * The password change goes through lib/auth (verifyPassword → setPassword →
 * re-unlock, since setPassword deliberately re-locks).
 */
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import { MIN_PASSWORD_LENGTH, lock, setPassword, unlock, verifyPassword } from '../lib/auth';
import './settings.css';

type PwResult = 'changed' | 'wrong-current' | 'mismatch' | 'too-short';

export default function Settings() {
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [pwResult, setPwResult] = useState<PwResult | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const changePassword = useCallback(async () => {
    setPwBusy(true);
    setPwResult(null);
    try {
      // Order per docs/design.md: is it really the parent, do the new entries
      // agree, is the new one long enough. Never log the passwords.
      if (!(await verifyPassword(current))) {
        setPwResult('wrong-current');
        return;
      }
      if (next !== repeat) {
        setPwResult('mismatch');
        return;
      }
      if (next.length < MIN_PASSWORD_LENGTH) {
        setPwResult('too-short');
        return;
      }
      await setPassword(next); // re-locks by design…
      await unlock(next); // …so keep this grown-up signed in
      setPwResult('changed');
      setCurrent('');
      setNext('');
      setRepeat('');
    } catch {
      setPwResult('wrong-current'); // crypto unavailable counts as "not verified"
    } finally {
      setPwBusy(false);
    }
  }, [current, next, repeat]);

  return (
    <section className="set-screen" data-testid="admin-settings">
      <div className="set-head">
        <h1 className="set-title">Settings</h1>
        <p className="set-lede">Everything here stays on this computer.</p>
      </div>

      <div className="set-card" data-testid="settings-card-password">
        <h2 className="set-h2">Grown-up password</h2>
        <form
          className="set-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pwBusy) void changePassword();
          }}
        >
          <div className="set-fields">
            <label className="set-field">
              <span className="set-field-label">Current password</span>
              <input
                className="set-input"
                type="password"
                data-testid="settings-pw-current"
                value={current}
                autoComplete="current-password"
                onChange={(event) => setCurrent(event.target.value)}
              />
            </label>
            <label className="set-field">
              <span className="set-field-label">New password</span>
              <input
                className="set-input"
                type="password"
                data-testid="settings-pw-new"
                value={next}
                autoComplete="new-password"
                onChange={(event) => setNext(event.target.value)}
              />
            </label>
            <label className="set-field">
              <span className="set-field-label">New one again</span>
              <input
                className="set-input"
                type="password"
                data-testid="settings-pw-new2"
                value={repeat}
                autoComplete="new-password"
                onChange={(event) => setRepeat(event.target.value)}
              />
            </label>
          </div>
          {pwResult !== null ? (
            <p
              className={pwResult === 'changed' ? 'set-notice' : 'set-error'}
              data-testid="settings-pw-result"
              role="status"
            >
              {pwResult === 'changed'
                ? 'Password changed.'
                : pwResult === 'wrong-current'
                  ? 'That isn\'t the current password.'
                  : pwResult === 'mismatch'
                    ? 'The new passwords don\'t match.'
                    : `Use at least ${MIN_PASSWORD_LENGTH} characters.`}
            </p>
          ) : null}
          <button
            type="submit"
            className="set-btn set-btn--primary"
            data-testid="settings-pw-submit"
            disabled={pwBusy}
          >
            {pwBusy ? 'Checking…' : 'Change password'}
          </button>
        </form>
      </div>

      <div className="set-card set-lock" data-testid="settings-card-lock">
        <div className="set-lock-text">
          <h2 className="set-h2">Lock</h2>
          <p className="set-lock-note">It also locks by itself after 15 minutes without a click.</p>
        </div>
        <button
          type="button"
          className="set-btn"
          data-testid="settings-lock"
          onClick={() => {
            lock();
            navigate('/');
          }}
        >
          Lock now
        </button>
      </div>
    </section>
  );
}
