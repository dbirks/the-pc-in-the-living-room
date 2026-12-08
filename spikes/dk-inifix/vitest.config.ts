import { defineConfig } from 'vitest/config';

// Spike config: `pnpm exec vitest run --config spikes/dk-inifix/vitest.config.ts`
// (outside `pnpm test`'s include, like the other spike tests in this repo).
export default defineConfig({ test: { include: ['spikes/dk-inifix/ini.test.ts'], environment: 'node' } });
