/**
 * Authenticated R2-First, Static-Assets-Fallback Private Media Server
 *
 * Serves branch-scoped family media (`/portraits/*`, `/artifacts/*`, `/sources/*`,
 * `/photos/*`, `/places/*`, `/documents/*`, `/audio/*`) from Cloudflare R2 (`MEDIA_BUCKET`)
 * first, falling back seamlessly to `env.ASSETS` whenever an object has not yet been
 * synced to R2 or when `MEDIA_BUCKET` is unbound (e.g., local dev / starter kit).
 *
 * SECURITY INVARIANT:
 *   Callers MUST authenticate the viewer AND enforce fail-closed D1 tree-scope ACLs
 *   (`isAssetPathAllowed`) BEFORE invoking `servePrivateMediaR2First`.
 */

const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
};

const PRIVATE_MEDIA_CACHE_CONTROL = 'private, no-cache';

function inferContentType(key: string, stored?: string): string {
  if (stored && stored.trim()) return stored;
  const clean = key.split('?', 1)[0]!.split('#', 1)[0]!;
  const dot = clean.lastIndexOf('.');
  if (dot >= 0) {
    const ext = clean.slice(dot + 1).toLowerCase();
    if (Object.hasOwn(CONTENT_TYPES, ext)) return CONTENT_TYPES[ext]!;
  }
  return 'application/octet-stream';
}

function pathnameToR2Key(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/')) return null;
  const key = decoded.slice(1);
  if (!key || key.split('/').some((part) => !part || part === '.' || part === '..') || key.includes('\0')) {
    return null;
  }
  return key;
}

export function etagMatches(ifNoneMatch: string | null, httpEtag: string | undefined): boolean {
  if (!ifNoneMatch || !httpEtag) return false;
  const normTarget = httpEtag.trim().replace(/^W\//, '');
  const candidates = ifNoneMatch
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''));
  return candidates.includes(normTarget) || candidates.includes('*');
}

function applyPrivateMediaHeaders(headers: Headers, mediaSource: 'r2' | 'assets'): void {
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', PRIVATE_MEDIA_CACHE_CONTROL);
  headers.set('Vary', 'Cookie');
  headers.set('X-Media-Source', mediaSource);
}

type ParsedByteRange =
  | { kind: 'valid'; start: number; end: number; r2Range: R2Range }
  | { kind: 'unsatisfiable' }
  | { kind: 'ignore' };

export function parseSingleByteRange(rangeHeader: string, totalSize: number): ParsedByteRange {
  const trimmed = rangeHeader.trim();
  if (!/^bytes=/i.test(trimmed)) return { kind: 'ignore' };
  const spec = trimmed.slice(6).trim();
  if (!spec || spec.includes(',') || totalSize <= 0) {
    return { kind: 'unsatisfiable' };
  }
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { kind: 'unsatisfiable' };
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return { kind: 'unsatisfiable' };

  if (!startStr) {
    // Suffix range: bytes=-N
    const suffix = Number.parseInt(endStr!, 10);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'unsatisfiable' };
    const len = Math.min(suffix, totalSize);
    const start = totalSize - len;
    const end = totalSize - 1;
    return { kind: 'valid', start, end, r2Range: { offset: start, length: len } };
  }

  const start = Number.parseInt(startStr, 10);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return { kind: 'unsatisfiable' };
  }

  if (!endStr) {
    // Open-ended range: bytes=start-
    const end = totalSize - 1;
    return { kind: 'valid', start, end, r2Range: { offset: start, length: end - start + 1 } };
  }

  const requestedEnd = Number.parseInt(endStr, 10);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return { kind: 'unsatisfiable' };
  }
  const end = Math.min(requestedEnd, totalSize - 1);
  return { kind: 'valid', start, end, r2Range: { offset: start, length: end - start + 1 } };
}

