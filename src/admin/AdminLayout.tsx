/**
 * Admin shell: sidebar + lock guard. Everything under /admin (except
 * /admin/login) renders inside here. The guard is re-checked on mount, on every
 * route change, whenever the window regains focus or becomes visible again, on
 * every user interaction and on a timer as a last resort
 * (docs/ARCHITECTURE.md "Routes", SEC-GATE-30S) — an open admin screen must not
 * stay live for 30 s after the window closes just because nothing happened to
 * trigger a check. Real user interaction extends the unlock window via auth.touch().
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { isUnlocked, lock, touch, unlockedForMs } from '../lib/auth';
import './admin.css';

/** Re-check the unlock window at least this often (ms), even with no activity at all. */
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

  // Cheap: one sessionStorage read against a clock. Called from every place a
  // change could have gone unnoticed — see the effects below.
  const check = useCallback(() => {
    if (!isUnlocked()) goToLogin();
  }, [goToLogin]);

  // Route change: deep-linking or clicking a nav link always re-asks (SEC-GATE-30S).
  useEffect(() => {
    check();
  }, [check, location.pathname]);

  useEffect(() => {
    if (!isUnlocked()) {
      goToLogin();
      return;
    }
    // The interval is a backstop; the real wake-up is a timer for exactly what is
    // left of the window, so an idle screen locks at the deadline instead of up to
    // GUARD_INTERVAL_MS after it.
    const timer = window.setInterval(check, GUARD_INTERVAL_MS);
    const untilExpiry = unlockedForMs();
    const deadline =
      untilExpiry > 0
        ? window.setTimeout(check, Math.max(1_000, Math.min(untilExpiry, GUARD_INTERVAL_MS)))
        : 0;
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') check();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      if (deadline !== 0) window.clearTimeout(deadline);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [check, goToLogin]);

  // Activity extends the session; touch() is a no-op while locked. The same events
  // re-check the deadline, so the first gesture after an expiry closes the screen.
  useEffect(() => {
    const handler = (): void => {
      touch();
      check();
    };
    window.addEventListener('pointerdown', handler, { capture: true });
    window.addEventListener('keydown', handler, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', handler, { capture: true });
      window.removeEventListener('keydown', handler, { capture: true });
    };
  }, [check]);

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
