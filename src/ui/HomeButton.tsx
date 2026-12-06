import './ui.css';
import { useMashSafePress } from './BigButton';
import { pop } from './sounds';

export interface HomeButtonProps {
  onPress: () => void;
  testId?: string;
}

/** Always the same place, always one tap from the game: top-left round house. */
export function HomeButton({ onPress, testId = 'play-home' }: HomeButtonProps) {
  const press = useMashSafePress();

  return (
    <button
      type="button"
      className="ui-homebutton"
      data-testid={testId}
      aria-label="Home"
      onClick={() => press(() => {
        pop();
        onPress();
      })}
    >
      <svg className="ui-homebutton__icon" viewBox="0 0 24 24" width="46" height="46" focusable="false" aria-hidden="true">
        <path
          d="M12 3.4 3.4 11.2h17.2L12 3.4Z"
          fill="var(--primary)"
          stroke="var(--primary)"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <rect x="5.6" y="11.2" width="12.8" height="9.4" rx="1.4" fill="var(--primary)" />
        <path d="M9.7 20.6v-4.6a2.3 2.3 0 0 1 4.6 0v4.6Z" fill="#fff" />
      </svg>
    </button>
  );
}
