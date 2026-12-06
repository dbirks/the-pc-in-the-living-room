/**
 * SEC-SERVE: adversarial battery against server/serve.mjs, the production static
 * server + relay host (docs/security-review.md). These tests spawn the real
 * `node server/serve.mjs` on a random port with a temp docroot, because the
 * finding under test (a malformed percent-encoded URL killing the process) only
 * exists end-to-end.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// vitest rewrites import.meta.url, so locate the server from the vitest root (the repo).
const SERVE = join(process.cwd(), 'server', 'serve.mjs');
const SECRET = 'OUTSIDE-THE-DOCROOT-secret';

let root = '';
let outside = '';
let port = 0;
let child: ChildProcessWithoutNullStreams;
let stderr = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const p = (probe.address() as { port: number }).port;
      probe.close(() => resolve(p));
    });
  });
}

interface Resp {
  status: number;
  headers: Record<string, string>;
  body: string;
}

function get(path: string, headers: Record<string, string> = {}): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ port, path, method: 'GET', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c as Buffer));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: Object.fromEntries(
            Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]),
          ),
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('request timed out')));
    req.end();
  });
}

function alive(): boolean {
  return child.exitCode === null && !child.killed;
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'sec-serve-'));
  outside = mkdtempSync(join(tmpdir(), 'sec-outside-'));
  writeFileSync(join(root, 'index.html'), '<h1>index</h1>\n');
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)\n');
  writeFileSync(join(outside, 'secret.txt'), SECRET);
  // A symlink inside the docroot (a build step, a vendor/ checkout, a careless
  // `cp -a` can create one) — does the server follow it?
  symlinkSync(outside, join(root, 'link'));
  port = await freePort();
  if (!existsSync(SERVE)) throw new Error(`cannot find ${SERVE} (run vitest from the repo root)`);
  child = spawn(process.execPath, [SERVE, '--port', String(port), '--dir', root], {
    cwd: process.cwd(),
    env: process.env,
  });
  child.stdout.resume();
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  await new Promise<void>((resolve, reject) => {
    const started = setTimeout(() => reject(new Error(`serve.mjs did not start: ${stderr}`)), 5000);
    const tick = setInterval(() => {
      get('/')
        .then(() => {
          clearTimeout(started);
          clearInterval(tick);
          resolve();
        })
        .catch(() => undefined);
    }, 100);
  });
});

afterAll(() => {
  if (alive()) child.kill('SIGKILL');
});

describe('serve.mjs: static file handling', () => {
  const TRAVERSALS = [
    '/../secret.txt',
    '/assets/../../etc/passwd',
    '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/%2e%2e/%2e%2e/etc/passwd',
    '/....//....//etc/passwd',
    '/%252e%252e%252f%252e%252e%252fetc%252fpasswd',
    '/assets/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/%2f%2e%2e%2f%2e%2e%2fetc/passwd',
    '/%00/../etc/passwd',
    '//etc/passwd',
    '/./../../etc/passwd',
  ];

  for (const path of TRAVERSALS) {
    it(`never answers ${path} with a file outside the docroot`, async () => {
      const res = await get(path);
      const body = res.body;
      expect(body).not.toContain('root:');
      expect(body).not.toContain(SECRET);
      expect([200, 404]).toContain(res.status); // SPA fallback or 404, never /etc/passwd
    });
  }

  it('SEC-SRV-SYMLINK (med, characterisation): a symlink below the docroot is followed out of it', async () => {
    // safeJoin only confines the *lexical* path; statSync/createReadStream then
    // happily follow a symlink that points above the root. serve.mjs never
    // resolves realpath, so whatever ends up inside --dir decides what is served.
    const res = await get('/link/secret.txt');
    expect(res.status).toBe(200);
    expect(res.body).toContain(SECRET);
  });

  it('serve.mjs does send the cross-origin isolation trio', async () => {
    const res = await get('/');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-embedder-policy']).toBe('require-corp');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  // it.fails = expected to fail until serve.mjs sends the header set proposed in
  // docs/security-review.md §SEC-SRV-HEADERS (CSP, nosniff, Referrer-Policy).
  it.fails('SEC-SRV-HEADERS (med): no CSP, no nosniff, no Referrer-Policy on any response', async () => {
    const res = await get('/');
    expect(res.headers['content-security-policy']).toBeTypeOf('string');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('same-origin');
  });

  it('SEC-SRV-RANGE (low): advertise-accept-ranges but ignore Range', async () => {
    const res = await get('/assets/app.js', { range: 'bytes=0-6' });
    expect(res.status).toBe(200); // should be 206 + 7 bytes, or Accept-Ranges should go
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.body).toContain('console.log');
  });

  it('SEC-SRV-BIND (med): the default bind address is 0.0.0.0, so /api/ (an unauthenticated, allow-listed proxy) is open to the whole LAN', async () => {
    const addrs = Object.values(networkInterfaces())
      .flatMap((list) => list ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal);
    if (addrs.length === 0) return; // a box with no LAN interface: nothing to prove here
    const lanIp = addrs[0]!.address;
    const res = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({ host: lanIp, port, path: '/api/other', method: 'GET' }, (r) => {
        r.resume();
        r.on('end', () => resolve(r.statusCode ?? 0));
      });
      req.on('error', reject);
      req.end();
    });
    // 404 = the relay answered *on the LAN address*; the relay has no auth at all.
    expect(res).toBe(404);
  });

  it('SEC-SRV-CRASH (high): one malformed percent-encoded URL kills the whole server', async () => {
    // `safeJoin()` calls decodeURIComponent() outside any try/catch, so a
    // URIError escapes the request listener and node exits: an unauthenticated
    // LAN peer (or any link a child clicks) takes the living-room box down.
    await get('/%zz').catch(() => undefined);
    const deadline = Date.now() + 3000;
    while (alive() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    expect(alive(), `server survived /%zz; stderr was:\n${stderr}`).toBe(false);
    expect(child.exitCode).not.toBe(0);
    expect(stderr).toContain('URIError');
  });
});
