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
      workbox: {
        // App shell: js, css, html, icons, wasm.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm}'],
        // Emulator wasm files are large.
        maximumFileSizeToCacheInBytes: 50 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/],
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
