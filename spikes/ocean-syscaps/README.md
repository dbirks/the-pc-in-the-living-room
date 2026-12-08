# ocean-syscaps — the two cheap levers against `CD Audio Error 26`, both run, neither produces a save

Task: make Ocean's own Save work by getting past what Error 26 disables, cheapest first —
(1) band.ini `syscaps=0` (+ `minimize=0`) shipped as a `writes` template with a `copy /y` in
`c\W31GO.BAT`, (2) a blanked `[mci] CDAudio` line — and ship only what gets further.

**Answer: the mechanism works and neither lever saves the diver, so nothing shipped.**
`syscaps=0` demonstrably reaches the guest (its band.ini read back with the new bytes) and
`minimize=0` really does change the launch — the cold session now lands on the game's own art
behind the dialog instead of an icon on the desktop, so the child needs **one** Enter, not two
— but the dialog still fires and the licence's SAVE still writes nothing. Blanking `[mci]
CDAudio` is worse than no help: the **disc's own Setup stub refuses again** and copies zero
bytes, so there is no install to launch at all. `compat.level` stays **C4**, `compat.summary`
is unchanged, and the recipe differs from HEAD by comments only.

## 1. Attempt 1 — band.ini `syscaps=0 minimize=0` (profile `~/.cache/rl-work/ocean-syscaps/p-ocean`)

Production build (`pnpm build`, served by `node server/serve.mjs --port 8774 --dir dist`),
driver `spikes/ocean-syscaps/run.mjs` (a copy of `spikes/dk-inifix/run.mjs`, which carries the
`bundle-member` phase), every phase bounded by `--timeout`, `df /home` 6.7 GB before the install.

| leg | result |
| --- | --- |
| install | two resumable legs (the first hit its 5.9-min watchdog mid-download, the second finished in 156 s): ISO 270,077,952 B digest-checked, bundle **273,789,754 B / 112 entries**, approved |
| the bundle carries the template | `--phase bundle-member --want c/band.tpl` → `c/BAND.TPL 176 B`, the disc's own `[init]`/`[info]` text with `syscaps=0`, `minimize=0` |
| Kids Setup | crossed exactly as ocean-c5 measured it: page 1 at 110 s (155 colours, 106,147 B), one page-pixel Continue (2.07 %), the copy ran (`522`, 122 colours, 114,998 B), the bundled VfW installer died, Program Manager at 286 s (68.72 %). Home persisted it: changes ZIP 6,231,146 B / **128 entries** |
| band.ini as **Setup** wrote it | `--phase member` → 176 B, `[init] … syscaps=2 minimize=1` + `[info] pid=36506-442-0433747`. **The pid differs from the one ocean-c5 read out of its own install (`-0025052`), so SETUP's `pid=` is per-install** — a `writes` template can flip `syscaps`/`minimize` truthfully but can never carry an installed file's pid |
| first cold attempt | `RuntimeError: unreachable` at the boot, the app's Trouble screen (`logs/`+`watchdog-play.png`) — the known flake of this box, 1 trap in the 3 sessions that booted Windows |
| **cold launch** | `Keep going` → **111 s** → `530-oc-cold`: `CD Audio Error 26 — The specified parameter is out of range for the specified command` **over the game's own title art** (130 colours / mean 80.5 / 173,536 B — the same picture c5-sweep's shot 322 put behind the dialog), i.e. **not** iconised on the desktop: `minimize=0` held. **Enter 1** → 82.04 % of the picture → the beach hub (`531`); Enter 2 was pressed on ocean-c5's recipe and moved 50.72 % more (the hub again) |
| into the licence | one click at guest (269,225) → page (555,375): 82.99 % turned, diver's licence up (`533`, 126 colours / 136,668 B); NAME `zoe` + Tab + AGE `8` painted (`534`, 2.31 %) |
| **the game's own SAVE** | click at guest (436,370) → page (833,617): **0.07 %** of the picture moved, the LOAD padlock is still drawn (`535-oc-saved.png`) — same nothing ocean-c5 measured |
| did the copy land? | **yes**: after Home the changes ZIP (6,250,040 B / 130 entries) holds `c/MSKIDS/MSBOCEAN/SYSTEM/BAND.INI` 176 B whose bytes are my template (`syscaps=0`, `minimize=0`, `pid=…0025052`) — so the `copy /y` ran and survived the boot, and *with the promise off* the title still raises Error 26 and still writes no player record |
| what the save would have looked like | no new `bd#####.PAG`, and the six disc-shipped `BD323xx` records are still 500 B `.STR` + 10 B `.GVD`. Against the post-Setup dump the only new members are `c/WINDOWS/REG.DAT` and `c/WINDOWS/MSACM.INI`, exactly ocean-c5's post-licence diff; the one other delta in the tree is `c/WINDOWS/WIN.INI` 4,018 → 4,065 B |

So `syscaps` is not the switch that gates Error 26 (nor the save): the value the disc ships is
ignored by the code path that raises it. What attempt 1 *did* buy is the cold launch: one key
instead of two, and the game on screen instead of a desktop icon — worth shipping on its own
only if the `pid` problem above is solved (see §4).

