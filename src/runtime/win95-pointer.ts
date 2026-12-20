/**
 * The Windows 95 guest's pointer keys (ADR 0018's relative wire), in one place for the
 * install-time launch config (win95.ts) and for play (jsdos.ts), so a game installed before a
 * change still plays with the current numbers: the launch config is stored at install.
 *
 * - `pointerScale` 2: guest pixels per mickey, measured on this guest (spike walks, and DK My
 *   Amazing Human Body in the app, 2026-12-19: 0.5 overshot every walk to the bottom-right corner).
 * - `pointerStepMs` 30: ms between mickey packets, anchor included. Back-to-back bursts of three or
 *   more are dropped by this guest, which put every tap past x≈400 in the wrong place; paced, 30 taps
 *   from x 100 to 630 landed within 1 px (docs/research/win95-pointer.md), and in the app DK's
 *   "Take me apart" (right-hand third) took the tap, 2026-12-20.
 */
export const WIN95_POINTER_KEYS = {
  pointerForward: 'relative',
  pointerScale: 2,
  pointerStepMs: 30,
  // The largest mickeys one packet carries (a signed byte): 120 measured exact, 274 wrapped to 18.
  pointerChunkMickeys: 120,
} as const;
