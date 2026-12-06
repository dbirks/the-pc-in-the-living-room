/*
 * spike.js - drives js-dos 8.5.4 from local files only and exposes a small
 * inspection API for persist.spec.mjs on window.__spike.
 *
 * API surface used here (all names taken from js-dos@8.5.4 sources shipped in
 * node_modules/js-dos/dist/js-dos.js.map -> src/main.tsx, src/store/dos.ts,
 * src/host/opfs.ts, src/player-api.ts and emulators.js.map):
 *
 *   window.Dos(el, options) -> DosProps
 *     options.url            bundle URL (same origin here)
 *     options.pathPrefix     where emulators.js / wdosbox.js / *.wasm live
 *     options.backend        "dosbox" | "dosboxX"
 *     options.workerThread   run the backend in a Worker (default true)
 *     options.renderBackend  "webgl" | "canvas"
 *     options.autoStart      skip the "play" prerun window
 *     options.kiosk          hide the sidebar UI
 *     options.opfsRoot       OPFS folder for saves/bundle cache (default "jsdos")
 *     options.onEvent        "emu-ready" | "ci-ready" | "bnd-play" | ...
 *   DosProps.save()          -> ci.persist(true) + putChanges(<url>.changes, zip) into OPFS
 *   DosProps.getLocalChanges(key)
 *   DosProps.stop()
 *   CommandInterface.screenshot(), fsTree(), fsReadFile(), sendKeyEvent(), persist()
 */
const params = new URLSearchParams(location.search);
const BUNDLE_URL = "/bundles/" + (/^[\w.-]+\.jsdos$/.test(params.get("bundle") || "")
  ? params.get("bundle") : "counter.jsdos");
const CHANGES_KEY = BUNDLE_URL + ".changes";
const SW_CACHE = "jsdos-spike-v1";

const FONT = {
  "111101101101111": "0", "010110010010111": "1", "111001111100111": "2",
  "111001111001111": "3", "101101111001001": "4", "111100111001111": "5",
  "111100111101111": "6", "111001001001001": "7", "111101111101111": "8",
  "111101111001111": "9",
};

const state = {
  phase: "boot",
  events: [],
  stdout: [],
  bundleUrl: BUNDLE_URL,
  changesKey: CHANGES_KEY,
  error: null,
  versions: null,
  options: null,
};
window.__spike = state;

const statusEl = () => document.getElementById("status");
function setStatus(text) {
  state.phase = text;
  const el = statusEl();
  if (el) el.textContent = text;
  console.log("[spike]", text);
}

/* ------------------------------ service worker ---------------------- */
async function setupServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    state.serviceWorker = "unsupported";
    return;
  }
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  state.serviceWorker = { scope: reg.scope, controlled: !!navigator.serviceWorker.controller };
  // give the worker a chance to activate/claim before the emulator starts
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    state.serviceWorker.controlledAfterClaim = !!navigator.serviceWorker.controller;
  }
}

/* ------------------------------ pixel probe ------------------------- */
function lum(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }

/** Reads the emulated screen through CommandInterface.screenshot(). */
async function probe(retries = 30) {
  const ci = window.__ci;
  if (!ci) throw new Error("no ci");
  let img = null;
  for (let i = 0; i < retries; i++) {
    try { img = await ci.screenshot(); break; }
    catch (e) { await new Promise((r) => setTimeout(r, 200)); }   /* "No frame received" yet */
  }
  if (!img) throw new Error("screenshot: no frame after retries");
  const w = img.width, h = img.height, d = img.data;
  const sx = w / 320, sy = h / 200;
  const px = (x, y) => {
    const o = (Math.floor((y + 0.5) * sy) * w + Math.floor((x + 0.5) * sx)) * 4;
    return [d[o], d[o + 1], d[o + 2]];
  };
  const bg = px(6, 6);
  const bl = lum(bg);
  const digits = [];
  const masks = [];
  for (let i = 0; i < 5; i++) {
    let mask = "";
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 3; c++) {
        const p = px(84 + i * 32 + c * 8 + 4, 80 + r * 8 + 4);
        mask += Math.abs(lum(p) - bl) > 60 ? "1" : "0";
      }
    }
    masks.push(mask);
    digits.push(FONT[mask] ?? "?");
  }
  const hint = px(160, 190);
  return { w, h, bg, digits: digits.join(""), masks, hint, width: ci.width(), height: ci.height() };
}

/* ------------------------------ api for the spec -------------------- */
state.probe = probe;
/* Inject a SPACE straight into the backend (the same keycode js-dos' own soft
   keyboard uses; KBD_space == 32, see src/window/dos/controls/keys.ts). Real,
   trusted DOM input is exercised separately with page.keyboard.press("Space")
   - js-dos listens on `window` (src/window/dos/dos-runtime.tsx). */
