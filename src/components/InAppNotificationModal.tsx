import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  X,
  Building2,
  FileText,
  CreditCard,
  Info,
} from 'lucide-react';
import { Ad, UserNotificationItem, UserProfile } from '../types';
import { markNotificationAsSeenLocally, markUserNotificationRead } from '../services/notificationService';

interface InAppNotificationModalProps {
  currentUser: UserProfile | null;
  notifications?: UserNotificationItem[];
  userAds?: Ad[];
  onEditAd?: (ad: Ad) => void;
  onSelectAdDetail?: (ad: Ad) => void;
  onOpenExtendModal?: (ad: Ad) => void;
  onBoostAd?: (ad: Ad) => void | Promise<void>;
  onOpenSubscriptions?: () => void;
  onOpenNotificationsTab?: () => void;
  onOpenCompanyPage?: (slugOrId: string) => void;
}

export const MAX_DURATION_MS = 6000;
const NOTIFICATION_DURATION_MS = MAX_DURATION_MS;
const MAX_SESSION_NOTIFICATIONS = 5;

function getPriorityRank(n: UserNotificationItem): number {
  if (
    n.severity === 'ERROR' ||
    n.type === 'AD_REJECTED' ||
    n.type === 'KYC_REJECTED' ||
    n.type === 'EMPLOYER_REJECTED' ||
    n.type === 'EMPLOYER_BADGE_PAUSED' ||
    n.type === 'PAYMENT_FAILED'
  ) {
    return 4;
  }
  if (
    n.severity === 'WARNING' ||
    n.type === 'AD_SUSPENDED' ||
    n.type === 'EXTENSION_REJECTED' ||
    n.type === 'PAYMENT_NEEDS_REVIEW' ||
    n.type === 'SUBSCRIPTION_EXPIRED' ||
    n.type === 'EMPLOYER_PROOF_GRACE' ||
    n.type === 'EMPLOYER_PROOF_EXPIRING'
  ) {
    return 3;
  }
  if (n.type === 'JOB_APPLICATION_RECEIVED' || n.type === 'ALERT_DIGEST') {
    return 2;
  }
  return 1;
}

