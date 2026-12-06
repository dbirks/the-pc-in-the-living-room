import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useNavigate } from 'react-router';
import {
  BigButton,
  HomeButton,
  ProgressBar,
  Tile,
  Twinkle,
  cancelSpeech,
  initSpeech,
  isSpeechEnabled,
  pop,
  say,
  setSpeechEnabled,
  setSoundsEnabled,
  useCancelSpeechOnRouteChange,
} from '../../src/ui';
import { __resetSpeechForTests, SPEECH_PITCH, SPEECH_RATE } from '../../src/ui/speech';
import { db, getSetting } from '../../src/lib/db';
import Gallery from '../../src/ui/Gallery';

/** What the platform was asked to say (jsdom has no speechSynthesis at all). */
interface Spoken {
  text: string;
  voice: unknown;
  lang: string;
  rate: number;
  pitch: number;
}

function installSpeech(overrides: { voices?: { lang: string; name: string; localService: boolean }[] } = {}) {
  const spoken: Spoken[] = [];
  const state = { cancels: 0, voices: overrides.voices ?? [{ lang: 'en-US', name: 'Aria', localService: true }] };
  class Utterance {
    text: string;
    voice: unknown = null;
    lang = 'en-US';
    rate = 1;
    pitch = 1;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  const api = {
    speak: (u: Utterance): void => {
      spoken.push(u);
      api.speaking = true;
    },
    cancel: (): void => {
      state.cancels += 1;
      api.speaking = false;
    },
    getVoices: () => state.voices,
    speaking: false,
    pending: false,
    addEventListener: (): void => undefined,
  };
  Object.defineProperty(window, 'speechSynthesis', { value: api, configurable: true, writable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    value: Utterance,
    configurable: true,
    writable: true,
  });
  return { spoken, state };
}

function uninstallSpeech(): void {
  Object.defineProperty(window, 'speechSynthesis', {
    value: undefined,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    value: undefined,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  uninstallSpeech();
  __resetSpeechForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setSoundsEnabled(true);
  uninstallSpeech();
  __resetSpeechForTests();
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

describe('speech', () => {
  it('is a silent no-op when the platform has no speech synthesis', () => {
    uninstallSpeech();
    expect(() => say('Hello')).not.toThrow();
  });

  it('speaks English at the friendly rate and pitch', () => {
    const { spoken } = installSpeech();
    say('Math Blaster');
    expect(spoken.map((u) => u.text)).toEqual(['Math Blaster']);
    expect(spoken[0].rate).toBe(SPEECH_RATE);
    expect(spoken[0].pitch).toBe(SPEECH_PITCH);
    expect((spoken[0].voice as { lang: string }).lang).toBe('en-US');
  });

  it('prefers an English voice but never gives up when there is none', () => {
    const { spoken } = installSpeech({
      voices: [
        { lang: 'de-DE', name: 'Hedda', localService: true },
        { lang: 'en-GB', name: 'Sonia', localService: true },
      ],
    });
    say('Putt-Putt');
    expect((spoken[0].voice as { name: string }).name).toBe('Sonia');

    const empty = installSpeech({ voices: [{ lang: 'de-DE', name: 'Hedda', localService: true }] });
    __resetSpeechForTests();
    say('Hey');
    expect(empty.spoken[0].voice).toBeNull(); // falls back to lang='en-US'
    expect(empty.spoken[0].lang).toBe('en-US');
  });

  it('never uses a remote (online) voice', () => {
    const remoteOnly = installSpeech({ voices: [{ lang: 'en-US', name: 'Google US English', localService: false }] });
    __resetSpeechForTests();
    say('Hey');
    expect(remoteOnly.spoken).toHaveLength(0);

    const mixed = installSpeech({
      voices: [
        { lang: 'en-US', name: 'Google US English', localService: false },
        { lang: 'en-GB', name: 'espeak', localService: true },
      ],
    });
    __resetSpeechForTests();
    say('Hey');
    expect((mixed.spoken[0].voice as { name: string }).name).toBe('espeak');
  });

  it('never has two utterances in flight', () => {
    const { spoken, state } = installSpeech();
    say('one');
    say('two', { interrupt: false }); // dropped, not queued
    expect(spoken.map((u) => u.text)).toEqual(['one']);

    say('three'); // interrupt: cut the first short
    expect(state.cancels).toBe(1);
    expect(spoken.map((u) => u.text)).toEqual(['one', 'three']);
  });

  it('ignores blank lines and cancels on demand', () => {
    const { spoken, state } = installSpeech();
    say('   ');
    expect(spoken).toHaveLength(0);
    say('hello');
    cancelSpeech();
    expect(state.cancels).toBe(1);
  });

  it('is switched off by a grown-up, remembered, and re-read at app start', async () => {
    installSpeech();
    setSpeechEnabled(false);
    expect(isSpeechEnabled()).toBe(false);
    say('nothing');
    await waitFor(async () => expect(await getSetting('speech')).toBe(false));

    await initSpeech(); // a fresh Shelf mount reads the stored switch
    expect(isSpeechEnabled()).toBe(false);

    setSpeechEnabled(true);
    expect(isSpeechEnabled()).toBe(true);
    await initSpeech();
    expect(isSpeechEnabled()).toBe(true);
    expect(await getSetting('speech')).toBe(true);
  });

  it('defaults to on when nothing is stored', async () => {
    installSpeech();
    await db.settings.delete('speech');
    expect(await getSetting('speech')).toBeUndefined();
    await initSpeech();
    expect(isSpeechEnabled()).toBe(true);
  });

  it('cuts a line short when the route changes', () => {
    const { state } = installSpeech();

    function Gate() {
      useCancelSpeechOnRouteChange();
      const navigate = useNavigate();
      return (
        <button type="button" data-testid="leave" onClick={() => navigate('/b')}>
          leave
        </button>
      );
    }
    function Layout() {
      useCancelSpeechOnRouteChange();
      return <Outlet />;
    }

    render(
      <MemoryRouter initialEntries={['/a']}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/a" element={<Gate />} />
            <Route path="/b" element={<div data-testid="b" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('leave'));
    expect(screen.getByTestId('b')).toBeTruthy();
    expect(state.cancels).toBeGreaterThan(0);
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
