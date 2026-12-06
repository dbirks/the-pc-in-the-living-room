/**
 * Relay tests: the handler is mounted on a real node:http server on an ephemeral port and
 * talked to with a real HTTP client; only the upstream `fetch` is faked. Bodies are
 * node:stream/web ReadableStreams because that is what `Readable.fromWeb` accepts, and the
 * jsdom test environment does not provide an undici `Response`.
 */
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { ReadableStream } from 'node:stream/web';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain-ESM module without type declarations (tests the .mjs directly)
import { createRelayHandler } from '../../server/archive-relay.mjs';

interface FakeResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
  json?(): Promise<unknown>;
}

type IncomingHttp = IncomingMessage['headers'];

interface Recorded {
  url: string;
  headers: Record<string, string> | undefined;
}

const manifest = {
  files: [
    { name: 'PUTTMOON.zip', size: '11636885', format: 'ZIP' },
    { name: 'sub dir/NESTED.zip', size: '10', format: 'ZIP' },
    { name: '__ia_thumb.jpg', size: '16153', format: 'Item Tile' },
  ],
  metadata: { title: 'Putt-Putt Goes to the Moon' },
};

let server: Server;
let port = 0;
let fetchCalls: Recorded[] = [];
let responses: FakeResponse[] = [];
let nextCalled = 0;

function streamOf(text: string, chunkSize = 4096): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, Math.min(offset + chunkSize, bytes.byteLength)));
      offset += chunkSize;
    },
  });
}

function fakeResponse(
  status: number,
  headers: Record<string, string>,
  body: ReadableStream<Uint8Array> | null = null,
  json?: unknown,
): FakeResponse {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: (name: string) => lower.get(name.toLowerCase()) ?? null },
    body,
    ...(json === undefined ? {} : { json: async () => json }),
  };
}

function metadataResponse(): FakeResponse {
  return fakeResponse(200, { 'content-type': 'application/json' }, null, manifest);
}

