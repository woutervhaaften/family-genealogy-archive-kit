/* eslint-disable no-restricted-globals */
/**
 * Security-safe Service Worker for the Family Genealogy Archive Kit.
 *
 * Security invariants:
 * 1. ONLY caches static app-shell assets (/assets/*, /manifest.webmanifest, /icons/*, favicons).
 * 2. NEVER intercepts or caches private/authenticated endpoints or user-scoped media:
 *    /api/*, /login, /uitnodiging/*, /portraits/*, /artifacts/*, /sources/*,
 *    /data/*, /photos/*, /places/*, /documents/*, /audio/*, or HTML navigations.
 * 3. NEVER caches redirected, non-200, non-basic, or text/html responses into /assets/*.
 * 4. Clears ALL caches immediately upon receiving { type: 'CLEAR_CACHES' } (triggered on logout).
 */

const CACHE_PREFIX = 'stamboom-shell-';
const CACHE_VERSION = `${CACHE_PREFIX}v1`;
const MAX_ASSET_CACHE_ENTRIES = 60;
let clearEpoch = 0;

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
  '/favicon.ico',
  '/favicon-32x32.png',
  '/favicon-192x192.png',
  '/apple-touch-icon.png',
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
  if (cc.includes('no-store')) return false;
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
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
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
          keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key)),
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

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests or document navigations (auth/session routes stay network-only).
  if (request.method !== 'GET' || request.mode === 'navigate') return;

  const url = new URL(request.url);

  // Never intercept cross-origin traffic (Google Fonts, MapLibre tiles, PostHog, etc.).
  if (url.origin !== self.location.origin) return;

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
