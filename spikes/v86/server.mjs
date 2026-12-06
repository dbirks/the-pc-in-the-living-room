// Static file server for the v86 spike. Serves this directory and
// ../../vendor/v86 at /vendor/v86. No dependencies.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const PORT = Number(process.env.PORT || 9417);
const ROOT = resolve(import.meta.dirname);
const VENDOR = resolve(process.env.VENDOR_DIR || join(ROOT, "..", "..", "vendor", "v86"));
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".wasm": "application/wasm", ".css": "text/css", ".img": "application/octet-stream",
  ".bin": "application/octet-stream",
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    let p = normalize(decodeURIComponent(url.pathname));
    if (p === "/") p = "/index.html";
    let file;
    if (p.startsWith("/vendor/v86/")) {
      file = join(VENDOR, p.slice("/vendor/v86/".length));
      if (!file.startsWith(VENDOR)) { res.writeHead(403); res.end("nope"); return; }
    } else {
      file = join(ROOT, p);
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end("nope"); return; }
    }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream",
                         "cache-control": "no-store" });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found: " + e.message);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`v86 spike server on http://127.0.0.1:${PORT}`));