/** Minimal GET/HEAD against an arbitrary port (used by the per-test relay instances). */
function callOn(port: number, path: string, method = 'GET'): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const req = request({ port, path, method }, (res) => {
      res.resume();
      res.on('end', () => resolvePromise(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });
}

async function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: IncomingHttp; body: string }> {
  return await new Promise((resolvePromise, reject) => {
    const req = request({ port, path, method, headers }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk as Buffer));
      res.on('end', () =>
        resolvePromise({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  const fetchImpl = makeFetch();
  const handler = createRelayHandler({ fetchImpl });
  server = createServer((req, res) => handler(req, res, () => {
    nextCalled += 1;
    res.statusCode = 404;
    res.end('fell through to next()');
  }));
  await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolvePromise, reject) =>
    server.close((err) => (err ? reject(err) : resolvePromise())),
  );
});

/** Metadata is served by the fake unconditionally; only file requests consume `responses`. */
function makeFetch(): (url: string | URL, init?: { headers?: Record<string, string> }) => Promise<Response> {
  return async (url: string | URL, init?: { headers?: Record<string, string> }) => {
    const href = String(url);
    fetchCalls.push({ url: href, headers: init?.headers });
    const response = href.includes('/metadata/') ? metadataResponse() : responses.shift();
    if (!response) throw new Error(`unexpected upstream call: ${href}`);
    return response as unknown as Response;
  };
}

function reset(upstream: FakeResponse[]) {
  fetchCalls = [];
  responses = upstream;
}

/** Upstream calls for file bytes, i.e. ignoring the (cached) metadata lookups. */
function fileCalls(): Recorded[] {
  return fetchCalls.filter((call_) => !call_.url.includes('/metadata/'));
}

describe('archive relay', () => {
  it('refuses identifiers that are not bare names', async () => {
    reset([]);
    const res = await call('GET', '/api/archive/download/bad*id/PUTTMOON.zip');
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body).error).toMatch(/identifier/);
    expect(fetchCalls).toHaveLength(0);
  });

  it('refuses path traversal in the file name', async () => {
    reset([]);
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/../SECRET.zip');
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body).error).toMatch(/path/);

    reset([]);
    const encoded = await call('GET', '/api/archive/download/PUTTMOON-DOS/%2e%2e%2fetc%2fpasswd');
    expect(encoded.status).toBe(404);
  });

  it('404s a file that is not in the item manifest', async () => {
    reset([]);
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/NOT-THERE.zip');
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body).error).toMatch(/manifest/);
    // only the metadata request was made, never the download
    expect(fetchCalls.map((c) => c.url)).toEqual(['https://archive.org/metadata/PUTTMOON-DOS']);
  });

  it('follows archive.org redirects but refuses foreign ones with 502', async () => {
    reset([
      fakeResponse(302, { location: 'https://evil.example.org/payload.zip' }),
    ]);
    const bad = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(bad.status).toBe(502);
    expect(fileCalls()[0]?.url).toBe('https://archive.org/download/PUTTMOON-DOS/PUTTMOON.zip');

    responses = [
      fakeResponse(302, { location: 'https://dn721801.ca.archive.org/0/items/PUTTMOON-DOS/PUTTMOON.zip' }),
      fakeResponse(302, { location: 'https://example.com/nope' }),
    ];
    const hopThenBad = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip');
    expect(hopThenBad.status).toBe(502);
    expect(fileCalls()[2]?.url).toBe('https://dn721801.ca.archive.org/0/items/PUTTMOON-DOS/PUTTMOON.zip');
  });

  it('streams a 206 with the Range forwarded and archive headers passed through', async () => {
    reset([
      fakeResponse(206, {
        'content-range': 'bytes 0-1023/11636885',
        'content-length': '1024',
        'content-type': 'application/zip',
        'etag': '"60d605a4-8630b2a"',
        'accept-ranges': 'bytes',
        'set-cookie': 'session=secret',
      }, streamOf('x'.repeat(1024))),
    ]);
    const res = await call('GET', '/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip', { range: 'bytes=0-1023' });
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 0-1023/11636885');
    expect(res.headers['content-length']).toBe('1024');
    expect(res.headers['etag']).toBe('"60d605a4-8630b2a"');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body).toHaveLength(1024);
    expect(fileCalls()[0]?.headers).toEqual({ range: 'bytes=0-1023' });
  });

  it('answers HEAD with headers and no body, and escapes nested file names', async () => {
    reset([
      fakeResponse(200, { 'content-length': '11636885', 'content-type': 'application/zip' }, streamOf('never sent')),
    ]);
    const res = await call('HEAD', '/api/archive/download/PUTTMOON-DOS/sub%20dir/NESTED.zip');
    expect(res.status).toBe(200);
    expect(res.body).toBe('');
    expect(fileCalls()[0]?.url).toBe('https://archive.org/download/PUTTMOON-DOS/sub%20dir/NESTED.zip');
  });

  it('caches item metadata for 10 minutes', async () => {
    let metadataHits = 0;
    const strict = await new Promise<{ port: number; close(): Promise<void> }>((resolvePromise) => {
      const fetchImpl = async (url: string | URL) => {
        const href = String(url);
        if (href.includes('/metadata/')) {
          metadataHits += 1;
          return metadataResponse() as unknown as Response;
        }
        return fakeResponse(200, { 'content-length': '3' }, streamOf('abc')) as unknown as Response;
      };
      const handler = createRelayHandler({ fetchImpl });
      const strictServer = createServer((req, res) => handler(req, res, () => res.end()));
      strictServer.listen(0, '127.0.0.1', () =>
        resolvePromise({
          port: (strictServer.address() as AddressInfo).port,
          close: () => new Promise<void>((r) => void strictServer.close(() => r())),
        }),
      );
    });
    const path = '/api/archive/download/PUTTMOON-DOS/__ia_thumb.jpg';
    await callOn(strict.port, path);
    await callOn(strict.port, path);
    expect(metadataHits).toBe(1);
    await strict.close();
  });

  it('relays whitelisted ScummVM demos and nothing else', async () => {
    fetchCalls = [];
    responses = [
      fakeResponse(200, { 'content-length': '7', 'accept-ranges': 'bytes' }, streamOf('demozip')),
    ];
    const ok = await call('HEAD', '/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip');
    expect(ok.status).toBe(200);
    expect(fetchCalls[0]?.url).toBe('https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip');
    expect(ok.body).toBe('');

    const traversal = await call('GET', '/api/scummvm-demo/../../etc/passwd');
    expect(traversal.status).toBe(404);
    const notZip = await call('GET', '/api/scummvm-demo/scumm/he/shell.sh');
    expect(notZip.status).toBe(404);
  });

  it('404s unknown /api/ routes and lets everything else through to next()', async () => {
    const other = await call('GET', '/api/other');
    expect(other.status).toBe(404);
    expect(JSON.parse(other.body).error).toBe('not found');

    const before = nextCalled;
    const index = await call('GET', '/library');
    expect(index.status).toBe(404); // our stub server, not the relay, answered
    expect(nextCalled).toBe(before + 1);
    expect(index.body).toContain('fell through');
  });

  it('returns 503 once the concurrent-stream budget is used up', async () => {
    const strict = await new Promise<{ port: number; close(): Promise<void> }>((resolvePromise) => {
      const fetchImpl = async () =>
        fakeResponse(200, { 'content-length': '5' }, new ReadableStream<Uint8Array>({ start() {} })) as unknown as Response;
      const handler = createRelayHandler({ fetchImpl, maxStreams: 1 });
      const strictServer = createServer((req, res) => handler(req, res, () => res.end()));
      strictServer.listen(0, '127.0.0.1', () =>
        resolvePromise({
          port: (strictServer.address() as AddressInfo).port,
          close: () => new Promise<void>((r) => void strictServer.close(() => r())),
        }),
      );
    });

    // The first stream never produces a byte, so no response head is flushed either: fire it
    // and forget, and give the server a moment to register the in-flight stream.
    const stuck = request({ port: strict.port, path: '/api/scummvm-demo/scumm/he/a.zip', method: 'GET' });
    stuck.on('error', () => undefined);
    stuck.end();
    await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 150));

    const busy = await new Promise<number>((resolvePromise, reject) => {
      const req = request({ port: strict.port, path: '/api/scummvm-demo/scumm/he/b.zip', method: 'GET' }, (res) => {
        res.resume();
        res.on('end', () => resolvePromise(res.statusCode ?? 0));
      });
      req.on('error', reject);
      req.end();
    });
    expect(busy).toBe(503);
    stuck.destroy();
    await strict.close();
  });
});
