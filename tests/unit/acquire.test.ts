/**
 * acquire.ts tests: memory OPFS backend, hand-rolled fetch. Bodies are node:stream/web
 * ReadableStreams (that is what the code reads), responses are plain objects because jsdom
 * gives us no undici `Response`.
 */
import { createHash } from 'node:crypto';
import { ReadableStream } from 'node:stream/web';
import { beforeEach, describe, expect, it } from 'vitest';
import { downloadToOpfs, importLocalFile, VerifyError } from '../../src/lib/acquire';
import * as opfs from '../../src/lib/opfs';

type HeadersLike = { get(name: string): string | null };
interface FakeResponse {
  status: number;
  ok: boolean;
  headers: HeadersLike;
  body: ReadableStream<Uint8Array> | null;
}

interface FetchCall {
  url: string;
  headers: Record<string, string> | undefined;
}

const RELAY_URL = 'https://example.invalid/relay/PUTTMOON.zip';
const finalPath = 'games/puttmoon/src/PUTTMOON.zip';
const partPath = `${finalPath}.part`;
const sidecarPath = `${partPath}.json`;

function headersOf(map: Record<string, string>): HeadersLike {
  const lower = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower.get(name.toLowerCase()) ?? null };
}

function response(status: number, headers: Record<string, string>, body: Uint8Array[] | null): FakeResponse {
  const stream =
    body === null
      ? null
      : new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of body) controller.enqueue(chunk);
            controller.close();
          },
        });
  return { status, ok: status >= 200 && status < 300, headers: headersOf(headers), body: stream };
}

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}

function sha1Hex(data: Uint8Array): string {
  return createHash('sha1').update(data).digest('hex');
}

function md5Hex(data: Uint8Array): string {
  return createHash('md5').update(data).digest('hex');
}

function fakeFetchImpl(
  responses: ((call: number, headers: Record<string, string> | undefined) => FakeResponse | Promise<FakeResponse>) | FakeResponse[],
  calls: FetchCall[],
) {
  return (async (input: string | URL, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    calls.push({ url, headers: init?.headers });
    const next = Array.isArray(responses) ? responses.shift() : responses(calls.length - 1, init?.headers);
    if (!next) throw new Error(`unexpected fetch #${calls.length} to ${url}`);
    return next as unknown as Response;
  }) as unknown as typeof fetch;
}

async function sizeOf(path: string): Promise<number> {
  try {
    return (await opfs.readFile(path)).size;
  } catch (err) {
    if ((err as Error).name === 'NotFoundError') return -1;
    throw err;
  }
}

async function readText(path: string): Promise<string> {
  return await (await opfs.readFile(path)).text();
}

beforeEach(() => {
  opfs.__setOpfsBackend('memory');
  opfs.__resetMemoryOpfs();
});

