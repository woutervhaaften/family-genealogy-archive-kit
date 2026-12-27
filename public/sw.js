/* eslint-disable no-restricted-globals */
/**
 * Security-safe Service Worker for the Family Genealogy Archive Kit.
 *
 * Security invariants:
 * 1. Static app shell and a separate, bounded cache for public OpenFreeMap resources only.
 * 2. NEVER intercepts or caches private/authenticated endpoints or user-scoped media:
 *    /api/*, /login, /uitnodiging/*, /portraits/*, /artifacts/*, /sources/*,
 *    /data/*, /photos/*, /places/*, /documents/*, /audio/*, or HTML navigations.
 * 3. NEVER caches redirected, non-200, non-basic, or text/html responses into /assets/*.
 * 4. Clears ALL caches immediately upon receiving { type: 'CLEAR_CACHES' } (triggered on logout).
 */

const CACHE_PREFIX = 'family-archive-shell-';
const CACHE_VERSION = `${CACHE_PREFIX}v2`;
const MAP_CACHE_PREFIX = 'family-archive-map-';
const MAP_CACHE_VERSION = `${MAP_CACHE_PREFIX}v1`;
const MAX_MAP_CACHE_ENTRIES = 120;
const MAP_ORIGIN = 'https://tiles.openfreemap.org';
const MAP_PATHS = ['/styles/', '/sprites/', '/fonts/', '/planet/'];
const MAX_ASSET_CACHE_ENTRIES = 60;
let clearEpoch = 0;

function isOwnedCache(name) {
  return (
    name.startsWith(CACHE_PREFIX) ||
    name.startsWith(MAP_CACHE_PREFIX) ||
    name.startsWith('stamboom-shell-') ||
    name.startsWith('stamboom-map-')
  );
}

const PUBLIC_PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon-180.png',
  '/favicon.svg',
];

const NEVER_CACHE_PREFIXES = [
  '/api/',
  '/login',
  '/uitnodiging',
  '/portraits/',
  '/artifacts/',
  '/sources/',
  '/data/',
  '/photos/',
  '/places/',
  '/documents/',
  '/audio/',
];

const PUBLIC_STATIC_EXACT = new Set([
  '/manifest.webmanifest',
  '/favicon.svg',
  '/archivist-avatar.svg',
]);

const ALLOWED_ASSET_MIME_RE =
  /^(text\/(javascript|css)|application\/(javascript|ecmascript|wasm|font-woff2?)|font\/|image\/(png|svg\+xml|webp|jpeg|x-icon|vnd\.microsoft\.icon))/i;

function isNeverCachePath(pathname) {
  if (pathname === '/sw.js') return true;
  for (let i = 0; i < NEVER_CACHE_PREFIXES.length; i += 1) {
    if (pathname.startsWith(NEVER_CACHE_PREFIXES[i])) return true;
  }
  return false;
}

function isImmutableBundleAsset(pathname) {
  // Only cache Vite-hashed JS/CSS/font bundles (never large .json atlases or arbitrary files).
  return pathname.startsWith('/assets/') && /\.(js|mjs|css|woff2?)$/i.test(pathname);
}

function isPublicShellIconOrManifest(pathname) {
  return pathname.startsWith('/icons/') || PUBLIC_STATIC_EXACT.has(pathname);
}

function isSafeToCacheAssetResponse(response, requireAllowedMime) {
  if (!response || response.status !== 200) return false;
  if (response.redirected) return false;
  if (response.type !== 'basic') return false;
  const cc = (response.headers.get('cache-control') || '').toLowerCase();
  if (cc.includes('no-store') || cc.includes('private')) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase().trim();
  if (ct.includes('text/html')) return false;
  if (requireAllowedMime && !ALLOWED_ASSET_MIME_RE.test(ct)) return false;
  return true;
}

async function putWithCap(cache, request, response, epochAtStart) {
  if (epochAtStart !== clearEpoch) return;
  await cache.put(request, response);
  const keys = await cache.keys();
  if (keys.length > MAX_ASSET_CACHE_ENTRIES) {
    const excess = keys.slice(0, keys.length - MAX_ASSET_CACHE_ENTRIES);
    await Promise.all(excess.map((req) => cache.delete(req)));
  }
}

// Cache Storage keys are in insertion order. Serialize promotions and
// insertions so overlapping tile requests cannot race the LRU cap.
let mapWrites = Promise.resolve();
function rememberMapResponse(cache, request, response, epoch, promote = false) {
  const copy = response.clone();
  mapWrites = mapWrites.then(async () => {
    if (epoch !== clearEpoch) return;
    if (promote && !(await cache.delete(request))) return;
    await cache.put(request, copy);
    if (!promote) {
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_MAP_CACHE_ENTRIES))
        .map((key) => cache.delete(key)));
    }
  }).catch(() => {});
  return mapWrites;
}

