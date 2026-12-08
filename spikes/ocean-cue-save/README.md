# ocean-cue-save — does Ocean's own SAVE work on the mixed-mode disc?

Question (from the shipped-ISO wall): on the data-only ISO the diver's-licence SAVE writes
nothing (`spikes/ocean-c5/README.md`). The redump mixed-mode cue closes the `CD Audio Error 26`
gate. Did the SAVE work once the disc's audio was real?

**Answer: no. Five surviving cue launches painted the licence, took `zoe` and `8`, and the game's
own SAVE still wrote zero player bytes — the identical ISO failure, with the audio error gone.** Nothing shipped; `compat.level` stays **C4**.

## 1. The cue variant, and how it was installed

Production build (`pnpm build` exit 0) served by `node server/serve.mjs --port 8781 --dir
~/.cache/rl-work/ocean-cue-save/webroot`, profile `~/.cache/rl-work/ocean-cue-save/p1`,
`df /home` 6.9 GB before the install, `ulimit -c 0`, every browser run under `timeout 900`,
one profile at a time. The recipe diff (`cue-recipe.diff`, reverted — `src/` is byte-identical
to HEAD):

```ts
- identifier: 'TheMagicSchoolBusExploresTheOcean', name: 'The Magic School Bus Explores the Ocean.iso',
- size: 270077952, sha1 '4335cabd…', md5 'b9be3325…'
+ relayPath: '/fixtures/MSEO101__01.zip', name: 'MSEO101__01.zip', size: 321422934,
+ sha1 'a47c60c5c7d40dcbd8ff67cf34770675c0759410', md5 '28686e3a862af63bd024c48fbfea395b'
- { drive: 'D', source: '…Ocean.iso', as: 'MSEO.IMG', iso: 'd/MSEO.IMG' }
+ { drive: 'E', source: 'MSEO101__01.zip' },
+ { drive: 'D', source: 'MSEO101__01.zip', iso: 'e/MSEO101__01.cue' },
```

To ship it, put back `identifier: 'magic-school-bus-ocean'` in place of the `relayPath` line —
the `relayPath` was only how this round served the **already-mirrored** 321,422,934-B dump
(`~/retro-media/msb-ocean/MSEO101__01.zip`, sha1 re-verified before the install, hardlinked into
the scratch webroot) so the round did not re-download 321 MB and did not put media in the repo.
Same-origin `/fixtures/` is a source prefix the app already accepts (`installer.ts
SAME_ORIGIN_SOURCE_PREFIXES`) and the digest was still checked while streaming.

Install 39 s (local mirror); approved to the shelf; the bundle the app built reads
`mount c c / mount e e / imgmount d e/MSEO101__01.cue -t cdrom / imgmount r -t ram -size 16384 /
c:\w31go` (`--phase bundle-member --want .jsdos/dosbox.conf`). Kids Setup crossed off the real
disc — page 1 (shots 700), Continue 2.22 % (701), the copy ran (702, 122 colours / 115,015 B),
the disc's VfW installer died again (703-705), Program Manager (706, 68.72 %) — and Home
persisted it: changes ZIP **6,231,146 B / 128 entries**, 98 under `c/MSKIDS/MSBOCEAN`,
`BAND.INI` 176 B, the six disc `BD323xx` records at 500 B `.STR` + 10 B `.GVD`, zero `bd#####.PAG`.

## 2. Seven cold launches, table

Driver `drive.mjs` — a copy-free new runner that holds ONE browser session open and takes JSON
commands from an inbox, because on this disc nobody knew which video mode msbsea would take and
the phase-per-process model cannot look at a screenshot mid-launch. Guest↔page box measured per
launch: `left=108 top=0 scale≈1.664`, aspect 1.333 — a 640x480 guest, NOT the 720x400 round 7
reported. Abort time is seconds after the `Keep going` tap.

