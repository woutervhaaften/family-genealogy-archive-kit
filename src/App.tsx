import React, { Suspense, lazy, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  ChevronDown,
  Search,
  Plus,
  Layers,
  Eye,
  Info,
  Minus,
  Maximize2,
  Minimize2,
  LogOut,
  MoveHorizontal,
  MoveVertical,
  Shield,
  Loader2,
  Film,
  Play,
  BookOpen,
  MessageSquarePlus,
  Smartphone,
  X,
} from 'lucide-react';
import { Artifact, Lang, LineageBranch, SourceRecord, TimelineStory } from './types/genealogy';
import { FanChartView, planShowInTreeNavigation } from './components/FanChartView';
import { PersonDrawer } from './components/PersonDrawer';
import type {
  AdminTabKey,
  TreeScopeId,
  TreeScopeInfo,
} from './components/AccessManagerModal';
import { getBranchFilmCatalog } from './utils/branchFilmCatalog';
import type { TreeOrientation } from './utils/treeLayout';
import { pickLang, useLanguage } from './utils/i18n';
import { AnalyticsConfig, initTelemetry, resetTelemetry, trackEvent } from './utils/telemetry';
import {
  ArchiveConfigProvider,
  ArchiveSiteConfig,
  getArchivistName,
  useArchiveConfig,
} from './utils/archiveConfig';
import {
  applyAppUpdateReload,
  checkForAppUpdate,
  clearSwCaches,
  getSwUpdateReady,
  registerServiceWorker,
  setAppReloadBusy,
  subscribeSwUpdate,
  usePwaInstall,
} from './utils/pwa';
import {
  canPrefetch,
  hydrateArchiveDataset,
  mergeArchiveLanguage,
  type CompactWireArchive,
  type FilmPayloadBundle,
  type HydratedArchiveDataset,
} from './utils/archiveHydrate';
import {
  archiveCacheKey,
  clearArchiveCache,
  readCachedArchive,
  writeCachedArchive,
  type CachedArchiveEntry,
} from './utils/archiveCache';

// Shared memoized lazy-import factories so hover/idle prefetch reuses the exact React.lazy chunks
// and clears failed promises so retries work cleanly.
function makeCachedLoader<T>(factory: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    if (!pending) {
      pending = factory().catch((err) => {
        pending = null;
        throw err;
      });
    }
    return pending;
  };
}

// Lazy-loaded secondary tabs, modals, film engine & chat workspace
const PwaInstallBanner = lazy(() => import('./components/PwaInstallBanner'));
const loadPersonFullPage = makeCachedLoader(() =>
  import('./components/PersonFullPage').then((m) => ({ default: m.PersonFullPage }))
);
const PersonFullPage = lazy(loadPersonFullPage);
const loadArtifactsView = makeCachedLoader(() =>
  import('./components/ArtifactsView').then((m) => ({ default: m.ArtifactsView }))
);
const ArtifactsView = lazy(loadArtifactsView);
const ArtifactLightbox = lazy(() =>
  import('./components/ArtifactLightbox').then((m) => ({ default: m.ArtifactLightbox }))
);
const loadStoriesView = makeCachedLoader(() =>
  import('./components/StoriesView').then((m) => ({ default: m.StoriesView }))
);
const StoriesView = lazy(loadStoriesView);
const loadTimelineView = makeCachedLoader(() =>
  import('./components/TimelineView').then((m) => ({ default: m.TimelineView }))
);
const TimelineView = lazy(loadTimelineView);
const mapStyleBase = import.meta.env.VITE_MAP_STYLE_BASE?.trim().replace(/\/+$/, '');
const loadPlacesView = makeCachedLoader(async () => {
  const style = mapStyleBase
    ? fetch(`${mapStyleBase}/positron`, { mode: 'cors' })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)
    : null;
  const module = await import('./components/PlacesView');
  if (style) module.preparePlacesStyle(style);
  return { default: module.PlacesView };
});
const PlacesView = lazy(loadPlacesView);
const SummaryView = lazy(() =>
  import('./components/SummaryView').then((m) => ({ default: m.SummaryView }))
);
const loadCommandSearch = makeCachedLoader(() =>
  import('./components/CommandSearch').then((m) => ({ default: m.CommandSearch }))
);
const CommandSearch = lazy(loadCommandSearch);
const AboutModal = lazy(() =>
  import('./components/AboutModal').then((m) => ({ default: m.AboutModal }))
);
const AccessManagerModal = lazy(() =>
  import('./components/AccessManagerModal').then((m) => ({ default: m.AccessManagerModal }))
);
const ContributionModal = lazy(() =>
  import('./components/ContributionModal').then((m) => ({ default: m.ContributionModal }))
);
const InviteClaimView = lazy(() =>
  import('./components/InviteClaimView').then((m) => ({ default: m.InviteClaimView }))
);
const loadArchivistWidget = makeCachedLoader(() =>
  import('./components/ArchivistWidget').then((m) => ({ default: m.ArchivistWidget }))
);
const ArchivistWidget = lazy(loadArchivistWidget);
const FilmPlayerModal = lazy(() =>
  import('./components/FilmPlayerModal').then((m) => ({ default: m.FilmPlayerModal }))
);

function ViewLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-[#F9F8F4] text-[12px] text-[#7B756A]">
      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#1B433B]" />
      <span>{label}</span>
    </div>
  );
}

// Shared by the chunk fallback and the first WebGL frame to avoid a flash between them.
function MapPreview() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center bg-[#EAE5D9]">
      <svg viewBox="0 0 320 320" className="w-[min(74vw,52vh,440px)] text-[#1B433B]" fill="none">
        <circle cx="160" cy="160" r="151" stroke="currentColor" strokeOpacity=".12" strokeDasharray="1 5" />
        <circle cx="160" cy="160" r="140" fill="#D6E2E3" stroke="currentColor" strokeOpacity=".15" />
        <g fill="#EAE5D9" stroke="currentColor" strokeOpacity=".12" strokeLinejoin="round">
          <path d="M143 98l15-18 17-28 17-9 23 11 31 16 24 30 17 42-9 12-17-10-19 18-21-19-21-2-12-10-11 5-11-14-14 3-9 14-14-5 5-14 12-5-3-7 12-9 9 10 5-16-5-8z" />
          <path d="M138 148l21-10 14 9 29 5 13 27 16 4-20 23-6 28-23 27-9-5-12-34 2-17-14-11-23 2-11-18 8-20zM129 91l8 9-5 14-8-4 3-12zM68 68l24-17 30-10-9 17-22 8-9 23z" />
        </g>
        <g stroke="currentColor" strokeOpacity=".14" strokeWidth=".75">
          <ellipse cx="160" cy="160" rx="76" ry="140" />
          <path d="M20 160h280M160 20v280M39 90Q160 120 281 90M39 230Q160 200 281 230" />
        </g>
        <path d="M76 171Q94 77 151 111T241 135" stroke="currentColor" strokeDasharray="3 5" strokeOpacity=".45" />
        <circle cx="151" cy="111" r="12" fill="currentColor" fillOpacity=".15" className="motion-safe:animate-pulse" />
        <circle cx="151" cy="111" r="4" fill="currentColor" />
      </svg>
    </div>
  );
}

function OverlayLoadingFallback() {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#1C1A17]/10 backdrop-blur-[1px]">
      <div className="pill-shadow inline-flex items-center gap-2 rounded-full bg-white/95 px-4 py-2 text-[12px] text-[#5C5850]">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1B433B]" />
        <span>Laden…</span>
      </div>
    </div>
  );
}

type ArchiveSnapshot = HydratedArchiveDataset & {
  snapshotId: number;
  version: string | null;
  scopeFingerprint: string | null;
};

function archiveIdentity(response: Response) {
  return {
    version: response.headers.get('X-Archive-Version'),
    scopeFingerprint: response.headers.get('X-Archive-Scope'),
  };
}

function persistCore(response: Response, wirePayload: CompactWireArchive, lang: Lang) {
  const { scopeFingerprint, version } = archiveIdentity(response);
  if (response.headers.get('Cache-Control')?.includes('no-store')) {
    void clearArchiveCache();
    return;
  }
  if (!scopeFingerprint || !version || wirePayload.wireFormat !== 'core-v3' || wirePayload.wireLang !== lang) return;
  void writeCachedArchive({
    key: archiveCacheKey(scopeFingerprint, lang),
    scopeFingerprint,
    lang,
    version,
    etag: response.headers.get('ETag'),
    wirePayload,
    savedAt: Date.now(),
  });
}

