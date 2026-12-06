// v86 spike: does save_state()/restore_state() survive a FULL browser restart
// when the artifacts (state + mutated disk image) live in OPFS?
//
// Guest: FreeDOS 7.22 floppy image (free, 720 KB) from the v86 project.
// Note: v86's keyboard_send_text has no mapping for '\r' (Enter) — we send
// Enter via '\n' (asciimap 10->13) or via scancodes, see helpers below.
//
// One test, three real browser launches via chromium.launchPersistentContext:
//   #1 cold boot -> create HELLO.TXT (27 bytes of 'A') with debug.com via
//      keyboard_send_text -> verify `dir` -> save_state()+disk snapshot to
//      OPFS -> browser fully closed.
//   #2 fresh browser process, same profile -> restore from OPFS via
//      initial_state -> screen shows the saved prompt (exact resume, no boot
//      log) -> `type hello.txt` shows the file -> `del hello.txt` verified by
//      `dir` -> second snapshot to OPFS -> closed.
//   #3 fresh browser process, NO state, disk image restored from OPFS ->
//      `dir` proves the deletion persisted at disk level; HELLO.TXT gone.
// Negative control test: a snapshot taken without file creation must not
// show HELLO.TXT after restore (guards against vacuous assertions).
import { test, expect, chromium } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import { rmSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const PROFILE = resolve(import.meta.dirname, '.profile-v86');
const ART = resolve(import.meta.dirname, '.artifacts');
const BASE = process.env.SPIKE_URL || 'http://127.0.0.1:9723';

mkdirSync(ART, { recursive: true });

const screenText = (page) => page.evaluate(() => window.emulator.screen_adapter
  .get_text_screen().map((l) => l.replace(/\x00/g, ' ')).join('\n'));

async function launch() {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    args: ['--no-sandbox'],
  });
  const page = ctx.pages()[0] ?? await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', String(e)));
  await page.goto(BASE + '/');
  await page.waitForFunction(() => !!window.__spike?.opfs, undefined, { timeout: 30_000 });
  return { ctx, page };
}

async function type(page, text, delay = 40) {
  // keyboard_send_text is async; PS2 controller drops chars without a gap
  await page.evaluate(async ({ t, d }) => await window.emulator.keyboard_send_text(t, d),
                      { t: text, d: delay });
}

async function enter(page) {
  // '\r' is NOT in v86's asciimap; '\n' maps to Enter make+break
  await page.evaluate(async () => await window.emulator.keyboard_send_text('\n'));
  await page.waitForTimeout(400);
}

async function runCommand(page, cmd) {
  await page.evaluate(() => window.emulator.wait_until_vga_screen_contains('A:\\>',
              { timeout_msec: 180_000 }));
  await type(page, cmd);
  await enter(page);
}

async function waitForScreen(page, re, timeout = 30_000) {
  return page.waitForFunction((src) =>
    new RegExp(src).test(window.emulator.screen_adapter.get_text_screen().join('\n')),
    re.source, { timeout });
}

async function shot(page, name) {
  await page.screenshot({ path: resolve(ART, `${name}.png`) });
}

async function cleanProfile() {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
}

/** Create HELLO.TXT (27 'A' bytes) on the boot disk via debug.com. */
async function createHelloTxt(page) {
  await runCommand(page, 'debug');
  await page.waitForTimeout(2000);
  await enter(page);                       // swallow any stray keystroke
  await page.waitForTimeout(800);
  for (const line of ['n hello.txt', 'f 100 l 1B 41', 'r cx 1B', 'w', 'q']) {
    await type(page, line);
    await enter(page);
    await page.waitForTimeout(1500);
  }
}

const metrics = {};

