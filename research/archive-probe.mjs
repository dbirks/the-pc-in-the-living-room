#!/usr/bin/env node
/**
 * research/archive-probe.mjs — Archive.org acquisition probe for Retro Learning P0 titles.
 *
 * What it does:
 *   1. Discovers candidate items per title via the official search API
 *      (https://archive.org/advancedsearch.php).
 *   2. Pulls the official metadata API (https://archive.org/metadata/<id>) for each candidate,
 *      keeps only media-relevant files (archives / disc images) and the item's in-browser
 *      emulator hints (`emulator`, `emulator_ext`, `emulator_start`).
 *   3. Probes how a *browser* could download the recommended file: HEAD + `Range: bytes=0-1023`
 *      GET with an `Origin:` header, following redirects manually so we can record the hop chain,
 *      Access-Control-Allow-Origin, Accept-Ranges, Content-Length, ETag, Content-Range,
 *      Access-Control-Expose-Headers.
 *   4. Probes the metadata + search APIs themselves for CORS, and the ScummVM official demo host.
 *   5. Writes research/archive-leads.json.
 *
 * Politeness: one request per ~1.1 s, UA "retro-learning-research/0.1", responses cached outside the repo
 * ($TMPDIR/retro-learning-archive-probe/archive-cache.json, TTL 24 h) so re-runs are cheap. No large downloads: only
 * HEAD and 1 KiB ranged GETs.
 *
 * Usage:
 *   node research/archive-probe.mjs                # cached re-run
 *   node research/archive-probe.mjs --refresh      # ignore cache
 *   node research/archive-probe.mjs --discover     # print candidate table only, no HTTP probes
 *   node research/archive-probe.mjs --probe-only   # skip search/metadata, re-probe current picks
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import zlib from 'node:zlib';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// Cache lives outside the repo by default so the working tree stays clean (ARCHIVE_PROBE_CACHE overrides).
const CACHE_FILE = process.env.ARCHIVE_PROBE_CACHE || join(tmpdir(), 'retro-learning-archive-probe', 'archive-cache.json');
const OUT_FILE = join(HERE, 'archive-leads.json');
const UA = 'retro-learning-research/0.1';
const ORIGIN = 'http://localhost:4173'; // our pnpm preview origin
const MIN_GAP_MS = 1100;
const CACHE_TTL_MS = 24 * 3600 * 1000;
const MAX_REDIRECTS = 5;

const args = new Set(process.argv.slice(2));
const REFRESH = args.has('--refresh');
const DISCOVER = args.has('--discover');
const PROBE_ONLY = args.has('--probe-only');
const BROWSER = args.has('--browser');

// ---------------------------------------------------------------------------
// Title config. `queries` = discovery queries; `leads` = known-good identifiers that
// always enter the candidate set; `pick` = curated recommendation (human decision,
// recorded here so re-runs reproduce it); `ban` = tokens that mark a non-fit item.
// ---------------------------------------------------------------------------
const TARGETS = [
  {
    gameId: 'busytown-1993',
    title: "Richard Scarry's Busytown (1993, DOS)",
    queries: [
      'title:("Richard Scarry") AND title:("Busytown") AND mediatype:(software)',
      'title:(busytown) AND mediatype:(software)',
    ],
    leads: ['msdos_Richard_Scarrys_Busytown_1993', 'BusytownDOS', 'richard-scarrys-busytown.-7z'],
    ban: ['cd-i', 'cdi', 'dvd', 'books', 'texts', 'mysteries', 'race day', 'word book', 'best reading', 'best activity', 'reading program', 'remaster'],
    pick: {
      identifier: 'msdos_Richard_Scarrys_Busytown_1993',
      files: ['Richard_Scarrys_Busytown_1993.zip'],
      confidence: 'high',
      reason: 'DOSBox packaging (emulator=dosbox, emulator_ext=zip, emulator_start=Busytown/IAFIX.BAT), single 371 MB ZIP. Lighter alternative BusytownDOS/Busytown.zip (81.6 MB, emulator_start=BUSYCD/BUSYCD.BAT) holds the installed tree with CD audio re-encoded as 13 MP3s (31.3 MB) - friendlier to stream but not the faithful disc. Remote central directory proves the real payload: Busytown/CD/BUSYTOWN.BIN (440.9 MB uncompressed) + BUSYTOWN.CUE + Busytown/BUSYCD/BUSYCD.BAT + BT.PRE + dosbox.conf + IAFIX.BAT. So the item is a CD-image + DOSBox config bundle; we generate our own dosbox.conf and never run IAFIX.BAT on the host.',
    },
  },
  {
    gameId: 'putt-putt-moon',
    title: 'Putt-Putt Goes to the Moon (1993, DOS CD / 1995 Win)',
    queries: [
      'title:("Putt-Putt") AND title:("Moon") AND mediatype:(software)',
      'title:("Putt Putt") AND title:("Demo")',
    ],
    leads: ['PUTTMOON-DOS', 'putt-putt-moon', 'putt-putt-goes-to-the-moon-ibm-demo', 'PUTTMOON', 'putt-putt-goes-to-the-moon-demo-1993', 'putt-putt-goes-to-the-moon-1993-ms-dos-cd-rom', 'putt-putt-goes-to-the-moon-floppy-cdrom'],
    ban: ['3do', 'mac', 'activity book', 'brutalmoose', 'zomax', 'hybrid big box'],
    external: [{ label: 'scummvm-official-demo', url: 'https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip' }],
    pick: {
      identifier: 'PUTTMOON-DOS',
      files: ['PUTTMOON.zip'],
      confidence: 'high',
      reason: 'English MS-DOS 1993 floppy edition, 11.6 MB ZIP with DOSBox metadata (emulator_start=PUTTMOON.BAT); central directory proves a loose ScummVM "He" game dir (PUTTMOON.EXE/.HE0/.HE1 5.4 MB/.TLK 11.3 MB/.DRV/.BRS/.INI) + launcher - no CD needed. Official ScummVM demo (probed separately, 1.26 MB) is the copyright-clean CI fixture.',
    },
  },
  {
    gameId: 'msb-solar-system',
    title: 'Magic School Bus Explores the Solar System (1994, Win 3.1)',
    queries: [
      'title:("Magic School Bus") AND title:("Solar") AND mediatype:(software)',
      'emulator:(dosbox) AND title:("Magic School Bus")',
    ],
    leads: ['SOLARSYS_WIN', 'MSBSOLAR', 'magic-school-bus-solar-system', 'magic-school-bus-explores-the-solar-system-1994'],
    ban: ['texts', 'books', 'lesson plan', 'dvd', 'spanish', 'latin american', 'space adventures'],
    pick: {
      identifier: 'SOLARSYS_WIN',
      files: ['SOLARSYS.zip'],
      confidence: 'medium',
      reason: 'English Win 3.1 edition carrying browser boot metadata (emulator=dosbox, emulator_ext=zip, emulator_start="d:\\runapp SETUP.exe" = Emularity mounts the zip as D: and runs SETUP.EXE). Remote ZIP central directory proves 195 entries: MSBSOLAR/ 254.6 MB + KIDSCAT/ + SETUP.EXE + README.TXT, i.e. original CD *data*, NOT a bootable hard-disk image. Uploader quotes "(Sorry, but this program doesn\'t work in the emulator)".',
    },
  },
  {
    gameId: 'msb-human-body',
    title: 'Magic School Bus Explores the Human Body (1994, Win 3.1)',
    queries: [
      'title:("Magic School Bus") AND title:("Human Body") AND mediatype:(software)',
    ],
    leads: ['HUMANBODY_WIN', 'the-magic-school-bus-explores-the-human-body', 'magicschoolbusexploreshumanbody', 'human_202112'],
    ban: ['dvd', 'books', 'texts', 'video', 'horror', 'sticker'],
    pick: {
      identifier: 'HUMANBODY_WIN',
      files: ['HUMANBODY.zip'],
      confidence: 'medium',
      reason: 'Same Emularity-packaged family as SOLARSYS_WIN (emulator_start="d:\\runapp SETUP.exe"), 197.8 MB ZIP / 1971 entries: MSBHUMAN/ + KIDSCAT/ + DRIVERS/ (Win 3.1 S3 + SVGA drivers). Uploader documents an in-browser workflow and a pitfall (decline the video test, set Bus Stop Utility animation to the smallest) - evidence that it does launch there.',
    },
  },
  {
    gameId: 'msb-ocean',
    title: 'Magic School Bus Explores the Ocean (1995, Win 3.1)',
    queries: [
      'title:("Magic School Bus") AND title:("Ocean") AND mediatype:(software)',
      'title:("bus magique")',
    ],
    leads: ['magic-school-bus-ocean', 'TheMagicSchoolBusExploresTheOcean', 'mseo-101-01', 'magic-school-bus-ocean-alt', 'bus-magique-ocean', 'scholastics-the-magic-school-bus-explores-the-ocean'],
    ban: ['ocean floor', 'macintosh', 'dvd', 'texts', 'wctv'],
    pick: {
      identifier: 'magic-school-bus-ocean',
      files: ['MSEO101__01.zip'],
      confidence: 'medium',
      reason: 'English 1995 Win 3.1 CD (Scholastic MSEO-101-01). ZIP central directory proves a mixed-mode multi-track dump: 8 .bin tracks (Track 1 = 310.4 MB data, Tracks 2-8 = 7.6-22.4 MB audio) + MSEO101__01.cue. Importer must extract and rewrite the CUE (names contain spaces/parens). No browser emulator metadata -> Win 3.1 base image required. bus-magique-ocean is the French edition (SALTY_FR.BIN/CUE), not interchangeable.',
    },
  },
  {
    gameId: 'math-blaster-4-6',
    title: 'Math Blaster Ages 4-6 (1997) / Math Blaster Jr. (1996)',
    queries: [
      'title:("Ages 4-6") AND title:("Blaster") AND mediatype:(software)',
      'title:("Math Blaster") AND title:("Jr")',
    ],
    leads: ['mb-46', 'math-blaster-ages-4-6', 'Nova_MathBlaster4-6Alt_USA', 'dson_Math_Blaster_Ages_4-6_Win31Mac_1997_Eng', 'math-blaster-jr', 'dson_Math_Blaster_Jr._Win31Mac_1996_Eng'],
    ban: ['reader rabbit', 'reading blaster', '9-12', 'fifth', 'spot', 'geometry', 'algebra', 'mexican', 'swedish', 'plus'],
    pick: {
      identifier: 'math-blaster-ages-4-6',
      files: ['Math Blaster - Ages 4-6 (USA).bin', 'Math Blaster - Ages 4-6 (USA).cue'],
      confidence: 'medium',
      reason: 'Redump-backed English BIN/CUE dump of "Math Blaster: Ages 4-6" v1.0C (1997, CD-ROM for Windows & Macintosh, 303 MB). Verified: the 4-6 title is a 1997 Davidson retitle of Math Blaster Jr. (1996), so both are listed as candidates.',
    },
  },
  {
    gameId: 'math-blaster-6-9',
    title: 'Math Blaster Ages 6-9 (1998, Win95)',
    queries: [
      'title:("Math Blaster") AND title:("6-9")',
      'title:("Math Blaster Ages") AND mediatype:(software)',
    ],
    leads: ['Math_Blaster_Age6-9_-_Windows95_Eng', 'math-blaster-ages-6-7', 'mb-67', '201219101939908-jskh-4091-js-800x', 'math-blaster-ages-6-9-v1.0c-1997-davidson-cd', 'Math_Blaster_Ages_6-9_dson_and_Associates_Version_1.0C_1997'],
    ban: ['reading blaster', 'spelling blaster', 'writing blaster', 'cross terrain', 'swedish', 'dutch', 'spot', 'algebra', 'geometry', 'pre-algebra', '5th', '3rd'],
    pick: {
      identifier: 'Math_Blaster_Age6-9_-_Windows95_Eng',
      files: ['MB69.bin', 'MB69.cue'],
      confidence: 'low',
      reason: 'Smallest English dump of Math Blaster Ages 6-9 (178 MB BIN/CUE) but it is the Windows 95 edition -> needs a Win95 base image, unlike the Win 3.1 titles. 1997 Davidson v1.0C and 2000 editions listed as alternates.',
    },
  },
  {
    gameId: 'dk-human-body',
    title: 'DK The Ultimate Human Body (1994/2.0) / DK My Amazing Human Body (1997)',
    queries: [
      'title:("Ultimate Human Body") AND mediatype:(software)',
      'title:("My Amazing Human Body") AND mediatype:(software)',
    ],
    leads: ['DKMMTUHB', 'DKMMBODY', 'DKMMMAHB', 'Dorling_Kindersley_My_Amazing_Human_Body_Win31_1997_Eng', 'the-ultimate-human-body-2.0', 'dkmmtuhb_202210', 'My_Amazing_Human_Body_Dorling_Kindersley_1997'],
    ban: ['spanish', 'chinese', 'greek', 'hun', 'horror', 'seemore', 'topics entertainment', '2007', '2008', 'v3.0', '3.0'],
    pick: {
      identifier: 'DKMMTUHB',
      files: ['DKMMTUHB.ISO'],
      confidence: 'medium',
      reason: 'DK The Ultimate Human Body v1.0 (1994, Windows 3.1) 283 MB ISO - smallest of the DK human-body editions and matches the Win 3.1 base image plan; Ultimate Human Body 2.0 (1996) and My Amazing Human Body (1997) listed as alternates.',
    },
  },
  {
    gameId: 'win31-base',
    title: 'Windows 3.1(1) base media or preinstalled DOSBox/VM hard disk',
    queries: [
      'title:("Windows 3.1") AND "preinstalled" AND mediatype:(software)',
      'title:("Windows 3.11") AND mediatype:(software) AND "dosbox"',
      'title:("Microsoft Windows 3.1") AND format:(ZIP)',
    ],
    leads: ['emularity_win31', 'windows-3.11-in-dosbox', 'microsoft-win-3.1-boot-discs', 'windows-3.1_202610', 'win31vhd', 'dos_20240909'],
    ban: ['hungarian', 'dutch', 'greek', 'deutsch', 'pol', 'rus', 'arabic', 'fin', 'pc-98', 'drivers', 'thinkpad'],
    pick: {
      identifier: 'emularity_win31',
      files: ['win31_nonshell.zip'],
      confidence: 'high',
      reason: 'IA\'s own in-browser Windows 3.1 base: SOLARSYS_WIN / HUMANBODY_WIN / MSBEARTH_WIN all set dosbox_drive_d="emularity_win31/win31_nonshell.zip", i.e. the item-level file win31_nonshell.zip (2.8 MB) IS the mount that provides C:/D: for those games. Central directory proves 83 entries: minimal WINDOWS/ tree (5.49 MB uncompressed) + iniback/ + archive.bmp + runapp.bat (127 bytes) - and runapp.bat is exactly what emulator_start "d:\\runapp SETUP.exe" invokes. Sister images: win31.zip, win31_800x600.zip, win31-bloat.zip (9 MB). The real-install path stays windows-3.11-in-dosbox (Windows 3.11.iso + raw hdd-250mb/1gb .img + SB16 Win 3.1 drivers). Probes confirm Windows 3.11.iso 11.9 MB, hdd-250mb.zip -> hdd-250mb.img 252.4 MB raw, hdd-1gb.zip -> hdd-1gb.img 1055.9 MB raw, SB16W3X.ZIP = Creative Sound Blaster 16 Win 3.1 installer. Preinstalled VHD/qcow2 items are listed as fallbacks (wrong container for DOSBox).',
    },
  },
];

const MEDIA_EXT = /\.(zip|7z|rar|gz|tgz|tar|iso|bin|cue|img|ccd|sub|mdf|mds|d8?8|vhd|vdi|qcow2|vmdk|dmg|wic|2m?g|wim|fli|sdk|imd|hdm|fdi)$/i;
const SKIP_NAME = /^(_|\.|.*_files\.xml$|.*_meta\.(xml|sqlite)$|.*_archive\.torrent$|.*_screenshot.*$|.*\.tor$|.*\.meta$|history\/|__ia_thumb)/i;

// ---------------------------------------------------------------------------
// tiny cache + polite fetch plumbing
// ---------------------------------------------------------------------------
let cache = {};
try {
  if (!REFRESH) cache = JSON.parse(await readFile(CACHE_FILE, 'utf8'));
} catch {
  cache = {};
}
let lastRequestAt = 0;
const stats = { requests: 0, cacheHits: 0, httpHead: 0, rangeGets: 0 };

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function cachedFetch(key, loader) {
  const hit = cache[key];
  if (hit && Date.now() - hit.t < CACHE_TTL_MS) {
    stats.cacheHits++;
    return hit.v;
  }
  const gap = MIN_GAP_MS - (Date.now() - lastRequestAt);
  if (gap > 0) await sleep(gap);
  const v = await loader();
  lastRequestAt = Date.now();
  stats.requests++;
  cache[key] = { t: Date.now(), v };
  if (stats.requests % 15 === 0) {
    await mkdir(dirname(CACHE_FILE), { recursive: true });
    await writeFile(CACHE_FILE, JSON.stringify(cache)).catch(() => {});
  }
  return v;
}

/** keep >= MIN_GAP_MS between any two outbound requests */
async function gate() {
  const gap = MIN_GAP_MS - (Date.now() - lastRequestAt);
  if (gap > 0) await sleep(gap);
  lastRequestAt = Date.now();
}

