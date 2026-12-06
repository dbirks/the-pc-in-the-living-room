/**
 * Vite plugin: mount the same-origin Archive.org relay in `vite dev` and `vite preview`,
 * so `pnpm dev`, `pnpm preview` and `pnpm serve` expose an identical /api/ surface and the
 * app never needs an environment switch (docs/adr/0003-acquisition.md, 0006).
 *
 * Only the middleware is added; no request body parsing, no extra dependencies.
 */
/* global console */

import { createRelayHandler } from './archive-relay.mjs';

/**
 * @param {{fetchImpl?: typeof fetch, log?: (msg: string) => void}} [options]
 * @returns {import('vite').Plugin}
 */
export function archiveRelayPlugin(options = {}) {
  const handler = createRelayHandler({
    log: options.log ?? ((msg) => console.error(`[relay] ${msg}`)),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  // Must not return anything: a value returned from configureServer is treated by Vite as a
  // post-middleware hook and would be called with no arguments.
  const mount = (server) => {
    server.middlewares.use((req, res, next) => handler(req, res, next));
  };
  return {
    name: 'retro-learning-archive-relay',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

export default archiveRelayPlugin;