export const InAppNotificationModal: React.FC<InAppNotificationModalProps> = ({
  currentUser,
  notifications = [],
  userAds = [],
  onEditAd,
  onSelectAdDetail,
  onOpenExtendModal,
  onOpenNotificationsTab,
  onOpenCompanyPage,
}) => {
  const [activeNotification, setActiveNotification] = useState<UserNotificationItem | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  const displayedSessionIdsRef = useRef<Set<string>>(new Set());
  const queueRef = useRef<UserNotificationItem[]>([]);
  const nextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expireTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remainingRef = useRef<number>(NOTIFICATION_DURATION_MS);
  const startedAtRef = useRef<number>(Date.now());
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (nextTimerRef.current) clearTimeout(nextTimerRef.current);
      if (expireTimerRef.current) clearTimeout(expireTimerRef.current);
    };
  }, []);

  // Réinitialiser la file lors d'un changement de compte
  useEffect(() => {
    displayedSessionIdsRef.current.clear();
    queueRef.current = [];
    setActiveNotification(null);
  }, [currentUser?.id]);

  const showNext = useCallback(() => {
    if (!isMountedRef.current) return;
    if (queueRef.current.length === 0) {
      setActiveNotification(null);
      return;
    }
    const next = queueRef.current.shift()!;
    displayedSessionIdsRef.current.add(next.id);
    if (currentUser?.id) {
      markNotificationAsSeenLocally(currentUser.id, next.id);
    }
    // Q2 & ANOM-04 : Ne JAMAIS marquer automatiquement comme lue au simple affichage pop-in.
    // La notification reste non lue jusqu'au clic explicite de l'utilisateur (« Voir le détail », « Marquer lu » ou « Tout lire »).
    remainingRef.current = NOTIFICATION_DURATION_MS;
    startedAtRef.current = Date.now();
    setActiveNotification(next);
  }, [currentUser?.id]);

  // Enfile uniquement les notifications non lues du serveur (jamais synthétisées côté client, jamais marquées lues sur simple affichage)
  useEffect(() => {
    if (!currentUser?.id || notifications.length === 0) return;

    const unread = notifications
      .filter((n) => !n.isRead && !displayedSessionIdsRef.current.has(n.id))
      .sort((a, b) => {
        const pDiff = getPriorityRank(b) - getPriorityRank(a);
        if (pDiff !== 0) return pDiff;
        return (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0);
      })
      .slice(0, MAX_SESSION_NOTIFICATIONS);

    for (const item of unread) {
      const alreadyQueued = queueRef.current.some((q) => q.id === item.id);
      if (!alreadyQueued && activeNotification?.id !== item.id) {
        queueRef.current.push(item);
      }
    }

    if (!activeNotification && queueRef.current.length > 0) {
      showNext();
    }
  }, [currentUser?.id, notifications, activeNotification, showNext]);

  const advanceAfterDelay = useCallback(() => {
    setActiveNotification(null);
    if (nextTimerRef.current) clearTimeout(nextTimerRef.current);
    nextTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) showNext();
    }, 1500);
  }, [showNext]);

  const handleDismiss = useCallback(
    (markAsRead = true) => {
      if (expireTimerRef.current) clearTimeout(expireTimerRef.current);
      if (activeNotification && markAsRead) {
        markUserNotificationRead(activeNotification.id).catch(() => {});
      }
      advanceAfterDelay();
    },
    [activeNotification, advanceAfterDelay]
  );

  // Minuteur 6s (MAX_DURATION_MS) avec pause au survol / focus
  useEffect(() => {
    if (!activeNotification) return;
    if (isPaused) {
      if (expireTimerRef.current) clearTimeout(expireTimerRef.current);
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedAtRef.current)
      );
      return;
    }

    startedAtRef.current = Date.now();
    expireTimerRef.current = setTimeout(() => {
      advanceAfterDelay();
    }, Math.max(200, remainingRef.current));

    return () => {
      if (expireTimerRef.current) clearTimeout(expireTimerRef.current);
    };
  }, [activeNotification, isPaused, advanceAfterDelay]);

  // Fermeture clavier Échap
  useEffect(() => {
    if (!activeNotification) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeNotification, handleDismiss]);

  if (!activeNotification) return null;

  const isError =
    activeNotification.severity === 'ERROR' ||
    activeNotification.type === 'AD_REJECTED' ||
    activeNotification.type === 'KYC_REJECTED' ||
    activeNotification.type === 'EMPLOYER_REJECTED';

  const handleAction = async () => {
    const n = activeNotification;
    handleDismiss(true);
    try {
      const matchedAd = n.adId ? userAds.find((a) => a.id === n.adId) : undefined;
      if (n.type === 'AD_REJECTED' && matchedAd && onEditAd) {
        onEditAd(matchedAd);
      } else if ((n.type === 'AD_EXPIRING_SOON' || n.type === 'AD_EXPIRED') && matchedAd && onOpenExtendModal) {
        onOpenExtendModal(matchedAd);
      } else if (n.type === 'AD_VALIDATED' && matchedAd && onSelectAdDetail) {
        onSelectAdDetail(matchedAd);
      } else if (n.companyId && n.type === 'EMPLOYER_VERIFIED' && onOpenCompanyPage) {
        onOpenCompanyPage(n.companyId);
      } else if (onOpenNotificationsTab) {
        onOpenNotificationsTab();
      }
    } catch (err) {
      console.warn('[InAppNotificationModal] Action error:', err);
    }
  };

  const Icon =
    activeNotification.type === 'ALERT_DIGEST'
      ? Sparkles
      : activeNotification.type.includes('APPLICATION')
      ? FileText
      : activeNotification.type.includes('EMPLOYER') || activeNotification.type.includes('COMPANY')
      ? Building2
      : activeNotification.type.includes('PAYMENT')
      ? CreditCard
      : isError
      ? XCircle
      : activeNotification.severity === 'WARNING'
      ? Clock
      : activeNotification.severity === 'SUCCESS'
      ? CheckCircle2
      : Info;

  const accentBg = isError
    ? 'border-rose-300 bg-rose-50 text-rose-950'
    : activeNotification.severity === 'WARNING'
    ? 'border-amber-300 bg-amber-50 text-amber-950'
    : activeNotification.severity === 'SUCCESS'
    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
    : 'border-sky-300 bg-sky-50 text-sky-950';

  return (
    <div
      className="fixed top-20 right-3 left-3 sm:left-auto sm:right-5 sm:w-96 z-40 pointer-events-auto animate-in slide-in-from-top-4 fade-in motion-reduce:animate-none"
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocus={() => setIsPaused(true)}
      onBlur={() => setIsPaused(false)}
    >
      <div className={`rounded-2xl border shadow-2xl overflow-hidden ${accentBg}`}>
        <div className="p-3.5 flex items-start gap-3">
          <Icon className="w-5 h-5 mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-black leading-snug">{activeNotification.title}</p>
            </div>
            <p className="text-[11px] leading-relaxed line-clamp-4 whitespace-pre-line opacity-90">
              {activeNotification.message}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleAction}
                className="text-[11px] font-black underline cursor-pointer"
              >
                Voir le détail
              </button>
              <button
                type="button"
                onClick={() => handleDismiss(true)}
                className="text-[11px] font-semibold opacity-75 hover:opacity-100 cursor-pointer"
              >
                Marquer lu
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleDismiss(false)}
            aria-label="Fermer la notification"
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="h-1 bg-black/10 overflow-hidden">
          <div
            className={`h-full bg-current opacity-40 motion-reduce:animate-none ${
              isPaused ? '' : 'animate-progress-shrink'
            }`}
            style={{ animationDuration: `${NOTIFICATION_DURATION_MS}ms` }}
          />
        </div>
      </div>
    </div>
  );
};
