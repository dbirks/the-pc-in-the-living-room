import { defineConfig } from '@playwright/test';

// Standalone config for the v86 spike (root config only covers ./e2e).
// Usage: cd spikes/v86 && pnpm exec playwright test
export default defineConfig({
  testDir: '.',
  timeout: 300_000,
  workers: 1,
  retries: 0,
  outputDir: '.artifacts',
  use: {
    baseURL: process.env.SPIKE_URL || 'http://127.0.0.1:9723',
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'node server.mjs',
    url: process.env.SPIKE_URL || 'http://127.0.0.1:9723',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
