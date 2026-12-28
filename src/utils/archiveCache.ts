import type { Lang } from '../types/genealogy';
import type { CompactWireArchive } from './archiveHydrate';

const DATABASE = 'family_archive_cache';
const STORE = 'snapshots';
export const CACHE_SCHEMA_VERSION = 'v1';
let epoch = 0;

export interface CachedArchiveEntry {
  key: string;
  scopeFingerprint: string;
  lang: Lang;
  version: string;
  etag: string | null;
  wirePayload: CompactWireArchive;
  savedAt: number;
}

export function archiveCacheKey(scopeFingerprint: string, lang: Lang): string {
  return `${scopeFingerprint}:${lang}:${CACHE_SCHEMA_VERSION}`;
}

function valid(entry: CachedArchiveEntry | undefined, scope: string, lang: Lang): entry is CachedArchiveEntry {
  return Boolean(scope && entry && entry.key === archiveCacheKey(scope, lang) &&
    entry.scopeFingerprint === scope && entry.lang === lang && entry.version &&
    entry.wirePayload?.wireFormat === 'core-v3' && entry.wirePayload.wireLang === lang &&
    !entry.wirePayload.deferred?.fullCore && entry.wirePayload.meta?.stats &&
    Array.isArray(entry.wirePayload.people));
}

// Close each connection after its single transaction. A blocked or late open
// must never write through a logout, or hold the next page's database open.
function transaction<T>(
  fallback: T,
  run: (store: IDBObjectStore, result: (value: T) => void) => void,
): Promise<T> {
  const started = epoch;
  return new Promise(resolve => {
    let tx: IDBTransaction | undefined;
    let done = false;
    let result = fallback;
    const finish = (value: T) => {
      done = true;
      clearTimeout(timer);
      resolve(started === epoch ? value : fallback);
    };
    const timer = setTimeout(() => {
      try { tx?.abort(); } catch { /* Already committed. */ }
      finish(fallback);
    }, 1000);
    try {
      const open = indexedDB.open(DATABASE, 1);
      open.onerror = open.onblocked = () => finish(fallback);
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('version', 'version');
      };
      open.onsuccess = () => {
        const db = open.result;
        try {
          if (done || started !== epoch) return finish(fallback);
          tx = db.transaction(STORE, 'readwrite');
          tx.oncomplete = () => finish(result);
          tx.onabort = tx.onerror = () => finish(fallback);
          run(tx.objectStore(STORE), value => { result = value; });
        } catch {
          finish(fallback);
        } finally {
          db.close();
        }
      };
    } catch {
      finish(fallback);
    }
  });
}

function belongsToScope(key: IDBValidKey, scope: string) {
  return key === archiveCacheKey(scope, 'nl') || key === archiveCacheKey(scope, 'en');
}

export function readCachedArchive(scopeFingerprint: string, lang: Lang): Promise<CachedArchiveEntry | null> {
  return transaction<CachedArchiveEntry | null>(null, (store, result) => {
    // Drop other scopes even if the network subsequently fails on a cold miss.
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result) if (!belongsToScope(key, scopeFingerprint)) store.delete(key);
    };
    const read = store.get(archiveCacheKey(scopeFingerprint, lang));
    read.onsuccess = () => {
      const entry = read.result;
      if (valid(entry, scopeFingerprint, lang)) result(entry);
      else if (entry) store.delete(archiveCacheKey(scopeFingerprint, lang));
    };
  });
}

export function writeCachedArchive(entry: CachedArchiveEntry): Promise<void> {
  return transaction<void>(undefined, store => {
    if (!valid(entry, entry.scopeFingerprint, entry.lang)) return;
    // Inspect only keys, never deserialize another multi-megabyte snapshot.
    store.put(entry);
    const cursor = store.index('version').openKeyCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (row.key !== entry.version || !belongsToScope(row.primaryKey, entry.scopeFingerprint)) {
        store.delete(row.primaryKey);
      }
      row.continue();
    };
  });
}

type DeleteStatus = 'deleted' | 'blocked' | 'error' | 'timeout';

export async function clearArchiveCacheDetailed() {
  ++epoch;
  // Delete can be blocked indefinitely by another tab. Commit the wipe first,
  // using the same epoch guard and bounded transaction as reads/writes.
  const storeCleared = await transaction(false, (store, result) => {
    store.clear();
    result(true);
  });
  const status = await new Promise<DeleteStatus>(resolve => {
    const timer = setTimeout(() => resolve('timeout'), 1000);
    const finish = (value: DeleteStatus) => { clearTimeout(timer); resolve(value); };
    try {
      const request = indexedDB.deleteDatabase(DATABASE);
      request.onsuccess = () => finish('deleted');
      request.onblocked = () => finish('blocked');
      request.onerror = () => finish('error');
    } catch {
      finish('error');
    }
  });
  return { storeCleared, status };
}

export async function clearArchiveCache(): Promise<void> {
  const result = await clearArchiveCacheDetailed();
  if (result.status !== 'deleted') console.warn('Archive cache deletion incomplete', result);
}
