import './ui.css';
import { useMashSafePress } from './BigButton';
import { pop } from './sounds';

const PLACEHOLDERS = ['sky', 'grass', 'berry', 'sun'] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];

/** Stable "random" colour for a title, so a tile always looks the same. */
function placeholderFor(title: string): { variant: Placeholder; letter: string } {
  const letter = (title.trim().charAt(0) || '?').toUpperCase();
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return { variant: PLACEHOLDERS[hash % PLACEHOLDERS.length], letter };
}

export interface TileProps {
  title: string;
  imageUrl?: string;
  onPress: () => void;
  testId?: string;
  badge?: 'play';
  className?: string;
  /** The pointer entered or the tile took keyboard focus: say the name (debounced by the caller). */
  onPeek?: () => void;
  /** The pointer left / focus went away: cancel a pending peek. */
  onPeekEnd?: () => void;
  /** Extra attribute for tests + the idle nudge ("on" while the tile is being pointed at). */
  nudged?: boolean;
}

/** A game on the shelf: big picture, short name, green play badge. */
export function Tile({
  title,
  imageUrl,
  onPress,
  testId,
  badge = 'play',
  className,
  onPeek,
  onPeekEnd,
  nudged = false,
}: TileProps) {
  const press = useMashSafePress();
  const placeholder = placeholderFor(title);

  return (
    <button
      type="button"
      className={['ui-tile', className].filter(Boolean).join(' ')}
      data-testid={testId}
      data-nudged={nudged ? 'on' : undefined}
      aria-label={title}
      onPointerEnter={onPeek}
      onPointerLeave={onPeekEnd}
      onFocus={onPeek}
      onBlur={onPeekEnd}
      onClick={() => press(() => {
        pop();
        onPress();
      })}
    >
      <span className="ui-tile__pic">
        {imageUrl ? (
          <img className="ui-tile__img" src={imageUrl} alt="" draggable={false} />
        ) : (
          <span className={`ui-tile__ph ui-tile__ph--${placeholder.variant}`} aria-hidden="true">
            {placeholder.letter}
          </span>
        )}
        {badge === 'play' ? (
          <span className="ui-tile__badge" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="34" height="34" focusable="false">
              <path d="M8.5 5.8 19 12 8.5 18.2Z" fill="#fff" />
            </svg>
          </span>
        ) : null}
      </span>
      <span className="ui-tile__title">
        <span className="ui-tile__title-text">{title}</span>
      </span>
    </button>
  );
}
