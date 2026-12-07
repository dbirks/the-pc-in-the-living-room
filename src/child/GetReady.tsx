/**
 * Get Ready — shown on /play/:gameId when the game has a saved spot.
 * Two picture cards: the big obvious one on the RIGHT ("Keep going", with the
 * snapshot of where the child left off) and a smaller, plain "Start over" on the
 * left. Right = continue matches the in-game overlay, so "the bright thing on the
 * right keeps the game going" is learned once (docs/research/design-review.md §2, §3.1).
 * Spoken aloud, because the child should never have to read a choice.
 */
import { useEffect, useRef } from 'react';
import type { GameRecord, SaveRecord } from '../lib/types';
import { HomeButton, Twinkle, pop, say, unlockAudio, useMashSafePress } from '../ui';
import './child.css';

export interface GetReadyProps {
  game: GameRecord;
  /** Newest save generation; "Keep going" restores it. */
  save: SaveRecord;
  /** Object URL of save.thumbPath when we could load it. */
  thumbUrl?: string;
  /** Round Home button, top-left — this screen is a way out too, not a gate. */
  onHome: () => void;
  onKeepGoing: () => void;
  onStartOver: () => void;
}

export default function GetReady({ game, save, thumbUrl, onHome, onKeepGoing, onStartOver }: GetReadyProps) {
  const press = useMashSafePress();
  const said = useRef(false);

  useEffect(() => {
    if (said.current) return;
    said.current = true;
    say('Keep going, or start over?');
  }, []);

  const tap = (fn: () => void) => () =>
    press(() => {
      unlockAudio(); // the tap that starts the game unlocks audio
      pop();
      fn();
    });

  return (
    <div className="child-ready" data-testid="get-ready">
      {/* Same round house, same place, same test id as the loading screen: every
          child screen must have a way out (docs/design.md principle 3). */}
      <HomeButton testId="loading-home" onPress={onHome} />
      <div className="child-ready__heading">
        <Twinkle size={96} />
        <p className="child-ready__title">{game.title}</p>
      </div>

      <div className="child-ready__cards">
        {/* Left, smaller, plain: the calm choice. The old save is kept as a backup. */}
        <button
          type="button"
          className="child-ready__card child-ready__card--plain"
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

        {/* Right, biggest thing on the screen: carry on where the picture shows. */}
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