**The child's keys, counted.** From the shelf tap to a filled licence this run pressed 9 keys
and 3 clicks — but the *path* is 1 Enter + 1 click: the 9 are 2 Enters (the second one is what
`minimize=0` makes redundant, and the driver presses it on ocean-c5's recipe), 6 Backspaces
clearing the NAME box and 1 Tab to AGE; the `zoe`/`8` characters are typed, not counted as keys.
Shipped bytes still need the second Enter, because shipped band.ini still says `minimize=1`.

## 2. Attempt 2 — blank `[mci] CDAudio` (profile `~/.cache/rl-work/ocean-syscaps/p2`)

One-value edit (`{ key: 'CDAudio', value: '', section: 'mci' }`), rebuild, fresh profile,
install 359 s, approved. First boot, 110 s in: **the disc refuses.** `540-oc-setup1.png` is an
empty Program Manager behind `Error — CD Audio MCI driver not installed or there is no CD
present in your CD-ROM drive. Use Drivers Applet in Control Panel to install CD Audio MCI
driver if it is missing. Ensure you have your CD with The Magic School Bus Explores the Ocean
program inserted into your CD-ROM drive.` (21 colours, mean 164.5, 14,018 B — the 2026-12-07
fingerprint of the same gate at 14,062 B), Continue moves 0.07 % and the phase aborts on its
own assertion. `--phase changes` then reports **`changes files: []`** — no js-dos filesystem
save at all, i.e. Setup copied not one byte.

That answers the question as asked and kills the lever: with no CD-audio device declared, the
*game* is never reached, so it cannot "fall back silently and save". The `[mci]` line must stay
ON with `MCICDA.DRV` packed (ADR 0021's member mechanism), which is what the recipe ships and
what `band.test.ts` now pins.

## 3. Read off the disc, over HTTP Range only (no download)

* `spikes/ocean-c5/pull.mjs text /MSBOCEAN/BAND.IN_` → the 178-byte template, byte-exact
  (`od -c`): `[init]` / `main=>C:\MSKids\MSBOcean\System\FC\;!C:\MSKids\MSBOcean\System\;!D:\MSBOcean\;`
  / `user=>C:\MSKids\MSBOcean\System\` / `syscaps=2` / `minimize=1` / blank line / `[info]` /
  `pid=36506-442-1234567`, CRLF throughout. My template is those bytes minus the blank line
  (which is why both files are 176 B once SETUP rewrites them) with the two flags flipped.
* `/README.TXT` (8,590 B): the only audio advice is *"An error message about sound may indicate
  that your sound driver is either not installed, not installed correctly, not configured
  correctly, or is in use."* — the disc documents no syscaps key and offers no CD-less fallback.
* `/MSBSEA.HLP` (204,228 B): 2,222 strings, and only `loaded` / `Microsoft Download Service`
  match `sav|licen|slot|load|diver|record` — the help body is compressed, so the game's own
  save instructions are not readable this way.
* KB Q140768 (read in full) is the one document that says how Ocean is supposed to save: *"In
  the front of the bus, click Quit, and then click Save Game, and click on a box to save the
  game into"* — a *position* save, which no round of this title has ever reached, because a
  diver cannot be placed without the licence record. Q150414 confirms a licence is the
  `bd#####.{gvd,pag,str}` triplet under the Band `user=` dir, and the shipped tree has six
  `.STR`+`.GVD` pairs with **no** `.PAG` among them: nothing has ever been written into a slot.
* The pinned `public/vendor/js-dos/emulators/wdosbox-x.wasm` really does take the switch: its
  shell help text carries `COPY [/Y | /-Y] source [+source [+ ...]] [destination]` and
  `/Y Suppresses prompting`, so `copy /y … >nul` in the boot batch is the guest's own command.

## 4. For the next round, in this order

1. **The disc, not band.ini.** The only measured way to make the title's audio promise true in
   this emulator is still the redump cue/bin (`magic-school-bus-ocean/MSEO101__01.zip`,
   321,422,934 B, still mirrored at `~/retro-media/msb-ocean/`): zero Error-26 dialogs on six
   cold launches (round 7). Its blocker is the wasm abort 14-17 s into that boot (round 8), so
   attack *that* — `machine=svga_t8910` / `vga=6` / `output=texture`, or a `[mixer]`/`[sdl]`
   key in the builder spec — with a 3-5 min watch after the launch and clicks into the beach.
2. **If someone still wants `minimize=0`** (one Enter instead of two, game never iconised):
   it needs a way to edit band.ini that does not overwrite SETUP's per-install `pid=`. That
   means either a builder hook that patches a *file the guest writes after install* (the
   `writes`+`copy` route can only replace whole files), or a template whose `[info]` section is
   omitted — which must be measured, not assumed.
3. `c/WINDOWS/CONTROL.INI` 4,122 → 3,995 B and `SYSTEM.INI` 2,470 → 2,349 B across the boot:
   msb-ocean has the **dk-inifix** problem too — SETUP's ACM/msacm registration is wiped by
   `c:\W31APP.BAT`'s every-boot `copy c:\iniback\*.* c:\windows\`, and `MSACM.INI` is created
   afresh each session. Ocean's `Internal error #%d`/sound strings make that worth a look
   before blaming the audio gate on the missing Redbook tracks alone.

## 5. Files

`run.mjs` (driver copy of dk-inifix's), `band.test.ts` + `vitest.config.ts` (pins what this
round measured: the `[mci]` line stays ON with its driver packed, no band.ini override ships),
`steps/setup.json` (`520…526`, attempt 1's wizard), `steps/setup-a2.json` (`540…541`, attempt
2's refusal), `steps/cold-licence.json` (`530…535`), `steps/licence-ref.json` (ocean-c5's for
comparison), `logs/` (setup/cold/changes logs and the post-save guest tree list).
Screens: `docs/screenshots/msb-ocean/520…541` +
`guest-tree-…-syscaps.txt`.
