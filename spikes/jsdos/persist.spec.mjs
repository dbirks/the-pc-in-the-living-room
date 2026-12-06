/*
 * persist.spec.mjs - js-dos (v8.5.4) offline + persistence spike.
 *
 * Run:  node persist.spec.mjs [--keep-profile] [--headed]
 *
 * What it proves, in one process:
 *  1. js-dos boots fully from this origin's own files (no CDN) and runs a real
 *     DOS program that reads/writes C:\SAVE.DAT.
 *  2. SPACE (one trusted DOM key event, two injected backend key events) moves
 *     the counter 0 -> 3; the number is read back from the emulated screen pixels.
 *  3. DosProps.save() -> CommandInterface.persist(true) -> OPFS
 *     saves/<key> survives closing the whole browser.
 *  4. The same profile reopens with the HTTP server DOWN and every external
 *     request aborted, replays the saved filesystem changes and the screen
 *     shows the same counter (pixel-identical probe), and C:\SAVE.DAT is back.
 *
 * Exits non-zero on any failed assertion. Screenshots land in shots/.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, readFileSync, existsSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PROFILE = path.join(here, ".profiles/p1");
const SHOTS = path.join(here, "shots");
const BUNDLE = path.join(here, "bundles/counter.jsdos");
const ACCESS_LOG = path.join(here, "access.log");

const keepProfile = process.argv.includes("--keep-profile");
const headed = process.argv.includes("--headed");

let failures = 0;
let checks = 0;
function ok(cond, label, detail = "") {
  checks++;
  if (cond) {
    console.log(`ASSERT ok   ${label}${detail ? "  -> " + detail : ""}`);
  } else {
    failures++;
    console.log(`ASSERT FAIL ${label}${detail ? "  -> " + detail : ""}`);
  }
  return !!cond;
}
const note = (label, value) => console.log(`NOTE    ${label}${value === undefined ? "" : "  -> " + JSON.stringify(value)}`);

/* ------------------------------- helpers ---------------------------- */
function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(here, "server.mjs")], {
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buf = "";
    const timer = setTimeout(() => reject(new Error("server did not start: " + buf)), 15000);
    child.stdout.on("data", (d) => {
      buf += d.toString();
      const m = buf.match(/SPIKE_PORT=(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    });
    child.stderr.on("data", (d) => process.stderr.write("[server] " + d));
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited early, code " + code));
    });
  });
}

function portIsClosed(port, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const probe = () => {
      const sock = net.connect({ host: "127.0.0.1", port });
      sock.once("connect", () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) resolve(false);
        else setTimeout(probe, 200);
      });
      sock.once("error", () => { sock.destroy(); resolve(true); });
    };
    probe();
  });
}

async function waitForPage(page, ms, label) {
  await page.waitForFunction(() => window.__spike && window.__spike.phase === "ready", null,
    { timeout: ms }).catch((e) => { throw new Error(`${label}: ${e.message}`); });
}

const probeScreen = (page) => page.evaluate(() => window.__spike.probe());

async function probeUntil(page, expectDigits, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await probeScreen(page);
    if (last.digits === expectDigits) return last;
    await page.waitForTimeout(200);
  }
  return last ?? (await probeScreen(page));
}

function sameScreen(a, b) {
  return a && b && a.digits === b.digits && a.bg.join(",") === b.bg.join(",")
    && a.hint.join(",") === b.hint.join(",") && a.masks.join("|") === b.masks.join("|");
}