function headers(extra = {}) {
  return { 'User-Agent': UA, ...extra };
}

/** HEAD-or-GET-without-body request; returns plain JSON-able record. */
async function headOnce(url, { origin = ORIGIN } = {}) {
  stats.httpHead++;
  await gate();
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      headers: headers(origin ? { Origin: origin } : {}),
    });
    const h = {};
    res.headers.forEach((value, name) => {
      h[name] = value;
    });
    return { url, status: res.status, headers: h };
  } catch (err) {
    return { url, status: 0, error: String(err && err.message ? err.message : err) };
  }
}

function pickHeader(h, name) {
  if (!h) return null;
  const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? h[k] : null;
}

async function rangeGet(url, { origin = ORIGIN, range = 'bytes=0-1023', ifRange = null } = {}) {
  stats.rangeGets++;
  await gate();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: headers(ifRange ? { Origin: origin, Range: range, 'If-Range': ifRange } : { Origin: origin, Range: range }),
    });
    const h = {};
    res.headers.forEach((value, name) => {
      h[name] = value;
    });
    let buf = Buffer.alloc(0);
    try {
      buf = Buffer.from(await res.arrayBuffer());
    } catch {
      buf = null;
    }
    return { url, status: res.status, headers: h, bodyBytes: buf ? buf.byteLength : -1, _buf: buf };
  } catch (err) {
    return { url, status: 0, error: String(err && err.message ? err.message : err) };
  }
}

