/*
 * sw.js - cache-everything service worker so that the *second* run of the spike
 * can load the page, the emulator and the bundle with the HTTP server shut down.
 *
 * Strategy: cache-first for same-origin GETs, network fallback + store. The
 * bundle is requested by js-dos with `cache: "no-store"` (src/host/bundle-storage.ts);
 * that request still reaches this fetch handler, so the cached copy is used.
 */
const CACHE = "jsdos-spike-v1";
const CORE = [
  "/",
  "/index.html",
  "/spike.js",
  "/sw.js",
  "/vendor/js-dos/js-dos.js",
  "/vendor/js-dos/js-dos.css",
  "/vendor/js-dos/emulators/emulators.js",
  "/vendor/js-dos/emulators/wdosbox.js",
  "/vendor/js-dos/emulators/wdosbox.wasm",
  "/vendor/js-dos/emulators/wlibzip.js",
  "/vendor/js-dos/emulators/wlibzip.wasm",
  "/bundles/counter.jsdos",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const results = await Promise.allSettled(
      CORE.map(async (p) => cache.add(new Request(p, { cache: "reload" }))),
    );
    self.__precache = results.map((r, i) => ({ path: CORE[i], ok: r.status === "fulfilled" }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  if (event.data === "precache") {
    const port = event.ports[0];
    port.postMessage(self.__precache || []);
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) {
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      self.__served = self.__served || [];
      self.__served.push(new URL(req.url).pathname);
      return hit;
    }
    const res = await fetch(req);
    if (res && res.ok) {
      cache.put(req, res.clone()).catch(() => undefined);
    }
    return res;
  })());
});
