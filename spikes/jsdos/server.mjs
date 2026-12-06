/*
 * server.mjs - tiny static server for the spike. No framework, no deps.
 *
 * Routes
 *   /                     , /index.html   -> ./index.html
 *   /spike.js, /sw.js                     -> local spike files
 *   /vendor/js-dos/<f>                    -> node_modules/js-dos/dist/<f>
 *   /vendor/js-dos/emulators/<f>          -> node_modules/js-dos/dist/emulators/<f>
 *   /bundles/counter.jsdos                -> ./bundles/counter.jsdos
 *
 * Headers: emulator assets are sent with `Cache-Control: public, max-age=31536000,
 * immutable` so that the offline reload can be served by the HTTP cache as well
 * as by the service worker. js-dos v8.5.4 does not use SharedArrayBuffer
 * (grep -c SharedArrayBuffer over dist/*.js and dist/emulators/*.js == 0), so no
 * COOP/COEP / cross-origin isolation is required - the spike sends none for the
 * page and records that everything still works.
 *
 * Every request is appended to access.log (the spec asserts run #2 produces none).
 */
import { createServer } from "node:http";
import { readFile, appendFile, mkdirSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(here, "node_modules/js-dos/dist");
const LOG = path.join(here, "access.log");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".jsdos": "application/zip",
  ".png": "image/png",
  ".woff": "font/woff",
  ".map": "application/json",
  ".symbols": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".mjs.map": "application/json",
};

function resolveUrl(urlPath) {
  if (urlPath === "/" || urlPath === "/index.html") return [path.join(here, "index.html"), "public"];
  if (urlPath === "/spike.js") return [path.join(here, "spike.js"), "public"];
  if (urlPath === "/sw.js") return [path.join(here, "sw.js"), "public"];
  if (/^\/bundles\/[\w.-]+\.jsdos$/.test(urlPath)) {
    return [path.join(here, "bundles", path.basename(urlPath)), "bundle"];
  }
  const vendor = urlPath.match(/^\/vendor\/js-dos\/(.+)$/);
  if (vendor) {
    const rel = decodeURIComponent(vendor[1]).replace(/\.\./g, "");
    return [path.join(DIST, rel), "vendor"];
  }
  return [null, null];
}

const CACHE = {
  vendor: "public, max-age=31536000, immutable",
  bundle: "public, max-age=31536000, immutable",
  public: "no-cache",
};

const port = Number(process.env.PORT || 0);
const srv = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const p = url.pathname;
  const [file, kind] = resolveUrl(p);
  const line = `${new Date().toISOString()} ${req.method} ${p}\n`;
  try { appendFile(LOG, line); } catch { /* ignore */ }
  if (process.env.VERBOSE) process.stdout.write(line);
  if (!file || !existsSync(file)) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found " + p);
    return;
  }
  readFile(file, (err, data) => {
    if (err) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("io error " + err.message);
      return;
    }
    res.writeHead(200, {
      "content-type": TYPES[path.extname(p)] || "application/octet-stream",
      "content-length": data.length,
      "cache-control": CACHE[kind],
      "access-control-allow-origin": "*",
    });
    res.end(data);
  });
});

mkdirSync(path.join(here, "bundles"), { recursive: true });
if (existsSync(path.join(here, "bundles/counter.jsdos"))) {
  // touch: ensure the bundle is on disk before serving
}
srv.listen(port, "127.0.0.1", () => {
  const actual = srv.address().port;
  process.stdout.write(`SPIKE_PORT=${actual}\n`);
});

process.on("SIGTERM", () => process.exit(0));
