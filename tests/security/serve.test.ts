/**
 * SEC-SERVE: adversarial battery against server/serve.mjs, the production static
 * server + relay host (docs/security-review.md). These tests spawn the real
 * `node server/serve.mjs` on a random port with a temp docroot, because the
 * finding under test (a malformed percent-encoded URL killing the process) only
 * exists end-to-end.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { connect as netConnect } from 'node:net';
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
let stdout = '';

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

/** A request against an explicit host — how we prove what address the box listens on. */
function lanRequest(host: string, path: string, targetPort = port): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host, port: targetPort, path, method: 'GET', timeout: 4000 }, (res) => {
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
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.end();
  });
}

async function waitForListening(p: number, host: string): Promise<void> {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      await lanRequest(host, '/', p);
      return;
    } catch {
      if (Date.now() > deadline) throw new Error(`nothing listening on ${host}:${p}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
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
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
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

  it('SEC-SRV-SYMLINK (med, FIXED): a symlink below the docroot is not followed out of it', async () => {
    // safeJoin() confined the *lexical* path only; the handler now realpath()s the
    // resolved file and requires it to sit inside realpath(--dir), so a symlink left
    // below --dir by a vendor checkout or a `cp -a` answers 404 instead of /etc/passwd.
    const res = await get('/link/secret.txt');
    expect(res.status).toBe(404);
    expect(res.body).not.toContain(SECRET);
    // …while real files below the docroot still work.
    expect((await get('/assets/app.js')).status).toBe(200);
  });

  it('serve.mjs does send the cross-origin isolation trio', async () => {
    const res = await get('/');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-embedder-policy']).toBe('require-corp');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('SEC-SRV-HEADERS (med, FIXED): CSP, nosniff, Referrer-Policy and Permissions-Policy on every response', async () => {
    for (const path of ['/', '/assets/app.js', '/nothing-here', '/%zz']) {
      const res = await get(path);
      expect(res.headers['x-content-type-options'], path).toBe('nosniff');
      expect(res.headers['referrer-policy'], path).toBe('no-referrer');
      expect(res.headers['permissions-policy'], path).toContain('camera=()');
      const csp = res.headers['content-security-policy'];
      expect(csp, path).toBeTypeOf('string');
      // The four things a hostile HTML file served from this origin would need.
      for (const directive of [
        "default-src 'self'",
        // 'unsafe-eval' is measured, not sloppiness: js-dos 8.5.4's own loader
        // eval.call(window, glueSource) and the game does not boot without it (ADR 0011).
        // What still has to be absent is the thing that stops hostile content running:
        "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'self'",
      ]) {
        expect(csp, `${directive} missing on ${path}`).toContain(directive);
      }
      expect(csp, `inline script must stay blocked on ${path}`).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(csp, path).not.toMatch(/https?:\/\/[^;"]*\.example/);
      // Measured decision (ADR 0011): the box is http:// on a LAN, and upgrading
      // insecure requests would break every /api/ call.
      expect(csp, path).not.toContain('upgrade-insecure-requests');
    }
  });

  it('SEC-SRV-RANGE (low): advertise-accept-ranges but ignore Range', async () => {
    const res = await get('/assets/app.js', { range: 'bytes=0-6' });
    expect(res.status).toBe(200); // should be 206 + 7 bytes, or Accept-Ranges should go
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.body).toContain('console.log');
  });

  // SEC-HOST-QUERY follow-up: /scummvm-host.html used to be the one path that
  // needed `script-src-attr 'unsafe-inline'` (its inline oncontextmenu handler,
  // measured one violation per load without the exception). The handler moved
  // into scummvm-host.js, so the host iframe now answers under the exact same
  // policy as every other response — and nothing may quietly re-add the
  // exception without an explicit test change here.
  it('the ScummVM host page is served under the plain app CSP: no script-src-attr exception', async () => {
    writeFileSync(join(root, 'scummvm-host.html'), '<canvas id="canvas"></canvas>\n');
    const host = await get('/scummvm-host.html');
    expect(host.status).toBe(200);
    const app = await get('/');
    expect(host.headers['content-security-policy']).toBe(app.headers['content-security-policy']);
    expect(host.headers['content-security-policy']).not.toContain('script-src-attr');
  });

  it('SEC-SRV-BIND (med, FIXED): the default bind is 127.0.0.1, so /api/ is not open to the LAN', async () => {
    const addrs = Object.values(networkInterfaces())
      .flatMap((list) => list ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal);
    if (addrs.length === 0) return; // a box with no LAN interface: nothing to prove here
    const lanIp = addrs[0]!.address;
    // Before the fix this answered 404 (the relay, unauthenticated, on every interface).
    // Now the socket is not even listening there: ECONNREFUSED, not an answer.
    await expect(lanRequest(lanIp, '/api/other')).rejects.toThrow();
    // …and the same path on loopback still works, so it is the bind, not the route.
    expect((await get('/api/other')).status).toBe(404);
  });

  it('serve.mjs starts with the bind address in its first line and honours --host/RL_HOST', async () => {
    expect(stdout).toMatch(/bound to 127\.0\.0\.1/);
    const lanIp = Object.values(networkInterfaces())
      .flatMap((list) => list ?? [])
      .find((a) => a.family === 'IPv4' && !a.internal)?.address;
    if (!lanIp) return; // no second address to bind
    const port2 = await freePort();
    const child2 = spawn(process.execPath, [SERVE, '--port', String(port2), '--dir', root, '--host', lanIp], {
      cwd: process.cwd(),
    });
    child2.stdout.resume();
    child2.stderr.resume();
    try {
      await waitForListening(port2, lanIp);
      expect((await lanRequest(lanIp, '/api/other', port2)).status).toBe(404);
    } finally {
      child2.kill('SIGKILL');
    }
    // Same via the environment variable, and with the warning the operator must see.
    const port3 = await freePort();
    const child3 = spawn(process.execPath, [SERVE, '--port', String(port3), '--dir', root], {
      cwd: process.cwd(),
      env: { ...process.env, RL_HOST: '0.0.0.0' },
    });
    let out3 = '';
    child3.stdout.on('data', (chunk: Buffer) => {
      out3 += chunk.toString('utf8');
    });
    child3.stderr.on('data', (chunk: Buffer) => {
      out3 += chunk.toString('utf8');
    });
    try {
      await waitForListening(port3, '127.0.0.1');
      expect(out3).toMatch(/bound to 0\.0\.0\.0/);
      expect(out3).toMatch(/unauthenticated/);
    } finally {
      child3.kill('SIGKILL');
    }
  });

  it('SEC-SRV-CRASH (high, FIXED): one malformed percent-encoded URL is a 400 and the server keeps serving', async () => {
    // `safeJoin()` used to call decodeURIComponent() outside any try/catch, so a
    // URIError escaped the request listener and node exited: an unauthenticated LAN
    // peer (or any link a child clicks) took the living-room box down.
    for (const bad of ['/%zz', '/%e0%a4%', '/assets/%ff%fe.js', '/%2f%zz']) {
      const res = await get(bad).catch((err: Error) => err);
      if (res instanceof Error) throw res; // the connection must not die either
      expect(res.status, `${bad}`).toBe(400);
    }
    expect(alive(), `server died on a bad URL; stderr was:\n${stderr}`).toBe(true);
    expect((await get('/')).status).toBe(200); // still answers afterwards
    expect(stderr).not.toContain('URIError');
  });

  it('survives a request line the HTTP parser itself rejects (400, not a dead process)', async () => {
    // A target containing a space never reaches the handler — it dies in the parser.
    // Before the fix the process died on the next similar request; now `clientError`
    // is handled and the listener is wrapped end to end, so the box keeps serving.
    await new Promise<void>((resolve) => {
      const socket = netConnect(port, '127.0.0.1', () => {
        socket.write('GET /bad url HTTP/1.1\r\nHost: x\r\n\r\n');
      });
      socket.on('data', () => undefined);
      socket.on('error', () => undefined);
      socket.setTimeout(1200, () => {
        socket.destroy();
        resolve();
      });
      socket.on('close', () => resolve());
    });
    expect(alive(), `server died on a malformed request line; stderr was:\n${stderr}`).toBe(true);
    expect((await get('/')).status).toBe(200);
  });
});
