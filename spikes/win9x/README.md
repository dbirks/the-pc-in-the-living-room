# Win9x spike (milestone 6) — how to run

Everything here is self-contained; media lives **outside** the repo under
`~/retro-media/` (`$MEDIA_ROOT`).

```bash
cd spikes/win9x
bash fetch-v86-win98.sh                 # mirror the v86 Win98 SE guest + its state (300 MB)
curl -fsS -o ~/retro-media/math-blaster-4-6/MB_46.iso \
     https://archive.org/download/mb-46/MB_46.iso          # data-only ISO (90 MB)
node iso-ls.mjs ~/retro-media/math-blaster-4-6/MB_46.iso   # PVD/volume check
node server.mjs &                       # own origin, /vendor/v86, /vendor/js-dos, /media/*
node drive.mjs scenarios/a-boot-cold.mjs --profile .p-v86      # cold boot -> desktop -> snapshot
node drive.mjs scenarios/c-upstream-state.mjs --profile .p-v86 # restore upstream state, hot-plug CD
node drive.mjs scenarios/af-persist.mjs --profile .p-v86       # state size + restart round trip
node drive.mjs scenarios/b-dosboxx-boot.mjs --profile .p-jsdos # js-dos dosboxX, raw Win98 image
node drive.mjs scenarios/ac-install-open.mjs --profile .p-v86  # install attempt (see ADR: blocked)
```

Files:

| file | what |
| --- | --- |
| `fetch-v86-win98.sh` | mirror `https://i.copy.sh/windows98/<off>-<off+262144>.img` (v86 partfile naming) + `windows98_state-v2.bin.zst`; size/sha assertions |
| `server.mjs` | static server with Range/HEAD; maps `/vendor/v86`, `/vendor/js-dos` (from `node_modules/js-dos/dist`), `/media/* -> $MEDIA_ROOT` |
| `boot-v86.html` | v86 harness: `boot()`, `restore()`, `snapshot()`, screen/`cursor()` sampling, `memInfo()` (dirty-block introspection). Two mandatory workarounds documented in-file: `mouse_set_enabled(true)` after a state restore, and no `cdrom`+zstd-`initial_state` in one construction |
| `boot-dosboxx.html` | js-dos 8.5.4 harness (`backend:"dosboxX"`), `save()` parses the changes ZIP central directory and reports per-entry sizes |
| `drive.mjs` | scenario runner: PS/2 set-2 key tables, chords via the v86 bus, park+hop mouse walking with cursor-template closed loop, screenshot helpers, `METRICS` line |
| `make-image-bundle.mjs` | dependency-free STORE-only ZIP writer for a `.jsdos` bundle holding a raw hdd image |
| `iso-ls.mjs` | minimal ISO-9660 root reader (PVD `CD001`, Joliet SVD, entries, sector arithmetic) |
| `scenarios/*.mjs` | one file per experiment; names match the ADR evidence list |
| `shots/` | gitignored except the 6 key screenshots |

`--keep` leaves the browser open; `HEADED=1` runs headed; `CD_URL`/`CD_SIZE`/`CMD`/`STEP`
env vars re-target the install scenarios (e.g. `CD_URL=/media/mega-mb/MEGAMB.iso
CD_SIZE=409544704 CMD=d:\setup.exe`).