/** Follow redirects manually, recording every hop with CORS-relevant headers. */
async function probeDownload(url, { ifRange = false } = {}) {
  const key = 'probe:' + url + (ifRange ? '#ifrange' : '');
  return cachedFetch(key, async () => {
    const hops = [];
    let cur = url;
    for (let i = 0; i < MAX_REDIRECTS; i++) {
      const h = await headOnce(cur);
      hops.push(summarise(h, 'HEAD'));
      const loc = h.status >= 300 && h.status < 400 ? pickHeader(h.headers, 'location') : null;
      if (!loc) break;
      cur = new URL(loc, cur).href;
    }
    // ranged GET against the final hop (also covers hosts that reject HEAD)
    const g = await rangeGet(cur);
    const gsum = summarise(g, 'GET-range-1k');
    delete g._buf;
    // if the final hop refused GET, walk back up the chain to find a working URL
    let working = gsum.status === 206 || gsum.status === 200 ? cur : null;
    if (!working) {
      for (const hop of hops.slice().reverse()) {
        const gg = await rangeGet(hop.url);
        const gs = summarise(gg, 'GET-range-1k');
        delete gg._buf;
        hops.push(gs);
        if (gs.status === 206 || gs.status === 200) {
          working = hop.url;
          break;
        }
      }
    }
    let conditional = null;
    if (ifRange && gsum.etag) {
      const bogus = await rangeGet(working || cur, { range: 'bytes=65536-66559', ifRange: '"00000000000000000000000000000000"' });
      const match = await rangeGet(working || cur, { range: 'bytes=65536-66559', ifRange: gsum.etag });
      delete bogus._buf;
      delete match._buf;
      conditional = {
        validator: gsum.etag,
        staleValidator: { status: bogus.status, contentRange: bogus.contentRange, contentLength: bogus.contentLength },
        matchingValidator: { status: match.status, contentRange: match.contentRange, contentLength: match.contentLength },
        resumable: match.status === 206 && bogus.status === 200,
      };
    }
    return { requestUrl: url, finalUrl: working || cur, hops, range: gsum, conditional };
  });
}

