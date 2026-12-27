type PostHogClient = typeof import('posthog-js').default;

export interface TelemetryViewer {
  email: string;
  name: string;
  role: 'admin' | 'member';
  relation?: string;
  allowedTrees?: string[];
}

export interface AnalyticsConfig {
  posthogKey?: string | null;
  posthogHost?: string | null;
}

export interface TrackEventOptions {
  targetType?: string;
  targetId?: string;
  targetLabel?: string;
  metadata?: Record<string, unknown>;
  path?: string;
}

interface QueuedTelemetryEvent {
  eventType: string;
  targetType?: string;
  targetId?: string;
  targetLabel?: string;
  metadata?: Record<string, unknown>;
  path?: string;
}

const FLUSH_INTERVAL_MS = 1200;
const MAX_BATCH_SIZE = 25;
const IMMEDIATE_FLUSH_THRESHOLD = 10;

let isAuthenticated = false;
let posthogActive = false;
let posthogClient: PostHogClient | null = null;
let posthogLoadPromise: Promise<PostHogClient | null> | null = null;
let identifiedEmail: string | null = null;
let listenersBound = false;
let flushTimer: number | null = null;
let eventQueue: QueuedTelemetryEvent[] = [];

async function loadPostHog(): Promise<PostHogClient | null> {
  if (posthogClient) return posthogClient;
  if (!posthogLoadPromise) {
    posthogLoadPromise = import('posthog-js')
      .then((mod) => {
        posthogClient = mod.default;
        return posthogClient;
      })
      .catch(() => null);
  }
  return posthogLoadPromise;
}

function flushQueue(useKeepalive = false): void {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!isAuthenticated || eventQueue.length === 0) return;

  const batch = eventQueue.slice(0, MAX_BATCH_SIZE);
  eventQueue = eventQueue.slice(batch.length);

  try {
    void fetch('/api/telemetry/event', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: batch }),
      keepalive: useKeepalive,
    }).catch(() => {
      // Telemetry failures must never disrupt the user experience.
    });
  } catch {
    // Ignore network or serialization issues silently.
  }

  if (eventQueue.length > 0 && !useKeepalive) {
    scheduleFlush();
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null || typeof window === 'undefined') return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    flushQueue(false);
  }, FLUSH_INTERVAL_MS);
}

function bindLifecycleListeners(): void {
  if (listenersBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  listenersBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushQueue(true);
    }
  });
  window.addEventListener('pagehide', () => {
    flushQueue(true);
  });
}

async function pseudonymousDistinctId(email: string, role: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(`archive-telemetry:${email}`);
      const digest = await crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      return `member_${hex.slice(0, 24)}`;
    }
  } catch {
    // Fall through to coarse role bucket if SubtleCrypto is unavailable
  }
  return `member_${role}`;
}

/**
 * Initialize client telemetry and optional PostHog tracking strictly after
 * `/api/auth/me` confirms an authenticated viewer.
 *
 * PRIVACY INVARIANT:
 * - First-party D1 `activity_log` records authenticated viewer activity.
 * - Optional third-party PostHog NEVER receives autocaptured DOM text, raw emails,
 *   full names, family relations, or permitted branch lists; it receives only a
 *   SHA-256 pseudonymous ID and coarse role bucket.
 */
export function initTelemetry(
  viewer: TelemetryViewer,
  analyticsConfig?: AnalyticsConfig | null,
): void {
  if (!viewer?.email) return;
  isAuthenticated = true;
  bindLifecycleListeners();

  const normalizedEmail = viewer.email.trim().toLowerCase();
  const key = analyticsConfig?.posthogKey?.trim();
  const host = analyticsConfig?.posthogHost?.trim() || 'https://eu.i.posthog.com';

  if (key && typeof window !== 'undefined') {
    void Promise.all([
      loadPostHog(),
      pseudonymousDistinctId(normalizedEmail, viewer.role),
    ]).then(([ph, pseudoId]) => {
      if (!ph || !isAuthenticated) return;
      try {
        if (!posthogActive) {
          ph.init(key, {
            api_host: host,
            person_profiles: 'identified_only',
            autocapture: false,
            capture_pageview: false,
            capture_pageleave: false,
            disable_session_recording: true,
            property_denylist: [
              '$current_url',
              '$pathname',
              '$referrer',
              '$referring_domain',
              '$initial_current_url',
              '$initial_referrer',
              '$initial_referring_domain',
              '$host',
            ],
          });
          posthogActive = true;
        }
        if (identifiedEmail !== normalizedEmail) {
          ph.identify(pseudoId, {
            role: viewer.role,
          });
          identifiedEmail = normalizedEmail;
        }
      } catch {
        // Do not fail app boot if PostHog initialization is blocked (e.g., adblockers).
      }
    });
  } else {
    identifiedEmail = normalizedEmail;
  }
}

/**
 * Flush queued events and reset PostHog identity on explicit sign-out.
 */
export function resetTelemetry(): void {
  flushQueue(true);
  isAuthenticated = false;
  identifiedEmail = null;
  eventQueue = [];
  if (posthogActive && posthogClient) {
    try {
      posthogClient.reset();
    } catch {
      // Ignore reset errors.
    }
  }
}

/**
 * Track a user interaction to both PostHog (when active) and the D1 `activity_log`
 * via batched `POST /api/telemetry/event`.
 */
export function trackEvent(eventType: string, options: TrackEventOptions = {}): void {
  if (!isAuthenticated || !eventType) return;

  const currentPath =
    options.path ??
    (typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '/');

  if (posthogActive && posthogClient) {
    try {
      // Never send personal names, free-text target labels, or query parameters to third-party PostHog
      posthogClient.capture(eventType, {
        target_type: options.targetType || undefined,
      });
    } catch {
      // Ignore PostHog capture errors.
    }
  }

  eventQueue.push({
    eventType,
    targetType: options.targetType || '',
    targetId: options.targetId || '',
    targetLabel: options.targetLabel || '',
    metadata: options.metadata || {},
    path: currentPath,
  });

  if (eventQueue.length >= IMMEDIATE_FLUSH_THRESHOLD) {
    flushQueue(false);
  } else {
    scheduleFlush();
  }
}
