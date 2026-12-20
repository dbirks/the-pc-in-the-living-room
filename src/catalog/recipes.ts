import type { Recipe } from './types';
import { genericWin95Prepare } from './tryIt';
import {
  DK_MAHB_PREPARE,
  LRPC_RUN_REG,
  MSB_VOLCANO_EXE,
  MSB_VOLCANO_PREPARE,
  runAtStartupReg,
  WIN95_OS_ENTRY,
  WIN95_OS_FILE,
  WIN95_OS_SOURCE,
  WIN98_OS_ENTRY,
  WIN98_OS_FILE,
  WIN98_OS_SOURCE,
} from './win95Steps';

/**
 * The Video-for-Windows + OLE 2.01 payload the two Music Pen titles (Ocean, Solar
 * System) load, as `build.files[].member` entries (ADR 0021): one verified member
 * of a zip recipe source each, packed into the guest's `C:\WINDOWS\SYSTEM` at
 * install time. `spikes/win31-vfw/README.md` holds the measurement that picked them
 * (the games' NE import tables + each disc's own SETUP.INF) and the donor records.
 * UPPERCASE guest paths, as ADR 0020 §2 demands.
 */
const vfwFiles = (
  source: string,
  memberPrefix: string,
  systemMembers: readonly string[],
  windowsMembers: readonly string[] = [],
) => [
  ...systemMembers.map((name) => ({
    source,
    path: `c/WINDOWS/SYSTEM/${name}`,
    member: `${memberPrefix}${name}`,
  })),
  ...windowsMembers.map((name) => ({
    source,
    path: `c/WINDOWS/${name}`,
    member: `${memberPrefix}${name}`,
  })),
];

/**
 * Solar System's own copy of the runtime (its disc is the donor, so the files cost
 * no extra download and match the versions its SETUP.INF names: msvideo 1.10.0.196,
 * avifile 1.10.0.179, ir32 3.22.1.43, the OLE 2.1.100 set, WinG 1.0.0.37).
 */
const VFW_SOLAR_FILES = vfwFiles('SOLARSYS.zip', 'MSBSOLAR/SYSTEM/', [
  'MSVIDEO.DLL',
  'AVIFILE.DLL',
  'MCIAVI.DRV',
  'AVICAP.DLL',
  'DISPDIB.DLL',
  'COMPOBJ.DLL',
  'STORAGE.DLL',
  'OLE2.DLL',
  'OLE2DISP.DLL',
  'OLE2NLS.DLL',
  'TYPELIB.DLL',
  'MSACM.DLL',
  'MSACM.DRV',
  'ACMCMPRS.DLL',
  'ICCVID.DRV',
  'MSVIDC.DRV',
  'MSRLE.DRV',
  'IR32.DLL',
  'IR21_R.DLL',
  'INDEOV.DRV',
  'WING32.DLL',
], [
  // Q108362 puts the Indeo configuration file in the Windows directory itself, and
  // INDEOV.DRV reads it (`DRIVERS=IV31,RT21,YVU9`).
  'INDEO.INI',
]);

/**
 * Ocean's copy of the same runtime, from `win31-bloat.zip` — the donor already in
 * this recipe for MCICDA.DRV (same item, so the install downloads nothing new).
 * Its files are the Windows for Workgroups 3.11 multimedia set (msvideo
 * 1.10.0.200, avifile 1.10.0.179, mciavi 1.10.0.181, ir32 3.22.1.43, iyvu9
 * 1.0.11.1), which is 'Video for Windows 1.1 or greater' as the title words it.
 * This donor carries no OLE 2.01 set — Ocean does not import it (its NE module
 * table is KERNEL/USER/GDI/WIN87EM/MMSYSTEM/VER/TOOLHELP/MIDIDLL/BANDDLL, the last
 * two being the disc's own dlls, found through the recipe's `path=d:\`).
 */
const VFW_OCEAN_FILES = vfwFiles('win31-bloat.zip', 'WINDOWS/SYSTEM/', [
  'MSVIDEO.DLL',
  'AVIFILE.DLL',
  'MCIAVI.DRV',
  'AVICAP.DLL',
  'DISPDIB.DLL',
  'COMPOBJ.DLL',
  'MSACM.DLL',
  'MSACM.DRV',
  'ACMCMPRS.DLL',
  'ICCVID.DRV',
  'MSVIDC.DRV',
  'MSRLE.DRV',
  'IR32.DLL',
  'IYVU9.DLL',
]);

/**
 * The `[drivers]`/`[mci]` assignments a Video-for-Windows 1.1 run-time install
 * writes (KB Q108362). `umbrella` registers the Indeo entries the way Intel's
 * INDEOV.DRV + INDEO.INI want them (KB Q128231); the plain form points the YVU9 four
 * cc straight at the codec dll, which is what a donor tree without the umbrella
 * driver can honestly do.
 */
const VFW_INI_KEYS = (indeo: 'umbrella' | 'direct') => {
  const shared = [
    { key: 'VIDC.CVID', value: 'iccvid.drv', section: 'drivers' },
    { key: 'VIDC.MSVC', value: 'msvidc.drv', section: 'drivers' },
    { key: 'VIDC.MRLE', value: 'msrle.drv', section: 'drivers' },
    { key: 'VIDC.IV32', value: 'ir32.dll', section: 'drivers' },
    { key: 'AVIVideo', value: 'mciavi.drv', section: 'mci' },
  ];
  return indeo === 'umbrella'
    ? [...shared,
      { key: 'VIDC.IV31', value: 'indeov.drv', section: 'drivers' },
      { key: 'VIDC.RT21', value: 'indeov.drv', section: 'drivers' },
      { key: 'VIDC.YVU9', value: 'indeov.drv', section: 'drivers' }]
    : [...shared, { key: 'VIDC.YVU9', value: 'iyvu9.dll', section: 'drivers' }];
};


