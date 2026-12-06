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
        name: 'Retro Learning',
        short_name: 'Games',
        description: 'Old educational PC games, offline in your browser.',
        display: 'standalone',
        background_color: '#FFF7E8',
        theme_color: '#2B6CB0',
        start_url: '/',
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
        // App shell + the self-hosted emulator. `vendor/**` is filled by
        // scripts/copy-vendor.mjs (prebuild/predev) and must be offline-capable.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,webmanifest}', 'vendor/**/*.{js,wasm,css}'],
        // Emulator wasm files are large (wdosbox-x.wasm is 8 MB, the ScummVM
        // build is 34 MB). Note: the whole precache has to fit in the browser's
        // cache quota at install time — with a profile on tmpfs a 34 MB entry
        // makes `Cache.put()` reject and the worker never installs, so browser
        // tests run against a profile on disk (e2e/play-dos.spec.ts).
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