state.pressSpace = () => {
  const ci = window.__ci;
  ci.sendKeyEvent(32, true);
  ci.sendKeyEvent(32, false);
  return "ci";
};
state.save = () => window.__props.save();
state.stop = () => window.__props.stop();
state.getLocalChanges = async () => {
  const b = await window.__props.getLocalChanges(CHANGES_KEY);
  if (!b) return null;
  return { length: b.length, head: Array.from(b.slice(0, 4)), b64: null };
};
state.pullChanges = () => window.__pullLocalChanges(CHANGES_KEY);
state.fsTree = async () => await window.__ci.fsTree();
state.runningProgram = async () => await window.__ci.getRunningProgram();
state.readSaveDat = async () => {
  const tried = [];
  for (const p of ["SAVE.DAT", "C:\\SAVE.DAT", "/c/SAVE.DAT", "c/SAVE.DAT", "./SAVE.DAT"]) {
    try {
      const b = await window.__ci.fsReadFile(p);
      const bytes = Array.from(b);
      return { path: p, bytes, value: bytes.length >= 2 ? bytes[0] | (bytes[1] << 8) : null };
    } catch (e) {
      tried.push(p + ": " + (e && e.message ? e.message : String(e)));
    }
  }
  return { path: null, tried };
};
state.cached = async () => {
  const cache = await caches.open(SW_CACHE);
  return (await cache.keys()).map((r) => new URL(r.url).pathname).sort();
};
state.timings = () => performance.getEntriesByType("resource").map((e) => ({
  name: e.name.replace(location.origin, ""),
  transferSize: e.transferSize,
  duration: Math.round(e.duration),
}));
state.viaHook = null;

/* ------------------------------ start ------------------------------- */
async function main() {
  setStatus("sw-register");
  await setupServiceWorker();
  setStatus("dos-init");
  const backend = /^(dosbox|dosboxX)$/.test(params.get("backend") || "")
    ? params.get("backend") : "dosbox";
  state.backend = backend;
  const options = {
    url: BUNDLE_URL,
    pathPrefix: "/vendor/js-dos/emulators/",
    backend: backend,
    backendLocked: true,
    workerThread: true,
    renderBackend: "canvas",
    offscreenCanvas: false,
    autoStart: true,
    kiosk: true,
    volume: 0,
    opfsRoot: "jsdos",
    onEvent: (name, arg) => {
      state.events.push(name);
      if (name === "ci-ready") {
        window.__ci = arg;
        state.keyEvents = [];
        const origKey = arg.sendKeyEvent.bind(arg);
        arg.sendKeyEvent = (code, pressed) => {
          state.keyEvents.push([code, pressed]);
          origKey(code, pressed);
        };
        state.stdout = [];
        arg.events().onStdout((line) => { state.stdout.push(line); });
        setStatus("ci-ready");
      }
    },
  };
  state.options = Object.fromEntries(Object.entries(options).map(([k, v]) =>
    [k, typeof v === "function" ? "function" : v]));
  const props = window.Dos(document.getElementById("dos"), options);
  window.__props = props;
  state.versions = props.getVersion();
  setStatus("bundle-load");
  const deadline = Date.now() + 60000;
  while (!window.__ci && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!window.__ci) throw new Error("ci never became ready");
  setStatus("ready");
}

window.addEventListener("keydown", (e) => {
  (state.domKeys = state.domKeys || []).push([e.keyCode, "down"]);
}, true);
window.addEventListener("keyup", (e) => {
  (state.domKeys = state.domKeys || []).push([e.keyCode, "up"]);
}, true);

main().catch((e) => {
  state.error = String(e && e.stack ? e.stack : e);
  setStatus("error: " + state.error);
});

/* helper: read the save the same way js-dos does (OPFS saves/<sanitized key>),
   used to prove that the OPFS entry is what survives the browser restart */
window.__pullLocalChanges = async function (key) {
  const root = await navigator.storage.getDirectory();
  const saves = await root.getDirectoryHandle("jsdos", { create: false })
    .then((d) => d.getDirectoryHandle("saves", { create: false }));
  const filename = key.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9._-]/g, "_").substring(0, 200);
  const file = await saves.getFileHandle(filename, { create: false });
  const buf = new Uint8Array(await (await file.getFile()).arrayBuffer());
  return { filename, length: buf.length, head: Array.from(buf.slice(0, 4)), bytes: Array.from(buf) };
};