export async function servePrivateMediaR2First(
  request: Request,
  pathname: string,
  mediaBucket: R2Bucket | undefined,
  assets: Fetcher,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const key = pathnameToR2Key(pathname);
  if (!key) return new Response(null, { status: 400 });

  if (mediaBucket) {
    try {
      const isHead = request.method === 'HEAD';
      const rangeHeader = !isHead ? request.headers.get('range') : null;

      if (rangeHeader !== null) {
        const headObj = await mediaBucket.head(key);
        if (headObj) {
          const headers = new Headers();
          headObj.writeHttpMetadata(headers);
          headers.set('Content-Type', inferContentType(key, headers.get('content-type') || undefined));
          headers.set('ETag', headObj.httpEtag);
          headers.set('Accept-Ranges', 'bytes');
          applyPrivateMediaHeaders(headers, 'r2');

          if (etagMatches(request.headers.get('if-none-match'), headObj.httpEtag)) {
            return new Response(null, { status: 304, headers });
          }

          const parsedRange = parseSingleByteRange(rangeHeader, headObj.size);
          if (parsedRange.kind === 'unsatisfiable') {
            headers.set('Content-Range', `bytes */${headObj.size}`);
            headers.set('Cache-Control', 'no-store');
            return new Response(null, { status: 416, headers });
          }

          if (parsedRange.kind === 'valid') {
            const rangedObj = await mediaBucket.get(key, { range: parsedRange.r2Range });
            if (rangedObj) {
              const rangeHeaders = new Headers();
              rangedObj.writeHttpMetadata(rangeHeaders);
              rangeHeaders.set('Content-Type', inferContentType(key, rangeHeaders.get('content-type') || undefined));
              rangeHeaders.set('ETag', rangedObj.httpEtag);
              rangeHeaders.set('Accept-Ranges', 'bytes');
              applyPrivateMediaHeaders(rangeHeaders, 'r2');
              rangeHeaders.set('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${rangedObj.size}`);
              rangeHeaders.set('Content-Length', String(parsedRange.end - parsedRange.start + 1));
              return new Response(rangedObj.body, { status: 206, headers: rangeHeaders });
            }
          }
          // Non-bytes Range unit (parsedRange.kind === 'ignore'): fall through to standard 200 GET below.
          const fullObj = await mediaBucket.get(key);
          if (fullObj) {
            const fullHeaders = new Headers();
            fullObj.writeHttpMetadata(fullHeaders);
            fullHeaders.set('Content-Type', inferContentType(key, fullHeaders.get('content-type') || undefined));
            fullHeaders.set('ETag', fullObj.httpEtag);
            fullHeaders.set('Accept-Ranges', 'bytes');
            applyPrivateMediaHeaders(fullHeaders, 'r2');
            fullHeaders.set('Content-Length', String(fullObj.size));
            return new Response(fullObj.body, { headers: fullHeaders });
          }
        }
      } else {
        const obj = isHead ? await mediaBucket.head(key) : await mediaBucket.get(key);
        if (obj) {
          const headers = new Headers();
          obj.writeHttpMetadata(headers);
          headers.set('Content-Type', inferContentType(key, headers.get('content-type') || undefined));
          headers.set('ETag', obj.httpEtag);
          headers.set('Accept-Ranges', 'bytes');
          applyPrivateMediaHeaders(headers, 'r2');

          const body = 'body' in obj ? (obj as R2ObjectBody).body : null;
          if (etagMatches(request.headers.get('if-none-match'), obj.httpEtag)) {
            await body?.cancel?.();
            return new Response(null, { status: 304, headers });
          }
          headers.set('Content-Length', String(obj.size));
          return new Response(body, { headers });
        }
      }
    } catch {
      // A transient bucket failure can still be served from the authorized static copy.
    }
  }

  const asset = await assets.fetch(request);
  // A missing image or recording must never turn into the SPA document.
  if (/text\/html/i.test(asset.headers.get('content-type') || '') && !/\.html?$/i.test(key)) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const out = new Response(request.method === 'HEAD' ? null : asset.body, asset);
  applyPrivateMediaHeaders(out.headers, 'assets');
  if (asset.ok && etagMatches(request.headers.get('if-none-match'), asset.headers.get('etag') ?? undefined)) {
    await out.body?.cancel();
    out.headers.delete('Content-Length');
    out.headers.delete('Content-Range');
    return new Response(null, { status: 304, headers: out.headers });
  }
  if (!asset.ok && asset.status !== 304) out.headers.set('Cache-Control', 'no-store');
  return out;
}
