import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import './ui.css';
import { pop } from './sounds';

/** Presses closer together than this are ignored (design rule: "safe to mash"). */
export const PRESS_DEBOUNCE_MS = 400;

/**
 * Runs `fn` at most once per PRESS_DEBOUNCE_MS. Timer-based (not Date.now) so
 * it behaves predictably under test fake timers. Cleans up on unmount.
 */
export function useMashSafePress(): (fn: () => void) => void {
  const locked = useRef(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      locked.current = false;
      timer.current = null;
    },
    [],
  );

  return useCallback((fn: () => void) => {
    if (locked.current) return;
    locked.current = true;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      locked.current = false;
      timer.current = null;
    }, PRESS_DEBOUNCE_MS);
    fn();
  }, []);
}

export type BigButtonVariant = 'go' | 'primary' | 'quiet';
export type BigButtonSize = 'lg' | 'xl';

export interface BigButtonProps {
  variant?: BigButtonVariant;
  size?: BigButtonSize;
  icon?: ReactNode;
  children: ReactNode;
  onPress: () => void;
  testId?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  className?: string;
}

/** The one big bright button a child should be pressing. */
export function BigButton({
  variant = 'go',
  size = 'lg',
  icon,
  children,
  onPress,
  testId,
  autoFocus,
  disabled = false,
  className,
}: BigButtonProps) {
  const press = useMashSafePress();
  const classes = ['ui-bigbutton', `ui-bigbutton--${variant}`, `ui-bigbutton--${size}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={classes}
      data-testid={testId}
      autoFocus={autoFocus}
      disabled={disabled}
      onClick={() => press(() => {
        pop();
        onPress();
      })}
    >
      {icon ? <span className="ui-icon" aria-hidden="true">{icon}</span> : null}
      <span className="ui-bigbutton__label">{children}</span>
    </button>
  );
}
