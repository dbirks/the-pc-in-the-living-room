import './ui.css';

export type TwinkleMood = 'happy' | 'oops' | 'sleepy';

export interface TwinkleProps {
  mood?: TwinkleMood;
  size?: number;
  bounce?: boolean;
  /** The idle nudge: a small shake, so a child who is not reading looks up. */
  wiggle?: boolean;
  className?: string;
}

const OUTER = 45;
const INNER = 24;

function starPoints(): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? OUTER : INNER;
    const angle = ((-90 + i * 36) * Math.PI) / 180;
    pts.push(`${(50 + r * Math.cos(angle)).toFixed(2)} ${(50 + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

const STAR_POINTS = starPoints();

/** Twinkle — our star. happy = default, oops = needs a grown-up, sleepy = empty shelf. */
export function Twinkle({ mood = 'happy', size = 160, bounce = false, wiggle = false, className }: TwinkleProps) {
  const classes = ['ui-twinkle', bounce ? 'ui-twinkle--bounce' : '', wiggle ? 'ui-twinkle--wiggle' : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      className={classes}
      data-mood={mood}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-label="Twinkle"
      focusable="false"
    >
      <polygon className="ui-twinkle__star" points={STAR_POINTS} />

      {mood === 'sleepy' ? (
        <g className="ui-twinkle__eyes-closed">
          <path d="M33 43 Q40 50 47 43" />
          <path d="M53 43 Q60 50 67 43" />
        </g>
      ) : (
        <g className="ui-twinkle__eyes">
          <ellipse cx="40" cy="42" rx="4" ry="5.6" />
          <ellipse cx="60" cy="42" rx="4" ry="5.6" />
        </g>
      )}

      {mood === 'oops' ? (
        <>
          <circle className="ui-twinkle__mouth-o" cx="50" cy="62" r="5.5" />
          {/* bandage wrapped round the upper-left point (fitted to the arm width) */}
          <g transform="translate(22 40.9) rotate(108)">
            <rect className="ui-twinkle__bandage" x="-9" y="-5" width="18" height="10" rx="2.5" />
            <rect className="ui-twinkle__bandage-pad" x="-4" y="-5" width="8" height="10" />
          </g>
        </>
      ) : (
        <path className="ui-twinkle__smile" d={mood === 'sleepy' ? 'M41 60 Q50 66 59 60' : 'M36 56 Q50 70 64 56'} />
      )}
    </svg>
  );
}
