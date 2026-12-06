/**
 * Get Ready — shown on /play/:gameId when the game has a saved spot.
 * Two picture cards, one obviously bigger: green "Keep going" with the snapshot
 * of where the child left off, calmer blue "Start over". Nothing else.
 */
import type { GameRecord, SaveRecord } from '../lib/types';
import { Twinkle, pop, unlockAudio, useMashSafePress } from '../ui';
import './child.css';

export interface GetReadyProps {
  game: GameRecord;
  /** Newest save generation; "Keep going" restores it. */
  save: SaveRecord;
  /** Object URL of save.thumbPath when we could load it. */
  thumbUrl?: string;
  onKeepGoing: () => void;
  onStartOver: () => void;
}

export default function GetReady({ game, save, thumbUrl, onKeepGoing, onStartOver }: GetReadyProps) {
  const press = useMashSafePress();

  const tap = (fn: () => void) => () =>
    press(() => {
      unlockAudio(); // the tap that starts the game unlocks audio
      pop();
      fn();
    });

  return (
    <div className="child-ready" data-testid="get-ready">
      <div className="child-ready__heading">
        <Twinkle size={96} />
        <p className="child-ready__title">{game.title}</p>
      </div>

      <div className="child-ready__cards">
        <button
          type="button"
          className="child-ready__card child-ready__card--go"
          data-testid="ready-keep-going"
          onClick={tap(onKeepGoing)}
        >
          <span className="child-ready__pic">
            {thumbUrl ? (
              <img className="child-ready__img" src={thumbUrl} alt="" draggable={false} />
            ) : (
              <span className="child-ready__ph" aria-hidden="true">
                ▶
              </span>
            )}
          </span>
          <span className="child-ready__label">Keep going</span>
          <span className="child-ready__when">{whenText(save.createdAt)}</span>
        </button>

        <button
          type="button"
          className="child-ready__card child-ready__card--primary"
          data-testid="ready-start-over"
          onClick={tap(onStartOver)}
        >
          <span className="child-ready__pic">
            <span className="child-ready__ph" aria-hidden="true">
              ↻
            </span>
          </span>
          <span className="child-ready__label">Start over</span>
        </button>
      </div>
    </div>
  );
}

/** Friendly "where you left off" line; never a raw timestamp a child must read. */
function whenText(createdAt: number): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) return 'Last time';
  const then = new Date(createdAt);
  const today = new Date();
  const sameDay =
    then.getFullYear() === today.getFullYear() &&
    then.getMonth() === today.getMonth() &&
    then.getDate() === today.getDate();
  const dayStart = new Date(today);
  dayStart.setHours(0, 0, 0, 0);
  const yesterday = dayStart.getTime() - 24 * 60 * 60 * 1000;
  if (sameDay) return 'Last time';
  if (createdAt >= yesterday) return 'Yesterday';
  return 'A while ago';
}