/* ---------------------------- the actual spec ----------------------- */
async function main() {
  mkdirSync(SHOTS, { recursive: true });
  mkdirSync(path.dirname(PROFILE), { recursive: true });
  if (!keepProfile) rmSync(PROFILE, { recursive: true, force: true });
  writeFileSync(ACCESS_LOG, "");
  if (!existsSync(BUNDLE)) throw new Error("bundle missing - run `node make-bundle.mjs`");
  note("bundle", { path: path.relative(here, BUNDLE), bytes: statSync(BUNDLE).size });

  const PORT = 9000 + Math.floor(Math.random() * 900);
  const { child, port } = await startServer(PORT);
  const origin = `http://127.0.0.1:${port}`;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(path.join(SHOTS, "port.txt"), String(port));
  note("origin", origin);

  const consoleErrors = [];
  const commonArgs = [
    "--enable-unsafe-swiftshader", // WebGL via SwiftShader in headless, js-dos falls back to canvas anyway
    "--autoplay-policy=no-user-gesture-required",
  ];

  /* ---------------------------- run 1: online ---------------------------- */
  let ctx = await chromium.launchPersistentContext(PROFILE, {
    headless: !headed,
    args: commonArgs,
    viewport: { width: 1024, height: 768 },
  });
  let page = ctx.pages()[0] ?? await ctx.newPage();
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push("console: " + m.text());
  });
  const externalBlocked = [];
  await ctx.route("http://**", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1") return route.continue();
    externalBlocked.push(url.href);
    return route.abort();
  });

  note("run1 pre-cache", await page.goto(origin + "/index.html", { waitUntil: "commit" }).then(() => "navigated"));
  await waitForPage(page, 90000, "run1 emulator start");
  const versions = await page.evaluate(() => window.__spike.versions);
  note("DosProps.getVersion() [js-dos, emulators]", versions);
  note("run1 events", await page.evaluate(() => window.__spike.events));
  note("run1 serviceWorker", await page.evaluate(() => window.__spike.serviceWorker));

  const p0 = await probeScreen(page);
  note("probe @ start", p0);
  ok(p0.digits === "00000", "screen shows counter 0 before any input", p0.digits);
  await page.screenshot({ path: path.join(SHOTS, "run1-1-counter0.png") });

  // one trusted DOM key event (js-dos listens on window), two backend-injected ones
  await page.keyboard.press("Space");
  const p1 = await probeUntil(page, "00001");
  ok(p1.digits === "00001", "trusted page.keyboard.press('Space') incremented the counter",
    `digits=${p1.digits} bg=[${p1.bg}]`);
  await page.screenshot({ path: path.join(SHOTS, "run1-2-counter1.png") });
  await page.evaluate(() => window.__spike.pressSpace());
  const p2 = await probeUntil(page, "00002");
  ok(p2.digits === "00002", "ci.sendKeyEvent(32) incremented the counter (2)", `digits=${p2.digits}`);
  await page.evaluate(() => window.__spike.pressSpace());
  const p3 = await probeUntil(page, "00003");
  ok(p3.digits === "00003", "counter reached 3", `digits=${p3.digits} bg=[${p3.bg}]`);
  ok(p0.bg.join(",") !== p3.bg.join(","), "background colour changed with the counter",
    `${p0.bg.join(",")} -> ${p3.bg.join(",")}`);
  await page.screenshot({ path: path.join(SHOTS, "run1-3-counter3.png") });

  const tree = await page.evaluate(() => window.__spike.fsTree());
  writeFileSync(path.join(here, "shots", "run1-fsTree.json"), JSON.stringify(tree, null, 1));
  note("ci.fsTree() (top level)", (tree.nodes || []).map((n) => n.name + (n.nodes ? "/" : ` (${n.size}b)`)));

  const saved = await page.evaluate(() => window.__spike.readSaveDat());
  note("ci.fsReadFile", saved.value !== undefined ? { path: saved.path, bytes: saved.bytes, value: saved.value } : saved);
  ok(saved.value === 3, "C:\\SAVE.DAT holds 3 inside the emulator", saved.path + " " + JSON.stringify(saved.bytes));

  const saveResult = await page.evaluate(() => window.__spike.save());
  ok(saveResult === true, "DosProps.save() returned true");

  const changes = await page.evaluate(() => window.__spike.getLocalChanges());
  note("DosProps.getLocalChanges(<url>.changes)", changes);
  ok(!!changes && changes.head.join(",") === "80,75,3,4", "changes blob is a ZIP (PK\\x03\\x04) in OPFS",
    changes ? `${changes.length} bytes` : "null");

  const opfs = await page.evaluate(() => window.__spike.pullChanges());
  note("OPFS entry (jsdos/saves/<sanitised key>)", opfs && {
    filename: opfs.filename, length: opfs.length, head: opfs.head,
  });
  ok(!!opfs, "save file exists in OPFS under the default opfsRoot 'jsdos'");

  const cachedList = await page.evaluate(() => window.__spike.cached());
  note("service worker cache", cachedList);
  const core = ["/index.html", "/spike.js", "/vendor/js-dos/js-dos.js",
    "/vendor/js-dos/emulators/emulators.js", "/vendor/js-dos/emulators/wdosbox.js",
    "/vendor/js-dos/emulators/wdosbox.wasm", "/bundles/counter.jsdos"];
  ok(core.every((c) => cachedList.includes(c)), "all core assets are cached for offline use",
    core.filter((c) => !cachedList.includes(c)).join(" ") || "complete");
  ok(externalBlocked.length === 0, "no request ever left this origin (run 1)",
    externalBlocked.slice(0, 3).join(" "));

  await page.evaluate(() => window.__spike.stop());
  await ctx.close();
  note("browser closed", "run 1 profile written to " + PROFILE);

  /* ------------------- run 2: server down, external blocked ------------------ */
  child.kill("SIGTERM");
  const closed = await portIsClosed(port);
  ok(closed, "HTTP server is actually down before reopening the profile");
  const logAfterRun1 = statSync(ACCESS_LOG).size;

  ctx = await chromium.launchPersistentContext(PROFILE, {
    headless: !headed,
    args: commonArgs,
    viewport: { width: 1024, height: 768 },
  });
  page = ctx.pages()[0] ?? await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") pageErrors.push("console: " + m.text()); });
  const netAttempts = [];
  await ctx.route("**", async (route) => {
    netAttempts.push(route.request().url());
    return route.abort();
  });

  let offlineLoadError = null;
  try {
    await page.goto(origin + "/index.html", { waitUntil: "commit", timeout: 30000 });
    await waitForPage(page, 90000, "run2 emulator start (offline)");
  } catch (e) {
    offlineLoadError = e.message;
  }
  ok(offlineLoadError === null, "page + emulator booted with the server down and all requests aborted",
    offlineLoadError ?? "loaded from service worker cache");

  if (!offlineLoadError) {
    await page.waitForTimeout(3000); // let the guest settle after the cold start
    const r2 = await probeUntil(page, "00003", 20000);
    note("probe after offline restart", r2);
    ok(r2.digits === "00003", "offline restart shows counter 3", r2.digits);
    ok(sameScreen(p3, r2), "offline screen matches the pre-restart screen",
      `bg=[${r2.bg}] vs bg=[${p3.bg}]`);
    await page.screenshot({ path: path.join(SHOTS, "run2-offline-counter3.png") });

    const saved2 = await page.evaluate(() => window.__spike.readSaveDat());
    note("ci.fsReadFile after restart", saved2.value !== undefined
      ? { path: saved2.path, bytes: saved2.bytes, value: saved2.value } : saved2);
    ok(saved2.value === 3, "C:\\SAVE.DAT is restored from the persisted changes",
      saved2.path + " " + JSON.stringify(saved2.bytes));

    const timings = await page.evaluate(() => window.__spike.timings());
    note("resource timings (transferSize 0 == from cache)",
      timings.map((t) => `${t.name}:${t.transferSize}`).join(" "));
    ok(timings.every((t) => t.transferSize === 0), "no byte came over the network in run 2");
    ok(statSync(ACCESS_LOG).size === logAfterRun1, "server access log did not grow (server was down)");
    note("requests the interceptor saw in run 2", netAttempts.slice(0, 10));
    ok(pageErrors.length === 0, "no page errors in run 2", pageErrors.slice(0, 3).join(" | "));
  }
  await ctx.close();

  /* ---------------------------- verdict ---------------------------- */
  console.log(`\n${failures === 0 ? "PASS" : "FAIL"} ${checks - failures}/${checks} assertions`);
  if (consoleErrors.length) note("run1 console errors (non-fatal)", consoleErrors.slice(0, 6));
  writeFileSync(path.join(SHOTS, "result.json"), JSON.stringify({
    failures, checks, versions, p0, p3, r2: await probeScreen(page).catch(() => null),
  }, null, 1));
  if (!keepProfile) rmSync(PROFILE, { recursive: true, force: true });
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("SPEC ERROR", e && e.stack ? e.stack : e);
  process.exit(2);
});
