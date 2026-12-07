# spikes/win31-pointer — can a Windows 3.1 guest be tapped without pointer lock?

The question ADR 0014 left open, answered with a real guest: yes, with relative mickeys, if every tap
first *anchors* the guest cursor against the top-left corner and then walks it to the tap. The decision
and every number in it — 2 guest pixels per mickey, moves chunked at 120, 150 ms between batches — are
in `docs/adr/0018-win31-relative-pointer.md`; what is and is not measured is in
`research/compatibility/msb-human-body.json`.

| file | what it answers |
| --- | --- |
| `mk-spec.mjs` | the spike's bundle spec: the recipe's Win 3.1 layout on C:, and the WIN.INI with (or without) the three mouse keys the builder now bakes |
| `measure.mjs` | the measurement: anchor, walk, find the cursor in the guest's own framebuffer, click real hotspots and diff against an idle control |
| `app-rel.mjs` | the runtime path through the *app*: install the dos-mouse fixture, patch its launch config the way the builder would, tap three points with real mouse events and read the block the guest painted |
| `../win31/mk-bundle.mjs` | used to pack those specs into `out/*.jsdos` (the win31 spike's tool, unchanged) |
| `../win31/player.html` | the js-dos host this drives: same `Dos()` options as the app, `window.__ci` exposed, `?capture=0` so the pointer is *not* locked |
| `evidence/` | the JSON + log + screenshots the ADR quotes. `out/` and the browser profiles are gitignored |

## Run

```bash
pnpm exec playwright install chromium
pnpm build && node server/serve.mjs --port 8743 --dir dist      # the app, for app-rel.mjs
python3 -m http.server 9681 --bind 127.0.0.1                    # rooted at the repo, for measure.mjs

node spikes/win31-pointer/mk-spec.mjs spikes/win31-pointer/out/spec-rel.json --ini patched
node spikes/win31/mk-bundle.mjs spikes/win31-pointer/out/rel.jsdos spikes/win31-pointer/out/spec-rel.json

node spikes/win31-pointer/measure.mjs --port 9681 \
     --bundle spikes/win31-pointer/out/rel.jsdos \
     --out spikes/win31-pointer/out/measure-rel.json

node spikes/win31-pointer/app-rel.mjs --base http://127.0.0.1:8743

`measure.mjs` boots Windows, which takes a couple of minutes on this box, then prints one line per
trial. Useful flags: `--scale` (guest px per mickey, default the measured 2), `--chunk`, `--flush`,
`--trials '[[100,400,120]]'`, `--hotspots '[["restore-box",595,5,1]]'`, `--profile p-rel2` (a fresh
browser profile: Windows keeps its state in OPFS, so a dirty profile is a dirty desktop).

The cursor is located by its own pixels, not by the DOM: `CommandInterface.screenshot()` is the guest's
framebuffer, and the arrow is the small white blob ringed in black on a desktop that otherwise never
moves. Where the arrow lands on a white window client it stops being visible to that test — the
`NOT FOUND` rows in `evidence/` are that, not a missing click; the click trials next to them opened the
menus they aimed at.

## Not done here, and why

The install this was built for — MSB Human Body, whose click-only setup wizard is the reason the mode
exists — never ran: at 3.5-4.4 GB free on a box shared by five workers, a 198 MB download plus the
bundle it becomes breaks this project's 4 GB floor. The keys are in the recipe, so the run is one
`spikes/win31/app-play.mjs --game msb-human-body` away on a machine with room.
