/**
 * Admin shell: sidebar + lock guard. Everything under /admin (except
 * /admin/login) renders inside here. The guard is re-checked on mount, every
 * 30 s, and whenever the window regains focus (docs/ARCHITECTURE.md "Routes");
 * real user interaction extends the unlock window via auth.touch().
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { isUnlocked, lock, touch } from '../lib/auth';
import './admin.css';

/** Re-check the unlock window this often (ms). */
export const GUARD_INTERVAL_MS = 30_000;

const NAV = [
  { section: 'library', label: 'Library', to: '/admin/library' },
  { section: 'add', label: 'Add games', to: '/admin/add' },
  { section: 'saves', label: 'Saves & backups', to: '/admin/saves' },
  { section: 'storage', label: 'Storage', to: '/admin/storage' },
  { section: 'diagnostics', label: 'Diagnostics', to: '/admin/diagnostics' },
  { section: 'settings', label: 'Settings', to: '/admin/settings' },
];

export default function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [locked, setLocked] = useState(() => !isUnlocked());
  const ended = useRef(false);

  // Kept in a ref so the guard's redirect does not depend on the pathname and
  // therefore never re-registers (and restarts) its timer while browsing admin.
  const fromRef = useRef(location.pathname);
  useEffect(() => {
    fromRef.current = location.pathname;
  }, [location.pathname]);

  const goToLogin = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    setLocked(true);
    navigate('/admin/login', { replace: true, state: { from: fromRef.current } });
  }, [navigate]);

  useEffect(() => {
    if (!isUnlocked()) {
      goToLogin();
      return;
    }
    const check = (): void => {
      if (!isUnlocked()) goToLogin();
    };
    const timer = window.setInterval(check, GUARD_INTERVAL_MS);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [goToLogin]);

  // Activity extends the session; touch() is a no-op while locked.
  useEffect(() => {
    const handler = (): void => {
      touch();
    };
    window.addEventListener('pointerdown', handler, { capture: true });
    window.addEventListener('keydown', handler, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', handler, { capture: true });
      window.removeEventListener('keydown', handler, { capture: true });
    };
  }, []);

  if (locked) return null;

  return (
    <div className="admin" data-testid="admin-screen">
      <div className="admin__shell">
        <nav className="admin__nav">
          <p className="admin__brand">Retro Learning</p>
          <div className="admin__nav-links">
            {NAV.map((item) => (
              <NavLink
                key={item.section}
                className="admin__nav-link"
                data-testid={`admin-nav-${item.section}`}
                to={item.to}
              >
                {item.label}
              </NavLink>
            ))}
          </div>
          <div className="admin__nav-actions">
            <button
              type="button"
              data-testid="admin-lock"
              onClick={() => {
                lock();
                navigate('/');
              }}
            >
              Lock
            </button>
            <Link className="admin__back" to="/" data-testid="admin-back-to-games">
              ← Back to kids&apos; games
            </Link>
          </div>
        </nav>
        <main className="admin__main">
          <div className="admin__page">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