test('save_state round-trip survives a full browser restart (OPFS)', async () => {
  test.setTimeout(600_000);
  await cleanProfile();

  // ---------- launch #1: cold boot, mutate disk, snapshot ----------
  let { ctx, page } = await launch();
  for (const f of ['spike/state.bin', 'spike/fda.img', 'spike2/state.bin', 'spike2/fda.img']) {
    await page.evaluate((p) => window.__spike.opfs.remove(p), f);
  }
  await page.evaluate(() => window.__spike.bootFresh());
  await waitForScreen(page, /A:\\>/);
  await shot(page, '01-freedos-booted');

  await createHelloTxt(page);
  await runCommand(page, 'dir');
  await waitForScreen(page, /HELLO\s+TXT\s+27/);
  await shot(page, '02-dir-shows-hello-27');

  await runCommand(page, 'cls');
  await page.waitForTimeout(800);
  const snap = await page.evaluate(() => window.__spike.snapshot('spike'));
  expect(snap.diskHasHello, 'FAT dir entry HELLO TXT in persisted image').toBe(true);
  metrics.stateBytes = snap.stateBytes;
  console.log(`state.bin = ${(snap.stateBytes / 1048576).toFixed(2)} MiB raw`);

  const back = await page.evaluate(async () => {
    const st = await window.__spike.opfs.read('spike/state.bin');
    const fd = await window.__spike.opfs.read('spike/fda.img');
    return { state: Array.from(new Uint8Array(st)), fdaLen: fd.byteLength,
             magic: new DataView(st).getUint32(0, true),
             helloInOpfsDisk: /HELLO\s+TXT/.test(new TextDecoder('latin1', { fatal: false })
               .decode(new Uint8Array(fd))) };
  });
  expect(back.magic, 'state magic 0x86768676 = uncompressed v6 dump').toBe(0x86768676);
  expect(back.helloInOpfsDisk).toBe(true);
  metrics.gzipBytes = gzipSync(Buffer.from(back.state), { level: 9 }).length;
  console.log(`gzip -9 of state.bin = ${(metrics.gzipBytes / 1048576).toFixed(2)} MiB`);

  await ctx.close();   // browser process exits here — full shutdown
  ctx = null; page = null;

  // ---------- launch #2: exact resume from OPFS ----------
  ({ ctx, page } = await launch());
  const rest = await page.evaluate(() => window.__spike.restoreFromOpfs('spike'));
  expect(rest.stateBytes).toBe(snap.stateBytes);
  metrics.restoreInitMs = Math.round(rest.initMs);
  console.log(`restore: new V86(initial_state)+run took ${metrics.restoreInitMs} ms`);

  await waitForScreen(page, /A:\\>/);
  await shot(page, '03-restored-after-restart');
  const after = await screenText(page);
  expect(after).toMatch(/A:\\>/);
  // exact resume, not a re-boot: no boot banner on the restored screen
  expect(after).not.toMatch(/SeaBIOS|Booting from|Welcome to FreeDOS/);

  await runCommand(page, 'type hello.txt');
  await waitForScreen(page, /(?=A{27})/);
  await shot(page, '04-hello-27-after-restore');
  expect(await screenText(page)).toMatch(/A{27}/);

  await runCommand(page, 'del hello.txt');
  await runCommand(page, 'dir');
  await waitForScreen(page, /Config Sys|CONFIG\s+SYS/i);
  const t2 = await screenText(page);
  expect(t2).not.toMatch(/HELLO\s+TXT\s+27/);   // deleted after resume
  await shot(page, '05-deleted-after-restore');

  await runCommand(page, 'cls');
  const snap2 = await page.evaluate(() => window.__spike.snapshot('spike2'));
  expect(snap2.diskHasHello, 'snapshot of a restored emulator must be consistent')
    .toBe(false);
  await ctx.close();
  ctx = null; page = null;

  // ---------- launch #3: no state, ONLY the OPFS disk image ----------
  ({ ctx, page } = await launch());
  await page.evaluate(() => window.__spike.bootFromOpfsDisk('spike2'));
  await waitForScreen(page, /A:\\>/);
  await runCommand(page, 'dir');
  await waitForScreen(page, /CONFIG\s+SYS/i);
  const t3 = await screenText(page);
  expect(t3, 'disk written back to OPFS must show deletion after cold boot')
    .not.toMatch(/HELLO\s+TXT/);
  await shot(page, '06-cold-boot-from-persisted-disk');
  console.log('cold-boot-from-OPFS-disk dir tail:\n' + t3.split('\n').slice(-6).join('\n'));
  await ctx.close();

  console.log('METRICS ' + JSON.stringify(metrics));
});

test('negative control: snapshot without file creation shows no HELLO.TXT', async () => {
  test.setTimeout(420_000);
  await cleanProfile();
  let { ctx, page } = await launch();
  await page.evaluate(() => window.__spike.bootFresh());
  await waitForScreen(page, /A:\\>/);
  await runCommand(page, 'cls');
  const snap = await page.evaluate(() => window.__spike.snapshot('neg'));
  expect(snap.diskHasHello).toBe(false);
  await ctx.close();

  ({ ctx, page } = await launch());
  await page.evaluate(() => window.__spike.restoreFromOpfs('neg'));
  await waitForScreen(page, /A:\\>/);
  await runCommand(page, 'dir');
  await waitForScreen(page, /CONFIG\s+SYS/i);
  expect(await screenText(page)).not.toMatch(/HELLO\s+TXT\s+27/);
  await shot(page, '07-negative-control-dir');
  await ctx.close();
});