function summarise(rec, method) {
  const h = rec.headers || {};
  return {
    method,
    url: rec.url,
    host: safeHost(rec.url),
    status: rec.status,
    error: rec.error || null,
    acao: pickHeader(h, 'access-control-allow-origin'),
    acax: pickHeader(h, 'access-control-expose-headers') || pickHeader(h, 'Access-Control-Expose-Headers'),
    acsMaxAge: pickHeader(h, 'access-control-allow-methods'),
    acceptRanges: pickHeader(h, 'accept-ranges'),
    contentLength: pickHeader(h, 'content-length'),
    contentRange: pickHeader(h, 'content-range'),
    contentType: pickHeader(h, 'content-type'),
    etag: pickHeader(h, 'etag'),
    lastModified: pickHeader(h, 'last-modified'),
    location: pickHeader(h, 'location'),
    cacheControl: pickHeader(h, 'cache-control'),
    bodyBytes: rec.bodyBytes,
  };
}

function safeHost(u) {
  try {
    return new URL(u).host;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Archive.org API access
// ---------------------------------------------------------------------------
async function search(q, rows = 12) {
  const params = [
    ['q', q],
    ['rows', String(rows)],
    ['page', '1'],
    ['output', 'json'],
  ];
  for (const f of ['identifier', 'title', 'year', 'mediatype', 'language', 'emulator', 'platform', 'creator']) {
    params.push(['fl[]', f]);
  }
  const url = 'https://archive.org/advancedsearch.php?' + new URLSearchParams(params).toString();
  return cachedFetch('search:' + url, async () => {
    await gate();
    const res = await fetch(url, { headers: headers() });
    if (!res.ok) throw new Error('search HTTP ' + res.status + ' for ' + q);
    const j = await res.json();
    const docs = (j.response && j.response.docs) || [];
    return { numFound: (j.response && j.response.numFound) ?? docs.length, docs };
  });
}

async function metadata(identifier) {
  return cachedFetch('meta:' + identifier, async () => {
    await gate();
    const res = await fetch('https://archive.org/metadata/' + encodeURIComponent(identifier), {
      headers: headers(),
    });
    if (!res.ok) throw new Error('metadata HTTP ' + res.status + ' for ' + identifier);
    return res.json();
  });
}

function asArray(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}
function firstTitle(v) {
  const a = asArray(v);
  return a.length ? String(a[0]) : '';
}
function normLang(v) {
  const s = String(v || '').toLowerCase();
  if (!s) return null;
  if (s.startsWith('eng') || s === 'en') return 'en';
  if (s.startsWith('fre') || s === 'fr') return 'fr';
  if (s === 'none' || s === 'null') return null;
  return s.slice(0, 5);
}

function mediaFiles(md) {
  const out = [];
  for (const f of md.files || []) {
    const name = f.name || '';
    if (SKIP_NAME.test(name)) continue;
    if (!MEDIA_EXT.test(name)) continue;
    const size = Number(f.size);
    out.push({
      name,
      size: Number.isFinite(size) ? size : null,
      md5: f.md5 || null,
      sha1: f.sha1 || null,
      format: f.format || null,
    });
  }
  return out.sort((a, b) => (b.size || 0) - (a.size || 0));
}

function emulatorMeta(md) {
  const m = md.metadata || {};
  const e = {
    emulator: m.emulator || null,
    emulator_ext: m.emulator_ext || null,
    emulator_start: m.emulator_start || null,
  };
  for (const [k, v] of Object.entries(m)) {
    if (/^(dosbox_[a-z0-9_]+|emulator_[a-z0-9_]+)$/i.test(k) && !e[k]) e[k] = String(v);
  }
  return e.emulator || e.emulator_ext || e.emulator_start ? e : null;
}

function score(cand, t) {
  let s = 0;
  const hay = (cand.identifier + ' ' + cand.itemTitle).toLowerCase();
  if (t.leads.includes(cand.identifier)) s += 100;
  if ((cand.mediatype || '').toLowerCase() === 'software') s += 20;
  if (cand.language === 'en') s += 12;
  else if (cand.language) s -= 40;
  for (const b of t.ban || []) if (hay.includes(b)) s -= 120;
  if (cand.emulatorMeta) s += 30;
  if (cand.files.some((f) => /\.(zip|7z)$/i.test(f.name))) s += 8;
  if (cand.files.some((f) => /\.(iso|img|bin)$/i.test(f.name))) s += 4;
  if (/19\d{2}|20\d{2}/.test(String(cand.year || ''))) s += 2;
  return s;
}

function defaultRecommended(cand) {
  // prefer a single redistributable-shaped archive, else the biggest disc image set
  const archives = cand.files.filter((f) => /\.(zip|7z)$/i.test(f.name) && (f.size || 0) > 1_000_000);
  if (archives.length) return [archives[0].name];
  const sets = {};
  for (const f of cand.files) {
    if (!/\.(iso|img|bin|cue|ccd|sub|mds|mdf)$/i.test(f.name)) continue;
    const base = f.name.replace(/\.(iso|img|bin|cue|ccd|sub|mds|mdf)$/i, '').toLowerCase();
    (sets[base] ||= []).push(f.name);
  }
  const best = Object.values(sets).sort((a, b) => b.length - a.length)[0];
  if (best) return best;
  return cand.files.length ? [cand.files[0].name] : [];
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
const byHost = {};
function recordProbe(where, probe) {
  const entries = [probe.range, ...probe.hops].filter(Boolean);
  for (const hop of entries) {
    if (!hop.host) continue;
    const h = (byHost[hop.host] ||= { requests: 0, statuses: {}, acao: {}, acceptRanges: {}, exposes: {}, rangeStatuses: {}, examples: [] });
    h.requests++;
    h.statuses[hop.status] = (h.statuses[hop.status] || 0) + 1;
    if (hop.method === 'GET-range-1k') {
      h.rangeStatuses[hop.status] = (h.rangeStatuses[hop.status] || 0) + 1;
      h.acao[hop.acao || 'none'] = (h.acao[hop.acao || 'none'] || 0) + 1;
      h.acceptRanges[hop.acceptRanges || 'none'] = (h.acceptRanges[hop.acceptRanges || 'none'] || 0) + 1;
      h.exposes[hop.acax || 'none'] = (h.exposes[hop.acax || 'none'] || 0) + 1;
      if (h.examples.length < 3) h.examples.push({ where, url: hop.url, status: hop.status, acao: hop.acao, acceptRanges: hop.acceptRanges, etag: hop.etag, contentRange: hop.contentRange });
    }
  }
}

/**
 * Read a remote ZIP's central directory with two small ranged GETs (no full download).
 * Proves what is actually inside an Archive zip (e.g. is SOLARSYS.zip a bootable DOSBox bundle?).
 */
async function peekZip(url, maxEntries = 800) {
  return cachedFetch('peek:' + url + '#' + maxEntries, () => peekZipUncached(url, maxEntries));
}

async function peekZipUncached(url, maxEntries) {
  // archive.org /download/ answers 302, so resolve the chain first (cached by probeDownload)
  const probed = await probeDownload(url);
  const finalUrl = probed.finalUrl;
  const sizeMatch = /\/([0-9]+)\s*$/.exec(probed.range.contentRange || '');
  const total = sizeMatch ? Number(sizeMatch[1]) : 0;
  if (!total) return { ok: false, reason: 'no total size from Content-Range', url: finalUrl };
  url = finalUrl;
  const eocdStart = Math.max(0, total - 66);
  const tail = await rangeGet(url, { range: `bytes=${eocdStart}-${total - 1}` });
  if ((tail.status !== 206 && tail.status !== 200) || !tail._buf) return { ok: false, status: tail.status, reason: 'tail range refused' };
  const buf = tail._buf;
  let sig = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { sig = i; break; }
  if (sig < 0) return { ok: false, reason: 'EOCD not found (zip64 or not a zip)' };
  const cdSize = buf.readUInt32LE(sig + 12);
  const cdOffset = buf.readUInt32LE(sig + 16);
  const count = buf.readUInt16LE(sig + 10);
  const cdRes = await rangeGet(url, { range: `bytes=${cdOffset}-${cdOffset + Math.min(cdSize, 500000) - 1}` });
  const cd = cdRes._buf;
  if (!cd) return { ok: false, reason: 'central directory range refused' };
  const entries = [];
  let p = 0;
  while (p + 46 <= cd.length && entries.length < count && entries.length < maxEntries) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break;
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const uncompSize = cd.readUInt32LE(p + 24);
    const method = cd.readUInt16LE(p + 10);
    const flags = cd.readUInt16LE(p + 8);
    const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({
      name,
      uncompSize,
      method,
      localOffset: cd.readUInt32LE(p + 42),
      encrypted: !!(flags & 1),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { ok: true, totalBytes: total, entryCount: count, listed: entries.length, truncated: entries.length < count, entries };
}

async function corsProbeApi(label, url) {
  const key = 'cors:' + url;
  return cachedFetch(key, async () => {
    await gate();
    const res = await fetch(url, { headers: headers({ Origin: ORIGIN }) });
    const h = {};
    res.headers.forEach((v, k) => {
      h[k] = v;
    });
    return {
      label,
      url,
      status: res.status,
      acao: pickHeader(h, 'access-control-allow-origin'),
      acam: pickHeader(h, 'access-control-allow-methods'),
      acax: pickHeader(h, 'access-control-expose-headers'),
      contentType: pickHeader(h, 'content-type'),
    };
  });
}

const zipPeeks = {};
const EMULATOR_SEARCHES = [
  'emulator:(dosbox) AND title:("Magic School Bus")',
  'emulator:(dosbox) AND title:("Busytown")',
  'emulator:(dosbox) AND title:("Putt-Putt")',
  'emulator:(dosbox) AND title:("Math Blaster")',
  'emulator:(dosbox) AND title:("Windows 3.1")',
  'emulator:(dosbox) AND title:("Human Body")',
];

/**
 * --browser: confirm the CORS conclusion from a real Chromium page origin instead of
 * inferring it from headers. Needs playwright's chromium; skips cleanly when absent.
 */
async function browserCorsCheck(targetUrl) {
  let chromium;
  const loadErrors = [];
  for (const mod of ['playwright', '@playwright/test']) {
    try {
      ({ chromium } = await import(mod));
      break;
    } catch (err) {
      loadErrors.push(mod + ': ' + String((err && err.message) || err).split('\n')[0]);
    }
  }
  if (!chromium) return { skipped: 'no playwright module importable', loadErrors };
  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset=utf-8><title>cors probe</title>');
  });
  await new Promise((resolve, reject) => srv.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  let browser;
  try {
    browser = await chromium.launch();
    const pg = await (await browser.newContext()).newPage();
    await pg.goto('http://localhost:' + port + '/');
    const pageResult = await pg.evaluate(async (url) => {
      const run = async (label, init) => {
        try {
          const r = await fetch(url, init);
          let readable = 'unreadable';
          try {
            // read at most one chunk, then cancel: never buffer a whole disc image
            const reader = r.body.getReader();
            const first = await reader.read();
            readable = first.done ? 0 : first.value.byteLength;
            await reader.cancel().catch(() => {});
          } catch {
            /* opaque or blocked */
          }
          return { label, fetched: true, type: r.type, status: r.status, readableBytes: readable };
        } catch (err) {
          return { label, fetched: false, error: String((err && err.name) || err) };
        }
      };
      return {
        origin: location.origin,
        results: [
          await run('default', undefined),
          await run('with-range-header', { headers: { Range: 'bytes=0-1023' } }),
          await run('mode-no-cors', { mode: 'no-cors' }),
        ],
      };
    }, targetUrl);
    return { browser: 'chromium', targetUrl, ...pageResult };
  } catch (err) {
    return { targetUrl, error: String((err && err.message) || err) };
  } finally {
    if (browser) await browser.close().catch(() => {});
    srv.close();
  }
}

const catArg = (() => {
  const i = process.argv.indexOf('--cat');
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

const peekArg = (() => {
  const i = process.argv.indexOf('--peek');
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

const results = [];
for (const t of TARGETS) {
  const seen = new Map();
  if (!PROBE_ONLY) {
    for (const q of t.queries) {
      let res;
      try {
        res = await search(q);
      } catch (err) {
        console.error('search failed', q, String(err.message || err));
        continue;
      }
      for (const d of res.docs) {
        const id = d.identifier;
        if (!id || seen.has(id)) continue;
        seen.set(id, {
          identifier: id,
          itemTitle: firstTitle(d.title),
          year: d.year ?? null,
          language: normLang(d.language),
          mediatype: d.mediatype ?? null,
          platform: asArray(d.platform).join('; ') || null,
          searchEmulator: asArray(d.emulator).join('; ') || null,
        });
      }
    }
    for (const id of t.leads) if (!seen.has(id)) seen.set(id, { identifier: id, itemTitle: '', year: null, language: null, mediatype: null, platform: null, searchEmulator: null });
  } else if (t.pick.identifier) {
    seen.set(t.pick.identifier, { identifier: t.pick.identifier, itemTitle: '', year: null, language: null, mediatype: null, platform: null, searchEmulator: null });
  }

  // enrich with metadata, capped per target; known leads and the curated pick go first
  const priority = new Set([...(t.leads || []), t.pick.identifier].filter(Boolean));
  const ordered = [...seen.keys()].sort((a, b) => (priority.has(b) ? 1 : 0) - (priority.has(a) ? 1 : 0));
  for (const must of priority) if (!ordered.includes(must)) ordered.unshift(must);
  const ids = ordered.slice(0, DISCOVER ? 9 : 12);
  const candidates = [];
  for (const id of ids) {
    let md;
    try {
      md = await metadata(id);
    } catch (err) {
      console.error('metadata failed', id, String(err.message || err));
      continue;
    }
    const m = md.metadata || {};
    const cand = {
      identifier: id,
      itemTitle: firstTitle(m.title) || seen.get(id)?.itemTitle || '',
      year: m.year ?? seen.get(id)?.year ?? null,
      language: normLang(m.language) || seen.get(id)?.language || 'unknown',
      mediatype: m.mediatype || seen.get(id)?.mediatype || null,
      platform: asArray(m.platform).join('; ') || seen.get(id)?.platform || null,
      metadataEmpty: !Array.isArray(md.files),
      accessRestricted: /true/i.test(String(m['access-restricted'] || '')),
      licenseUrl: m.licenseurl || null,
      publisher: asArray(m.publisher).join('; ') || null,
      platformField: asArray(m.platform).join('; ') || null,
      description: String(asArray(m.description).join(' ').replace(/\s+/g, ' ')).slice(0, 300) || null,
      downloadUrlCount: (md.files || []).length,
      emulatorMeta: emulatorMeta(md),
      server: md.server || null,
      dir: md.dir || null,
      files: mediaFiles(md),
      downloadedFrom: 'https://archive.org/metadata/' + id,
    };
    cand.recommendedFiles = t.pick.identifier === id && t.pick.files.length ? t.pick.files : defaultRecommended(cand);
    cand.score = score(cand, t);
    cand.notes = candidateNotes(cand, t);
    candidates.push(cand);
  }
  candidates.sort((a, b) => b.score - a.score);

  if (DISCOVER) {
    console.log('\n### ' + t.gameId + ' — ' + t.title);
    for (const c of candidates) {
      console.log(
        `  ${c.score >= 0 ? ' ' : ''}${c.score} ${c.identifier} | ${c.itemTitle.slice(0, 55)} | ${c.year} ${c.language} ${c.mediatype} | emu=${c.emulatorMeta ? JSON.stringify(c.emulatorMeta) : 'null'}`,
      );
      for (const f of c.files.slice(0, 4)) console.log(`        ${(f.size / 1e6).toFixed(1)}MB ${f.name} [${f.format}]`);
      if (c.description) console.log('        desc: ' + c.description.slice(0, 170));
    }
    results.push({ target: t, candidates });
    continue;
  }

  const best = t.pick.identifier || (candidates[0] && candidates[0].recommendedFiles.length ? candidates[0].identifier : null);
  const bestCand = candidates.find((c) => c.identifier === best);

  // HTTP probes: recommended file of the pick + up to one alternate candidate file
  const probeTargets = [];
  if (bestCand && bestCand.recommendedFiles[0]) {
    probeTargets.push({ identifier: best, file: bestCand.recommendedFiles[0], role: 'best' });
  }
  const alt = candidates.find((c) => c.identifier !== best && c.recommendedFiles[0]);
  if (alt) probeTargets.push({ identifier: alt.identifier, file: alt.recommendedFiles[0], role: 'alternate' });

  const probes = [];
  for (const pt of probeTargets) {
    const url = 'https://archive.org/download/' + pt.identifier + '/' + encodeURIComponent(pt.file);
    const p = await probeDownload(url, { ifRange: pt.role === 'best' });
    p.where = t.gameId + ':' + pt.role;
    probes.push(p);
    recordProbe(p.where, p);
  }
  if (bestCand) {
    const zips = (bestCand.recommendedFiles || []).filter((f) => /\.zip$/i.test(f)).slice(0, 3);
    const files = [];
    for (const z of zips) {
      const peek = await peekZip('https://archive.org/download/' + best + '/' + encodeURIComponent(z), 800);
      const rec = { file: z, ...peek, topLevel: topLevels(peek.entries) };
      rec.sampleEntries = (peek.entries || []).slice(0, 15).map((e) => e.name);
      delete rec.entries;
      files.push(rec);
    }
    if (files.length) zipPeeks[t.gameId] = { identifier: best, files };
  }
  for (const ex of t.external || []) {
    const p = await probeDownload(ex.url);
    p.where = t.gameId + ':' + ex.label;
    probes.push(p);
    recordProbe(p.where, p);
  }

  results.push({
    target: t,
    candidates,
    best,
    confidence: bestCand ? t.pick.confidence : 'low',
    pickReason: t.pick.reason,
    probes,
  });
  console.log(`done ${t.gameId}: best=${best || 'NONE'} candidates=${candidates.length} probes=${probes.length}`);
}

// --- items that already carry Archive in-browser emulator metadata ("gold": a boot config exists)
const emulationReady = [];
{
  const ids = new Set();
  for (const q of EMULATOR_SEARCHES) {
    try {
      const r = await search(q, 12);
      for (const d of r.docs) ids.add(d.identifier);
    } catch (err) {
      console.error('emulator search failed', q, String(err.message || err));
    }
  }
  for (const id of [...ids].slice(0, 16)) {
    let md;
    try {
      md = await metadata(id);
    } catch {
      continue;
    }
    const em = emulatorMeta(md);
    if (!em) continue;
    const files = mediaFiles(md);
    emulationReady.push({
      identifier: id,
      itemTitle: firstTitle(md.metadata?.title),
      year: md.metadata?.year ?? null,
      language: normLang(md.metadata?.language) || 'unknown',
      emulatorMeta: em,
      biggestMediaFile: files[0] ? { name: files[0].name, size: files[0].size, format: files[0].format } : null,
      downloadUrl: files[0] ? 'https://archive.org/download/' + id + '/' + encodeURIComponent(files[0].name) : null,
    });
  }
}

if (catArg) {
  const m = /^([^/]+)\/(.+?):(.+)$/.exec(catArg);
  if (!m) throw new Error('--cat wants "<identifier>/<archive.zip>:<entry name>"');
  const [, id, zipFile, entryName] = m;
  const peek = await peekZip('https://archive.org/download/' + id + '/' + encodeURIComponent(zipFile), 2000);
  const entry = (peek.entries || []).find((e) => e.name === entryName || e.name.toLowerCase() === entryName.toLowerCase());
  if (!entry) throw new Error('entry not in central directory: ' + entryName);
  const probed = await probeDownload('https://archive.org/download/' + id + '/' + encodeURIComponent(zipFile));
  const url = probed.finalUrl;
  const lo = await rangeGet(url, { range: 'bytes=' + entry.localOffset + '-' + (entry.localOffset + 29) });
  const lh = lo._buf;
  if (!lh || lh.length < 30) throw new Error('local header read failed: ' + lo.status);
  const compSize = lh.readUInt32LE(18);
  const nameLen = lh.readUInt16LE(26);
  const extraLen = lh.readUInt16LE(28);
  const method = lh.readUInt16LE(8);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const body = await rangeGet(url, { range: 'bytes=' + start + '-' + (start + compSize - 1) });
  let bytes = body._buf || Buffer.alloc(0);
  if (method === 8) bytes = zlib.inflateRawSync(bytes);
  console.log(
    JSON.stringify(
      { id, zipFile, entry: entryName, method, compSize, uncompSize: entry.uncompSize, text: bytes.toString('utf8') },
      null,
      2,
    ),
  );
  await mkdir(dirname(CACHE_FILE), { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(cache));
  process.exit(0);
}

if (peekArg) {
  const slash = peekArg.indexOf('/');
  const id = peekArg.slice(0, slash);
  const file = peekArg.slice(slash + 1);
  const peek = await peekZip('https://archive.org/download/' + id + '/' + encodeURIComponent(file), 800);
  console.log(
    JSON.stringify(
      { id, file, ok: peek.ok, totalBytes: peek.totalBytes, entryCount: peek.entryCount, listed: peek.listed, truncated: peek.truncated, reason: peek.reason, topLevel: topLevels(peek.entries) },
      null,
      2,
    ),
  );
  await mkdir(dirname(CACHE_FILE), { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(cache));
  process.exit(0);
}

if (DISCOVER) {
  process.exit(0);
}

const apiCors = [];
apiCors.push(
  await corsProbeApi(
    'metadata-api',
    'https://archive.org/metadata/' + (results[0].best || 'msdos_Richard_Scarrys_Busytown_1993'),
  ),
);
apiCors.push(
  await corsProbeApi(
    'search-api',
    'https://archive.org/advancedsearch.php?q=title%3A%28busytown%29&fl%5B%5D=identifier&rows=1&output=json',
  ),
);
apiCors.push(await corsProbeApi('details-html', 'https://archive.org/details/msdos_Richard_Scarrys_Busytown_1993'));

const out = {
  generatedAt: new Date().toISOString(),
  generator: 'research/archive-probe.mjs',
  userAgent: UA,
  originUnderTest: ORIGIN,
  requests: stats,
  method: {
    search: 'https://archive.org/advancedsearch.php?q=...&output=json (rows<=12 per query, 1 req/sec)',
    metadata: 'https://archive.org/metadata/<identifier>',
    downloadProbe: 'HEAD with Origin header, manual redirect follow (max 5 hops), then GET Range: bytes=0-1023 with Origin',
    policy: 'no full downloads; response cache TTL 24h outside the repo (ARCHIVE_PROBE_CACHE to relocate)',
    cli: 'node research/archive-probe.mjs [--refresh|--discover|--probe-only|--browser|--peek <id>/<file>|--cat <id>/<file>:<entry>]',
  },
  browserCorsCheck: BROWSER
    ? [await browserCorsCheck('https://archive.org/metadata/SOLARSYS_WIN'), await browserCorsCheck('https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip')]
    : [{ skipped: 'run with --browser' }],
  browserEmulationReady: emulationReady,
  searchApiNotes: {
    emulatorFieldSearch: 'advancedsearch.php supports the indexed `emulator` field, e.g. q=emulator:(dosbox) AND title:("Magic School Bus") -> finds items with a ready-made in-browser boot config.',
    corsReadyApis: 'metadata + advancedsearch answer 200 with Access-Control-Allow-Origin: * (see httpProbe.apiCors), so item discovery and manifest building can run fully client-side in the PWA.',
    downloadsBlocked: 'download URLs (archive.org/302 -> dn*.ca.archive.org) never send Access-Control-Allow-Origin, so readable browser downloads need a same-origin relay or manual import.',
    politeDefaults: 'rows<=12 per query, >=1.1 s between requests, UA retro-learning-research/0.1, 24 h response cache outside the repo ($TMPDIR/retro-learning-archive-probe)',
  },
  titles: results.map((r) => {
    const t = r.target;
    return {
      gameId: t.gameId,
      title: t.title,
      queries: t.queries,
      candidates: r.candidates.map((c) => ({
        identifier: c.identifier,
        itemTitle: c.itemTitle,
        year: c.year,
        language: c.language,
        mediatype: c.mediatype,
        platform: c.platform,
        publisher: c.publisher,
        accessRestricted: c.accessRestricted,
        description: c.description,
        emulatorMeta: c.emulatorMeta,
        files: c.files,
        recommendedFiles: c.recommendedFiles,
        score: c.score,
        notes: c.notes,
      })),
      best: r.best,
      confidence: r.confidence,
      pickReason: r.pickReason,
      zipPeek: zipPeeks[t.gameId] || null,
    };
  }),
  httpProbe: {
    note: 'per-host summary of HEAD/Range probes against archive.org download URLs and the ScummVM demo host',
    hosts: byHost,
    apiCors,
    probes: results.flatMap((r) =>
      (r.probes || []).map((p) => ({
        where: p.where,
        requestUrl: p.requestUrl,
        finalUrl: p.finalUrl,
        redirectChain: p.hops.filter((h) => h.method === 'HEAD').map((h) => `${h.status} ${h.url}${h.location ? ' -> ' + h.location : ''}`),
        head: p.hops[0],
        rangeGet: p.range,
        conditional: p.conditional,
      })),
    ),
  },
};

await mkdir(dirname(CACHE_FILE), { recursive: true });
await writeFile(CACHE_FILE, JSON.stringify(cache));
await writeFile(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
console.log(
  'titles=' +
    out.titles.length +
    ' best!=null=' +
    out.titles.filter((x) => x.best).length +
    ' confidence(high|medium|low)=' +
    ['high', 'medium', 'low'].map((c) => c + ':' + out.titles.filter((x) => x.confidence === c).length).join(',') +
    ' emulationReady=' +
    out.browserEmulationReady.length,
);
console.log(
  'wrote ' +
    OUT_FILE +
    ` requests=${stats.requests} cacheHits=${stats.cacheHits} heads=${stats.httpHead} rangeGets=${stats.rangeGets}`,
);

function candidateNotes(c, t) {
  const notes = [];
  if (c.metadataEmpty) notes.push('metadata API returned {} although search lists it (item withdrawn or renamed; verify before use)');
  if (t.leads.includes(c.identifier)) notes.push('known lead');
  if (c.emulatorMeta) notes.push('has Archive in-browser emulator metadata');
  if (c.accessRestricted) notes.push('metadata flags access-restricted');
  if (c.language && c.language !== 'en' && c.language !== 'unknown') notes.push('non-English: ' + c.language);
  const big = c.files[0];
  if (big) {
    if (big.size > 700_000_000) notes.push('largest file ' + mb(big.size) + ' exceeds comfortable single-download size');
    notes.push('largest media file ' + big.name + ' ' + mb(big.size));
  } else notes.push('no media-shaped files found');
  if (/\b(3do|macintosh|mac)\b/i.test(c.itemTitle)) notes.push('non-DOS/Windows platform edition');
  if (/\bdvd\b/i.test(c.itemTitle)) notes.push('DVD video release, not software');
  if (/beta|prototype|remaster/i.test(c.itemTitle)) notes.push('beta/prototype/remaster variant');
  return notes.join('; ');
}
function topLevels(entries) {
  if (!entries) return null;
  const agg = new Map();
  for (const e of entries) {
    const parts = String(e.name).split('/');
    const key = parts.length > 1 ? parts[0] + '/' : parts[0];
    const cur = agg.get(key) || { count: 0, bytes: 0 };
    cur.count++;
    cur.bytes += e.uncompSize || 0;
    agg.set(key, cur);
  }
  return [...agg.entries()]
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, 25)
    .map(([name, v]) => ({ name, count: v.count, uncompBytes: v.bytes }));
}
function mb(n) {
  return (n / 1e6).toFixed(1) + ' MB';
}
