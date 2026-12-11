import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// @ts-expect-error -- plain-ESM plugin without type declarations (server/vite-relay-plugin.mjs)
import { archiveRelayPlugin } from './server/vite-relay-plugin.mjs';

// SharedArrayBuffer (DOSBox-X / v86 wasm later) requires a cross-origin isolation
// header pair on both the dev and preview servers.
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [
    react(),
    archiveRelayPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Living Room PC',
        // The home-screen label a parent sees under the icon is short_name, and the app is
        // called "Living Room PC" everywhere a person sees it. Chrome recommends at most 12
        // characters (https://developer.chrome.com/docs/apps/manifest/name); 14 still fits a
        // two-line launcher label, and a truncated product name beats a generic word.
        short_name: 'Living Room PC',
        description: 'Old educational PC games, offline in your browser.',
        display: 'standalone',
        background_color: '#FFF7E8',
        theme_color: '#2B6CB0',
        start_url: '/',
        scope: '/',
        // Installability + a stable identity across hosts (Chromium derives the
        // app id from this once set, so a rename would orphan installed apps).
        id: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      // A custom worker (src/sw.ts) also serves OPFS as /opfs/<path>, which is
      // how js-dos gets a stable URL for a bundle (docs/adr/0007-jsdos-integration.md).
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      // 'script' injects /registerSW.js, the one and only place this app
      // registers a worker (it knows both the prod and the dev-sw URL). A
      // second register() call with a different {type} makes the install
      // 'redundant' and no worker ever activates — measured twice.
      injectRegister: 'script',
      injectManifest: {
        // App shell + the self-hosted emulators. `vendor/**` is filled by
        // scripts/copy-vendor.mjs / fetch-scummvm.mjs (prebuild/predev) and
        // must be offline-capable. `.dat`/`.so`/`.zip`/`.json` match too — the
        // ScummVM engine needs them — and the *big* ones are then dropped
        // again by globIgnores below.
        globPatterns: [
          // `woff2` so the self-hosted Nunito survives offline (@fontsource-variable/nunito).
          '**/*.{js,css,html,ico,png,svg,wasm,webmanifest,woff2}',
          'vendor/**/*.{js,wasm,css,so,dat,json,zip}',
        ],
        // The ScummVM engine is 68 MB of files (wasm 34, libscumm.so 16, glue
        // js 9.6, four .dat ≈ 8.6). Precaching them (a) bloats install-time
        // I/O for the 90 % of machines that will never start a ScummVM game
        // and (b) made `Cache.put()` reject on tmpfs-sized quotas, which kills
        // the install event and leaves the worker never activated (measured,
        // docs/adr/0007 comment). So they are served and cached by src/sw.ts
        // instead: `ENGINE_WARM` is fetched once during the worker's `install`
        // event into a runtime cache, and the same cache answers offline.
        // docs/adr/0013-pwa-offline.md records this split.
        globIgnores: [
          'vendor/scummvm/scummvm.wasm',
          'vendor/scummvm/scummvm.js',
          'vendor/scummvm/data/plugins/libscumm.so',
          'vendor/scummvm/data/*.dat',
        ],
        // What remains of the biggest precached file is the DOSBox wasm (8 MB).
        maximumFileSizeToCacheInBytes: 50 * 1024 * 1024,
      },
      devOptions: {
        // `pnpm dev` also runs the worker, so /opfs/ works while developing.
        enabled: true,
        type: 'module',
        navigateFallback: 'index.html',
        // `outDir` is left at its default (`dev-dist`): the plugin's dev middleware
        // serves the worker from there whatever outDir says, so pointing it into
        // dist/ makes `/dev-dist/sw.js` 404 and no game can load in `pnpm dev`
        // (measured). `dev-dist/` is gitignored and eslint-ignored instead.
      },
    }),
  ],
  server: {
    headers: crossOriginIsolationHeaders,
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
});
