/**
 * Parent lock screen (/admin/login). Wrong password produces a gentle shake and
 * one calm line (docs/design.md "Parent side") — no lockout, no attempts counter.
 * Unlock state itself lives in lib/auth (sessionStorage, 15 minutes).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { isSetUp, unlock } from '../lib/auth';
import { HomeButton } from '../ui/HomeButton';
import './admin.css';

interface LoginState {
  from?: string;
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
    <div className="admin" data-testid="admin-login">
      {/* A child who wandered in gets the same big round Home as everywhere else. */}
      <HomeButton onPress={() => void navigate('/')} testId="login-home" />
      <div className="admin__narrow">
        <form className="admin__login-form" onSubmit={(event) => void submit(event)}>
          <h1 className="admin__h1">Grown-ups only</h1>
          <div key={shakeKey} className={error !== null ? 'admin__shake' : undefined}>
            <label className="admin__field">
              <span className="admin__label">Password</span>
              <input
                ref={fieldRef}
                className="admin__input"
                type="password"
                data-testid="login-password"
                value={password}
                autoComplete="off"
                autoFocus
                onChange={(event) => setPasswordValue(event.target.value)}
              />
            </label>
            {error !== null ? (
              <p className="admin__inline-error" data-testid="login-error" role="alert">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              className="admin__button--primary"
              data-testid="login-submit"
              disabled={working || password.length === 0}
            >
              {working ? 'Checking…' : 'Unlock'}
            </button>
          </div>
        </form>
        <Link className="admin__back-link" to="/" data-testid="login-back">
          Back to games
        </Link>
      </div>
    </div>
  );
}
