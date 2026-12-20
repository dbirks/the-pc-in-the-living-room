# 0037. The Windows 95 guest's Sound Blaster is on IRQ 7, where the base image's Windows drives it

Status: Accepted
Date: 2026-12-19
Relates to: 0033 (the Windows 95 runtime; its Sound Blaster IRQ 5 is amended by this ADR)

## Context

ADR 0033 put the Sound Blaster on IRQ 5 in the DOSBox-X conf, because the
printer port has 7. Measured through the app on 2026-12-19, that hung DK My
Amazing Human Body: every activity first asks for the child's name, and after
OK the pointer was an hourglass and the prompt never closed
(`docs/screenshots/dk-win95/app-08-name-ok-hangs-irq5.png`). Quit did not
close it either.

The bisect, same runtime, same D:, same conf:

1. The spike's C: (prepared by hand on 2026-12-11) passed the prompt.
2. The app-prepared C: hung on a normal launch, after an in-session Windows
   restart (so WININIT.INI was applied), when MAHB.EXE was started from
   Start ▸ Run instead of the Run key, and with QuickTime's QTW.INI copied
   from the spike.
3. The app-prepared C: with the spike's registry hives (SYSTEM.DAT, USER.DAT)
   passed.
4. Registry diff: the spike has its SB16 multimedia drivers inactive
   (MediaResources wave/mixer/aux/midi sb16snd.drv/sbfm.drv Active=0), so DK
   ran silent there. The app's drive has an extra legacy-detected device
   Enum\Root\*PNPB003 (DetFunc *:DETECTSB, "Creative Labs Sound Blaster 16 or
   AWE-32") whose Driver is the active MEDIA\0000 (sb16.vxd, InfPath
   MSDSOUND.INF after DirectX 3), BootConfig: I/O 220-22F and 388-38B, IRQ 7,
   DMA 1 and 5. The conf raised the emulated card (sbtype=sb16vibra) on IRQ 5,
   so the driver never saw a wave buffer finish — consistent with the
   unbounded wait in `docs/research/dk-sound.md`.
5. The app-prepared C: with only `irq=7` in the stored conf passed: OK closes
   the prompt (`app-09-name-ok-closes-irq7.png`), "Take me apart" opens
   (`app-10-take-me-apart-irq7.png`), and "Show me" lays the parts out and
   opens the Brain card (`app-11-show-me-brain-irq7.png`).

Why 7: Archive.org's win95_in_dosbox image was installed with a DOSBox whose
Sound Blaster default is IRQ 7, so its Windows detected the card there. The
"printer port owns 7" note in 0033 was the reason for 5; nothing here prints,
and no conflict showed in any of the runs above.

## Decision

The Sound Blaster IRQ is 7, in one place: `WIN95_SB_IRQ = 7` in
`src/runtime/win95-sound.ts`. It is used by the install-time conf
(`src/runtime/win95.ts`, `win95DosboxConf`) and re-applied at play to the
stored conf (`withWin95SoundIrq` in `src/runtime/jsdos.ts` `start()`), so a
game installed before this change plays on IRQ 7 too, like ADR 0036 does for
the pointer keys. The change landed in commit `9bf46e0`.

## Consequences

- The prepare also runs on IRQ 7 now. Re-verified on a fresh install in the
  app on 2026-12-19 (removed, reinstalled from Add games in 460 s with no
  retry, stored conf `irq=7`): the name prompt closes on OK
  (`app-12-fresh-install-name-ok-closes.png`), "Take me apart" opens, and
  "Beat the bomb" starts its two-minute fuse
  (`app-13-fresh-install-beat-the-bomb.png`).
- Puzzle Bobble 2X's sound-off workaround (`docs/research/pb2-hang.md`, a
  DirectSound status wait) may have the same cause and is to be retried with
  sound on.
- Sound itself could not be heard in the headless harness; only that the
  waits now finish. That is the limit of what was measured.
- ADR 0033's IRQ 5 and its printer-port reason are amended by this ADR. The
  rest of 0033 stands.
