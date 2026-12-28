import { useCallback, useSyncExternalStore } from 'react';

/**
 * PWA installation, iOS Safari detection, dismissal persistence,
 * and security-safe Service Worker lifecycle helpers.
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

export interface PwaStateSnapshot {
  standalone: boolean;
  canInstallNative: boolean;
  isIos: boolean;
  isIosSafari: boolean;
  isIosInApp: boolean;
  isMobile: boolean;
  dismissed: boolean;
  installed: boolean;
  guideOpen: boolean;
}

const DISMISS_STORAGE_KEY = 'stamboom_pwa_install_dismissed_at';
const DISMISS_DURATION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

type Listener = () => void;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedFlag = false;
let guideOpenFlag = false;
let captureInitialized = false;
let cachedSnapshot: PwaStateSnapshot | null = null;
const listeners = new Set<Listener>();

function emitChange(): void {
  cachedSnapshot = null;
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  });
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (window.matchMedia?.('(display-mode: window-controls-overlay)').matches) return true;
  } catch {
    // ignore matchMedia errors
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof document !== 'undefined' && document.referrer.startsWith('android-app://')) {
    return true;
  }
  return false;
}

export function isIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh in UA with multi-touch support
  if (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

export function isIosInAppBrowser(): boolean {
  if (!isIosDevice() || typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  return /WhatsApp|FBAN|FBAV|Instagram|Line|LinkedInApp|MicroMessenger/i.test(ua);
}

export function isIosSafari(): boolean {
  if (!isIosDevice() || typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  if (isIosInAppBrowser()) return false;
  const isWebKit = /AppleWebKit/i.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|GSA/i.test(ua);
  return isWebKit && !isOtherIosBrowser;
}

export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (isIosDevice()) return true;
  const ua = window.navigator.userAgent || '';
  if (/Android|webOS|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) return true;
  try {
    if (window.matchMedia?.('(max-width: 767px) and (pointer: coarse)').matches) return true;
  } catch {
    // ignore
  }
  return false;
}

export function isInstallBannerDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const timestamp = Number(raw);
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      window.localStorage.removeItem(DISMISS_STORAGE_KEY);
      return false;
    }
    if (Date.now() - timestamp < DISMISS_DURATION_MS) {
      return true;
    }
    window.localStorage.removeItem(DISMISS_STORAGE_KEY);
    return false;
  } catch {
    return false;
  }
}

export function dismissInstallBanner(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage failures (e.g., private browsing).
    }
  }
  emitChange();
}

export function clearInstallBannerDismissal(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(DISMISS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  emitChange();
}

export function initPwaInstallCapture(): void {
  if (captureInitialized || typeof window === 'undefined') return;
  captureInitialized = true;

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emitChange();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedFlag = true;
    guideOpenFlag = false;
    emitChange();
  });

  try {
    const mq = window.matchMedia?.('(display-mode: standalone)');
    if (mq) {
      const onDisplayModeChange = () => emitChange();
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onDisplayModeChange);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onDisplayModeChange);
      }
    }
  } catch {
    // ignore
  }
}

export async function promptNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  emitChange();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      installedFlag = true;
      guideOpenFlag = false;
      emitChange();
      return 'accepted';
    }
    dismissInstallBanner();
    return 'dismissed';
  } catch {
    emitChange();
    return 'unavailable';
  }
}

export function openPwaInstallGuide(): void {
  guideOpenFlag = true;
  emitChange();
}

export function closePwaInstallGuide(): void {
  if (!guideOpenFlag) return;
  guideOpenFlag = false;
  emitChange();
}

export function subscribePwaState(listener: Listener): () => void {
  initPwaInstallCapture();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPwaSnapshot(): PwaStateSnapshot {
  if (cachedSnapshot) return cachedSnapshot;
  const standalone = isStandalone();
  const ios = isIosDevice();
  cachedSnapshot = {
    standalone,
    canInstallNative: Boolean(deferredPrompt) && !standalone,
    isIos: ios,
    isIosSafari: isIosSafari(),
    isIosInApp: isIosInAppBrowser(),
    isMobile: isMobileDevice(),
    dismissed: isInstallBannerDismissed(),
    installed: installedFlag || standalone,
    guideOpen: guideOpenFlag,
  };
  return cachedSnapshot;
}

function isLocalhostHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.local')
  );
}

let activeRegistration: ServiceWorkerRegistration | undefined;
let hadControllerAtBoot: boolean | undefined;
let updateReady = false;
let appBusy = false;
const updateListeners = new Set<() => void>();
const RELOAD_KEY = 'family_archive_sw_reload_at';
let lastReloadAt: number | undefined;

/** Marks long-running UI work (e.g. a streaming Archivist answer) so an update never reloads mid-task. */
export function setAppReloadBusy(busy: boolean) {
  appBusy = busy;
}

export function isUserBusyForReload(busy = appBusy): boolean {
  if (busy) return true;
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  return Boolean(
    active?.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(active?.tagName ?? '') ||
      document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]'),
  );
}

