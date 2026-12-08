/**
 * Trouble — the only face a problem ever shows a child. No error codes, no
 * "failed", no OK/Cancel: Twinkle with a bandage, one big Home button, and the
 * same sentence spoken aloud so it is never a screen that must be read. The
 * real reason goes to db.logs for the parent's Diagnostics screen.
 */
import { useEffect, useRef } from 'react';
import { BigButton, HouseIcon, Twinkle, say } from '../ui';
import './child.css';

export interface TroubleProps {
  onHome: () => void;
}

export default function Trouble({ onHome }: TroubleProps) {
  const said = useRef(false);

  useEffect(() => {
    if (said.current) return;
    said.current = true;
    say('Uh-oh. This game needs a grown-up.');
  }, []);

  return (
    <div className="child-trouble" data-testid="trouble-screen">
      <Twinkle mood="oops" size={220} />
      <p className="child-trouble__text">Uh-oh! This game needs a grown-up.</p>
      <BigButton variant="primary" size="lg" icon={<HouseIcon />} testId="trouble-home" onPress={onHome} autoFocus>
        Home
      </BigButton>
    </div>
  );
}
