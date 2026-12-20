# Spike: Windows 98 SE in js-dos 8.5.4's DOSBox-X backend (2026-12-20)

**Verdict: Windows 98 SE boots to its desktop in ~20 s (1024×768, High Color) from Archive.org's
`windows-98-in-dosbox-x` drive once it is compacted to its used clusters, and MSB Volcano Adventure's
InstallShield Setup (which refuses Windows 95) installs and starts the game. `docs/adr/0040` records it.**

| Thing | Result |
|---|---|
| OS image | `windows-98-in-dosbox-x` / `WinBox 98 SE.zip`, 701,683,555 B, sha1 `beec94f0…5e97560`; member `WinBox 98 SE/windows98.img`, 4,293,596,672 B, **Deflate64 (zip method 9)**. MBR type 0x0B at LBA 63; FAT32, 4 KiB clusters, 1,047,294 clusters, **75,100 used (307.6 MB)**; its own conf mounts it with `-size 512,63,255,522`. |
| Why compact | js-dos holds every disk in memory (`initFs`); sockdrive streaming is not usable for this image unmodified (32-bit byte offsets at 4 GiB, no cache eviction, its converter takes two template sizes only; `~/.cache/rl-work/sockdrive-research/FINDINGS.md`). |
| Compacted drive | `tools/compact.py` (reference) and `src/runtime/fat32compact.ts` (the app): allocated clusters renumbered densely in order, FATs/FSInfo/backup boot/dir entries rewritten, 128 MiB headroom → **444,165,120 B, `-size 512,63,255,54`**, sha256 `5d478326…3ba` from both implementations. `tools/verify.py`: chains, FSInfo, C:\ and C:\WINDOWS listings and 206 files byte-identical to the original. |
| Boot | `player.html?geom=512,63,255,54&mem=128` → desktop with "Welcome to Windows 98" and an open Demos folder (~100 MB of Microsoft demo installers); heap 491 MB with C: only, 949 MB with the 447 MB Volcano D:. |
| Volcano | D: built by the app's own FAT16 builder (`tools/mkd.ts`, bundle with rolldown). `d:\install\setup.exe` from Start ▸ Run: Welcome, Licence, PID, Destination, Program Folder by Enter; copy behind a still splash; "Product Registration" ▸ `n`; Setup Complete: Tab Tab Space unticks "Run…", Enter = Finish. With "Run…" left ticked it starts the game: Microsoft and KnowWonder logos, then the underwater volcano intro. Game: `C:\Program Files\Microsoft Kids\Scholastic's The Magic School Bus Volcano\MSBVolc.exe`. |
| Gotchas | The spike's `page.keyboard.type` loses Shift (`*`→`8`, `~`, `"` lost): send `Shift+Digit8` etc. A stray Alt+F4/Escape leaves focus on the desktop, where typed text selects icons (opened MSN signup). Deleting `C:\WINDOWS\WELCOME.EXE` and `deltree C:\WINDOWS\DESKTOP\DEMOS` remove both boot windows for good. |

Run: build `~/.cache/rl-work/win98-dosboxx/www` (`jsdos/` = `public/vendor/js-dos`, `os/` = the images, these two
player files), `node server/serve.mjs --port 8832 --dir <www>`, then
`node drive.mjs --port 8832 --steps steps/boot.json --q 'geom=512,63,255,54&mem=128[&d2=/os/volcano-d.img]'`.
