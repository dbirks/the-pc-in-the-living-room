/*
 * compare-conf.mjs — prove the spike's conf generator is the *builder's*, byte for byte.
 *
 * `conf.mjs` is a hand-carried copy of `dosboxConf` / `autoexecLines` / `startLines` from
 * `src/runtime/jsdos-builder.ts` (the spike cannot import the TS module: it pulls in OPFS).
 * A copy that drifts makes every spike verdict worthless, so this file slices the three
 * functions out of the TypeScript, removes the annotations, imports it as a data URL and
 * diffs the output for a real recipe's `build` object.
 *
 *   node spikes/win31/compare-conf.mjs            # defaults to the msb-solar-system spec
 *   node spikes/win31/compare-conf.mjs --no-mouse-integration
 *
 * `--mouse-integration` builds the same conf *with* the js-dos Win 3.11 preset's mouse
 * lines, i.e. the builder patch this spike tried and reverted (research/win31-playtest.md §4a).
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dosboxConf } from './conf.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const ts = readFileSync(resolve(repo, 'src/runtime/jsdos-builder.ts'), 'utf8');
const from = ts.indexOf('export function startLines');
const to = ts.indexOf('const README =');
if (from < 0 || to < 0) {
  console.error('could not slice the builder (its conf section moved: update this script)');
  process.exit(2);
}
const js = ts
  .slice(from, to)
  .replace(/export function (\w+)\(([^)]*)\)\s*:\s*[^{]+\{/g, 'export function $1($2){')
  .replace(/\(start: string\)/, '(start)')
  .replace(/\(spec: JsdosBuildSpec\)/g, '(spec)')
  .replace(/\)\!(?=[.);,\s])/g, ')')
  .replace(/\((\w+): [A-Za-z<>,[\] |]+\)/g, '($1)')
  .replace(/: string\[\]/g, '')
  .replace(/readonly /g, '');

const builder = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const specPath = process.argv[process.argv.indexOf('--spec') + 1] || 'steps/recipe-msb-solar-system.json';
const spec = JSON.parse(readFileSync(resolve(here, specPath), 'utf8'));
if (process.argv.includes('--mouse-integration')) spec.mouseIntegration = true;

const mine = builder.dosboxConf(spec);
const theirs = dosboxConf(spec);
console.log(`builder ${mine.length} bytes, spike ${theirs.length} bytes, identical: ${mine === theirs}`);
if (mine !== theirs) {
  for (let i = 0; i < Math.max(mine.length, theirs.length); i += 1) {
    if (mine[i] !== theirs[i]) {
      console.log('first difference at', i);
      console.log('builder:', JSON.stringify(mine.slice(Math.max(0, i - 60), i + 20)));
      console.log('spike  :', JSON.stringify(theirs.slice(Math.max(0, i - 60), i + 20)));
      break;
    }
  }
  process.exit(1);
}
console.log('[autoexec]');
console.log(mine.split('[autoexec]')[1].trim());
