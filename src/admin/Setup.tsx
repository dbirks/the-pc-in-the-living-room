/**
 * First-run setup (/setup), only reachable while no password exists.
 * Step 1 welcomes, step 2 chooses the grown-up password. Design: the setup
 * flow belongs to the kid world visually (Twinkle + BigButton), because the
 * parent does it once, standing next to the child's machine.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { isSetUp, setPassword, unlock, MIN_PASSWORD_LENGTH } from '../lib/auth';
import { logEvent } from '../lib/log';
import { BigButton, Twinkle } from '../ui';
import './admin.css';

type Step = 'welcome' | 'password';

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

  return (
    <div className="setup" data-testid="setup-screen">
      <div className="setup__card">
        {step === 'welcome' ? (
          <>
            <Twinkle size={140} bounce />
            <h1 className="setup__title">Welcome! Let&apos;s get your game library ready.</h1>
            <BigButton onPress={() => setStep('password')} testId="setup-start">
              Start
            </BigButton>
          </>
        ) : (
          <>
            <Twinkle size={96} />
            <h1 className="setup__title">Create a grown-up password</h1>
            <form
              className="setup__fields"
              onSubmit={(event) => {
                event.preventDefault();
                if (!working) void submit();
              }}
            >
              <p className="admin__hint">Kids won&apos;t see this. At least {MIN_PASSWORD_LENGTH} characters.</p>
              <label className="admin__field">
                <span className="admin__label">Password</span>
                <input
                  type="password"
                  data-testid="setup-password"
                  value={password}
                  autoComplete="new-password"
                  onChange={(event) => setPasswordValue(event.target.value)}
                />
              </label>
              <label className="admin__field">
                <span className="admin__label">Once more</span>
                <input
                  type="password"
                  data-testid="setup-password2"
                  value={confirm}
                  autoComplete="new-password"
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </label>
              {error !== null ? (
                <p className="setup__error" data-testid="setup-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="submit" className="admin__button--primary" data-testid="setup-submit" disabled={working}>
                {working ? 'Saving…' : 'Set password'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