async function clearSwCachesBounded(timeoutMs = 1000) {
  let timer: number | undefined;
  try {
    await Promise.race([
      Promise.allSettled([
        clearSwCaches(),
        // Also clear public vector map tile caches directly for uncontrolled pages
        // or during a service worker activation window.
        (async () => {
          if (typeof caches === 'undefined') return;
          const names = await caches.keys();
          await Promise.all(
            names
              .filter((name) => name.startsWith('family-archive-map-'))
              .map((name) => caches.delete(name)),
          );
        })(),
      ]),
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

type TabKey = 'tree' | 'stories' | 'artifacts' | 'timeline' | 'places' | 'summary';
type TreeViewMode = 'fan' | 'pedigree' | 'descendants';
type LightboxOrigin = 'chat' | 'person' | 'place' | 'artifacts' | 'stories' | 'timeline' | 'chronicle' | 'search' | null;

export function resolveLightboxCloseTransition(origin: LightboxOrigin, wasArchivistMounted: boolean) {
  return origin === 'chat' && wasArchivistMounted ? 'return-to-chat' : 'return-to-view';
}

// Keep the urgent paint local to the nav, so even the outgoing heavy view needn't re-render.
function TabFeedback({ activeTab, onNavigate, children }: {
  activeTab: TabKey;
  onNavigate: (tab: TabKey) => void;
  children: (navTab: TabKey, switchTab: (tab: TabKey) => void) => React.ReactNode;
}) {
  const [pending, startTransition] = React.useTransition();
  const [pendingTab, setPendingTab] = useState(activeTab);
  function switchTab(nextTab: TabKey) {
    setPendingTab(nextTab);
    startTransition(() => onNavigate(nextTab));
  }
  return children(pending ? pendingTab : activeTab, switchTab);
}

const VALID_TABS: readonly TabKey[] = ['tree', 'stories', 'artifacts', 'timeline', 'places', 'summary'];

function getInitialTab(params: URLSearchParams): TabKey {
  const tab = params.get('tab') as TabKey;
  return VALID_TABS.includes(tab) ? tab : 'tree';
}

interface AppHistoryState {
  __stamboom: true;
  activeTab: TabKey;
  selectedPersonId: string | null;
  personFullPageOpen: boolean;
  activeArtifactId: string | null;
}

function buildAppUrl(
  state: Omit<AppHistoryState, '__stamboom'>,
  preservedLang: string | null,
  preservedStory: string | null,
  preservedPlace: string | null
): string {
  const params = new URLSearchParams();
  if (state.activeTab !== 'tree') params.set('tab', state.activeTab);
  if (state.selectedPersonId && state.personFullPageOpen) params.set('view', 'page');
  if (state.activeArtifactId) params.set('artifact', state.activeArtifactId);
  if (state.activeTab === 'stories' && !state.selectedPersonId && preservedStory) {
    params.set('story', preservedStory);
  }
  if (state.activeTab === 'places' && !state.selectedPersonId && preservedPlace) {
    params.set('place', preservedPlace);
  }
  if (preservedLang === 'nl' || preservedLang === 'en') params.set('lang', preservedLang);
  const pathname = state.selectedPersonId
    ? `/persoon/${encodeURIComponent(state.selectedPersonId)}`
    : '/';
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

interface ViewerIdentity {
  scopeFingerprint?: string;
  email: string;
  name: string;
  greeting?: string;
  relation?: string;
  role: 'admin' | 'member';
  allowedTrees: TreeScopeId[];
  defaultRootId?: string | null;
  avatarUrl?: string | null;
  treeScopesMeta?: TreeScopeInfo[];
  analytics?: AnalyticsConfig | null;
}

function getUserInitials(name: string, email: string): string {
  const parts = (name || email).trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

const RESUME_INTERVAL = 15_000;

export function shouldResumeArchive(now: number, last: number | null, inFlight: boolean, hiddenAt?: number | null) {
  return !inFlight && (last === null || now - last >= RESUME_INTERVAL) &&
    (hiddenAt === undefined || (hiddenAt !== null && now - hiddenAt >= RESUME_INTERVAL));
}

export function archiveResumeRequest(lang: Lang, validator: { lang: Lang; etag: string | null } | null): RequestInit {
  const etag = validator?.lang === lang ? validator.etag : null;
  return { cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : undefined };
}

export function archiveResumeAction(response: Response, version: string | null | undefined, scope: string) {
  if (response.status !== 200) return 'skip';
  const identity = archiveIdentity(response);
  return identity.version !== version || identity.scopeFingerprint !== scope ? 'replace' : 'retain';
}

export function App() {
  useEffect(() => {
    void registerServiceWorker().then((registration) => {
      if (registration) void checkForAppUpdate();
    });
  }, []);

  const inviteToken = useMemo(() => {
    const m = window.location.pathname.match(/^\/uitnodiging\/([^/?#]+)/i);
    if (!m?.[1]) return null;
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }, []);

  if (inviteToken) {
    return (
      <Suspense fallback={<ViewLoadingFallback label="Uitnodiging laden…" />}>
        <InviteClaimView token={inviteToken} />
      </Suspense>
    );
  }
  return <ArchiveApp />;
}

type DetailLoader = (id: string) => Promise<void>;

// Language merges rebuild people for React memoization. Keep detail requests
// alive across those merges, scoped to the boot/refresh that created them.
function createDetailLoaders(
  { snapshotId, stories, artifacts, deferred }: ArchiveSnapshot,
  setArchive: React.Dispatch<React.SetStateAction<ArchiveSnapshot | null>>,
  fetchArchive: (url: string) => Promise<Response>,
) {
  function makeLoader<T extends { id: string }>(
    kind: 'story' | 'artifact',
    eligible: Set<string>,
    fields: (keyof T)[],
    merge: (archive: ArchiveSnapshot, detail: T) => ArchiveSnapshot,
  ): DetailLoader {
    const inFlight = new Map<string, Promise<void>>();
    return (id) => {
      if (!eligible.has(id)) return Promise.resolve();
      const existing = inFlight.get(id);
      if (existing) return existing;

      const task = fetchArchive(`/api/archive/${kind}/${encodeURIComponent(id)}`)
        .then(async (response) => {
          if (response.status === 404) {
            // Stop showing a loading placeholder for unavailable details in this snapshot.
            eligible.delete(id);
            setArchive((current) => {
              if (current?.snapshotId !== snapshotId) return current;
              return kind === 'story'
                ? { ...current, stories: current.stories.map((s) => (s.id === id ? { ...s, hasBody: false } : s)) }
                : { ...current, artifacts: current.artifacts.map((a) => (a.id === id ? { ...a, hasParsedText: false } : a)) };
            });
            return;
          }
          if (!response.ok) throw new Error(`Archive ${kind}: ${response.status}`);
          const detail = (await response.json())[kind] as T | undefined;
          if (!detail || detail.id !== id ||
              fields.some(key => detail[key] != null && typeof detail[key] !== 'string') ||
              !fields.some(key => detail[key])) {
            throw new Error('Invalid archive detail');
          }
          setArchive(current => current?.snapshotId === snapshotId ? merge(current, detail) : current);
          eligible.delete(id);
        })
        .finally(() => { inFlight.delete(id); });
      inFlight.set(id, task);
      return task;
    };
  }

  const storyIds = new Set(deferred?.storyBodies
    ? stories.filter(s => s.hasBody && !s.bodyLoaded).map(s => s.id) : []);
  const artifactIds = new Set(deferred?.artifactTexts
    ? artifacts.filter(a => a.hasParsedText && !a.parsedTextLoaded).map(a => a.id) : []);

  const ensureStoryBodyLoaded = makeLoader<TimelineStory>(
    'story', storyIds, ['body', 'bodyNl', 'bodyEn'],
    (current, detail) => {
      const { id, bodyNl, bodyEn } = detail;
      const body = detail.body || bodyEn || bodyNl || '';
      return {
        ...current,
        stories: current.stories.map(s => s.id === id
          ? { ...s, body, bodyNl, bodyEn, bodyLoaded: true } : s),
      };
    },
  );
  const ensureArtifactTextLoaded = makeLoader<Artifact>(
    'artifact', artifactIds, ['parsedText', 'parsedTextNl', 'parsedTextEn', 'ocrText'],
    (current, detail) => {
      const { id, parsedText, parsedTextNl, parsedTextEn, ocrText } = detail;
      return {
        ...current,
        artifacts: current.artifacts.map(a => a.id === id
          ? { ...a, parsedText, parsedTextNl: parsedTextNl ?? '', parsedTextEn: parsedTextEn ?? '',
              ocrText, parsedTextLoaded: true }
          : a),
      };
    },
  );
  const prefetchStory = (id: string) => {
    if (canPrefetch()) void ensureStoryBodyLoaded(id).catch(() => {});
  };
  return { ensureStoryBodyLoaded, ensureArtifactTextLoaded, prefetchStory };
}

function ArchiveApp() {
  const [detailLoaders, setDetailLoaders] = useState<ReturnType<typeof createDetailLoaders> | null>(null);
  const initParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const [archive, setArchive] = useState<ArchiveSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<ViewerIdentity | null>(null);
  const [initialRootId, setInitialRootId] = useState<string>('');
  const [initialMaxGenerations, setInitialMaxGenerations] = useState<number>(16);

  const sourceRequests = useRef(new Set<string>());
  const [sourceStatus, setSourceStatus] = useState<'idle' | 'loading' | 'error'>('idle');

  const { lang } = useLanguage();
  const bootLang = useRef(lang).current;
  const refreshSeqRef = useRef(0);
  const refreshInFlightRef = useRef(0);
  // Validators belong to a specific language representation, even after a language merge.
  const archiveEtagRef = useRef<{ lang: Lang; etag: string | null } | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const lastResumeRef = useRef<number | null>(null);
  const resumeInFlightRef = useRef(false);
  const bootLoadingRef = useRef(true);
  const loadedLangsRef = useRef<Set<Lang>>(new Set());
  const pendingLangRef = useRef<Lang | null>(null);
  const expiredRef = useRef(false);
  const authorizedScope = useRef<string | null>(null);
  const sessionChannel = useRef<BroadcastChannel | null>(null);
  const [upgradeFailed, setUpgradeFailed] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const snapshotId = archive?.snapshotId;

  useEffect(() => {
    // Hide the frozen document before it can be restored from the back/forward cache.
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted) document.documentElement.style.visibility = 'hidden';
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  const resetSourceLoads = useCallback(() => {
    sourceRequests.current = new Set();
    setSourceStatus('idle');
  }, []);

  const clearSession = useCallback(() => {
    if (expiredRef.current) return;
    expiredRef.current = true;
    authorizedScope.current = null;
    archiveEtagRef.current = null;
    ++refreshSeqRef.current;
    loadedLangsRef.current.clear();
    pendingLangRef.current = null;
    resetSourceLoads();
    setArchive(null);
    setViewer(null);
    setDetailLoaders(null);
    setInitialRootId('');
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith('archivist_history_') || key?.startsWith('archivist_model_prefs_')) {
          localStorage.removeItem(key);
        }
      }
    } catch {
      // Restricted browser storage must not block server logout.
    }
    resetTelemetry();
  }, [resetSourceLoads]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel('family-archive-session');
    } catch {
      return;
    }
    sessionChannel.current = channel;
    channel.onmessage = ({ data }) => {
      if (data !== 'expired') return;
      clearSession();
      void Promise.allSettled([clearArchiveCache(), clearSwCachesBounded(1000)]).then(() =>
        window.location.replace('/login'),
      );
    };
    return () => {
      sessionChannel.current = null;
      channel.close();
    };
  }, [clearSession]);

  const expireSession = useCallback(async () => {
    if (expiredRef.current) return;
    clearSession();
    sessionChannel.current?.postMessage('expired');
    await Promise.allSettled([clearArchiveCache(), clearSwCachesBounded(1000)]);
    window.location.replace('/login');
  }, [clearSession]);

  const handleLogout = useCallback(async () => {
    setLogoutFailed(false);
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok && res.status !== 401) throw new Error('Logout failed');
    } catch {
      setLogoutFailed(true);
      return;
    }
    await expireSession();
  }, [expireSession]);

  // A denial is authoritative even when a newer request has already succeeded.
  // Only session-level endpoints trigger logout on 403; sub-resource endpoints return 404.
  const fetchArchive = useCallback(
    async (url: string, init?: RequestInit) => {
      if (expiredRef.current) throw new Error('Session expired');
      const response = await fetch(url, { credentials: 'same-origin', ...init });
      const sessionEndpoint =
        url === '/api/auth/me' || url === '/api/archive' || url.startsWith('/api/archive?');
      const denied = response.status === 401 || (response.status === 403 && sessionEndpoint);
      const scopeChanged =
        authorizedScope.current !== null &&
        url.startsWith('/api/archive?') &&
        (response.ok || response.status === 304) &&
        response.headers.get('X-Archive-Scope') !== authorizedScope.current;
      if (denied || scopeChanged) await expireSession();
      if (expiredRef.current) throw new Error('Session expired');
      return response;
    },
    [expireSession],
  );

  const replaceArchive = useCallback(
    (
      data: HydratedArchiveDataset,
      seq: number,
      identity: ReturnType<typeof archiveIdentity>,
      upgrade = false,
    ) => {
      const next = { ...data, snapshotId: seq, ...identity };
      loadedLangsRef.current = new Set(
        data.wireLang && data.wireLang !== 'both' ? [data.wireLang] : ['nl', 'en'],
      );
      pendingLangRef.current = null;
      if (!upgrade) resetSourceLoads();
      setUpgradeFailed(false);
      setDetailLoaders(createDetailLoaders(next, setArchive, fetchArchive));
      setArchive((current) => {
        if (!upgrade || current?.snapshotId !== seq) return next;
        // Requests started from the boot preview still belong to this snapshot.
        return {
          ...next,
          sources: current.sources,
          curatedFilms: current.curatedFilms,
          filmAudioManifest: current.filmAudioManifest,
          deferred: {
            ...next.deferred,
            sources: current.deferred?.sources,
            films: current.deferred?.films,
          },
        };
      });
      if (!upgrade) {
        const resolvedRoot = [
          initParams.get('root'),
          data.config?.site?.defaultRootId,
          data.meta.defaultRootId,
        ].find((id) => id && data.people.some((p) => p.id === id));
        setInitialRootId(resolvedRoot || data.people[0]?.id || '');
        setInitialMaxGenerations(Math.min(17, Math.max(8, data.meta.stats.maxGenerations || 16)));
      }
    },
    [fetchArchive, initParams, resetSourceLoads],
  );

  useEffect(() => {
    const seq = ++refreshSeqRef.current;
    const isCurrent = () => seq === refreshSeqRef.current && !expiredRef.current;
    bootLoadingRef.current = true;
    let bootSuperseded = false;
    let paintedVersion: string | null = null;
    let painted = false;

    function paint(data: HydratedArchiveDataset, identity: ReturnType<typeof archiveIdentity>) {
      const upgrade = painted && Boolean(identity.version) && paintedVersion === identity.version;
      // A changed version needs a new generation for in-flight detail requests.
      // ArchiveShell itself stays mounted, preserving navigation and zoom.
      replaceArchive(data, painted && !upgrade ? ++refreshSeqRef.current : seq, identity, upgrade);
      if (painted) return;
      painted = true;
      paintedVersion = identity.version;
      const title = data.config?.site?.titleNl || data.meta?.title;
      if (title) document.title = title;
      const resolvedRoot = [
        initParams.get('root'),
        data.config?.site?.defaultRootId,
        data.meta.defaultRootId,
      ].find((id) => id && data.people.some((p) => p.id === id));
      setInitialRootId(resolvedRoot || data.people[0]?.id || '');
      setInitialMaxGenerations(Math.min(17, Math.max(8, data.meta.stats.maxGenerations || 16)));
    }

    async function loadPreview() {
      const response = await fetchArchive(`/api/archive?mode=boot&lang=${bootLang}`);
      if (!isCurrent() || !response.ok || bootSuperseded) return;
      const raw: CompactWireArchive = await response.json();
      if (!isCurrent() || bootSuperseded || raw.wireFormat !== 'boot-v1' || raw.wireLang !== bootLang) return;
      paint(hydrateArchiveDataset(raw), archiveIdentity(response));
    }

    async function boot() {
      let cached: CachedArchiveEntry | null = null;
      try {
        const dev = import.meta.env.DEV;
        // A missing Vite route can return the HTML app shell with a 200 status.
        const hasJson = (res: Response | null) =>
          Boolean(res && res.ok && !res.headers.get('content-type')?.includes('text/html'));

        const meRes = await fetchArchive('/api/auth/me', {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        }).catch((error: unknown) => {
          if (dev && !expiredRef.current) return null;
          throw error;
        });
        if (!isCurrent()) return;

        if (!hasJson(meRes) && dev && (!meRes || meRes.status === 404 || meRes.ok)) {
          const [{ familyArchive }, { default: demo }, { default: films }, { default: audio }] =
            await Promise.all([
              import('./data/familyArchive'),
              import('../config/archive-config.example.json'),
              import('./data/curatedFilms.json'),
              import('./data/filmAudioManifest.json'),
            ]);
          if (!isCurrent()) return;
          const rawDemo: CompactWireArchive = {
            ...familyArchive,
            wireLang: 'both',
            curatedFilms: films.films,
            filmAudioManifest: audio.clips,
            config: {
              site: demo.site,
              branches: demo.branches,
              treeScopes: demo.tree_scopes,
              perspectives: demo.perspectives as ArchiveSiteConfig['perspectives'],
            },
          };
          paint(hydrateArchiveDataset(rawDemo), { version: null, scopeFingerprint: null });
          return;
        }

        if (!meRes || meRes.status !== 200) throw new Error('Kan de sessie niet controleren.');
        const me: ViewerIdentity = await meRes.json();
        if (!isCurrent()) return;
        if (!me?.email || typeof me.scopeFingerprint !== 'string' || !me.scopeFingerprint) {
          throw new Error('Kan de toegangsrechten niet controleren.');
        }
        authorizedScope.current = me.scopeFingerprint;
        cached = await readCachedArchive(me.scopeFingerprint, bootLang);
        if (!isCurrent()) return;
        setViewer(me);
        initTelemetry(me, me.analytics);

        if (cached) {
          try {
            paint(hydrateArchiveDataset(cached.wirePayload), {
              version: cached.version,
              scopeFingerprint: cached.scopeFingerprint,
            });
            archiveEtagRef.current = { lang: bootLang, etag: cached.etag };
          } catch {
            // A malformed snapshot must never trigger a conditional request.
            cached = null;
            void clearArchiveCache();
          }
        }
        if (
          !cached &&
          getInitialTab(initParams) === 'tree' &&
          !['artifact', 'story', 'place'].some((key) => initParams.has(key))
        ) {
          // Neither request waits on the other. A failed preview is optional.
          void loadPreview().catch(() => {});
        }

        const response = await fetchArchive(`/api/archive?mode=core&lang=${bootLang}`, {
          headers: cached?.etag ? { 'If-None-Match': cached.etag } : undefined,
        });
        if (!isCurrent() || (cached && response.status === 304)) return;
        if (response.status !== 200) throw new Error('Kon de stamboomgegevens niet laden.');
        const identity = archiveIdentity(response);
        if (
          cached &&
          identity.version === cached.version &&
          identity.scopeFingerprint === cached.scopeFingerprint
        ) {
          archiveEtagRef.current = { lang: bootLang, etag: response.headers.get('ETag') };
          if (response.headers.get('Cache-Control')?.includes('no-store')) void clearArchiveCache();
          return;
        }
        const raw: CompactWireArchive = await response.json();
        if (!isCurrent()) return;
        bootSuperseded = true;
        const data = hydrateArchiveDataset(raw);
        paint(data, identity);
        archiveEtagRef.current = { lang: bootLang, etag: response.headers.get('ETag') };
        persistCore(response, raw, bootLang);
      } catch (err: unknown) {
        if (!isCurrent()) return;
        bootSuperseded = true;
        if (!painted) setLoadError(err instanceof Error ? err.message : 'Laden mislukt.');
        else if (!cached) setUpgradeFailed(true);
        // Keep an authorized warm snapshot on a transient revalidation error.
      }
    }
    let disposed = false;
    void boot().finally(() => {
      if (!disposed) bootLoadingRef.current = false;
    });
    return () => {
      disposed = true;
      ++refreshSeqRef.current;
    };
  }, [bootLang, initParams, fetchArchive, replaceArchive]);

  const deferSources = archive?.deferred?.sources;
  const loadSources = useCallback(async (personId?: string) => {
    const requests = sourceRequests.current;
    const key = personId ?? '';
    if (!deferSources || requests.has(key)) return;
    requests.add(key);
    if (!personId) setSourceStatus('loading');
    try {
      const url = personId
        ? `/api/archive/sources?personId=${encodeURIComponent(personId)}`
        : '/api/archive/sources';
      const response = await fetchArchive(url);
      if (!response.ok) throw new Error('Source request failed');
      const { sources }: { sources: SourceRecord[] } = await response.json();
      if (requests !== sourceRequests.current) return;
      if (!Array.isArray(sources)) throw new Error('Missing sources');
      setArchive((current) => {
        if (!current?.deferred?.sources || current.snapshotId !== snapshotId) return current;
        if (!personId) {
          return { ...current, sources, deferred: { ...current.deferred, sources: false } };
        }
        if (!sources.length) return current;
        const merged = new Map(current.sources.map((source) => [source.id, source]));
        for (const source of sources) merged.set(source.id, source);
        return { ...current, sources: Array.from(merged.values()) };
      });
      if (!personId) setSourceStatus('idle');
    } catch {
      if (requests !== sourceRequests.current) return;
      requests.delete(key);
      if (!personId) setSourceStatus('error');
    }
  }, [deferSources, fetchArchive, snapshotId]);

  const ensureAllSources = useCallback(() => { void loadSources(); }, [loadSources]);
  const handleFilmsLoaded = useCallback(({ curatedFilms, filmAudioManifest }: FilmPayloadBundle) => {
    setArchive((current) => current && current.snapshotId === snapshotId
      ? { ...current, curatedFilms, filmAudioManifest, deferred: { ...current.deferred, films: false } }
      : current
    );
  }, [snapshotId]);

  const awaitingCore = archive?.deferred?.fullCore;
  const refreshArchive = useCallback(async () => {
    if (expiredRef.current) return;
    const seq = ++refreshSeqRef.current;
    pendingLangRef.current = null;
    refreshInFlightRef.current += 1;
    setRefreshing(true);
    try {
      const response = await fetchArchive(`/api/archive?mode=core&lang=${lang}`, { cache: 'no-cache' });
      if (seq !== refreshSeqRef.current) return;
      if (!response.ok) throw new Error(`Archive refresh: ${response.status}`);
      const data: CompactWireArchive = await response.json();
      if (seq !== refreshSeqRef.current) return;
      replaceArchive(hydrateArchiveDataset(data), seq, archiveIdentity(response));
      archiveEtagRef.current = { lang, etag: response.headers.get('ETag') };
      persistCore(response, data, lang);
    } catch {
      // A manual refresh supersedes the boot request, so it must also offer a retry.
      if (seq === refreshSeqRef.current && awaitingCore) setUpgradeFailed(true);
    } finally {
      refreshInFlightRef.current = Math.max(0, refreshInFlightRef.current - 1);
      setRefreshing(refreshInFlightRef.current > 0);
    }
  }, [lang, awaitingCore, fetchArchive, replaceArchive]);

  const version = archive?.version;
  const scopeFingerprint = archive?.scopeFingerprint;
  useEffect(() => {
    let disposed = false;
    async function resume(hiddenAt?: number | null) {
      const now = Date.now();
      const scope = authorizedScope.current;
      if (
        !scope ||
        expiredRef.current ||
        !snapshotId ||
        awaitingCore ||
        bootLoadingRef.current ||
        refreshInFlightRef.current ||
        pendingLangRef.current ||
        !shouldResumeArchive(now, lastResumeRef.current, resumeInFlightRef.current, hiddenAt)
      ) {
        return;
      }
      lastResumeRef.current = now;
      resumeInFlightRef.current = true;
      void checkForAppUpdate();
      // A 304 must not invalidate detail requests. Advance the sequence only on replacement.
      const seq = refreshSeqRef.current;
      const isCurrent = () => !disposed && !expiredRef.current && seq === refreshSeqRef.current;
      try {
        const response = await fetchArchive(
          `/api/archive?mode=core&lang=${lang}`,
          archiveResumeRequest(lang, archiveEtagRef.current),
        );
        if (!isCurrent()) return;
        const action = archiveResumeAction(response, version, scope);
        if (action === 'skip') return;
        if (action === 'replace') {
          const raw: CompactWireArchive = await response.json();
          if (!isCurrent()) return;
          const incoming = hydrateArchiveDataset(raw);
          replaceArchive(incoming, ++refreshSeqRef.current, archiveIdentity(response));
          persistCore(response, raw, lang);
        } else if (response.headers.get('Cache-Control')?.includes('no-store')) {
          void clearArchiveCache();
        }
        archiveEtagRef.current = { lang, etag: response.headers.get('ETag') };
      } catch {
        // Offline/transient errors leave the last authorized snapshot intact.
      } finally {
        resumeInFlightRef.current = false;
      }
    }
    function visibility() {
      if (document.visibilityState === 'hidden') hiddenAtRef.current = Date.now();
      if (document.visibilityState === 'visible') {
        void resume(hiddenAtRef.current);
        hiddenAtRef.current = null;
      }
    }
    const online = () => {
      void resume();
    };
    const show = (event: PageTransitionEvent) => {
      if (!event.persisted) void resume();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', online);
    window.addEventListener('pageshow', show);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', online);
      window.removeEventListener('pageshow', show);
    };
  }, [lang, snapshotId, awaitingCore, version, fetchArchive, replaceArchive]);

  useEffect(() => {
    // Let a refresh finish first. A switch back during a language fetch can
    // reuse the same request, since merging leaves the active language intact.
    if (
      !snapshotId ||
      awaitingCore ||
      refreshing ||
      refreshInFlightRef.current ||
      expiredRef.current ||
      loadedLangsRef.current.has(lang) ||
      pendingLangRef.current === lang
    ) {
      return;
    }
    const seq = ++refreshSeqRef.current;
    pendingLangRef.current = lang;
    async function loadLanguage() {
      try {
        const response = await fetchArchive(`/api/archive?mode=core&lang=${lang}`);
        if (!response.ok || seq !== refreshSeqRef.current) return;
        const data: CompactWireArchive = await response.json();
        if (seq !== refreshSeqRef.current) return;
        const incoming = hydrateArchiveDataset(data);
        archiveEtagRef.current = { lang, etag: response.headers.get('ETag') };
        persistCore(response, data, lang);
        const identity = archiveIdentity(response);
        if (!version || !scopeFingerprint || identity.version !== version || identity.scopeFingerprint !== scopeFingerprint) {
          // Viewer permissions and preferred roots can change independently of the data.
          replaceArchive(incoming, seq, identity);
          return;
        }
        loadedLangsRef.current.add(lang);
        setArchive((current) =>
          current && current.snapshotId === snapshotId
            ? { ...mergeArchiveLanguage(current, incoming, lang), snapshotId, ...identity }
            : current,
        );
      } catch {
        // Keep the available language. A later switch retries the request.
      } finally {
        if (seq === refreshSeqRef.current) pendingLangRef.current = null;
      }
    }
    void loadLanguage();
  }, [lang, snapshotId, awaitingCore, version, scopeFingerprint, refreshing, fetchArchive, replaceArchive]);

  if (loadError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#F9F8F4] px-6 text-center text-[#1C1A17]">
        <h1 className="font-serif-editorial text-2xl italic">Stamboom niet beschikbaar</h1>
        <p className="mt-2 max-w-md text-[12px] text-[#6B665D]">{loadError}</p>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 min-h-11 rounded-full bg-[#1C1A17] px-4 py-2 text-[12px] font-medium text-[#FAF9F5]"
        >
          Opnieuw proberen
        </button>
      </div>
    );
  }

  if (!archive || !detailLoaders || !initialRootId) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F9F8F4] text-[12px] text-[#7B756A]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Stamboom laden…
      </div>
    );
  }

  return (
    <ArchiveConfigProvider config={archive.config}>
      {logoutFailed && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-6 z-[200] mx-auto flex max-w-lg flex-wrap items-center justify-center gap-3 rounded-xl bg-red-950 p-4 text-sm text-white shadow-lg"
        >
          <span>
            {lang === 'nl'
              ? 'Uitloggen mislukt. Je bent nog ingelogd.'
              : 'Sign-out failed. You’re still signed in.'}
          </span>
          <button type="button" className="underline" onClick={() => void handleLogout()}>
            {lang === 'nl' ? 'Opnieuw proberen' : 'Retry'}
          </button>
          <button type="button" className="underline" onClick={() => setLogoutFailed(false)}>
            {lang === 'nl' ? 'Sluiten' : 'Dismiss'}
          </button>
        </div>
      )}
      {upgradeFailed && (
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refreshArchive()}
          className="fixed top-20 left-1/2 z-50 min-h-10 -translate-x-1/2 rounded-full bg-[#1B433B] px-4 text-[12px] text-white"
        >
          {lang === 'nl' ? 'Volledig archief opnieuw laden' : 'Retry loading full archive'}
        </button>
      )}
      <ArchiveShell
        key={archive.scopeFingerprint}
        fetchArchive={fetchArchive}
        archive={archive}
        viewer={viewer}
        initParams={initParams}
        initialRootId={initialRootId}
        initialMaxGenerations={initialMaxGenerations}
        detailLoaders={detailLoaders}
        sourceStatus={sourceStatus}
        onEnsurePersonSources={loadSources}
        onEnsureAllSources={ensureAllSources}
        onFilmsLoaded={handleFilmsLoaded}
        onRefreshArchive={refreshArchive}
        onLogout={handleLogout}
      />
    </ArchiveConfigProvider>
  );
}

