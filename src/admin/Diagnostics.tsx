/**
 * Diagnostics (/admin/diagnostics) — screen 08 of design/handoff/README.md.
 *
 * The one screen where technical words are allowed to exist (handoff "Copy").
 * Four things, in the order a parent needs them: a plain-words checklist that
 * answers "can this computer run the games?", the two test games that check each
 * engine (note 1 — they are recipes too, and they keep the Add games test ids so
 * the e2e suite installs them the same way), the recent log with an
 * All / Problems only switch, and **Copy report** for everything above.
 *
 * App version reads "Living Room PC 0.0.1", from package.json.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { readLogs } from '../lib/log';
import { estimate } from '../lib/opfs';
import { recipes } from '../catalog/recipes';
import type { Recipe } from '../catalog/types';
import { startInstall } from '../lib/installer';
import { version as APP_VERSION } from '../../package.json';
import type { GameRecord, LogRecord, LogLevel } from '../lib/types';
import './admin.css';
import './diagnostics.css';

/** Log rows shown at once (and copied into the report). */
const LOG_LIMIT = 100;

export interface Facts {
  appVersion: string;
  mode: string;
  userAgent: string;
  platform: string;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  opfs: boolean;
  persistentStorage: boolean;
  usage?: number;
  quota?: number;
  persisted?: boolean;
}

async function collectFacts(): Promise<Facts> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  let usage: number | undefined;
  let quota: number | undefined;
  let persisted: boolean | undefined;
  try {
    const est = await estimate();
    usage = est.usage;
    quota = est.quota;
    persisted = est.persisted;
  } catch {
    /* reported as unknown below */
  }
  if (persisted === undefined && typeof storage?.persisted === 'function') {
    // Row 31: Chrome's `estimate()` has no `persisted` member at all, so this page
    // said "persisted: unknown" while Storage said "Not protected" — the same
    // question, two answers. Ask the one API that answers it, the way Storage does.
    try {
      persisted = await storage.persisted();
    } catch {
      /* still unknown */
    }
  }
  return {
    appVersion: APP_VERSION,
    mode: import.meta.env.MODE,
    userAgent: typeof navigator === 'undefined' ? 'unknown' : navigator.userAgent,
    platform: typeof navigator === 'undefined' ? 'unknown' : navigator.platform,
    crossOriginIsolated: typeof crossOriginIsolated === 'boolean' ? crossOriginIsolated : false,
    sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
    opfs: typeof storage?.getDirectory === 'function',
    persistentStorage: typeof storage?.persist === 'function',
    ...(usage === undefined ? {} : { usage }),
    ...(quota === undefined ? {} : { quota }),
    ...(persisted === undefined ? {} : { persisted }),
  };
}

