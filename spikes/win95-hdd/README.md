# Spike: the DK disc as Windows 95's **second hard disk** (win95-hdd)

**Verdict: it works. `imgmount 3 dkdisc.img -t hdd -fs none` puts the disc's files
in front of the Windows guest as `DKMMMAHB (D:)`; the disc's own Setup runs from it,
the licence and the "more than 256 colors" advice follow, and the installer had copied enough to chain into the Apple QuickTime 32 licence (+255 s;
the click points past that licence were not mapped, so nothing beyond it was tested). ADR 0032's wall — no
CD device for a Windows guest — is bypassed, not broken: the disc stops being a CD.
The title screen was not reached. `docs/adr/0032` carries the numbers.**

Two traps for the next pair of hands: (1) `untilDesk` only works if the step list
starts the watcher (`{"watch": true}`) first, or you will log a boot that never
happened while the guest is five installer pages deep; (2) the key sender eats `:`,
so `d:\` arrives as `d;\` in the DOS box *and* the Run dialog — drive the guest with
mouse clicks and arrow keys, or the disc's own autorun.

## Files here

| File | What |
|---|---|
| `mkfat.py` | ISO 9660 reader + hand-written MBR/FAT16 writer (stdlib only). Streams the ISO, no scratch extraction: `python3 -u mkfat.py --iso DKMMMAHB.iso --out dkdisc.img --label DKMMMAHB --margin 1.01` |
| `checkfat.py` | independent reader: re-reads the image, checks every file's size and three content windows against the ISO, cross-reads with `../win95-dosboxx/fat16.py` |
| `player.js` | patched copy of `spikes/win95-dosboxx/player.js`: `?hdd2=/os/dkdisc.img&hdd2Flags=…&hdd2Cmd=…&cd=none` |
| `steps/*.json` | `probe-shell` (shell only), `probe-letter` (`-fs fat` by letter), `boot-mycomputer`, `g1`…`g7` (boot → My Computer → Setup walk) |
| `shot.py` | page shot → guest crop (`--gw 720 --gh 400` in text mode), `uv run --with pillow` |

## Reproduce

```sh
W=~/.cache/rl-work/win95-hdd-tree; export TMPDIR=$HOME/.cache/rl-work/win95-hdd/tmp
python3 -u $W/spikes/win95-hdd/mkfat.py --iso ~/retro-media/DKMMMAHB/DKMMMAHB.iso \
    --out ~/retro-media/DKMMMAHB/dkdisc.img --label DKMMMAHB --margin 1.01      # 0.5 s
python3 -u $W/spikes/win95-hdd/checkfat.py --iso …/DKMMMAHB.iso --img …/dkdisc.img   # RESULT: OK
mkdir -p $W/www/os && ln -f ~/retro-media/DKMMMAHB/dkdisc.img $W/www/os/       # + drive-c.img + vendor/js-dos
cp $W/spikes/win95-hdd/player.js $W/www/player.js   # the win95-dosboxx player.html + drive.mjs drive it
node $W/server/serve.mjs --dir $W/www --port 8829 &                             # COOP/COEP
cd $W && node drive.mjs --port 8829 --steps spikes/win95-hdd/steps/g4.json --q 'cd=none' --shots shots/g4
```

The autoexec that does it (see `player.js`): mount C: by number as usual, then
`imgmount 3 dkdisc.img -t hdd -fs none`, then `boot -l c`. No `-size`: DOSBox-X
probes the MBR/BPB ("auto" in its own listing) and reports the disk at IDE `1s`.
