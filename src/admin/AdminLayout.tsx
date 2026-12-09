/**
 * Admin shell: the 240px side menu (design/handoff/README.md "Side menu"), the
 * install tray and the lock guard. Everything under /admin (except
 * /admin/login) renders inside here. The guard is re-checked on mount, on every
 * route change, whenever the window regains focus or becomes visible again, on
 * every user interaction and on a timer as a last resort
 * (docs/ARCHITECTURE.md "Routes", SEC-GATE-30S) — an open admin screen must not
 * stay live for 30 s after the window closes just because nothing happened to
 * trigger a check. Real user interaction extends the unlock window via auth.touch().
 *
 * The install tray is read-only on purpose: it renders `db.installs` rows that
 * are not done and links to their install page. Starting and resuming installs
 * belongs to lib/installer.ts (`resumeInterruptedInstalls()` at app start) and to
 * the buttons on the install screen — never to the menu.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { isUnlocked, lock, touch, unlockedForMs } from '../lib/auth';
import { db } from '../lib/db';
import type { InstallRecord, InstallState } from '../lib/types';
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
] as const;

/** One-line state word for a tray card (handoff: "Downloading · 41%"). */
const TRAY_STATE_WORD: Record<InstallState, string> = {
  downloading: 'Downloading',
  verifying: 'Checking files',
  building: 'Setting up',
  done: 'Ready',
  paused: 'Paused',
  error: 'Needs a look',
};

/** Small 20px stroke icons, currentColor — shapes from canvas/Main.dc.html. */
function NavIcon({ name }: { name: string }): ReactNode {
  const common = {
    className: 'pa-nav__icon',
    width: 20,
    height: 20,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false as const,
  };
  switch (name) {
    case 'library':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="7" height="7" rx="2" />
          <rect x="14" y="4" width="7" height="7" rx="2" />
          <rect x="3" y="14" width="7" height="7" rx="2" />
          <rect x="14" y="14" width="7" height="7" rx="2" />
        </svg>
      );
    case 'add':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v8M8 12h8" />
        </svg>
      );
    case 'saves':
      return (
        <svg {...common}>
          <path d="M4 5h12l4 4v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
          <path d="M8 5v5h7V5M8 20v-6h8v6" />
        </svg>
      );
    case 'storage':
      return (
        <svg {...common}>
          <ellipse cx="12" cy="6" rx="8" ry="3" />
          <path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
        </svg>
      );
    case 'diagnostics':
      return (
        <svg {...common}>
          <path d="M3 12h4l3-7 4 14 3-7h4" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
        </svg>
      );
  }
}

/** The brand star from the canvas (fill sun, outline darker gold). */
function BrandStar(): ReactNode {
  return (
    <svg className="pa-nav__star" width="34" height="34" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"
        fill="var(--pa-sun)"
        stroke="var(--pa-sun-line)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LockIcon(): ReactNode {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

interface TrayEntry {
  gameId: string;
  title: string;
  state: InstallState;
  percent: number;
}

/** One card per unfinished install. Read-only: it never touches lib/installer.ts. */
function InstallTray({ hideGameId }: { hideGameId: string | null }): ReactNode {
  const entries = useLiveQuery(
    async (): Promise<TrayEntry[]> => {
      const rows = (await db.installs.toArray()).filter(
        (row: InstallRecord) => row.state !== 'done' && row.gameId !== hideGameId,
      );
      const games = await db.games.bulkGet(rows.map((row) => row.gameId));
      return rows.map((row, index): TrayEntry => {
        const size = row.files.reduce((sum, file) => sum + file.size, 0);
        const done = row.files.reduce((sum, file) => sum + file.bytesDone, 0);
        return {
          gameId: row.gameId,
          title: games[index]?.title ?? row.recipe?.title ?? row.gameId,
          state: row.state,
          percent: size > 0 ? Math.min(100, Math.round((done / size) * 100)) : 0,
        };
      });
    },
    [hideGameId],
    undefined,
  );

  if (entries === undefined || entries.length === 0) return null;

  return (
    <div className="pa-tray" data-testid="install-tray">
      {entries.map((entry) => (
        <Link
          key={entry.gameId}
          className="pa-tray__card"
          data-testid={`install-tray-${entry.gameId}`}
          to={`/admin/install/${entry.gameId}`}
        >
          <span className="pa-tray__kind">Installing</span>
          <span className="pa-tray__title">{entry.title}</span>
          <span
            className="pa-tray__bar"
            role="progressbar"
            aria-valuenow={entry.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Installing ${entry.title}`}
          >
            <span className="pa-tray__fill" style={{ width: `${entry.percent}%` }} />
          </span>
          <span className="pa-tray__line">
            {entry.state === 'error'
              ? TRAY_STATE_WORD.error
              : `${TRAY_STATE_WORD[entry.state]} · ${entry.percent}%`}
          </span>
        </Link>
      ))}
    </div>
  );
}

/** `/admin/install/<id>` when the route is one, else null. */
function installRouteGameId(pathname: string): string | null {
  const match = /^\/admin\/install\/([^/]+)\/?$/.exec(pathname);
  return match === null ? null : decodeURIComponent(match[1]);
}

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
      <div className="pa-shell">
        <nav className="pa-nav" aria-label="Grown-up area">
          <div className="pa-nav__brand">
            <BrandStar />
            <span>
              <span className="pa-nav__name">Living Room PC</span>
              <span className="pa-nav__who">
                <br />
                Grown-ups
              </span>
            </span>
          </div>
          <div className="pa-nav__links">
            {NAV.map((item) => (
              <NavLink
                key={item.section}
                className="pa-nav__link"
                data-testid={`admin-nav-${item.section}`}
                to={item.to}
              >
                <NavIcon name={item.section} />
                {item.label}
              </NavLink>
            ))}
          </div>
          <InstallTray hideGameId={installRouteGameId(location.pathname)} />
          <div className="pa-nav__footer">
            <button
              type="button"
              className="pa-btn pa-btn--secondary pa-nav__lock"
              data-testid="admin-lock"
              onClick={() => {
                lock();
                navigate('/');
              }}
            >
              <LockIcon />
              Lock
            </button>
            <Link className="pa-nav__back" to="/" data-testid="admin-back-to-games">
              ← Back to kids&apos; games
            </Link>
          </div>
        </nav>
        <main className="pa-main">
          <div className="pa-page">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
