/**
 * SEC-GIT / SEC-POSTMESSAGE: repository hygiene (nothing but our own fixtures
 * tracked, nothing huge untracked-and-ignorable) and the two postMessage
 * bridges' origin checks. Runs `git` read-only; the tests never add or commit.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MB = 1024 * 1024;
const KB = 1024;

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * MB });
}

/** Tracked files, NUL-separated list split safely. */
function tracked(): string[] {
  return git(['ls-files', '-z']).split('\0').filter((p) => p !== '');
}

function untracked(): string[] {
  return git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter((p) => p !== '');
}

describe('repository hygiene', () => {
  const MEDIA = /\.(iso|bin|cue|img|ccd|sub|mdf|mds|vhd|vhdx|qcow2|jsdos|7z|rar|zip|sav|das|dsk|nrg|exe|com|dll)$/i;
  // Freely redistributable fixtures of our own making (project rules), in two shapes:
  //   * `fixtures/dos-counter/` — the 584-byte DOS COM program (with its source and
  //     build script next to it), which the bundle builder packs into a .jsdos.
  //   * `public/fixtures/**` — what the app itself serves at /fixtures/…: the 704-byte
  //     dos-counter.zip the curated `dos-counter` recipe installs, so
  //     e2e/play-dos.spec.ts plays a real game with no network. This one is a
  //     *directory* allowance, so it is capped: every file under it must stay at or
  //     below FIXTURE_CAP (asserted below, both tracked and on disk). A real game
  //     disc is 100-500 MB, so anything near that is media no matter which folder
  //     somebody dropped it in; the cap keeps this allowance from becoming the hole
  //     the whole rule was written to plug. Nothing else matching MEDIA is allowed,
  //     and the first test pins the exact tracked list, so a new fixture is a
  //     deliberate one-line edit rather than a file somebody dropped in.
  //   * `fixtures/dos-mouse/` — our own 1 KB INT 33h test program (source, build
  //     script and the built MOUSE.COM), which `public/fixtures/dos-mouse.zip`
  //     carries to the installer; `e2e/play-dos.spec.ts` plays it to prove pointer
  //     input reaches a guest (docs/adr/0014-jsdos-mouse.md).
  const ALLOWED_BINARY_FIXTURES = [
    'fixtures/dos-counter/COUNTER.COM',
    'fixtures/dos-mouse/MOUSE.COM',
    'public/fixtures/dos-counter.zip',
    'public/fixtures/dos-mouse.zip',
  ];
  const SERVED_FIXTURE_DIR = 'public/fixtures/';
  const FIXTURE_CAP = 1 * MB;

  /** A MEDIA-named path this repo is allowed to carry, at the size it has on disk. */
  function mediaAllowed(path: string, size: number): boolean {
    if (path.startsWith('fixtures/dos-counter/')) return true; // the fixture and its source
    if (path.startsWith('fixtures/dos-mouse/')) return true; // idem, for the mouse
    if (ALLOWED_BINARY_FIXTURES.includes(path)) return true;
    return path.startsWith(SERVED_FIXTURE_DIR) && size <= FIXTURE_CAP; // capped, see above
  }

  function sizeOf(path: string): number {
    try {
      return statSync(join(process.cwd(), path)).size;
    } catch {
      return 0; // gone (another worker's temp file); nothing else to say about it
    }
  }

  it('tracks no game media, OS image, browser profile or save file', () => {
    // Work tree, not index: the fixture files below are usually added and
    // committed in one go by the orchestrator, and a binary that is sitting in the
    // tree untracked is just as much a finding as one that is tracked.
    const inTree = [...new Set([...tracked(), ...untracked()])];
    const offenders = inTree.filter((p) => MEDIA.test(p) && !mediaAllowed(p, sizeOf(p)));
    expect(offenders).toEqual([]);
    expect(inTree.filter((p) => MEDIA.test(p)).sort()).toEqual([...ALLOWED_BINARY_FIXTURES].sort());
  });

  it(`keeps every file under ${SERVED_FIXTURE_DIR} at or below ${FIXTURE_CAP / MB} MB (the directory allowance)`, () => {
    const tooBig = [...tracked(), ...untracked()]
      .filter((p) => MEDIA.test(p) && p.startsWith(SERVED_FIXTURE_DIR) && sizeOf(p) > FIXTURE_CAP)
      .map((p) => `${p} ${Math.round(sizeOf(p) / KB)} KB`);
    expect(tooBig).toEqual([]);
    // The allowance is path *and* size, not "whatever is in that folder": a disc
    // image parked among our fixtures is still a finding.
    expect(MEDIA.test('public/fixtures/magic-school-bus.iso'), 'disc images still match').toBe(true);
    expect(mediaAllowed('public/fixtures/our-own.bin', 900 * KB), 'small and ours: fine').toBe(true);
    expect(mediaAllowed('public/fixtures/magic-school-bus.iso', 64 * MB), 'a 64 MB disc is not a fixture').toBe(false);
    expect(mediaAllowed('public/games/math-blaster.bin', 64 * MB), 'outside that folder: never allowed').toBe(false);
  });

  it('tracks no .env, key or credential file', () => {
    const offenders = tracked().filter((p) => /(\.env$|\.env\.|id_rsa|\.pem$|\.key$|credentials|secret)/i.test(p));
    expect(offenders).toEqual([]);
  });

  it('keeps every tracked file below 5 MB', () => {
    const big = tracked()
      .filter((p) => {
        try {
          return statSync(join(process.cwd(), p)).size > 5 * MB;
        } catch {
          return false;
        }
      })
      .map((p) => [p, statSync(join(process.cwd(), p)).size]);
    expect(big).toEqual([]);
  });

  // SEC-GIT-PROFILE (fixed: .gitignore covers spike profiles). The rule "commercial media, OS images, browser
  // profiles and saves never go in the repo" currently holds only because
  // nobody has run `git add -A` yet: spikes/win9x/ holds ~970 MB of Chromium
  // profiles (Default/Cookies, Default/Session Storage and a 301 MB
  // Default/File System = the app's OPFS, i.e. installed bundles and saves) and
  // .gitignore covers `profiles/`, `.profiles/` and `saves/` but not the
  // `.p-*` / `dev-dist/` shapes actually used by the spike scripts.
  // Fix: add `/spikes/**/.p*/`, `/spikes/**/shots/` and `dev-dist/` to
  // .gitignore (and move the spikes profiles under the already-ignored
  // profiles/ directory).
  it('SEC-GIT-PROFILE (med): nothing larger than 10 MB sits untracked-but-addable in the work tree', () => {
    const bigOnDisk: Array<{ path: string; mb: number }> = [];
    for (const path of untracked()) {
      let size: number;
      try {
        size = statSync(join(process.cwd(), path)).size;
      } catch {
        continue; // vanished mid-scan (another worker's temp file)
      }
      if (size > 10 * MB) bigOnDisk.push({ path, mb: Math.round(size / MB) });
    }
    bigOnDisk.sort((a, b) => b.mb - a.mb);
    expect(bigOnDisk).toEqual([]);
  });

  it('.gitignore keeps the big media classes out even if somebody adds them by hand', () => {
    const ignore = readFileSync(join(process.cwd(), '.gitignore'), 'utf8');
    for (const pattern of ['*.iso', '*.bin', '*.cue', '*.img', '*.jsdos', '*.sav', 'profiles/', 'saves/', 'vendor/', 'dist/']) {
      expect(ignore, `.gitignore must list ${pattern}`).toContain(pattern);
    }
  });

  // SEC-GIT-IGNORE (fixed).
  it('SEC-GIT-IGNORE (low): .gitignore also covers dev-dist/ and the spikes/ profile dirs', () => {
    const ignore = readFileSync(join(process.cwd(), '.gitignore'), 'utf8');
    expect(ignore).toContain('dev-dist');
    expect(ignore).toMatch(/\.p[\w-]*\/|\*\.p-\*|spikes\/\*\*\/\.p/);
    // …and keeps the one tracked exception: the doslib driver package lives under
    // an ignored directory on purpose (everything else in public/vendor/ is
    // regenerated by scripts/copy-vendor.mjs), so .gitignore must carve it out
    // explicitly or the vendor files silently stop being tracked.
    expect(ignore).toMatch(/!public\/vendor\/doslib\//);
  });
});

describe('vendored doslib driver package (public/vendor/doslib/)', () => {
  // The one third-party binary this repo carries, LGPL-2.1 (docs/adr/0020):
  // DOSBox-X's Windows 3.1 integration mouse driver. The licence text and the
  // source offer must travel with it, the bytes must be the bytes ADR 0019
  // measured (no "same name, different build"), and the whole package stays
  // kilobyte-scale — this allowance is for a driver, not for media wearing a
  // driver's coat.
  const DIR = 'public/vendor/doslib/';
  const PACKAGE: Record<string, { size: number; sha256?: string }> = {
    'dboxmpi.drv': { size: 1470, sha256: 'b14b4a116567e0f780a6548dedd0cb30f8e32e62a056f2ab3594cf27a9f76b18' },
    'oemsetup.inf': { size: 331, sha256: '41467f488c88185ac58e22e9a108d290bd418812e9b84bccf1b6b9ed7f1a17e5' },
    LICENSE: { size: 26419 },
    'SOURCE.md': { size: 0 }, // existence only; the cap below is the size rule
  };
  const DOSLIB_CAP = 64 * KB; // a .DRV is 1.5 KB here; anything near 64 KB is not this package

  it('carries exactly the four package files, under the size cap, with the measured hashes', () => {
    const inTree = [...new Set([...tracked(), ...untracked()])].filter((p) => p.startsWith(DIR));
    expect(inTree.sort()).toEqual(Object.keys(PACKAGE).map((name) => `${DIR}${name}`).sort());
    for (const name of Object.keys(PACKAGE)) {
      const bytes = readFileSync(join(process.cwd(), DIR, name));
      expect(bytes.length, `${name} exceeds the ${DOSLIB_CAP / KB} KB allowance`).toBeLessThanOrEqual(DOSLIB_CAP);
      const want = PACKAGE[name]!.sha256;
      if (want !== undefined) {
        expect(createHash('sha256').update(bytes).digest('hex'), `${name} is not the byte string ADR 0019 measured`).toBe(want);
        expect(bytes.length, `${name} size drifted`).toBe(PACKAGE[name]!.size);
      }
    }
  });

  it('documents the exact release it came from (the LGPL source offer)', () => {
    const source = readFileSync(join(process.cwd(), `${DIR}SOURCE.md`), 'utf8');
    expect(source).toContain('doslib-20250729');
    expect(source).toContain('473980b3f58d2dc4a6e614b843aba1cec4c03df1');
    expect(source).toContain('windrv/dosboxpi/bin/win31');
    expect(source).toContain('b14b4a116567e0f780a6548dedd0cb30f8e32e62a056f2ab3594cf27a9f76b18');
    expect(source).toContain('41467f488c88185ac58e22e9a108d290bd418812e9b84bccf1b6b9ed7f1a17e5');
    expect(source).toContain('github.com/joncampbell123/doslib');
    expect(readFileSync(join(process.cwd(), `${DIR}LICENSE`), 'utf8')).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
    expect(readFileSync(join(process.cwd(), `${DIR}LICENSE`), 'utf8')).toContain('Version 2.1, February 1999');
  });

  it('names the driver as an install-time fetch only (SEC-INST-VENDOR: /vendor/ is same-origin, packed into the bundle)', () => {
    const installer = readFileSync(join(process.cwd(), 'src', 'lib', 'installer.ts'), 'utf8');
    // The allow-list gained /vendor/ — and ONLY that: no absolute URLs, no
    // protocol-relative ones, still nothing cross-origin (SEC-INST-URL stands).
    expect(installer).toMatch(/const SAME_ORIGIN_SOURCE_PREFIXES = \['\/api\/', '\/fixtures\/', '\/vendor\/'\] as const;/);
  });
});

describe('scummvm host bridge (public/scummvm-host.js + src/runtime/scummvm.ts)', () => {
  const host = readFileSync(join(process.cwd(), 'public/scummvm-host.js'), 'utf8');
  const parent = readFileSync(join(process.cwd(), 'src/runtime/scummvm.ts'), 'utf8');
  const html = readFileSync(join(process.cwd(), 'public/scummvm-host.html'), 'utf8');

  it('the host refuses messages that are not from its own parent frame', () => {
    expect(host).toMatch(
      /if \(event\.origin !== window\.location\.origin \|\| event\.source !== window\.parent\) return;/,
    );
  });

  it('the parent refuses messages that are not from its own iframe', () => {
    expect(parent).toMatch(/event\.source === this\.iframe\.contentWindow && event\.origin === window\.location\.origin/);
  });

  it('neither side broadcasts to "*" and the host page loads nothing cross-origin', () => {
    expect(host).not.toMatch(/postMessage\([^)]*['"]\*['"]/);
    expect(parent).not.toMatch(/postMessage\([^)]*['"]\*['"]/);
    expect(html).not.toMatch(/src=["']https?:|href=["']https?:/);
  });

  it('SEC-HOST-QUERY (low, FIXED): the host validates gameDir/target/engine/home and allow-lists extraArgs', () => {
    // The finding: `home` reached `savepath=`/the IDBFS mount and `extraArgs`
    // reached the engine command line straight from the fragment. The fix (this
    // pass): `home` is checked like the other three — an absolute path, fixed
    // character class, no dot segments — and `extraArgs` is filtered against a
    // fixed flag allow-list, on the host page *and* again by the parent before
    // the fragment is even built.
    expect(host).toContain('check(/^games');
    expect(host).toContain(", home, 'home'");
    expect(host).toMatch(/\/\^\\\/\[A-Za-z0-9\._\/-\]\{0,64\}\$\//); // the home regex
    expect(host).toContain("checkNoDotSegments(home, 'home')");
    expect(host).toContain('EXTRA_ARGS_ALLOW_LIST');
    expect(host).toMatch(/extraArgs[\s\S]{0,400}EXTRA_ARGS_ALLOW_LIST\.indexOf\(arg\)/);
    expect(parent).toContain('EXTRA_ARG_ALLOW_LIST');
    expect(parent).toContain('allowedExtraArgs(');
    // The two sides must not drift apart: same tokens, listed once each.
    const hostFlags = [...host.matchAll(/'(--[a-z-]+)'/g)].map((m) => m[1]!);
    const parentBlock = /EXTRA_ARG_ALLOW_LIST[^;]*\[([^\]]*)\]/.exec(parent)?.[1] ?? '';
    const parentFlags = [...parentBlock.matchAll(/'(--[a-z-]+)'/g)].map((m) => m[1]!);
    expect(parentFlags.length).toBeGreaterThan(0);
    for (const flag of parentFlags) expect(hostFlags, `${flag} not in the host allow-list`).toContain(flag);
  });

  it('SEC-HOST-QUERY (fixed): no inline event handler survives on the host page, so the CSP needs no script-src-attr exception', () => {
    // The one `oncontextmenu="…"` attribute is what forced
    // `script-src-attr 'unsafe-inline'` onto /scummvm-host.html (ADR 0011's
    // measurements). It now lives in scummvm-host.js, and the host page's
    // policy constant is the plain app CSP — what the server really sends is
    // asserted live against the real headers in serve.test.ts.
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(host).toContain("addEventListener('contextmenu'");
    const serve = readFileSync(join(process.cwd(), 'server', 'serve.mjs'), 'utf8');
    expect(serve).toMatch(/export const CSP_HOST_PAGE = CSP;/);
  });

  it('the host only ever presses allow-listed game keys for the child (openLoadScreen, docs/adr/0010)', () => {
    // send-key is a new parent→host command; its blast radius is “the game's
    // own panel opens”, so the keys are a fixed list, matched by a fixed shape
    // of message, behind the same origin+source gate as everything else.
    expect(host).toContain('KEY_ALLOW_LIST');
    expect(host).toContain("data.type === 'send-key'");
    expect(host).toMatch(/KEY_ALLOW_LIST = \{ l: 'KeyL', s: 'KeyS' \}/);
    expect(parent).toContain("type: 'send-key', key: 'l'");
    expect(parent).toContain('openLoadScreen');
  });
});
