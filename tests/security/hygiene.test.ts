/**
 * SEC-GIT / SEC-POSTMESSAGE: repository hygiene (nothing but our own fixtures
 * tracked, nothing huge untracked-and-ignorable) and the two postMessage
 * bridges' origin checks. Runs `git` read-only; the tests never add or commit.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MB = 1024 * 1024;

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
  // Freely redistributable fixture of our own making (project rules): 584 bytes,
  // source is in the same directory. Anything else matching MEDIA is a finding.
  const ALLOWED_BINARY_FIXTURES = ['fixtures/dos-counter/COUNTER.COM'];

  it('tracks no game media, OS image, browser profile or save file', () => {
    const offenders = tracked().filter(
      (p) => MEDIA.test(p) && !p.startsWith('fixtures/dos-counter/'),
    );
    expect(offenders).toEqual([]);
    expect(tracked().filter((p) => MEDIA.test(p))).toEqual(ALLOWED_BINARY_FIXTURES);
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

  it('SEC-HOST-QUERY (low): the host validates gameDir/target/engine but not home/extraArgs', () => {
    // A crafted same-origin link (/scummvm-host.html#gameDir=…&target=…&engine=scumm
    // &home=%2f&extraArgs=…) reaches the page before any parent exists; the host
    // does bail out when it is not in a frame and re-checks origin/source for
    // messages, so the blast radius is the iframe's own IDBFS — but `savepath=`
    // and the engine command line come straight from the fragment, so validate
    // them the same way the three above are validated.
    expect(host).toContain('check(/^games');
    expect(host).toContain("var home = query.get('home')");
    expect(host).not.toContain(", home, 'home'");
    expect(host).not.toContain(", extraArgs, 'extraArgs'");
  });
});
