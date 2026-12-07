# spikes/win31 — Windows 3.1 titles through the app

Driver scripts for the Windows 3.1 CD-ROM titles (`msb-solar-system`, `msb-human-body`,
`msb-ocean`, `math-blaster-4-6`): boot a Windows 3.1 folder mount in js-dos 8.5.4's DOSBox-X
backend, install a title through the app, click/keys into it, save, restart, check persistence.
Raw log + verdicts: `research/win31-playtest.md`. Nothing here is app code; `out/` and `.p*/`
(browser profiles with OPFS) are gitignored.

| file | what it answers |
| --- | --- |
| `conf.mjs` | mirrors `src/runtime/jsdos-builder.ts`'s `dosboxConf`/`autoexecLines`/`startLines` so a spike bundle's `.jsdos/dosbox.conf` is byte-identical to the app's |
| `mk-bundle.mjs` | build a `.jsdos` from local archives + a spec json (same drive folders the builder uses) |
| `player.html` | bare js-dos host exposing `window.__ci` (fsTree/fsReadFile/sendMouseMotion/screenshot) and a sound meter |
| `drive.mjs` | spike driver: steps file (click/steer/key/shot/restart/pixel-diff), persistent profile |
| `compare-conf.mjs` | diff `conf.mjs` against the real `dosboxConf` sliced out of `src/runtime/jsdos-builder.ts` (run this after touching either) |
| `check-conf.mjs` | the same diff against `.jsdos/dosbox.conf` inside the bundle the *app* wrote into OPFS |
| `app-play.mjs` | the product loop: password → Add games → Recommended → Install → approve → shelf → play → steps → Home(save) → restart → Keep going |
| `dump-changes.mjs` | list js-dos' changes ZIP out of OPFS = the installed file tree + the save's real cost |
| `mouse-probe.mjs`, `cdp-pointer.mjs` | does pointer input reach the guest? (measured: no — see the log §4a) |

## Run

```bash
pnpm build && node server/serve.mjs --port 9631 --dir dist   # the app, with the Archive relay
python3 -m http.server 9613 --bind 127.0.0.1                 # spike page + spike bundles (repo root)

node spikes/win31/mk-bundle.mjs spikes/win31/out/win31-patched.jsdos spikes/win31/steps/boot-patched.json
node spikes/win31/drive.mjs --target spike --bundle out/win31-patched.jsdos \
     --steps spikes/win31/steps/win-boot.json --shots /tmp/w31/shots

node spikes/win31/app-play.mjs --game msb-solar-system --phase install --shots docs/screenshots/msb-solar-system
node spikes/win31/app-play.mjs --game msb-solar-system --phase play --steps spikes/win31/steps/ss-install-full.json \
     --shots docs/screenshots/msb-solar-system
node spikes/win31/app-play.mjs --game msb-solar-system --phase restart --steps spikes/win31/steps/ss-restart-launch.json \
     --shots docs/screenshots/msb-solar-system
node spikes/win31/dump-changes.mjs --game msb-solar-system --port 9631
```

Phases are separate on purpose: a failed click must not cost a second 140 MB install, and a
`restart` phase is what actually proves persistence (same profile dir, new browser process).
`steps/*.json` carry the recipe `build` objects too (`recipe-msb-solar-system.json`) — that pair is
what `check-conf.mjs` diffs against the bundle the builder produced, so a builder change that
alters a Windows recipe fails loudly here instead of silently at play time.
