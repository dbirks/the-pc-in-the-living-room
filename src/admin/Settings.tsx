/**
 * Settings (/admin/settings): the two grown-up dials a parent might want to
 * turn after first-run setup — whether the child's screens talk, and the
 * admin password — plus an explicit "lock now".
 *
 * The voice switch reads and writes settings['speech'] through src/ui/speech
 * (initSpeech / setSpeechEnabled); this page never touches that module's
 * state directly. The password change goes through lib/auth (verifyPassword →
 * setPassword → re-unlock, since setPassword deliberately re-locks).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { initSpeech, isSpeechEnabled, say, setSpeechEnabled } from '../ui/speech';
import { MIN_PASSWORD_LENGTH, lock, setPassword, unlock, verifyPassword } from '../lib/auth';
import './admin.css';

const TEST_LINE = 'Tap a picture to play!';

type PwResult = 'changed' | 'wrong-current' | 'mismatch' | 'too-short';

export default function Settings() {
  const navigate = useNavigate();
  const [speechOn, setSpeechOn] = useState(isSpeechEnabled());
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [pwResult, setPwResult] = useState<PwResult | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  // Reflect what the child area would hear: read the persisted switch once.
  useEffect(() => {
    let cancelled = false;
    void initSpeech().then(() => {
      if (!cancelled) setSpeechOn(isSpeechEnabled());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const onSpeechToggle = useCallback((value: boolean) => {
    setSpeechEnabled(value); // persists to settings['speech']
    setSpeechOn(value);
  }, []);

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
    <section className="admin__section" data-testid="admin-settings">
      <h1 className="admin__h1">Settings</h1>
      <p className="admin__lede">Things you can change after setup. Everything stays on this computer.</p>

      <div className="admin__card" data-testid="settings-card-speech">
        <h2 className="admin__h2">Child&apos;s voice</h2>
        <div className="settings__row">
          <label className="admin__switch" htmlFor="settings-speech-input">
            <input
              id="settings-speech-input"
              type="checkbox"
              role="switch"
              data-testid="settings-speech"
              checked={speechOn}
              onChange={(event) => onSpeechToggle(event.target.checked)}
            />
            <span>Read screens aloud to my child</span>
          </label>
          <button
            type="button"
            className="admin__button admin__button--sm"
            data-testid="settings-speech-test"
            disabled={!speechOn}
            onClick={() => say(TEST_LINE)}
          >
            Test voice
          </button>
        </div>
        <p className="admin__hint">
          Your child hears short phrases like “Tap a picture to play!”. Nothing is sent over the internet.
        </p>
      </div>

      <div className="admin__card" data-testid="settings-card-password">
        <h2 className="admin__h2">Password</h2>
        <form
          className="settings__form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pwBusy) void changePassword();
          }}
        >
          <label className="admin__field">
            <span className="admin__label">Current password</span>
            <input
              type="password"
              data-testid="settings-pw-current"
              value={current}
              autoComplete="current-password"
              onChange={(event) => setCurrent(event.target.value)}
            />
          </label>
          <label className="admin__field">
            <span className="admin__label">New password</span>
            <input
              type="password"
              data-testid="settings-pw-new"
              value={next}
              autoComplete="new-password"
              onChange={(event) => setNext(event.target.value)}
            />
          </label>
          <label className="admin__field">
            <span className="admin__label">Repeat new password</span>
            <input
              type="password"
              data-testid="settings-pw-new2"
              value={repeat}
              autoComplete="new-password"
              onChange={(event) => setRepeat(event.target.value)}
            />
          </label>
          {pwResult !== null ? (
            <p
              className={pwResult === 'changed' ? 'admin__notice' : 'admin__inline-error'}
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
            className="admin__button admin__button--primary"
            data-testid="settings-pw-submit"
            disabled={pwBusy}
          >
            {pwBusy ? 'Checking…' : 'Change password'}
          </button>
        </form>
      </div>

      <div className="admin__card" data-testid="settings-card-lock">
        <h2 className="admin__h2">Lock</h2>
        <p className="admin__hint">Closes the grown-up area right away; the password is needed to come back.</p>
        <button
          type="button"
          className="admin__button"
          data-testid="settings-lock"
          onClick={() => {
            lock();
            navigate('/');
          }}
        >
          Lock the grown-up area now
        </button>
      </div>
    </section>
  );
}
