/**
 * Runtime + builder registry (docs/ARCHITECTURE.md "Install pipeline",
 * "Runtime interface").
 *
 * Importing this module is what makes a runtime available to the child screens
 * and its builder available to the installer; `src/main.tsx` imports it once.
 * Adapters self-register on import, so a new runtime is one line here plus one
 * line in scripts/copy-vendor.mjs.
 *
 * The service worker is registered by vite-plugin-pwa (`injectRegister` stays
 * 'auto', so the built page gets `/registerSW.js`). This module deliberately
 * does not register it a second time: two registrations of the same scope with
 * different `{ type }` options leave the install `redundant` and no worker ever
 * activates — measured with spikes/jsdos/swcheck.mjs. The js-dos adapter needs
 * the worker (only src/sw.ts can answer `/opfs/...`, and js-dos keys its saves
 * on that stable URL, ADR 0001) and waits for control in `waitForController()`.
 */
import { registerBuilder } from '../lib/installer';
import { jsdosBuilder } from './jsdos-builder';
import { scummvmBuilder } from './scummvm-builder';
import './jsdos';
import './scummvm';

registerBuilder(jsdosBuilder);
registerBuilder(scummvmBuilder);