describe('downloadToOpfs', () => {
  it('downloads a fresh file, verifies the sha1 and leaves no .part behind', async () => {
    const payload = bytesOf('putt-putt-goes-to-the-moon-demo-payload');
    const digest = sha1Hex(payload);
    const calls: FetchCall[] = [];
    const progress: Array<[number, number | null]> = [];

    const result = await downloadToOpfs({
      url: RELAY_URL,
      opfsPath: finalPath,
      expectedSize: payload.byteLength,
      sha1: digest.toUpperCase(),
      md5: md5Hex(payload),
      onProgress: (done, total) => progress.push([done, total]),
      fetchImpl: fakeFetchImpl([response(200, { 'content-length': String(payload.byteLength) }, [payload])], calls),
    });

    expect(result).toMatchObject({ bytes: payload.byteLength, sha1: digest, md5: md5Hex(payload) });
    expect(await sizeOf(finalPath)).toBe(payload.byteLength);
    expect(await readText(finalPath)).toBe('putt-putt-goes-to-the-moon-demo-payload');
    expect(await sizeOf(partPath)).toBe(-1);
    expect(await sizeOf(sidecarPath)).toBe(-1);
    expect(calls[0]?.headers?.range).toBeUndefined();
    expect(progress.at(-1)?.[0]).toBe(payload.byteLength);
    expect(progress.at(-1)?.[1]).toBe(payload.byteLength);
  });

  it('pauses on abort and resumes with Range + If-Range to the same sha1', async () => {
    const payload = bytesOf('abcdefghijklmnopqrstuvwxyz0123456789'.repeat(40));
    const digest = sha1Hex(payload);
    const etag = '"60d605a4-8630b2a"';
    const split = 1000;
    const controller = new AbortController();
    const calls: FetchCall[] = [];
    let pushed = 0;
    const first = {
      status: 200,
      ok: true,
      headers: headersOf({ etag, 'content-length': String(payload.byteLength) }),
      body: new ReadableStream<Uint8Array>({
        pull(stream) {
          pushed += 1;
          stream.enqueue(payload.slice((pushed - 1) * split, pushed * split));
        },
      }),
    };

    await expect(
      downloadToOpfs({
        url: RELAY_URL,
        opfsPath: finalPath,
        sha1: digest,
        // the parent pressed pause: abort as soon as the first bytes have been written
        onProgress: () => controller.abort(),
        signal: controller.signal,
        fetchImpl: fakeFetchImpl([first], calls),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const paused = await sizeOf(partPath);
    expect(paused).toBeGreaterThan(0);
    expect(paused).toBeLessThan(payload.byteLength);
    expect(await sizeOf(finalPath)).toBe(-1);
    const sidecar = JSON.parse(await readText(sidecarPath)) as { bytes: number; etag?: string; url: string };
    expect(sidecar).toMatchObject({ bytes: paused, etag, url: RELAY_URL });

    // resume: the server honours the range and answers 206 with the rest
    const resumeFetch = (async (input: string | URL, init?: { headers?: Record<string, string> }) => {
      calls.push({ url: String(input), headers: init?.headers });
      expect(init?.headers?.range).toBe(`bytes=${paused}-`);
      expect(init?.headers?.['if-range']).toBe(etag);
      return response(
        206,
        {
          etag,
          'content-range': `bytes ${paused}-${payload.byteLength - 1}/${payload.byteLength}`,
          'content-length': String(payload.byteLength - paused),
        },
        [payload.slice(paused)],
      ) as unknown as Response;
    }) as unknown as typeof fetch;

    const resumed = await downloadToOpfs({ url: RELAY_URL, opfsPath: finalPath, sha1: digest, fetchImpl: resumeFetch });
    expect(resumed.bytes).toBe(payload.byteLength);
    expect(resumed.sha1).toBe(digest);
    expect(await sizeOf(finalPath)).toBe(payload.byteLength);
    expect(await sizeOf(partPath)).toBe(-1);
    expect(await sizeOf(sidecarPath)).toBe(-1);
  });

  it('restarts from zero when the server answers 200 to a conditional range request', async () => {
    const payload = bytesOf('fresh-full-file-contents');
    const digest = sha1Hex(payload);
    await opfs.writeFile(partPath, new Blob([bytesOf('stale-prefix-that-must-be-discarded')]));
    await opfs.writeFile(sidecarPath, new Blob([JSON.stringify({ url: RELAY_URL, etag: '"old"', bytes: 33 })]));
    const calls: FetchCall[] = [];

    const result = await downloadToOpfs({
      url: RELAY_URL,
      opfsPath: finalPath,
      sha1: digest,
      fetchImpl: fakeFetchImpl([response(200, { etag: '"new"', 'content-length': String(payload.byteLength) }, [payload])], calls),
    });

    expect(calls[0]?.headers?.range).toBe('bytes=35-');
    expect(calls[0]?.headers?.['if-range']).toBe('"old"');
    expect(result.sha1).toBe(digest);
    expect(result.bytes).toBe(payload.byteLength);
    expect(await readText(finalPath)).toBe('fresh-full-file-contents');
  });

  it('drops a .part whose sidecar points at a different url', async () => {
    const payload = bytesOf('correct-payload');
    await opfs.writeFile(partPath, new Blob([bytesOf('junk-from-another-item')]));
    await opfs.writeFile(sidecarPath, new Blob([JSON.stringify({ url: 'https://other.invalid/x.zip', bytes: 22 })]));
    const calls: FetchCall[] = [];

    const result = await downloadToOpfs({
      url: RELAY_URL,
      opfsPath: finalPath,
      sha1: sha1Hex(payload),
      fetchImpl: fakeFetchImpl([response(200, { 'content-length': String(payload.byteLength) }, [payload])], calls),
    });
    expect(calls[0]?.headers?.range).toBeUndefined();
    expect(result.bytes).toBe(payload.byteLength);
  });

  it('throws VerifyError and deletes the .part when the sha1 does not match', async () => {
    const calls: FetchCall[] = [];
    await expect(
      downloadToOpfs({
        url: RELAY_URL,
        opfsPath: finalPath,
        sha1: '0000000000000000000000000000000000000000',
        fetchImpl: fakeFetchImpl([response(200, { 'content-length': '5' }, [bytesOf('hello')])], calls),
      }),
    ).rejects.toBeInstanceOf(VerifyError);
    expect(await sizeOf(partPath)).toBe(-1);
    expect(await sizeOf(finalPath)).toBe(-1);
  });

  it('throws VerifyError when the byte count disagrees with the manifest', async () => {
    const calls: FetchCall[] = [];
    await expect(
      downloadToOpfs({
        url: RELAY_URL,
        opfsPath: finalPath,
        expectedSize: 999,
        fetchImpl: fakeFetchImpl([response(200, { 'content-length': '5' }, [bytesOf('hello')])], calls),
      }),
    ).rejects.toBeInstanceOf(VerifyError);
    expect(await sizeOf(partPath)).toBe(-1);
  });

  it('refuses a truncated body even without an expected size', async () => {
    const calls: FetchCall[] = [];
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(bytesOf('half'));
          return;
        }
        controller.error(new Error('network went away'));
      },
    });
    await expect(
      downloadToOpfs({
        url: RELAY_URL,
        opfsPath: finalPath,
        fetchImpl: fakeFetchImpl([{ status: 200, ok: true, headers: headersOf({ 'content-length': '99' }), body: stream }], calls),
      }),
    ).rejects.toThrow(/network went away/);
    // the partial .part survives so the next attempt can resume
    expect(await sizeOf(partPath)).toBe(4);
  });

  it('treats 416 as "already complete" and verifies what is on disk', async () => {
    const payload = bytesOf('complete-file');
    await opfs.writeFile(partPath, new Blob([payload]));
    await opfs.writeFile(sidecarPath, new Blob([JSON.stringify({ url: RELAY_URL, etag: '"e"', bytes: payload.byteLength })]));
    const calls: FetchCall[] = [];
    const result = await downloadToOpfs({
      url: RELAY_URL,
      opfsPath: finalPath,
      expectedSize: payload.byteLength,
      sha1: sha1Hex(payload),
      fetchImpl: fakeFetchImpl([response(416, { 'content-range': `bytes */${payload.byteLength}` }, null)], calls),
    });
    expect(result.bytes).toBe(payload.byteLength);
    expect(result.sha1).toBe(sha1Hex(payload));
    expect(await sizeOf(finalPath)).toBe(payload.byteLength);
  });
});

describe('importLocalFile', () => {
  it('hashes and stores a file picked by the parent', async () => {
    const payload = bytesOf('cd-image-from-a-usb-stick');
    const file = new File([payload], 'cd.bin', { type: 'application/octet-stream' });
    const result = await importLocalFile(file, 'games/busytown/src/cd.bin', { sha1: sha1Hex(payload) });
    expect(result).toMatchObject({ bytes: payload.byteLength, sha1: sha1Hex(payload) });
    expect(await readText('games/busytown/src/cd.bin')).toBe('cd-image-from-a-usb-stick');
  });

  it('rejects a file that does not match the manifest hash and stores nothing', async () => {
    const file = new File([bytesOf('corrupt-copy')], 'cd.bin');
    await expect(importLocalFile(file, 'games/busytown/src/cd.bin', { sha1: '0'.repeat(40) })).rejects.toBeInstanceOf(
      VerifyError,
    );
    expect(await sizeOf('games/busytown/src/cd.bin')).toBe(-1);
  });
});
