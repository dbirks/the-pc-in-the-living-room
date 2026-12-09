/**
 * The in-game pause overlay (docs/design.md): the Home button (or Esc, or 5
 * minutes of doing nothing) pauses the game, dims it, and asks with two labelled
 * actions instead of a yes/no question a child would have to map onto two
 * coloured rectangles (docs/research/design-review.md §3.1).
 * Left blue "Back to my games", right bigger green "Keep playing" with the game's
 * own cover picture; the right one takes focus, so Enter/Space always continues.
 */
import { BigButton, HouseIcon, Twinkle } from '../ui';
import './child.css';

export interface DoneOverlayProps {
  onHome: () => void;
  onKeepPlaying: () => void;
  /** The game's cover picture, shown inside "Keep playing" so it means "this game". */
  coverUrl?: string;
  /**
   * The game finished by itself (docs/adr/0029-game-ended.md): nothing is paused, so the
   * card says "All done!" and the green button reads "Play again" instead of asking to stop.
   */
  ended?: boolean;
}


export default function DoneOverlay({ onHome, onKeepPlaying, coverUrl, ended = false }: DoneOverlayProps) {
  return (
    <div className="child-done" data-testid="done-overlay">
      <div className="child-done__card">
        <Twinkle size={120} />
        <h2 className="child-done__question">{ended ? 'All done!' : 'Stop playing?'}</h2>
        <div className="child-done__row">
          <BigButton
            variant="primary"
            size="lg"
            icon={<HouseIcon />}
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
            {ended ? 'Play again' : 'Keep playing'}
          </BigButton>
        </div>
      </div>
    </div>
  );
}
