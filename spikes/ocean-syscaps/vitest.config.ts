import { defineConfig } from 'vitest/config';

// Spike config: `pnpm exec vitest run --config spikes/ocean-syscaps/vitest.config.ts`
// (outside `pnpm test`'s include, like the other spike tests in this repo).
export default defineConfig({ test: { include: ['spikes/ocean-syscaps/band.test.ts'], environment: 'node' } });
