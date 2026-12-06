// Tap feedback sounds, generated with WebAudio (no audio files, no assets to ship).
// Everything is best-effort: if the platform has no WebAudio, or the context can't
// be created / resumed, we stay silent instead of throwing.

let context: AudioContext | null = null;
let enabled = true;

const VOLUME = 0.15;

function audioConstructor(): typeof AudioContext | undefined {
  if (typeof AudioContext !== 'undefined') return AudioContext;
  const w = globalThis as { webkitAudioContext?: typeof AudioContext };
  return w.webkitAudioContext;
}

function getContext(): AudioContext | null {
  if (!enabled) return null;
  if (context) return context;
  try {
    const Ctor = audioConstructor();
    if (!Ctor) return null;
    context = new Ctor();
    return context;
  } catch {
    context = null;
    return null;
  }
}

interface ToneOptions {
  frequency: number;
  endFrequency?: number;
  duration: number;
  startAt?: number;
  type?: OscillatorType;
}

function tone(ctx: AudioContext, opts: ToneOptions): void {
  const startedAt = ctx.currentTime + (opts.startAt ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.frequency, startedAt);
  if (opts.endFrequency !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(1, opts.endFrequency),
      startedAt + opts.duration,
    );
  }
  // Short attack, exponential decay: soft "pop" rather than a beep.
  gain.gain.setValueAtTime(0.0001, startedAt);
  gain.gain.exponentialRampToValueAtTime(VOLUME, startedAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startedAt + opts.duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startedAt);
  osc.stop(startedAt + opts.duration + 0.02);
}

function play(run: (ctx: AudioContext) => void): void {
  try {
    const ctx = getContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    run(ctx);
  } catch {
    // Never let a sound break a tap.
  }
}

/** Soft blip for every button press. */
export function pop(): void {
  play((ctx) => {
    tone(ctx, { frequency: 560, endFrequency: 300, duration: 0.09, type: 'triangle' });
  });
}

/** Two-note happy chime for successes (game ready, save done). */
export function chime(): void {
  play((ctx) => {
    tone(ctx, { frequency: 660, duration: 0.16, type: 'sine' });
    tone(ctx, { frequency: 880, duration: 0.26, startAt: 0.12, type: 'sine' });
  });
}

/**
 * Call from inside a real user gesture (the tap that starts a game) so the
 * browser unlocks audio and later sounds are not swallowed.
 */
export function unlockAudio(): void {
  const ctx = getContext();
  if (!ctx) return;
  try {
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    // Silent one-frame buffer counts as an audible gesture in some browsers.
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(0);
  } catch {
    // ignore
  }
}

/** Master switch (e.g. a parent "quiet" setting). */
export function setSoundsEnabled(value: boolean): void {
  enabled = value;
  if (!value && context) {
    try {
      void context.close();
    } catch {
      // ignore
    }
    context = null;
  }
}

export function areSoundsEnabled(): boolean {
  return enabled;
}
