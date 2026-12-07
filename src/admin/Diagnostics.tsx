/**
 * Diagnostics (/admin/diagnostics): the one screen where technical detail is
 * allowed to exist. Everything a parent would read back to us over the phone:
 * app version, browser, the capabilities the emulators need, and the last 100
 * log lines from db.logs (full list: docs/ARCHITECTURE.md "Data").
 */
import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { readLogs } from '../lib/log';
import { estimate } from '../lib/opfs';
import { version as APP_VERSION } from '../../package.json';
import type { LogRecord } from '../lib/types';
import './admin.css';

/** Log rows shown at once. */
const LOG_LIMIT = 100;

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return 'unknown';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function yesNo(value: boolean): string {
  return value ? 'yes' : 'no';
}

interface Facts {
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

function reportText(facts: Facts, logs: LogRecord[]): string {
  const lines = [
    `Retro Learning ${facts.appVersion} (${facts.mode})`,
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
        `${new Date(log.at).toISOString()} [${log.level}]${log.gameId ? ` ${log.gameId}` : ''} ${log.message}` +
        (log.detail === undefined ? '' : ` :: ${JSON.stringify(log.detail)}`),
    ),
  ];
  return lines.join('\n');
}

export default function Diagnostics() {
  const [facts, setFacts] = useState<Facts | null>(null);
  const [copied, setCopied] = useState(false);
  const logs = useLiveQuery(() => readLogs({ limit: LOG_LIMIT }), [], undefined);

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

  const rows: LogRecord[] = logs ?? [];

  return (
    <section className="admin__section" data-testid="admin-diagnostics">
      <h1 className="admin__h1">Diagnostics</h1>
      <p className="admin__lede">Nothing here is shown to the child. If a game misbehaves, copy this report for us.</p>

      <dl className="admin__kv" data-testid="diagnostics-facts">
        <dt>App version</dt>
        <dd>{facts === null ? '…' : `${facts.appVersion} (${facts.mode})`}</dd>
        <dt>Browser</dt>
        <dd className="admin__wrap">{facts?.userAgent ?? '…'}</dd>
        <dt>Cross-origin isolated</dt>
        <dd>{facts === null ? '…' : yesNo(facts.crossOriginIsolated)}</dd>
        <dt>SharedArrayBuffer</dt>
        <dd>{facts === null ? '…' : yesNo(facts.sharedArrayBuffer)}</dd>
        <dt>OPFS available</dt>
        <dd>{facts === null ? '…' : yesNo(facts.opfs)}</dd>
        <dt>Storage</dt>
        <dd>
          {facts === null
            ? '…'
            : `${formatBytes(facts.usage)} used${facts.quota === undefined ? '' : ` of ${formatBytes(facts.quota)}`} · persisted: ${
                facts.persisted === undefined ? 'unknown' : yesNo(facts.persisted)
              }`}
        </dd>
      </dl>

      <div className="admin__toolbar">
        <button
          type="button"
          className="admin__button admin__button--primary"
          data-testid="diagnostics-copy"
          onClick={() => {
            if (facts === null) return;
            const text = reportText(facts, rows);
            void navigator.clipboard?.writeText(text).then(
              () => setCopied(true),
              () => window.prompt('Copy the report:', text),
            );
          }}
        >
          {copied ? 'Copied' : 'Copy report'}
        </button>
        <button type="button" className="admin__button" data-testid="diagnostics-refresh" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>

      <h2 className="admin__h2">Last {LOG_LIMIT} log entries</h2>
      {rows.length === 0 ? <p className="admin__sub" data-testid="diagnostics-no-logs">Nothing logged yet.</p> : null}
      {rows.length > 0 ? (
        <table className="admin__table admin__logs">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Level</th>
              <th scope="col">Game</th>
              <th scope="col">Message</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((log) => (
              <tr key={log.id ?? `${log.at}-${log.message}`} data-testid={`diagnostics-log-${String(log.id)}`}>
                <td className="admin__num">{new Date(log.at).toLocaleString()}</td>
                <td className={`admin__log-level admin__log-level--${log.level}`}>{log.level}</td>
                <td className="admin__sub">{log.gameId ?? '—'}</td>
                <td>{log.message}</td>
                <td>
                  {log.detail === undefined ? (
                    '—'
                  ) : (
                    <details>
                      <summary>show</summary>
                      <pre>{JSON.stringify(log.detail, null, 2)}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
