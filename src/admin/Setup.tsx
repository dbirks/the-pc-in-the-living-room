/**
 * First-run setup (/setup), only reachable while no password exists — screen 11
 * of design/handoff/README.md. Two steps: what the app does, then the grown-up
 * password.
 *
 * Every sentence here has to stay true to src/lib/auth.ts: the password is
 * never sent anywhere, only a PBKDF2-SHA256 hash plus a fresh random salt are
 * written to settings['auth'] in this browser's IndexedDB, there is no account
 * and no recovery path (SEC-GATE-ITER / SEC-GATE-30S).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { isSetUp, setPassword, unlock, MIN_PASSWORD_LENGTH } from '../lib/auth';
import { logEvent } from '../lib/log';
import './admin.css';

type Step = 'welcome' | 'password';

/** The four honest points on step 1, in the handoff's order and words. */
const TRUTHS: Array<{ title: string; body: string; icon: ReactNode }> = [
  {
    title: 'Everything stays on this computer',
    body: "Games, saves and settings live inside this browser. There's no account, and nothing is sent off this computer.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8M12 16v4" />
      </svg>
    ),
  },
  {
    title: 'Games download from Archive.org',
    body: 'Each one comes down once, when you add it. Some are a few hundred MB.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M12 4v12M7 11l5 5 5-5" />
        <path d="M4 20h16" />
      </svg>
    ),
  },
  {
    title: 'They play without internet',
    body: 'Once a game is installed, it works offline.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {/* An aeroplane: it plays where there is no internet, like on a plane. */}
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    ),
  },
  {
    title: 'Kids only see their shelf',
    body: "Adding, removing and backups happen here, behind a grown-up password. That's the next step.",
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    ),
  },
];

/** The brand star with a face — the canvas's welcome mark (canvas/Setup.dc.html). */
function StarFace(): ReactNode {
  return (
    <svg className="setup__star" width="64" height="64" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"
        fill="var(--pa-sun)"
        stroke="var(--pa-sun-line)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <circle cx="10" cy="11" r=".9" fill="var(--pa-ink)" />
      <circle cx="14" cy="11" r=".9" fill="var(--pa-ink)" />
      <path d="M10 13.4c1.1 1 2.9 1 4 0" stroke="var(--pa-ink)" strokeWidth=".9" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export default function Setup() {
  const navigate = useNavigate();
  // undefined = still reading the setting; a render with a decision avoids a
  // flash of the welcome screen for an already-set-up parent.
  const [ready, setReady] = useState(false);
  const [alreadySetUp, setAlreadySetUp] = useState(false);
  const [step, setStep] = useState<Step>('welcome');
  const [password, setPasswordValue] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void isSetUp().then((done) => {
      if (cancelled) return;
      setReady(true);
      setAlreadySetUp(done);
      if (done) void navigate('/admin/library', { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  if (!ready || alreadySetUp) return null;

  const submit = async (): Promise<void> => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Please use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError('The two passwords are not the same.');
      return;
    }
    setWorking(true);
    setError(null);
    try {
      await setPassword(password);
      await unlock(password); // setPassword re-locks; open the session ourselves
      navigate('/admin/add');
    } catch (err) {
      setError('Something went wrong setting up the password. Please try again.');
      void logEvent('error', 'Parent setup failed', { detail: { error: String(err) } });
    } finally {
      setWorking(false);
    }
  };

  if (step === 'welcome') {
    return (
      <div className="setup" data-testid="setup-screen">
        <section className="setup__card setup__card--welcome" aria-label="Step 1, welcome">
          <p className="setup__step">Step 1 of 2</p>
          <div className="setup__head">
            <StarFace />
            <h1 className="setup__title">Welcome! Let&apos;s set up your game library.</h1>
          </div>
          <p className="setup__lede">A few things to know before you start:</p>
          <ul className="setup__truths">
            {TRUTHS.map((truth) => (
              <li className="setup__truth" key={truth.title}>
                <span className="setup__truth-icon">{truth.icon}</span>
                <span className="setup__truth-text">
                  <strong>{truth.title}</strong>
                  {truth.body}
                </span>
              </li>
            ))}
          </ul>
          <button type="button" className="pa-btn setup__start" data-testid="setup-start" onClick={() => setStep('password')}>
            Start
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="setup" data-testid="setup-screen">
      <section className="setup__card setup__card--password" aria-label="Step 2, password">
        <p className="setup__step">Step 2 of 2</p>
        <h1 className="setup__title">Create a grown-up password</h1>
        <p className="setup__lede">
          It keeps the kids out of the grown-up area.
        </p>
        <form
          className="setup__fields"
          onSubmit={(event) => {
            event.preventDefault();
            if (!working) void submit();
          }}
        >
          <label className="pa-field">
            Password
            <input
              className="pa-input"
              type="password"
              data-testid="setup-password"
              value={password}
              autoComplete="new-password"
              onChange={(event) => setPasswordValue(event.target.value)}
            />
          </label>
          <label className="pa-field">
            Once more
            <input
              className="pa-input"
              type="password"
              data-testid="setup-password2"
              value={confirm}
              autoComplete="new-password"
              onChange={(event) => setConfirm(event.target.value)}
            />
          </label>
          <p className="setup__min">At least {MIN_PASSWORD_LENGTH} characters.</p>
          {error !== null ? (
            <p className="setup__error" data-testid="setup-error" role="alert">
              {error}
            </p>
          ) : null}
          <p className="pa-note setup__note">
            <span className="pa-note__title">Forgot it later?</span> There&apos;s no reset email. Clearing this
            site&apos;s data in the browser starts over, but that also removes the games and saves, so pick something
            you&apos;ll remember.
          </p>
          <button
            type="submit"
            className="pa-btn setup__submit"
            data-testid="setup-submit"
            disabled={working}
          >
            {working ? 'Saving…' : 'Set password and add games'}
          </button>
        </form>
      </section>
    </div>
  );
}
