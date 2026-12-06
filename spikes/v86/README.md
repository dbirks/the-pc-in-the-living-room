# Spike: v86 save-state round-trip across a real browser restart

Question: can v86 be our exact-resume runtime — does `save_state()` + `restore_state()` work when the
artifacts live in OPFS and the browser process is fully closed in between? (Findings + decision:
`docs/adr/0005-v86.md`.)

Guest: FreeDOS 7.22 floppy (free, 720 KB, `https://i.copy.sh/freedos722.img`). No proprietary images.

Run (from repo root):

```sh
bash spikes/v86/fetch.sh                                  # artifacts -> vendor/v86/ (gitignored, sha256-pinned)
( cd spikes/v86 && node server.mjs & )                    # static server on 127.0.0.1:9723
SPIKE_URL=http://127.0.0.1:9723 pnpm exec playwright test --config spikes/v86/playwright.config.ts
```

Last full run (i7-7700, Chromium 1255 via Playwright, x2 reruns from clean profile): `2 passed` (~51 s).
Screenshots land in `.artifacts/0*.png` (gitignored here). Measured: state 4,387,356 B raw / 0.82 MiB
gzip for a 32 MiB RAM guest; restore init 85–148 ms.

Gotchas recorded the hard way: `keyboard_send_text` needs a per-char delay and maps `\n` (not `\r`) to
Enter; `echo x > f` OOMs on this 720 KB boot floppy (we create files with `debug.com` instead);
`loaded()` matters — the `V86` constructor's init is async, so we wait for the
`emulator-loaded` listener before `run()` (see `index.html`).
