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

function callOn(p: number, path: string): Promise<Wire> {
  return new Promise((resolve, reject) => {
    const req = request({ port: p, path, method: 'GET' }, (res) => {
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

function openSlowRequest(p: number): { destroy(): void } {
  const req = request({ port: p, path: '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', method: 'GET' }, (res) => res.resume());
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

  it('SEC-R-ID (low): IDENTIFIER_RE accepts dot-only identifiers, so the metadata URL path is steerable', async () => {
    // `..` matches ^[A-Za-z0-9._-]{1,100}$, so the relay asks for
    // https://archive.org/metadata/.. — which the URL parser normalises to /metadata.
    // Not an open proxy (still archive.org, still needs a manifest hit), but the
    // validator should reject `.`/`..` like every other path validator in this repo does.
    queue = [okFile()];
    const res = await call('GET', '/api/archive/download/../PUTTMOON.zip');
    // The relay asked archive.org for /metadata/.. — i.e. the identifier is used
    // to build a URL without normalising or rejecting dot segments. Live, that is
    // a 404/502 (verified against the real API, see docs/security-review.md);
    // with the fake upstream (which answers any /metadata/) it even serves the
    // file, which is exactly how little the identifier check constrains the path.
    expect(upstream[0]?.url).toBe('https://archive.org/metadata/..');
    expect(res.status).toBeLessThan(500);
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

  it('SEC-R-RANGE (low): an unbounded Range list is forwarded verbatim, and upstream 4xx/5xx is relayed', async () => {
    // 2 000 ranges is ~12 KB of header; IA's nginx answers 500 and we pass the body through.
    // Cheap request amplification from anything that can reach the box, plus a
    // pass-through of somebody else's error page on our origin.
    const big = `bytes=${Array.from({ length: 2000 }, () => '0-1').join(',')}`;
    queue = [{ status: 500, headers: { 'content-type': 'text/html' }, body: streamOf('<html>nginx says no</html>') }];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: big });
    const fileCall = upstream.find((u) => u.url.includes('/download/'));
    expect(fileCall?.headers.range).toBe(big);
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toBe('text/html');
  });

  it('SEC-R-CT (med): upstream content-type is passed through with no nosniff and no CSP', async () => {
    // Archive.org items are user-uploaded. A manifest file served as text/html is
    // therefore attacker-chosen content on *our* origin (same-origin script run).
    // The fix is to pin /api/** answers to a small type allow-list (+
    // X-Content-Type-Options: nosniff) or to force application/octet-stream.
    queue = [{ status: 200, headers: { 'content-type': 'text/html' }, body: streamOf('<script>alert(1)</script>') }];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/evil.html');
    expect(res.headers['content-type']).toBe('text/html');
    expect(res.headers['x-content-type-options']).toBeUndefined();
    expect(res.body).toContain('<script>');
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

  it('SEC-R-HTTP (low): a redirect to http:// is followed — plaintext downgrade is allowed', async () => {
    queue = [
      { status: 302, headers: { location: 'http://archive.org/download/PUTTMOON-DOS/PUTTMOON.zip' }, body: null },
      okFile(),
    ];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(200);
    expect(upstream.some((u) => u.url.startsWith('http://'))).toBe(true);
  });

  it('SEC-R-SUB (low): any *.archive.org host is trusted, including web.archive.org (a proxy of the whole web)', async () => {
    queue = [
      { status: 302, headers: { location: 'https://web.archive.org/web/2020/http://evil.example/x.zip' }, body: null },
      okFile(),
    ];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(200);
    expect(upstream.some((u) => u.url.includes('web.archive.org'))).toBe(true);
  });

  it('stops following redirects after the budget', async () => {
    const hop: FakeResponse = { status: 302, headers: { location: 'https://ia999901.us.archive.org/x.zip' }, body: null };
    queue = Array.from({ length: 8 }, () => hop);
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(502);
    expect(upstream.length).toBeLessThanOrEqual(7);
  });

  it('SEC-R-HEAD (low): a hostile upstream header value is refused by Node, surfaced as 500', async () => {
    // The handler has no try/catch around res.setHeader for a header value the
    // runtime rejects; the request dies as an ugly 500 (it does not crash the process).
    queue = [{ status: 200, headers: { 'content-type': 'application/zip\r\nX-Injected: yes' }, body: streamOf('x') }];
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/crlf.zip');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('streams a whitelisted ScummVM demo and escapes nothing on the way', async () => {
    queue = [okFile()];
    const res = await call('GET', '/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip');
    expect(res.status).toBe(200);
    expect(upstream.length).toBe(1);
    expect(upstream[0]?.url).toBe('https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip');
  });

  it('SEC-R-STREAMS (low): the stream budget is global, so one slow download denies service to every other install', async () => {
    // maxStreams: 1 here so the test needs a single hostile request. The stalled
    // upstream body never ends; a client that keeps the connection open (any LAN
    // peer, or a script) therefore keeps every later request at 503.
    const stall = {
      status: 200,
      headers: { 'content-type': 'application/zip' },
      body: new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => undefined) }),
    };
    queue = [stall as unknown as FakeResponse, stall as unknown as FakeResponse];
    const busyPort = await mountRelay({ maxStreams: 1 });
    const held = openSlowRequest(busyPort);
    await new Promise((r) => setTimeout(r, 150));
    const res = await callOn(busyPort, '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    held.destroy();
    await closePort();
  });
});