function yesNo(value: boolean): string {
  return value ? 'yes' : 'no';
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return 'unknown';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * "Chromium 158 on Linux" for the line under the checklist. A UA string is a
 * lie-precise inventory of every engine the browser pretends to be, so the first
 * name that matches wins and anything unrecognised stays as the raw platform.
 */
export function describeBrowser(userAgent: string, platform: string): string {
  const pick = (name: string, pattern: RegExp): string | null => {
    const match = pattern.exec(userAgent);
    return match?.[1] ? `${name} ${match[1].split('.')[0]}` : null;
  };
  const browser =
    pick('Edg', /Edg\/([\d.]+)/) ??
    pick('Chrome', /Chrome\/([\d.]+)/) ??
    pick('Chromium', /Chromium\/([\d.]+)/) ??
    pick('Firefox', /Firefox\/([\d.]+)/) ??
    pick('Safari', /Version\/([\d.]+).*Safari\//);
  const os = /Windows/.test(userAgent)
    ? 'Windows'
    : /Android/.test(userAgent)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(userAgent)
        ? 'iOS'
        : /Mac OS X/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : platform || 'unknown';
  return browser === null ? `unknown browser on ${os}` : `${browser} on ${os}`;
}

/** One line of the plain-words checklist. */
interface Check {
  id: string;
  label: string;
  note: string;
  ok: boolean | null;
  /** True = a warning rather than a failure when not ok (nothing is broken, it is just not done). */
  warnOnly?: boolean;
  to?: string;
}

function checksFor(facts: Facts | null): Check[] {
  const engines = facts === null ? null : facts.crossOriginIsolated && facts.sharedArrayBuffer;
  const files = facts === null ? null : facts.opfs;
  const protectedGames = facts === null ? null : facts.persisted === true;
  return [
    {
      id: 'engines',
      label: 'Game engines can start',
      note:
        facts === null
          ? 'checking…'
          : engines
            ? 'cross-origin isolated · SharedArrayBuffer'
            : !facts.crossOriginIsolated && !facts.sharedArrayBuffer
              ? 'this browser is not cross-origin isolated, so SharedArrayBuffer is off'
              : !facts.crossOriginIsolated
                ? 'this browser is not cross-origin isolated'
                : 'SharedArrayBuffer is off in this browser',
      ok: engines,
    },
    {
      id: 'files',
      label: 'Game files can be stored',
      note: facts === null ? 'checking…' : facts.opfs ? 'private file storage (OPFS)' : 'OPFS is not available in this browser',
      ok: files,
    },
    {
      id: 'protected',
      label: 'Games protected from clean-up',
      note:
        facts === null
          ? 'checking…'
          : facts.persisted === true
            ? 'yes · the browser will keep them'
            : 'not yet · see Storage',
      ok: protectedGames,
      warnOnly: true,
      to: '/admin/storage',
    },
  ];
}

/** The words on a log row's level pill; "warn" is a heads-up, not a problem. */
export const LEVEL_WORD: Record<LogLevel, string> = { info: 'Info', warn: 'Heads-up', error: 'Problem' };

/** "Today 4:12 PM" / "Yesterday 6:40 PM" / "Sun 6 Dec, 10:02 AM". */
function formatWhen(ms: number, now: Date = new Date()): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= dayStart) return `Today ${time}`;
  if (ms >= dayStart - 86_400_000) return `Yesterday ${time}`;
  const parts = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('weekday')} ${value('day')} ${value('month')} ${time}`;
}

function reportText(facts: Facts, logs: LogRecord[], titleOf: (gameId?: string) => string): string {
  const lines = [
    `Living Room PC ${facts.appVersion} (${facts.mode})`,
    `userAgent: ${facts.userAgent}`,
    `platform: ${facts.platform}`,
    `crossOriginIsolated: ${yesNo(facts.crossOriginIsolated)}`,
    `SharedArrayBuffer: ${yesNo(facts.sharedArrayBuffer)}`,
    `OPFS: ${yesNo(facts.opfs)}`,
    `navigator.storage.persist: ${yesNo(facts.persistentStorage)}`,
    `storage: ${formatBytes(facts.usage)} used${facts.quota === undefined ? '' : ` of ${formatBytes(facts.quota)}`}${
      facts.persisted === undefined ? '' : `, persisted: ${yesNo(facts.persisted)}`
    }`,
    '',
    ...logs.map(
      (log) =>
        `${new Date(log.at).toISOString()} [${log.level}]${log.gameId ? ` ${titleOf(log.gameId)}` : ''} ${log.message}` +
        (log.detail === undefined ? '' : ` :: ${JSON.stringify(log.detail)}`),
    ),
  ];
  return lines.join('\n');
}

/** Which engine a test recipe checks, in the words the card uses. */
const ENGINE_WORD: Record<Recipe['runtime'], string> = {
  jsdos: 'DOSBox check',
  scummvm: 'ScummVM check',
  v86: 'v86 check',
};

/** KB for the 1 KB fixture, MB with one decimal for the 1.2 MB demo. */
function recipeSize(recipe: Recipe): string {
  const bytes = recipe.sources.reduce((sum, source) => sum + source.size, 0);
  if (bytes < 128 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Diagnostics() {
  const navigate = useNavigate();
  const [facts, setFacts] = useState<Facts | null>(null);
  const [copied, setCopied] = useState(false);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const logs = useLiveQuery(() => readLogs({ limit: LOG_LIMIT }), [], undefined);
  const games = useLiveQuery(() => db.games.toArray(), [], undefined);

  const refresh = useCallback(async () => {
    setFacts(await collectFacts());
    setCopied(false);
  }, []);

  useEffect(() => {
    // Async IIFE: see the note in Storage.tsx about react-hooks/set-state-in-effect.
    void (async () => {
      await refresh();
    })();
  }, [refresh]);

  const titleOf = useCallback(
    (gameId?: string): string => {
      if (gameId === undefined) return '';
      const game = games?.find((row: GameRecord) => row.id === gameId);
      return game === undefined ? `· ${gameId}` : `· ${game.title}`;
    },
    [games],
  );

  const rows: LogRecord[] = useMemo(() => {
    const all = logs ?? [];
    return problemsOnly ? all.filter((log) => log.level !== 'info') : all;
  }, [logs, problemsOnly]);

  const testRecipes = useMemo(() => recipes.filter((recipe) => recipe.testOnly === true), []);

  const install = async (recipe: Recipe): Promise<void> => {
    setInstallError(null);
    try {
      const gameId = await startInstall(recipe);
      navigate(`/admin/install/${gameId}`);
    } catch (err) {
      setInstallError(`Could not start the test install: ${String(err)}`);
    }
  };

  return (
    <section className="admin__section dia" data-testid="admin-diagnostics">
      <header className="pa-page-head dia-head">
        <div className="dia-head-text">
          <h1 className="pa-page-title">Diagnostics</h1>
          <p className="pa-page-lede">Kids never see this. If a game misbehaves, copy the report and send it to us.</p>
        </div>
        <button
          type="button"
          className="pa-btn"
          data-testid="diagnostics-copy"
          onClick={() => {
            if (facts === null) return;
            const text = reportText(facts, logs ?? [], titleOf);
            void navigator.clipboard?.writeText(text).then(
              () => setCopied(true),
              () => window.prompt('Copy the report:', text),
            );
          }}
        >
          {copied ? 'Copied' : 'Copy report'}
        </button>
      </header>

      {installError !== null ? (
        <p className="dia-error" role="alert">
          {installError}
        </p>
      ) : null}

      <div className="dia-cols">
        <section className="pa-card dia-card" data-testid="diagnostics-facts">
          <h2 className="dia-h2">Can this computer run the games?</h2>
          <ul className="dia-checks">
            {checksFor(facts).map((check) => (
              <li className="dia-check" key={check.id} data-testid={`diagnostics-check-${check.id}`}>
                <span
                  className={`dia-mark${check.ok === true ? ' dia-mark--ok' : check.ok === false ? (check.warnOnly ? ' dia-mark--warn' : ' dia-mark--bad') : ' dia-mark--wait'}`}
                  aria-hidden="true"
                >
                  {check.ok === true ? '✓' : check.ok === false ? (check.warnOnly ? '!' : '×') : '…'}
                </span>
                <span className="dia-check-text">
                  {check.label}
                  <span className="dia-check-note">
                    {check.to && check.ok !== true ? (
                      <Link className="dia-link" to={check.to}>
                        {check.note}
                      </Link>
                    ) : (
                      check.note
                    )}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <p className="dia-version" data-testid="diagnostics-version">
            Living Room PC {facts === null ? '…' : facts.appVersion} ·{' '}
            {facts === null ? 'checking…' : describeBrowser(facts.userAgent, facts.platform)}
          </p>
        </section>

        <section className="pa-card dia-card" data-testid="diagnostics-tests">
          <h2 className="dia-h2">Test games</h2>
          <p className="dia-tests-lede">
            Tiny games that check the two game engines work here. They never go on the kids’ shelf.
          </p>
          {testRecipes.map((recipe) => {
            const row = games?.find((game: GameRecord) => game.id === recipe.id);
            return (
              <div className="dia-test" key={recipe.id} data-testid={`add-recommended-${recipe.id}`}>
                <span className="dia-test-text">
                  {recipe.title}
                  <span className="dia-test-note">
                    {ENGINE_WORD[recipe.runtime] ?? recipe.runtime} · {recipeSize(recipe)}
                  </span>
                </span>
                {row?.status === 'ready' ? (
                  <button
                    type="button"
                    className="pa-btn pa-btn--secondary dia-test-btn"
                    data-testid={`add-recommended-install-${recipe.id}`}
                    onClick={() => navigate(`/play/${row.id}`)}
                  >
                    ▶ Test play
                  </button>
                ) : row !== undefined ? (
                  <Link
                    className="pa-btn pa-btn--secondary dia-test-btn"
                    data-testid={`add-recommended-install-${recipe.id}`}
                    to={`/admin/install/${row.id}`}
                  >
                    {row.status === 'broken' ? 'Needs a look' : 'Installing…'}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="pa-btn pa-btn--secondary dia-test-btn"
                    data-testid={`add-recommended-install-${recipe.id}`}
                    onClick={() => void install(recipe)}
                  >
                    Install
                  </button>
                )}
              </div>
            );
          })}
        </section>
      </div>

      <section className="pa-card dia-logs" data-testid="diagnostics-logs">
        <div className="dia-logs-head">
          <h2 className="dia-h2">What happened lately</h2>
          <div className="dia-filter" role="group" aria-label="Which entries to show">
            <button
              type="button"
              className={`dia-pill${problemsOnly ? '' : ' dia-pill--on'}`}
              aria-pressed={!problemsOnly}
              data-testid="diagnostics-filter-all"
              onClick={() => setProblemsOnly(false)}
            >
              All
            </button>
            <button
              type="button"
              className={`dia-pill${problemsOnly ? ' dia-pill--on' : ''}`}
              aria-pressed={problemsOnly}
              data-testid="diagnostics-filter-problems"
              onClick={() => setProblemsOnly(true)}
            >
              Problems only
            </button>
          </div>
        </div>

        {logs === undefined ? <p className="dia-sub">Loading…</p> : null}
        {logs !== undefined && rows.length === 0 ? (
          <p className="dia-sub" data-testid="diagnostics-no-logs">
            {problemsOnly && logs.length > 0 ? 'Nothing has gone wrong lately.' : 'Nothing logged yet.'}
          </p>
        ) : null}

        {rows.map((log) => (
          <div className="dia-log" key={log.id ?? `${log.at}-${log.message}`} data-testid={`diagnostics-log-${String(log.id)}`}>
            <span className={`dia-lvl dia-lvl--${log.level}`}>{LEVEL_WORD[log.level]}</span>
            <span className="dia-log-when">{formatWhen(log.at)}</span>
            <span className="dia-log-msg">
              {log.message} <span className="dia-log-game">{titleOf(log.gameId)}</span>
            </span>
            <details className="dia-detail">
              <summary>Details</summary>
              <pre>
                {log.detail === undefined
                  ? new Date(log.at).toISOString()
                  : `${new Date(log.at).toISOString()}\n${
                      // A string detail (an error and its stack) reads as lines, not as one JSON string full of \n.
                      typeof log.detail === 'string' ? log.detail : JSON.stringify(log.detail, null, 2)
                    }`}
              </pre>
            </details>
          </div>
        ))}
      </section>
    </section>
  );
}