# spikes/win31-titles — Windows 3.1 P0 titles clicked through the app

Round: MSB Human Body / Solar System / Math Blaster 4–6, relative pointer (ADR 0018), 2026-12-07.
Full numbers live in `research/compatibility/{msb-human-body,msb-solar-system,math-blaster-4-6}.json`
(win31-titles entries). Human Body installed through the app (90 s, approved, Keep going survives);
the click-only Kids Setup wizard was NOT crossed: single-packet taps land exact at 1 px/mickey, every
≥2-packet walk drifts on this loaded box, and the recipe's `pointerScale: 2` does not match the app
route today. Solar/MB46 not installed: disk floor (3.7–4.3 GB free with ~5 workers).

| file | what it answers |
| --- | --- |
| `drive.mjs` | keeps ONE headless Chromium on a profile (Windows boots once) and takes JSON commands over HTTP: `start/unlock/game/click/shot/idle/diff/home/opfs/cachepatch/eval/fullshot/restartbrowser/quit`. Clicks are trusted `page.mouse` events in guest pixels. |
| `clusters.mjs` | connected-component diff of two canvas shots: where the guest cursor went (white-arrow clusters), print `tip` in guest px. The cursor is invisible over the Kids Setup speech bubble — land probes on grey. |

    node spikes/win31-titles/drive.mjs --profile <dir> --shots <dir> --port 9317 --base http://127.0.0.1:8744 &
    curl -s -X POST 127.0.0.1:9317 -d '{"c":"start"}'
    curl -s -X POST 127.0.0.1:9317 -d '{"c":"unlock"}'
    curl -s -X POST 127.0.0.1:9317 -d '{"c":"game","id":"msb-human-body"}'
    curl -s -X POST 127.0.0.1:9317 -d '{"c":"click","x":60,"y":40}'; sleep 25
    curl -s -X POST 127.0.0.1:9317 -d '{"c":"shot","name":"probe"}'

`cachepatch` string-replaces inside the workbox-precached app JS — how the one-line walk() change
(per-move `await sleep(flushMs)` between mickey moves; exact diff in the win31-titles worker report
of 2026-12-07) was trialled
against the real app without touching `src/runtime/**`. A fresh `pnpm build` erases the trial.
`launch` keys (`pointerScale`, `pointerFlushMs`) were changed live through the `games` row in
IndexedDB (`eval` command) — that is where the builder's spec is read from, not the bundle.

## The proposed `src/runtime/jsdos.ts` change (trialled in the built bundle, not applied)

In `attachPointerInput` → `walk()` (relative mode): the re-anchor burst stays a **single synchronous
write** (the emulator adds the whole overscan in one poll and clamps at 0,0 — ADR 0018's spike sent
it that way), but every mickey move of a *walk* batch gets its own `flushMs` gap, because that is
one guest PS/2 poll per move and the MOUSE.DRV coalescer otherwise eats everything past the first
≤127-delta piece (measured on `msb-human-body`, 2026-12-07):

```diff
-      for (const batch of reanchor ? rest : step.batches) {
-        sendBatch(batch);
-      }
+      const batches = reanchor ? rest : step.batches;
+      for (let bi = 0; bi < batches.length; bi += 1) {
+        if (bi === 0 && !reanchor) {
+          sendBatch(batches[0]); // anchor-shaped burst: one write, let the clamp add it
+        } else {
+          for (const move of batches[bi]) {
+            sendBatch([move]);
+            if (flushMs > 0) await sleep(flushMs); // one guest poll per mickey move
+          }
+        }
+      }
```

Also to re-measure with it, on an idle box: the app route landed single-packet taps at **1 px/mickey**
(click (60,40) → cursor (60.0,40.2)) where ADR 0018 measured 1.90–2.01 — `pointerScale` needs a fresh
fit per guest/bundle before the wizard clicks are retried, and the ≥17-packet anchor overscan
(`homeFactor 3`) is a suspect for the one observed input wedge.
