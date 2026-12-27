/* eslint-disable no-restricted-globals */
/**
 * Security-safe Service Worker for the Family Genealogy Archive Kit.
 *
 * Security invariants:
 * 1. ONLY caches static app-shell assets (/assets/*, /manifest.webmanifest, /icons/*, favicons).
 * 2. NEVER intercepts or caches private/authenticated endpoints or user-scoped media:
 *    /api/*, /login, /uitnodiging/*, /portraits/*, /artifacts/*, /sources/*,
 *    /data/*, /photos/*, /places/*, /documents/*, /audio/*, or other private files.
 * 3. NEVER caches redirected, non-200, non-basic, or text/html responses into /assets/*.
 * 4. Clears ALL caches immediately upon receiving { type: 'CLEAR_CACHES' } (triggered on logout).
 */

const CACHE_PREFIX = 'family-archive-shell-';
const isShellCache = (key) => key.startsWith(CACHE_PREFIX) || key.startsWith('stamboom-shell-');
const CACHE_VERSION = `${CACHE_PREFIX}v2`;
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
            .filter((key) => isShellCache(key) && key !== CACHE_VERSION)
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
          keys.filter(isShellCache).map((key) => caches.delete(key)),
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

function buildOfflineResponse(url) {
  const english = url.searchParams.get('lang') === 'en';
  const title = english ? 'Family Archive — Offline' : 'Familiearchief — Offline';
  const html = `<!doctype html>
<html lang="${english ? 'en' : 'nl'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#1B433B">
  <title>${title}</title>
  <style>
    body { background:#F9F8F4; color:#1C1A17; font:17px/1.6 Georgia,serif; max-width:30rem; margin:14vh auto; padding:24px }
    h1 { color:#1B433B; font-size:1.65rem; font-weight:500 }
    a { display:inline-block; padding:10px 20px; border-radius:999px; background:#1B433B; color:white; text-decoration:none; font:14px/1.5 system-ui,sans-serif }
  </style>
</head>
<body><main>
  <h1>${title}</h1>
  <p lang="nl">Maak opnieuw verbinding met internet om het familiearchief te openen.</p>
  <p lang="en">Reconnect to the internet to open the family archive.</p>
  <a href=""><span lang="nl">Opnieuw proberen</span> / <span lang="en">Retry</span></a>
</main></body>
</html>`;
  return new Response(html, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
    },
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin traffic (Google Fonts, MapLibre tiles, PostHog, etc.).
  if (url.origin !== self.location.origin) return;

  // Explicit security denylist: always bypass SW completely.
  if (isNeverCachePath(url.pathname)) return;

  // Only app navigations get the static fallback. Pass every HTTP response through unchanged.
  if (request.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/index.html' || /^\/(?:persoon|person)\/[^/]+\/?$/.test(url.pathname)) {
      event.respondWith(fetch(request).catch(() => buildOfflineResponse(url)));
    }
    return;
  }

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
