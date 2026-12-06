import './ui.css';

export interface ProgressBarProps {
  /** 0..1 while loading, or null for an indeterminate "something is happening" bar. */
  value: number | null;
  label?: string;
  className?: string;
}

/** Loading is never a frozen screen: the bar always has moving stripes. */
export function ProgressBar({ value, label, className }: ProgressBarProps) {
  const indeterminate = value === null;
  const clamped = indeterminate ? 0 : Math.max(0, Math.min(1, value));

  return (
    <div
      className={['ui-progress', indeterminate ? 'ui-progress--indeterminate' : '', className]
        .filter(Boolean)
        .join(' ')}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped * 100) / 100}
      aria-valuetext={indeterminate ? undefined : `${Math.round(clamped * 100)}%`}
      aria-label={label ?? 'Loading'}
      data-testid="ui-progress"
    >
      <span
        className="ui-progress__fill"
        style={indeterminate ? undefined : { width: `${clamped * 100}%` }}
      />
    </div>
  );
}