| leg | abort | reached | SAVE picture moved | after Home, the changes ZIP |
| --- | --- | --- | --- | --- |
| oc1 | none | boot desktop+icon (116 s) → hub on ONE Enter, 83.09 % (712) → licence, 82.94 % (714) → `zoe` + AGE 8 painted (716, 2.3 %); the Face press moved 0.07 % | 0.08 % (720) | 6,250,041 B / **130 entries**, no `.PAG`, `BD323xx` still 500+10 |
| oc21 | none | same, 83.16 % / 82.95 % / 2.3 % | 0.10 % (721-saved) | same 6,250,041 B / 130 |
| oc31 | none | same, 82.97 % / 2.3 % | 0.08 % (731-saved) | same 130 entries |
| oc41 | **ABORT 11 s**, `RuntimeError: null function` | nothing — the app answered with its own Trouble card (741-boot, 116 colours / mean 238 / 30,870 B), not a black canvas | n/a | not reached |
| oc51 | none | same path; SAVE **twice**, then the pink EXIT | SAVE 0.10 %, SAVE-again 0.02 % (751-saved2), EXIT 0.10 % (751-exit) — no Quit card | same 130 entries |
| oc61 | **ABORT 13 s**, `RuntimeError: unreachable` | nothing (761-boot is the Trouble card again) | n/a | not reached |
| oc71 | none | same path, and the blue `DIVER'S LICENSE` card (the *place* action) pressed after the SAVE | SAVE 0.10 %, card 0.10 % (771-card), LOAD again 0.07 % (771-load2) | same 130 entries |

Ten `bd*.PAG` files sit in every dump, at the same sizes, before and after every SAVE press: they
are the disc's own art under `SYSTEM/FC/` and the numbered media cache, not player records, and
the record of this round is that their count and sizes never moved (spikes/ocean-cue-save/guest-trees/).

**Every cold launch opened the licence with an empty NAME box and LOAD padlocked** (771-licence
is leg 7's licence after five legs each pressed SAVE and went Home) — so `zoe` was never offered
on a restart, and there was never a `Quit → Save Game` card to reach.

* **Abort rate on the cue disc: 2 of 7 (29 %)**, both `RuntimeError` in the boot at 11-13 s after
  the tap — the same boot-flake family rounds 5-8 log for this box, and since 68fef23 the child
  lands on the app's Trouble screen rather than a frozen black canvas (741/761).
* **`CD Audio Error 26`: zero dialogs in 7 cold launches and the first boot.** The gate round 7
  closed stays closed, and it is confirmed *not* the save switch: five survivors, one licence
  flow each, still not one `bd#####.PAG`.
* The post-SAVE ZIP differs from the post-Setup baseline by `c/WINDOWS/REG.DAT` (new, 18,813 B),
  `c/WINDOWS/MSACM.INI` (new, 58 B), the boot's INI restore (`CONTROL.INI` 4122→3995,
  `SYSTEM.INI` 2470→2349, `WIN.INI` 4018→4066) and **byte-identical `BD323xx` sizes** — the exact
  ocean-c5 post-licence diff, reproduced on the real disc. Dumps in `guest-trees/`.
* OPFS stayed at usage 1,085,216,202 B against a 11.8 GB quota with `persisted: false`; /home
  went 6.9 → 6.0 GB free during the run and the bundle survived all seven legs (no eviction).

## 3. What that means for shipping the cue disc

Not on this evidence. The mixed-mode disc buys one Enter instead of two and no Error-26 dialog,
and it costs this round a boot-abort rate of **2 of 7 (29 %)** — pooling every cue-disc cold launch
recorded on this box (5 of 6 in round 7, 3 of 6 in round 8, 2 of 7 here) **10 of 19 ≈ 53 % of them
die in the boot**, against one trap in six sessions for the shipped ISO in ocean-c5 — plus 321 MB of
media and a 325 MB bundle. What it does NOT buy is the thing at stake: a saved diver. The save is
gated by something other than `CD Audio Error 26`, and the next lever is msbsea's own licence-slot
code, not the disc.

## 4. Files

`run.mjs` (from ocean-syscaps: install/play/changes/member/bundle-member + the stale-SW flush),
`drive.mjs` (the inbox-driven single-session runner), `seq.sh`/`seq2.py` (the launch→licence→SAVE
path, `seq2` splices extra steps before Home), `steps/setup.json`, `cue-recipe.diff`,
`guest-trees/` (the post-Setup and five post-SAVE listings), `app-results/` (the install/changes
records; the tracked `result-*.json`/`00-library.png` in `docs/screenshots/msb-ocean/` were
restored to HEAD so this round leaves only 7xx screenshots there).
