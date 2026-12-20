/**
 * Install-time guest scripts for Windows 95 recipes (docs/adr/0033). Pure data, so the
 * catalogue can carry them without pulling the emulator in. Every click point is in
 * guest pixels on the 640×480 desktop of Archive.org's win95_in_dosbox image, and every
 * one was measured on a screenshot of that guest (docs/screenshots/dk-win95/).
 *
 * The step type lives here too; src/runtime/win95.ts runs it.
 */
export type Win95PrepareStep =
  | { op: 'desktop'; timeoutMs?: number }
  /** Start ▸ Run, the text, Enter. */
  | { op: 'run'; text: string }
  /** Key names (`ENTER`, `ESC`, `DOWN`…), chords (`ALT+K`, `CTRL+ESC`) or single characters. */
  | { op: 'keys'; keys: string[] }
  | { op: 'type'; text: string }
  /** A left click at guest pixels (640×480). */
  | { op: 'click'; x: number; y: number; double?: boolean }
  /** Wait until the picture has changed and then held still. */
  | { op: 'settle'; minMs?: number; quietMs?: number; maxMs?: number }
  | { op: 'wait'; ms: number }
  /**
   * Wait until the picture differs from the one on screen when the step starts, then settle:
   * for a dialog that appears after a long job behind a still picture (a copy under a splash).
   */
  | { op: 'change'; maxMs?: number }
  /** Start ▸ Shut Down ▸ Yes, then wait for the guest to stop drawing Windows. */
  | { op: 'shutdown' };

/** The Archive.org item and member every Windows 95 recipe boots. */
export const WIN95_OS_ITEM = 'win95_in_dosbox';
export const WIN95_OS_FILE = 'package.zip';
export const WIN95_OS_ENTRY = 'drive-c.img';
export const WIN95_OS_SOURCE = {
  identifier: WIN95_OS_ITEM,
  name: WIN95_OS_FILE,
  size: 47_310_594,
  sha1: 'a7d2bf01d486658ed7aba2d19aa7cef8c481eb59',
  md5: '1c3c05e583aabc61525b46450f92d679',
  role: 'os' as const,
};

/**
 * Windows 98 SE (docs/adr/0040): Archive.org's `windows-98-in-dosbox-x`, a DOSBox-X-ready
 * FAT32 drive of 4.29 GB, 308 MB of it in use, inside a 702 MB zip (Deflate64). The app
 * streams the drive out of the zip once at install and keeps only its used clusters.
 */
export const WIN98_OS_ITEM = 'windows-98-in-dosbox-x';
export const WIN98_OS_FILE = 'WinBox 98 SE.zip';
export const WIN98_OS_ENTRY = 'WinBox 98 SE/windows98.img';
export const WIN98_OS_SOURCE = {
  identifier: WIN98_OS_ITEM,
  name: WIN98_OS_FILE,
  size: 701_683_555,
  sha1: 'beec94f0c06cea906f563f34c34fd66e5de97560',
  md5: 'b6f6ce5a559a2cadb123c9ce6e77d825',
  role: 'os' as const,
};

/**
 * The first boot of the Windows 98 drive. The image opens "Welcome to Windows 98" and a
 * Demos folder (six Microsoft demo installers, ~100 MB) at every start; both go for good,
 * by keyboard through Start ▸ Run only, because a stray Alt+F4 or Escape leaves the focus
 * on the desktop, where typed text selects icons (measured 2026-12-20: it opened MSN signup).
 */
export const WIN98_FIRST_BOOT: Win95PrepareStep[] = [
  { op: 'desktop' },
  { op: 'settle', minMs: 5000, quietMs: 5000, maxMs: 120_000 },
  { op: 'run', text: 'command /c deltree /y c:\\windows\\desktop\\demos' },
  { op: 'run', text: 'command /c del c:\\windows\\welcome.exe' },
];

/**
 * What the base image needs before any game: High Color (16 bit) instead of its 16-colour
 * default, and its stale "MPU-401 Compatible" device removed, because that device holds
 * ports 330–331 and leaves the Sound Blaster 16 in a resource conflict (Code 15), and a
 * game that checks its sound driver then quits. Both settings take effect at the next
 * boot, which is the play session's.
 */
/**
 * The first boot of the prepared drive: reach the desktop, then let Windows finish installing
 * the Sound Blaster it finds as new hardware (a dialog that takes keys while it is up).
 */
export const WIN95_FIRST_BOOT: Win95PrepareStep[] = [
  { op: 'desktop' },
  { op: 'settle', minMs: 5000, quietMs: 5000, maxMs: 120_000 },
];

export const WIN95_BASE_FIX_STEPS: Win95PrepareStep[] = [
  // Keyboard only: dialogs open at different places from boot to boot, and Device
  // Manager's tree grows rows when Windows finds new hardware (measured 2026-12-11:
  // a fixed click point removed the Gameport Joystick instead of the MPU-401).
  { op: 'run', text: 'control desk.cpl,,3' },
  // Colour palette list: 16 Color, 256 Color, High Color (16 bit), True Color (32 bit).
  { op: 'keys', keys: ['ALT+DOWN', 'DOWN', 'DOWN', 'ENTER'] },
  { op: 'keys', keys: ['ENTER'] }, // OK (the dialog's default button)
  { op: 'keys', keys: ['n'] }, // "Restart now?" No — the shutdown at the end is the restart
  { op: 'run', text: 'control sysdm.cpl,,1' },
  { op: 'keys', keys: ['TAB'] }, // from the "View devices by type" button into the device tree
  { op: 'type', text: 'mpu' }, // the tree's type-ahead selects "MPU-401 Compatible"
  { op: 'keys', keys: ['DEL'] }, // Remove
  { op: 'keys', keys: ['ENTER'] }, // Confirm Device Removal ▸ OK
  { op: 'keys', keys: ['ALT+F4'] }, // close System Properties (its Cancel is greyed out now)
];

