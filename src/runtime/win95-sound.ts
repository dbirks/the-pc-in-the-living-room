/**
 * The Windows 95 guest's Sound Blaster IRQ, in one place for the install-time conf (win95.ts) and
 * for play (jsdos.ts): the conf is stored at install, so a game installed before a change still
 * plays with today's IRQ.
 *
 * Archive.org's win95_in_dosbox image detected its Sound Blaster 16 at IRQ 7 (`Enum\Root\*PNPB003`
 * BootConfig, the legacy DETECTSB device whose driver is the active MEDIA\0000), and the prepare
 * leaves that device working. With the emulated card on IRQ 5 the driver never sees a buffer
 * finish, so a game that waits for its wave to end hangs: DK My Amazing Human Body's name prompt
 * kept its hourglass after OK (docs/research/dk-name-dialog.md). On IRQ 7 it closes (2026-12-19).
 */
export const WIN95_SB_IRQ = 7;

/** `conf` with its `[sblaster]` section's `irq=` set to {@link WIN95_SB_IRQ}; other sections untouched. */
export function withWin95SoundIrq(conf: string): string {
  // A function, not `$1${WIN95_SB_IRQ}`: that string reads as `$17`, which only works while group 17 does not exist.
  return conf.replace(/(\[sblaster\][^[]*?^irq=)\d+/m, (_match, head: string) => `${head}${WIN95_SB_IRQ}`);
}
