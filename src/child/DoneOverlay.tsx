/**
 * The in-game pause overlay (docs/design.md): the Home button (or Esc, or 5
 * minutes of doing nothing) pauses the game, dims it, and asks with two labelled
 * actions instead of a yes/no question a child would have to map onto two
 * coloured rectangles (docs/research/design-review.md §3.1).
 * Left blue "Back to my games", right bigger green "Keep playing" with the game's
 * own cover picture; the right one takes focus, so Enter/Space always continues.
 * Spoken when it opens.
 */
import { useEffect, useRef } from 'react';
import { BigButton, Twinkle, say } from '../ui';
import './child.css';

export interface DoneOverlayProps {
  onHome: () => void;
  onKeepPlaying: () => void;
  /** The game's cover picture, shown inside "Keep playing" so it means "this game". */
  coverUrl?: string;
}

const HOUSE_ICON = (
  <svg viewBox="0 0 24 24" width="1em" height="1em" focusable="false" aria-hidden="true">
    <path
      d="M12 3.4 3.4 11.2h17.2L12 3.4Z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <rect x="5.6" y="11.2" width="12.8" height="9.4" rx="1.4" fill="currentColor" />
    <path d="M9.7 20.6v-4.6a2.3 2.3 0 0 1 4.6 0v4.6Z" fill="rgba(255,255,255,.9)" />
  </svg>
);

export default function DoneOverlay({ onHome, onKeepPlaying, coverUrl }: DoneOverlayProps) {
  const said = useRef(false);

  useEffect(() => {
    if (said.current) return;
    said.current = true;
    say('Keep playing, or back to your games?');
  }, []);

  return (
    <div className="child-done" data-testid="done-overlay">
      <div className="child-done__card">
        <Twinkle size={120} />
        <h2 className="child-done__question">Stop playing?</h2>
        <div className="child-done__row">
          <BigButton
            variant="primary"
            size="lg"
            icon={HOUSE_ICON}
            testId="done-home"
            onPress={onHome}
          >
            Back to my games
          </BigButton>
          <BigButton
            variant="go"
            size="xl"
            icon={
              <>
                <span aria-hidden="true">▶</span>
                {coverUrl ? (
                  <img className="child-done__thumb" src={coverUrl} alt="" draggable={false} />
                ) : null}
              </>
            }
            testId="done-keep-playing"
            autoFocus
            onPress={onKeepPlaying}
          >
            Keep playing
          </BigButton>
        </div>
      </div>
    </div>
  );
}
