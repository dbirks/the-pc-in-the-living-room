import type { Recipe } from './types';

/** Curated recipes for the target games. Filled in as each is verified (see research/compatibility/). */
export const recipes: Recipe[] = [
  {
    // Our own 584-byte DOS program (fixtures/dos-counter/, 0BSD): the pipeline
    // test, not a game. `e2e/play-dos.spec.ts` installs and plays it.
    id: 'dos-counter',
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
    // compat copied from research/compatibility/busytown-1993.json: boots to the map, and
    // every click probe at the town locations changed 0-1 % of the screen — no C4 yet.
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
    },
    coverFrom: 'msdos_Richard_Scarrys_Busytown_1993',
    compat: {
      level: 'C3',
      saves: 'unknown',
      summary: 'Starts; clicking not working yet',
    },
  },
  {
    // Archive.org `SOLARSYS_WIN` data area folder-mounted on D: as a labelled
    // CD-ROM. Our own ISO 9660 image of the same files (`isoFrom`, ADR 0017) was
    // built and run through the app: the media check on relaunch fails
    // identically, while the game boots ~75 s later and takes 264 MB instead of
    // 143 MB — so the folder mount stays. The published ISOs are well-formed
    // (round 2's "corrupt PVD" was an offset bug, research/win31-playtest.md §8);
    // next: install from item MSBSOLAR's own disc (different binaries).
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
      files: [{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }],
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
      ] }],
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
    coverFrom: 'MSBSOLAR',
    // Observed 2026-12-08 through this app on the ADR 0020 integration route:
    // Kids Setup crossed end to end by trusted clicks (first time for this title),
    // the installed group's game icon double-clicked into the game — which answers
    // its media check with "Problem loading or finding files" (repack content
    // mismatch, unchanged by the pointer route), the OK click takes, and a full
    // browser restart → Keep going re-boots to the same installed state. research/
    // compatibility/msb-solar-system.json, C3.
    compat: {
      level: 'C3',
      saves: 'none',
      summary: 'Setups and launches by clicking (ADR 0020 route, measured 2026-12-08), but the game stops at its own media-check error and never reaches gameplay; the repack\'s binaries are the standing blocker',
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
    compat: { level: 'C5', saves: 'snapshot', summary: 'Plays: setup wizard crossed by clicking, classroom reached, clicks take effect (measured through the app 2026-12-08, ADR 0020); app snapshot survives a full browser restart; no in-game activity scene entered yet, the game\'s own save untested, sound not verified' },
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
    // first boot through the app answered with the disc's own "Error" dialog — "CD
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
      // named by [boot] — c\WINDOWS\SYSTEM, the exact tree this zip boots.
      files: [
        { source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' },
        { source: 'win31-bloat.zip', path: 'c/WINDOWS/SYSTEM/MCICDA.DRV', member: 'WINDOWS/SYSTEM/MCICDA.DRV' },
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
        // `C:\MSKids\MSBOcean\System\`). A batch with labels is how that gets tried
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
        { key: 'CDAudio', value: 'mcicda.drv', section: 'mci' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
      ] }],
      autoexec: ['imgmount r -t ram -size 16384', 'c:\\w31go'],
      // ADR 0020 integration route, like the other Win 3.1 titles: absolute
      // pointing through DOSBox-X's integration device; no relative keys —
      // integration zeroes the mickey counters, so the route is owned fully.
      mouseEmulation: 'integration',
    },
    coverFrom: 'TheMagicSchoolBusExploresTheOcean',
    compat: {
      level: 'C4',
      saves: 'native-fs',
      summary:
        'Plays with broken sound: the MCICDA.DRV gate is closed (win31-bloat.zip fetched as a verified source, its one member packed by '
        + 'build.files[].member) and Kids Setup now completes by clicking — the game boots, the beach answers clicks, the diver\'s-licence '
        + 'screen takes a typed name and wrote its licence triplets; the data-only disc still dies with "CD Audio Error 26" before every '
        + 'audio track and the bundled Video-for-Windows installer reports Setup Unexpectedly Failed (measured through the app 2026-12-08)',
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
          text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
        },
      ],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
        // section-aware (ADR 0020 §4): [boot.description] also has a mouse.drv line.
        { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
        { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
      ] }],
      autoexec: [
        'imgmount r -t ram -size 16384',
        // Setup's own default destination, measured through the app 2026-12-08:
        // C:\MB4_6 (the earlier guess of c:\mbjr was wrong — the wizard's own
        // field said C:\MB4_6 and that is where MBJR.EXE landed).
        'if exist c:\\mb4_6\\mbjr.exe c:\\w31app c:\\mb4_6\\mbjr.exe',
        'if not exist c:\\mb4_6\\mbjr.exe c:\\w31app d:\\setup',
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
    compat: { level: 'C5', saves: 'native-fs', summary: 'Plays: setup clicked through, gameplay reached and answered by clicks, own exit dialog taken, install+progress survive a full browser restart (measured 2026-12-08, ADR 0020 route); sound not verified, no explicit in-game save — progress rides the guest tree and the app snapshot' },
  },
];

export function getRecipe(id: string): Recipe | undefined {
  return recipes.find((r) => r.id === id);
}
