import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BigButton, HomeButton, ProgressBar, Tile, Twinkle, pop, setSoundsEnabled } from '../../src/ui';
import Gallery from '../../src/ui/Gallery';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setSoundsEnabled(true);
});

describe('BigButton', () => {
  it('ignores presses within 400ms of the previous press', () => {
    vi.useFakeTimers();
    const onPress = vi.fn();
    render(<BigButton onPress={onPress} testId="play">Play</BigButton>);

    const button = screen.getByTestId('play');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(450);
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('renders a real button with icon before the label', () => {
    const onPress = vi.fn();
    render(
      <BigButton variant="quiet" icon="▶" onPress={onPress} testId="quiet">
        Maybe later
      </BigButton>,
    );
    const button = screen.getByTestId('quiet');
    expect(button.tagName).toBe('BUTTON');
    expect(button.textContent).toContain('Maybe later');
    expect(button.firstElementChild?.className).toContain('ui-icon');
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Tile', () => {
  it('is a button labelled with the game title', () => {
    render(<Tile title="Math Blaster" onPress={() => undefined} />);
    const tile = screen.getByRole('button', { name: 'Math Blaster' });
    expect(tile.textContent).toContain('Math Blaster');
  });

  it('announces itself to the pointer and to the keyboard', () => {
    const onPeek = vi.fn();
    const onPeekEnd = vi.fn();
    render(<Tile title="Blobby" onPress={() => undefined} onPeek={onPeek} onPeekEnd={onPeekEnd} testId="t" />);
    const tile = screen.getByTestId('t');
    fireEvent.pointerEnter(tile);
    expect(onPeek).toHaveBeenCalledTimes(1);
    fireEvent.focus(tile);
    expect(onPeek).toHaveBeenCalledTimes(2);
    fireEvent.pointerLeave(tile);
    expect(onPeekEnd).toHaveBeenCalledTimes(1);
  });

  it('uses a coloured placeholder with the first letter when there is no picture', () => {
    render(<Tile title="putt-putt" onPress={() => undefined} testId="tile" />);
    const ph = document.querySelector('.ui-tile__ph');
    expect(ph).toBeTruthy();
    expect(ph?.textContent).toBe('P');
    expect(ph?.className).toMatch(/ui-tile__ph--(sky|grass|berry|sun)/);
  });

  it('debounces mashing', () => {
    vi.useFakeTimers();
    const onPress = vi.fn();
    render(<Tile title="Blobby" onPress={onPress} testId="tile-mash" />);
    const tile = screen.getByTestId('tile-mash');
    fireEvent.click(tile);
    fireEvent.click(tile);
    fireEvent.click(tile);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Twinkle', () => {
  it.each(['happy', 'oops', 'sleepy'] as const)('renders the %s mood', (mood) => {
    render(<Twinkle mood={mood} />);
    const img = screen.getByRole('img', { name: 'Twinkle' });
    expect(img.getAttribute('data-mood')).toBe(mood);
  });

  it('defaults to happy at 160px', () => {
    render(<Twinkle bounce />);
    const img = screen.getByRole('img', { name: 'Twinkle' });
    expect(img.getAttribute('data-mood')).toBe('happy');
    expect(img.getAttribute('width')).toBe('160');
    expect(img.getAttribute('class')).toContain('ui-twinkle--bounce');
  });
});

describe('HomeButton', () => {
  it('is labelled Home', () => {
    render(<HomeButton onPress={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy();
  });
});

describe('ProgressBar', () => {
  it('exposes its value', () => {
    render(<ProgressBar value={0.35} />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('0.35');
  });

  it('is indeterminate (no value) when passed null', () => {
    render(<ProgressBar value={null} />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBeNull();
    expect(bar.className).toContain('ui-progress--indeterminate');
  });
});

describe('sounds', () => {
  it('never throws when the platform has no WebAudio', () => {
    expect(() => pop()).not.toThrow();
    setSoundsEnabled(false);
    expect(() => pop()).not.toThrow();
  });
});

describe('Gallery', () => {
  it('renders every component without throwing', () => {
    render(<Gallery />);
    expect(screen.getByTestId('ui-gallery')).toBeTruthy();
    expect(screen.getAllByRole('img', { name: 'Twinkle' })).toHaveLength(4);
    expect(screen.getByTestId('play-home')).toBeTruthy();
    expect(screen.getAllByRole('progressbar')).toHaveLength(2);
  });
});
