import { httpsCallable } from 'firebase/functions';
import { functions } from '../services/firebase';

const MAX_BATCH_SIZE = 50;
const FLUSH_INTERVAL_MS = 12000;
const VISIBLE_MIN_MS = 1000;

const recordedSessionIds = new Set<string>();
const pendingQueue = new Set<string>();
const elementToAdId = new WeakMap<Element, string>();
const visibilityTimers = new Map<string, ReturnType<typeof setTimeout>>();

let observer: IntersectionObserver | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleBound = false;

export async function flushImpressionsNow(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingQueue.size === 0) return;

  const batch = Array.from(pendingQueue).slice(0, MAX_BATCH_SIZE);
  batch.forEach((id) => pendingQueue.delete(id));

  if (pendingQueue.size > 0) {
    scheduleFlush();
  }

  try {
    const fn = httpsCallable<{ adIds: string[] }, { success: boolean; counted: number }>(
      functions,
      'registerImpressions'
    );
    await fn({ adIds: batch });
  } catch {
    // Suivi non bloquant : ignorer les erreurs réseau ou mode hors ligne
  }
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushImpressionsNow();
  }, FLUSH_INTERVAL_MS);
}

function ensureLifecycleListeners(): void {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushImpressionsNow();
    }
  });
  window.addEventListener('pagehide', () => {
    void flushImpressionsNow();
  });
}

function getObserver(): IntersectionObserver | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return null;
  }
  if (observer) return observer;

  ensureLifecycleListeners();
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const adId = elementToAdId.get(entry.target);
        if (!adId || recordedSessionIds.has(adId)) continue;

        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (!visibilityTimers.has(adId)) {
            const t = setTimeout(() => {
              visibilityTimers.delete(adId);
              if (recordedSessionIds.has(adId)) return;
              recordedSessionIds.add(adId);
              pendingQueue.add(adId);
              if (pendingQueue.size >= MAX_BATCH_SIZE) {
                void flushImpressionsNow();
              } else {
                scheduleFlush();
              }
            }, VISIBLE_MIN_MS);
            visibilityTimers.set(adId, t);
          }
        } else {
          const existing = visibilityTimers.get(adId);
          if (existing) {
            clearTimeout(existing);
            visibilityTimers.delete(adId);
          }
        }
      }
    },
    { threshold: [0.5] }
  );

  return observer;
}

/**
 * Observe une carte d'annonce : compte une impression réelle si visible >= 50% pendant >= 1s.
 * Dédupliquée par session et envoyée par lots vers registerImpressions.
 */
export function observeAdImpression(el: Element | null, adId: string | undefined): () => void {
  if (!el || !adId || recordedSessionIds.has(adId)) return () => {};
  const obs = getObserver();
  if (!obs) return () => {};

  elementToAdId.set(el, adId);
  obs.observe(el);

  return () => {
    obs.unobserve(el);
    const existing = visibilityTimers.get(adId);
    if (existing) {
      clearTimeout(existing);
      visibilityTimers.delete(adId);
    }
  };
}
