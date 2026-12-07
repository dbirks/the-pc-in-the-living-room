/**
 * Install progress (/admin/install/:gameId): one install row from Dexie,
 * rendered live with useLiveQuery (docs/ARCHITECTURE.md "Install pipeline").
 * The install itself runs in lib/installer.ts; this screen only reads the row,
 * converts state + file bytes into the four steps from design.md
 * (Download · Check files · Set up · Ready), says out loud when the source
 * published no checksum (SEC-INST-HASH), and offers Pause/Resume/Cancel.
 * Speed is measured here from bytesDone deltas between row updates.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { cancelInstall, pauseInstall, resumeInstall, unverifiedFilesOf } from '../lib/installer';
import type { InstallRecord, InstallState } from '../lib/types';
import './admin.css';
import './add.css';

const STEP_LABELS = ['Download', 'Check files', 'Set up', 'Ready'] as const;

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

export default function InstallProgress() {
  const { gameId = '' } = useParams<{ gameId: string }>();
  const navigate = useNavigate();
  const install = useLiveQuery(() => db.installs.get(gameId), [gameId], undefined);
  const game = useLiveQuery(() => db.games.get(gameId), [gameId], undefined);
  const [busy, setBusy] = useState(false);

  const totalBytes = install?.files.reduce((sum, file) => sum + file.size, 0) ?? 0;
  const doneBytes = install?.files.reduce((sum, file) => sum + file.bytesDone, 0) ?? 0;
  // Files whose bytes we hashed ourselves because the source published nothing
  // (installer.ts records the flag); the parent has a right to see that.
  const unverifiedCount = unverifiedFilesOf(install).length;
  const state: InstallState | undefined = install?.state;
  const updatedAt = install?.updatedAt;
  const running = state === 'downloading' || state === 'verifying' || state === 'building';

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
    const title = game?.title ?? gameId;
    if (!window.confirm(`Cancel installing "${title}"? Files downloaded so far are removed.`)) return;
    void withBusy(async () => {
      await cancelInstall(gameId);
      navigate('/admin/add');
    });
  };

  const setApproved = async (approved: boolean): Promise<void> => {
    await db.games.update(gameId, { approved });
  };

  const header = (
    <>
      <h1 className="admin__h1">Install progress</h1>
      <p className="admin__lede">
        {game?.title ?? gameId}{' '}
        {install !== undefined ? (
          <span className="add__state" data-testid="install-state">
            {install.state}
          </span>
        ) : (
          <span className="add__state" data-testid="install-state">
            none
          </span>
        )}
      </p>
    </>
  );

  if (install === undefined && game === undefined) {
    return (
      <section className="admin__section" data-testid="admin-install">
        {header}
        <p className="admin__lede">No install is running for this game.</p>
        <Link className="admin__button admin__link-button" to="/admin/library">
          Back to library
        </Link>
      </section>
    );
  }

  const step = install === undefined ? STEP_LABELS.length : activeStep(install);
  const percent = totalBytes > 0 ? Math.min(100, Math.round((doneBytes / totalBytes) * 100)) : step >= 3 ? 100 : 0;

  return (
    <section className="admin__section" data-testid="admin-install">
      {header}

      <ol className="add__steps" data-testid="install-steps">
        {STEP_LABELS.map((label, index) => {
          const cls =
            index < step
              ? 'add__step add__step--done'
              : index === step
                ? 'add__step add__step--active'
                : 'add__step';
          return (
            <li key={label} className={cls}>
              <span className="add__step-mark" aria-hidden="true">
                {index < step ? '✓' : index === step ? '●' : ''}
              </span>
              {label}
            </li>
          );
        })}
      </ol>

      {install !== undefined && install.files.length > 0 && state !== 'done' ? (
        <>
          <div className="add__progress-overall">
            <div className="admin__bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className="admin__bar-fill" style={{ width: `${percent}%` }} />
            </div>
            <span className="admin__num">{percent}%</span>
            <span className="admin__sub" data-testid="install-speed">
              {speed !== null && running ? formatSpeed(speed) : ''}
            </span>
          </div>
          <div data-testid="install-files">
            {install.files.map((file) => {
              const filePercent = file.size > 0 ? Math.min(100, Math.round((file.bytesDone / file.size) * 100)) : 0;
              return (
                <div className="add__file" key={file.name}>
                  <span className="add__file-name">{file.name}</span>
                  <span className="admin__bar">
                    <span className="admin__bar-fill" style={{ width: `${filePercent}%`, display: 'block' }} />
                  </span>
                  <span className="add__file-num">
                    {formatMB(file.bytesDone)} / {formatMB(file.size)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      {unverifiedCount > 0 ? (
        <p className="add__unverified" data-testid="install-unverified">
          {unverifiedCount} file(s) had no published checksum — downloaded size was checked
        </p>
      ) : null}

      {install?.state === 'error' ? (
        <p className="admin__error" data-testid="install-error">
          {install.error ?? 'The install failed.'}{' '}
          <button
            type="button"
            className="admin__button admin__button--sm"
            data-testid="install-resume"
            disabled={busy}
            onClick={() => void withBusy(() => resumeInstall(gameId))}
          >
            Try again
          </button>
        </p>
      ) : null}

      {install !== undefined && state !== 'done' ? (
        <div className="admin__actions" style={{ marginTop: 24 }}>
          {running ? (
            <button
              type="button"
              className="admin__button"
              data-testid="install-pause"
              disabled={busy}
              onClick={() => void withBusy(() => pauseInstall(gameId))}
            >
              Pause
            </button>
          ) : null}
          {state === 'paused' ? (
            <button
              type="button"
              className="admin__button admin__button--primary"
              data-testid="install-resume"
              disabled={busy}
              onClick={() => void withBusy(() => resumeInstall(gameId))}
            >
              Resume
            </button>
          ) : null}
          <button
            type="button"
            className="admin__button admin__button--danger"
            data-testid="install-cancel"
            disabled={busy}
            onClick={cancel}
          >
            Cancel
          </button>
        </div>
      ) : null}

      {install?.state === 'done' || (install === undefined && game?.status === 'ready') ? (
        <div className="add__done-card" data-testid="install-done">
          <p className="add__done-title">Ready!</p>
          {game !== undefined ? (
            <>
              {/*
                Row 28: this used to be a small unchecked checkbox in the corner of
                the card, and an install that ended in "Ready!" left the child's shelf
                empty because nobody pressed it. Approval stays an explicit parent
                step (deliberately NOT on by default — the review's suggested "default
                it on" is the one thing design.md says no to: a parent approves a game
                for their own child, per game, knowingly). What changed is the size of
                the yes: it is now the biggest thing in the card, and pressing it answers
                in words the card already uses ("On the kids' shelf").
              */}
              <div className="add__approve" data-testid="install-approve-row">
                <button
                  type="button"
                  role="switch"
                  aria-checked={game.approved === true}
                  className={`add__approve-btn${game.approved ? ' add__approve-btn--on' : ''}`}
                  data-testid="install-approved"
                  onClick={() => void setApproved(game.approved !== true)}
                >
                  {game.approved ? '✓ On the kids’ shelf' : 'Show to kids'}
                </button>
                {game.approved ? (
                  <button
                    type="button"
                    className="admin__button admin__button--sm add__approve-hide"
                    data-testid="install-approved-hide"
                    onClick={() => void setApproved(false)}
                  >
                    Hide
                  </button>
                ) : null}
                <p className="add__approve-hint">
                  {game.approved
                    ? 'The game is on the shelf. Hide takes it off again.'
                    : 'Until you press this, the child’s shelf stays empty.'}
                </p>
              </div>
              <div className="admin__actions">
                <Link className="admin__button admin__button--primary admin__link-button" data-testid="test-play-link" to={`/play/${gameId}`}>
                  Test play
                </Link>
                <Link className="admin__button admin__link-button" data-testid="install-back-library" to="/admin/library">
                  Back to library
                </Link>
              </div>
            </>
          ) : (
            <Link className="admin__button admin__link-button" to="/admin/library">
              Back to library
            </Link>
          )}
        </div>
      ) : null}
    </section>
  );
}
