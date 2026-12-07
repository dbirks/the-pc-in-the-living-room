/**
 * SEC-RELAY: adversarial battery against server/archive-relay.mjs (milestone-7 security
 * review, docs/security-review.md). Only the upstream `fetch` is faked; the handler runs on
 * a real node:http server so the wire behaviour (header injection, status, method handling)
 * is the production one. Every test records the upstream URLs the relay actually asked for:
 * the property under test is "this process must never fetch anything that is not an
 * archive.org/scummvm.org allow-listed download".
 */
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { ReadableStream } from 'node:stream/web';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain-ESM module without type declarations
import { createRelayHandler } from '../../server/archive-relay.mjs';

interface FakeResponse {
  status: number;
  headers: Record<string, string>;
  body: ReadableStream<Uint8Array> | null;
  json?: unknown;
}

const MANIFEST = {
  files: [
    { name: 'PUTTMOON.zip', size: '11636885' },
    { name: 'sub dir/NESTED.zip', size: '10' },
    { name: '__ia_thumb.jpg', size: '16153' },
    // An item whose name is hostile, to see whether the manifest check can be steered.
    { name: 'evil.html', size: '10' },
    { name: 'crlf.zip', size: '10' },
  ],
  metadata: { title: 'Putt-Putt Goes to the Moon' },
};

/** Upstream URLs the relay asked for, in order. */
let upstream: Array<{ url: string; headers: Record<string, string | undefined> }> = [];
/** Responses for non-metadata requests, consumed in order. */
let queue: FakeResponse[] = [];
const logLines: string[] = [];

function streamOf(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, Math.min(offset + 64, bytes.byteLength)));
      offset += 64;
    },
  });
}

/** A second relay instance on its own port, with its own options. */
let extraServer: Server | null = null;
async function mountRelay(options: Record<string, unknown>): Promise<number> {
  const handler = createRelayHandler({
    fetchImpl: fakeFetch as unknown as typeof fetch,
    log: (m: string) => logLines.push(m),
    ...options,
  });
  extraServer = createServer((req, res) => handler(req, res, () => {
    res.statusCode = 404;
    res.end('next()');
  }));
  await new Promise<void>((resolve) => extraServer?.listen(0, '127.0.0.1', resolve));
  return (extraServer!.address() as AddressInfo).port;
}