async function serveMap(event, isStyle, epoch) {
  const { request } = event;
  const cache = await caches.open(MAP_CACHE_VERSION).catch(() => null);
  if (!cache) return fetch(request);
  const cached = await cache.match(request).catch(() => null);
  if (cached && !isStyle) {
    event.waitUntil(rememberMapResponse(cache, request, cached, epoch, true));
    return cached;
  }
  const network = fetch(request).then((response) => {
    if (response.status === 200 && response.type === 'cors' && !response.redirected &&
        !/private|no-store/i.test(response.headers.get('cache-control') || '') &&
        !/text\/html/i.test(response.headers.get('content-type') || '')) {
      const write = rememberMapResponse(cache, request, response, epoch);
      if (cached) return write;
      event.waitUntil(write);
    }
    return response;
  });
  if (!cached) return network;
  event.waitUntil(network.catch(() => {}));
  return cached;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then(async (cache) => {
        await Promise.allSettled(
          PUBLIC_PRECACHE_URLS.map(async (url) => {
            const response = await fetch(url, { credentials: 'omit', cache: 'reload' });
            if (isSafeToCacheAssetResponse(response, false)) {
              await cache.put(url, response);
            }
          }),
        );
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => isOwnedCache(key) && key !== CACHE_VERSION && key !== MAP_CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'CLEAR_CACHES') {
    clearEpoch += 1;
    const clearPromise = caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter(isOwnedCache).map((key) => caches.delete(key)),
        ),
      )
      .then(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      })
      .catch(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: false });
        }
      });
    event.waitUntil(clearPromise);
    return;
  }

  if (payload.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

const OFFLINE_FALLBACK_HTML =
  '<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#1B433B"><title>Family Archive — Offline</title><style>body{background:#F9F8F4;color:#1C1A17;font:17px/1.6 Georgia,serif;max-width:30rem;margin:14vh auto;padding:24px}h1{color:#1B433B;font-size:1.65rem;font-weight:500;margin:0 0 12px}p{color:#4E4A43;margin:0 0 12px}a{display:inline-block;margin-top:8px;padding:10px 20px;border-radius:999px;background:#1B433B;color:#FAF7F0;text-decoration:none;font:500 14px/1 -apple-system,BlinkMacSystemFont,sans-serif}</style><main><h1>Geen internetverbinding</h1><p>Verbind opnieuw met het internet om het familiearchief veilig te openen.</p><p lang="en">You’re offline. Reconnect to open the family archive safely.</p><a href="/">Opnieuw proberen / Retry</a></main></html>';

function buildOfflineResponse() {
  return new Response(OFFLINE_FALLBACK_HTML, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      'Referrer-Policy': 'no-referrer',
    },
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    if (url.origin === MAP_ORIGIN && request.mode === 'cors' &&
        request.credentials !== 'include' && !request.headers.has('authorization') &&
        MAP_PATHS.some((prefix) => url.pathname.startsWith(prefix))) {
      event.respondWith(serveMap(event, url.pathname.startsWith('/styles/'), clearEpoch));
    }
    return;
  }

  // Document navigations stay strictly network-only (zero cached HTML, zero auth bypass).
  // ONLY if the network fetch itself rejects (offline / DNS drop), return a static zero-PII 503 page.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => buildOfflineResponse()));
    return;
  }

  // Explicit security denylist: always bypass SW completely.
  if (isNeverCachePath(url.pathname)) return;

  const epochAtStart = clearEpoch;

  // 1. Hashed Vite static bundles (/assets/*.js|mjs|css|woff2): Cache-first, strict MIME + epoch validation.
  if (isImmutableBundleAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        const networkResponse = await fetch(request, { credentials: 'same-origin' });
        if (isSafeToCacheAssetResponse(networkResponse, true)) {
          event.waitUntil(
            putWithCap(cache, request, networkResponse.clone(), epochAtStart).catch(() => {}),
          );
        }
        return networkResponse;
      }),
    );
    return;
  }

  // 2. Public manifest & icons (/manifest.webmanifest, /icons/*, /favicon*): Stale-while-revalidate.
  if (isPublicShellIconOrManifest(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request, { credentials: 'same-origin' })
          .then((networkResponse) => {
            if (isSafeToCacheAssetResponse(networkResponse, false) && epochAtStart === clearEpoch) {
              cache.put(request, networkResponse.clone()).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const fresh = await networkPromise;
        return fresh || fetch(request);
      }),
    );
  }
});
