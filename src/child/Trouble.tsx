/**
 * Trouble — the only face a problem ever shows a child. No error codes, no
 * "failed", no OK/Cancel: Twinkle with a bandage, one big Home button. The real
 * reason goes to db.logs for the parent's Diagnostics screen.
 */
import { BigButton, Twinkle } from '../ui';
import './child.css';

export interface TroubleProps {
  onHome: () => void;
}

export default function Trouble({ onHome }: TroubleProps) {
  return (
    <div className="child-trouble" data-testid="trouble-screen">
      <Twinkle mood="oops" size={220} />
      <p className="child-trouble__text">Uh-oh! This game needs a grown-up.</p>
      <BigButton variant="primary" size="lg" testId="trouble-home" onPress={onHome} autoFocus>
        Home
      </BigButton>
    </div>
  );
}
