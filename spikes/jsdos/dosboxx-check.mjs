/*
 * dosboxx-check.mjs - one-shot smoke test that js-dos 8.5.4 also runs our DOS
 * program on the DOSBox-X backend (needed later for Windows 3.1, runbook M5).
 * node dosboxx-check.mjs  ->  prints the probe, saves, exits 0/1.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { rmSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PROFILE = path.join(here, ".profiles/px");
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(path.dirname(PROFILE), { recursive: true });

const child = spawn(process.execPath, [path.join(here, "server.mjs")], {
  env: { ...process.env, PORT: "0" }, stdio: ["ignore", "pipe", "pipe"],
});
const port = await new Promise((r) => child.stdout.on("data", (d) => {
  const m = String(d).match(/SPIKE_PORT=(\d+)/); if (m) r(Number(m[1]));
}));
const ctx = await chromium.launchPersistentContext(PROFILE, {
  headless: true, viewport: { width: 900, height: 700 },
});
const page = ctx.pages()[0] ?? await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let bad = 0;
const ok = (c, l, d = "") => { console.log((c ? "ASSERT ok   " : "ASSERT FAIL ") + l + (d ? "  -> " + d : "")); if (!c) bad++; };
try {
  await page.goto(`http://127.0.0.1:${port}/index.html?backend=dosboxX`, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__spike?.phase === "ready", null, { timeout: 120000 });
  console.log("versions " + JSON.stringify(await page.evaluate(() => window.__spike.versions))
    + " backend " + await page.evaluate(() => window.__spike.backend));
  /* the guest needs a moment before the first frame is ours (DOSBox-X renders
     640x400 for mode 13h, the probe scales accordingly) */
  const wait0 = Date.now() + 60000;
  let p0 = null;
  while (Date.now() < wait0) {
    p0 = await page.evaluate(() => window.__spike.probe().catch((e) => ({ err: e.message })));
    if (p0.digits === "00000") break;
    await page.waitForTimeout(500);
  }
  console.log("probe0 " + JSON.stringify({ digits: p0.digits, bg: p0.bg, w: p0.w, h: p0.h, err: p0.err }));
  ok(p0.digits === "00000", "dosboxX guest drew counter 0", p0.digits);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.__spike.pressSpace());
    await page.waitForTimeout(1200);
  }
  const p2 = await page.evaluate(() => window.__spike.probe());
  console.log("probe2 " + JSON.stringify({ digits: p2.digits, bg: p2.bg }));
  ok(p2.digits === "00002", "dosboxX backend shows counter 2 after two spaces", p2.digits);
  const f = await page.evaluate(() => window.__spike.readSaveDat());
  console.log("save file " + JSON.stringify(f.bytes ?? f.tried?.length + " paths failed: " + (f.tried || [])[0]));
  if (f.value !== undefined) ok(f.value === 2, "dosboxX guest wrote SAVE.DAT", JSON.stringify(f.bytes));
  const tree = await page.evaluate(() => window.__spike.fsTree().catch((e) => "ERR " + e.message));
  console.log("fsTree " + JSON.stringify(tree).slice(0, 120));
  ok(await page.evaluate(() => window.__spike.save()) === true, "dosboxX: DosProps.save() returned true");
  const cachedX = await page.evaluate(async () => (await window.__spike.cached()).join(" "));
  ok(cachedX.includes("/vendor/js-dos/emulators/wdosbox-x.wasm"),
    "wdosbox-x.wasm was fetched from our own origin", cachedX);
  await page.screenshot({ path: path.join(here, "shots", "dosboxx-counter2.png") });
} catch (e) {
  ok(false, "dosboxX run completed", String(e.message).slice(0, 200));
  await page.screenshot({ path: path.join(here, "shots", "dosboxx-fail.png") }).catch(() => {});
}
ok(errors.length === 0, "no page errors", errors.slice(0, 2).join(" | "));
await ctx.close();
child.kill();
rmSync(PROFILE, { recursive: true, force: true });
console.log(bad === 0 ? "PASS (dosboxX)" : "FAIL (dosboxX)");
process.exit(bad === 0 ? 0 : 1);
