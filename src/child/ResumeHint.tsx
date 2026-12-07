/**
 * ResumeHint — the "My saved game" button (docs/design.md "Playing").
 *
 * Why it exists: `docs/adr/0010` measured that a Humongous game only loads a
 * save through its *own* panel, and that panel is reached with `L` — a key a
 * 7-year-old neither knows nor reads about. The save files are already back on
 * the machine after "Keep going"; this button is the one picture that gets the
 * child to the slot grid, whose entries are pictures too.
 *
 * So it is deliberately the opposite of an instruction:
 *  * one button, floating bottom-centre over the game picture, clear of the
 *    Home corner (principle 3: Home is untouchable),
 *  * an ORIGINAL pictogram (folder + star + "back" arrow — no game IP, our own
 *    shapes like Twinkle),
 *  * it says its one line out loud when it arrives (principle 8),
 *  * it nudges once (600 ms pulse) and then sits still, and it removes itself
 *    after a minute, on Home, or the first time the child plays on.
 *
 * The parent (PlayScreen) decides *whether* it appears and removes it after the
 * first tap; this component only draws it and hands the tap over once, so the
 * mash rule (principle 5) has one owner.
 */
import { useEffect, useRef } from 'react';
import { pop, say, useMashSafePress } from '../ui';
import './child.css';

/** The only words on the button; the picture carries the meaning. */
export const RESUME_HINT_LABEL = 'My saved game';

/** Spoken once, when the button appears (principle 8). */
export const RESUME_HINT_LINE = 'Tap the star to go back to your saved game!';

export interface ResumeHintProps {
  /** Called at most once, however many times the child taps (PlayScreen guards). */
  onPress: () => void;
}

export default function ResumeHint({ onPress }: ResumeHintProps) {
  const press = useMashSafePress();
  const said = useRef(false);

  useEffect(() => {
    if (said.current) return;
    said.current = true;
    say(RESUME_HINT_LINE);
  }, []);

  return (
    <button
      type="button"
      className="child-resumehint"
      data-testid="resume-hint"
      onClick={() => press(() => {
        pop(); // tap feedback (principle 6); the game's own panel does the talking after this
        onPress();
      })}
    >
      {/* Original pictogram: a rounded folder with our star on it and a curved
          arrow pointing back into it. Drawn here, in our own shapes — no game
          art, no engine logo (docs/design.md, "no game IP in the UI"). */}
      <svg
        className="child-resumehint__pic"
        viewBox="0 0 48 48"
        width="56"
        height="56"
        focusable="false"
        aria-hidden="true"
      >
        <path
          d="M4.5 14a4.5 4.5 0 0 1 4.5-4.5h8.2a3 3 0 0 1 2.5 1.35l2.2 2.95h14.6a4.5 4.5 0 0 1 4.5 4.5v16.8a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1-4.5-4.5z"
          className="child-resumehint__folder"
        />
        <polygon className="child-resumehint__star" points={STAR_POINTS} />
        <path
          d="M40.5 5.5c-6.6 0.4-11.1 3.4-13.4 8.4"
          className="child-resumehint__arrow"
        />
        <polygon className="child-resumehint__arrow" points="23.2 17.4 31.6 15.1 27.4 8.2" />
      </svg>
      <span className="child-resumehint__label">{RESUME_HINT_LABEL}</span>
    </button>
  );
}

/** A five-point star, centred on the folder's front (same math as Twinkle's). */
function starPoints(cx = 21.5, cy = 28.5, outer = 7.5, inner = 3.2): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = ((-90 + i * 36) * Math.PI) / 180;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return points.join(' ');
}

const STAR_POINTS = starPoints();
