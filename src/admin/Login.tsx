/**
 * Parent lock screen (/admin/login), screen 10 of design/handoff/README.md:
 * cream page, the kid side's round Home button top-left, one white card with a
 * padlock, the password and a flat Unlock button, "Back to games" underneath.
 * Wrong password produces a gentle shake and one calm line — no lockout, no
 * attempts counter. Unlock state itself lives in lib/auth (sessionStorage, 15 min).
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { isSetUp, unlock } from '../lib/auth';
import { HomeButton } from '../ui/HomeButton';
import './admin.css';

interface LoginState {
  from?: string;
}

/** The card's padlock, 40px stroke — shape from canvas/Login.dc.html. */
function Padlock(): ReactNode {
  return (
    <svg
      className="login__padlock"
      width="40"
      height="40"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [password, setPasswordValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [working, setWorking] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void isSetUp().then((done) => {
      if (!cancelled && !done) void navigate('/setup', { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (working) return;
    setWorking(true);
    const ok = await unlock(password).finally(() => setWorking(false));
    if (ok) {
      const from = (location.state as LoginState | null)?.from;
      navigate(from && from.startsWith('/admin') && from !== '/admin/login' ? from : '/admin/library', {
        replace: true,
      });
      return;
    }
    setPasswordValue('');
    setError("That's not it. Try again.");
    setShakeKey((n) => n + 1);
    fieldRef.current?.focus();
  };

  return (
    <div className="admin login" data-testid="admin-login">
      {/* A child who wandered in gets the same big round Home as everywhere else. */}
      <HomeButton onPress={() => void navigate('/')} testId="login-home" />
      <form
        key={shakeKey}
        className={`login__card${error !== null ? ' admin__shake login__shake' : ''}`}
        onSubmit={(event) => void submit(event)}
      >
        <div className="login__head">
          <Padlock />
          <h1 className="login__title">Grown-ups only</h1>
        </div>
        <label className="pa-field">
          Password
          <input
            ref={fieldRef}
            className="pa-input"
            type="password"
            data-testid="login-password"
            value={password}
            autoComplete="off"
            autoFocus
            onChange={(event) => setPasswordValue(event.target.value)}
          />
        </label>
        {error !== null ? (
          <p className="login__error" data-testid="login-error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          className="pa-btn login__submit"
          data-testid="login-submit"
          disabled={working || password.length === 0}
        >
          {working ? 'Checking…' : 'Unlock'}
        </button>
      </form>
      <Link className="login__back" to="/" data-testid="login-back">
        Back to games
      </Link>
    </div>
  );
}