interface ArchiveShellProps {
  fetchArchive: (url: string, init?: RequestInit) => Promise<Response>;
  archive: ArchiveSnapshot;
  viewer: ViewerIdentity | null;
  initParams: URLSearchParams;
  initialRootId: string;
  initialMaxGenerations: number;
  detailLoaders: ReturnType<typeof createDetailLoaders>;
  sourceStatus: 'idle' | 'loading' | 'error';
  onEnsurePersonSources: (id: string) => void;
  onEnsureAllSources: () => void;
  onFilmsLoaded: (bundle: FilmPayloadBundle) => void;
  onRefreshArchive: () => Promise<void>;
  onLogout: () => void;
}

function ArchiveShell({
  fetchArchive,
  archive,
  viewer,
  initParams,
  initialRootId,
  initialMaxGenerations,
  detailLoaders: { ensureStoryBodyLoaded, ensureArtifactTextLoaded, prefetchStory },
  sourceStatus,
  onEnsurePersonSources,
  onEnsureAllSources,
  onFilmsLoaded,
  onRefreshArchive,
  onLogout,
}: ArchiveShellProps) {
  const { lang, setLang, t } = useLanguage();
  const {
    site,
    branches: configBranches,
    perspectives,
    treeScopes: configTreeScopes,
    getPerspectives,
    getTreeScopeMeta,
  } = useArchiveConfig();
  const pwa = usePwaInstall();

  const initialTab = getInitialTab(initParams);
  const initialMode = (['fan', 'pedigree', 'descendants'].includes(initParams.get('mode') || '')
    ? initParams.get('mode')
    : 'fan') as TreeViewMode;
  const initialOrientation: TreeOrientation =
    initParams.get('layout') === 'horizontal' ? 'horizontal' : 'vertical';
  const initialFilmParam = initParams.get('film');
  const initialFilmTarget = useMemo<
    { kind: 'person'; personId: string } | { kind: 'branch'; branch: LineageBranch } | null
  >(() => {
    if (!initialFilmParam) return null;
    if (initialFilmParam.startsWith('person:')) {
      return { kind: 'person', personId: initialFilmParam.slice(7) };
    }
    if (initialFilmParam.startsWith('branch:')) {
      return { kind: 'branch', branch: initialFilmParam.slice(7) as LineageBranch };
    }
    return null;
  }, [initialFilmParam]);

  const initialPathPersonId = useMemo<string | null>(() => {
    const m = window.location.pathname.match(/^\/(?:persoon|person)\/([^/?#]+)/i);
    if (!m?.[1]) return null;
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }, []);

  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [placesMounted, setPlacesMounted] = useState(initialTab === 'places');
  const [placeJumpNonce, setPlaceJumpNonce] = useState(0);
  const [treeHighlightPersonId, setTreeHighlightPersonId] = useState<string | null>(null);
  const [lightboxOrigin, setLightboxOrigin] = useState<LightboxOrigin>(null);
  const [archivistMounted, setArchivistMounted] = useState(false);
  const archivistContainer = useRef<HTMLDivElement>(null);
  const [rootId, setRootId] = useState<string>(initialRootId);
  const [treeViewMode, setTreeViewMode] = useState<TreeViewMode>(initialMode);
  const [treeOrientation, setTreeOrientation] = useState<TreeOrientation>(initialOrientation);
  const [maxGenerations, setMaxGenerations] = useState<number>(initialMaxGenerations);
  const [pedigreeGenerations, setPedigreeGenerations] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 3 : 4,
  );
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(
    initialPathPersonId || initParams.get('person')
  );
  const [personFullPageOpen, setPersonFullPageOpen] = useState<boolean>(
    Boolean(initialPathPersonId) || initParams.get('view') === 'page' || initParams.get('full') === '1'
  );
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(
    initParams.get('artifact')
  );
  const [artifactContext, setArtifactContext] = useState<{
    snapshotId: number;
    list: Artifact[];
  } | null>(null);
  const [focusTrigger, setFocusTrigger] = useState<{ personId: string; ts: number } | null>(null);
  const [activeFilm, setActiveFilm] = useState<
    { kind: 'person'; personId: string } | { kind: 'branch'; branch: LineageBranch } | null
  >(initialFilmTarget);
  const [filmMenuOpen, setFilmMenuOpen] = useState(false);
  const [placeDrawerOpen, setPlaceDrawerOpen] = useState<boolean>(
    () => initialTab === 'places' && Boolean(initParams.get('place')?.trim())
  );
  const [pendingPlaceId, setPendingPlaceId] = useState<string | null>(null);
  const [storyReaderOpen, setStoryReaderOpen] = useState(false);
  const [pendingStoryId, setPendingStoryId] = useState<string | null>(null);
  const [storyJumpNonce, setStoryJumpNonce] = useState(0);

  const [zoomPercent, setZoomPercent] = useState<number>(62);
  const [treeZoomCommand, setTreeZoomCommand] = useState<{ factor: number } | null>(null);
  const [rootMenuOpen, setRootMenuOpen] = useState(false);
  const [genMenuOpen, setGenMenuOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(initParams.get('about') === '1');
  const initialAdminParam = initParams.get('admin');
  const [accessOpen, setAccessOpen] = useState(Boolean(initialAdminParam && initialAdminParam !== '0'));
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTabKey>(
    initialAdminParam === 'invites' ||
      initialAdminParam === 'contributions' ||
      initialAdminParam === 'activity'
      ? initialAdminParam
      : 'members'
  );
  const [contributionOpen, setContributionOpen] = useState(false);
  const [pendingContributionsCount, setPendingContributionsCount] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const historyInitializedRef = useRef(false);
  const lastHistoryKeyRef = useRef<string>('');
  const restoringHistoryKeyRef = useRef<string | null>(null);

  const peopleById = useMemo(
    () => new Map(archive.people.map((p) => [p.id, p])),
    [archive.people]
  );
  const artifactsById = useMemo(
    () => new Map(archive.artifacts.map((a) => [a.id, a])),
    [archive.artifacts]
  );
  const sourcesById = useMemo(
    () => new Map(archive.sources.map((s) => [s.id, s])),
    [archive.sources]
  );
  const eventsById = useMemo(
    () => new Map(archive.events.map((e) => [e.id, e])),
    [archive.events]
  );
  const placesById = useMemo(
    () => new Map(archive.places.map((p) => [p.id, p])),
    [archive.places]
  );

  const allowedPersonIds = useMemo(() => new Set(peopleById.keys()), [peopleById]);
  const rootPresets = useMemo(() => {
    const fromConfig = getPerspectives(allowedPersonIds).filter(
      (p) => !viewer || !p.requiredScopes?.length || p.requiredScopes.every((id) => viewer.allowedTrees.includes(id)),
    );
    if (perspectives.length > 0) {
      return fromConfig.map((pr) => ({
        id: pr.id,
        label: pr.labelEn || pr.labelNl,
        labelNl: pr.labelNl,
        labelEn: pr.labelEn,
        subtitle: pr.subtitleEn || pr.subtitleNl,
        subtitleNl: pr.subtitleNl,
        subtitleEn: pr.subtitleEn,
        personId: pr.personId,
        mode: pr.mode,
      }));
    }
    return archive.meta.rootPresets.filter((p) => allowedPersonIds.has(p.personId));
  }, [getPerspectives, perspectives, allowedPersonIds, archive.meta.rootPresets, viewer]);

  const resolvedTreeScopesMeta = useMemo<TreeScopeInfo[]>(() => {
    if (configTreeScopes.length > 0) {
      return configTreeScopes.map((s) => ({
        id: s.id,
        label: pickLang(lang, s.labelNl, s.labelEn, s.id),
        shortLabel: pickLang(lang, s.shortLabelNl, s.shortLabelEn, s.labelNl || s.id),
        description: pickLang(lang, s.descriptionNl, s.descriptionEn, ''),
      }));
    }
    return viewer?.treeScopesMeta || [];
  }, [configTreeScopes, lang, viewer?.treeScopesMeta]);

  // Quietly load unread pending contribution count for administrators
  const refreshPendingContributions = useCallback(async () => {
    if (viewer?.role !== 'admin') return;
    try {
      const res = await fetchArchive('/api/admin/contributions?status=pending');
      if (!res.ok) return;
      const json = (await res.json()) as { pendingCount?: number };
      if (typeof json.pendingCount === 'number') {
        setPendingContributionsCount(json.pendingCount);
      }
    } catch {
      // ignore non-fatal badge fetch errors
    }
  }, [viewer?.role, fetchArchive]);

  useEffect(() => {
    refreshPendingContributions();
  }, [refreshPendingContributions]);

  // Global Cmd+K / Ctrl+K shortcut for search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => {
          const next = !v;
          if (next) trackEvent('search', { targetType: 'modal', targetLabel: 'command_search' });
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const selectedPerson = selectedPersonId ? peopleById.get(selectedPersonId) || null : null;
  // Keep the filtered order but use hydrated rows and discard lists from older scopes.
  const artifactContextList = useMemo(() => artifactContext?.snapshotId === archive.snapshotId
    ? artifactContext.list.map(a => artifactsById.get(a.id) ?? a)
    : null, [artifactContext, archive.snapshotId, artifactsById]);

  // Scans opened from the source register may exist only in the context list, not in the archive itself.
  const activeArtifact = activeArtifactId
    ? artifactsById.get(activeArtifactId) ||
      artifactContextList?.find((a) => a.id === activeArtifactId) ||
      null
    : null;

  // Close open header/toolbar dropdowns on outside pointerdown or Escape
  useEffect(() => {
    if (!rootMenuOpen && !filmMenuOpen && !profileMenuOpen && !genMenuOpen && !viewMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const inside = target?.closest('[data-dropdown-root]')?.getAttribute('data-dropdown-root');
      if (inside !== 'root') setRootMenuOpen(false);
      if (inside !== 'film') setFilmMenuOpen(false);
      if (inside !== 'profile') setProfileMenuOpen(false);
      if (inside !== 'gen') setGenMenuOpen(false);
      if (inside !== 'view') setViewMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setRootMenuOpen(false);
      setFilmMenuOpen(false);
      setProfileMenuOpen(false);
      setGenMenuOpen(false);
      setViewMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [rootMenuOpen, filmMenuOpen, profileMenuOpen, genMenuOpen, viewMenuOpen]);

  // Dismiss any open header/toolbar dropdown whenever the active tab changes + track tab_view
  useEffect(() => {
    setFilmMenuOpen(false);
    setRootMenuOpen(false);
    setProfileMenuOpen(false);
    setGenMenuOpen(false);
    setViewMenuOpen(false);
    if (activeTab !== 'places') setPlaceDrawerOpen(false);
    trackEvent('tab_view', { targetType: 'tab', targetId: activeTab, targetLabel: activeTab });
  }, [activeTab]);

  // Track person views when the selected person changes
  const lastTrackedPersonRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedPerson) {
      lastTrackedPersonRef.current = null;
      return;
    }
    if (lastTrackedPersonRef.current === selectedPerson.id) return;
    lastTrackedPersonRef.current = selectedPerson.id;
    trackEvent('person_view', {
      targetType: 'person',
      targetId: selectedPerson.id,
      targetLabel: selectedPerson.displayName,
      metadata: { view: personFullPageOpen ? 'full_page' : 'drawer', branch: selectedPerson.branch },
    });
  }, [selectedPerson, personFullPageOpen]);

  // PersonDrawer and the Place Detail Sheet share the same right-hand slot (430px wide, 16px inset)
  const rightDrawerOpen =
    (Boolean(selectedPerson) && !personFullPageOpen) || (activeTab === 'places' && placeDrawerOpen);

  const clearTreeHighlight = useCallback(() => {
    setTreeHighlightPersonId(null);
    setFocusTrigger(null);
  }, []);

  const navigateToTab = useCallback(
    (nextTab: TabKey) => {
      setActiveTab(nextTab);
      if (nextTab === 'places') setPlacesMounted(true);
      if (nextTab !== 'stories') setStoryReaderOpen(false);
      setArchivistMounted(false);
      clearTreeHighlight();
      setSelectedPersonId(null);
      setPersonFullPageOpen(false);
      setActiveArtifactId(null);
      setArtifactContext(null);
      setLightboxOrigin(null);
      setTreeZoomCommand(null);
      setRootMenuOpen(false);
      setGenMenuOpen(false);
      setViewMenuOpen(false);
      setFilmMenuOpen(false);
      setProfileMenuOpen(false);
      setSearchOpen(false);
    },
    [clearTreeHighlight],
  );

  const closeLightbox = useCallback(() => {
    // Never launch a new conversation on close. A closed widget can stay mounted.
    const transition = resolveLightboxCloseTransition(lightboxOrigin, archivistMounted);
    if (transition === 'return-to-view' && archivistContainer.current?.querySelector('[role="dialog"]')) {
      setArchivistMounted(false);
    }
    setActiveArtifactId(null);
    setArtifactContext(null);
    setLightboxOrigin(null);
  }, [lightboxOrigin, archivistMounted]);

  // Restore view/person/fullpage/artifact cleanly on browser Back / Forward (popstate)
  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      const st = e.state as Partial<AppHistoryState> | null;
      let nextTab: TabKey = 'tree';
      let nextPersonId: string | null = null;
      let nextFullPage = false;
      let nextArtifactId: string | null = null;

      if (st && st.__stamboom) {
        nextTab = VALID_TABS.includes(st.activeTab as TabKey) ? (st.activeTab as TabKey) : 'tree';
        nextPersonId = typeof st.selectedPersonId === 'string' ? st.selectedPersonId : null;
        nextFullPage = Boolean(st.personFullPageOpen && nextPersonId);
        nextArtifactId = typeof st.activeArtifactId === 'string' ? st.activeArtifactId : null;
      } else {
        const params = new URLSearchParams(window.location.search);
        const tabParam = params.get('tab') || '';
        nextTab = (VALID_TABS.includes(tabParam as TabKey) ? tabParam : 'tree') as TabKey;
        const pathMatch = window.location.pathname.match(/^\/(?:persoon|person)\/([^/?#]+)/i);
        if (pathMatch?.[1]) {
          try {
            nextPersonId = decodeURIComponent(pathMatch[1]);
          } catch {
            nextPersonId = pathMatch[1];
          }
        } else {
          nextPersonId = params.get('person');
        }
        nextFullPage =
          Boolean(nextPersonId) &&
          (Boolean(pathMatch?.[1]) || params.get('view') === 'page' || params.get('full') === '1');
        nextArtifactId = params.get('artifact');
      }

      const restoredKey = JSON.stringify([nextTab, nextPersonId, nextFullPage, nextArtifactId]);
      restoringHistoryKeyRef.current = restoredKey;
      lastHistoryKeyRef.current = restoredKey;
      if (nextTab !== activeTab) navigateToTab(nextTab);
      else clearTreeHighlight();
      if (!nextArtifactId && activeArtifactId) closeLightbox();
      setSelectedPersonId(nextPersonId);
      setPersonFullPageOpen(nextFullPage);
      setActiveArtifactId(nextArtifactId);
      if (!nextArtifactId) setArtifactContext(null);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [activeTab, activeArtifactId, closeLightbox, navigateToTab, clearTreeHighlight]);

  // Synchronize URL, tab title, and real browser history (pushState) across tabs, people, full page & artifacts
  useEffect(() => {
    const baseTitle =
      pickLang(lang, site.titleNl, site.titleEn, archive.meta?.title || 'Stamboom') || 'Stamboom';
    document.title = selectedPerson ? `${selectedPerson.displayName} — ${baseTitle}` : baseTitle;

    const resolvedPersonId = selectedPerson ? selectedPerson.id : null;
    const resolvedFullPage = Boolean(selectedPerson && personFullPageOpen);
    const resolvedArtifactId = activeArtifact ? activeArtifact.id : null;
    const nextState: AppHistoryState = {
      __stamboom: true,
      activeTab,
      selectedPersonId: resolvedPersonId,
      personFullPageOpen: resolvedFullPage,
      activeArtifactId: resolvedArtifactId,
    };
    const stateKey = JSON.stringify([
      nextState.activeTab,
      nextState.selectedPersonId,
      nextState.personFullPageOpen,
      nextState.activeArtifactId,
    ]);

    if (restoringHistoryKeyRef.current !== null && restoringHistoryKeyRef.current === stateKey) {
      restoringHistoryKeyRef.current = null;
      lastHistoryKeyRef.current = stateKey;
      return;
    }

    const currentParams = new URLSearchParams(window.location.search);
    const targetUrl = buildAppUrl(
      nextState,
      currentParams.get('lang'),
      !historyInitializedRef.current ? currentParams.get('story') : null,
      !historyInitializedRef.current ? currentParams.get('place') : null
    );

    if (!historyInitializedRef.current) {
      historyInitializedRef.current = true;
      lastHistoryKeyRef.current = stateKey;
      window.history.replaceState(nextState, '', targetUrl);
      return;
    }

    if (stateKey !== lastHistoryKeyRef.current) {
      restoringHistoryKeyRef.current = null;
      lastHistoryKeyRef.current = stateKey;
      window.history.pushState(nextState, '', targetUrl);
    }
  }, [archive, site.titleNl, site.titleEn, lang, activeTab, selectedPerson, personFullPageOpen, activeArtifact]);

  const handleSelectPerson = useCallback(
    (id: string) => {
      clearTreeHighlight();
      setSelectedPersonId(id);
    },
    [clearTreeHighlight],
  );

  // `list` is the filtered set the artifact was opened from, so the lightbox steps through that set.
  const handleOpenArtifact = useCallback(
    (origin: NonNullable<LightboxOrigin>, id: string, list?: Artifact[]) => {
      setLightboxOrigin(origin);
      setActiveArtifactId(id);
      setArtifactContext(list?.length ? { snapshotId: archive.snapshotId, list } : null);
      const art = artifactsById.get(id) || list?.find((a) => a.id === id);
      trackEvent('artifact_view', {
        targetType: 'artifact',
        targetId: id,
        targetLabel: art ? pickLang(lang, art.titleNl, art.titleEn, art.title) : id,
      });
    },
    [archive.snapshotId, artifactsById, lang],
  );

  const handleShowInTree = useCallback(
    (id: string) => {
      const plan = planShowInTreeNavigation({
        targetId: id,
        rootId,
        viewMode: treeViewMode,
        maxGenerations,
        pedigreeGenerations,
        peopleById,
      });
      navigateToTab('tree');
      setRootId(plan.rootId);
      setTreeViewMode(plan.viewMode);
      setMaxGenerations(plan.maxGenerations);
      setPedigreeGenerations(plan.pedigreeGenerations);
      if (window.innerWidth < 768) setTreeHighlightPersonId(id);
      else setSelectedPersonId(id);
      setFocusTrigger({ personId: id, ts: Date.now() });
    },
    [rootId, treeViewMode, maxGenerations, pedigreeGenerations, peopleById, navigateToTab],
  );

  const handleSetAsRoot = useCallback(
    (id: string) => {
      navigateToTab('tree');
      setRootId(id);
      setSelectedPersonId(id);
    },
    [navigateToTab],
  );

  const handlePresetPick = (presetId: string) => {
    const preset = rootPresets.find((p) => p.id === presetId);
    if (!preset) return;
    setRootId(preset.personId);
    setTreeViewMode((cur) => (preset.mode === 'descendants' ? 'descendants' : cur === 'descendants' ? 'fan' : cur));
    navigateToTab('tree');
  };

  const handlePlayPersonFilm = useCallback(
    (personId: string) => {
      setFilmMenuOpen(false);
      setActiveFilm({ kind: 'person', personId });
      const p = peopleById.get(personId);
      trackEvent('film_play', {
        targetType: 'person_film',
        targetId: personId,
        targetLabel: p?.displayName || personId,
      });
    },
    [peopleById],
  );

  const handlePlayBranchFilm = useCallback((branch: LineageBranch) => {
    setFilmMenuOpen(false);
    setActiveFilm({ kind: 'branch', branch });
    trackEvent('film_play', {
      targetType: 'branch_film',
      targetId: branch,
      targetLabel: branch,
    });
  }, []);

  const availableBranchFilms = useMemo(() => {
    const presentBranches = new Set(archive.people.map((p) => p.branch));
    return getBranchFilmCatalog(configBranches).filter((b) => presentBranches.has(b.branch));
  }, [archive.people, configBranches]);

  useEffect(() => {
    if (selectedPerson?.id && archive.deferred?.sources) onEnsurePersonSources(selectedPerson.id);
  }, [selectedPerson?.id, personFullPageOpen, archive.deferred?.sources, onEnsurePersonSources]);

  useEffect(() => {
    if (archivistMounted && archive.deferred?.sources) onEnsureAllSources();
  }, [archivistMounted, archive.deferred?.sources, onEnsureAllSources]);

  // Warm the Places chunk + optional vector style only after full core is interactive.
  useEffect(() => {
    if (archive.deferred?.fullCore) return;
    let idle: number | undefined;
    const warm = () => {
      if (canPrefetch()) void loadPlacesView().catch(() => {});
    };
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idle = window.requestIdleCallback(warm, { timeout: 1000 });
      } else {
        warm();
      }
    }, 1500);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, [archive.deferred?.fullCore]);

  // Idle downloads are restricted to these two small chunks on confirmed 4g.
  useEffect(() => {
    if (!canPrefetch(true)) return;
    let cancelled = false;
    const prefetch = async () => {
      if (cancelled || !canPrefetch(true)) return;
      await loadCommandSearch().catch(() => {});
      if (!cancelled && canPrefetch(true)) void loadTimelineView().catch(() => {});
    };
    const idle = typeof window.requestIdleCallback === 'function';
    const id = idle
      ? window.requestIdleCallback(prefetch, { timeout: 3000 })
      : window.setTimeout(prefetch, 1800);
    return () => {
      cancelled = true;
      if (idle) window.cancelIdleCallback?.(id);
      else window.clearTimeout(id);
    };
  }, []);

  const hoverTimer = useRef<number | null>(null);
  const cancelHoverPrefetch = useCallback(() => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }, []);
  useEffect(() => cancelHoverPrefetch, [cancelHoverPrefetch]);

  function intentProps(loader?: () => Promise<unknown>) {
    if (!loader) return {};
    const prefetch = () => {
      cancelHoverPrefetch();
      if (canPrefetch()) void loader().catch(() => {});
    };
    return {
      onMouseEnter: () => {
        cancelHoverPrefetch();
        if (canPrefetch()) hoverTimer.current = window.setTimeout(prefetch, 100);
      },
      onMouseLeave: cancelHoverPrefetch,
      onFocus: prefetch,
      onPointerDown: prefetch,
    };
  }

  const tabLoaders: Partial<Record<TabKey, () => Promise<unknown>>> = {
    stories: loadStoriesView,
    artifacts: loadArtifactsView,
    timeline: loadTimelineView,
    places: loadPlacesView,
  };

  const hasValidActiveFilm = useMemo(() => {
    if (!archive || !activeFilm) return false;
    if (activeFilm.kind === 'person') return peopleById.has(activeFilm.personId);
    return availableBranchFilms.some((film) => film.branch === activeFilm.branch);
  }, [archive, activeFilm, peopleById, availableBranchFilms]);

  // Resolve the deferred bundle through the same session guard before mounting the player.
  const needsFilms = hasValidActiveFilm && !!archive.deferred?.films;
  const [filmLoadFailed, setFilmLoadFailed] = useState(false);
  useEffect(() => {
    if (!needsFilms || filmLoadFailed) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function loadFilms() {
      try {
        const response = await fetchArchive('/api/archive/films', { signal });
        if (!response.ok) throw new Error('Film request failed');
        const bundle: FilmPayloadBundle = await response.json();
        if (!bundle.curatedFilms || !bundle.filmAudioManifest) throw new Error('Incomplete film data');
        if (!signal.aborted) onFilmsLoaded(bundle);
      } catch {
        if (!signal.aborted) setFilmLoadFailed(true);
      }
    }
    void loadFilms();
    return () => controller.abort();
  }, [needsFilms, filmLoadFailed, fetchArchive, onFilmsLoaded]);

  const stepZoom = (delta: number) => {
    setTreeZoomCommand({ factor: delta > 0 ? 1.3 : 1 / 1.3 });
  };

  const isPedigree = treeViewMode === 'pedigree';
  const swUpdateReady = React.useSyncExternalStore(subscribeSwUpdate, getSwUpdateReady, getSwUpdateReady);
  const reloadBusy = Boolean(
    hasValidActiveFilm ||
      activeArtifact ||
      searchOpen ||
      aboutOpen ||
      accessOpen ||
      contributionOpen ||
      selectedPerson ||
      personFullPageOpen ||
      storyReaderOpen ||
      placeDrawerOpen,
  );
  React.useLayoutEffect(() => {
    setAppReloadBusy(reloadBusy);
    return () => setAppReloadBusy(false);
  }, [reloadBusy]);

  const shownGenerations = isPedigree ? pedigreeGenerations : maxGenerations;
  const currentRootPerson = peopleById.get(rootId);
  const scopeLabelById = new Map(
    resolvedTreeScopesMeta.map((s) => [s.id, s.shortLabel]),
  );
  const shortTreeLabel =
    pickLang(lang, site.shortTitleNl, site.shortTitleEn, t('Stamboom', 'Family Tree')) ||
    t('Stamboom', 'Family Tree');

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#F9F8F4] text-[#1C1A17]">
      {/* TOP-LEFT FLOATING PILL: Dynamic site short title v */}
      <div className="fixed top-3 left-3 z-30 flex items-center gap-1.5 sm:top-4 sm:left-4 sm:gap-2">
        <div className="relative" data-dropdown-root="root">
          <button
            onClick={() => {
              setRootMenuOpen((v) => !v);
              setFilmMenuOpen(false);
              setGenMenuOpen(false);
              setViewMenuOpen(false);
              setProfileMenuOpen(false);
            }}
            aria-expanded={rootMenuOpen}
            className="pill-shadow inline-flex min-h-10 items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-[12px] whitespace-nowrap backdrop-blur-md transition hover:bg-white sm:px-4 sm:py-2"
          >
            <span className="max-w-[calc(100vw-290px)] truncate font-medium text-[#1C1A17] sm:max-w-56">
              {shortTreeLabel}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#7B756A]" />
          </button>

          {rootMenuOpen && (
            <div className="pill-shadow absolute top-12 left-0 max-h-[min(60vh,calc(100dvh-178px))] w-72 overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl bg-white py-2 sm:max-h-[calc(100dvh-6rem)]">
              <div className="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                {t('Wissel van perspectief', 'Switch perspective')}
              </div>
              {rootPresets.map((preset) => {
                const active = preset.personId === rootId;
                return (
                  <button
                    key={preset.id}
                    onClick={() => handlePresetPick(preset.id)}
                    className={`flex w-full flex-col px-4 py-2 text-left transition ${
                      active ? 'bg-[#F4F2EC]' : 'hover:bg-[#FAF9F5]'
                    }`}
                  >
                    <span className="text-[12px] font-medium text-[#1C1A17]">
                      {pickLang(lang, preset.labelNl, preset.labelEn, preset.label)}
                    </span>
                    <span className="text-[11px] text-[#7B756A]">
                      {pickLang(lang, preset.subtitleNl, preset.subtitleEn, preset.subtitle)}
                    </span>
                  </button>
                );
              })}
              {currentRootPerson && (
                <div className="mt-1 border-t border-[#ECE8DF] px-4 pt-2 pb-1 text-[11px] text-[#8C867B]">
                  {t('Huidige persoon:', 'Current root:')}{' '}
                  <strong className="text-[#4C4840]">{currentRootPerson.displayName}</strong>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Branch Motion-Design Documentary Films Dropdown */}
        {availableBranchFilms.length > 0 && (
          <div className="relative" data-dropdown-root="film">
            <button
              onClick={() => {
                setFilmMenuOpen((v) => !v);
                setRootMenuOpen(false);
                setGenMenuOpen(false);
                setViewMenuOpen(false);
                setProfileMenuOpen(false);
              }}
              aria-expanded={filmMenuOpen}
              className="pill-shadow inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#265D5A] px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-white backdrop-blur-md transition hover:bg-[#1E4C49] sm:px-3.5 sm:py-2"
              aria-label={t('Bekijk takfilms', 'Watch branch films')}
            >
              <Film className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{t('Takfilms', 'Films')}</span>
              <ChevronDown className="h-3 w-3 opacity-80" />
            </button>

            {filmMenuOpen && (
              <div className="pill-shadow absolute top-12 left-0 w-[min(340px,calc(100vw-24px))] overflow-hidden rounded-2xl bg-white py-2">
                <div className="px-4 py-1.5 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                  {t('Korte documentaires per familietak', 'Documentary films by family branch')}
                </div>
                <div className="max-h-[65vh] overflow-y-auto">
                  {availableBranchFilms.map((bf) => (
                    <button
                      key={bf.branch}
                      onClick={() => handlePlayBranchFilm(bf.branch)}
                      className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition hover:bg-[#FAF9F5]"
                    >
                      <span
                        className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                        style={{ backgroundColor: bf.tintHex, color: bf.accentHex }}
                      >
                        <Play className="ml-0.5 h-3 w-3 fill-current" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] font-semibold text-[#1C1A17]">
                            {lang === 'nl' ? bf.titleNl : bf.titleEn}
                          </span>
                          <span className="shrink-0 text-[11px] font-medium text-[#8C867B]">
                            {bf.eraLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#6B665D]">
                          {lang === 'nl' ? bf.subtitleNl : bf.subtitleEn}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* TOP-RIGHT FLOATING CONTROLS: NL|EN Toggle, Search, About (+), and Profile & Admin Pill */}
      {/* With a right-hand drawer open it moves clear of the drawer in compact form; between sm and lg there is
          no room left of the drawer, so it steps aside. Two views have a pill of their own in that top row:
          the pedigree's side-branch toggle (bar takes the row below until xl) and the archive switcher in the
          center (bar sits left of it until there is room between the switcher and the drawer). */}
      <div
        className={`fixed top-3 right-3 z-30 flex items-center gap-1.5 transition-[right] duration-200 sm:top-4 sm:gap-2 ${
          rightDrawerOpen
            ? `sm:right-4 sm:max-lg:invisible lg:right-[462px] ${
                activeTab === 'artifacts'
                  ? 'xl:max-[87.5rem]:invisible min-[87.5rem]:max-[110rem]:right-[calc(50vw+172px)]'
                  : activeTab === 'tree' && treeViewMode !== 'fan'
                  ? 'lg:max-xl:top-[62px]'
                  : ''
              }`
            : 'sm:right-4'
        }`}
      >
        {/* Instant NL | EN Language Switcher (single toggle below md, segmented pill from md up) */}
        <button
          onClick={() => setLang(lang === 'nl' ? 'en' : 'nl')}
          aria-label={t('Taal: Nederlands. Wissel naar Engels', 'Language: English. Switch to Dutch')}
          className="pill-shadow inline-flex h-10 min-w-10 items-center justify-center rounded-full bg-white/95 px-2.5 text-[12px] font-semibold text-[#1C1A17] backdrop-blur-md transition hover:bg-white md:hidden"
        >
          {lang === 'nl' ? 'NL' : 'EN'}
        </button>
        <div
          role="group"
          aria-label={t('Taalkeuze', 'Language')}
          className="pill-shadow hidden items-center rounded-full bg-white/95 p-0.5 text-[12px] font-semibold backdrop-blur-md md:inline-flex"
        >
          <button
            onClick={() => setLang('nl')}
            aria-pressed={lang === 'nl'}
            className={`min-h-10 min-w-10 rounded-full px-2.5 py-1.5 transition ${
              lang === 'nl' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            NL
          </button>
          <button
            onClick={() => setLang('en')}
            aria-pressed={lang === 'en'}
            className={`min-h-10 min-w-10 rounded-full px-2.5 py-1.5 transition ${
              lang === 'en' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            EN
          </button>
        </div>

        <button
          onClick={() => {
            setSearchOpen(true);
            trackEvent('search', { targetType: 'modal', targetLabel: 'command_search' });
          }}
          {...intentProps(loadCommandSearch)}
          aria-label={t('Zoeken', 'Search')}
          className={`pill-shadow inline-flex h-10 w-10 items-center justify-center gap-2.5 rounded-full bg-white/95 text-[12px] text-[#5C5850] backdrop-blur-md transition hover:bg-white hover:text-[#1C1A17] ${
            rightDrawerOpen ? '' : 'lg:w-auto lg:min-w-[108px] lg:px-3.5 min-[85rem]:min-w-[136px]'
          }`}
        >
          <Search className="h-3.5 w-3.5" />
          {!rightDrawerOpen && (
            <>
              <span className="hidden lg:inline">{t('Zoeken', 'Search')}</span>
              <kbd className="hidden rounded bg-[#F2F0E9] px-1.5 py-0.5 font-sans text-[11px] text-[#6B665D] min-[85rem]:inline">
                ⌘K
              </kbd>
            </>
          )}
        </button>

        {/* Direct Family Contribution Button (all authenticated users) */}
        {viewer && (
          <button
            onClick={() => setContributionOpen(true)}
            title={t('Correctie, verhaal of foto bijdragen', 'Share a correction, story, or photo')}
            aria-label={t('Bijdragen', 'Contribute')}
            className={`pill-shadow hidden h-10 items-center justify-center gap-1.5 rounded-full bg-white/95 text-[12px] font-medium text-[#265D5A] backdrop-blur-md transition hover:bg-white hover:text-[#1B4744] md:inline-flex ${
              rightDrawerOpen ? 'w-10' : 'w-10 xl:w-auto xl:min-w-[112px] xl:px-3'
            }`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
            {!rightDrawerOpen && <span className="hidden xl:inline">{t('Bijdragen', 'Contribute')}</span>}
          </button>
        )}

        {/* Below md this lives in the profile menu; it stays visible when there is no profile pill */}
        <button
          onClick={() => setAboutOpen(true)}
          className={`pill-shadow h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#5C5850] backdrop-blur-md transition hover:bg-white hover:text-[#1C1A17] ${
            viewer ? 'hidden md:flex' : 'flex'
          }`}
          title={t('Over deze stamboom, validatie & bronnen', 'About this archive, validation & sources')}
          aria-label={t('Over stamboom', 'About archive')}
        >
          <Plus className="h-4 w-4" />
        </button>

        {/* Account Pill (Google Avatar + Name + Email + Admin Rights Menu) */}
        {viewer && (
          <div className="relative" data-dropdown-root="profile">
            <button
              onClick={() => {
                setProfileMenuOpen((v) => !v);
                setRootMenuOpen(false);
                setFilmMenuOpen(false);
                setGenMenuOpen(false);
                setViewMenuOpen(false);
              }}
              className={`pill-shadow relative flex min-h-10 items-center gap-1.5 rounded-full bg-[#F3F2EE]/95 py-1 pr-2 pl-1.5 text-left text-[12px] backdrop-blur-md transition hover:bg-white ${
                rightDrawerOpen ? 'sm:pr-2.5' : 'sm:pr-2.5 lg:gap-2.5 lg:pr-3.5'
              }`}
              aria-label="Account & rechten"
            >
              {viewer.role === 'admin' && pendingContributionsCount > 0 && (
                <span
                  title={t(
                    `${pendingContributionsCount} openstaande bijdragen`,
                    `${pendingContributionsCount} pending contributions`,
                  )}
                  className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-[#B5543A] px-1 text-[11px] font-bold text-white ring-2 ring-[#F9F8F4]"
                >
                  {pendingContributionsCount}
                </span>
              )}
              {viewer.avatarUrl ? (
                <img
                  src={viewer.avatarUrl}
                  alt={viewer.name}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="h-7 w-7 rounded-full border border-[#DFDAD0] object-cover"
                />
              ) : (
                <div className="flex h-7 w-7 items-center justify-center rounded-full border border-[#DFDAD0] bg-white text-[12px] font-semibold text-[#3D3A34]">
                  {getUserInitials(viewer.name, viewer.email)}
                </div>
              )}
              <div className={`hidden leading-tight ${rightDrawerOpen ? '' : 'lg:block'}`}>
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1C1A17]">
                  <span className="max-w-[145px] truncate">{viewer.name}</span>
                  {viewer.role === 'admin' && (
                    <Shield className="h-3 w-3 shrink-0 text-[#2E6254]" aria-label="Beheerder" />
                  )}
                </div>
                <div className="max-w-[175px] truncate text-[11px] text-[#6B665D]">
                  {viewer.email}
                </div>
              </div>
              <ChevronDown className="h-3 w-3 text-[#8C867B]" />
            </button>

            {profileMenuOpen && (
              <div className="pill-shadow absolute top-12 right-0 w-72 overflow-hidden rounded-2xl bg-white py-2">
                <div className="border-b border-[#F0ECE3] px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#1C1A17]">{viewer.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        viewer.role === 'admin'
                          ? 'bg-[#1C1A17] text-[#FAF9F5]'
                          : 'bg-[#F2F0E9] text-[#5C5850]'
                      }`}
                    >
                      {viewer.role === 'admin' ? t('Beheerder', 'Admin') : viewer.relation || t('Familie', 'Family')}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[#6B665D]">{viewer.email}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {viewer.allowedTrees.map((sc) => (
                      <span
                        key={sc}
                        className="rounded-full bg-[#EFF7F4] px-2 py-0.5 text-[11px] font-medium text-[#245748]"
                      >
                        {scopeLabelById.get(sc) || getTreeScopeMeta(sc, lang).shortLabel || sc}
                      </span>
                    ))}
                  </div>
                </div>

                {viewer.role === 'admin' && (
                  <button
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setAdminInitialTab(pendingContributionsCount > 0 ? 'contributions' : 'members');
                      setAccessOpen(true);
                    }}
                    className="flex w-full items-center justify-between gap-2.5 px-4 py-2.5 text-left text-[12px] font-medium text-[#1C1A17] transition hover:bg-[#FAF9F5]"
                  >
                    <span className="flex items-center gap-2.5">
                      <Shield className="h-3.5 w-3.5 text-[#2E6254]" />
                      {t('Rechten & familie beheren', 'Manage access & family')}
                    </span>
                    {pendingContributionsCount > 0 && (
                      <span className="rounded-full bg-[#B5543A] px-1.5 py-0.2 text-[11px] font-semibold text-white">
                        {pendingContributionsCount}
                      </span>
                    )}
                  </button>
                )}

                <button
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setContributionOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[12px] font-medium text-[#265D5A] transition hover:bg-[#FAF9F5]"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  {t('Correctie, verhaal of foto bijdragen', 'Share a correction, story, or photo')}
                </button>

                {(pwa.canInstallNative || (pwa.isIos && !pwa.isStandalone) || pwa.showMenuAction) && (
                  <button
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void pwa.triggerInstallOrGuide();
                    }}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[12px] font-medium text-[#1B433B] transition hover:bg-[#FAF9F5]"
                  >
                    <Smartphone className="h-3.5 w-3.5 text-[#265D5A]" />
                    {t('App installeren', 'Install app')}
                  </button>
                )}

                <button
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setAboutOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[12px] text-[#6B665D] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17]"
                >
                  <Info className="h-3.5 w-3.5" />
                  {t('Over deze stamboom & validatie', 'About this archive & validation')}
                </button>

                <button
                  onClick={onLogout}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[12px] text-[#6B665D] transition hover:bg-[#FAF9F5] hover:text-[#1C1A17]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {t('Uitloggen', 'Sign out')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ACTIVE VIEWPORT */}
      <main className="h-full w-full">
        {activeTab === 'tree' && (
          <FanChartView
            rootId={rootId}
            peopleById={peopleById}
            sourcesById={sourcesById}
            artifactsById={artifactsById}
            maxGenerations={shownGenerations}
            viewMode={treeViewMode}
            orientation={treeOrientation}
            selectedPersonId={selectedPersonId}
            highlightedPersonId={treeHighlightPersonId}
            rightDrawerOpen={rightDrawerOpen}
            onBackgroundClick={clearTreeHighlight}
            onSelectPerson={handleSelectPerson}
            onPlayPersonFilm={handlePlayPersonFilm}
            onViewFrom={(id) => {
              clearTreeHighlight();
              setRootId(id);
            }}
            onZoomChange={setZoomPercent}
            zoomCommand={treeZoomCommand}
            focusTrigger={focusTrigger}
          />
        )}

        {activeTab === 'stories' && (
          <Suspense fallback={<ViewLoadingFallback label={t('Verhalen laden…', 'Loading stories…')} />}>
            <StoriesView
              key={storyJumpNonce}
              stories={archive.stories}
              onEnsureStoryLoaded={ensureStoryBodyLoaded}
              prefetchStory={prefetchStory}
              places={archive.places}
              peopleById={peopleById}
              artifactsById={artifactsById}
              onSelectPerson={handleSelectPerson}
              onOpenArtifact={(id, list) => handleOpenArtifact('stories', id, list)}
              initialStoryId={pendingStoryId ?? initParams.get('story')}
              selectedPersonId={selectedPersonId}
              onReaderOpenChange={(open) => {
                setStoryReaderOpen(open);
                if (!open) setPendingStoryId(null);
                if (open) {
                  const storyParam =
                    pendingStoryId || new URLSearchParams(window.location.search).get('story') || '';
                  const matched = storyParam
                    ? archive.stories.find((s) => s.id === storyParam)
                    : undefined;
                  trackEvent('story_view', {
                    targetType: 'story',
                    targetId: matched?.id || storyParam || 'story_reader',
                    targetLabel: matched
                      ? pickLang(lang, matched.titleNl, matched.titleEn, matched.title)
                      : storyParam || 'Story opened',
                  });
                }
              }}
            />
          </Suspense>
        )}

        {activeTab === 'artifacts' && (
          <Suspense fallback={<ViewLoadingFallback label={t('Archiefstukken laden…', 'Loading artifacts…')} />}>
            <ArtifactsView
              artifacts={archive.artifacts}
              onEnsureArtifactText={ensureArtifactTextLoaded}
              pdfDossiers={archive.pdfDossiers}
              sources={archive.sources}
              totalSources={archive.meta.stats.totalSources}
              sourceStatus={sourceStatus}
              onEnsureAllSources={onEnsureAllSources}
              peopleById={peopleById}
              onOpenArtifact={(id, list) => handleOpenArtifact('artifacts', id, list)}
              onSelectPerson={handleSelectPerson}
              zoomPercent={100}
            />
          </Suspense>
        )}

        {activeTab === 'timeline' && (
          <Suspense fallback={<ViewLoadingFallback label={t('Tijdlijn laden…', 'Loading timeline…')} />}>
            <TimelineView
              stories={archive.stories}
              onEnsureStoryLoaded={ensureStoryBodyLoaded}
              prefetchStory={prefetchStory}
              allEvents={archive.events}
              places={archive.places}
              peopleById={peopleById}
              artifactsById={artifactsById}
              onSelectPerson={handleSelectPerson}
              onOpenArtifact={(id) => handleOpenArtifact('timeline', id)}
              rightDrawerOpen={rightDrawerOpen}
            />
          </Suspense>
        )}

        {placesMounted && (
          <div className={activeTab === 'places' ? 'h-full w-full' : 'hidden'}>
            <Suspense fallback={<MapPreview />}>
              <PlacesView
                isActive={activeTab === 'places'}
                placesById={placesById}
                placeJumpNonce={placeJumpNonce}
                preview={<MapPreview />}
                initialPlaceId={pendingPlaceId}
                places={archive.places}
                peopleById={peopleById}
                eventsById={eventsById}
                artifactsById={artifactsById}
                stories={archive.stories}
                onEnsureStoryLoaded={ensureStoryBodyLoaded}
                prefetchStory={prefetchStory}
                rootId={rootId}
                onSelectPerson={handleSelectPerson}
                onDismissPerson={() => setSelectedPersonId(null)}
                onOpenArtifact={(id) => handleOpenArtifact('place', id)}
                onPlaceSelectionChange={(open) => {
                  setPlaceDrawerOpen(open);
                  if (!open) setPendingPlaceId(null);
                  if (open) {
                    trackEvent('place_view', { targetType: 'place', targetLabel: 'place_detail' });
                  }
                }}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'summary' && (
          <Suspense fallback={<ViewLoadingFallback label={t('Kroniek laden…', 'Loading chronicle…')} />}>
            <SummaryView
              dataset={archive}
              artifactsById={artifactsById}
              onOpenArtifact={(id) => handleOpenArtifact('chronicle', id)}
            />
          </Suspense>
        )}
      </main>

      {/* BOTTOM-LEFT 6-TAB NAV PILL: Tree | Stories | Artifacts | Timeline | Places | Summary */}
      <nav
        aria-label="Primary views"
        className="fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-20 -translate-x-1/2 sm:bottom-5 sm:left-5 sm:translate-x-0"
      >
        <div className="pill-shadow flex w-max max-w-[calc(100vw-16px)] items-center rounded-full bg-white/95 p-1 backdrop-blur-md">
          <TabFeedback activeTab={activeTab} onNavigate={navigateToTab}>
            {(navTab, switchTab) =>
              ([
                ['tree', t('Stamboom', 'Tree'), 'min-[85rem]:min-w-[92px]'],
                ['stories', t('Verhalen', 'Stories'), 'min-[85rem]:min-w-[100px]'],
                ['artifacts', t('Archiefstukken', 'Artifacts'), 'min-[85rem]:min-w-[118px]'],
                ['timeline', t('Tijdlijn', 'Timeline'), 'min-[85rem]:min-w-[80px]'],
                ['places', t('Kaart', 'Places'), 'min-[85rem]:min-w-[68px]'],
                ['summary', t('Kroniek', 'Summary'), 'min-[85rem]:min-w-[84px]'],
              ] as [TabKey, string, string][]).map(([key, label, minWidth]) => (
                <button
                  key={key}
                  {...intentProps(tabLoaders[key])}
                  onClick={() => switchTab(key)}
                  aria-current={navTab === key ? 'page' : undefined}
                  className={`${minWidth} inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-full px-1 py-2 text-[12px] font-medium whitespace-nowrap transition max-sm:tracking-tight min-[390px]:px-1.5 sm:gap-1.5 sm:px-3.5 sm:py-1.5 ${
                    navTab === key
                      ? 'bg-[#EFECE4] text-[#1C1A17]'
                      : 'text-[#6B665D] hover:text-[#1C1A17]'
                  }`}
                >
                  {key === 'stories' && <BookOpen className="hidden h-3.5 w-3.5 shrink-0 sm:block" />}
                  {key === 'artifacts' && lang === 'nl' ? (
                    <>
                      <span className="sm:hidden">Archief</span>
                      <span className="hidden sm:inline">{label}</span>
                    </>
                  ) : (
                    label
                  )}
                </button>
              ))
            }
          </TabFeedback>
        </div>
      </nav>

      {activeTab === 'tree' && treeHighlightPersonId && !selectedPerson && peopleById.has(treeHighlightPersonId) && (
        <div className="pill-shadow fixed bottom-[calc(116px+env(safe-area-inset-bottom,0px))] left-3 z-20 flex max-w-[calc(100vw-84px)] items-center rounded-full bg-white/95 text-[12px] font-medium text-[#1F514C] sm:max-w-[calc(100vw-200px)] md:hidden">
          <button
            type="button"
            className="flex min-h-10 min-w-0 items-center gap-1 pl-4"
            onClick={() => handleSelectPerson(treeHighlightPersonId)}
          >
            <span className="truncate">{peopleById.get(treeHighlightPersonId)?.displayName}</span>
            <span className="shrink-0">· {t('Open profiel', 'Open profile')}</span>
          </button>
          <button
            type="button"
            className="grid size-10 shrink-0 place-items-center"
            onClick={clearTreeHighlight}
            aria-label={t('Sluiten', 'Dismiss')}
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* MOBILE TREE CONTROLS: view mode, orientation, generations, zoom */}
      {activeTab === 'tree' && !selectedPerson && !activeArtifact && (
        <>
          {(viewMenuOpen || genMenuOpen) && (
            <div
              className="fixed inset-0 z-10 sm:hidden"
              onClick={() => {
                setViewMenuOpen(false);
                setGenMenuOpen(false);
              }}
            />
          )}
          <div className="fixed bottom-[calc(4.35rem+env(safe-area-inset-bottom,0px))] left-1/2 z-20 flex w-max -translate-x-1/2 items-center gap-1.5 text-[12px] font-medium whitespace-nowrap text-[#2A2722] sm:hidden">
            <div className="relative">
              <button
                onClick={() => {
                  setViewMenuOpen((v) => !v);
                  setGenMenuOpen(false);
                  setRootMenuOpen(false);
                  setProfileMenuOpen(false);
                }}
                aria-expanded={viewMenuOpen}
                aria-label={t('Weergave', 'View mode')}
                className="pill-shadow inline-flex h-10 items-center gap-1.5 rounded-full bg-white/95 px-3 backdrop-blur-md"
              >
                <span>
                  {treeViewMode === 'fan'
                    ? t('Waaier', 'Fan')
                    : treeViewMode === 'pedigree'
                    ? t('Kwartier', 'Pedigree')
                    : t('Nazaten', 'Descendants')}
                </span>
                <ChevronDown className="h-3 w-3 text-[#8C867B]" />
              </button>
              {viewMenuOpen && (
                <div className="pill-shadow absolute bottom-11 left-0 w-44 overflow-hidden rounded-2xl bg-white py-1.5">
                  {([
                    ['fan', t('Waaierdiagram', 'Fan chart')],
                    ['pedigree', t('Kwartierstaat', 'Pedigree tree')],
                    ['descendants', t('Nazaten', 'Descendant view')],
                  ] as const).map(([m, label]) => (
                    <button
                      key={m}
                      onClick={() => {
                        setTreeViewMode(m);
                        setViewMenuOpen(false);
                      }}
                      className={`flex min-h-10 w-full items-center px-4 py-2.5 text-left text-[12px] ${
                        treeViewMode === m
                          ? 'bg-[#F4F2EC] font-semibold text-[#1C1A17]'
                          : 'text-[#5C5850] hover:bg-[#FAF9F5]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {treeViewMode !== 'fan' && (
              <button
                onClick={() =>
                  setTreeOrientation((o) => (o === 'horizontal' ? 'vertical' : 'horizontal'))
                }
                aria-label={
                  treeOrientation === 'horizontal'
                    ? t('Richting: horizontaal. Wissel naar verticaal', 'Orientation: horizontal. Switch to vertical')
                    : t('Richting: verticaal. Wissel naar horizontaal', 'Orientation: vertical. Switch to horizontal')
                }
                className="pill-shadow flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#5C5850] backdrop-blur-md"
              >
                {treeOrientation === 'horizontal' ? (
                  <MoveHorizontal className="h-3.5 w-3.5" />
                ) : (
                  <MoveVertical className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <div className="relative">
              <button
                onClick={() => {
                  setGenMenuOpen((v) => !v);
                  setViewMenuOpen(false);
                  setRootMenuOpen(false);
                  setProfileMenuOpen(false);
                }}
                aria-expanded={genMenuOpen}
                aria-label={`${shownGenerations} ${t('generaties', 'generations')}`}
                className="pill-shadow inline-flex h-10 items-center gap-1.5 rounded-full bg-white/95 px-3 backdrop-blur-md"
              >
                <Layers className="h-3.5 w-3.5 text-[#7B756A]" />
                <span>{shownGenerations}</span>
                <ChevronDown className="h-3 w-3 text-[#8C867B]" />
              </button>
              {genMenuOpen && (
                <div className="pill-shadow absolute bottom-11 left-1/2 w-36 -translate-x-1/2 overflow-hidden rounded-2xl bg-white py-1.5">
                  {(isPedigree ? [3, 4, 6, 8, 10, 12, 16] : [4, 6, 8, 10, 12, 16]).map((n) => (
                    <button
                      key={n}
                      onClick={() => {
                        (isPedigree ? setPedigreeGenerations : setMaxGenerations)(n);
                        setGenMenuOpen(false);
                      }}
                      className={`flex min-h-10 w-full items-center px-4 py-2 text-left text-[12px] ${
                        shownGenerations === n
                          ? 'bg-[#F4F2EC] font-semibold text-[#1C1A17]'
                          : 'text-[#5C5850] hover:bg-[#FAF9F5]'
                      }`}
                    >
                      {n} {t('generaties', 'generations')}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pill-shadow inline-flex h-10 items-center rounded-full bg-white/95 px-0.5 text-[#5C5850] backdrop-blur-md">
              <button
                onClick={() => stepZoom(-20)}
                className="flex h-10 w-10 items-center justify-center rounded-full active:bg-[#F2F0E9]"
                aria-label={t('Uitzoomen', 'Zoom out')}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => stepZoom(20)}
                className="flex h-10 w-10 items-center justify-center rounded-full active:bg-[#F2F0E9]"
                aria-label={t('Inzoomen', 'Zoom in')}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Desktop tree controls sit above the navigation until both fit side by side. */}
      {activeTab === 'tree' && (
        <div
          className={`fixed z-20 items-center gap-2 transition-[right,bottom] duration-200 ${
            rightDrawerOpen
              ? 'right-[462px] bottom-[4.25rem] hidden lg:flex min-[1540px]:bottom-5'
              : treeViewMode === 'fan'
              ? 'right-5 bottom-[4.25rem] hidden sm:flex md:bottom-[7.25rem] lg:bottom-5'
              : 'right-5 bottom-[4.25rem] hidden sm:flex lg:bottom-5'
          }`}
        >
          <div className="relative" data-dropdown-root="gen">
            <button
              onClick={() => {
                setGenMenuOpen((v) => !v);
                setViewMenuOpen(false);
                setRootMenuOpen(false);
                setFilmMenuOpen(false);
                setProfileMenuOpen(false);
              }}
              className="pill-shadow inline-flex items-center justify-center gap-1.5 rounded-full bg-white/95 px-3.5 py-2 min-[85rem]:min-w-[154px] text-[12px] font-medium text-[#2A2722] backdrop-blur-md hover:bg-white"
            >
              <Layers className="h-3.5 w-3.5 text-[#7B756A]" />
              <span>{shownGenerations} {t('generaties', 'generations')}</span>
              <ChevronDown className="h-3 w-3 text-[#8C867B]" />
            </button>
            {genMenuOpen && (
              <div className="pill-shadow absolute right-0 bottom-12 w-40 overflow-hidden rounded-2xl bg-white py-1.5">
                {(isPedigree ? [3, 4, 5, 6, 8, 10, 14, 17] : [4, 6, 8, 10, 12, 14, 16, 17]).map((n) => (
                  <button
                    key={n}
                    onClick={() => {
                      (isPedigree ? setPedigreeGenerations : setMaxGenerations)(n);
                      setGenMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between px-4 py-1.5 text-[12px] ${
                      shownGenerations === n
                        ? 'bg-[#F4F2EC] font-semibold text-[#1C1A17]'
                        : 'text-[#5C5850] hover:bg-[#FAF9F5]'
                    }`}
                  >
                    <span>{n} {t('generaties', 'generations')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {treeViewMode !== 'fan' && (
            <div
              role="group"
              aria-label={t('Richting', 'Tree orientation')}
              className="pill-shadow inline-flex items-center rounded-full bg-white/95 p-1 backdrop-blur-md"
            >
              {([
                ['horizontal', t('Horizontaal', 'Horizontal'), MoveHorizontal],
                ['vertical', t('Verticaal', 'Vertical'), MoveVertical],
              ] as const).map(([key, label, Icon]) => (
                <button
                  key={key}
                  onClick={() => setTreeOrientation(key)}
                  aria-pressed={treeOrientation === key}
                  aria-label={label}
                  title={label}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition ${rightDrawerOpen ? '' : 'min-[85rem]:min-w-[108px]'} ${
                    treeOrientation === key
                      ? 'bg-[#EFECE4] text-[#1C1A17]'
                      : 'text-[#6B665D] hover:text-[#1C1A17]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className={`hidden ${rightDrawerOpen ? '' : 'xl:inline'}`}>{label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="relative" data-dropdown-root="view">
            <button
              onClick={() => {
                setViewMenuOpen((v) => !v);
                setGenMenuOpen(false);
                setRootMenuOpen(false);
                setFilmMenuOpen(false);
                setProfileMenuOpen(false);
              }}
              className="pill-shadow inline-flex items-center justify-center gap-1.5 rounded-full bg-white/95 px-3.5 py-2 min-[85rem]:min-w-[144px] text-[12px] font-medium text-[#2A2722] backdrop-blur-md hover:bg-white"
            >
              <Eye className="h-3.5 w-3.5 text-[#7B756A]" />
              <span>
                {treeViewMode === 'fan'
                  ? t('Waaier', 'Fan chart')
                  : treeViewMode === 'pedigree'
                  ? t('Kwartierstaat', 'Pedigree')
                  : t('Nazaten', 'Descendants')}
              </span>
              <ChevronDown className="h-3 w-3 text-[#8C867B]" />
            </button>
            {viewMenuOpen && (
              <div className="pill-shadow absolute right-0 bottom-12 w-44 overflow-hidden rounded-2xl bg-white py-1.5">
                {([
                  ['fan', t('Waaierdiagram', 'Fan chart')],
                  ['pedigree', t('Kwartierstaat', 'Pedigree tree')],
                  ['descendants', t('Nazaten', 'Descendant view')],
                ] as const).map(([m, label]) => (
                  <button
                    key={m}
                    onClick={() => {
                      setTreeViewMode(m);
                      setViewMenuOpen(false);
                    }}
                    className={`flex w-full px-4 py-2 text-left text-[12px] ${
                      treeViewMode === m
                        ? 'bg-[#F4F2EC] font-semibold text-[#1C1A17]'
                        : 'text-[#5C5850] hover:bg-[#FAF9F5]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pill-shadow inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1.5 text-[12px] text-[#2A2722] backdrop-blur-md">
            <button
              onClick={() => stepZoom(-20)}
              className="rounded-full p-1 text-[#6B665D] hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
              aria-label="Zoom out"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[42px] text-center font-mono text-[11px] text-[#4C4840]">
              {zoomPercent}%
            </span>
            <button
              onClick={() => stepZoom(20)}
              className="rounded-full p-1 text-[#6B665D] hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
              aria-label="Zoom in"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            onClick={toggleFullscreen}
            className="pill-shadow flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-[#5C5850] backdrop-blur-md hover:bg-white hover:text-[#1C1A17]"
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      )}

      {/* PERSON DETAIL DRAWER OR FULL-PAGE BIOGRAPHY */}
      {selectedPerson && personFullPageOpen && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <PersonFullPage
            person={selectedPerson}
            rootId={rootId}
            peopleById={peopleById}
            artifactsById={artifactsById}
            sourcesById={sourcesById}
            stories={archive.stories}
            onEnsureStoryLoaded={ensureStoryBodyLoaded}
            prefetchStory={prefetchStory}
            events={archive.events}
            onClose={() => {
              setPersonFullPageOpen(false);
              setSelectedPersonId(null);
            }}
            onCollapseToDrawer={() => setPersonFullPageOpen(false)}
            onSelectPerson={handleSelectPerson}
            onShowInTree={handleShowInTree}
            onSetAsRoot={handleSetAsRoot}
            onPlayFilm={handlePlayPersonFilm}
            onOpenArtifact={(id, list) => handleOpenArtifact('person', id, list)}
          />
        </Suspense>
      )}

      {selectedPerson && !personFullPageOpen && (
        <div className="contents" {...intentProps(loadPersonFullPage)}>
          <PersonDrawer
            person={selectedPerson}
            rootId={rootId}
            peopleById={peopleById}
            artifactsById={artifactsById}
            sourcesById={sourcesById}
            sourcesDeferred={!!archive.deferred?.sources}
            events={archive.events}
            onClose={() => setSelectedPersonId(null)}
            onExpandFullPage={() => setPersonFullPageOpen(true)}
            onSelectPerson={handleSelectPerson}
            onShowInTree={handleShowInTree}
            onSetAsRoot={handleSetAsRoot}
            onPlayFilm={handlePlayPersonFilm}
            onOpenArtifact={(id, list) => handleOpenArtifact('person', id, list)}
          />
        </div>
      )}

      {/* MOTION-DESIGN DOCUMENTARY FILM PLAYER (PER PERSON & PER BRANCH) */}
      {needsFilms && (
        <div className="fixed inset-0 z-50 flex items-center justify-center gap-4 bg-[#181512]/90 text-sm text-white">
          {filmLoadFailed ? (
            <button type="button" className="min-h-10 underline" onClick={() => setFilmLoadFailed(false)}>
              {t('Film opnieuw laden', 'Retry loading film')}
            </button>
          ) : <span role="status">{t('Documentaire laden…', 'Loading documentary…')}</span>}
          <button type="button" className="min-h-10" onClick={() => {
            setFilmLoadFailed(false);
            setActiveFilm(null);
          }}>
            {t('Sluiten', 'Close')}
          </button>
        </div>
      )}
      {!needsFilms && hasValidActiveFilm && activeFilm && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <FilmPlayerModal
            activeFilm={activeFilm}
            archive={archive}
            peopleById={peopleById}
            sourcesById={sourcesById}
            artifactsById={artifactsById}
            rootId={rootId}
            lang={lang}
            onFilmsLoaded={onFilmsLoaded}
            onClose={() => setActiveFilm(null)}
            onOpenPerson={(pid) => setSelectedPersonId(pid)}
            onPlayPersonFilm={handlePlayPersonFilm}
          />
        </Suspense>
      )}

      {/* FULL-SCREEN DARK ARTIFACT LIGHTBOX */}
      {activeArtifact && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <ArtifactLightbox
            artifact={activeArtifact}
            onEnsureArtifactText={ensureArtifactTextLoaded}
            allArtifacts={
              artifactContextList && artifactContextList.some((a) => a.id === activeArtifact.id)
                ? artifactContextList
                : archive.artifacts
            }
            archiveArtifacts={archive.artifacts}
            peopleById={peopleById}
            onClose={closeLightbox}
            onSelectArtifact={setActiveArtifactId}
            onSelectPerson={handleSelectPerson}
          />
        </Suspense>
      )}

      {/* COMMAND-K SEARCH */}
      {searchOpen && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <CommandSearch
            dataset={archive}
            onClose={() => setSearchOpen(false)}
            onSelectPerson={handleSelectPerson}
            onOpenArtifact={(id) => handleOpenArtifact('search', id)}
            onSelectPlace={(placeId) => {
              navigateToTab('places');
              setPendingPlaceId(placeId);
              setPlaceJumpNonce((n) => n + 1);
            }}
            onSelectStory={(storyId) => {
              navigateToTab('stories');
              setPendingStoryId(storyId);
              setStoryJumpNonce((n) => n + 1);
            }}
            onJumpToTab={navigateToTab}
          />
        </Suspense>
      )}

      {/* ABOUT & OPEN RESEARCH MODAL */}
      {aboutOpen && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <AboutModal dataset={archive} onClose={() => setAboutOpen(false)} />
        </Suspense>
      )}

      {/* DIRECT FAMILY CONTRIBUTION MODAL */}
      {contributionOpen && viewer && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <ContributionModal
            allowedTrees={viewer.allowedTrees}
            treeScopesMeta={resolvedTreeScopesMeta}
            people={archive.people}
            initialPerson={selectedPerson}
            onClose={() => setContributionOpen(false)}
            onSubmitted={refreshPendingContributions}
          />
        </Suspense>
      )}

      {/* ADMIN ACCESS, WHATSAPP INVITES, CONTRIBUTIONS INBOX & ACTIVITY MODAL */}
      {accessOpen && viewer?.role === 'admin' && (
        <Suspense fallback={<OverlayLoadingFallback />}>
          <AccessManagerModal
            currentUserEmail={viewer.email}
            people={archive.people}
            initialTab={adminInitialTab}
            onClose={() => setAccessOpen(false)}
            onPendingCountChange={setPendingContributionsCount}
            onArchiveUpdated={onRefreshArchive}
          />
        </Suspense>
      )}

      {/* AI FAMILY ARCHIVIST FLOATING ASSISTANT (featherweight launcher; chat workspace lazy-loads on first click) */}
      <div ref={archivistContainer} className={hasValidActiveFilm || activeArtifact ? 'hidden' : undefined}>
        {archivistMounted ? (
          <Suspense fallback={<OverlayLoadingFallback />}>
            <ArchivistWidget
              initialOpen
              key={viewer?.email}
              viewerName={viewer?.name}
              viewerEmail={viewer?.email}
              allowedTrees={viewer?.allowedTrees}
              activePersonId={selectedPerson?.id ?? null}
              activePersonName={selectedPerson?.displayName ?? null}
              compactBottom={
                (personFullPageOpen && Boolean(selectedPerson)) || (activeTab === 'stories' && storyReaderOpen)
              }
              rightDrawerOpen={rightDrawerOpen}
              mobileTreeBarActive={activeTab === 'tree' && !selectedPerson && !activeArtifact}
              peopleById={peopleById}
              artifactsById={artifactsById}
              sourcesById={sourcesById}
              pdfDossiers={archive.pdfDossiers}
              onOpenPerson={(pid) => {
                if (peopleById.has(pid)) {
                  handleSelectPerson(pid);
                }
              }}
              onOpenArtifact={(aid) => {
                if (artifactsById.has(aid)) {
                  handleOpenArtifact('chat', aid);
                }
              }}
              onPlayBranchFilm={handlePlayBranchFilm}
              onPlayPersonFilm={handlePlayPersonFilm}
              onTrackEvent={(eventType, payload) => trackEvent(eventType, payload)}
            />
          </Suspense>
        ) : (() => {
          const compactBottom =
            (personFullPageOpen && Boolean(selectedPerson)) || (activeTab === 'stories' && storyReaderOpen);
          const drawerOpenForLauncher = !compactBottom && (rightDrawerOpen || Boolean(selectedPerson?.id));
          const mobileTreeBarActive = activeTab === 'tree' && !selectedPerson && !activeArtifact;
          const hideLauncherOnMobile = Boolean(
            compactBottom ||
              drawerOpenForLauncher ||
              placeDrawerOpen ||
              storyReaderOpen ||
              searchOpen ||
              aboutOpen ||
              accessOpen ||
              contributionOpen,
          );
          const launcherPosition = compactBottom
            ? 'right-3 bottom-4 sm:right-5 sm:bottom-5'
            : drawerOpenForLauncher
              ? 'right-3 bottom-4 sm:right-[462px] sm:bottom-[196px] lg:bottom-[116px] min-[1540px]:bottom-[68px]'
              : mobileTreeBarActive
                ? 'right-3 bottom-[calc(112px+env(safe-area-inset-bottom,0px))] sm:right-5 sm:bottom-[116px] md:bottom-[164px] lg:bottom-[68px]'
                : 'right-3 bottom-[calc(68px+env(safe-area-inset-bottom,0px))] sm:right-5 sm:bottom-[68px]';
          const archivistName = getArchivistName(site, lang);
          const archivistAvatar = site.archivist?.avatarUrl || '/archivist-avatar.svg';
          return (
            <button
              type="button"
              onClick={() => setArchivistMounted(true)}
              {...intentProps(loadArchivistWidget)}
              aria-expanded={false}
              aria-label={lang === 'nl' ? `Vraag ${archivistName}` : `Ask ${archivistName}`}
              title={lang === 'nl' ? `Vraag ${archivistName}` : `Ask ${archivistName}`}
              className={`fixed z-40 ${launcherPosition} ${hideLauncherOnMobile ? 'hidden md:flex' : 'flex'} group h-11 w-11 items-center justify-center gap-2.5 sm:h-auto sm:w-auto sm:min-w-[196px] sm:justify-start sm:pl-1.5 sm:pr-4 sm:py-1.5 rounded-full bg-[#1B1917] text-[#FAF8F3] shadow-[0_10px_28px_rgba(27,25,23,0.34)] hover:bg-[#272421] hover:shadow-[0_14px_34px_rgba(27,25,23,0.42)] active:scale-[0.98] transition-[background-color,box-shadow,transform] duration-200 border border-white/10`}
            >
              <span className="relative flex shrink-0">
                <img
                  src={archivistAvatar}
                  alt={archivistName}
                  decoding="async"
                  className="w-9 h-9 rounded-full object-cover ring-2 ring-[#D96B3B] group-hover:ring-[#E88456] transition-all"
                />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#1B1917] bg-[#3FA378] sm:hidden"
                />
              </span>
              <span className="hidden sm:inline text-[14px] font-semibold tracking-tight whitespace-nowrap">
                {lang === 'nl' ? `Vraag ${archivistName}` : `Ask ${archivistName}`}
              </span>
            </button>
          );
        })()}
      </div>

      {swUpdateReady && (
        <button
          type="button"
          onClick={() => applyAppUpdateReload(true)}
          className="fixed top-[calc(12px+env(safe-area-inset-top,0px))] left-1/2 z-[500] min-h-10 -translate-x-1/2 rounded-full bg-[#1F514C] px-4 text-[12px] font-medium whitespace-nowrap text-white shadow-lg"
        >
          {t('Nieuwe versie beschikbaar · Vernieuw', 'Update available · Refresh')}
        </button>
      )}

      {/* MOBILE / DESKTOP PWA INSTALL BANNER & INSTALL GUIDE MODAL */}
      <Suspense fallback={null}>
        <PwaInstallBanner
          suppressed={Boolean(
            hasValidActiveFilm ||
              activeArtifact ||
              storyReaderOpen ||
              accessOpen ||
              contributionOpen ||
              searchOpen ||
              aboutOpen ||
              (personFullPageOpen && selectedPerson)
          )}
          className="!bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] sm:!bottom-[4.5rem]"
        />
      </Suspense>
    </div>
  );
}

export default App;