function callOn(p: number, path: string, headers: Record<string, string> = {}): Promise<Wire> {
  return new Promise((resolve, reject) => {
    const req = request({ port: p, path, method: 'GET', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk as Buffer));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

function openSlowRequest(p: number, client?: string): { destroy(): void } {
  const req = request(
    { port: p, path: '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', method: 'GET', headers: client ? { 'x-test-client': client } : {} },
    (res) => res.resume(),
  );
  req.on('error', () => undefined);
  req.end();
  return req;
}

function closePort(): Promise<void> {
  return new Promise((resolve, reject) => {
    extraServer?.close((err) => (err ? reject(err) : resolve()));
    extraServer = null;
  });
}

function fakeFetch(url: string | URL, init?: { headers?: Record<string, string> }): Promise<Response> {
  const href = String(url);
  upstream.push({ url: href, headers: init?.headers ?? {} });
  if (href.includes('/metadata/')) {
    return Promise.resolve({
      status: 200,
      headers: { get: () => 'application/json' },
      body: null,
      json: async () => MANIFEST,
    } as unknown as Response);
  }
  const next = queue.shift();
  if (!next) throw new Error(`unexpected upstream call: ${href}`);
  const lower = new Map(Object.entries(next.headers).map(([k, v]) => [k.toLowerCase(), v]));
  return Promise.resolve({
    status: next.status,
    headers: { get: (name: string) => lower.get(name.toLowerCase()) ?? null },
    body: next.body,
  } as unknown as Response);
}

let server: Server;
let port = 0;

beforeAll(async () => {
  const handler = createRelayHandler({ fetchImpl: fakeFetch as unknown as typeof fetch, log: (m: string) => logLines.push(m) });
  server = createServer((req, res) => handler(req, res, () => {
    res.statusCode = 404;
    res.end('fell through to next()');
  }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

afterEach(() => {
  upstream = [];
  queue = [];
  logLines.length = 0;
});

interface Wire {
  status: number;
  headers: IncomingMessage['headers'];
  body: string;
}

function call(method: string, path: string, headers: Record<string, string> = {}): Promise<Wire> {
  return new Promise((resolve, reject) => {
    const req = request({ port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk as Buffer));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

function okFile(): FakeResponse {
  return { status: 200, headers: { 'content-type': 'application/zip' }, body: streamOf('zipbytes') };
}

/** Nothing outside the two allow-listed origins was ever requested. */
function assertAllowedUpstreamOnly(): void {
  for (const callInfo of upstream) {
    const url = new URL(callInfo.url);
    const ia =
      (url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org')) &&
      (url.pathname.startsWith('/metadata/') || url.pathname.startsWith('/download/'));
    const scumm =
      url.hostname === 'downloads.scummvm.org' && url.pathname.startsWith('/frs/demos/');
    if (!ia && !scumm) throw new Error(`relay fetched a non-allow-listed upstream URL: ${callInfo.url}`);
  }
}

describe('relay: open-proxy and traversal battery (SEC-R*)', () => {
  const REFUSALS: Array<[string, string]> = [
    ['/api/archive/download/PUTTMOON-DOS/..%2f..%2fetc%2fpasswd', 'single-encoded traversal'],
    ['/api/archive/download/PUTTMOON-DOS/%2e%2e/%2e%2e/etc/passwd', 'dot-encoded traversal'],
    ['/api/archive/download/PUTTMOON-DOS/%252e%252e%252fpasswd', 'double-encoded traversal'],
    ['/api/archive/download/PUTTMOON-DOS/....//etc/passwd', 'quadruple-dot trick'],
    ['/api/archive/download/PUTTMOON-DOS/..\\..\\windows\\win.ini', 'backslash separators'],
    ['/api/archive/download/PUTTMOON-DOS/%00passwd', 'NUL byte'],
    ['/api/archive/download/PUTTMOON-DOS/%2fetc%2fpasswd', 'absolute path'],
    ['/api/archive/download/PUTTMOON-DOS//../../etc/passwd', 'double slash + traversal'],
    ['/api/archive/download/..%2f..%2f..%2fetc/passwd', 'traversal in the identifier'],
    ['/api/archive/download/evil.com/index.html/x', 'identifier that looks like a host'],
    ['/api/archive/download/PUTTMOON-DOS/NOPE.zip', 'file not in the item manifest'],
    ['/api/archive/download/PUTTMOON-DOS/sub%20dir/NOPE.zip', 'nested path not in the manifest'],
    ['/api/scummvm-demo/scumm/he/../../he/x.zip', 'scummvm-demo traversal'],
    ['/api/scummvm-demo/scumm/he/%2e%2e.zip', 'scummvm-demo encoded dots'],
    ['/api/scummvm-demo/%65%76%69%6c.com/x.zip', 'scummvm-demo host-shaped path'],
    ['/api/scummvm-demo/scumm/he/x.sh', 'scummvm-demo non-zip'],
    ['/api/scummvm-demo/scumm/he/../x.zip', 'scummvm-demo dot-dot'],
    ['/api//archive/download/PUTTMOON-DOS/PUTTMOON.zip', 'empty segment before the namespace'],
    ['/api/../api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', 'dot-dot back into the namespace'],
  ];

  for (const [path, label] of REFUSALS) {
    it(`refuses ${label} without leaving the allow-list`, async () => {
      const res = await call('GET', path);
      expect(res.status, path).toBeGreaterThanOrEqual(400);
      expect(res.status, path).toBeLessThan(500); // hostile input is a client error, never a 5xx crash
      assertAllowedUpstreamOnly();
    });
  }

  it('does not treat an encoded %2fapi as its own namespace', async () => {
    const res = await call('GET', '/%2fapi%2farchive%2fdownload%2fPUTTMOON-DOS%2fPUTTMOON.zip');
    expect(res.status).toBe(404); // handed to next() → the static server answers
    expect(upstream.length).toBe(0);
  });

  it('404s non-GET methods and unknown /api/ routes', async () => {
    expect((await call('POST', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip')).status).toBe(404);
    expect((await call('PUT', '/api/scummvm-demo/scumm/he/x.zip')).status).toBe(404);
    expect((await call('GET', '/api/evil')).status).toBe(404);
    expect(upstream.length).toBe(0);
  });

  it('400s malformed percent-encoding instead of crashing', async () => {
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/%e0%a4%.zip');
    expect(res.status).toBe(400);
  });

  it('SEC-R-ID (low, FIXED): dot-only identifiers are refused and never reach the metadata URL', async () => {
    // `..` used to match ^[A-Za-z0-9._-]{1,100}$, so the relay asked archive.org for
    // /metadata/.. (live: 502 `metadata unavailable`). Every other path validator in
    // this repo rejects dot segments; so does this one now.
    for (const path of ['/api/archive/download/PUTTMOON.zip', '/api/archive/download/../PUTTMOON.zip', '/api/archive/download/./PUTTMOON.zip']) {
      const res = await call('GET', path);
      expect(res.status, path).toBe(404);
      expect(JSON.parse(res.body).error, path).toMatch(/identifier|not found/);
    }
    expect(upstream.length).toBe(0); // not one request left this process

    // A real identifier still works, and is URL-encoded on the way in.
    queue = [okFile()];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(200);
    // (The 10-minute metadata cache may already hold this item from an earlier test.)
    expect(upstream.some((u) => u.url.includes('/metadata/..') || u.url.endsWith('/metadata'))).toBe(false);
    expect(upstream.some((u) => u.url === 'https://archive.org/download/PUTTMOON-DOS/PUTTMOON.zip')).toBe(true);
  });

  it('forwards only Range and If-Range upstream', async () => {
    queue = [okFile()];
    await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', {
      range: 'bytes=0-15',
      cookie: 'session=steal-me',
      authorization: 'Bearer nope',
      'x-eve': 'header',
      'if-range': '"etag"',
    });
    const fileCall = upstream.find((u) => u.url.includes('/download/'));
    expect(fileCall?.headers.range).toBe('bytes=0-15');
    expect(fileCall?.headers['if-range']).toBe('"etag"');
    expect(fileCall?.headers.cookie).toBeUndefined();
    expect(fileCall?.headers.authorization).toBeUndefined();
    expect(fileCall?.headers['x-eve']).toBeUndefined();
  });

  it('SEC-R-RANGE (low, FIXED): one simple bytes=a-b range is forwarded; anything else is a 416 from us', async () => {
    // 2 000 ranges is ~12 KB of header; IA's nginx used to answer 500 and we passed its
    // HTML error page through, onto *our* origin. Now nothing malformed goes upstream.
    const big = `bytes=${Array.from({ length: 2000 }, () => '0-1').join(',')}`;
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: big });
    expect(res.status).toBe(416);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).not.toContain('nginx');
    expect(upstream.filter((u) => !u.url.includes('/metadata/'))).toEqual([]); // never forwarded

    // A two-range request is the same story, and so is garbage or an impossible span.
    for (const bad of ['bytes=0-1,4-5', 'bytes=abc-def', 'bytes=-512', 'thing=0-1', 'bytes=5-1', 'bytes=0-999999999999']) {
      const r = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: bad });
      expect(r.status, bad).toBe(416);
    }
    expect(upstream.filter((u) => !u.url.includes('/metadata/'))).toEqual([]);

    // One simple range still works — closed, and open-ended, which is exactly what
    // acquire.ts resumes with (`bytes=<n>-`) and what a paused install depends on.
    queue = [okFile()];
    const ok = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: 'bytes=0-15' });
    expect(ok.status).toBe(200);
    expect(upstream.find((u) => u.url.includes('/download/'))?.headers.range).toBe('bytes=0-15');
    queue = [okFile()];
    const open = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: 'bytes=1024-' });
    expect(open.status).toBe(200);
    expect(upstream.filter((u) => u.url.includes('/download/'))[1]?.headers.range).toBe('bytes=1024-');

    // An oversized single span is a 416 too, not a 2 GB proxy request.
    queue = [okFile()];
    const narrowPort = await mountRelay({ maxRangeSpan: 1024 });
    const tooWide = await callOn(narrowPort, '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', {
      range: 'bytes=0-65535',
    });
    expect(tooWide.status).toBe(416);
    queue = [okFile()];
    const fits = await callOn(narrowPort, '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: 'bytes=0-1023' });
    expect(fits.status).toBe(200);
    await closePort();
  });

  it('SEC-R-CT (med, FIXED): upstream content-type is never trusted — octet-stream, attachment, nosniff, sandbox', async () => {
    // Archive.org items are user-uploaded. A manifest file served as text/html used to
    // be attacker-chosen content on *our* origin: same-origin script, and with it the
    // auth hash, the games and the saves.
    queue = [{ status: 200, headers: { 'content-type': 'text/html' }, body: streamOf('<script>alert(1)</script>') }];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/evil.html');
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(String(res.headers['content-disposition'])).toMatch(/^attachment; filename="evil\.html"$/);
    expect(res.headers['content-security-policy']).toBe('sandbox');
    expect(res.body).toContain('<script>'); // the bytes still arrive — as data, not as a page

    // A zip keeps its validators and is still a download.
    queue = [{ status: 200, headers: { 'content-type': 'application/zip', 'content-length': '8', etag: '"abc"' }, body: streamOf('zipbytes') }];
    const zip = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(zip.headers['content-type']).toBe('application/octet-stream');
    expect(zip.headers['etag']).toBe('"abc"');
    expect(String(zip.headers['content-disposition'])).toContain('filename="PUTTMOON.zip"');

    // A genuine image is the one exception: the item tile picture may be served as image/*.
    queue = [{ status: 200, headers: { 'content-type': 'image/jpeg' }, body: streamOf('jpegbytes') }];
    const thumb = await call('GET', '/api/archive/download/PUTTMOON-DOS/__ia_thumb.jpg');
    expect(thumb.headers['content-type']).toBe('image/jpeg');
    expect(thumb.headers['content-disposition']).toBeUndefined();
    expect(thumb.headers['x-content-type-options']).toBe('nosniff');

    // …but the exception needs the *name* to be an image too, so an item that claims
    // image/png for a .html file cannot steer it.
    queue = [{ status: 200, headers: { 'content-type': 'image/png' }, body: streamOf('x') }];
    const lie = await call('GET', '/api/archive/download/PUTTMOON-DOS/evil.html');
    expect(lie.headers['content-type']).toBe('application/octet-stream');
  });

  it('drops Set-Cookie and other hop headers from upstream', async () => {
    queue = [
      {
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'set-cookie': 'session=from-archive',
          'transfer-encoding': 'chunked',
        },
        body: streamOf('zipbytes'),
      },
    ];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
  });

  it('refuses a redirect off the archive.org allow-list with 502 and never fetches it', async () => {
    queue = [
      { status: 302, headers: { location: 'https://evil.example/x.zip' }, body: null },
      okFile(),
    ];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(502);
    expect(res.body).toContain('off the archive.org allow-list');
    expect(upstream.some((u) => u.url.includes('evil.example'))).toBe(false);
    expect(upstream.length).toBeLessThanOrEqual(2); // metadata (cached) + the refused hop
  });

  it('SEC-R-HTTP (low, FIXED): a redirect to http:// is refused with 502 and never fetched', async () => {
    // Following it would have delivered the game bytes over plaintext.
    queue = [
      { status: 302, headers: { location: 'http://archive.org/download/PUTTMOON-DOS/PUTTMOON.zip' }, body: null },
      okFile(),
    ];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(502);
    expect(res.body).toContain('redirect off https');
    expect(upstream.some((u) => u.url.startsWith('http://'))).toBe(false);
    expect(upstream.length).toBeLessThanOrEqual(2); // metadata (cached across tests) + the refused hop

    // A Location that is not a URL at all is a 502 too, not a crash.
    queue = [{ status: 302, headers: { location: 'not a url' }, body: null }];
    const junk = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(junk.status).toBe(502);
  });

  it('SEC-R-SUB (low, FIXED): the host allow-list is explicit and web.archive.org is not on it', async () => {
    // web.archive.org proxies the whole web: one allowed hop to /web/2id_/http://evil…
    // yields attacker bytes. The relay now knows exact names plus the two shapes IA's
    // /download/ really redirects to (measured live 2026-12-07; see ADR 0011).
    queue = [
      { status: 302, headers: { location: 'https://web.archive.org/web/2020/http://evil.example/x.zip' }, body: null },
      okFile(),
    ];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(502);
    expect(res.body).toContain('allow-list');
    expect(upstream.some((u) => u.url.includes('web.archive.org'))).toBe(false);

    // Any other subdomain is gone too — including one reached over http.
    for (const host of ['https://evil.archive.org', 'https://downloads.example.org', 'http://ia999901.us.archive.org']) {
      queue = [{ status: 302, headers: { location: host + '/x.zip' }, body: null }, okFile()];
      const r = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
      expect(r.status, host).toBe(502);
      expect(upstream.some((u) => u.url.startsWith(host)), host).toBe(false);
    }

    // …and the hosts IA really redirects to still work.
    for (const host of ['https://ia999901.us.archive.org', 'https://dn721801.ca.archive.org']) {
      queue = [{ status: 302, headers: { location: host + '/0/items/PUTTMOON-DOS/PUTTMOON.zip' }, body: null }, okFile()];
      const r = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
      expect(r.status, host).toBe(200);
      expect(upstream.some((u) => u.url.startsWith(host)), host).toBe(true);
    }
  });

  it('stops following redirects after the budget', async () => {
    const hop: FakeResponse = { status: 302, headers: { location: 'https://ia999901.us.archive.org/x.zip' }, body: null };
    queue = Array.from({ length: 8 }, () => hop);
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(502);
    expect(upstream.length).toBeLessThanOrEqual(7);
  });

  it('SEC-R-HEAD (low, FIXED): an illegal upstream header value is dropped, not surfaced as a 500', async () => {
    // The passthrough loop used to hand whatever the upstream said straight to
    // res.setHeader; a CRLF in the value made Node throw and the request died as an
    // unmapped 500. Copied headers are now whitelisted by name *and* by shape.
    queue = [{ status: 200, headers: { etag: 'abc\r\nX-Injected: yes', 'content-type': 'application/zip' }, body: streamOf('zipbytes') }];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/crlf.zip');
    expect(res.status).toBe(200);
    expect(res.headers['etag']).toBeUndefined();
    expect(res.headers['x-injected']).toBeUndefined();
    expect(res.body).toBe('zipbytes');
    expect(logLines.join('\n')).toMatch(/dropped illegal upstream etag/);

    // A hostile content-type is simply not a header we copy any more (SEC-R-CT).
    queue = [{ status: 200, headers: { 'content-type': 'application/zip\r\nX-Injected: yes' }, body: streamOf('zipbytes') }];
    const ct = await call('GET', '/api/archive/download/PUTTMOON-DOS/crlf.zip');
    expect(ct.status).toBe(200);
    expect(ct.headers['content-type']).toBe('application/octet-stream');
    expect(ct.headers['x-injected']).toBeUndefined();

    // An impossible content-length is refused too — it would lie about the body.
    queue = [{ status: 200, headers: { 'content-type': 'application/zip', 'content-length': '999999999999999999999' }, body: streamOf('zipbytes') }];
    const len = await call('GET', '/api/archive/download/PUTTMOON-DOS/crlf.zip');
    expect(len.status).toBe(200);
    expect(len.headers['content-length']).toBeUndefined();
  });

  it('streams a whitelisted ScummVM demo and escapes nothing on the way', async () => {
    queue = [okFile()];
    const res = await call('GET', '/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip');
    expect(res.status).toBe(200);
    expect(upstream.length).toBe(1);
    expect(upstream[0]?.url).toBe('https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip');
  });

  it('SEC-R-STREAMS (low, FIXED): the budget is per client too, and a stalled stream dies on its idle timer', async () => {
    // Before: one deliberate download from any LAN device turned every other install
    // into `503 Retry-After: 5` forever, because the budget was global and untimed.
    // Now: 2 streams per client by default, and an idle timeout that gives the slot back.
    const stall = {
      status: 200,
      headers: { 'content-type': 'application/zip' },
      body: new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => undefined) }),
    };
    const perClientPort = await mountRelay({
      maxStreams: 8,
      maxStreamsPerClient: 1,
      // The test says who the client is, because every socket here is 127.0.0.1.
      clientKey: (req: { headers: Record<string, string | undefined> }) => String(req.headers['x-test-client']),
    });
    queue = [
      {
        status: 200,
        headers: { 'content-type': 'application/zip' },
        body: new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => undefined) }),
      } as unknown as FakeResponse,
    ];
    const held = openSlowRequest(perClientPort, 'alice');
    await new Promise((r) => setTimeout(r, 200));
    // Alice is at her limit although 7 of 8 slots are free…
    const aliceBlocked = await callOn(perClientPort, '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { 'x-test-client': 'alice' });
    expect(aliceBlocked.status).toBe(503);
    expect(aliceBlocked.headers['retry-after']).toBe('5');
    // …and Bob still gets his game.
    queue = [okFile()];
    const bob = await callOn(perClientPort, '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { 'x-test-client': 'bob' });
    expect(bob.status).toBe(200);
    held.destroy();
    await closePort();

    // A stalled upstream is reclaimed by the idle timer instead of being held open.
    const idlePort = await mountRelay({ maxStreams: 1, maxStreamsPerClient: 1, streamIdleMs: 200 });
    queue = [stall as unknown as FakeResponse];
    const stalled = openSlowRequest(idlePort);
    await new Promise((r) => setTimeout(r, 700)); // past the idle timeout, twice over
    queue = [{ status: 200, headers: { 'content-type': 'application/zip' }, body: streamOf('zipbytes') }];
    const afterIdle = await callOn(idlePort, '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(afterIdle.status).toBe(200);
    expect(afterIdle.body).toBe('zipbytes');
    stalled.destroy();
    await closePort();
  });

});
