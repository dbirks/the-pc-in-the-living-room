/*
 * opfs-prune.mjs — list / delete OPFS slots of the spike profile (the save_state
 * slots are 130 MB..1.5 GB each and the box has a hard 4 GB free floor).
 *   node opfs-prune.mjs                       # list
 *   node opfs-prune.mjs --delete a b c        # delete those directories
 * Runs a throwaway Chromium context against the spike server; profile: --profile
 */
import { chromium } from "@playwright/test";
import { resolve } from "node:path";
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag("port", 9733));
const PROFILE = resolve(import.meta.dirname, flag("profile", ".p-n9x"));
const del = argv.slice(argv.indexOf("--delete") + 1).filter((a) => !a.startsWith("--"));
const ctx = await chromium.launchPersistentContext(PROFILE, { headless: true, viewport: { width: 640, height: 200 } });
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto(`http://127.0.0.1:${PORT}/boot-v86.html`, { waitUntil: "load" });
const out = await page.evaluate(async (del) => {
  const root = await navigator.storage.getDirectory();
  const dirs = [];
  for await (const [n, h] of root.entries()) if (h.kind === "directory") dirs.push(n);
  const sizes = {};
  for (const n of dirs) {
    const d = await root.getDirectoryHandle(n); let sum = 0, files = [];
    for await (const [fn, fh] of d.entries()) if (fh.kind === "file") { const f = await fh.getFile(); sum += f.size; files.push(fn); }
    sizes[n] = { bytes: sum, files };
  }
  const freed = [];
  for (const n of del) { try { await root.removeEntry(n, { recursive: true }); delete sizes[n]; freed.push(n); } catch (e) { freed.push(`${n}:ERR(${e.name})`); } }
  const est = await navigator.storage.estimate();
  return { sizes, freed, usageMB: +((est.usage ?? 0) / 1048576).toFixed(0), quotaMB: +((est.quota ?? 0) / 1048576).toFixed(0) };
}, del);
console.log(JSON.stringify(out, null, 1));
await ctx.close();
