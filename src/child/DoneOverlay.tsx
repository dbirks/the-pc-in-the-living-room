/**
 * "All done?" overlay (docs/design.md): pauses the game, dims it, and offers two
 * huge choices far apart so an accidental tap cannot end the game by mistake.
 * "Keep playing" is focused by default, so Enter/Space always continues the game.
 */
import { BigButton, Twinkle } from '../ui';
import './child.css';

export interface DoneOverlayProps {
  onHome: () => void;
  onKeepPlaying: () => void;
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

export default function DoneOverlay({ onHome, onKeepPlaying }: DoneOverlayProps) {
  return (
    <div className="child-done" data-testid="done-overlay">
      <div className="child-done__card">
        <Twinkle size={120} />
        <h2 className="child-done__question">All done?</h2>
        <div className="child-done__row">
          <BigButton
            variant="primary"
            size="xl"
            icon={HOUSE_ICON}
            testId="done-home"
            onPress={onHome}
          >
            Home
          </BigButton>
          <BigButton
            variant="go"
            size="xl"
            icon={<span aria-hidden="true">▶</span>}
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
