import { RouterProvider } from 'react-router';
import { router } from './routes';

/**
 * Tell the service worker which route this window shows. Chromium keeps `client.url` at the
 * first-loaded URL for SPA navigations, and the worker needs to know whether a child is on
 * /play before it activates an update (docs/adr/0013-pwa-offline.md).
 */
function reportRoute(): void {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'ROUTE', url: location.href });
  } catch {
    // no worker yet (first visit) or a browser without service workers: nothing to tell
  }
}

if (typeof window !== 'undefined') {
  reportRoute();
  router.subscribe(() => reportRoute());
  navigator.serviceWorker?.addEventListener?.('controllerchange', reportRoute);
}

export default function App() {
  return <RouterProvider router={router} />;
}
