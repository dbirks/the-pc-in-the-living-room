/**
 * Speech for the child screens: every child-facing sentence has an audio
 * equivalent (docs/design.md Principle 8; docs/research/design-review.md §3.4).
 *
 * Rules from the review that this file enforces:
 *  - speech, not text-to-speech-as-instructions: it never asks the child to read.
 *  - interruptible, and at most one utterance in flight — a child who runs the
 *    pointer over six tiles hears six voices, which is noise, so we cancel the
 *    previous line instead of queueing it.
 *  - switchable off by a grown-up; the switch is persisted in settings['speech']
 *    (default on) and read once at app start via initSpeech().
 *
 * API docs relied on:
 *   https://developer.mozilla.org/en-US/docs/Web/API/Window/speechSynthesis
 *   https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis/speak
 *   https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { getSetting, setSetting } from '../lib/db';

/** settings key holding the on/off switch. */
export const SPEECH_SETTING_KEY = 'speech';
/** Slightly slower than default, slightly higher pitch: friendly, not drowsy. */
export const SPEECH_RATE = 0.95;
export const SPEECH_PITCH = 1.1;

let enabled = true;
let voice: SpeechSynthesisVoice | null = null;
let voiceListenerAdded = false;
let initialised = false;
/** The utterance we last handed to the platform (null once it finished). */
let active: SpeechSynthesisUtterance | null = null;

function speechApi(): SpeechSynthesis | undefined {
  if (typeof window === 'undefined') return undefined;
  const api = window.speechSynthesis;
  if (!api || typeof api.speak !== 'function' || typeof api.cancel !== 'function') return undefined;
  return api;
}

function utteranceCtor(): typeof SpeechSynthesisUtterance | undefined {
  if (typeof window === 'undefined' || typeof SpeechSynthesisUtterance !== 'function') return undefined;
  return SpeechSynthesisUtterance;
}

function englishScore(candidate: SpeechSynthesisVoice): number {
  const lang = (candidate.lang ?? '').toLowerCase().replace('_', '-');
  if (!lang.startsWith('en')) return -1;
  // Privacy: a voice with localService === false (e.g. Chrome's "Google US English") sends the text to a
  // server. The parent page promises nothing leaves this computer, so remote voices are never used.
  if (candidate.localService === false) return -1;
  let score = 0;
  if (lang === 'en-us' || lang === 'en-gb') score += 4;
  else if (lang.startsWith('en-us') || lang.startsWith('en-gb')) score += 3;
  else score += 2;
  return score;
}

/** Cache the best English voice the platform offers (getVoices() can start empty). */
function refreshVoices(api: SpeechSynthesis): void {
  let voices: SpeechSynthesisVoice[]
  try {
    voices = api.getVoices() ?? [];
  } catch {
    return;
  }
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = 0;
  for (const candidate of voices) {
    const score = englishScore(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (best !== null) voice = best;
}

function watchVoices(api: SpeechSynthesis): void {
  if (voiceListenerAdded) return;
  voiceListenerAdded = true;
  try {
    // Chrome populates the list asynchronously; keep the cache warm.
    api.addEventListener?.('voiceschanged', () => refreshVoices(api));
  } catch {
    // platform without the event: we fall back to lang-only utterances
  }
}

export interface SayOptions {
  /** True (default): cut the current line short. False: drop the new line if something is talking. */
  interrupt?: boolean;
}

/**
 * Speak `text`. No-ops when speech is unavailable or switched off. Never more
 * than one utterance is in flight: with `interrupt` the current line is
 * cancelled first, without it the new line is dropped.
 */
export function say(text: string, options: SayOptions = {}): void {
  const interrupt = options.interrupt ?? true;
  const api = speechApi();
  const Ctor = utteranceCtor();
  if (!enabled || api === undefined || Ctor === undefined) return;
  if (typeof text !== 'string' || text.trim() === '') return;

  const busy = active !== null || api.speaking === true || api.pending === true;
  if (busy) {
    if (!interrupt) return;
    try {
      api.cancel();
    } catch {
      // ignore: the platform refused to cancel, speak anyway
    }
  }

  refreshVoices(api);
  watchVoices(api);

  const utterance = new Ctor(text);
  if (voice !== null) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  } else {
    // No local English voice. Letting the platform pick is only safe when it lists no remote voice
    // (it could otherwise choose an online one); in that case stay silent.
    let voices: SpeechSynthesisVoice[];
    try {
      voices = api.getVoices() ?? [];
    } catch {
      voices = [];
    }
    if (voices.some((v) => v.localService === false)) return;
    utterance.lang = 'en-US'; // let the platform pick an English default
  }
  utterance.rate = SPEECH_RATE;
  utterance.pitch = SPEECH_PITCH;
  const done = (): void => {
    if (active === utterance) active = null;
  };
  utterance.onend = done;
  utterance.onerror = done;

  active = utterance;
  try {
    api.speak(utterance);
  } catch {
    active = null; // never let speech break a screen
  }
}

/** Stop whatever is being said (called on route change and by the parent switch). */
export function cancelSpeech(): void {
  active = null;
  const api = speechApi();
  if (api === undefined) return;
  try {
    api.cancel();
  } catch {
    // nothing was talking
  }
}

/**
 * Read settings['speech'] once (default on) and warm the voice list. Call from
 * the child area as soon as it mounts.
 */
export async function initSpeech(): Promise<void> {
  if (initialised) return;
  initialised = true;
  let stored: boolean | undefined;
  try {
    stored = await getSetting<boolean>(SPEECH_SETTING_KEY);
  } catch {
    return; // unreadable database: keep the default (on)
  }
  if (stored === false) {
    enabled = false;
    cancelSpeech();
  }
  const api = speechApi();
  if (api !== undefined) {
    refreshVoices(api);
    watchVoices(api);
  }
}

/** Switch speech on/off and remember it for the next visit. */
export function setSpeechEnabled(value: boolean): void {
  enabled = value === true;
  if (!enabled) cancelSpeech();
  void setSetting(SPEECH_SETTING_KEY, enabled).catch(() => undefined);
}

export function isSpeechEnabled(): boolean {
  return enabled;
}

/** Forget the cached setting (tests only). */
export function __resetSpeechForTests(): void {
  initialised = false;
  enabled = true;
  voice = null;
  active = null;
}

/**
 * Hook for child screens: cut any line short whenever the route changes, so a
 * child who taps a tile is not still listening to the shelf.
 */
export function useCancelSpeechOnRouteChange(): void {
  const location = useLocation();
  useEffect(() => {
    cancelSpeech();
  }, [location.pathname]);
}
