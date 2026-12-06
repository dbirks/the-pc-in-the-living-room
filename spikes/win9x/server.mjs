// Static file server for the win9x spike. Serves
//   /                 -> this directory (boot pages)
//   /vendor/v86/*     -> repo vendor/v86 (libv86.mjs, v86.wasm, bios)
//   /vendor/js-dos/*  -> node_modules/js-dos/dist (js-dos.js/.css + emulators/)
//   /media/*          -> $MEDIA_ROOT (default ~/retro-media) — game ISOs and the
//                        mirrored v86 Windows 98 guest live OUTSIDE the repo.
// Supports HEAD + byte Range (js-dos/v86 async loaders may use either).
import { createServer } from "node:http";
import { createReadStream, statSync, existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const PORT = Number(process.env.PORT || 9511);
const ROOT = resolve(fileURLToPath(import.meta.url).replace(/\/[^/]*$/, ""));
const REPO = resolve(ROOT, "..", "..");
const MEDIA = resolve(process.env.MEDIA_ROOT || join(homedir(), "retro-media"));
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".wasm": "application/wasm", ".img": "application/octet-stream",
  ".bin": "application/octet-stream", ".iso": "application/octet-stream",
  ".zst": "application/octet-stream", ".json": "application/json",
  ".map": "application/json", ".png": "image/png", ".ico": "image/x-icon",
  ".data": "application/octet-stream", ".conf": "text/plain",
};

function resolvePath(pathname) {
  const p = normalize(decodeURIComponent(pathname));
  if (p === "/") return join(ROOT, "index.html");
  if (p.startsWith("/vendor/v86/")) return join(REPO, "vendor", "v86", p.slice(12));
  if (p.startsWith("/vendor/js-dos/")) {
    return join(REPO, "node_modules", "js-dos", "dist", p.slice("/vendor/js-dos/".length));
  }
  if (p.startsWith("/media/")) return join(MEDIA, p.slice("/media/".length));
  return join(ROOT, p);
}

function inside(base, file) {
  const r = resolve(file);
  return r === base || r.startsWith(base + "/");
}

const server = createServer((req, res) => {
  let file;
  try {
    file = resolvePath(new URL(req.url, "http://x").pathname);
  } catch { res.writeHead(400).end("bad"); return; }
  const allowed = [ROOT, join(REPO, "vendor"), join(REPO, "node_modules", "js-dos"), MEDIA];
  if (!allowed.some((b) => inside(b, file)) || !existsSync(file)) {
    res.writeHead(404, { "content-type": "text/plain" }); res.end("not found"); return;
  }
  const size = statSync(file).size;
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m) { res.writeHead(416).end(); return; }
    const start = m[1] ? Number(m[1]) : size - Number(m[2]);
    const end = m[1] && m[2] ? Number(m[2]) : size - 1;
    if (start >= size || end >= size || start > end) { res.writeHead(416).end(); return; }
    res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`,
      "content-length": end - start + 1, "accept-ranges": "bytes", "cache-control": "no-store" });
    if (req.method === "HEAD") return res.end();
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { "content-type": type, "content-length": size,
    "accept-ranges": "bytes", "cache-control": "no-store" });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
});

server.listen(PORT, "127.0.0.1", () =>
  console.log(`win9x spike server on http://127.0.0.1:${PORT} (media=${MEDIA})`));