/** A REGEDIT4 file that starts `program` whenever Windows starts. */
export function runAtStartupReg(program: string): string {
  const escaped = program.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `REGEDIT4\n\n[HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Run]\n"LivingRoomPC"="${escaped}"\n`;
}

/** Where the app's own files sit on a built disc. */
export const LRPC_RUN_REG = 'LRPC/RUN.REG';

/**
 * DK My Amazing Human Body (1997): its InstallShield Setup, Apple's QuickTime 2.1.2 for
 * Windows and DirectX 3, walked exactly as measured on 2026-12-11.
 */
export const DK_MAHB_PREPARE: Win95PrepareStep[] = [
  ...WIN95_FIRST_BOOT,
  ...WIN95_BASE_FIX_STEPS,
  { op: 'run', text: `regedit /s d:\\${LRPC_RUN_REG.replace('/', '\\')}` },
  { op: 'run', text: 'd:\\setup.exe' },
  { op: 'settle', minMs: 5000, quietMs: 3000, maxMs: 120_000 },
  { op: 'keys', keys: ['ENTER'] }, // Welcome ▸ Next
  { op: 'keys', keys: ['ENTER'] }, // Software Licence ▸ Yes
  { op: 'keys', keys: ['ENTER'] }, // "more than 256 colors" advice ▸ OK
  { op: 'keys', keys: ['ENTER'] }, // Setup Type: Typical ▸ Next
  { op: 'keys', keys: ['ENTER'] }, // Start Copying Files ▸ Next
  { op: 'settle', minMs: 20_000, quietMs: 6000, maxMs: 400_000 },
  { op: 'keys', keys: ['ENTER'] }, // Apple QuickTime licence ▸ Agree
  { op: 'keys', keys: ['ENTER'] }, // Begin Install ▸ Install
  { op: 'keys', keys: ['ALT+K'] }, // Check Existing Versions ▸ Skip
  { op: 'keys', keys: ['ENTER'] }, // Cancel checking? ▸ Yes
  { op: 'keys', keys: ['ENTER'] }, // Complete Install ▸ Install
  { op: 'settle', minMs: 10_000, quietMs: 6000, maxMs: 300_000 },
  { op: 'keys', keys: ['TAB', 'ENTER'] }, // Success ▸ (Play Sample →) Exit
  { op: 'keys', keys: ['ENTER'] }, // End install without the sample movie? ▸ Yes
  { op: 'settle', minMs: 10_000, quietMs: 6000, maxMs: 300_000 },
  { op: 'keys', keys: ['n'] }, // DirectX: replace the S3 display driver? ▸ No
  { op: 'settle', minMs: 10_000, quietMs: 6000, maxMs: 300_000 },
  { op: 'keys', keys: ['DOWN', 'ENTER'] }, // Setup Complete ▸ "No, I will restart later" ▸ Finish
  // The QuickTime folder window Setup leaves open stays open: Start ▸ Shut Down does not mind.
  { op: 'shutdown' },
];

/** Where MSB Volcano Adventure's Setup puts the game (measured 2026-12-20, spikes/win98-dosboxx). */
export const MSB_VOLCANO_EXE = "C:\\Program Files\\Microsoft Kids\\Scholastic's The Magic School Bus Volcano\\MSBVolc.exe";

/**
 * The Magic School Bus Volcano Adventure (2001) on Windows 98: its InstallShield Setup refuses
 * Windows 95, so this is the first Windows 98 recipe (docs/adr/0040). Keyboard only, walked
 * 2026-12-20 on the WinBox 98 SE drive.
 */
export const MSB_VOLCANO_PREPARE: Win95PrepareStep[] = [
  ...WIN98_FIRST_BOOT,
  { op: 'run', text: `regedit /s d:\\${LRPC_RUN_REG.replace('/', '\\')}` },
  { op: 'run', text: 'd:\\install\\setup.exe' },
  { op: 'settle', minMs: 5000, quietMs: 3000, maxMs: 120_000 },
  { op: 'keys', keys: ['ENTER'] }, // Welcome ▸ Next
  { op: 'keys', keys: ['ENTER'] }, // Software Licence Agreement ▸ Agree
  { op: 'keys', keys: ['ENTER'] }, // Product Identification Number ▸ OK
  { op: 'keys', keys: ['ENTER'] }, // Choose Destination Location ▸ Next
  { op: 'keys', keys: ['ENTER'] }, // Select Program Folder ▸ Next (files copy behind a still splash)
  { op: 'change', maxMs: 600_000 }, // … until "Product Registration" appears
  { op: 'keys', keys: ['n'] }, // Register now? ▸ No (Yes opens MSN signup)
  { op: 'keys', keys: ['TAB', 'TAB', 'SPACE'] }, // Setup Complete: untick "Run … Volcano Adventure"
  { op: 'keys', keys: ['ENTER'] }, // Finish
  { op: 'shutdown' },
];