export function subscribeSwUpdate(listener: () => void) {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

export function getSwUpdateReady() {
  return updateReady;
}

/** Reloads into a freshly activated build, at most once per 20 seconds, unless the user is busy. */
export function applyAppUpdateReload(force = false): boolean {
  if (typeof window === 'undefined' || (!force && isUserBusyForReload())) return false;
  const now = Date.now();
  if (!force && lastReloadAt !== undefined && now - lastReloadAt < 20_000) return false;
  try {
    const stored = window.sessionStorage.getItem(RELOAD_KEY);
    if (!force && stored && now - Number(stored) < 20_000) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch {
    // If we can't guard across page loads, only allow an explicit refresh.
    if (!force) return false;
  }
  lastReloadAt = now;
  window.location.reload();
  return true;
}

function onControllerChange() {
  // Don't discard a draft if a second build arrives while a refresh is pending.
  if (!window.navigator.serviceWorker.controller || updateReady || applyAppUpdateReload()) return;
  updateReady = true;
  updateListeners.forEach((listener) => listener());
}

/** Asks the browser to check for a newer service worker (called on resume / visibility change). */
export async function checkForAppUpdate(): Promise<void> {
  if (typeof window === 'undefined' || !window.navigator.serviceWorker) return;
  try {
    const registration = activeRegistration ?? (await window.navigator.serviceWorker.getRegistration());
    await registration?.update();
  } catch {
    /* Offline or SW unavailable: retry on the next resume. */
  }
}

/**
 * Registers the security-safe Service Worker (/sw.js) in production HTTPS origins only.
 * Skipped on localhost/dev so Vite HMR and local previews never hit stale caches.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in window.navigator)) {
    return null;
  }
  if (!import.meta.env.PROD) return null;
  if (!window.isSecureContext) return null;
  if (isLocalhostHostname(window.location.hostname)) return null;

  const workers = window.navigator.serviceWorker;
  if (hadControllerAtBoot === undefined) {
    hadControllerAtBoot = Boolean(workers.controller);
    // Only an already-controlled page reloads on a new build; a first install stays put.
    if (hadControllerAtBoot) workers.addEventListener('controllerchange', onControllerChange);
  }
  try {
    const registration = await workers.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
    activeRegistration = registration;
    return registration;
  } catch {
    return null;
  }
}

/**
 * Clears all Service Worker and Cache Storage entries (called on logout).
 * Resolves cleanly even if no SW is registered or Cache Storage is unavailable.
 */
export async function clearSwCaches(): Promise<void> {
  if (typeof window === 'undefined') return;

  const tasks: Promise<unknown>[] = [];

  // 1. Signal the active Service Worker to wipe all caches (bounded wait so logout never hangs).
  if ('serviceWorker' in window.navigator) {
    tasks.push(
      (async () => {
        try {
          const registration = await window.navigator.serviceWorker.getRegistration();
          const target = window.navigator.serviceWorker.controller || registration?.active;
          if (!target) return;

          await new Promise<void>((resolve) => {
            const timeout = window.setTimeout(resolve, 1500);
            try {
              const channel = new MessageChannel();
              channel.port1.onmessage = () => {
                window.clearTimeout(timeout);
                resolve();
              };
              target.postMessage({ type: 'CLEAR_CACHES' }, [channel.port2]);
            } catch {
              window.clearTimeout(timeout);
              try {
                target.postMessage({ type: 'CLEAR_CACHES' });
              } catch {
                // ignore
              }
              resolve();
            }
          });
        } catch {
          // ignore
        }
      })(),
    );
  }

  // 2. Direct Cache Storage wipe (prefix-scoped) as defense-in-depth.
  if ('caches' in window && typeof window.caches?.keys === 'function') {
    tasks.push(
      window.caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter(
                (key) =>
                  key.startsWith('family-archive-shell-') ||
                  key.startsWith('family-archive-map-') ||
                  key.startsWith('stamboom-shell-') ||
                  key.startsWith('stamboom-map-'),
              )
              .map((key) => window.caches.delete(key)),
          ),
        )
        .catch(() => {}),
    );
  }

  await Promise.allSettled(tasks);
}

// Capture beforeinstallprompt immediately if this module loads early on app boot.
initPwaInstallCapture();

export interface UsePwaInstallResult {
  isStandalone: boolean;
  isInstalled: boolean;
  canInstallNative: boolean;
  isIos: boolean;
  isIosSafari: boolean;
  isIosInApp: boolean;
  isMobile: boolean;
  /** True whenever the header/account menu should offer "App installeren". */
  showMenuAction: boolean;
  /** Runs the native install dialog if ready, otherwise opens the visual install guide modal. */
  triggerInstallOrGuide: () => Promise<'accepted' | 'dismissed' | 'guide'>;
  openInstallGuide: () => void;
  closeInstallGuide: () => void;
  dismissBanner: () => void;
}

/**
 * Reactive PWA install hook for both the floating install banner and
 * header / account menu "App installeren" trigger.
 */
export function usePwaInstall(): UsePwaInstallResult {
  const snapshot = useSyncExternalStore(subscribePwaState, getPwaSnapshot, getPwaSnapshot);

  const triggerInstallOrGuide = useCallback(async () => {
    if (snapshot.canInstallNative) {
      const outcome = await promptNativeInstall();
      if (outcome !== 'unavailable') return outcome;
    }
    openPwaInstallGuide();
    return 'guide';
  }, [snapshot.canInstallNative]);

  return {
    isStandalone: snapshot.standalone,
    isInstalled: snapshot.installed,
    canInstallNative: snapshot.canInstallNative,
    isIos: snapshot.isIos,
    isIosSafari: snapshot.isIosSafari,
    isIosInApp: snapshot.isIosInApp,
    isMobile: snapshot.isMobile,
    showMenuAction: !snapshot.standalone && !snapshot.installed,
    triggerInstallOrGuide,
    openInstallGuide: openPwaInstallGuide,
    closeInstallGuide: closePwaInstallGuide,
    dismissBanner: dismissInstallBanner,
  };
}