/** Curated recipes for the target games. Filled in as each is verified (see research/compatibility/). */
export const recipes: Recipe[] = [
  {
    // Our own 584-byte DOS program (fixtures/dos-counter/, 0BSD): the pipeline
    // test, not a game. `e2e/play-dos.spec.ts` installs and plays it.
    id: 'dos-counter',
    testOnly: true,
    title: 'Counter Test',
    edition: 'dos-counter fixture (ours, 0BSD)',
    year: 2026,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [
      {
        relayPath: '/fixtures/dos-counter.zip',
        name: 'dos-counter.zip',
        size: 704,
        sha1: '7b37158f1b10d09098da2ff64b0a503da5112ff0',
        role: 'game',
      },
    ],
    build: {
      mounts: [{ drive: 'C', source: 'dos-counter.zip' }],
      start: 'COUNTER.COM',
    },
    compat: {
      level: 'C1',
      saves: 'native-fs',
      summary: 'Plays; writes C:\\SAVE.DAT, which survives a restart',
    },
  },
  {
    // The official ScummVM demo of Putt-Putt Goes to the Moon (freely
    // redistributable, 1.2 MB, downloads.scummvm.org through our relay): the CI
    // game for the ScummVM runtime, played end to end by e2e/play-scummvm.spec.ts.
    id: 'putt-putt-moon-demo',
    testOnly: true,
    title: 'Putt-Putt Moon (demo)',
    edition: 'Putt-Putt Goes to the Moon — official DOS demo (Humongous, 1993)',
    year: 1993,
    platform: 'DOS',
    runtime: 'scummvm',
    sources: [
      {
        relayPath: '/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip',
        name: 'puttmoon-dos-demo-us.zip',
        size: 1258407,
        sha1: '0729966518d9efd9d1f479d9e8f703176db080e6',
        role: 'game',
      },
    ],
    build: { target: 'puttmoon' },
    compat: {
      level: 'C1',
      saves: 'none',
      summary: 'Plays; this demo cannot save, so it is only for trying the game',
    },
  },
  {
    // The retail floppy release: PUTTMOON.zip from Archive.org holds exactly the
    // data files ScummVM needs for the DOS game, under PUTTMOON/.
    id: 'putt-putt-moon',
    title: 'Putt-Putt Goes to the Moon',
    edition: 'Putt-Putt Goes to the Moon (DOS, Humongous Entertainment 1993, Archive.org PUTTMOON-DOS)',
    year: 1993,
    platform: 'DOS',
    runtime: 'scummvm',
    sources: [
      {
        identifier: 'PUTTMOON-DOS',
        name: 'PUTTMOON.zip',
        size: 11636885,
        sha1: 'cfa8a37a11e05b15ed495dbe7cb1c17ee59b545b',
        role: 'game',
      },
    ],
    build: { target: 'puttmoon', subdir: 'PUTTMOON' },
    coverFrom: 'PUTTMOON-DOS',
    compat: {
      level: 'C5',
      saves: 'native-fs',
      summary: 'Plays with sound; saves through the game\'s own save screen and keeps them after a restart',
    },
  },
  {
    // The same item the Search tab offers (`recipeFromArchiveItem` on
    // msdos_Richard_Scarrys_Busytown_1993), curated so a parent finds it without
    // typing: identical source (name/size/sha1/md5 re-read live from
    // https://archive.org/metadata/msdos_Richard_Scarrys_Busytown_1993 on
    // 2026-12-07) and an identical `build` — one mount plus Archive's own
    // `emulator_start`. That is deliberate: `Busytown/IAFIX.BAT` is not a program but a
    // DOSBox `[autoexec]` fragment, and since commit d60fc87 the jsdos builder reads it
    // out of the zip, roots C: at c/Busytown, imgmounts c/Busytown/CD/BUSYTOWN.CUE on D:
    // and runs c/Busytown/BUSYCD/BUSYCD.BAT (tests/unit/jsdos-builder.test.ts
    // "mounts the disc and runs BUSYCD.BAT for the generic Search recipe"). Writing the
    // resolved mounts into this recipe instead would duplicate the builder's job and go
    // stale; it is also what was measured to reach the town map (C3).
    // compat copied from research/compatibility/busytown-1993.json: C5 on the wire
    // below — no native save, so C5 means the installed state survives a cold
    // restart and the child lands back in play (the msb-solar-system standard),
    // measured 2026-12-08: shelf → Get ready → Keep going → map in 30.5 s, one
    // tap opens a place. The first tap is replayed once by the runtime 16 s
    // after it (ADR 0023 Update busytown-aim; armed by `pointerScaleY` below).
    id: 'busytown-1993',
    title: 'Richard Scarry\'s Busytown',
    edition:
      "Richard Scarry's Busytown v1.3 (Novotrade / Paramount Interactive 1993, DOS CD-ROM) — Archive.org msdos_Richard_Scarrys_Busytown_1993",
    year: 1993,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'msdos_Richard_Scarrys_Busytown_1993',
        name: 'Richard_Scarrys_Busytown_1993.zip',
        size: 371423676,
        sha1: '4997dc98017326cd8bfc298450461bc26d9beaaf',
        md5: 'aec1396d12ff54f7b3deb15ce49393fa',
        role: 'game',
      },
    ],
    build: {
      mounts: [{ drive: 'C', source: 'Richard_Scarrys_Busytown_1993.zip' }],
      start: 'Busytown/IAFIX.BAT',
      // ADR 0023: this title consumes motion-then-press. The shipped absolute tap
      // measured 0.38 % of the picture and a button press with no motion before it
      // 0.34 % (spikes/busytown-core runs 143, 144); the same relative walk on the
      // plain `dosbox` core stays flat at 0.34 % because that core reports no mickey
      // delta (run 145). On `dosboxX` it opens the doctor's surgery, 94.76-94.96 %
      // against an idle of 0.49 % (runs 141, 142, 147, 148). The ratio is load-bearing:
      // ADR 0018's default `pointerScale: 2` opens THE HARBOUR instead (run 146).
      backend: 'dosboxX',
      pointerForward: 'relative',
      pointerScale: 1,
      pointerScaleY: 0.5,
      pointerChunkMickeys: 120,
      pointerFlushMs: 150,
      // ADR 0023 update: the game ignores taps until its screen settles; the app
      // replays the session's first tap once, 16 s later (5/5 fresh maps opened).
      pointerFirstTapRetryMs: 16_000,
    },
    coverFrom: 'msdos_Richard_Scarrys_Busytown_1993',
    compat: {
      level: 'C5',
      saves: 'none',
      summary: 'Plays; tap a place to visit it (the first tap opens it about 16 seconds later). The game has no saves.',
    },
  },
  {
    // Archive.org `SOLARSYS_WIN` data area folder-mounted on D: as a labelled
    // CD-ROM. Our own ISO 9660 image of the same files (`isoFrom`, ADR 0017) was
    // built and run through the app: the media check on relaunch fails
    // identically, while the game boots ~75 s later and takes 264 MB instead of
    // 143 MB — so the folder mount stays. The published ISOs are well-formed
    // (round 2's "corrupt PVD" was an offset bug, research/win31-playtest.md §8).
    // ROUND 12 (solar-retail, 2026-12-08) ran the "install from the retail disc"
    // test this block kept deferring: item `MSBSOLAR`'s 261,912,576-B
    // MODE1/2048 ISO (sha1 050ee1ecdde192ca1a638e74b523b38427e5638c) mounted
    // verbatim (`as: 'MSBSOLAR.ISO'`, `iso: 'd/MSBSOLAR.ISO'` — `isoFrom` first,
    // rejected HERE not by the game: probeRawIso demands a root size that is a
    // multiple of 2048 and this CDIMAGE disc carries the legal minimal 240-byte
    // unpadded root record, a src/runtime/iso9660.ts heuristic worth revisiting).
    // Through the app: install OK, Kids Setup crossed, MSPAM display test ran,
    // and the changes ZIP proved the RETAIL bytes installed — MSBSOLAR.DLL
    // 92,912, MSPAM.DLL 342,816, MSBSOLAR.EXE 32,544, README.HLP 37,555, the
    // sizes that differ from this repack's. Full restart → Keep going →
    // byte-identical dialog (6 colours, mean 59.1, 0 % over 45 s; screenshots
    // 130-133). The repack-content theory is dead: the retail content answers
    // the same, and the retail Setup writes the same "swapped" [Media] block,
    // so that ordering is what Setup does, not a repack artefact. Recipe
    // reverted; detail in research/compatibility/msb-solar-system.json (12).
    // C: is the writable Windows tree (`emularity_win31`); Kids Setup installs
    // to C:\MSKIDS and writes [Media] roots pointing at D:. A generated
    // C:\W31APP.BAT (builder `writes`) replaces the archive's D:-hard-wired
    // RUNAPP.BAT on C:, and `patches` moves the 386 paging file to the RAM
    // drive (`imgmount r -t ram`) so WIN386.SWP never enters the save.
    // compat level is set from research/compatibility/msb-solar-system.json.
    id: 'msb-solar-system',
    title: 'Magic School Bus: Solar System',
    edition:
      'The Magic School Bus Explores the Solar System (Scholastic / Microsoft Mean Street, 1994) — Windows 3.1 CD-ROM via Archive.org MSBSOLAR (data ISO)',
    year: 1994,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'SOLARSYS_WIN',
        name: 'SOLARSYS.zip',
        size: 140708650,
        sha1: '6d517524ce73ed52dc4bb07ad92c048107c3f7a4',
        md5: '821ab9e91f4cfac775cdc90468301ede',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
      {
        // Windows 3.1's REGEDIT.EXE — the importer this title's own SETUP.EXE shells
        // for MSPAM.REG / OLE2.REG / MPLAYER.REG / CLEANUP.REG (strings of SETUP.EXE;
        // the four .REG files inventoried in spikes/solar-regdat/README.md §1). No
        // donor we already carry has the executable: this is the only installed tree
        // on Archive.org that does, found by Range-reading the central directory of
        // 475-616 zips (spikes/solar-regdat/regedit-donor.json). An uploader's tree,
        // not a Microsoft-published archive: digest-verified at install, never
        // vendored. 13,457,929 B fetched to keep one 32,336 B member (ADR 0021).
        identifier: '202507_2025',
        name: 'win31.zip',
        size: 13457929,
        sha1: 'a98f0f6dce9887abfc3e8c9e77f45e383bd96e11',
        md5: 'fae0035266f1708d32705330e087eb51',
        role: 'extra',
      },
      {
        // DOSBox-X's own Windows 3.1 mouse driver, vendored from doslib
        // (LGPL-2.1; provenance and source offer: public/vendor/doslib/SOURCE.md).
        // Same-origin, fetched at install time and packed into the bundle by
        // `files` below — never fetched again at play time (ADR 0020).
        relayPath: '/vendor/doslib/dboxmpi.drv',
        name: 'dboxmpi.drv',
        size: 1470,
        sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
        role: 'extra',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        { drive: 'D', source: 'SOLARSYS.zip', type: 'cdrom', label: 'MSBSOLAR' },
      ],
      // The driver lands in C:\WINDOWS\ — UPPERCASE is the contract (ADR 0020 §2:
      // the extracted tree is case-sensitive at the directory level, and a
      // lowercase `c/windows/` arrives as a second directory Windows never finds).
      //
      // The `VFW_SOLAR` members below are the same ADR 0021 mechanism and no guess:
      // MSBSOLAR.EXE statically imports COMPOBJ/STORAGE/OLE2 and MSPAM.DLL imports
      // COMPOBJ/OLE2 (measured with `spikes/win31-vfw/lib.mjs`), and the disc's own
      // `MSBSOLAR/SETUP/SETUP.INF` — [VfW Runtime]/[AVI Codecs]/[ACM Drivers]/[OLE2]/
      // [WinG], read this round — installs exactly this set into \WINDOWS\SYSTEM.
      // `win31_nonshell.zip` carries WinG 1.0 and MMSYSTEM but no Video for Windows
      // and no OLE 2.01 at all, so the game's own DLLs cannot load before Setup has
      // run. Packing them from the recipe's EXISTING SOLARSYS.zip source costs no
      // extra download and lands them before the first launch.
      files: [
        { source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' },
        // ADR 0021: one member of the donor zip above, at the path Windows 3.1 looks
        // in — and the base hive's own text heap already maps `.reg` to
        // `regedit.exe %1`, so the file association resolves the moment it exists.
        { source: 'win31.zip', path: 'c/WINDOWS/REGEDIT.EXE', member: 'win31/WINDOWS/REGEDIT.EXE' },
        ...VFW_SOLAR_FILES,
      ],
      backend: 'dosboxX',
      memsize: 16,
      writes: [
        {
          path: 'c/W31APP.BAT',
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
      ],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
        // `section: 'boot'` is not decoration (ADR 0020 §4): [boot.description]
        // carries a mouse.drv *description* line that un-sectioned patching hits
        // by file-order luck. The boot batch carries the patched file to
        // c:\windows\ at every start, so the setting cannot drift.
        { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
        // The Video-for-Windows registrations its own setup writes (KB Q108362),
        // with the Indeo entries in the umbrella form this disc ships the umbrella
        // driver for (KB Q128231, which names this title itself).
        ...VFW_INI_KEYS('umbrella'),
      ] }, {
        path: 'c/INIBACK/WIN.INI',
        // `[mci extensions] avi=AVIVideo`, the other half of Q108362's list, plus
        // everything else this title's own Kids Setup writes to C:\WINDOWS\WIN.INI
        // (the four-write diff measured in spikes/solar-wavedrv/README.md §3b: the
        // guest's file was 4,309 B against the tree's 4,018). Those writes DO NOT
        // SURVIVE OUR BOOT otherwise: `c:\W31APP.BAT`'s second line is
        // `copy c:\iniback\*.* c:\windows\ >nul`, so every launch restores the bare
        // INIBACK file and the title launches without them. `patches` are applied to
        // the packed bundle, so writing them here is what makes Setup's own writes
        // permanent. MEASURED through the app, three installs, shots 280-345:
        //   • installs 1-2 shipped the four writes WITHOUT the second `[WinG]`
        //     registration: a cold restart then ran the title's ~90 s "testing for
        //     optimal display performance" dialog (290-zero-30 at 20 %, 311-zero-40 at
        //     37 %) and walked on into the classroom with ZERO keys — no Program
        //     Manager stop, no Enter (294/315, the board at 99-100 colours/~120 KB),
        //     tap → classroom ~185 s / ~155 s.
        //   • `[drawdib]` is NOT that dialog's gate: it re-ran with Setup's own
        //     `1,0,0,0` restored and with the answer a finished test writes,
        //     `15,0,0,0`, restored (both read back out of the changes ZIP at 4,309 B).
        //   • install 3 added the `[WinG]` registration below and the dialog is GONE:
        //     Kids Setup finished straight at Program Manager (333/334-after-done,
        //     12 colours / mean 223.9 / 9,639 B / changed 0 % — the test picture is 13
        //     colours / ~34 KB) and a cold restart with nothing pressed was at 72
        //     colours (the intro) by 24 s, the CLASSROOM BOARD by 84 s (343, 99 colours
        //     / mean 49.8 / 121,032 B), idling at 1.15 % over the next 30 s and at
        //     345-zero-150 the full-screen room with Ms Frizzle (95 colours / mean 159
        //     / 186,071 B) — tap → classroom ~84 s, tap → full-screen room ~155 s,
        //     zero keys, from a cold browser-process restart.
        // So the gate is the WinG profile this disc's `PROFDISP.EXE` ('Profile DIB
        // display', 4,352 B) records — MSPAM.DLL imports `NoWinG`/
        // `WinGRecommendDIBFormat` — and the key names the WINGDIB.DRV this recipe
        // ships (`-5D88-`) rather than the one the stock tree carries (`-483E-`). The
        // blob is the value a completed run wrote into the guest's own WIN.INI; one
        // guest, one SVGA256.DRV at 640x480x8, so it is machine-independent here.
        set: [
          { key: 'avi', value: 'AVIVideo', section: 'mci extensions' },
          { key: 'mmm', value: 'MMMovie', section: 'mci extensions' },
          { key: 'CatalogNum', value: '2', section: 'Microsoft Kids Catalog' },
          { key: 'Path', value: 'D:\\kidscat\\', section: 'Microsoft Kids Catalog' },
          {
            key: 'ParentCD',
            value: 'Magic School Bus: Lost in the Solar System',
            section: 'Microsoft Kids Catalog',
          },
          // The display test's gate, and the only line of these six that changes the
          // child's experience: without it the dialog costs ~90 s on every cold boot.
          {
            key: 'SVGA256.DRV640x480x8(0,12)v4.0.0.58-5D88-1.0.0.37',
            value: 'HCHGECHGECHGECHGDDHFHGHGDDHGHDHGZZZZZZZZZZZZZZZZFDFFDDFFDDFFDDFF1F',
            section: 'WinG',
          },
          // What a completed Setup + test leaves in the guest's WIN.INI (read out at
          // 4,361 B); not the test's gate, restored for completeness.
          { key: 'SVGA256.DRV 640x480x8(5)', value: '15,0,0,0', section: 'drawdib' },
        ],
      }],
      autoexec: [
        'imgmount r -t ram -size 16384',
        'if exist c:\\mskids\\msbsolar\\msbsolar.exe c:\\w31app c:\\mskids\\msbsolar\\msbsolar.exe',
        'if not exist c:\\mskids\\msbsolar\\msbsolar.exe c:\\w31app d:\\setup',
      ],
      // Moved onto the ADR 0020 integration route (ADR 0018's relative walk was
      // measured fragile under load and never crossed this title's Kids Setup
      // wizard). `mouseEmulation: 'integration'` writes `[sdl]
      // mouse_emulation=integration` *and* the paired `[cpu] integration
      // device=true`; pointing stays absolute (the recipe's default — no
      // `pointerForward`/`pointerScale` keys: integration zeroes the mickey
      // counters, so this route is owned fully).
      mouseEmulation: 'integration',
    },
    // The classroom board, measured off a real frame (design/handoff note 11;
    // docs/adr/0027-game-zoom.md). `docs/screenshots/msb-solar-system/r-19-board-105.png`
    // is the js-dos picture alone — 1067x800 PNG clipped to the canvas box by the
    // C5 driver, from a 640x480 guest — so one guest pixel is 1067/640 = 1.66719
    // px across and 800/480 = 1.66667 px down. Scanning that frame for the card's
    // own border (background `8/0/0`, border `223/89/12`): the outer pale line
    // runs columns 270…812 and rows 188…597, and the same numbers come back off
    // r-11, r-12 and r-16 (the board does not move). Divided by the scale:
    // x 270/1.66719 = 161.9, y 188/1.66667 = 112.8, (813-270)/1.66719 = 325.7 wide,
    // (598-188)/1.66667 = 246.0 tall → rounded out one pixel each way so the whole
    // border stays inside the crop. The handoff's "roughly 540x410, ~70 % of the
    // width" is the same rectangle read in *screenshot* pixels (543x410 there);
    // in guest pixels the room is 51 % of the frame, which is why it plays so small.
    //
    // The cue (docs/adr/0034-zoom-on-picture-cue.md) is what turns the zoom on:
    // the classroom board is drawn inside a border of rgb(223,89,12) on the dark
    // (8,0,0) sky, measured off r-19-board-105.png and r-11/r-12/r-16 (the same
    // orange, the same place, every time the board is up: the exact border runs
    // screenshot columns 271…274 and 808…810, rows 190…192 and 593…596). Sampled
    // the way `cueSeen` does — three lines 1…3 guest px inside the rectangle's
    // edges, every 8 guest px — the board frames match 49.3–49.5 % of samples at
    // tolerance 40, the full-screen room (r-13/r-14/r-15/r-18/r-21) 1.4–2.8 %,
    // and Kids Setup (r-02/r-03), Program Manager (r-05/r-06) and the boot
    // screens 0 %. Tolerance 40 and minFraction 0.3 keep the two sides apart at
    // every frame size checked (640x480, 1067x800, 1280x960 all read 49.5 % /
    // 2.8 %); the room's own orange (231,134,0) sits 45 away on green, outside
    // the tolerance. The cue is why a first launch, a quit mid-Kids-Setup and
    // every full-screen picture stay unzoomed on EVERY launch (ADR 0027's
    // first-launch rule is superseded in part by ADR 0034).
    zoomTo: {
      x: 161, y: 112, width: 328, height: 248, screenWidth: 640, screenHeight: 480,
      cue: { rgb: [223, 89, 12], tolerance: 40, minFraction: 0.3 },
    },
    coverFrom: 'MSBSOLAR',
    // Observed 2026-12-08 (win31-vfw) with the media runtime PRE-PLACED: install 139 s, bundle
    // 145,318,564 B / 318 entries with every member verified in the bundle's own central directory
    // (msvideo 118,752 = the 1.10.0.196 its SETUP.INF names, the COMPOBJ/STORAGE/OLE2 set MSPAM.DLL
    // statically imports, Cinepak/MS Video 1/MS-RLE/Indeo R3.2+R2.1 with the INDEOV.DRV umbrella,
    // WinG32), Kids Setup crossed again by clicks (55 2.67 %, 56 29.01 %, 57 29.6 %), Home saved, and
    // a FULL BROWSER RESTART → Keep going still answers 'Problem loading or finding files. Please run
    // Magic School Bus Setup again.' (docs/screenshots/msb-solar-system/59). So the missing-runtime
    // explanation this title's notes carried for two rounds is now closed by measurement, and the live
    // suspect is round 5's: the repack's own binaries. research/compatibility/msb-solar-system.json, C3.
    // 2026-12-07 (solar-trace): the guessing is over as a method — spikes/solar-trace/ now holds a validated
    // INT 21h tracer TSR of our own (T21TRC.COM + TCDUMP.COM + TCTEST.COM as its positive control; README §3
    // shows nine calls agreeing with the program's own printout) and it reproduced this dialog in the spike at
    // 6 colours / mean 44.8 with the recipe's own AUTOEXEC branch and the disc as a generated ISO. The game-era
    // records were NOT printed: the buffer is read from DOS and the run could not leave Windows (measured in
    // README §5). Do not add another theory to this recipe; add the INT 28h DOS-idle flush to that TSR (README
    // §5) so the failing names arrive without any UI, and in the same session try forcing the disc's own
    // [Media] ordering — this repack's Setup writes cmf1/mdf1 = the locally installed MSBAMB set and only
    // cmf2/mdf2 = the game's own media on D:, which is the reverse of the INI on the disc and of KB Q151732
    // (all six files exist at their sizes either way, so it is content, not a missing file).
    // 2026-12-07 (solar-media) ran that [Media] ordering test and it is DEAD, so nothing here changed: the
    // disc's own `MSBSOLAR/SYSTEM/MSBSOLAR.INI` (1,255 B) was staged with the ADR 0021 member mechanism and
    // copied over the installed one at boot by a fourth `c:\W31APP.BAT` line in the `c:\iniback` shape; the
    // guest's C:\MSKIDS\MSBSOLAR\MSBSOLAR.INI then read `cmf1=d:\msbsolar\msbsolar.cmf / root1=d:\msbsolar\ /
    // mdf2/cmf2 = MSBAMB locally (read back out of the changes zip byte for byte), and MSBSOLAR.EXE answered
    // the identical 'Problem loading or finding files' — 6 colours, mean 59.1, 0 % of the picture over 110 s
    // (docs/screenshots/msb-solar-system/95…101). Two side findings, both in spikes/solar-trace/README.md §7:
    // the same fix as a `del` + `copy file file` pair in `[autoexec]` killed the rest of that batch (the boot
    // sat at a silent `Z:\>` and Windows never started), and a recipe text change does not reach an already
    // installed bundle — the batch lives inside it, so re-install before re-testing one.
    // 2026-12-08 (solar-flush): the trace is in, and it says there is nothing to fix in this block. T21TRC.COM now
    // flushes its own buffer from the DOS-idle hooks (INT 28h; INT 2Fh/1680h never fires in this guest, and MSCDEX's
    // INT 2Fh/15xx is never called at all) to C:\TRACE.BIN, and spikes/solar-trace/decode.mjs unpacks it while the
    // guest sits on the dialog — `spec-flushwin.json` re-runs the whole measurement in ~3 min (README §9). At the
    // dialog the game has opened MSBSOLAR.EXE, resolved COMPOBJ/STORAGE/OLE2 from C:\WINDOWS\SYSTEM (the three
    // ER 0002 sextets are Windows' app-dir → WINDOWS → SYSTEM search, all three then OK), read MSBSOLAR.INI and
    // MSBSOLAR.TDF and loaded MSPAM.DLL — and the NEWEST failure in the run is one of those resolving probes. No
    // media name is ever opened: not MSBSOLAR.MDF, not MSBSOLAR.CMF, nothing under D:\MSBSOLAR, though the disc is
    // mounted and listed. So the media check is not a file lookup, and no patches/files/mount key here can address
    // it: the path/drive-letter/case/missing-file family is closed by measurement, and round 5's repack-content
    // suspect (MSBSOLAR.DLL 92,496 vs retail 92,912, MSPAM.DLL 342,848 vs 342,816, SETUP.EXE 600,464 vs 600,432) is
    // what is left. Nothing in this block changed as a result. Next cheap test: ADR 0017's re-framed retail
    // MSBSOLAR.iso via `iso:`, diffed against this same trace.
    // 2026-12-08 (solar-retail) ran that next test end to end and it CLOSED round 5's suspect: the retail disc
    // (item MSBSOLAR, sha1 050ee1ec…, MODE1/2048) was downloaded, digest-checked, installed through the app and
    // its own binaries verified in the changes ZIP (MSBSOLAR.DLL 92,912, MSPAM.DLL 342,816, MSBSOLAR.EXE 32,544,
    // README.HLP 37,555) — and a full restart to the game branch answers the byte-identical dialog (shots 130-133,
    // 6 colours, mean 59.1, 0 % over 45 s). With content, paths, [Media] ordering and runtime all eliminated, the
    // check is something this guest cannot satisfy as-is (lead for the next round: the wave-driver sections the
    // Setup wrote — the installed INI names SoundBlaster/WindowsSoundSystem drivers this Win 3.1 has none of, and
    // the dialog's own words are Setup's failure text). The recipe change was reverted per protocol.
    // 2026-12-08 (solar-wavedrv) ran that wave-driver lead to ground and it is DEAD, measured: the shipped tree
    // already carries the whole SB16 block this task asked to add ([boot] drivers, [drivers] timer/midimapper/
    // Midi/Midi1/Wave/Aux/Mixer, [mci] WaveAudio/Sequencer/CDAudio, [sndblst.drv] Port=220/Int=7/Dma=1), and
    // shipping the rest of what this disc's own Setup writes — recovered from the guest's C:\WINDOWS\SYSTEM.OLD:
    // mmtask.tsk onto [boot] drivers, WaveMapper=msacm.drv, MSACM.msadpcm/imaadpcm, IV32, vidc.cram, plus
    // MCICDA.DRV (the file the tree's own [mci] CDAudio names and never had) and the disc's two .ACM files — was
    // verified applied by reading the guest's own SYSTEM.INI back out of the changes ZIP (2,591 B, every line).
    // The cold restart answered byte-identical again (150/151: 6 colours, mean 59.1, 0 % over 30 s), so the
    // recipe is reverted to how this round found it. What the round found instead, in bytes: Setup registers its
    // OLE server by shelling `regedit.exe` for MSPAM.REG/OLE2.REG/MPLAYER.REG/CLEANUP.REG (strings of SETUP.EXE,
    // four `…reg / regedit.exe / open` triplets), NO donor we carry ships REGEDIT.EXE, and REG.DAT is absent from
    // a completed install's changes ZIP (base REG.DAT has no 'MSPAM' in it) — so the CLSID behind MSBSOLAR.EXE's
    // own `Error getting IMediaInitialization` string is never registered, and an OLE lookup that finds nothing
    // throws no failing open, which is exactly the trace's shape. Also: c:\W31APP.BAT restores c:\iniback over
    // c:\windows at every boot, erasing what Kids Setup wrote to WIN.INI ([Microsoft Kids Catalog] Path=D:\kidscat\,
    // mmm=MMMovie, a second [WinG] line, [drawdib]). Next three tests, with the exact lines: spikes/solar-wavedrv/README.md.
    // 2026-12-08 (solar-regedit): that OLE-registration lead is CLOSED and it takes the dialog with it. `files` now
    // packs Windows 3.1's REGEDIT.EXE (ADR 0021, member `win31/WINDOWS/REGEDIT.EXE` 32,336 B of item 202507_2025's
    // win31.zip) at C:\WINDOWS\, Kids Setup was crossed again by clicks, and for the first time the changes ZIP
    // carries `c/WINDOWS/REG.DAT`: 20,951 B where the base hive is 17,164, 1,205 nav entries where it has 999, and
    // in its heap `MSPAMArena`, `{CBE57160-031F-1069-9603-08002B36A446}`, `InprocServer`, `MSPAM.dll` — Setup's own
    // `regedit.exe MSPAM.REG` shell works the moment the importer exists, so nothing has to be typed by hand.
    // A full browser restart to the game branch then answered NO DIALOG, first time in fifteen rounds: the
    // 7,655-byte / 6-colour / mean 59.1 error picture of rounds 1-14 is gone. The title runs, and Enter Enter (its
    // item is pre-highlighted in the Microsoft Kids group) takes the animated Phoebe intro and the classroom board:
    // 15 s idle changed 0.79 % of the picture, a press on the SOLAR SYSTEM card changed 29.94 % then 97.38 % into
    // the full-screen room with Ms Frizzle, and EARTH changed 1.01 % with a visible 'HOT' sign
    // (docs/screenshots/msb-solar-system/190…264, all of it in spikes/solar-regedit/README.md). C4 not C5 because
    // the boot is not hands-free yet: `c:\W31APP.BAT`'s every-boot `copy c:\iniback\*.* c:\windows\` erases the
    // `[drawdib]` line the display test writes, so MSBSOLAR.EXE re-tests (~90 s) on every launch and then quits
    // back to Program Manager — a child would have to press Enter twice. Next: Setup's own WIN.INI writes, that
    // `[drawdib]` line first, into `c/INIBACK/WIN.INI` (the exact block is spikes/solar-regdat/README.md §5, which
    // measured it only while MSPAM was still unregistered), then a cold restart with zero keys should land in the
    // classroom; that is spikes/solar-regedit/README.md §7.
    // 2026-12-08 (solar-zerokey) ran §7 and the boot is hands-free. `patches` on c/INIBACK/WIN.INI now carries
    // every write this disc's Kids Setup makes to C:\WINDOWS\WIN.INI — `mmm=MMMovie`, the `[Microsoft Kids Catalog]`
    // block (`CatalogNum=2 / Path=D:\kidscat\ / ParentCD=Magic School Bus: Lost in the Solar System`), the second
    // `[WinG]` registration (`-5D88-`, the profile record the disc's PROFDISP.EXE writes for the WINGDIB.DRV this
    // recipe ships) and `[drawdib] SVGA256.DRV 640x480x8(5)=15,0,0,0` — so `c:\W31APP.BAT`'s every-boot
    // `copy c:\iniback\*.* c:\windows\` restores Setup's own configuration instead of erasing it. Read back out of
    // the changes ZIP after a full browser restart: `c/WINDOWS/WIN.INI` 4,310 B with all of it, `REG.DAT` still
    // 20,951 B. Measured by subtraction over three installs, because §7's own guess was wrong: `[drawdib]` is NOT
    // the display test's gate (installs 1-2 restored `1,0,0,0` and `15,0,0,0` and re-tested either way — though
    // they already landed in the classroom with ZERO keys, the quit-to-Program-Manager gap closed with the rest of
    // the writes); the gate is the `[WinG]` registration, and with it shipped Kids Setup finishes at Program
    // Manager without testing at all (333/334-after-done, 12 colours / mean 223.9 / 9,639 B / changed 0 %) and a
    // cold restart → tile → Keep going stands the child at the classroom board at **84 s, no key pressed**, cold
    // and warm alike (343-zero-80 / 353-warm-80, 99-100 colours / mean ~49 / ~121 KB), idling 1.15-2.36 % against
    // the 24-25 % a card press moves, and into the full-screen room with Ms Frizzle at 155 s (345-zero-150,
    // 186,071 B, 96.61 %) without a press (docs/screenshots/msb-solar-system/280…362, spikes/solar-zerokey/README.md).
    // Save question answered with bytes: the changes ZIP is the same 56 entries after a played session as after
    // Kids Setup, nothing added and every c:\MSKIDS file identical in size, USERS folders empty — no save, no
    // progress file (KB Q140768). C4 → C5 for the restart round trip; still unverified: an activity played to its
    // end, and audio (headless Chromium).
    compat: {
      level: 'C5',
      saves: 'none',
      summary: 'Plays; goes straight to the classroom after about 1.5 minutes of loading. The game has no saves.',
    },
  },
  {
    // Same Windows 3.1 layout as msb-solar-system (Windows on C:, the disc's
    // data area folder-mounted on D: as a labelled CD-ROM, paging file on the
    // RAM drive), HUMANBODY_WIN repack.
    id: 'msb-human-body',
    title: 'Magic School Bus: Human Body',
    edition:
      'Magic School Bus Explores the Human Body (Scholastic / Microsoft Mean Street, 1994) — Windows 3.1 CD-ROM data via Archive.org HUMANBODY_WIN',
    year: 1994,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'HUMANBODY_WIN',
        name: 'HUMANBODY.zip',
        size: 197822152,
        sha1: '82333fa6dcb50bb86582381de57da9417a54e5cd',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
      {
        // DOSBox-X's own Windows 3.1 mouse driver, vendored from doslib
        // (LGPL-2.1; provenance and source offer: public/vendor/doslib/SOURCE.md).
        // Same-origin like /fixtures/, fetched at install time and packed into the
        // bundle by `files` below — never fetched again at play time.
        relayPath: '/vendor/doslib/dboxmpi.drv',
        name: 'dboxmpi.drv',
        size: 1470,
        sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
        role: 'extra',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        { drive: 'D', source: 'HUMANBODY.zip', type: 'cdrom', label: 'MSBHUMAN' },
      ],
      // The driver lands in C:\WINDOWS\ — the directory the spike measured it
      // loading from (iniback copies there every boot; ADR 0019's evidence).
      // The case is part of the contract, NOT cosmetics: this bundle's zip is
      // extracted by an emulator FS that is case-SENSITIVE at the directory
      // level, and a lowercase `c/windows/` entry was measured (msb-human-body
      // 72-*.png, 2026-12-07) to arrive as a second directory the guest's
      // Windows never finds — the boot then dies on `Error loading dboxmpi.drv`.
      // Uppercase matches the OS zip's own tree, and the folder entries dedupe.
      files: [{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }],
      backend: 'dosboxX',
      memsize: 16,
      writes: [
        {
          path: 'c/W31APP.BAT',
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
      ],
      patches: [{
        path: 'c/INIBACK/SYSTEM.INI',
        set: [
          // `section: 'boot'` is not decoration: this file carries a `mouse.drv`
          // line in [boot] *and* one in [boot.description], and the old
          // first-match-anywhere patching would rewrite the description line
          // (ADR 0019). The boot batch (writes below) carries the patched file
          // into c:\windows\ at every start.
          { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
          { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
        ],
      }],
      autoexec: [
        'imgmount r -t ram -size 16384',
        'if exist c:\\mskids\\msbhuman\\msbhuman.exe c:\\w31app c:\\mskids\\msbhuman\\msbhuman.exe',
        'if not exist c:\\mskids\\msbhuman\\msbhuman.exe c:\\w31app d:\\setup',
      ],
      // Windows 3.1 pointing takes its absolute route back: DOSBox-X's
      // integration device fed by `dboxmpi.drv` measured 0 px at 10 of 14
      // located aims and real menu clicks (docs/adr/0019-win31-int33-pointer.md
      // §"The route DOSBox-X documents first"), where 0018's anchor-and-walk is
      // fragile on a loaded box. `mouseEmulation: 'integration'` makes the
      // builder write `[sdl] mouse_emulation=integration` *and* the paired
      // `[cpu] integration device=true`; the recipe keeps the default
      // `pointerForward: 'absolute'` (no pointer lock — the child keeps the
      // cursor and the round Home button), and the runtime repeats the press
      // position because integration mode drops single motions (ADR 0019, next
      // step 2). Integration zeroes the mickey counters, so this mode is owned
      // fully: no `pointerScale`, no relative fallback.
      mouseEmulation: 'integration',
    },
    coverFrom: 'HUMANBODY_WIN',
    // Installed and PLAYED through the app 2026-12-08 on the DOSBox-X integration
    // driver (docs/adr/0020-win31-integration-driver.md): the click-only Kids Setup
    // wizard crossed end to end on trusted clicks (first time for this title), the
    // game reached its classroom hub and answers input (QUIT hotspot 17.4 % of the
    // picture vs ~0.4 % idle), Keep going survived a full browser restart inside
    // the game world. Honest gap: no organ/activity scene entered yet — the hub
    // answered no other probed hotspot — and the game's own Band.ini save was
    // never reached, so saving here means the app's exact-resume snapshot only.
    compat: { level: 'C5', saves: 'snapshot', summary: 'Plays, and keeps the child\'s place after a restart (the game saves when it is quit through its own Exit).' },
  },
  {
    // Magic School Bus Explores the Ocean (1995) — the msb-solar-system /
    // msb-human-body Windows 3.1 layout (Windows on C: from `win31_nonshell.zip`,
    // the disc on D:, paging file on the RAM drive, generated `c/W31APP.BAT`), with
    // one change of shape: the disc is mounted as an ISO 9660 *image* —
    // `imgmount d d/MSEO.IMG -t cdrom` — because a folder mount answers MSCDEX
    // "Mounted subdirectory: limited support" and this title checks its media. The
    // published `MSEO101__01.iso` is self-consistent (read over HTTP Range with the
    // repo's own iso9660.ts: volume `MSEO101__01`, 131,505 sectors, root at LBA 20,
    // 1873 records, root SETUP.EXE 196,432 B, `MSBOCEAN/MSBSEA.EX_` 196,864 B = the
    // v1.01 size the catalogue asks to confirm). An image mount carries its own
    // label, so there is no `label` here — `MSEO101__01` is read off the disc.
    //
    // DATA-ONLY, AND THE TITLE USED TO REFUSE IT. The retail disc is mixed-mode:
    // TRACK 01 MODE1/2352 + seven Redbook AUDIO tracks (the cue was re-read). The
    // MIXED-MODE DUMP WAS TRIED IN FULL ON 2026-12-08 AND THE RECIPE IS BACK ON THIS
    // ISO BECAUSE OF WHAT IT MEASURED (research/compatibility/msb-ocean.json, the
    // `cd-audio` evidence entry): mounting `magic-school-bus-ocean/MSEO101__01.zip`
    // (321,422,934 B, sha1 a47c60c5c7d40dcbd8ff67cf34770675c0759410, redump error
    // count 0, its seven audio tracks live signal — track 2's first 300 k samples
    // 69.6 % non-zero, peak 16,326 of 32,767) as a folder mount on E: plus
    // `imgmount d e/MSEO101__01.cue -t cdrom` — no builder change needed, that line
    // is what `mounts[].iso` already emits for a cue path — gave a 325,134,339 B
    // bundle, a 253 s install, a Kids Setup that completed off the real disc into
    // Program Manager, and ZERO `CD Audio Error 26` dialogs on six cold launches
    // where every round since 2026-12-07 got one at ~36 s. The gate is closed. It is
    // also worse: ~15-45 s after msbsea takes the screen (its own 720x400 mode, so it
    // did start) the run dies inside the wasm VM — `RuntimeError: unreachable` in
    // three runs, `null function` in two, canvas frozen black, no app error banner —
    // reproduced with the unmodified driver, so not the instrumentation, and not a
    // Video-for-Windows version regression either (the guest's changes ZIP still
    // carries this recipe's own 2,349 B SYSTEM.INI / 4,018 B WIN.INI and no
    // MSVIDEO.DLL, i.e. the disc's installer never replaced what we pack). A title
    // that aborts the emulator is a worse promise to a family than one that shows a
    // dialog a parent can click past, so this ISO stays. RETRY COORDINATES UPDATED
    // 2026-12-08 (ocean-nosound, same file, the `nosound-and-cue` entry): that first
    // experiment was run, and the sound path is EXONERATED. `[mixer] nosound=true`
    // is not expressible from a recipe at all (`dosboxConf()` hardcodes the
    // `[mixer]` block and this task may not touch src/runtime/**; DOSBox-X's own
    // `CONFIG` shell command is disabled in the 2021-vintage fork this wasm is cut
    // from), so the same internal state was forced from outside: `AudioContext`,
    // `webkitAudioContext` and `OfflineAudioContext` deleted in the page AND in every
    // js-dos worker, which makes the wasm's SDL audio init return -1 and DOSBox-X set
    // its own `mixer.nosound` (src/hardware/mixer.cpp:1183-1195) — verified live, the
    // app's own console logging `error creating audio port TypeError: AudioContext is
    // not a constructor` and the page's tap then seeing 0 contexts against 2 with
    // sound on. Six cold launches of one freshly installed cue bundle, three blocked
    // and three not: 2/3 aborted blocked, 1/3 aborted unblocked, same
    // `RuntimeError: unreachable`/`null function` — so no, and the direction is the
    // wrong way for the theory. The aborts also land 14-17 s after Keep going, in the
    // boot, not 15-45 s after the game takes the screen as recorded above, and the
    // four launches that got through it — blocked AND unblocked — painted the game's
    // own opening animation (docs/screenshots/msb-ocean/306, 308, 309: 119-123
    // colours, and the unblocked ones with real output, peak 0.094 / rms 0.0195), so
    // "aborts before painting a pixel" is dead too. No beach scene, no diver's
    // licence, no SAVE was reached in the 40 s watched after the launch, so this ISO
    // still ships and C4 still holds. Next: a surviving launch watched for 3-5
    // MINUTES with clicks into the beach and the licence, and a builder key for
    // `[mixer]`/`[sdl]` so `nosound` is a recipe option rather than a Playwright
    // trick. Also: the first cue install of this round had its whole OPFS EVICTED
    // between two cold launches (`navigator.storage.persist()` false, `/opfs/…` 404,
    // app → Trouble at once) — budget spent, so the shipped-ISO control was not
    // re-run today; round 7's ISO re-install stands. Do NOT retry `mseo-101-01`'s
    // single BIN+CUE: its cue starts TRACK 02 at LBA 131,377 while its own PVD
    // declares 131,603 sectors of volume space, so that cue would cut 226 sectors off
    // the data track.
    //
    // The first boot through the app answered with the disc's own "Error" dialog — "CD
    // Audio MCI driver not installed or there is no CD present in your CD-ROM
    // drive" — because the guest tree is wrong about itself: its SYSTEM.INI names
    // `CDAudio=mcicda.drv` and its WINDOWS\SYSTEM had no such file. This recipe now
    // closes that gap WITHOUT vendoring the Microsoft driver: `win31-bloat.zip`
    // (same Archive.org item, boots nothing here — no PROGMAN.EXE) is a normal
    // digest-verified install-time source, and `files[].member` (this round's
    // builder addition to ADR 0020 §2) extracts its WINDOWS/SYSTEM/MCICDA.DRV
    // (13,824 B) to c/WINDOWS/SYSTEM/MCICDA.DRV. The audio half of the disc is
    // still absent from a data-only ISO; what the stub needed to get past its
    // gate is a driver and a disc in the drive, and both are here now. Whether
    // Setup completes is measured, not assumed: see research/compatibility/
    // msb-ocean.json and docs/screenshots/msb-ocean/.
    //
    // UPDATE 2026-12-08 (ocean-progress-save, C5): the save wall below was a FORM, not the disc.
    // The licence only commits after NAME, Tab, AGE, Tab, Enter (re-driven 909-925); then SAVE shows three boxes, a box
    // click writes BD32101.{GVD,PAG,STR}, and after a full browser restart LOAD offers it and
    // restores the licence (docs/screenshots/msb-ocean/888-890, 903-906). Everything below that
    // says SAVE writes nothing is superseded by this.
    //
    // WHERE IT STANDS AFTER ocean-c5 (2026-12-08, spikes/ocean-c5/README.md — the run,
    // the numbers, the byte-level evidence; the compat JSON carries the detail): the
    // cold launch is now walked end to end. `Keep going` -> ~100 s -> the disc's
    // `CD Audio Error 26` over the desktop -> Enter (the game is left MINIMISED to its
    // own desktop icon, because the disc's band.ini says `minimize=1`) -> Enter again
    // (Program Manager's default action on the still-selected icon) -> the BEACH HUB,
    // 83.03 % of the picture -> ONE click on the bus at guest (269,225) -> the DIVER'S
    // LICENCE, where NAME and AGE take keystrokes and Face changes the portrait. Its
    // SAVE button then moves 0.07 % of the picture, the LOAD padlock stays drawn, and
    // the changes ZIP gains no `bd#####.PAG` and leaves the six disc-shipped
    // `BD323xx` files at 500 B + 10 B — i.e. the C9 real-hardware report reproduced in
    // the emulator: a diver can be created, never placed. So: C4, no save, nothing
    // shipped by that round. Both of the cheap next tests it named were then RUN on
    // 2026-12-08 (ocean-syscaps, spikes/ocean-syscaps/README.md) and neither produced a
    // save, so the shipped line is unchanged: (1) band.ini `syscaps=0 minimize=0` as a
    // `writes` template `copy /y`-ed over the installed file in c\W31GO.BAT — the
    // mechanism works (the guest read the new bytes back out of its own changes ZIP) and
    // `minimize=0` really does leave the game on its own art instead of iconised, so the
    // cold launch drops from two Enters to one; but Error 26 still fires and the licence
    // SAVE still writes no `bd#####.PAG`, so `syscaps` is not the switch — and a template
    // can never be byte-faithful anyway, because SETUP.EXE writes a DIFFERENT `pid=` into
    // every install (36506-442-0025052 · 36506-442-0433747 in two rounds of this file);
    // (2) blank `[mci] CDAudio=`, so no CD-audio device exists — that does not reach the
    // game at all: the disc's own stub answers 'Error — CD Audio MCI driver not installed
    // or there is no CD present in your CD-ROM drive', Continue does nothing, and the
    // changes ZIP comes back with ZERO entries, i.e. Setup copied not one byte and there
    // is no install to launch (docs/screenshots/msb-ocean/540-oc-setup1.png). The [mci]
    // line therefore has to stay ON with its driver packed. What is left is the disc
    // itself: the gate round 7 closed with the redump cue/bin (321 MB, seven live
    // Redbook tracks, zero Error-26 dialogs on six cold launches) is the only measured
    // way to make the audio promise true here — and that disc then dies inside the wasm
    // 14-17 s into the boot, which is the blocker to attack, not band.ini.
    id: 'msb-ocean',
    title: 'Magic School Bus: Ocean',
    edition:
      'The Magic School Bus Explores the Ocean (Scholastic / Music Pen, 1995) — Windows 3.1 CD-ROM, data track via Archive.org TheMagicSchoolBusExploresTheOcean (v1.01)',
    year: 1995,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'TheMagicSchoolBusExploresTheOcean',
        name: 'The Magic School Bus Explores the Ocean.iso',
        size: 270077952,
        sha1: '4335cabd0a6cf1f87a5f67c55ef840c871cd72e8',
        md5: 'b9be33250725c01386b22b488aac04c9',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        // The tree msb-solar-system/msb-human-body boot with, and Ocean needs the
        // same one: it is the only variant of this item that boots this layout.
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
      {
        // The donor archive for MCICDA.DRV (Windows' CD-Audio MCI driver, a
        // Microsoft file — never vendored into this repo). 9 MB, digest-verified
        // at install like any other source; only the one member below is packed.
        identifier: 'emularity_win31',
        name: 'win31-bloat.zip',
        size: 9012405,
        sha1: 'a67828d9637b342ab751e8b7175cd2c763f82440',
        role: 'extra',
      },
      {
        // DOSBox-X's own Windows 3.1 mouse driver, vendored from doslib
        // (LGPL-2.1; public/vendor/doslib/SOURCE.md); packed by `files` below
        // at install time, never fetched at play time (ADR 0020).
        relayPath: '/vendor/doslib/dboxmpi.drv',
        name: 'dboxmpi.drv',
        size: 1470,
        sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
        role: 'extra',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        // A plain (non-zip) source is stored under its mount's drive folder; `as`
        // gives it the 8.3 name so the imgmount argument needs no quoting.
        { drive: 'D', source: 'The Magic School Bus Explores the Ocean.iso', as: 'MSEO.IMG', iso: 'd/MSEO.IMG' },
      ],
      // UPPERCASE paths are the contract (ADR 0020 §2). MCICDA.DRV goes where
      // Win 3.1 looks for it: the SYSTEM subfolder of the Windows directory
      // named by [boot] — c\WINDOWS\SYSTEM, the exact tree this zip boots — and so
      // does the Video-for-Windows runtime the title asks for on a cold launch
      // (`MSBOcean: Internal error #300 — Use Video for Windows 1.1 or greater`).
      // The disc's own answer, D:\VFW\SETUP.EXE, dies here with 'Setup Unexpectedly
      // Failed' (docs/screenshots/msb-ocean/46), and its VFW folder carries the files
      // only as `KWAJ` cabinets (measured: every .DL_/.EX_/.IN_ starts `4B 57 41 4A`,
      // spikes/win31-vfw/README.md §2), so the expanded set comes from the donor zip
      // this recipe already fetches and digest-checks. 29 of the disc's 30 AVIs are
      // `vids:iv32`, which is why IR32.DLL (Indeo R3.2) is in the list.
      files: [
        { source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' },
        { source: 'win31-bloat.zip', path: 'c/WINDOWS/SYSTEM/MCICDA.DRV', member: 'WINDOWS/SYSTEM/MCICDA.DRV' },
        ...VFW_OCEAN_FILES,
      ],
      backend: 'dosboxX',
      memsize: 16,
      writes: [
        {
          path: 'c/W31APP.BAT',
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
        // Which executable a completed Kids Setup leaves behind is read off the disc
        // (`MSBOCEAN/MSBSEA.EX_` 196,864 B = the v1.01 engine, `MSBOCEAN/MSBOCEAN.EX_`
        // 4,832 B = a stub, and KB Q147276 puts the media roots under
        // `C:\MSKids\MSBOcean\System`). A batch with labels is how that gets tried
        // in order without leaning on DOSBox's line-length or nested-`if` behaviour.
        {
          path: 'c/W31GO.BAT',
          text:
            '@echo off\r\n'
            + 'if exist c:\\mskids\\msbocean\\system\\msbsea.exe goto system\r\n'
            + 'if exist c:\\mskids\\msbocean\\msbsea.exe goto root\r\n'
            + 'if exist c:\\mskids\\msbocean\\msbocean.exe goto stub\r\n'
            + 'c:\\w31app d:\\setup\r\ngoto end\r\n'
            + ':system\r\nc:\\w31app c:\\mskids\\msbocean\\system\\msbsea.exe\r\ngoto end\r\n'
            + ':root\r\nc:\\w31app c:\\mskids\\msbocean\\msbsea.exe\r\ngoto end\r\n'
            + ':stub\r\nc:\\w31app c:\\mskids\\msbocean\\msbocean.exe\r\n'
            + ':end\r\n',
        },
      ],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
        // section-aware (ADR 0020 §4).
        { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
        // The stock tree already declares this line; the patch makes the
        // promise self-contained — applyIniPatches rewrites it in place, and
        // would add it back to [mci] if a future tree ever dropped it.
        // ocean-syscaps measured why it must stay ON: blanking the value (no CD-audio
        // device declared at all) puts the DISC'S OWN STUB back to 'Error — CD Audio
        // MCI driver not installed or there is no CD present in your CD-ROM drive',
        // Setup copies nothing, and there is no install to launch (docs/screenshots/
        // msb-ocean/540-oc-setup1.png, changes ZIP empty).
        { key: 'CDAudio', value: 'mcicda.drv', section: 'mci' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
        // The Video-for-Windows registrations KB Q108362 says a run-time install
        // writes. The donor tree has no Intel INDEOV.DRV umbrella driver, so the
        // YVU9 four cc points straight at its codec dll (see the note on
        // VFW_INI_KEYS); `[386Enh] device=dva.386` is already in this tree.
        ...VFW_INI_KEYS('direct'),
      ] }, {
        path: 'c/INIBACK/WIN.INI',
        // `[mci extensions] avi=AVIVideo`, the other half of Q108362's list.
        set: [{ key: 'avi', value: 'AVIVideo', section: 'mci extensions' }],
      }],
      autoexec: ['imgmount r -t ram -size 16384', 'c:\\w31go'],
      // ADR 0020 integration route, like the other Win 3.1 titles: absolute
      // pointing through DOSBox-X's integration device; no relative keys —
      // integration zeroes the mickey counters, so the route is owned fully.
      mouseEmulation: 'integration',
    },
    coverFrom: 'TheMagicSchoolBusExploresTheOcean',
    compat: {
      level: 'C5',
      saves: 'native-fs',
      summary:
        'Plays past a CD-audio message; type a name, Tab, an age, Tab, Enter, then Save and pick a box. LOAD brings the diver back.',
    },
  },
  {
    // Math Blaster Ages 6-9, shipped as its WINDOWS 3.1 edition. The 1996 Mega Math
    // Blaster disc is 32-bit only (C8 header forensics: every payload binary is
    // PE32 apart from InstallShield stubs) and stalls on the Win98/v86 256-colour
    // wall (ADR 0016). The 2001 'Ages 6-9' re-master is the same title in a form
    // this route can play: MATH1\MATHB16.EXE is a native 16-bit Windows 3.1 binary
    // (verified by header from the local mirror: NE, expectedWindowsVersion 0x030A,
    // 519,920 B, 27 segments). The disc's SETUP.INI does say `16on16=Y`, but that is
    // a leftover: its Setup.EXE ships no _INST16.EX_ and answers "Error 102" on a
    // Windows 3.1 desktop (measured through the app 2026-12-08), so nothing is ever
    // installed through it — `build.copyFromDisc` performs the install-time
    // MATH1 copy, with c\W31MB.BAT in `writes` keeping its guarded fallback;
    // research/compatibility/math-blaster-6-9.json has the evidence.
    // The disc is a Toast-built Mac/PC hybrid volume (PVD created 2001-04-27)
    // dumped as a loose MODE2/2352 track, so it mounts through `isoFrom`: the
    // builder re-frames its sectors into a clean image and keeps the disc's own
    // volume descriptor and label (`MB69`), so no `label` here.
    // Same Windows 3.1 layout as msb-human-body / math-blaster-4-6 (ADR 0020):
    // Windows on C: from `win31_nonshell.zip`, the driver packed at UPPERCASE
    // c/WINDOWS/DBOXMPI.DRV, the [boot] mouse.drv patch, the paging file on a RAM
    // drive, and integration pointing — no relative keys, because integration mode
    // zeroes the mickey counters.
    id: 'math-blaster-6-9',
    title: 'Math Blaster Ages 6-9',
    edition:
      'Math Blaster Ages 6-9 — the 2001 Davidson re-master of Mega Math Blaster (1996), Windows 3.1 edition, via Archive.org Math_Blaster_Age6-9_-_Windows95_Eng',
    year: 2001,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'Math_Blaster_Age6-9_-_Windows95_Eng',
        name: 'MB69.bin',
        size: 177888816,
        sha1: '9ef3be0ff69e76af28055882456a1907de677af1',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
      {
        // DOSBox-X's Windows 3.1 mouse driver, vendored from doslib (LGPL-2.1;
        // public/vendor/doslib/SOURCE.md). Packed into the bundle at install time.
        relayPath: '/vendor/doslib/dboxmpi.drv',
        name: 'dboxmpi.drv',
        size: 1470,
        sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
        role: 'extra',
      },
      {
        // Donor for the Video-for-Windows runtime, declared exactly the way
        // msb-ocean declares it: same Archive.org item, digest-checked at install,
        // and only the members named in `files` below are packed (ADR 0021).
        identifier: 'emularity_win31',
        name: 'win31-bloat.zip',
        size: 9012405,
        sha1: 'a67828d9637b342ab751e8b7175cd2c763f82440',
        role: 'extra',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        { drive: 'D', source: 'MB69.bin', isoFrom: 'd' },
      ],
      // UPPERCASE directory is part of the contract (ADR 0020 §2).
      //
      // The Video-for-Windows set below is here because of a byte-level read of the
      // disc, not a box blurb (spikes/mb69-vfw/README.md):
      //   * the disc's seven AVIs (MEGA6INT/HIGHNOON/PARENT4/SPLATER4/TRANSA4/
      //     TRANSB4/DLOGO4, ~45 MB) are ALL `vids:cvid` — Cinepak, 320x240 24 bpp —
      //     with 8-bit MS-ADPCM audio (`wFormatTag` 0x0002), so Cinepak (ICCVID.DRV)
      //     plus the MSACM/MSADPCM audio path are what has to decode;
      //   * MATHB16.EXE's NE module table names KERNEL/USER/GDI/COMMDLG/SHELL/
      //     KEYBOARD/VER/MMSYSTEM + its own SH30W16/DAMESSAG/ATLASRES (all three ship
      //     in D:\MATH1 and are copied to C:\MATH1), so there is NO static MSVIDEO
      //     import to blame — but the same binary carries an MCI video wrapper
      //     (`MCIOpen`/`MCIPlay`/`MCISetVideo`/`MCIWindow`/…, `VIDEOHOOKWNDPROC`,
      //     `AtVideoNotifyWnd`, a `Use &WinG` menu item) and the payload's video
      //     objects are `IntroVideo`/`HNVideo`/`TransAVideo4`/… (read out of
      //     MB16.DLL and MEGAMB.BAP). AVI playback therefore goes through MMSYSTEM's
      //     MCI, i.e. `[mci] AVIVideo=mciavi.drv`, and this tree has no AVI driver;
      //   * the tree is half-ready for VfW (`DVA.386`, and a `DIB.DRV` of exactly the
      //     30,544 B the disc ships in MATH1\) but carries no MSVIDEO/AVIFILE/MCIAVI
      //     — the shape of the black picture measured 2026-12-08 when the Atlas File
      //     Chooser accepted `megamb.bap`.
      // No IR32.DLL/IYVU9.DLL here (unlike msb-ocean): no AVI on this disc is Indeo.
      files: [
        { source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' },
        ...vfwFiles('win31-bloat.zip', 'WINDOWS/SYSTEM/', [
          'MSVIDEO.DLL',
          'AVIFILE.DLL',
          'MCIAVI.DRV',
          'COMPOBJ.DLL',
          'MSACM.DLL',
          'MSACM.DRV',
          'MSADPCM.ACM',
          'IMAADPCM.ACM',
          'ACMCMPRS.DLL',
          'ICCVID.DRV',
          'MSVIDC.DRV',
          'MSRLE.DRV',
          'DISPDIB.DLL',
        ]),
      ],
      // MATH1 is flat on this disc, so a non-recursive directory copy is the
      // same file set as the old DOS `copy d:\math1\*.* c:\math1\` command.
      copyFromDisc: [{ from: 'MATH1/', to: 'c/MATH1/' }],
      backend: 'dosboxX',
      memsize: 16,
      writes: [
        {
          path: 'c/W31APP.BAT',
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
        // The installer is dead on this route (Error 102: the disc ships
        // _INST32I.EX_/_SETUP32.LIB and no _INST16.EX_, so SETUP.EXE has no 16-bit
        // engine to load under Windows 3.1 — measured through the app 2026-12-08),
        // so the recipe plays the part the installer would have played. The disc's
        // `MATH1` folder is self-contained (SETUP.PKG lists exactly this payload
        // set, 66 entries; the 16-bit engine is `mathb16.exe` + 11 DLLs + the
        // 29.8 MB `MEGAMB.RES` resource), so copy-install is file copies:
        //   * `build.copyFromDisc` packs every direct child of the flat disc
        //     `MATH1` directory into `c/MATH1/` at install time, reading the
        //     re-framed ISO. This is the same file set as the old DOS
        //     `copy d:\math1\*.* c:\math1\`, including the >1 MB AVIs: the engine
        //     is Atlas/Davidson multimedia and the intro is `HIGHNOON.AVI`
        //     (8.3 MB), so skipping them would trade a 1.9 MB copy for a likely
        //     hang. The ~39 MB now rides in the bundle, not in a first-boot copy.
        //   * DOSBox-X has no internal XCOPY (external/FreeDOS only), which is
        //     why the old fallback uses plain `copy`. W31MB.BAT retains its
        //     guarded copy for an older/partial install; with this bundle's
        //     `if exist c:\math1\mbedit16.exe` guard, that branch is skipped.
        //   * MATHB16.INI is NOT copied from the disc: the shipped one puts the
        //     640x480 `atMenu` frame at left=320/top=272 (off-screen on a 640x480
        //     desktop) and points FileOpenDir/PATH at `C:\MATH1\QATEST\…`, a
        //     development path that is not on the disc. Our own copy is written at
        //     build time to `c\MATHCFG` and laid into both places a Win 3.x program
        //     can look (its own directory and C:\WINDOWS) on every launch.
        // The four `goto`s keep the flow flat: this repo's own msb-ocean recipe
        // avoids nested `if` because of DOSBox's batch quirks, and a batch with
        // labels is how that got done there.
        {
          path: 'c/W31MB.BAT',
          text:
            '@echo off\r\n'
            + 'if exist c:\\math1\\mbedit16.exe goto ini\r\n'
            + 'if not exist d:\\math1\\mathb16.exe goto setup\r\n'
            + 'mkdir c:\\math1\r\n'
            + 'copy d:\\math1\\*.* c:\\math1\\ >nul\r\n'
            + 'if not exist c:\\math1\\mathb16.exe goto setup\r\n'
            + ':ini\r\n'
            + 'copy c:\\mathcfg\\mathb16.ini c:\\math1\\mathb16.ini >nul\r\n'
            + 'copy c:\\mathcfg\\mathb16.ini c:\\windows\\mathb16.ini >nul\r\n'
            + 'path c:\\math1;c:\\;c:\\windows\\;d:\\;c:\\math1\r\n'
            + 'c:\\w31app c:\\math1\\mathb16.exe\r\n'
            + 'goto end\r\n'
            + ':setup\r\n'
            + 'c:\\w31app d:\\setup\r\n'
            + ':end\r\n'
            // When Windows dies the app's runtime shows a black stage (a guest that
            // exits after its first picture never reaches the Trouble screen), so
            // the diagnosis has to come back to a DOS prompt instead: print the
            // return code and hand over the keyboard to COMMAND.COM.
            + 'echo w31mb returned errorlevel %errorlevel%\r\n'
            + 'command.com\r\n',
        },
        // The corrected window/save configuration, every key the disc's own
        // MATH1\\MATHB16.INI has (read off the mirror byte for byte), with the
        // geometry and the two development paths changed and nothing else.
        // The `[Math16] ;DefaultBap=` line stays commented exactly as the disc ships
        // it, and so does the bare launch line above: both hands-free chords were
        // DRIVEN through the app on 2026-12-08 and neither reaches the player list —
        // the INI key leaves `atMenu` on screen unchanged (0.00 % over 150 s, 9,507 B
        // shot) and the command-line app file opens the app but stalls it on the first
        // intro frame (same 150,737 B picture for 210 s, idle 0 %, Space/Enter/two
        // clicks 0.00-0.08 %). Spikes/mb69-handsfree/README.md has both records.
        {
          path: 'c/MATHCFG/MATHB16.INI',
          text:
            '[Window information]\r\n'
            + 'left=0\r\ntop=0\r\nright=640\r\nbottom=480\r\n'
            + 'FileOpenDir=C:\\MATH1\\\r\n'
            + '\r\n[Math16]\r\n'
            + ';DefaultBap=c:\\math1\\megamb.bap\r\n'
            + '\r\n[Extensions]\r\n'
            + 'Sound=Atsnd4.dll\r\nRecord=Rkeeper4.dll\r\nMidi=Atmidi.dll\r\n'
            + '\r\n[Record]\r\n'
            + 'PATH=C:\\MATH1\\\r\n'
            + '\r\n[Sound]\r\n'
            + 'Buffers=6\r\nBufferSize=4096\r\nPlayRate=22050\r\n'
            + 'DiskFactor=5\r\nMixCount=1\r\n'
            + '\r\n[Midi]\r\n'
            + 'PATH=C:\\MATH1\\\r\n',
        },
      ],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
        { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
        // The registrations a Video-for-Windows 1.1 run-time install writes (KB
        // Q108362), trimmed to what this disc's media needs: CVID is the codec every
        // AVI uses, MSVC/MRLE are the standard VfW pair, and the WaveMapper +
        // MSACM.* lines are how avifile/mciavi get at the AVIs' 8-bit ADPCM audio.
        // `[386Enh] device=dva.386` is already in this tree.
        { key: 'VIDC.CVID', value: 'iccvid.drv', section: 'drivers' },
        { key: 'VIDC.MSVC', value: 'msvidc.drv', section: 'drivers' },
        { key: 'VIDC.MRLE', value: 'msrle.drv', section: 'drivers' },
        { key: 'WaveMapper', value: 'msacm.drv', section: 'drivers' },
        { key: 'MSACM.msadpcm', value: 'msadpcm.acm', section: 'drivers' },
        { key: 'MSACM.imaadpcm', value: 'imaadpcm.acm', section: 'drivers' },
        { key: 'AVIVideo', value: 'mciavi.drv', section: 'mci' },
      ] }, {
        path: 'c/INIBACK/WIN.INI',
        // The other half of Q108362: `.avi` opens through the AVIVideo MCI driver.
        set: [{ key: 'avi', value: 'AVIVideo', section: 'mci extensions' }],
      }],
      autoexec: [
        'imgmount r -t ram -size 16384',
        // One line, because the decision tree (launch the install-time copy,
        // fall back to the disc's setup if that copy is absent) is too long for
        // a bare `[autoexec]` sequence and lives in c\W31MB.BAT instead.
        'c:\\w31mb',
      ],
      // ADR 0020 integration route; no relative keys (integration zeroes mickeys).
      mouseEmulation: 'integration',
      // ADR 0025: press the launcher for the child, so the first thing they see
      // with nobody at the keyboard is the player roster. `spikes/c5-sweep`
      // measured that a cold boot leaves DOSBox-X parked at the `exit win.com`
      // prompt, and that the game is reachable from there with six presses and
      // three clicks; this is that sequence, as recipe data, with the waits it was
      // measured with (`spikes/mb69-launchsteps` re-measured it through the app).
      // Two shorter chords were tried and dropped before this key existed —
      // `DefaultBap=` in the INI and the app file on the command line, both
      // recorded in `spikes/mb69-handsfree/README.md`: the first leaves `atMenu`
      // untouched, the second opens the app and then freezes on its first intro
      // frame. This one goes all the way, and the app only sends it once the guest
      // has a picture to send it at.
      // The child's own key or tap cancels it wherever it has got to — their input
      // wins — and choosing a player is left to them: the script ends at the roster.
      //
      // Waits count from the first painted frame, which for this guest is the DOS
      // `autoexec` screen and not the launcher. The two opening pure waits retain
      // the measured boot-plus-old-first-run-copy budget (~110 s, the point at
      // which `spikes/c5-sweep/steps/mb69-zoe.json` saw `atMenu`). MATH1 is now
      // packed at install time, so that copy is gone; the timings are deliberately
      // unchanged pending a live re-measurement, and the 60 s bound on one wait is
      // why that is two steps rather than one.
      launchSteps: [
        { waitMs: 60_000 },
        { waitMs: 50_000 },
        // Click the atMenu title bar, so the window is the focused one before the
        // menu accelerator is pressed. Guest (400, 20) of 640x480.
        { waitMs: 4_000, click: { x: 0.625, y: 0.0417 } },
        // File menu, with `megamb.bap` already sitting in the File Name box.
        { waitMs: 3_000, key: 'Alt+F' },
        // Open.
        { waitMs: 5_000, key: 'Enter' },
        // The Atlas File Chooser. Click its File Name field rather than trust
        // focus, then select-all and clear whatever the guest put in it.
        { waitMs: 12_000, click: { x: 0.525, y: 0.348 } },
        { waitMs: 1_500, key: 'Ctrl+A' },
        { waitMs: 500, key: 'Delete' },
        { waitMs: 1_500, key: 'megamb.bap' },
        // Open it. ~65 s of Cinepak intro follow, and the guest takes any click on
        // the picture as "skip" — measured at guest (320, 240) at +50 s.
        { waitMs: 2_500, key: 'Enter' },
        { waitMs: 50_000, click: { x: 0.5, y: 0.5 } },
        // The player roster. Nothing after this point is scripted.
        { waitMs: 30_000 },
      ],
    },
    coverFrom: 'Math_Blaster_Age6-9_-_Windows95_Eng',
    compat: {
      level: 'C5',
      saves: 'native-fs',
      // ADR 0025: the launcher is pressed by the app now, so the card may say the
      // child reaches the player list themselves. It stays honest about the rest —
      // choosing and playing is theirs, and so is the pause card.
      summary: 'Plays and remembers each player, and opens itself to the player list: nothing to press first.',
    },
  },
  {
    // The DK human-body title, shipped as the 1994 original — The Ultimate Human
    // Body v1.0. The goal named no edition; this is the one with a 16-bit Windows
    // 3.1 player (DKCODE\BODY.EXE, 750,272 B, NE, expectedWindowsVersion 0x030A,
    // verified by header from the local mirror), so it fits the route that already
    // plays by clicks (ADR 0020). The 1996/97 '2.0' and 'My Amazing Human Body'
    // editions are PE32 Win9x-only and stay blocked on the v86 256-colour wall
    // (ADR 0016); their evidence is kept in the compat JSON.
    // The disc is a clean MODE1/2048 ISO 9660 image (volume `DKMMTUHB`, PVD created
    // 1994-08-09, app id 'THE ULTIMATE HUMAN BODY - FINAL VERSION 1.0'), so it is
    // imgmounted as downloaded — no `label`, the image carries its own, and the
    // game reads its picture/sound folders (GLB*/SMB*/EMG*) straight off D:.
    // Setup is DK's own Microsoft-Multimedia-Publishing installer: root SETUP.EXE,
    // which Express-installs to C:\DKMM\BODY (the script's `DEST$ = "C:\BODY"` is
    // the Custom default; the installed tree measured through the app carries
    // c/DKMM/BODY/BODY.EXE) and creates a Program Manager item for BODY.EXE. Runtime
    // needs read off the disc: the setup offers MSACM.DRV + MSADPCM.ACM (in DKCODE\)
    // for its .WAV narration and installs them into C:\WINDOWS\SYSTEM itself; the
    // 1994 README says the pictures are 256-colour and the guest carries
    // SVGA256.DRV, so no QuickTime/WinG is involved (the root has no .MOV files).
    id: 'dk-human-body',
    title: 'The Ultimate Human Body',
    edition:
      'The Ultimate Human Body v1.0 (Dorling Kindersley Multimedia, 1994), Windows 3.1 edition, via Archive.org DKMMTUHB',
    year: 1994,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'DKMMTUHB',
        name: 'DKMMTUHB.ISO',
        size: 283084800,
        sha1: '14670c505eda3ceed65056dddbf041df71c021cf',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
      {
        // DOSBox-X's Windows 3.1 mouse driver (LGPL-2.1, vendored; ADR 0020).
        relayPath: '/vendor/doslib/dboxmpi.drv',
        name: 'dboxmpi.drv',
        size: 1470,
        sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
        role: 'extra',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        { drive: 'D', source: 'DKMMTUHB.ISO', iso: 'd/DKMMTUHB.ISO' },
      ],
      files: [{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }],
      backend: 'dosboxX',
      memsize: 16,
      writes: [
        {
          // Same contract as msb-human-body / math-blaster-4-6, with one DK-specific
          // line: the Program Item Properties the disc's own setup writes carry
          // `Command Line: C:\DKMM\BODY\body.exe C:\` and `Working Directory:
          // C:\DKMM\BODY` (measured through the app 2026-12-08,
          // docs/screenshots/dk-human-body/91-item-properties.png), and BODY.EXE
          // started without that working directory exits before it paints — which is
          // exactly what a cold launch did before this line existed (88/89: Windows
          // came up with Program Manager minimised and no game window). So the batch
          // cds into the install directory before handing the app to WIN.
          path: 'c/W31APP.BAT',
          // The two `if not exist … copy d:\dkcode\…` lines put the ADPCM run-time in
          // place from the disc itself before Windows starts, so the SYSTEM.INI
          // registration below can never point at a file that is not there — not on
          // the very first boot (before the vendor wizard has copied anything), and
          // not on a machine whose guest tree lost the two files. The disc stays
          // mounted at D: for the game's own picture/sound folders anyway.
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nif not exist c:\\windows\\system\\msacm.drv copy d:\\dkcode\\msacm.drv c:\\windows\\system\\ >nul\r\nif not exist c:\\windows\\system\\msadpcm.acm copy d:\\dkcode\\msadpcm.acm c:\\windows\\system\\ >nul\r\nc:\r\ncd \\r\nif exist c:\\dkmm\\body\\body.exe cd c:\\dkmm\\body\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
      ],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
        { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
        // The ADPCM registration this disc's own setup writes, and the reason a cold
        // started BODY.EXE used to quit on 'The sound decompression software has not
        // been installed properly' (measured 2026-12-08, 331-dk-cold-40.png). Read out
        // of the guest, not guessed: the session that crossed the wizard held
        // c/WINDOWS/SYSTEM.INI at 2,276 B against the tree's 2,228 B, and the whole
        // difference was these two lines (`+48 B`), byte for byte what DKSETUP.MST's
        // CopyADPCMFiles sub writes (spikes/dk-inifix/README.md §1). `c:\W31APP.BAT`
        // copies c:\iniback\*.* over C:\WINDOWS at every start, so the ONLY place a
        // write like this survives is the INIBACK member itself — the mechanism
        // msb-solar-system uses (spikes/solar-zerokey). Windows 3.1's MMP reads both:
        // [drivers] WaveMapper names msacm.drv as the wave mapper, [MSACM] Install
        // names the codec it is to load.
        { key: 'WaveMapper', value: 'msacm.drv', section: 'drivers' },
        { key: 'Install', value: 'msadpcm.acm', section: 'MSACM' },
      ] }, {
        path: 'c/INIBACK/CONTROL.INI',
        // The same setup writes these three into C:\WINDOWS\CONTROL.INI (guest 4,070 B
        // vs the tree's 3,995 B = these lines and nothing else). CONTROL.INI is in
        // iniback too, so it is restored every boot like SYSTEM.INI. They are the
        // Control Panel half of the registration (the Drivers applet's description,
        // installability and related-driver map); shipped for completeness so the
        // guest after our boot equals the guest after the vendor's setup.
        set: [
          { key: 'msacm.drv', value: 'MS Audio Compression Manager', section: 'drivers.desc' },
          { key: 'WaveMapper', value: 'msacm.drv', section: 'Userinstallable.drivers' },
          { key: 'WaveMapper', value: '', section: 'related.desc' },
        ],
      }],
      autoexec: [
        'imgmount r -t ram -size 16384',
        // The destination the title's own Express installation really uses is
        // C:\DKMM\BODY, read out of the installed guest tree (the js-dos changes
        // zip listed `c/DKMM/BODY/BODY.EXE` plus C:\WINDOWS\BODY.INI and
        // C:\WINDOWS\SYSTEM\MSACM.DRV, 1,839,907 B of changes, 2026-12-08). The
        // setup script's `DEST$ = "C:\BODY"` is only the Custom-installation
        // default — Express roots it under the publisher folder DKMM. The `c:\` tail
        // is the argument the disc's own Program Manager item passes.
        'if exist c:\\dkmm\\body\\body.exe c:\\w31app c:\\dkmm\\body\\body.exe c:\\',
        'if not exist c:\\dkmm\\body\\body.exe c:\\w31app d:\\setup',
      ],
      mouseEmulation: 'integration',
    },
    coverFrom: 'DKMMTUHB',
    compat: {
      level: 'C5',
      saves: 'none',
      summary: 'Plays; opens on its own title menu about 35 seconds after Keep going, and has no saves.',
    },
  },
  {
    // Math Blaster for 1st Grade (Mindscape 1996), whose 16-bit Windows 3.1
    // binary MBJR.EXE (316,672 B) is on the retail disc and nowhere else. The
    // disc is a loose MODE2/2352 track dump, so there is nothing to unpack: the
    // builder reads its raw sectors (user data at +24) and re-frames them into a
    // clean 2048-byte-per-sector image, `isoFrom` (docs/adr/0017-generated-iso.md).
    // That drops the 300 run-out sectors the dump carries, keeps the disc's own
    // volume descriptor and directory records byte for byte, and hands imgmount
    // a `-t iso` image instead of a .bin whose framing DOSBox-X has to guess.
    // Round 2's "the retail bin has a corrupt PVD" reading was an offset bug: its
    // root record is at PVD 156, not 158, and reads root LBA 20 / 4096 bytes,
    // both-endian mirrors agreeing (research/win31-playtest.md §8).
    id: 'math-blaster-4-6',
    title: 'Math Blaster for 1st Grade',
    edition:
      'Math Blaster Ages 4-6 (Mindscape 1996, Windows 3.1 CD-ROM) — retail disc via Archive.org math-blaster-ages-4-6',
    year: 1996,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'math-blaster-ages-4-6',
        name: 'Math Blaster - Ages 4-6 (USA).bin',
        size: 302963472,
        sha1: '25a5f249a1bc88d1117248c238b591cf5c8f78cd',
        md5: '2ee1b35cf9dd8616685d74a6b70f52af',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
      {
        // DOSBox-X's own Windows 3.1 mouse driver, vendored from doslib
        // (LGPL-2.1; provenance and source offer: public/vendor/doslib/SOURCE.md).
        // Same-origin, fetched at install time and packed into the bundle by
        // `files` below — never fetched again at play time (ADR 0020).
        relayPath: '/vendor/doslib/dboxmpi.drv',
        name: 'dboxmpi.drv',
        size: 1470,
        sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
        role: 'extra',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        { drive: 'D', source: 'Math Blaster - Ages 4-6 (USA).bin', isoFrom: 'd', label: 'MB4_6' },
      ],
      // c:\WINDOWS\ is UPPERCASE on purpose (ADR 0020 §2 — the case bit).
      files: [{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }],
      backend: 'dosboxX',
      memsize: 16,
      writes: [
        {
          path: 'c/W31APP.BAT',
          // The `cd c:\MB4_6` line is this disc's own group-item Working Directory
          // (C:\MB4_6\, read out of C:\WINDOWS\MATHBLAS.GRP on 2026-12-09), and it is
          // load-bearing: the same command line launched from Program Manager's File ->
          // Run, i.e. from a foreign current directory, measures 'Application Execution
          // Error - Cannot find file ... (or one of its components)' - shots r-40 / r-41 in
          // docs/screenshots/math-blaster-4-6/. Same shape as dk-human-body's
          // `cd c:\dkmm\body`.
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nif exist c:\\mb4_6\\welcome.exe cd c:\\mb4_6\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
      ],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
        // section-aware (ADR 0020 §4): [boot.description] also has a mouse.drv line.
        { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
      ] }],
      autoexec: [
        'imgmount r -t ram -size 16384',
        // Probe a file Setup really writes, and launch the command the installed
        // Program Manager group item carries. Both read out of the guest tree after a
        // real install through the app (2026-12-09: c/WINDOWS/MATHBLAS.GRP,
        // c/MB4_6/WELCOM16.INI, the 35-entry changes ZIP):
        //   * Setup writes NO MBJR.EXE anywhere on C: - C:\MB4_6 gets WELCOME.EXE
        //     25,264 B, WELCOME.BMP, WELCOM16.INI, README.TXT, the icons and the
        //     RealKeeper records; the 16-bit game binary stays on the disc. So the old
        //     probe `if exist c:\mb4_6\mbjr.exe` could never be true and Setup re-ran
        //     on every launch - measured twice on 2026-12-09 (r-18 on one profile,
        //     r-42 on a second). It is also why the 2026-12-08 C5 entry only got into
        //     the game by cancelling Setup and double-clicking the group icon;
        //   * the group's game item is `C:\MB4_6\welcome.exe welcom16.ini`, working
        //     directory `C:\MB4_6\`, and WELCOM16.INI's DefaultPath=D:\ /
        //     DefaultCommand=D:\mbjr.exe D:\mbjr.bap is what starts the game off the CD.
        'if exist c:\\mb4_6\\welcome.exe c:\\w31app c:\\mb4_6\\welcome.exe welcom16.ini',
        'if not exist c:\\mb4_6\\welcome.exe c:\\w31app d:\\setup',
      ],
      // ADR 0020 integration route, like the other Win 3.1 titles (this disc IS
      // Win 3.1: MBJR.EXE is a native 16-bit NE binary expecting Windows 3.10,
      // compat JSON C8 forensics — no DOS fallback needed). No relative keys:
      // integration zeroes the mickey counters, so the route is owned fully.
      mouseEmulation: 'integration',
    },
    // Installed AND PLAYED through the app 2026-12-08 on the ADR 0020 integration route
    // (first run ever for this title): InstallShield wizard crossed by clicks, game
    // launched from its Program Manager group, name entered on the BlasterPal screen,
    // activities entered, own childproof exit answered YES, and a full browser restart
    // → Keep going re-boots to the same installed guest. research/compatibility/
    // math-blaster-4-6.json, C5.
    coverFrom: 'math-blaster-ages-4-6',
    compat: { level: 'C5', saves: 'native-fs', summary: 'Plays, saves, and keeps its saves after a restart.' },
  },

  {
    // Word Rescue, episode 1 of the shareware release: a spelling/reading game on
    // the Apogee (Duke Nukem I) engine, which is why the zip is one EXE plus
    // overlay/data/sound chunks and nothing else. Item file list read live
    // 2026-12-09 from https://archive.org/metadata/word-rescue-part-1sw-1992formgen-inc.educational
    // (the zip is the ONLY game file; sha1/md5 are Archive's own). The zip is flat,
    // so it mounts straight onto C: and `start` names WR1.EXE — the overlays
    // (WR1.1-7), word data (WR1.D0-D14) and Adlib sounds (WR1.S0-S14) must sit next
    // to the EXE, which a folder mount gives them. This item carries NO Emularity
    // hints (no `emulator`/`emulator_start` in its metadata), so Search would offer
    // no Install button for it: the curated card is the only way in.
    id: 'word-rescue-part-1',
    title: 'Word Rescue',
    edition:
      'Word Rescue — Part 1, shareware episode (FormGen 1992, DOS). Freeware shareware: 1 of 3 episodes.',
    year: 1992,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'word-rescue-part-1sw-1992formgen-inc.educational',
        name: 'WordRescue-Part1sw1992formgenInc.educational.zip',
        size: 313029,
        sha1: 'c2861a892614ce1d727775e3ad4048a63d347d4f',
        md5: 'fb02a81f044f660019416f089465b0be',
        role: 'game',
      },
    ],
    build: {
      mounts: [{ drive: 'C', source: 'WordRescue-Part1sw1992formgenInc.educational.zip' }],
      start: 'WR1.EXE',
    },
    coverFrom: 'word-rescue-part-1sw-1992formgen-inc.educational',
    // Measured through the app 2026-12-09 (research/compatibility/word-rescue-part-1.json):
    // installed in 32 s, played into the word game (42-back-to-play.png is the play field
    // with the target word `cup` and the empty letter slots), W opens its own word list,
    // arrows/Enter all move the picture 8-80 % against a 1.19 % idle control. No save:
    // the guest tree only ever carries an empty c/HIGH.WR1, and a cold restart asks the
    // player's name again — so C4, and C5 is NOT claimed on the busytown standard because
    // the child lands back at a name prompt, not in play.
    compat: {
      level: 'C4',
      saves: 'none',
      summary: 'Plays; type a name, then arrows and W. It asks the name again every time.',
    },
  },
  {
    // Cosmo's Cosmic Adventure, episode 1 of the Apogee shareware release. Unlike
    // Word Rescue this item DOES carry the Emularity hints (`emulator=dosbox`,
    // `emulator_start=cosmo1.exe`, `emulator_ext=ZIP`), so Search can install it;
    // the curated card copies exactly what `recipeFromArchiveItem` builds for it
    // (one C: mount + Archive's start string), the same way busytown-1993 does, so
    // a parent who finds it by card and a parent who finds it by search get the
    // same bytes. Flat zip: COSMO1.EXE + its VOL/STN data, plus the registration
    // nag programs (CATALOG.EXE, DEALERS.EXE) we never start.
    id: 'cosmo-cosmic-adventure-part-1',
    title: 'Cosmo\'s Cosmic Adventure',
    edition:
      'Cosmo\'s Cosmic Adventure — episode 1, shareware (Apogee 1992, DOS). Shareware: 1 of 3 episodes.',
    year: 1992,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'cosmo1-sw',
        name: 'cosmo1.zip',
        size: 508711,
        sha1: '7792d43e26b3387829d7529fcec3500a5bdf3faf',
        md5: '86c6d5256820b3ab44c16bf641750b4b',
        role: 'game',
      },
    ],
    build: {
      mounts: [{ drive: 'C', source: 'cosmo1.zip' }],
      start: 'COSMO1.EXE',
    },
    coverFrom: 'cosmo1-sw',
    // Measured through the app 2026-12-09 (research/compatibility/cosmo-cosmic-adventure-part-1.json):
    // installed in 30 s, main menu reached, B starts the level (04-right.png: the ship, the
    // platforms and the SCORE/HEALTH/BOMBS/STARS panel), and the game answers HELD keys —
    // ArrowRight 2500 ms changed 27.7 %, ArrowLeft 27.95 %, ArrowUp 29.42 %, against a 0.02 %
    // idle control — while a 30 ms tap changes under 0.6 %. It writes c\COSMO1.SVT (24 B) and
    // its own R)estore a Game answers 'One Moment' on a cold restart (81-after-restore.png),
    // but nothing non-trivial was in that save, so C5 is not claimed.
    compat: {
      level: 'C4',
      saves: 'native-fs',
      summary: 'Plays; hold the arrow keys to move (a quick tap is ignored). Shareware episode 1.',
    },
  },

  {
    // DK My Amazing Human Body (1997), a Windows 95 CD title, on the Windows 95 route of
    // docs/adr/0033: Archive.org's win95_in_dosbox drive is prepared once at install (the
    // disc's own Setup with QuickTime 2.1.2 and DirectX 3, High Color, the Sound Blaster's
    // resource conflict fixed) and the disc is the guest's second hard disk. MAHB.EXE only
    // runs from a drive Windows calls a CD-ROM, so the built disc carries a 9-byte patch of
    // its drive-type wrapper: drive D: answers DRIVE_CDROM (5), every other drive is asked
    // as before. Measured 2026-12-11 (docs/screenshots/dk-win95/): title, the name prompt,
    // Contents, "Take me apart". Nothing is saved between sessions, so not C5.
    id: 'dk-my-amazing-human-body',
    title: 'My Amazing Human Body',
    edition: 'DK My Amazing Human Body (DK Multimedia 1997, Windows 95 CD), on Windows 95 from Archive.org',
    year: 1997,
    platform: 'Win95',
    runtime: 'jsdos',
    sources: [
      WIN95_OS_SOURCE,
      {
        identifier: 'DKMMMAHB',
        name: 'DKMMMAHB.iso',
        size: 624_304_128,
        sha1: '7b5cdb440af983b06fc683b78783260184857a14',
        md5: '42cede05ac0ef979984a24410f54ab27',
        role: 'cd',
      },
    ],
    build: {
      win95: {
        os: WIN95_OS_FILE,
        osEntry: WIN95_OS_ENTRY,
        cd: 'DKMMMAHB.iso',
        label: 'DKMMMAHB',
        patches: [
          // cmp esi,1 / jne / xor esi,esi  ->  cmp bl,'D' / jne / mov al,5 / mov esi,eax
          { path: 'DKCODE/MAHB.EXE', offset: 0x7e92c, expect: '8bf083fe01750233f6', replace: '80fb447502b0058bf0' },
        ],
        extraFiles: [{ path: LRPC_RUN_REG, text: runAtStartupReg('D:\\DKCODE\\MAHB.EXE') }],
        prepare: DK_MAHB_PREPARE,
        expectOnC: ['WINDOWS/SYSTEM/WING32.DLL'],
      },
    },
    coverFrom: 'DKMMMAHB',
    compat: {
      level: 'C4',
      saves: 'none',
      summary: 'Plays on Windows 95. The first install takes about ten minutes; nothing is kept between sessions.',
    },
  },

  {
    // Puzzle Bobble 2X for Windows 9x (Taito 1998) on the ADR 0033 Windows 95 route. The disc's own
    // Setup (InstallShield + DirectX 5) runs through the generic Try it script. Two fixes, both
    // measured 2026-12-19 (research/compatibility/puzzle-bobble-2x-win95.json):
    //  - PUZBOB.EXE only accepts a drive Windows calls a CD-ROM, then opens <drive>\PB2.WRI; the patch
    //    offers every drive to that marker test, so D: as a hard disk passes (docs/research/pb2-cdcheck.md).
    //  - Its music is CD audio, which a disc mounted as a hard disk cannot play, so PB2OPT.REG turns music,
    //    CD and joystick options off and sound effects on (both key spellings the game reads and writes).
    //    Sound was off at first because the title hung on the Taito logo waiting on a DirectSound status
    //    (docs/research/pb2-hang.md); that wait was the Sound Blaster IRQ mismatch of docs/adr/0037, and on
    //    IRQ 7 a fresh install with sound on plays past the logo into a round (2026-12-19). C4.
    id: 'puzzle-bobble-2x',
    title: 'Puzzle Bobble 2X',
    edition: 'Puzzle Bobble 2X (Taito 1998, Windows 9x CD), on Windows 95 from Archive.org',
    year: 1998,
    platform: 'Win95',
    runtime: 'jsdos',
    sources: [
      WIN95_OS_SOURCE,
      { identifier: 'PuzzleBobble2Win9X', name: 'puzzle-bobble-2x-win.bin', size: 417_155_424, sha1: '5d25f405002bf0bb06de76594d972b967de7057f', role: 'cd' },
    ],
    build: {
      win95: {
        os: WIN95_OS_FILE,
        osEntry: WIN95_OS_ENTRY,
        cd: 'puzzle-bobble-2x-win.bin',
        label: '',
        patches: [{ path: 'DATA/PUZBOB.EXE', offset: 0x1d61f, expect: '0575', replace: '0074' }],
        extraFiles: [
          { path: LRPC_RUN_REG, text: runAtStartupReg('D:\\DATA\\PUZBOB.EXE') },
          { path: 'LRPC/PB2OPT.REG', text: 'REGEDIT4\n\n[HKEY_LOCAL_MACHINE\\SOFTWARE\\Gamebank\\Puzzle Bobble 2\\1.0]\n"OPT_SOUND"=dword:00000001\n"OPT_MUSIC"=dword:00000000\n"OPT_CDR"=dword:00000000\n"OPT_JOY1"=dword:00000000\n"OPT_JOY2"=dword:00000000\n\n[HKEY_LOCAL_MACHINE\\SOFTWARE\\Gamebank\\Puzzle Bobble 2X\\1.0]\n"OPT_SOUND"=dword:00000001\n"OPT_MUSIC"=dword:00000000\n"OPT_CDR"=dword:00000000\n"OPT_JOY1"=dword:00000000\n"OPT_JOY2"=dword:00000000\n' },
        ],
        prepare: [
          ...genericWin95Prepare(true).slice(0, -1),
          { op: 'run', text: 'regedit /s d:\\LRPC\\PB2OPT.REG' },
          { op: 'shutdown' },
        ],
      },
    },
    coverFrom: 'PuzzleBobble2Win9X',
    compat: {
      level: 'C4',
      saves: 'none',
      summary: 'Bubble-popping puzzles on Windows 95, played with the arrow keys and Space. Sound effects, no music; nothing is kept.',
    },
  },

  {
    // The Magic School Bus Volcano Adventure (Scholastic / Microsoft / KnowWonder 2001), the first
    // Windows 98 recipe (docs/adr/0040). Its InstallShield Setup refuses Windows 95 ("requires
    // Windows 98 or later", research/compatibility/msb-volcano.json), so it installs onto Archive.org's
    // WinBox 98 SE drive, compacted to its used clusters at install. Setup is walked by keyboard;
    // Windows then starts MSBVolc.exe from the Run key. Nothing is saved between sessions, so not C5.
    id: 'msb-volcano',
    title: 'The Magic School Bus Volcano Adventure',
    edition: 'Scholastic\'s The Magic School Bus Volcano Adventure (2001, Windows 98 CD), on Windows 98 from Archive.org',
    year: 2001,
    platform: 'Win98',
    runtime: 'jsdos',
    sources: [
      WIN98_OS_SOURCE,
      {
        identifier: 'msb-volcano',
        name: 'MSB_VOLCANO.iso',
        size: 443_056_128,
        sha1: 'ba9871784a09993a748847c75f70e98f160dfeaa',
        md5: 'f1be62b11cce32317fb5a70de0ee634e',
        role: 'cd',
      },
    ],
    build: {
      win98: {
        os: WIN98_OS_FILE,
        osEntry: WIN98_OS_ENTRY,
        cd: 'MSB_VOLCANO.iso',
        label: '',
        extraFiles: [{ path: LRPC_RUN_REG, text: runAtStartupReg(`"${MSB_VOLCANO_EXE}"`) }],
        prepare: MSB_VOLCANO_PREPARE,
      },
    },
    coverFrom: 'msb-volcano',
    // Measured 2026-12-20 (docs/screenshots/win98-volcano/): installed from Add games in a fresh
    // profile, played from the kids' shelf: intro, the Name screen, Lava License, the bus. C4.
    compat: {
      level: 'C4',
      saves: 'none',
      summary: 'Plays on Windows 98. The first install takes about half an hour; nothing is kept between sessions.',
    },
  },

];

export function getRecipe(id: string): Recipe | undefined {
  return recipes.find((r) => r.id === id);
}
