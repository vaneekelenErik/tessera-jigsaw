// Offline-capable PWA Service Worker for Tessera Jigsaw Studio
// Network-first for HTML navigations so new deployments appear immediately,
// Cache-first for immutable content-hashed Vite bundles and static media.
const CACHE_NAME = 'tessera-jigsaw-v16';
const PRECACHE_ASSETS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/samples/alpine-village.jpg',
  '/samples/botanical-conservatory.jpg',
  '/samples/harbor-sunset.jpg',
];

function isCacheableAssetResponse(pathname, resp) {
  if (!resp || resp.status !== 200 || resp.type !== 'basic') return false;
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  // Never poison the asset cache with an HTML fallback page for JS/CSS/WASM/media files
  if (contentType.includes('text/html')) return false;
  if (/\.(?:js|mjs)$/i.test(pathname) && !contentType.includes('javascript')) return false;
  if (/\.css$/i.test(pathname) && !contentType.includes('text/css')) return false;
  if (/\.wasm$/i.test(pathname) && !contentType.includes('wasm')) return false;
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const snapId = typeof data.snapId === 'string' ? data.snapId : '';
  const targetUrl = typeof data.url === 'string' ? data.url : snapId ? `/s/${snapId}` : '/inbox';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ('focus' in client) {
          if (snapId) {
            client.postMessage({ type: 'OPEN_SNAP', snapId });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) return;

  // Network-first for HTML navigations so live deploys are never stuck on stale index.html
  const isNavigation =
    req.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html');

  if (isNavigation) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((resp) => {
          if (resp && resp.status === 200 && resp.type === 'basic') {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return resp;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Cache-first for content-hashed /assets/* bundles and static media, with MIME validation
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached && isCacheableAssetResponse(url.pathname, cached)) {
        return cached;
      }
      return fetch(req).then((resp) => {
        if (isCacheableAssetResponse(url.pathname, resp)) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return resp;
      });
    })
  );
});
