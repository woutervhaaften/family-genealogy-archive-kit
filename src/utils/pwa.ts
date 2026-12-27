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

  try {
    const registration = await window.navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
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
