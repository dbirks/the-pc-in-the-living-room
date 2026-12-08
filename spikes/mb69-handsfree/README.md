# mb69-handsfree — can Math Blaster Ages 6-9 open to its player list with no keys and no clicks?

2026-12-08. The C5 record says the title plays and a child's player record survives a browser restart, but the child still
walks the Atlas launcher to get there: `atMenu` → Alt+F → Enter → the File Name field → `megamb.bap` → Enter (6 keys, 6
clicks, 218 s). This round looked for a recipe-level chord that skips that, **measured three candidates through the app, and
shipped none of them** — for this title `src/catalog/recipes.ts` is back at HEAD (only a comment was added).

## 1. What the launcher's own bytes say

`rawiso.mjs` re-frames the local mirror (`~/retro-media/math-blaster-6-9/MB69.bin`, a loose MODE2/2352 track: 24 B of raw
header per 2048 B of data) into a logical volume and hands it to the shared `spikes/win31-vfw/lib.mjs` ISO/NE readers;
`ctx.mjs` prints the printable neighbourhood of a byte pattern, which is how a string gets attributed to the code that reads
it. Nothing was downloaded again; the mirror's sha1 is checked by every install below.

| read | result |
| --- | --- |
| `MATH1/MATHB16.INI` (920 B, off the disc) | `[Math16]` holds **`;DefaultBap=c:\math1\qatest\resources\megamb.bap`** — the vendor's own auto-open key, shipped commented out and pointing at a development path |
| `MATH1/MATHB16.EXE` @63578 | the literal **`DefaultBap`** in one string block with `atMenu`, `atDesktop`, `DaSceneWindow`, `ATLASRES.DLL`, `Automation`, and the error `Cannot locate the file: '%s' / Please insert CD or fix command line.` — the launcher takes its app file from that key **or from its command line** |
| `MATH1/MEGAMB.BAP` | `IntroVideo`, `IntroVideo4`, `PlayIntroAgain` — the intro is a scene of the *app*, not of the launcher |
| `MATH1/README.TXT` | "For notes on using the Blaster Launcher, refer to the ReadMe file located in the 'Launcher' folder" — **this disc has no Launcher folder** (whole tree listed); `MANUAL/` is the HTML manual and `SUPPORT/EREG` is Sierra's electronic-registration installer |
| `MATHB32.EXE` (the 32-bit twin) | the same block under `Software\Davidson`, so the 16-bit INI shape was worth driving |

## 2. The three chords, driven through the app

Production build (`pnpm exec vite build`, `node server/serve.mjs --port 8771 --dir dist`), one fresh profile per candidate
under `~/.cache/rl-work/mb69-handsfree/`, installed from Recommended in 82 s / 128 s / 135 s with the installer's own digest
check. The driver is `run.mjs` = `spikes/c5-sweep/run.mjs` **minus the driver's own forced canvas click at (20,20)** — a
zero-key/zero-click claim must not contain a click the driver pressed — plus a shelf reload for the dead-service-worker state
that cost one phase. Screens: `docs/screenshots/math-blaster-6-9/330…393`.

| # | chord | what the child sees | the numbers |
| --- | --- | --- | --- |
| A | `c:\w31app c:\math1\mathb16.exe c:\math1\megamb.bap` (WIN hands the rest of its command line to the program) | **the launcher is gone** — the title's own intro, by itself, no keys | 25 s: 122 colours / mean 76.3 → 55 s: 116 / 82.1, **80.52 % of the picture moved**. Then it stops: the *same* 150,737 B frame at 60 / 100 / 150 / 245 / 290 s, idle **0.00 %**; Space 0.00 %, Enter 0.00 %, click (320,240) 0.01 %, click (110,430) 0.08 % |
| A2 | A plus `if exist c:\math1\mathb16.exe cd c:\math1` in `c\W31APP.BAT` (the `dk-human-body` precedent — a Win 3.x file dialog changes the process CWD, a command-line launch does not) | the same stall: **the working directory is not what the intro needs** | 25 s colours=147 / mean 88.7 → 55 s the same 150,737 B frame, 0.00 % until 274 s; one click 92 s in still moves 0.01 % |
| B | the vendor's key, `[Math16] DefaultBap=c:\math1\megamb.bap` uncommented, bare launch line | **`atMenu` over the Program Manager desktop**, exactly as today | 20 colours / mean 160.8 / 9,507 B, 0.00 % over 30-150 s; two clicks 20 s apart → 0.01 % |

So the launcher knows both doors and neither lands a 7-year-old on the roster. **Candidate A is still the interesting
negative**: it is the first time this title has opened itself (one tile tap, no `atMenu`, no chooser, its own artwork
animating 25 s later), and it then dies on the intro instead of reaching the player list. The
`if not exist d:\math1\mathb16.exe goto setup` branch is untouched in every variant, so a machine whose copy-install cannot
run still walks into the disc's Setup.

## 3. Next lead (not this round's)

The gate is the **intro**, not the launcher: the app opens, the Cinepak intro animates for ~30 s from the tap, then holds one
frame forever. Every click so far landed on the *already frozen* frame (the first observation was at 25-95 s and the freeze
starts by ~55 s). So the cheap next test is a click at **30-45 s**, and if that is the gate the recipe-level answer is the
shipped `pointerFirstTapRetryMs` replay from `busytown-1993` rather than anything in `MATHB16.INI`. `Play Intro Again` in the
app's own menu says the intro is a scene the app knows about, so `MEGAMB.BAP`'s DATADICT is the other place to look. Do not
re-try the two chords above.

## 4. Files

| file | what it does |
| --- | --- |
| `rawiso.mjs` | list / dump / strings one file out of the raw-track mirror, read-only |
| `ctx.mjs` | the printable neighbourhood of a byte pattern, to attribute a string to its section |
| `run.mjs` | `spikes/c5-sweep/run.mjs` with the driver's forced canvas click removed + a shelf reload |
| `steps/zero-probe.json` | A: nothing pressed, timed shots 55-290 s |
| `steps/zero-then-one-click.json`, `steps/frozen-probe.json` | A: does any single key or click move the frozen frame |
| `steps/zero-B.json` | B: the INI key, nothing pressed, then two clicks |
| `steps/zero-C.json`, `steps/click-during-intro.json` | A2: the `cd` fix, and one click 92 s in |

Every phase took `--timeout` (280-400 s); one hit it (candidate B, correctly — `atMenu`, unchanged). Traps: 1 of 4 play
sessions died with the title's known `RuntimeError: unreachable` and no screenshots; the retry worked.
