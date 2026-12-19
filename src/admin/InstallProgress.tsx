/**
 * Installing / done (/admin/install/:gameId) — screen 03 of
 * design/handoff/README.md. One install row from Dexie, rendered live with
 * useLiveQuery; the pipeline itself is lib/installer.ts. This screen turns state +
 * file bytes into the four steps (1 Download · 2 Check files · 3 Set up ·
 * 4 On the shelf), says out loud when the source published no checksum
 * (SEC-INST-HASH), and offers Pause/Resume/Cancel.
 *
 * The numbers live in fixed-width tabular slots: the row updates many times a
 * second and the line must never reflow (design/handoff note 10 — the bar that
 * "jumped around" was the same problem in another place).
 *
 * Games go on the kids' shelf by default now (note 9), so the done card does not
 * ask for approval: it reports the shelf and offers to take the game back off it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { cancelInstall, pauseInstall, resumeInstall, unverifiedFilesOf } from '../lib/installer';
import * as opfs from '../lib/opfs';
import type { InstallRecord, InstallState } from '../lib/types';
import './admin.css';
import './install.css';

const STEP_LABELS = ['Download', 'Check files', 'Set up', 'On the shelf'] as const;

/** What the blue line says about each state, in the words the design uses. */
const STATE_LINE: Record<InstallState, string> = {
  downloading: 'Downloading…',
  verifying: 'Checking files…',
  building: 'Setting up…',
  paused: 'Paused',
  error: 'Needs a look',
  done: 'On the kids’ shelf',
};

/** Which step is active for a row; done = one past the last label index. */
function activeStep(row: InstallRecord): number {
  const filesDone = row.files.length > 0 && row.files.every((file) => file.done);
  switch (row.state) {
    case 'downloading':
      return 0;
    case 'verifying':
      return 1;
    case 'building':
      return 2;
    case 'done':
      return STEP_LABELS.length;
    case 'paused':
    case 'error':
      // The row keeps the last file progress; say where it stopped.
      return filesDone ? 1 : 0;
  }
}

function formatMB(bytes: number): string {
  if (bytes < 128 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bytesPerSecond: number): string {
  return `${formatMB(bytesPerSecond)}/s`;
}

/** Whole megabytes, for the "79 of 191 MB" line; KB for the small stuff. */
function formatChunk(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * "79 of 191 MB" — the design writes the unit once. Both sides are megabytes or
 * neither is, so the mixed case falls back to labelling each number.
 */
function formatPair(done: number, total: number): string {
  const mb = 1024 * 1024;
  if (done >= mb && total >= mb) return `${Math.round(done / mb)} of ${Math.round(total / mb)} MB`;
  return `${formatChunk(done)} of ${formatChunk(total)}`;
}

/** "about 2 min left" from a measured speed; never a number that could jitter. */
function formatLeft(bytesPerSecond: number, remainingBytes: number): string {
  if (bytesPerSecond <= 0) return '';
  const seconds = remainingBytes / bytesPerSecond;
  if (seconds < 90) return 'about 1 min left';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} h left`;
}

/** The tile from OPFS; a letter tile when it isn't there (yet). */
function Cover({ coverPath, title, big }: { coverPath?: string; title: string; big?: boolean }): ReactNode {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoked: string | null = null;
    let active = true;
    if (!coverPath) return;
    void opfs
      .fileUrl(coverPath)
      .then((value) => {
        if (!active) {
          URL.revokeObjectURL(value);
          return;
        }
        revoked = value;
        setUrl(value);
      })
      .catch(() => {
        /* no picture yet is normal: it lands with the download */
      });
    return () => {
      active = false;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [coverPath]);

  const initial = title.trim().charAt(0).toUpperCase() || '?';
  return (
    <span className={`inst__cover${big ? ' inst__cover--big' : ''}`} aria-hidden="true">
      {url === null ? <span className="inst__tile">{initial}</span> : <img className="inst__img" src={url} alt="" />}
    </span>
  );
}

export default function InstallProgress() {
  const { gameId = '' } = useParams<{ gameId: string }>();
  const navigate = useNavigate();
  const install = useLiveQuery(() => db.installs.get(gameId), [gameId], undefined);
  const game = useLiveQuery(() => db.games.get(gameId), [gameId], undefined);
  const [busy, setBusy] = useState(false);
  const [showFiles, setShowFiles] = useState(false);

  const title = game?.title ?? gameId;
  const totalBytes = install?.files.reduce((sum, file) => sum + file.size, 0) ?? 0;
  const doneBytes = install?.files.reduce((sum, file) => sum + file.bytesDone, 0) ?? 0;
  // Files whose bytes we hashed ourselves because the source published nothing
  // (installer.ts records the flag); the parent has a right to see that.
  const unverifiedCount = unverifiedFilesOf(install).length;
  const state: InstallState | undefined = install?.state;
  const updatedAt = install?.updatedAt;
  const running = state === 'downloading' || state === 'verifying' || state === 'building';
  const done = state === 'done' || (install === undefined && game?.status === 'ready');

  // Speed over a short window of (time, bytesDone) samples taken on updates.
  const samples = useRef<Array<{ at: number; bytes: number }>>([]);
  const [speed, setSpeed] = useState<number | null>(null);
  useEffect(() => {
    if (!running) return;
    const now = Date.now();
    const points = samples.current;
    points.push({ at: now, bytes: doneBytes });
    while (points.length > 30) points.shift();
    const oldest = points[0];
    const elapsed = now - oldest.at;
    if (elapsed < 1500) return;
    const value = Math.max(0, ((doneBytes - oldest.bytes) / elapsed) * 1000);
    // Deferred so the state update is not synchronous inside the effect.
    const timer = window.setTimeout(() => setSpeed(value), 0);
    return () => window.clearTimeout(timer);
  }, [running, state, updatedAt, doneBytes]);

  const withBusy = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const cancel = (): void => {
    if (!window.confirm(`Cancel installing "${title}"? Files downloaded so far are removed.`)) return;
    void withBusy(async () => {
      await cancelInstall(gameId);
      navigate('/admin/add');
    });
  };

  const setApproved = async (approved: boolean): Promise<void> => {
    await db.games.update(gameId, { approved });
  };

  if (install === undefined && game === undefined) {
    return (
      <section className="admin__section inst" data-testid="admin-install">
        <div className="inst__card inst__card--quiet">
          <h1 className="inst__title">Nothing is being installed here</h1>
          <p className="inst__note">This game has no install to show.</p>
          <Link className="inst__btn" data-testid="install-back-library" to="/admin/library">
            Back to library
          </Link>
        </div>
      </section>
    );
  }

  const step = install === undefined ? STEP_LABELS.length : activeStep(install);
  const percent = totalBytes > 0 ? Math.min(100, Math.round((doneBytes / totalBytes) * 100)) : step >= 3 ? 100 : 0;
  const left = running && speed !== null && speed > 0 ? formatLeft(speed, Math.max(0, totalBytes - doneBytes)) : '';

  return (
    <section className="admin__section inst" data-testid="admin-install">
      {done ? (
        <div className="inst__card inst__card--done" data-testid="install-done">
          <Cover coverPath={game?.coverPath} title={title} big />
          <h1 className="inst__ready">Ready!</h1>
          {game === undefined ? (
            <p className="inst__shelf-line">The game is installed.</p>
          ) : (
            <>
              <p className="inst__shelf-line" data-testid="install-shelf-line">
                {title} {game.approved ? 'is on the kids’ shelf.' : 'is not on the kids’ shelf.'}
              </p>
              <div className="inst__row">
                <Link className="inst__btn inst__btn--primary" data-testid="test-play-link" to={`/play/${gameId}`}>
                  ▶ Test play
                </Link>
                <Link className="inst__btn" data-testid="install-back-library" to="/admin/library">
                  Back to library
                </Link>
              </div>
              <p className="inst__off">
                {game.approved ? 'Not for the kids yet?' : 'Ready for the kids?'}{' '}
                <button
                  type="button"
                  role="switch"
                  aria-checked={game.approved === true}
                  className="inst__off-btn"
                  data-testid="install-approved"
                  onClick={() => void setApproved(game.approved !== true)}
                >
                  {game.approved ? 'Take it off the shelf' : 'Put it on the kids’ shelf'}
                </button>
              </p>
            </>
          )}
          {unverifiedCount > 0 ? (
            <p className="inst__unverified" data-testid="install-unverified">
              {unverifiedCount} file(s) had no published checksum — downloaded size was checked
            </p>
          ) : null}
        </div>
      ) : (
        <div className="inst__card">
          <div className="inst__top">
            <Cover coverPath={game?.coverPath} title={title} />
            <div className="inst__head">
              <h1 className="inst__title">{title}</h1>
              <p className="inst__state" data-testid="install-state-line">
                {state === undefined ? 'Not started' : STATE_LINE[state]}
              </p>
              {state === 'building' && install?.buildLabel ? (
                <p className="inst__sub" data-testid="install-build-label">
                  {install.buildLabel.charAt(0).toUpperCase() + install.buildLabel.slice(1)}
                </p>
              ) : null}
            </div>
          </div>

          <div className="inst__progress">
            <div
              className="inst__bar"
              role="progressbar"
              aria-label="Install progress"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="inst__bar-fill" style={{ width: `${percent}%` }} />
            </div>
            <p className="inst__line">
              <span className="inst__slot inst__slot--pct">{percent}%</span>
              <span className="inst__dot" aria-hidden="true">
                ·
              </span>
              <span className="inst__slot inst__slot--bytes">{formatPair(doneBytes, totalBytes)}</span>
              <span className="inst__slot inst__slot--eta">{left}</span>
            </p>
            <ol className="inst__steps" data-testid="install-steps">
              {STEP_LABELS.map((label, index) => (
                <li
                  key={label}
                  className={`inst__step${
                    index < step ? ' inst__step--done' : index === step ? ' inst__step--active' : ''
                  }`}
                >
                  <span className="inst__step-bar" aria-hidden="true" />
                  <span>
                    {index + 1} {label}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="inst__row inst__row--actions">
            {running ? (
              <button
                type="button"
                className="inst__btn"
                data-testid="install-pause"
                disabled={busy}
                onClick={() => void withBusy(() => pauseInstall(gameId))}
              >
                Pause
              </button>
            ) : null}
            {state === 'paused' || state === 'error' ? (
              <button
                type="button"
                className="inst__btn inst__btn--primary"
                data-testid="install-resume"
                disabled={busy}
                onClick={() => void withBusy(() => resumeInstall(gameId))}
              >
                {state === 'error' ? 'Try again' : 'Resume'}
              </button>
            ) : null}
            <button
              type="button"
              className="inst__btn inst__btn--danger"
              data-testid="install-cancel"
              disabled={busy}
              onClick={cancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="inst__details"
              aria-expanded={showFiles}
              aria-controls="install-files"
              data-testid="install-details"
              onClick={() => setShowFiles((was) => !was)}
            >
              Details: {install?.files.length ?? 0} {(install?.files.length ?? 0) === 1 ? 'file' : 'files'}{' '}
              <span aria-hidden="true">{showFiles ? '▾' : '▸'}</span>
            </button>
          </div>

          {/* Collapsed, but always in the DOM: the file rows are the honest answer
              to "what is taking so long", and the tests read them. */}
          <div className="inst__details-box" id="install-files" data-testid="install-files" hidden={!showFiles}>
            <p className="inst__state-raw">
              State: <span data-testid="install-state">{state ?? 'none'}</span>
              {' · '}Speed:{' '}
              <span data-testid="install-speed">
                {speed !== null && running ? formatSpeed(speed) : 'not measuring yet'}
              </span>
            </p>
            {(install?.files.length ?? 0) === 0 ? <p className="inst__note">No files listed yet.</p> : null}
            {install?.files.map((file) => {
              const filePercent = file.size > 0 ? Math.min(100, Math.round((file.bytesDone / file.size) * 100)) : 0;
              return (
                <div className="inst__file" key={file.name}>
                  <span className="inst__file-name">{file.name}</span>
                  <span className="inst__file-bar" aria-hidden="true">
                    <span className="inst__file-fill" style={{ width: `${filePercent}%` }} />
                  </span>
                  <span className="inst__file-num">
                    {formatMB(file.bytesDone)} / {formatMB(file.size)}
                  </span>
                </div>
              );
            })}
          </div>

          {unverifiedCount > 0 ? (
            <p className="inst__unverified" data-testid="install-unverified">
              {unverifiedCount} file(s) had no published checksum — downloaded size was checked
            </p>
          ) : null}

          {install?.state === 'error' ? (
            <p className="inst__error" data-testid="install-error">
              {install.error ?? 'The install failed.'}
            </p>
          ) : null}

          <p className="inst__note inst__note--sand">
            You can leave this page or close the window. It keeps going, shows in the side menu, and picks up where it
            stopped next time.
          </p>
        </div>
      )}
    </section>
  );
}
