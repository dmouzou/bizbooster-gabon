import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search,
  Filter,
  SlidersHorizontal,
  Building2,
  Car,
  Package,
  Briefcase,
  Layers,
  MapPin,
  CheckCircle2,
  Sparkles,
  ShieldCheck,
  User,
  ArrowLeft,
  ArrowRight,
  Clock,
  Grid,
  PlusCircle,
  ArrowUpDown,
  ArrowUp,
  AlertCircle,
  PartyPopper,
  List,
  Heart,
  BellPlus,
  Info,
  X,
} from 'lucide-react';
import { Header } from './components/Header';
import { CategoryBar } from './components/CategoryBar';
import { MobileArcCategoryMenu } from './components/MobileArcCategoryMenu';
import { UserPreferencesModal, UserPreferences } from './components/UserPreferencesModal';
import { InAppNotificationModal } from './components/InAppNotificationModal';
import { ImmobilierFilterBar } from './components/ImmobilierFilterBar';
import { VehiclesFilterBar } from './components/VehiclesFilterBar';
import { TutoringFilterBar } from './components/TutoringFilterBar';
import { NecrologieFilterBar } from './components/NecrologieFilterBar';
import { EmploiFilterBar } from './components/EmploiFilterBar';
import { CguModal } from './components/CguModal';
import { AdCard } from './components/AdCard';
import { AdCardCompact } from './components/AdCardCompact';
import { BottomTabBar, BottomNavTab } from './components/navigation/BottomTabBar';
import { CategoryChipsRow } from './components/navigation/CategoryChipsRow';
import { SearchRow } from './components/navigation/SearchRow';
import { ActiveFilterChips } from './components/ActiveFilterChips';
import { ExtendAdModal } from './components/ExtendAdModal';
import { ConfirmEditOnlineModal } from './components/ConfirmEditOnlineModal';
import { LogoutConfirmModal } from './components/LogoutConfirmModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastContainer, showToast as showGlobalToast } from './components/ui/Toast';
import { GlobalLoadingBar, ModalLoadingOverlay } from './components/ui/GlobalLoadingBar';
import { Skeleton } from './components/ui/Skeleton';
import { withGlobalLoading } from './utils/loadingManager';
import { BizboosterLogo } from './components/BizboosterLogo';
import { CatalogVipSwitch } from './components/CatalogVipSwitch';

// U3 : Rechargement automatique unique si un chunk JS périmé échoue après déploiement
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      const key = 'bizbooster_chunk_retry';
      if (typeof window !== 'undefined' && !sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}

// Lazy-loaded heavy modal components for bundle optimization (F3)
const AdDetailModal = lazyWithRetry(() => import('./components/AdDetailModal').then((m) => ({ default: m.AdDetailModal })));
const AdDetailPage = lazyWithRetry(() => import('./components/AdDetailPage').then((m) => ({ default: m.AdDetailPage })));
const FilterSheet = lazyWithRetry(() => import('./components/FilterSheet').then((m) => ({ default: m.FilterSheet })));
const PublishAdModal = lazyWithRetry(() => import('./components/PublishAdModal').then((m) => ({ default: m.PublishAdModal })));
const EditAdModal = lazyWithRetry(() => import('./components/EditAdModal').then((m) => ({ default: m.EditAdModal })));
const UserDashboard = lazyWithRetry(() => import('./components/UserDashboard').then((m) => ({ default: m.UserDashboard })));
const PhoneAuthModal = lazyWithRetry(() => import('./components/PhoneAuthModal').then((m) => ({ default: m.PhoneAuthModal })));
const UiKitchenSink = lazyWithRetry(() => import('./components/ui/UiKitchenSink').then((m) => ({ default: m.UiKitchenSink })));
const ComingSoonPage = lazyWithRetry(() => import('./components/ComingSoonPage').then((m) => ({ default: m.ComingSoonPage })));
const CompanyShowcasePage = lazyWithRetry(() => import('./components/CompanyShowcasePage').then((m) => ({ default: m.CompanyShowcasePage })));
const AlertSubscriptionModal = lazyWithRetry(() => import('./components/AlertSubscriptionModal').then((m) => ({ default: m.AlertSubscriptionModal })));
import { isAdOwner } from './utils/formatters';
import { normalizeJobSeekerSalary } from './utils/formatters';
import {
  sortAdsPersonalized,
  sortAdsRecent,
  sortAdsByPriceAsc,
  sortAdsByPriceDesc,
  recordCategoryInterest,
  hydratePersonalizationFromUser,
  clearLocalBrowsingPrefs,
  setPersonalizationSyncCallback,
  setPreferencesSyncCallback,
  setInMemorySelectedPreferences,
} from './utils/personalization';
import { GABON_PROVINCES } from './data/gabonLocations';
import { isAdVipCornerEligible, VIP_CORNER_INFO } from './utils/vipCorner';
import { AVIS_RECHERCHE_CATEGORIES, AUTRES_EMPLOIS_SUBCATEGORIES, BRIC_A_BRAC_CATEGORIES, EVENT_TYPES, MAIN_CATEGORY_LABELS } from './data/categoriesData';
import { filterCatalogAds, getSearchSuggestions, getZeroResultsFallbackSuggestions } from './utils/catalogSearchAndFilters';
import {
  Ad,
  JobAdKind,
  MainCategory,
  NecrologieMinistry,
  PaymentOperator,
  PropertyType,
  RollingStockCategory,
  TransactionType,
  TutoringAdKind,
  TutoringLevel,
  TutoringSubject,
  UserNotificationItem,
  UserProfile,
  isUserAdmin,
  isUserSuperAdmin,
} from './types';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, query, where, onSnapshot, doc, getDoc, setDoc, updateDoc, deleteDoc, increment, writeBatch, deleteField, arrayUnion, arrayRemove } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, clearLocalFirestoreCache } from './services/firebase';
import {
  consumeInterruptedPasswordResetFlag,
  isPasswordResetInProgress,
  isRegistrationInProgress,
} from './utils/authSession';
import { syncAppCheckRuntime } from './utils/appCheck';
import {
  DEFAULT_ALLOWED_AUTH_COUNTRIES,
  SupportedCountry,
  sanitizeAllowedAuthCountries,
} from './utils/phone';
import { isTestAd, isPublicCatalogAd, isEventPast, sanitizeAdForCreation, validateEventSchedule, getVisibleFavoriteIds } from './utils/ads';
import { isTestingBypassHost, resolveComingSoonFlag, shouldShowComingSoonPage } from './utils/comingSoon';
import { resolveAdViewsCount } from './utils/viewCounters';
import {
  markNotificationAsSeenLocally,
  rejectionNotifId,
  subscribeUserNotifications,
  fetchUnreadNotificationsCount,
} from './services/notificationService';
  // S-11 : Lazy-loading d'AdminApp pour ne pas livrer le bundle d'administration à tous les visiteurs
const AdminApp = lazyWithRetry(() => import('./AdminApp'));

interface PublicAppProps {
  currentUser: UserProfile | null;
  setCurrentUser: React.Dispatch<React.SetStateAction<UserProfile | null>>;
  authReady: boolean;
  profileError: string | null;
  setProfileError: React.Dispatch<React.SetStateAction<string | null>>;
  showTestAds: boolean;
  fcmVapidKey?: string;
  allowedAuthCountries?: SupportedCountry[];
  onSwitchToAdmin?: () => void;
}

// S-15 : Une seule écoute de profil utilisateur partagée entre le frontend et l'admin
function useUserProfile() {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    let unsubUserDoc: (() => void) | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let delay = 1000;
    let isCancelled = false;
    let lastHydratedPersonalizationKey = '';

    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }
      if (retryTimeout) {
        clearTimeout(retryTimeout);
        retryTimeout = null;
      }

      if (!fbUser) {
        setCurrentUser(null);
        setProfileError(null);
        setAuthReady(true);
        return;
      }

      // Sécurité P0 : si une réinitialisation mot de passe (étape 4) a été interrompue par un
      // rechargement de page, déconnecter immédiatement au lieu de laisser la session ouverte.
      if (consumeInterruptedPasswordResetFlag() && !isPasswordResetInProgress()) {
        signOut(auth).catch(() => {});
        setCurrentUser(null);
        setProfileError(null);
        setAuthReady(true);
        return;
      }

      const setupUserListener = () => {
        if (isCancelled) return;
        unsubUserDoc = onSnapshot(
          doc(db, 'users', fbUser.uid),
          (snap) => {
            delay = 1000;
            setAuthReady(true);
            setProfileError(null);
            // Ne jamais exposer le profil ni déclencher postLoginIntent pendant l'étape 4 du reset mot de passe
            if (isPasswordResetInProgress()) {
              setCurrentUser(null);
              return;
            }
            if (snap.exists()) {
              const data = (snap.data() || {}) as any;
              // B-16 & S-16: id est toujours strictement égal à fbUser.uid
              const profileWithId = {
                ...data,
                id: fbUser.uid,
              } as UserProfile;
              const personalizationKey = JSON.stringify({
                p: profileWithId.preferences || null,
                s: profileWithId.personalizationSignals || null,
              });
              if (lastHydratedPersonalizationKey !== personalizationKey) {
                lastHydratedPersonalizationKey = personalizationKey;
                hydratePersonalizationFromUser(profileWithId);
              }
              setCurrentUser(profileWithId);
            } else {
              // T12 : Si users/{uid} n'existe pas encore (inscription incomplète interrompue),
              // déconnecter la session et ne pas fabriquer de profil avec termsAccepted: true.
              // Exception : ne pas interrompre une inscription activement en cours à l'étape 3.
              if (!isRegistrationInProgress()) {
                signOut(auth).catch(() => {});
              }
              setCurrentUser(null);
            }
          },
          (err) => {
            console.error('User profile listener error:', err);
            setAuthReady(true);
            if (err.code === 'permission-denied') {
              setCurrentUser(null);
              setProfileError('Accès à votre profil refusé (permission-denied). Veuillez vous reconnecter.');
            } else {
              // MED-05 : Ne jamais fabriquer un faux profil minimal pouvant masquer un bannissement.
              // Conserver l'erreur affichable et réessayer avec backoff exponentiel.
              setCurrentUser((prev) => prev);
              setProfileError(
                'Connexion temporairement instable : impossible de charger votre profil. Nouvelle tentative en cours...'
              );

              if (unsubUserDoc) {
                unsubUserDoc();
                unsubUserDoc = null;
              }
              if (!isCancelled) {
                retryTimeout = setTimeout(() => {
                  delay = Math.min(delay * 2, 30000);
                  setupUserListener();
                }, delay);
              }
            }
          }
        );
      };

      setupUserListener();
    });

    return () => {
      isCancelled = true;
      unsubAuth();
      if (retryTimeout) clearTimeout(retryTimeout);
      if (unsubUserDoc) unsubUserDoc();
    };
  }, []);

  return { currentUser, setCurrentUser, authReady, profileError, setProfileError };
}

function PublicApp({
  currentUser,
  setCurrentUser,
  authReady,
  profileError,
  setProfileError,
  showTestAds,
  fcmVapidKey = '',
  allowedAuthCountries = DEFAULT_ALLOWED_AUTH_COUNTRIES,
  onSwitchToAdmin,
}: PublicAppProps) {
  const [postLoginIntent, setPostLoginIntent] = useState<'PUBLISH' | 'DASHBOARD' | null>(null);
  const [userNotifications, setUserNotifications] = useState<UserNotificationItem[]>([]);
  const [notifLimit, setNotifLimit] = useState<number>(40);
  const [exactUnreadCount, setExactUnreadCount] = useState<number | undefined>(undefined);
  const seenForegroundPushIdsRef = useRef<Set<string>>(new Set());
  const [dashboardInitialTab, setDashboardInitialTab] = useState<'ADS' | 'FAVORITES' | 'NOTIFICATIONS' | 'SUBSCRIPTIONS' | 'PROFILE'>('ADS');
  const VALID_MAIN_CATEGORIES: MainCategory[] = [
    'IMMOBILIER',
    'MATERIEL_ROULANT',
    'BRIC_A_BRAC',
    'EMPLOI',
    'COURS_A_DOMICILE',
    'NECROLOGIE',
    'AVIS_DE_RECHERCHE',
    'AUTRES_EMPLOIS',
    'EVENEMENTS',
  ];
  const initialSearchParams = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      return new URLSearchParams(window.location.search);
    } catch {
      return null;
    }
  }, []);
  const [verifiedEmployerOnly, setVerifiedEmployerOnly] = useState<boolean>(
    () => initialSearchParams?.get('verified') === '1'
  );
  const [isAlertModalOpen, setIsAlertModalOpen] = useState(false);
  const [companySlug, setCompanySlug] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const m = window.location.pathname.match(/^\/entreprise\/([^/]+)\/?$/);
      return m ? decodeURIComponent(m[1]) : null;
    }
    return null;
  });

  useEffect(() => {
    const tabParam = initialSearchParams?.get('tab');
    if (!tabParam || !currentUser?.id) return;
    if (tabParam === 'notifications') {
      setCompanySlug(null);
      setDashboardInitialTab('NOTIFICATIONS');
      setFrontendTab('user-dashboard');
    } else if (tabParam === 'subscriptions') {
      setCompanySlug(null);
      setDashboardInitialTab('SUBSCRIPTIONS');
      setFrontendTab('user-dashboard');
    } else {
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('tab');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch {}
  }, [currentUser?.id, initialSearchParams]);

  useEffect(() => {
    if (!currentUser?.id) {
      setUserNotifications([]);
      setExactUnreadCount(undefined);
      setNotifLimit(40);
      return;
    }
    const unsub = subscribeUserNotifications(
      currentUser.id,
      (items) => {
        setUserNotifications(items);
        if (items.length < notifLimit) {
          setExactUnreadCount(items.filter((n) => !n.isRead).length);
        } else {
          fetchUnreadNotificationsCount(currentUser.id)
            .then((c) => setExactUnreadCount(c))
            .catch(() => {});
        }
      },
      undefined,
      notifLimit
    );
    return () => unsub();
  }, [currentUser?.id, notifLimit]);

  useEffect(() => {
    const onPop = () => {
      const m = window.location.pathname.match(/^\/entreprise\/([^/]+)\/?$/);
      setCompanySlug(m ? decodeURIComponent(m[1]) : null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleOpenCompanyPage = (slugOrId: string) => {
    const clean = slugOrId.trim();
    if (!clean) return;
    setSelectedAdForDetail(null);
    setCompanySlug(clean);
    try {
      window.history.pushState({ companySlug: clean }, '', `/entreprise/${encodeURIComponent(clean)}`);
    } catch {}
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCloseCompanyPage = () => {
    setCompanySlug(null);
    try {
      window.history.pushState(null, '', '/');
    } catch {}
  };

  const [publicAds, setPublicAds] = useState<Ad[]>([]);
  const [isCatalogLoading, setIsCatalogLoading] = useState<boolean>(true);
  const [myAds, setMyAds] = useState<Ad[]>([]);
  const [isVipInfoModalOpen, setIsVipInfoModalOpen] = useState<boolean>(false);
  const [showWelcomeOfferModal, setShowWelcomeOfferModal] = useState<boolean>(false);

  // Affiche la boîte de dialogue d'Offre de Bienvenue après une inscription réussie
  useEffect(() => {
    if (!currentUser) return;
    if (
      currentUser.welcomePromoEligible !== true ||
      (currentUser.welcomePromoRemainingAds ?? 0) <= 0
    ) {
      return;
    }
    try {
      const justSignedUpUid = sessionStorage.getItem('bizbooster_just_signed_up');
      const seenKey = `bizbooster_welcome_offer_seen_${currentUser.id}`;
      if (justSignedUpUid === currentUser.id && localStorage.getItem(seenKey) !== '1') {
        sessionStorage.removeItem('bizbooster_just_signed_up');
        localStorage.setItem(seenKey, '1');
        setShowWelcomeOfferModal(true);
      }
    } catch {
      // ignore storage errors
    }
  }, [currentUser]);

  // Réception des notifications navigateur au premier plan (onglet ouvert)
  // ANOM-18 : Dédupliquer avec InAppNotificationModal si le notifId est déjà géré par user_notifications
  useEffect(() => {
    if (!currentUser?.id || !currentUser?.notificationPreferences?.browserPushEnabled) return;
    let active = true;
    let unsubscribe: (() => void) | null = null;
    import('./utils/webPush')
      .then(({ subscribeForegroundPush }) =>
        subscribeForegroundPush(auth.app, ({ title, body, notifId }) => {
          if (!active) return;
          if (notifId) {
            if (seenForegroundPushIdsRef.current.has(notifId)) return;
            seenForegroundPushIdsRef.current.add(notifId);
            // La bannière InAppNotificationModal affiche déjà la notification issue de user_notifications
            return;
          }
          showToast(`${title} — ${body}`);
        })
      )
      .then((unsub) => {
        if (active) {
          unsubscribe = unsub;
        } else {
          unsub();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [currentUser?.id, currentUser?.notificationPreferences?.browserPushEnabled]);

  // Everyone: ACTIVE ads only (with exponential backoff recovery on listener error)
  useEffect(() => {
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let delay = 1000;
    let unsub: (() => void) | null = null;
    let isCancelled = false;

    const setupListener = () => {
      if (isCancelled) return;
      const q = query(collection(db, 'ads'), where('status', '==', 'ACTIVE'));
      unsub = onSnapshot(
        q,
        (snap) => {
          delay = 1000;
          setPublicAds(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as Ad));
          setIsCatalogLoading(false);
        },
        (err) => {
          console.warn('Public ads listener error, retrying with backoff:', err);
          setIsCatalogLoading(false);
          if (unsub) {
            unsub();
            unsub = null;
          }
          if (!isCancelled) {
            retryTimeout = setTimeout(() => {
              delay = Math.min(delay * 2, 30000);
              setupListener();
            }, delay);
          }
        }
      );
    };

    setupListener();

    return () => {
      isCancelled = true;
      if (retryTimeout) clearTimeout(retryTimeout);
      if (unsub) unsub();
    };
  }, []);

  // Signed-in advertiser: their own ads in every status (with exponential backoff recovery)
  useEffect(() => {
    if (!currentUser) {
      setMyAds([]);
      return;
    }
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let delay = 1000;
    let unsub: (() => void) | null = null;
    let isCancelled = false;

    const setupListener = () => {
      if (isCancelled) return;
      const q = query(collection(db, 'ads'), where('userId', '==', currentUser.id));
      unsub = onSnapshot(
        q,
        (snap) => {
          delay = 1000;
          setMyAds(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as Ad));
        },
        (err) => {
          console.warn('My ads listener error, retrying with backoff:', err);
          if (unsub) {
            unsub();
            unsub = null;
          }
          if (!isCancelled) {
            retryTimeout = setTimeout(() => {
              delay = Math.min(delay * 2, 30000);
              setupListener();
            }, delay);
          }
        }
      );
    };

    setupListener();

    return () => {
      isCancelled = true;
      if (retryTimeout) clearTimeout(retryTimeout);
      if (unsub) unsub();
    };
  }, [currentUser?.id]);

  // showTestAds is managed in App() via settings/public_config so Coming Soon and public_config share one listener.

  // Local views overrides for instant UI updates & non-duplicated views tracking
  const [localViewOverrides, setLocalViewOverrides] = useState<Record<string, number>>({});
  const [ownerCounterViews, setOwnerCounterViews] = useState<Record<string, number>>({});
  const [testAds, setTestAds] = useState<Ad[]>([]);

  const myAdIdsKey = useMemo(
    () => Array.from(new Set(myAds.map((a) => a.id))).sort().join(','),
    [myAds]
  );
  const myAdIds = useMemo(() => (myAdIdsKey ? myAdIdsKey.split(',') : []), [myAdIdsKey]);

  // F6 : Écoute en temps réel de ad_counters/{adId} pour les annonces de l'utilisateur connecté
  useEffect(() => {
    if (!currentUser || myAdIds.length === 0) {
      setOwnerCounterViews({});
      return;
    }

    const activeIds = new Set(myAdIds);
    setOwnerCounterViews((prev) => {
      const next: Record<string, number> = {};
      for (const id of Object.keys(prev)) {
        if (activeIds.has(id)) {
          next[id] = prev[id];
        }
      }
      return next;
    });

    const unsubs = myAdIds.map((adId) =>
      onSnapshot(
        doc(db, 'ad_counters', adId),
        (snap) => {
          const rawViews = snap.exists() ? snap.data()?.views : 0;
          const count = typeof rawViews === 'number' ? rawViews : 0;
          setOwnerCounterViews((prev) => (prev[adId] === count ? prev : { ...prev, [adId]: count }));
        },
        (err) => {
          console.warn('Owner ad_counters listener error:', err);
        }
      )
    );

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [currentUser, myAdIds]);

  // Dynamically load initial demonstration ads ONLY when showTestAds is active (F2)
  useEffect(() => {
    if (showTestAds) {
      import('./data/initialAds').then((mod) => setTestAds(mod.INITIAL_ADS));
    } else {
      setTestAds([]);
    }
  }, [showTestAds]);

  // Merge initial demonstration ads with live Firestore publicAds and myAds
  const ads = useMemo(() => {
    const map = new Map<string, Ad>();
    const now = Date.now();

    // 1. Initial test ads (Point 3: strictly active, non-expired, and ONLY if showTestAds is ON)
    if (showTestAds && testAds.length > 0) {
      testAds
        .filter((a) => a.status === 'ACTIVE' && new Date(a.expiresAt).getTime() > now && !isEventPast(a, now))
        .forEach((a) => map.set(a.id, a));
    }

    // 2. Real-time active public ads from Firestore (filtered if test ads are disabled)
    publicAds
      .filter((a) => isPublicCatalogAd(a, showTestAds, now))
      .forEach((a) => map.set(a.id, a));

    // 3. Current user's own ads from Firestore (even if PENDING_REVIEW or EXPIRED, for dashboard management)
    myAds.forEach((a) => map.set(a.id, a));

    const isCurrentUserVerified = currentUser?.idVerificationStatus === 'VERIFIED' || 
      !!currentUser?.idVerifiedAt || 
      currentUser?.isExempt || 
      currentUser?.exemptFromPaymentAndKyc;

    return Array.from(map.values()).map((a) => {
      // Demandeurs d'emploi : l'ancien salaire maximum est repris comme minimum souhaité
      let currentAd = normalizeJobSeekerSalary(a);
      // Point 2: Verified badge must also appear on VIP partners ads
      if (currentAd.isOwnerVip) {
        currentAd = { ...currentAd, isOwnerVerified: true };
      }
      if (isCurrentUserVerified && isAdOwner(currentAd, currentUser)) {
        currentAd = {
          ...currentAd,
          isOwnerVerified: true,
          isOwnerVip: currentAd.isOwnerVip || Boolean(currentUser?.isExempt || currentUser?.exemptFromPaymentAndKyc)
        };
      }
      const mergedViews = resolveAdViewsCount(currentAd, ownerCounterViews, localViewOverrides);
      if (mergedViews !== (currentAd.viewsCount || 0)) {
        return { ...currentAd, viewsCount: mergedViews };
      }
      return currentAd;
    });
  }, [publicAds, myAds, ownerCounterViews, localViewOverrides, currentUser, showTestAds, testAds]);

  // Frontend Tab State: 'catalog' | 'user-dashboard'
  const [frontendTab, setFrontendTab] = useState<'catalog' | 'user-dashboard'>('catalog');

  // Filter States for Frontend (synchronisés avec URLSearchParams - SEARCH-04)
  const [activeCategory, setActiveCategory] = useState<MainCategory | 'ALL'>(() => {
    const raw = initialSearchParams?.get('cat');
    return raw && (VALID_MAIN_CATEGORIES as string[]).includes(raw) ? (raw as MainCategory) : 'ALL';
  });
  const [searchQuery, setSearchQuery] = useState<string>(() => initialSearchParams?.get('q') || '');
  const [showTopSearchBar, setShowTopSearchBar] = useState(true);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const topSearchInputRef = useRef<HTMLInputElement>(null);
  const searchResultsHeaderRef = useRef<HTMLDivElement>(null);
  const prevSearchWasEmptyRef = useRef(true);
  const [isFavoritesOnly, setIsFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'compact'>('grid');
  const ADS_PER_PAGE = 48;
  const [currentPage, setCurrentPage] = useState<number>(() => {
    const raw = Number(initialSearchParams?.get('page'));
    return Number.isInteger(raw) && raw >= 1 ? raw : 1;
  });
  const skipInitialPageResetRef = useRef(true);

  // Immobilier specific filters
  const [immoProvince, setImmoProvince] = useState('');
  const [immoCity, setImmoCity] = useState('');
  const [immoNeighborhood, setImmoNeighborhood] = useState('');
  const [immoTransaction, setImmoTransaction] = useState<TransactionType | 'ALL'>('ALL');
  const [immoPropertyType, setImmoPropertyType] = useState<PropertyType | 'ALL'>('ALL');

  // Matériel Roulant specific filters
  const [vehicleSubcategory, setVehicleSubcategory] = useState<RollingStockCategory | 'ALL'>('ALL');
  const [vehicleBrand, setVehicleBrand] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleTransaction, setVehicleTransaction] = useState<TransactionType | 'ALL'>('ALL');
  const [vehicleProvince, setVehicleProvince] = useState('');
  const [vehicleCity, setVehicleCity] = useState('');

  // Bric-à-Brac & Localisation générique (Bric-à-Brac / Avis / Autres Emplois / Événements)
  const [bricCategory, setBricCategory] = useState<string>('ALL');
  const [extraProvince, setExtraProvince] = useState('');
  const [extraCity, setExtraCity] = useState('');

  // Global transaction, location & price range filters
  const [globalTransaction, setGlobalTransaction] = useState<TransactionType | 'ALL'>('ALL');
  const [globalProvince, setGlobalProvince] = useState('');
  const [globalCity, setGlobalCity] = useState('');
  const [priceMin, setPriceMin] = useState<string>(() => initialSearchParams?.get('pmin') || '');
  const [priceMax, setPriceMax] = useState<string>(() => initialSearchParams?.get('pmax') || '');

  // Cours à domicile specific filters (Point 9)
  const [tutoringKind, setTutoringKind] = useState<TutoringAdKind | 'ALL'>('ALL');
  const [tutoringSubject, setTutoringSubject] = useState<TutoringSubject | 'ALL'>('ALL');
  const [tutoringLevel, setTutoringLevel] = useState<TutoringLevel | 'ALL'>('ALL');
  const [tutoringProvince, setTutoringProvince] = useState('');
  const [tutoringCity, setTutoringCity] = useState('');

  // Nécrologie specific filters (Point 8)
  const [necroMinistry, setNecroMinistry] = useState<NecrologieMinistry | 'ALL'>('ALL');
  const [necroProvince, setNecroProvince] = useState('');
  const [necroCity, setNecroCity] = useState('');

  // Emploi specific filters (Point 8: Distinction Offre vs Demande)
  const [emploiJobKind, setEmploiJobKind] = useState<JobAdKind | 'ALL'>('ALL');
  const [emploiJobType, setEmploiJobType] = useState<string>('ALL');
  const [emploiProvince, setEmploiProvince] = useState('');
  const [emploiCity, setEmploiCity] = useState('');

  // Coin VIP (Point 4)
  const [isVipCornerActive, setIsVipCornerActive] = useState<boolean>(
    () => initialSearchParams?.get('vip') === '1'
  );

  // Avis de recherche specific filters (Point 2)
  const [avisFilterCategory, setAvisFilterCategory] = useState<string>('ALL');

  // Autres Emplois specific filters (Point 2)
  const [autresEmploisFilterSub, setAutresEmploisFilterSub] = useState<string>('ALL');

  // Événements specific filters
  const [eventFilterType, setEventFilterType] = useState<string>('ALL');

  // Modals and Sheets state
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [isCguModalOpen, setIsCguModalOpen] = useState(false);
  const [isPhoneAuthOpen, setIsPhoneAuthOpen] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [isMobileArcMenuOpen, setIsMobileArcMenuOpen] = useState(false);
  
  // Point 3: Modal de préférences s'affiche après minimum 15s, uniquement dans l'espace catalogue et si aucun autre onglet/modale n'est ouvert
  const [isPrefModalOpen, setIsPrefModalOpen] = useState<boolean>(false);
  const [has15SecondsElapsed, setHas15SecondsElapsed] = useState(false);
  const prefModalAttemptedRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setHas15SecondsElapsed(true);
    }, 15000); // 15 secondes minimum
    return () => clearTimeout(timer);
  }, []);

  const [authTriggerPurpose, setAuthTriggerPurpose] = useState<'PUBLISH' | 'DASHBOARD'>('DASHBOARD');
  const [selectedAdForDetail, setSelectedAdForDetail] = useState<Ad | null>(null);
  const [selectedAdForExtend, setSelectedAdForExtend] = useState<Ad | null>(null);
  const [adToEdit, setAdToEdit] = useState<Ad | null>(null);
  const [adPendingEditConfirm, setAdPendingEditConfirm] = useState<Ad | null>(null);

  // Responsive desktop detection for AdDetailModal vs mobile AdDetailPage
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1024);
  useEffect(() => {
    const handleResize = () => setIsDesktop(window.innerWidth >= 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Scroll position retention for catalogue and ad detail navigation
  const catalogScrollPosRef = useRef(0);
  const savedDetailScrollYRef = useRef<number | null>(null);
  const prevFrontendTabRef = useRef(frontendTab);

  // Point 6: Bouton retour en haut de page dans l'espace catalogue
  const [showScrollTop, setShowScrollTop] = useState(false);
  useEffect(() => {
    const handleScroll = () => {
      if (frontendTab === 'catalog') {
        catalogScrollPosRef.current = window.scrollY;
        // Déclenchement après avoir défilé 3 à 5 annonces (~750px)
        setShowScrollTop(window.scrollY > 750);
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [frontendTab]);

  // Barre de recherche en haut de l'ecran (affiche a l'en-tete ou lors du retour vers l'en-tete)
  useEffect(() => {
    let lastScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
    let ticking = false;

    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentScrollY = window.scrollY;

          // Toujours afficher en haut de page (a l'en-tete)
          if (currentScrollY <= 80) {
            setShowTopSearchBar(true);
          } else if (isSearchFocused || searchQuery.trim().length > 0) {
            // Maintenir affiche si la recherche est active ou a le focus
            setShowTopSearchBar(true);
          } else if (currentScrollY < lastScrollY - 10) {
            // Defilement vers le haut (revient a l'en-tete de la page)
            setShowTopSearchBar(true);
          } else if (currentScrollY > lastScrollY + 10 && currentScrollY > 150) {
            // Defilement vers le bas dans le catalogue
            setShowTopSearchBar(false);
          }

          lastScrollY = currentScrollY;
          ticking = false;
        });
        ticking = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [isSearchFocused, searchQuery]);

  // Restore scroll position when returning to catalogue
  useEffect(() => {
    if (prevFrontendTabRef.current !== 'catalog' && frontendTab === 'catalog') {
      const targetPos = catalogScrollPosRef.current;
      if (targetPos > 0) {
        requestAnimationFrame(() => {
          window.scrollTo({ top: targetPos, behavior: 'instant' });
          document.documentElement.scrollTop = targetPos;
          document.body.scrollTop = targetPos;
        });
        const timer1 = setTimeout(() => {
          window.scrollTo({ top: targetPos, behavior: 'instant' });
        }, 40);
        const timer2 = setTimeout(() => {
          window.scrollTo({ top: targetPos, behavior: 'instant' });
        }, 120);
        return () => {
          clearTimeout(timer1);
          clearTimeout(timer2);
        };
      }
    }
    prevFrontendTabRef.current = frontendTab;
  }, [frontendTab]);

  // Retour immédiat en haut de page sans traverser tout le site
  const scrollToTopInstant = () => {
    try {
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, 0);
    }
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };

  // Point 2 & Phase 4: Rafraîchissement au changement de créneau (12 min) ou au retour sur l'onglet
  const [personalizationTick, setPersonalizationTick] = useState(0);
  useEffect(() => {
    const SLOT_DURATION_MS = 12 * 60 * 1000;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const scheduleNextSlot = () => {
      const now = Date.now();
      const delay = SLOT_DURATION_MS - (now % SLOT_DURATION_MS);
      timerId = setTimeout(() => {
        setPersonalizationTick((t) => t + 1);
        scheduleNextSlot();
      }, delay);
    };
    scheduleNextSlot();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setPersonalizationTick((t) => t + 1);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (timerId) clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Favorites & preferences management (30-day skip / permanent save in localStorage for guests; persisted in Firestore for signed-in users)
  const GUEST_PREFS_STATE_KEY = 'bizbooster_guest_prefs_state_v1';
  const GUEST_PREFS_SKIP_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 jours
  const [guestFavoriteIds, setGuestFavoriteIds] = useState<string[]>([]);
  const guestFavoriteIdsRef = useRef<string[]>([]);
  const [guestPreferencesHandled, setGuestPreferencesHandled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const raw = window.localStorage.getItem(GUEST_PREFS_STATE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { status?: string; skippedAtMs?: number };
      if (parsed?.status === 'saved') return true;
      if (parsed?.status === 'skipped' && typeof parsed.skippedAtMs === 'number') {
        return Date.now() - parsed.skippedAtMs < GUEST_PREFS_SKIP_COOLDOWN_MS;
      }
      return false;
    } catch {
      return false;
    }
  });

  // Merge any guest session favorites into Firestore once the user signs in
  useEffect(() => {
    if (!currentUser?.id) return;
    const sessionGuestFavs = guestFavoriteIdsRef.current;
    if (sessionGuestFavs.length > 0) {
      const existingFavs = currentUser.favoriteAdIds || [];
      const merged = Array.from(new Set([...existingFavs, ...sessionGuestFavs]));
      guestFavoriteIdsRef.current = [];
      setGuestFavoriteIds([]);
      if (merged.length !== existingFavs.length) {
        updateDoc(doc(db, 'users', currentUser.id), { favoriteAdIds: merged }).catch(() => {});
      }
    }
  }, [currentUser?.id]);

  // Sync personalization signals & guest preferences to Firestore (debounced) for signed-in users only
  useEffect(() => {
    if (!currentUser?.id) {
      hydratePersonalizationFromUser(null);
      setPersonalizationSyncCallback(null);
      setPreferencesSyncCallback(null);
      return;
    }
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    setPersonalizationSyncCallback((signals) => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        updateDoc(doc(db, 'users', currentUser.id), {
          personalizationSignals: signals,
        }).catch(() => {});
      }, 1200);
    });
    setPreferencesSyncCallback((mergedPrefs) => {
      updateDoc(doc(db, 'users', currentUser.id), {
        preferences: mergedPrefs,
      }).catch(() => {});
    });
    hydratePersonalizationFromUser(currentUser);
    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      setPersonalizationSyncCallback(null);
      setPreferencesSyncCallback(null);
    };
  }, [currentUser?.id]);

  const activeFavoriteIds = useMemo(() => {
    if (currentUser) {
      return currentUser.favoriteAdIds || [];
    }
    return guestFavoriteIds;
  }, [currentUser, guestFavoriteIds]);

  // Compteur et liste des favoris : uniquement les annonces encore consultables
  const visibleFavoriteIds = useMemo(
    () => getVisibleFavoriteIds(ads, activeFavoriteIds, showTestAds),
    [ads, activeFavoriteIds, showTestAds, personalizationTick]
  );

  const userAds = useMemo(() => {
    if (!currentUser) return [];
    return ads.filter((ad) => isAdOwner(ad, currentUser) || (ad.userId && ad.userId === currentUser.id));
  }, [ads, currentUser]);

  const handleToggleFavorite = async (adId: string) => {
    const isFav = activeFavoriteIds.includes(adId);
    const prevFavs = activeFavoriteIds;
    const newFavs = isFav
      ? activeFavoriteIds.filter((id) => id !== adId)
      : [...activeFavoriteIds, adId];

    if (currentUser) {
      const updatedUser: UserProfile = {
        ...currentUser,
        favoriteAdIds: newFavs,
      };
      setCurrentUser(updatedUser);
      showToast(isFav ? 'Annonce retirée de vos favoris' : 'Annonce ajoutée à vos favoris ❤️');
      try {
        await updateDoc(doc(db, 'users', currentUser.id), {
          favoriteAdIds: isFav ? arrayRemove(adId) : arrayUnion(adId),
        });
      } catch (err) {
        console.error('Error saving favorite to Firestore, rolling back:', err);
        setCurrentUser((prev) => (prev ? { ...prev, favoriteAdIds: prevFavs } : null));
        showToast('Impossible de synchroniser vos favoris. Modification annulée.');
      }
    } else {
      guestFavoriteIdsRef.current = newFavs;
      setGuestFavoriteIds(newFavs);
      if (!isFav) {
        showToast('Annonce ajoutée à vos favoris ❤️ (Connectez-vous pour les sauvegarder sur votre compte)');
      } else {
        showToast('Annonce retirée de vos favoris');
      }
    }
  };

  // Deep-linking for shared ad (U5 : prise en charge directe via getDoc si absent du flux et message introuvable)
  useEffect(() => {
    let cancelled = false;

    const checkUrlForAd = async () => {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const adIdFromQuery = searchParams.get('ad');
        const hash = window.location.hash;
        const adIdFromHash = hash.startsWith('#ad-')
          ? hash.replace(/^#ad-/, '')
          : (hash.startsWith('#') && hash.length > 1 ? hash.slice(1) : null);
        const targetAdId = (adIdFromQuery || adIdFromHash || '').trim();

        if (!targetAdId) {
          setSelectedAdForDetail((curr) => {
            if (curr && savedDetailScrollYRef.current !== null) {
              const targetY = savedDetailScrollYRef.current;
              requestAnimationFrame(() => {
                window.scrollTo({ top: targetY, behavior: 'instant' });
              });
            }
            return null;
          });
          return;
        }

        const matchedAd = ads.find((a) => a.id === targetAdId);
        if (matchedAd) {
          setSelectedAdForDetail(matchedAd);
          setFrontendTab('catalog');
          return;
        }

        // Repli direct Firestore (pour liens partagés avant chargement complet ou hors liste initiale)
        try {
          const snap = await withGlobalLoading(
            getDoc(doc(db, 'ads', targetAdId)),
            "Chargement de l'annonce..."
          );
          if (cancelled) return;
          if (snap.exists()) {
            const loadedAd = { id: snap.id, ...(snap.data() as any) } as Ad;
            if (loadedAd.status === 'ACTIVE' || isAdOwner(loadedAd, currentUser)) {
              setSelectedAdForDetail(loadedAd);
              setFrontendTab('catalog');
              return;
            }
          }
          showToast('Annonce introuvable ou expirée.');
        } catch {
          if (!cancelled) showToast('Annonce introuvable ou inaccessible.');
        }
      } catch (err) {
        console.error('Error parsing shared ad URL:', err);
      }
    };

    checkUrlForAd();
    window.addEventListener('popstate', checkUrlForAd);
    return () => {
      cancelled = true;
      window.removeEventListener('popstate', checkUrlForAd);
    };
  }, [ads, currentUser]);

  // Point 3: Affichage de la modale de préférences uniquement après 15s ET une fois authReady connu
  useEffect(() => {
    if (!authReady || !has15SecondsElapsed || prefModalAttemptedRef.current) return;
    const hasConfiguredPrefs = currentUser
      ? Boolean(currentUser.preferences?.configuredAt || currentUser.preferences?.skipped)
      : guestPreferencesHandled;
    if (hasConfiguredPrefs) {
      prefModalAttemptedRef.current = true;
      return;
    }

    const hasOtherModalOrTabOpen = Boolean(
      frontendTab !== 'catalog' ||
      selectedAdForDetail ||
      selectedAdForExtend ||
      adToEdit ||
      adPendingEditConfirm ||
      isPublishModalOpen ||
      isCguModalOpen ||
      isPhoneAuthOpen ||
      isLogoutConfirmOpen ||
      isMobileArcMenuOpen
    );

    if (!hasOtherModalOrTabOpen) {
      prefModalAttemptedRef.current = true;
      setIsPrefModalOpen(true);
    }
  }, [
    authReady,
    has15SecondsElapsed,
    currentUser,
    guestPreferencesHandled,
    frontendTab,
    selectedAdForDetail,
    selectedAdForExtend,
    adToEdit,
    adPendingEditConfirm,
    isPublishModalOpen,
    isCguModalOpen,
    isPhoneAuthOpen,
    isLogoutConfirmOpen,
    isMobileArcMenuOpen,
  ]);

  const handleCloseAdDetail = () => {
    setSelectedAdForDetail(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('ad');
      url.hash = '';
      const cleanUrl = url.pathname + (url.search ? url.search : '');
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // ignore
    }
    if (savedDetailScrollYRef.current !== null) {
      const targetY = savedDetailScrollYRef.current;
      requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'instant' });
      });
    }
  };

  // Étape 3.3 (O-08, C-03) : Compteur de vues séparé ad_counters/{id} lu uniquement par la fiche annonce
  const [detailCounterViews, setDetailCounterViews] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedAdForDetail?.id) {
      setDetailCounterViews(null);
      return;
    }
    const counterRef = doc(db, 'ad_counters', selectedAdForDetail.id);
    const unsubscribe = onSnapshot(
      counterRef,
      (snap) => {
        if (snap.exists()) {
          const val = Number(snap.data()?.views || 0);
          if (val > 0) setDetailCounterViews(val);
        }
      },
      () => {
        // Ignorer silencieusement si hors ligne ou compteur inexistant
      }
    );
    return () => unsubscribe();
  }, [selectedAdForDetail?.id]);

  // Computed selected ad with freshest views count
  const activeSelectedAd = useMemo(() => {
    if (!selectedAdForDetail) return null;
    const found = ads.find((a) => a.id === selectedAdForDetail.id);
    const maxViews = Math.max(
      found?.viewsCount || 0,
      selectedAdForDetail.viewsCount || 0,
      detailCounterViews || 0
    );
    return found
      ? { ...found, viewsCount: maxViews }
      : { ...selectedAdForDetail, viewsCount: maxViews };
  }, [ads, selectedAdForDetail, detailCounterViews]);

  // Show quick toast notification via shared ToastContainer
  const showToast = (msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    showGlobalToast(msg, type);
  };

  // Total active (publicly visible) ads count (strictly active & non-expired & excluding test ads if OFF)
  const activeAdsCount = useMemo(() => {
    const now = Date.now();
    return ads.filter((ad) => isPublicCatalogAd(ad, showTestAds, now)).length;
  }, [ads, showTestAds]);

  // Category counts calculation for ACTIVE and non-expired ads only (general visitors)
  const categoryCounts = useMemo(() => {
    const now = Date.now();
    const counts: Record<MainCategory | 'ALL', number> = {
      ALL: 0,
      IMMOBILIER: 0,
      MATERIEL_ROULANT: 0,
      BRIC_A_BRAC: 0,
      EMPLOI: 0,
      COURS_A_DOMICILE: 0,
      NECROLOGIE: 0,
      AVIS_DE_RECHERCHE: 0,
      AUTRES_EMPLOIS: 0,
      EVENEMENTS: 0,
    };
    ads.forEach((ad) => {
      if (isPublicCatalogAd(ad, showTestAds, now)) {
        counts.ALL++;
        if (counts[ad.mainCategory] !== undefined) {
          counts[ad.mainCategory]++;
        }
      }
    });
    return counts;
  }, [ads, showTestAds]);

  // VIP Corner Ads count (Point 4: restricted to Immobilier & Matériel Roulant)
  const vipAdsCount = useMemo(() => {
    const now = Date.now();
    return ads.filter(
      (ad) =>
        isPublicCatalogAd(ad, showTestAds, now) &&
        isAdVipCornerEligible(ad) &&
        (ad.mainCategory === 'IMMOBILIER' || ad.mainCategory === 'MATERIEL_ROULANT')
    ).length;
  }, [ads, showTestAds]);

  // Feed Sort Mode: 'RECOMMENDED' | 'RECENT' | 'PRICE_ASC' | 'PRICE_DESC' | 'POPULAR'
  type CatalogSortOption = 'RECOMMENDED' | 'RECENT' | 'PRICE_ASC' | 'PRICE_DESC' | 'POPULAR';
  const VALID_SORT_MODES: CatalogSortOption[] = ['RECOMMENDED', 'RECENT', 'PRICE_ASC', 'PRICE_DESC', 'POPULAR'];
  const [feedSortMode, setFeedSortMode] = useState<CatalogSortOption>(() => {
    const raw = initialSearchParams?.get('sort');
    return raw && (VALID_SORT_MODES as string[]).includes(raw) ? (raw as CatalogSortOption) : 'RECOMMENDED';
  });

  // Suggestions rapides de la barre de recherche (alignées sur les filtres globaux actifs, toutes rubriques)
  const searchSuggestions = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      return { totalMatches: 0, matchingCategories: [], topAds: [] };
    }
    const basePool = filterCatalogAds(
      ads,
      {
        activeCategory,
        searchQuery: '',
        isVipCornerActive,
        isFavoritesOnly,
        verifiedEmployerOnly,
        globalTransaction,
        globalProvince,
        globalCity,
        priceMin,
        priceMax,
        immoTransaction,
        immoPropertyType,
        immoProvince,
        immoCity,
        immoNeighborhood,
        vehicleSubcategory,
        vehicleBrand,
        vehicleModel,
        vehicleTransaction,
        vehicleProvince,
        vehicleCity,
        bricCategory,
        extraProvince,
        extraCity,
        emploiJobKind,
        emploiJobType,
        emploiProvince,
        emploiCity,
        tutoringKind,
        tutoringSubject,
        tutoringLevel,
        tutoringProvince,
        tutoringCity,
        necroMinistry,
        avisFilterCategory,
        autresEmploisFilterSub,
        eventFilterType,
      },
      { showTestAds, favoriteIds: activeFavoriteIds }
    );
    return getSearchSuggestions(basePool, searchQuery, {
      showTestAds,
      activeCategory,
      maxAds: 5,
      maxCategories: 4,
    });
  }, [
    ads,
    searchQuery,
    showTestAds,
    activeCategory,
    isVipCornerActive,
    isFavoritesOnly,
    verifiedEmployerOnly,
    globalTransaction,
    globalProvince,
    globalCity,
    priceMin,
    priceMax,
    immoTransaction,
    immoPropertyType,
    immoProvince,
    immoCity,
    immoNeighborhood,
    vehicleSubcategory,
    vehicleBrand,
    vehicleModel,
    vehicleTransaction,
    vehicleProvince,
    vehicleCity,
    bricCategory,
    extraProvince,
    extraCity,
    emploiJobKind,
    emploiJobType,
    emploiProvince,
    emploiCity,
    tutoringKind,
    tutoringSubject,
    tutoringLevel,
    tutoringProvince,
    tutoringCity,
    necroMinistry,
    avisFilterCategory,
    autresEmploisFilterSub,
    eventFilterType,
    activeFavoriteIds,
    personalizationTick,
  ]);

  // Suggestions « Voir plutôt » (annonces boostées et comptes VIP à égalité) si 0 résultat
  const zeroResultsSuggestions = useMemo(
    () =>
      getZeroResultsFallbackSuggestions(ads, {
        activeCategory,
        showTestAds,
        limit: 8,
      }),
    [ads, activeCategory, showTestAds, personalizationTick]
  );

  // Public Catalog Filtering engine (ONLY ACTIVE AND NON-EXPIRED APPROVED ADS)
  const filteredAds = useMemo(() => {
    const now = Date.now();
    const list = filterCatalogAds(
      ads,
      {
        activeCategory,
        searchQuery,
        isVipCornerActive,
        isFavoritesOnly,
        verifiedEmployerOnly,
        globalTransaction,
        globalProvince,
        globalCity,
        priceMin,
        priceMax,
        immoTransaction,
        immoPropertyType,
        immoProvince,
        immoCity,
        immoNeighborhood,
        vehicleSubcategory,
        vehicleBrand,
        vehicleModel,
        vehicleTransaction,
        vehicleProvince,
        vehicleCity,
        bricCategory,
        extraProvince,
        extraCity,
        emploiJobKind,
        emploiJobType,
        emploiProvince,
        emploiCity,
        tutoringKind,
        tutoringSubject,
        tutoringLevel,
        tutoringProvince,
        tutoringCity,
        necroMinistry,
        avisFilterCategory,
        autresEmploisFilterSub,
        eventFilterType,
      },
      {
        showTestAds,
        favoriteIds: activeFavoriteIds,
        now,
      }
    );

    // Requirement 5 & Point 2: Personalization, recency and dynamic sort options
    if (feedSortMode === 'RECOMMENDED') {
      return sortAdsPersonalized(list, activeFavoriteIds, Date.now(), searchQuery);
    } else if (feedSortMode === 'RECENT') {
      return sortAdsRecent(list, Date.now(), activeFavoriteIds, searchQuery);
    } else if (feedSortMode === 'PRICE_ASC') {
      return sortAdsByPriceAsc(list);
    } else if (feedSortMode === 'PRICE_DESC') {
      return sortAdsByPriceDesc(list);
    } else if (feedSortMode === 'POPULAR') {
      return [...list].sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0));
    }
    return list;
  }, [
    ads,
    feedSortMode,
    activeCategory,
    isVipCornerActive,
    avisFilterCategory,
    autresEmploisFilterSub,
    eventFilterType,
    searchQuery,
    globalTransaction,
    globalProvince,
    globalCity,
    priceMin,
    priceMax,
    immoTransaction,
    immoProvince,
    immoCity,
    immoNeighborhood,
    immoPropertyType,
    vehicleSubcategory,
    vehicleBrand,
    vehicleModel,
    vehicleTransaction,
    vehicleProvince,
    vehicleCity,
    bricCategory,
    extraProvince,
    extraCity,
    tutoringKind,
    tutoringSubject,
    tutoringLevel,
    tutoringProvince,
    tutoringCity,
    necroMinistry,
    emploiJobKind,
    emploiJobType,
    emploiProvince,
    emploiCity,
    activeFavoriteIds,
    isFavoritesOnly,
    verifiedEmployerOnly,
    personalizationTick,
    showTestAds,
  ]);

  // Réinitialiser la pagination dès qu'un filtre ou une recherche change (préserve ?page=N au chargement initial)
  useEffect(() => {
    if (skipInitialPageResetRef.current) {
      skipInitialPageResetRef.current = false;
      return;
    }
    setCurrentPage(1);
  }, [
    activeCategory,
    isVipCornerActive,
    avisFilterCategory,
    autresEmploisFilterSub,
    eventFilterType,
    searchQuery,
    globalTransaction,
    globalProvince,
    globalCity,
    priceMin,
    priceMax,
    immoTransaction,
    immoProvince,
    immoCity,
    immoNeighborhood,
    immoPropertyType,
    vehicleSubcategory,
    vehicleBrand,
    vehicleModel,
    vehicleTransaction,
    vehicleProvince,
    vehicleCity,
    bricCategory,
    extraProvince,
    extraCity,
    tutoringKind,
    tutoringSubject,
    tutoringLevel,
    tutoringProvince,
    tutoringCity,
    necroMinistry,
    emploiJobKind,
    emploiJobType,
    emploiProvince,
    emploiCity,
    isFavoritesOnly,
    verifiedEmployerOnly,
    viewMode,
  ]);

  // Active Filter Chips computation for Search row and Filter Sheet (Section 5.5)
  const activeFilterChips = useMemo(() => {
    const chips: { id: string; label: string; onRemove: () => void }[] = [];

    if (searchQuery.trim()) {
      chips.push({
        id: 'search',
        label: `"${searchQuery.slice(0, 16)}${searchQuery.length > 16 ? '...' : ''}"`,
        onRemove: () => setSearchQuery(''),
      });
    }

    if (isVipCornerActive) {
      chips.push({
        id: 'vip',
        label: 'Coin VIP',
        onRemove: () => setIsVipCornerActive(false),
      });
    }

    if (verifiedEmployerOnly) {
      chips.push({
        id: 'verified-employer',
        label: 'Employeurs vérifiés',
        onRemove: () => setVerifiedEmployerOnly(false),
      });
    }

    if (globalTransaction !== 'ALL' && activeCategory === 'ALL') {
      chips.push({
        id: 'global-trans',
        label:
          globalTransaction === 'LOCATION'
            ? 'À Louer'
            : globalTransaction === 'EMPLOYER'
            ? 'À Employer'
            : 'À Vendre',
        onRemove: () => setGlobalTransaction('ALL'),
      });
    }

    if (activeCategory === 'ALL') {
      if (globalProvince) {
        chips.push({
          id: 'global-prov',
          label: globalProvince,
          onRemove: () => {
            setGlobalProvince('');
            setGlobalCity('');
          },
        });
      }
      if (globalCity) {
        chips.push({
          id: 'global-city',
          label: globalCity,
          onRemove: () => setGlobalCity(''),
        });
      }
    }

    if (priceMin.trim()) {
      chips.push({
        id: 'price-min',
        label: `Min ${Number(priceMin).toLocaleString('fr-FR')} F`,
        onRemove: () => setPriceMin(''),
      });
    }
    if (priceMax.trim()) {
      chips.push({
        id: 'price-max',
        label: `Max ${Number(priceMax).toLocaleString('fr-FR')} F`,
        onRemove: () => setPriceMax(''),
      });
    }

    if (activeCategory === 'IMMOBILIER') {
      if (immoTransaction !== 'ALL') {
        chips.push({
          id: 'immo-trans',
          label: immoTransaction === 'LOCATION' ? 'À Louer' : 'À Vendre',
          onRemove: () => setImmoTransaction('ALL'),
        });
      }
      if (immoPropertyType !== 'ALL') {
        chips.push({
          id: 'immo-type',
          label: immoPropertyType,
          onRemove: () => setImmoPropertyType('ALL'),
        });
      }
      if (immoProvince) {
        chips.push({
          id: 'immo-prov',
          label: immoProvince,
          onRemove: () => {
            setImmoProvince('');
            setImmoCity('');
            setImmoNeighborhood('');
          },
        });
      }
      if (immoCity) {
        chips.push({
          id: 'immo-city',
          label: immoCity,
          onRemove: () => {
            setImmoCity('');
            setImmoNeighborhood('');
          },
        });
      }
      if (immoNeighborhood) {
        chips.push({
          id: 'immo-neigh',
          label: immoNeighborhood,
          onRemove: () => setImmoNeighborhood(''),
        });
      }
    }

    if (activeCategory === 'MATERIEL_ROULANT') {
      if (vehicleSubcategory !== 'ALL') {
        chips.push({
          id: 'veh-sub',
          label: vehicleSubcategory,
          onRemove: () => setVehicleSubcategory('ALL'),
        });
      }
      if (vehicleTransaction !== 'ALL') {
        chips.push({
          id: 'veh-trans',
          label: vehicleTransaction === 'LOCATION' ? 'À Louer' : 'À Vendre',
          onRemove: () => setVehicleTransaction('ALL'),
        });
      }
      if (vehicleBrand) {
        chips.push({
          id: 'veh-brand',
          label: vehicleBrand,
          onRemove: () => {
            setVehicleBrand('');
            setVehicleModel('');
          },
        });
      }
      if (vehicleModel) {
        chips.push({
          id: 'veh-model',
          label: vehicleModel,
          onRemove: () => setVehicleModel(''),
        });
      }
      if (vehicleProvince) {
        chips.push({
          id: 'veh-prov',
          label: vehicleProvince,
          onRemove: () => {
            setVehicleProvince('');
            setVehicleCity('');
          },
        });
      }
      if (vehicleCity) {
        chips.push({
          id: 'veh-city',
          label: vehicleCity,
          onRemove: () => setVehicleCity(''),
        });
      }
    }

    if (activeCategory === 'BRIC_A_BRAC' && bricCategory !== 'ALL') {
      chips.push({
        id: 'bric-cat',
        label: bricCategory,
        onRemove: () => setBricCategory('ALL'),
      });
    }

    if (activeCategory === 'EMPLOI') {
      if (emploiJobKind !== 'ALL') {
        chips.push({
          id: 'emp-kind',
          label: emploiJobKind === 'OFFRE_EMPLOI' ? 'Offres d\'emploi' : 'Demandeurs',
          onRemove: () => handleChangeEmploiJobKind('ALL'),
        });
      }
      if (emploiJobType !== 'ALL') {
        chips.push({
          id: 'emp-type',
          label: emploiJobType,
          onRemove: () => setEmploiJobType('ALL'),
        });
      }
      if (emploiProvince) {
        chips.push({
          id: 'emp-prov',
          label: emploiProvince,
          onRemove: () => {
            setEmploiProvince('');
            setEmploiCity('');
          },
        });
      }
      if (emploiCity) {
        chips.push({
          id: 'emp-city',
          label: emploiCity,
          onRemove: () => setEmploiCity(''),
        });
      }
    }

    if (activeCategory === 'COURS_A_DOMICILE') {
      if (tutoringKind !== 'ALL') {
        chips.push({
          id: 'tut-kind',
          label: tutoringKind === 'OFFRE' ? 'Propose cours' : 'Cherche cours',
          onRemove: () => setTutoringKind('ALL'),
        });
      }
      if (tutoringSubject !== 'ALL') {
        chips.push({
          id: 'tut-subj',
          label: tutoringSubject,
          onRemove: () => setTutoringSubject('ALL'),
        });
      }
      if (tutoringLevel !== 'ALL') {
        chips.push({
          id: 'tut-lvl',
          label: tutoringLevel,
          onRemove: () => setTutoringLevel('ALL'),
        });
      }
      if (tutoringProvince) {
        chips.push({
          id: 'tut-prov',
          label: tutoringProvince,
          onRemove: () => {
            setTutoringProvince('');
            setTutoringCity('');
          },
        });
      }
      if (tutoringCity) {
        chips.push({
          id: 'tut-city',
          label: tutoringCity,
          onRemove: () => setTutoringCity(''),
        });
      }
    }

    if (activeCategory === 'NECROLOGIE' && necroMinistry !== 'ALL') {
      chips.push({
        id: 'necro-min',
        label: necroMinistry,
        onRemove: () => setNecroMinistry('ALL'),
      });
    }

    if (activeCategory === 'AVIS_DE_RECHERCHE' && avisFilterCategory !== 'ALL') {
      chips.push({
        id: 'avis-cat',
        label: avisFilterCategory,
        onRemove: () => setAvisFilterCategory('ALL'),
      });
    }

    if (activeCategory === 'AUTRES_EMPLOIS' && autresEmploisFilterSub !== 'ALL') {
      chips.push({
        id: 'autres-emp',
        label: autresEmploisFilterSub,
        onRemove: () => setAutresEmploisFilterSub('ALL'),
      });
    }

    if (activeCategory === 'EVENEMENTS' && eventFilterType !== 'ALL') {
      chips.push({
        id: 'event-type',
        label: eventFilterType,
        onRemove: () => setEventFilterType('ALL'),
      });
    }

    if (
      activeCategory === 'BRIC_A_BRAC' ||
      activeCategory === 'AVIS_DE_RECHERCHE' ||
      activeCategory === 'AUTRES_EMPLOIS' ||
      activeCategory === 'EVENEMENTS'
    ) {
      if (extraProvince) {
        chips.push({
          id: 'extra-prov',
          label: extraProvince,
          onRemove: () => {
            setExtraProvince('');
            setExtraCity('');
          },
        });
      }
      if (extraCity) {
        chips.push({
          id: 'extra-city',
          label: extraCity,
          onRemove: () => setExtraCity(''),
        });
      }
    }

    return chips;
  }, [
    searchQuery,
    isVipCornerActive,
    verifiedEmployerOnly,
    globalTransaction,
    globalProvince,
    globalCity,
    priceMin,
    priceMax,
    activeCategory,
    immoTransaction,
    immoPropertyType,
    immoProvince,
    immoCity,
    immoNeighborhood,
    vehicleSubcategory,
    vehicleTransaction,
    vehicleBrand,
    vehicleModel,
    vehicleProvince,
    vehicleCity,
    bricCategory,
    extraProvince,
    extraCity,
    emploiJobKind,
    emploiJobType,
    emploiProvince,
    emploiCity,
    tutoringKind,
    tutoringSubject,
    tutoringLevel,
    tutoringProvince,
    tutoringCity,
    necroMinistry,
    avisFilterCategory,
    autresEmploisFilterSub,
    eventFilterType,
  ]);

  const handleResetAllCategoryFilters = () => {
    setSearchQuery('');
    prevSearchWasEmptyRef.current = true;
    setIsVipCornerActive(false);
    setVerifiedEmployerOnly(false);
    setGlobalTransaction('ALL');
    setGlobalProvince('');
    setGlobalCity('');
    setPriceMin('');
    setPriceMax('');
    setImmoTransaction('ALL');
    setImmoPropertyType('ALL');
    setImmoProvince('');
    setImmoCity('');
    setImmoNeighborhood('');
    setVehicleSubcategory('ALL');
    setVehicleBrand('');
    setVehicleModel('');
    setVehicleTransaction('ALL');
    setVehicleProvince('');
    setVehicleCity('');
    setBricCategory('ALL');
    setExtraProvince('');
    setExtraCity('');
    setEmploiJobKind('ALL');
    setEmploiJobType('ALL');
    setEmploiProvince('');
    setEmploiCity('');
    setTutoringKind('ALL');
    setTutoringSubject('ALL');
    setTutoringLevel('ALL');
    setTutoringProvince('');
    setTutoringCity('');
    setNecroMinistry('ALL');
    setAvisFilterCategory('ALL');
    setAutresEmploisFilterSub('ALL');
    setEventFilterType('ALL');
  };

  // Coin VIP : une catégorie hors Immobilier / Matériel Roulant donnerait toujours une liste vide
  const handleSetVipCorner = (active: boolean) => {
    if (active && !['ALL', 'IMMOBILIER', 'MATERIEL_ROULANT'].includes(activeCategory)) {
      handleSelectCategory('ALL');
    }
    setIsVipCornerActive(active);
  };

  const currentBottomTab: BottomNavTab = useMemo(() => {
    if (frontendTab === 'user-dashboard') return 'account';
    if (isFavoritesOnly) return 'favorites';
    if (isSearchFocused || searchQuery.trim().length > 0) return 'search';
    return 'home';
  }, [frontendTab, isFavoritesOnly, isSearchFocused, searchQuery]);

  // Handle open publish flow with mandatory auth check
  const handleTriggerPublish = () => {
    if (!authReady) {
      showToast("Initialisation de votre session en cours, veuillez patienter...");
      return;
    }
    if (!currentUser) {
      setPostLoginIntent('PUBLISH');
      setAuthTriggerPurpose('PUBLISH');
      setIsPhoneAuthOpen(true);
    } else {
      setIsPublishModalOpen(true);
    }
  };

  // Handle login success from PhoneAuthModal (Section 3.8: Do not setCurrentUser manually)
  const handleLoginSuccess = () => {
    setIsPhoneAuthOpen(false);
  };

  // Exécution différée de l'intention post-connexion quand currentUser devient non nul
  useEffect(() => {
    if (currentUser && postLoginIntent) {
      const intent = postLoginIntent;
      setPostLoginIntent(null);
      if (intent === 'PUBLISH') {
        setIsPublishModalOpen(true);
      } else {
        setFrontendTab('user-dashboard');
      }
    }
  }, [currentUser, postLoginIntent]);

  // Handle Logout Confirmation
  const handleLogout = () => {
    setIsLogoutConfirmOpen(true);
  };

  const handleConfirmLogout = async () => {
    await withGlobalLoading(async () => {
      // Désinscrire ce navigateur des notifications push avant de fermer la session (appareil partagé)
      if (auth.currentUser) {
        try {
          const { disableFcmWebPush } = await import('./utils/webPush');
          await disableFcmWebPush(undefined, { disablePreference: false });
        } catch (pushErr) {
          console.warn('FCM unregister on logout error:', pushErr);
        }
      }
      try {
        await signOut(auth);
      } catch (e) {
        console.warn('Sign out error:', e);
      }
      setCurrentUser(null);
      hydratePersonalizationFromUser(null);
      setGuestFavoriteIds([]);
      guestFavoriteIdsRef.current = [];
      setGuestPreferencesHandled(false);
      setIsLogoutConfirmOpen(false);
      sessionStorage.clear();
      // S20 & TRANS-01 : Purger les données utilisateur sensibles et préférences de navigation locales
      clearLocalBrowsingPrefs();
      const logoutUid = currentUser?.id;
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (
            k &&
            (k.startsWith('bizbooster_publish_draft') ||
              k.startsWith('bizbooster_user_') ||
              (logoutUid && k === `bizbooster_seen_notifications_${logoutUid}`) ||
              k === 'bizbooster_guest_favorites' ||
              k === 'bizbooster_guest_prefs_state_v1' ||
              k === 'bizbooster_browsing_prefs_v1' ||
              k === 'bizbooster_interactions_today')
          ) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      } catch {}
      // MED-08 : Purger le cache persistant IndexedDB Firestore avant le rechargement complet
      await clearLocalFirestoreCache();
      // Requirement 5: Reload page on logout to completely reset session and state
      window.location.reload();
    }, 'Déconnexion...');
  };

  // Handle adding new ad (received from PublishAdModal). Errors propagate to the modal. (P4)
  const handleAdPublished = async (newAd: Ad) => {
    if (!auth.currentUser) {
      showToast("Session expirée. Veuillez vous reconnecter pour publier votre annonce.");
      setPostLoginIntent('PUBLISH');
      setAuthTriggerPurpose('PUBLISH');
      setIsPhoneAuthOpen(true);
      throw new Error("Session expirée. Veuillez vous reconnecter avant de publier votre annonce.");
    }

    if (newAd.mainCategory === 'EVENEMENTS') {
      const scheduleCheck = validateEventSchedule(newAd.eventData?.eventDate, newAd.eventData?.eventTime);
      if (!scheduleCheck.isValid) {
        throw new Error(scheduleCheck.error || "Un événement ne peut pas être défini dans le passé, uniquement dans le futur.");
      }
    }

    const safeAdData = sanitizeAdForCreation(newAd);

    await withGlobalLoading(
      setDoc(doc(db, 'ads', newAd.id), {
        ...safeAdData,
        userId: auth.currentUser.uid,
        status: 'PENDING_REVIEW',
        createdAt: safeAdData.createdAt || new Date().toISOString(),
      }),
      "Publication de l'annonce..."
    );
    showToast(`Annonce "${newAd.title}" transmise à la modération administrative !`);
  };

  // Ad pending deletion confirmation state (replaces native browser window.confirm - Point 6)
  const [adPendingDelete, setAdPendingDelete] = useState<Ad | null>(null);

  // Trigger custom in-app Delete Confirmation Modal
  const handleDeleteAd = (adId: string) => {
    const targetAd = ads.find((a) => a.id === adId) || null;
    if (targetAd) {
      setAdPendingDelete(targetAd);
    } else {
      setAdPendingDelete({ id: adId, title: 'Annonce sélectionnée' } as any);
    }
  };

  const handleConfirmDeleteAd = async () => {
    if (!adPendingDelete) return;
    const adId = adPendingDelete.id;
    setAdPendingDelete(null);
    try {
      await withGlobalLoading(deleteDoc(doc(db, 'ads', adId)), "Suppression de l'annonce...");
      setMyAds((prev) => prev.filter((a) => a.id !== adId));
      setPublicAds((prev) => prev.filter((a) => a.id !== adId));
      showToast('Annonce supprimée avec succès.');
    } catch (e) {
      console.error(e);
      showToast('Suppression impossible. Réessayez.');
    }
  };

  // Handle selecting an ad detail with view counting and deep-link URL sync
  const handleSelectAdDetail = async (ad: Ad) => {
    savedDetailScrollYRef.current = window.scrollY;
    setSelectedAdForDetail(ad);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('ad');
      url.hash = `ad-${ad.id}`;
      const cleanUrl = url.pathname + (url.search ? url.search : '') + url.hash;
      window.history.pushState({ adId: ad.id, scrollY: window.scrollY }, '', cleanUrl);
    } catch {
      // ignore
    }

    const isOwner = Boolean(currentUser && isAdOwner(ad, currentUser));
    const sessionKey = `bizbooster_view_${ad.id}`;
    if (!sessionStorage.getItem(sessionKey)) {
      sessionStorage.setItem(sessionKey, '1');
      if (!isOwner) {
        const nextViews = (ad.viewsCount || 0) + 1;
        setSelectedAdForDetail((curr) =>
          curr && curr.id === ad.id ? { ...curr, viewsCount: nextViews } : curr
        );
        setLocalViewOverrides((prev) => ({
          ...prev,
          [ad.id]: Math.max(nextViews, (prev[ad.id] || 0) + 1),
        }));
      }

      try {
        const registerViewCallable = httpsCallable<{ adId: string }, { success: boolean; counted: boolean }>(functions, 'registerView');
        await registerViewCallable({ adId: ad.id });
      } catch (err) {
        console.warn('Could not register view via registerView:', err);
      }
    }
  };

  // Trigger editing ad - STRICTEMENT RÉSERVÉ AU DÉTENTEUR DE L'ANNONCE
  const handleTriggerEdit = (ad: Ad) => {
    if (!authReady) {
      showToast("Initialisation de votre session en cours, veuillez patienter...");
      return;
    }
    if (!currentUser) {
      showToast("Veuillez vous connecter avec votre numéro gabonais pour modifier cette annonce.");
      setPostLoginIntent('DASHBOARD');
      setAuthTriggerPurpose('DASHBOARD');
      setIsPhoneAuthOpen(true);
      return;
    }

    if (!isAdOwner(ad, currentUser)) {
      showToast("Accès refusé : Seul le détenteur de l'annonce est autorisé à la modifier.");
      return;
    }

    // Point 5: Modifier une annonce expirée ne devrait être possible que si elle est au préalable prolongée.
    const isExpired = ad.status === 'EXPIRED' || (ad.expiresAt && new Date(ad.expiresAt).getTime() <= Date.now());
    if (isExpired) {
      showToast("Cette annonce est expirée. Vous devez d'abord la prolonger pour pouvoir la modifier.");
      setSelectedAdForExtend(ad);
      return;
    }

    // If ad is already ACTIVE (live online), warn user first via pop-up
    if (ad.status === 'ACTIVE') {
      setAdPendingEditConfirm(ad);
    } else {
      // Unverified ad (PENDING_REVIEW / PENDING_PAYMENT / REJECTED): can edit freely
      setAdToEdit(ad);
    }
  };

function cleanUndefined(obj: any, mapNullToDelete = false): any {
  if (obj === undefined) return undefined;
  if (obj === null) return mapNullToDelete ? deleteField() : null;
  if (obj instanceof Date || obj instanceof RegExp) return obj;
  if (Array.isArray(obj)) return obj.map((x) => cleanUndefined(x, mapNullToDelete)).filter((v) => v !== undefined);
  if (typeof obj === 'object') {
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        const val = cleanUndefined(v, mapNullToDelete);
        if (val !== undefined) {
          cleaned[k] = val;
        }
      }
    }
    return cleaned;
  }
  return obj;
}

  // Save edited ad handler
  const handleSaveEditedAd = async (
    adId: string,
    updatedFields: Partial<Ad>,
    wasActive: boolean,
    deletedKeys?: string[]
  ) => {
    const targetAd = ads.find((a) => a.id === adId);
    if (!targetAd || !isAdOwner(targetAd, currentUser)) {
      showToast("Opération refusée : Vous n'êtes pas le détenteur autorisé de cette annonce.");
      return;
    }

    const wasRejected = targetAd.status === 'REJECTED';
    const needsModeration = wasActive || wasRejected;
    const nowIso = new Date().toISOString();

    const cleanedFields = cleanUndefined(updatedFields, !needsModeration);

    const CATEGORY_SPECIFIC_KEYS = [
      'propertyType',
      'vehicleData',
      'tutoringData',
      'necrologieData',
      'avisRechercheData',
      'autresEmploisData',
      'eventData',
      'domesticJobType',
      'bricCategory',
      'jobKind',
      'cvUrl',
      'cvFileName',
      'cvFileType',
      'cvFileSize',
      'jobDocUrl',
      'jobDocFileName',
      'jobDocFileType',
      'jobDocFileSize',
    ];

    const deletes: Record<string, any> = {};
    if (updatedFields.mainCategory && targetAd.mainCategory !== updatedFields.mainCategory) {
      for (const k of CATEGORY_SPECIFIC_KEYS) {
        if (!(k in updatedFields)) {
          deletes[k] = deleteField();
        }
      }
    }

    const RANKING_KEYS = [
      'isFeatured',
      'featuredUntil',
      'featuredAt',
      'hasVideo',
      'ownerTier',
      'isOwnerVip',
      'isOwnerVerified',
      'isEmployerVerified',
      'isVipCorner',
      'paidAmount',
      'paymentMethod',
      'transactionRef',
      'paymentVerified',
      'viewsCount',
      'reportsCount',
      'pendingExtension',
      'suspensionReason',
      'suspendedAt',
      'lastExtendedAt',
    ];

    try {
      await withGlobalLoading(async () => {
        if (needsModeration) {
          // Étape 3.4 (B-02) : Transition sécurisée ACTIVE/REJECTED -> PENDING_REVIEW via callable
          const resubmitAdCallable = httpsCallable<
            { adId: string; updates: Record<string, any>; deletedKeys?: string[] },
            { success: boolean; adId: string }
          >(functions, 'resubmitAd');

          await resubmitAdCallable({
            adId,
            updates: cleanedFields,
            deletedKeys,
          });
        } else {
          const adDocRef = doc(db, 'ads', adId);
          const payload: Record<string, any> = {
            ...cleanedFields,
            ...deletes,
            updatedAt: nowIso,
          };

          if (deletedKeys) {
            for (const k of deletedKeys) {
              payload[k] = deleteField();
            }
          }

          for (const rk of RANKING_KEYS) {
            delete payload[rk];
          }

          await updateDoc(adDocRef, payload);
        }
      }, 'Enregistrement des modifications...');

      // Mise à jour optimiste immédiate dans myAds et publicAds (retrait temporaire du catalogue public si renvoi en modération)
      setMyAds((prev) => {
        const exists = prev.some((a) => a.id === adId);
        const updatedAd: Ad = {
          ...targetAd,
          ...cleanedFields,
          ...(needsModeration ? { status: 'PENDING_REVIEW' } : {}),
          updatedAt: nowIso,
        };
        return exists ? prev.map((a) => (a.id === adId ? updatedAd : a)) : [updatedAd, ...prev];
      });

      if (needsModeration) {
        setPublicAds((prev) => prev.filter((a) => a.id !== adId));
      } else {
        setPublicAds((prev) =>
          prev.map((a) => (a.id === adId ? { ...a, ...cleanedFields, updatedAt: nowIso } : a))
        );
      }

      if (wasRejected && currentUser?.id) {
        markNotificationAsSeenLocally(currentUser.id, rejectionNotifId(targetAd));
      }

      if (wasActive) {
        showToast("Modifications enregistrées ! Votre annonce a été retirée temporairement et renvoyée en modération administrative pour vérification.");
      } else if (wasRejected) {
        showToast("Modifications enregistrées ! Vos corrections ont été transmises aux modérateurs pour vérification.");
      } else {
        showToast("Modifications enregistrées avec succès !");
      }
      setAdToEdit(null);
    } catch (e: any) {
      console.error('Failed to update ad:', e);
      const errDetails = e?.message || e?.code || String(e);
      showToast(`Erreur (${errDetails}) : enregistrement non effectué.`);
      throw e;
    }
  };

  // Trigger extending ad duration - STRICTEMENT RÉSERVÉ AU DÉTENTEUR DE L'ANNONCE
  const handleTriggerExtend = (ad: Ad) => {
    if (!authReady) {
      showToast("Initialisation de votre session en cours, veuillez patienter...");
      return;
    }
    if (!currentUser) {
      showToast("Veuillez vous connecter avec votre numéro gabonais pour prolonger cette annonce.");
      setPostLoginIntent('DASHBOARD');
      setAuthTriggerPurpose('DASHBOARD');
      setIsPhoneAuthOpen(true);
      return;
    }

    if (!isAdOwner(ad, currentUser)) {
      showToast("Accès refusé : Seul le détenteur de l'annonce est autorisé à prolonger sa durée.");
      return;
    }

    setSelectedAdForExtend(ad);
  };

  // Handle extending ad duration with VIP free advantage and strict 365 days limit
  const handleExtendSuccess = async (
    adId: string,
    additionalDays: number,
    paymentInfo: { operator: PaymentOperator; transactionRef: string; isFreeVip?: boolean }
  ) => {
    const targetAd = ads.find((a) => a.id === adId);
    if (!targetAd || !isAdOwner(targetAd, currentUser)) {
      showToast("Opération refusée : Vous n'êtes pas le détenteur autorisé de cette annonce.");
      setSelectedAdForExtend(null);
      return;
    }

    const base = Math.max(new Date(targetAd.expiresAt).getTime(), Date.now());
    const maxExpiry = Date.now() + 365 * 86400000;
    const computedExpiry = base + Math.min(additionalDays, 365) * 86400000;
    const finalExpiry = Math.min(computedExpiry, maxExpiry);
    const effectiveDays = Math.max(1, Math.round((finalExpiry - base) / 86400000));

    if (finalExpiry <= base) {
      showToast("Cette annonce a déjà atteint la durée maximale autorisée de validité continue (365 jours).");
      setSelectedAdForExtend(null);
      return;
    }

    const isVip = Boolean(
      paymentInfo.isFreeVip ||
      currentUser?.exemptFromPaymentAndKyc ||
      currentUser?.isExempt ||
      (currentUser?.subscriptionTier === 'BUSINESS' &&
        currentUser?.subscriptionExpiresAt &&
        new Date(currentUser.subscriptionExpiresAt).getTime() > Date.now())
    );

    try {
      if (isVip) {
        // VIP partner: instant free extension applied securely via Cloud Function
        const extendVipCallable = httpsCallable<{ adId: string; days: number }, { success: boolean; expiresAt: string }>(
          functions,
          'extendAdVip'
        );
        await withGlobalLoading(
          extendVipCallable({ adId, days: effectiveDays }),
          'Prolongation VIP en cours...'
        );
        showToast(`Prolongation de +${effectiveDays} jours appliquée avec succès !`);
      } else {
        // Prolongation payante : déjà prolongée automatiquement par settlePayment lors de la confirmation du paiement (Correction 1)
        showToast(`Prolongation de +${effectiveDays} jours validée et appliquée avec succès !`);
      }
    } catch (e: any) {
      console.error(e);
      const msg = e?.message || 'Erreur lors de la prolongation.';
      showToast(msg);
    }
    setSelectedAdForExtend(null);
  };

  // Reset helpers
  const handleResetImmoFilters = () => {
    setImmoProvince('');
    setImmoCity('');
    setImmoNeighborhood('');
    setImmoTransaction('ALL');
    setImmoPropertyType('ALL');
  };

  const handleResetVehiclesFilters = () => {
    setVehicleSubcategory('ALL');
    setVehicleBrand('');
    setVehicleModel('');
    setVehicleTransaction('ALL');
    setVehicleProvince('');
    setVehicleCity('');
  };

  const handleResetEmploiFilters = () => {
    setEmploiJobKind('ALL');
    setEmploiJobType('ALL');
    setEmploiProvince('');
    setEmploiCity('');
  };

  const handleResetTutoringFilters = () => {
    setTutoringKind('ALL');
    setTutoringSubject('ALL');
    setTutoringLevel('ALL');
    setTutoringProvince('');
    setTutoringCity('');
  };

  const handleResetNecroFilters = () => {
    setNecroMinistry('ALL');
    setNecroProvince('');
    setNecroCity('');
  };

  const handleSelectCategory = (category: MainCategory | 'ALL') => {
    const prevGlobalTrans = globalTransaction;
    setActiveCategory(category);
    if (category !== 'ALL') {
      recordCategoryInterest(category);
    }
    handleResetImmoFilters();
    handleResetVehiclesFilters();
    handleResetEmploiFilters();
    handleResetTutoringFilters();
    handleResetNecroFilters();
    setBricCategory('ALL');
    setExtraProvince('');
    setExtraCity('');
    setGlobalProvince('');
    setGlobalCity('');
    setAvisFilterCategory('ALL');
    setAutresEmploisFilterSub('ALL');
    setEventFilterType('ALL');

    // Synchronisation cohérente du type d'opération lors du changement de rubrique
    if (category === 'IMMOBILIER') {
      if (prevGlobalTrans === 'VENTE' || prevGlobalTrans === 'LOCATION') {
        setImmoTransaction(prevGlobalTrans);
      } else {
        setGlobalTransaction('ALL');
      }
    } else if (category === 'MATERIEL_ROULANT') {
      if (prevGlobalTrans === 'VENTE' || prevGlobalTrans === 'LOCATION') {
        setVehicleTransaction(prevGlobalTrans);
      } else {
        setGlobalTransaction('ALL');
      }
    } else if (category === 'EMPLOI') {
      if (prevGlobalTrans === 'EMPLOYER') {
        setEmploiJobKind('OFFRE_EMPLOI');
      } else {
        setGlobalTransaction('ALL');
      }
    } else if (category === 'AUTRES_EMPLOIS') {
      if (prevGlobalTrans !== 'EMPLOYER') {
        setGlobalTransaction('ALL');
      }
    } else if (category !== 'ALL') {
      setGlobalTransaction('ALL');
    }
  };

  const handleChangeGlobalTransaction = (next: TransactionType | 'ALL') => {
    setGlobalTransaction(next);
    if (activeCategory === 'IMMOBILIER') {
      setImmoTransaction(next === 'VENTE' || next === 'LOCATION' ? next : 'ALL');
    } else if (activeCategory === 'MATERIEL_ROULANT') {
      setVehicleTransaction(next === 'VENTE' || next === 'LOCATION' ? next : 'ALL');
    } else if (activeCategory === 'EMPLOI') {
      setEmploiJobKind(next === 'EMPLOYER' ? 'OFFRE_EMPLOI' : 'ALL');
    }
  };

  const handleChangeImmoTransaction = (next: TransactionType | 'ALL') => {
    setImmoTransaction(next);
    setGlobalTransaction(next);
  };

  const handleChangeVehicleTransaction = (next: TransactionType | 'ALL') => {
    setVehicleTransaction(next);
    setGlobalTransaction(next);
  };

  const handleChangeEmploiJobKind = (next: JobAdKind | 'ALL') => {
    setEmploiJobKind(next);
    setGlobalTransaction(next === 'OFFRE_EMPLOI' ? 'EMPLOYER' : 'ALL');
  };

  // Décision métier #4 : la recherche filtre dans la catégorie active sans réinitialiser les filtres
  const handleSearchQueryChange = (nextVal: string) => {
    const isNowNonEmpty = nextVal.trim().length > 0;
    prevSearchWasEmptyRef.current = !isNowNonEmpty;
    setSearchQuery(nextVal);
  };

  const scrollToCatalogResults = () => {
    setTimeout(() => {
      searchResultsHeaderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleSubmitSearch = (submittedQuery: string) => {
    const trimmed = submittedQuery.trim();
    prevSearchWasEmptyRef.current = trimmed.length === 0;
    setSearchQuery(submittedQuery);
    scrollToCatalogResults();
  };

  // SEARCH-04 : Synchronisation de l'état de recherche et des filtres principaux avec URLSearchParams
  useEffect(() => {
    if (typeof window === 'undefined' || companySlug || frontendTab !== 'catalog') return;
    try {
      const url = new URL(window.location.href);
      const setOrDel = (key: string, val: string) => {
        if (val) url.searchParams.set(key, val);
        else url.searchParams.delete(key);
      };
      setOrDel('q', searchQuery.trim());
      setOrDel('cat', activeCategory !== 'ALL' ? activeCategory : '');
      setOrDel('sort', feedSortMode !== 'RECOMMENDED' ? feedSortMode : '');
      setOrDel('page', currentPage > 1 ? String(currentPage) : '');
      setOrDel('vip', isVipCornerActive ? '1' : '');
      setOrDel('verified', verifiedEmployerOnly ? '1' : '');
      setOrDel('pmin', priceMin.trim());
      setOrDel('pmax', priceMax.trim());
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      const currUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currUrl) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {}
  }, [
    searchQuery,
    activeCategory,
    feedSortMode,
    currentPage,
    isVipCornerActive,
    verifiedEmployerOnly,
    priceMin,
    priceMax,
    companySlug,
    frontendTab,
  ]);

  const handleSelectSuggestionCategory = (cat: MainCategory) => {
    handleSelectCategory(cat);
    scrollToCatalogResults();
  };

  // Update user profile in Firestore (for subscriptions, ad packs, free boosts)
  const handleUpdateUserProfile = async (updated: Partial<UserProfile>) => {
    const uid = currentUser?.id || auth.currentUser?.uid;
    if (!uid) {
      console.error('handleUpdateUserProfile: No user ID found');
      showToast("Erreur : utilisateur non identifié.");
      throw new Error("Utilisateur non identifié");
    }
    // Filtrage strict : seules les clés autorisées non privilégiées peuvent être écrites par le client (retrait de seenNotificationIds B-10)
    const allowedKeys = ['name', 'location', 'favoriteAdIds'];
    const filteredUpdate: Record<string, any> = {};
    for (const key of allowedKeys) {
      if ((updated as any)[key] !== undefined) {
        filteredUpdate[key] = (updated as any)[key];
      }
    }

    // S16 : Le nom ne peut plus être modifié par le client une fois le KYC vérifié
    if (currentUser?.isKycVerified || currentUser?.idVerificationStatus === 'VERIFIED') {
      delete filteredUpdate.name;
    }

    try {
      await withGlobalLoading(async () => {
        if (Object.keys(filteredUpdate).length > 0) {
          await updateDoc(doc(db, 'users', uid), filteredUpdate);
          setCurrentUser((prev) => (prev ? { ...prev, ...filteredUpdate, id: uid } : null));
        }

        // U4 : Synchroniser uniquement les annonces non actives (les annonces ACTIVE ne contournent pas la modération)
        if (updated.name && updated.name.trim() && (!currentUser || updated.name.trim() !== currentUser.name)) {
          const newName = updated.name.trim();
          const userAdsToUpdate = ads.filter(
            (ad) => (isAdOwner(ad, currentUser) || (ad.userId && ad.userId === uid)) && ad.status !== 'ACTIVE'
          );
          if (userAdsToUpdate.length > 0) {
            try {
              const batch = writeBatch(db);
              userAdsToUpdate.forEach((ad) => {
                batch.update(doc(db, 'ads', ad.id), { contactName: newName });
              });
              await batch.commit();
              setMyAds((prev) =>
                prev.map((ad) =>
                  isAdOwner(ad, currentUser) || (ad.userId && ad.userId === uid)
                    ? { ...ad, contactName: newName }
                    : ad
                )
              );
              setPublicAds((prev) =>
                prev.map((ad) =>
                  isAdOwner(ad, currentUser) || (ad.userId && ad.userId === uid)
                    ? { ...ad, contactName: newName }
                    : ad
                )
              );
            } catch (batchErr) {
              console.error('Error synchronizing advertiser name on ads:', batchErr);
            }
          }
        }
      }, 'Mise à jour du profil...');
    } catch (e: any) {
      console.error('Failed to update user profile in Firestore:', e);
      showToast("Erreur lors de la mise à jour du profil.");
      throw e;
    }
  };

  // Boost ad to top ("En Tête de Liste" - 7 jours) via Cloud Function sécurisée
  const handleBoostAd = async (adId: string) => {
    const targetAd = ads.find((a) => a.id === adId);
    if (!targetAd || !isAdOwner(targetAd, currentUser)) {
      showToast("Opération refusée : Vous n'êtes pas le détenteur de cette annonce.");
      return;
    }

    try {
      const boostCallable = httpsCallable<{ adId: string }, { success: boolean; featuredUntil: string; freeBoostsRemaining: number }>(
        functions,
        'boostAd'
      );
      const res = await withGlobalLoading(boostCallable({ adId }), "Activation du Boost...");
      if (res.data?.success) {
        if (typeof res.data.freeBoostsRemaining === 'number') {
          setCurrentUser((prev) => (prev ? { ...prev, freeBoostsRemaining: res.data.freeBoostsRemaining } : null));
        }
        showToast("🚀 Votre annonce a été propulsée 'En Tête de Liste' pour 7 jours !");
      }
    } catch (e: any) {
      console.error('Failed to boost ad via callable:', e);
      const msg = e?.message || "Erreur lors de la mise en avant.";
      showToast(msg);
      throw e;
    }
  };

  const handleNotificationNavigate = (notif: UserNotificationItem) => {
    // ANOM-05 : Aligner les noms de types sur ceux émis par le backend (companies.ts & moderation/index.ts)
    if (
      notif.companyId &&
      (notif.type === 'EMPLOYER_VERIFIED' || notif.type === 'EMPLOYER_APPROVED')
    ) {
      handleOpenCompanyPage(notif.companyId);
      return;
    }
    if (
      notif.type === 'COMPANY_INVITE' ||
      notif.type === 'EMPLOYER_INVITE' ||
      notif.type === 'COMPANY_INVITE_ACCEPTED' ||
      notif.type === 'COMPANY_INVITE_DECLINED' ||
      notif.type === 'JOB_APPLICATION_RECEIVED' ||
      notif.type === 'APPLICATION_STATUS_UPDATED' ||
      notif.type === 'JOB_APPLICATION_STATUS' ||
      notif.type === 'ALERT_DIGEST'
    ) {
      setCompanySlug(null);
      setDashboardInitialTab('NOTIFICATIONS');
      setFrontendTab('user-dashboard');
      return;
    }
    if (
      notif.type === 'SUBSCRIPTION_EXPIRING_SOON' ||
      notif.type === 'SUBSCRIPTION_EXPIRED' ||
      notif.type === 'SUBSCRIPTION_ACTIVATED' ||
      notif.type === 'BOOSTER_PACK_ACTIVATED' ||
      notif.type === 'QUOTA_EXHAUSTED'
    ) {
      setCompanySlug(null);
      setDashboardInitialTab('SUBSCRIPTIONS');
      setFrontendTab('user-dashboard');
      return;
    }
    if (notif.adId) {
      const target = ads.find((a) => a.id === notif.adId);
      if (target) {
        if (notif.type === 'AD_REJECTED') {
          handleTriggerEdit(target);
        } else if (notif.type === 'AD_EXPIRING_SOON' || notif.type === 'AD_EXPIRED') {
          handleTriggerExtend(target);
        } else {
          handleSelectAdDetail(target);
        }
        return;
      }
    }
    setCompanySlug(null);
    setDashboardInitialTab('NOTIFICATIONS');
    setFrontendTab('user-dashboard');
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col font-sans selection:bg-emerald-500 selection:text-white">
      <GlobalLoadingBar />

      {/* ======================================================== */}
      {/* APPLICATION FRONTEND GRAND PUBLIC (DÉDIÉE UTILISATEURS)  */}
      {/* ======================================================== */}
      <Header
        currentTab={frontendTab}
        setCurrentTab={(tab) => {
          setCompanySlug(null);
          setFrontendTab(tab);
        }}
        activeCategory={activeCategory}
        setActiveCategory={handleSelectCategory}
        onOpenPublishModal={handleTriggerPublish}
        onOpenPhoneAuth={() => {
          if (!authReady) {
            showToast("Initialisation de votre session en cours, veuillez patienter...");
            return;
          }
          setPostLoginIntent('DASHBOARD');
          setAuthTriggerPurpose('DASHBOARD');
          setIsPhoneAuthOpen(true);
        }}
        currentUser={currentUser}
        onLogout={handleLogout}
        totalActiveAdsCount={activeAdsCount}
        onSwitchToAdmin={onSwitchToAdmin}
        notifications={userNotifications}
        unreadNotificationsCount={exactUnreadCount}
        onNotificationNavigate={handleNotificationNavigate}
        onOpenNotificationsTab={() => {
          setCompanySlug(null);
          setDashboardInitialTab('NOTIFICATIONS');
          setFrontendTab('user-dashboard');
        }}
      />

      <main className="flex-1 max-w-7xl mx-auto px-3.5 sm:px-6 py-4 sm:py-6 w-full space-y-5 sm:space-y-6 pb-28 lg:pb-8">
        {profileError && (
          <div className="bg-red-50 border border-red-300 text-red-800 text-xs p-4 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
              <span className="font-bold">{profileError}</span>
            </div>
            <button
              onClick={() => {
                setProfileError(null);
                setPostLoginIntent('DASHBOARD');
                setAuthTriggerPurpose('DASHBOARD');
                setIsPhoneAuthOpen(true);
              }}
              className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs px-3 py-1.5 rounded-xl cursor-pointer shrink-0"
            >
              Se reconnecter
            </button>
          </div>
        )}
        {/* TAB 1: PUBLIC CATALOGUE (100% LIBRE, GRATUIT, VÉRIFIÉ) */}
        <div className={`space-y-5 sm:space-y-6 ${frontendTab === 'catalog' ? 'block animate-in fade-in duration-150' : 'hidden'}`}>
          {/* Hero Banner for Public Visitors (Optimized for mobile & desktop) */}
            <div className="relative rounded-3xl overflow-hidden bg-gradient-to-r from-emerald-900 via-teal-950 to-slate-900 text-white p-5 sm:p-8 lg:p-10 shadow-xl border border-emerald-700/30">
              <div className="relative z-10 max-w-2xl space-y-2 sm:space-y-3">
                <div className="inline-flex items-center gap-1.5 sm:gap-2 bg-emerald-500/20 text-emerald-300 text-[11px] sm:text-xs font-bold px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full border border-emerald-400/30 backdrop-blur-xs">
                  <Sparkles className="w-3 sm:w-3.5 h-3 sm:h-3.5 text-amber-300" />
                  <span>Portail Annonces & Commerce au Gabon • Modération Active</span>
                </div>
                <h1 className="text-xl sm:text-3xl lg:text-4xl font-black tracking-tight leading-tight">
                  Achetez, Louez ou Vendez rapidement dans tout le <span className="text-amber-400">Gabon</span>.
                </h1>
                <p className="text-xs sm:text-sm text-emerald-100/90 leading-relaxed hidden sm:block">
                  9 rubriques dans les 9 provinces : Immobilier, Matériel Roulant, Bric-à-Brac, Emploi, Prestations, Cours à domicile, Événements, Avis de recherche et Nécrologie.
                </p>

                {/* Quick actions row in Hero */}
                <div className="pt-1 sm:pt-2 flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={handleTriggerPublish}
                    className="bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-600 text-emerald-950 font-black text-xs sm:text-sm px-4 py-2 sm:px-6 sm:py-3 rounded-xl shadow-lg transition-all transform hover:scale-102 flex items-center gap-1.5 sm:gap-2 cursor-pointer"
                  >
                    <span>Déposer une annonce maintenant</span>
                    <ArrowRight className="w-3.5 sm:w-4 h-3.5 sm:h-4" />
                  </button>
                </div>
              </div>

              {/* Decorative background element */}
              <div className="absolute right-0 top-0 bottom-0 w-1/3 opacity-10 bg-[radial-gradient(#10b981_1px,transparent_1px)] [background-size:16px_16px] pointer-events-none" />
            </div>

            {/* Mobile Active Filter Chips */}
            <div className="md:hidden -mx-1">
              <ActiveFilterChips
                chips={activeFilterChips}
                onResetAll={handleResetAllCategoryFilters}
              />
            </div>

            {/* Type d'opération -> Sélecteur Coin VIP -> Barre de recherche -> Catégories (Desktop & Mobile) */}
            <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-xs border border-slate-200 space-y-4">
              {/* 1. Onglet Type d'opération (masqué si non pertinent dans la rubrique sélectionnée) */}
              {['ALL', 'IMMOBILIER', 'MATERIEL_ROULANT', 'EMPLOI', 'AUTRES_EMPLOIS'].includes(activeCategory) && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 text-slate-700 text-xs font-bold shrink-0">
                    <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
                    <span>Type d'opération :</span>
                  </div>

                  {/* Global Transaction Quick Toggle */}
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-auto overflow-x-auto no-scrollbar">
                    <button
                      type="button"
                      onClick={() => handleChangeGlobalTransaction('ALL')}
                      className={`flex-1 sm:flex-initial whitespace-nowrap px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        globalTransaction === 'ALL'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tout
                    </button>
                    {(activeCategory === 'ALL' || activeCategory === 'IMMOBILIER' || activeCategory === 'MATERIEL_ROULANT') && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleChangeGlobalTransaction('VENTE')}
                          className={`flex-1 sm:flex-initial whitespace-nowrap px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            globalTransaction === 'VENTE'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          À Vendre
                        </button>
                        <button
                          type="button"
                          onClick={() => handleChangeGlobalTransaction('LOCATION')}
                          className={`flex-1 sm:flex-initial whitespace-nowrap px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            globalTransaction === 'LOCATION'
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          À Louer
                        </button>
                      </>
                    )}
                    {(activeCategory === 'ALL' || activeCategory === 'EMPLOI' || activeCategory === 'AUTRES_EMPLOIS') && (
                      <button
                        type="button"
                        onClick={() => handleChangeGlobalTransaction('EMPLOYER')}
                        className={`flex-1 sm:flex-initial whitespace-nowrap px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          globalTransaction === 'EMPLOYER'
                            ? 'bg-purple-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        À Employer
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* 2. Sélecteur « Toutes les annonces / Coin VIP » */}
              {!isFavoritesOnly && (
                <div>
                  <CatalogVipSwitch
                    isVipActive={isVipCornerActive}
                    vipCount={vipAdsCount}
                    onChange={handleSetVipCorner}
                  />
                </div>
              )}

              {/* 3. Barre de recherche (sous le sélecteur Coin VIP, au-dessus des catégories) */}
              <div id="catalog-search-bar" className="space-y-3">
                <SearchRow
                  value={searchQuery}
                  onChange={handleSearchQueryChange}
                  onOpenFilterSheet={() => setIsFilterSheetOpen(true)}
                  hasActiveFilters={activeFilterChips.length > 0}
                  placeholder="Rechercher : Toyota, Villa, Maçon..."
                  inputRef={topSearchInputRef}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setIsSearchFocused(false)}
                  suggestions={searchSuggestions}
                  onSelectSuggestionAd={(ad) => handleSelectAdDetail(ad)}
                  onSelectSuggestionCategory={handleSelectSuggestionCategory}
                  onSubmitSearch={handleSubmitSearch}
                  className="px-0 sm:px-0"
                />
                {activeCategory !== 'ALL' && searchQuery.trim().length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span>
                      Recherche filtrée dans <strong className="text-slate-900">{MAIN_CATEGORY_LABELS[activeCategory]}</strong>.
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectCategory('ALL')}
                      className="font-bold text-emerald-700 hover:text-emerald-900 underline underline-offset-2 cursor-pointer"
                    >
                      Rechercher dans toutes les catégories
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => setVerifiedEmployerOnly((prev) => !prev)}
                    className={`w-full sm:w-auto justify-center px-3.5 py-2.5 sm:py-2 rounded-xl sm:rounded-full text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                      verifiedEmployerOnly
                        ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                        : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-50'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Employeurs / Entreprises vérifiés</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!currentUser) {
                        setPostLoginIntent('DASHBOARD');
                        setAuthTriggerPurpose('DASHBOARD');
                        setIsPhoneAuthOpen(true);
                        showToast('Connectez-vous pour créer une alerte personnalisée.');
                        return;
                      }
                      setIsAlertModalOpen(true);
                    }}
                    className="w-full sm:w-auto justify-center px-3.5 py-2.5 sm:py-2 rounded-xl sm:rounded-full text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-all cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <BellPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>M'alerter pour cette recherche</span>
                  </button>
                </div>
              </div>

              {/* 4. Catégories (Mobile chips & Desktop bar) */}
              <div className="md:hidden -mx-1 pt-1">
                <CategoryChipsRow
                  selectedCategory={activeCategory}
                  onSelectCategory={handleSelectCategory}
                  categoryCounts={categoryCounts}
                />
              </div>

              <div className="hidden md:block">
                <CategoryBar
                  activeCategory={activeCategory}
                  onSelectCategory={handleSelectCategory}
                  setActiveCategory={handleSelectCategory}
                  categoryCounts={categoryCounts}
                  onOpenMobileCategoryMenu={() => setIsMobileArcMenuOpen(true)}
                />
              </div>
            </div>

            {/* Compact Coin VIP Tag/Tile — opens detail dialog on click */}
            {isVipCornerActive && (
              <div className="flex items-center justify-between gap-2 animate-in fade-in">
                <button
                  type="button"
                  onClick={() => setIsVipInfoModalOpen(true)}
                  className="inline-flex items-center gap-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 px-3.5 py-2 rounded-full text-xs font-extrabold shadow-2xs transition-colors cursor-pointer"
                >
                  <span>👑</span>
                  <span>Coin VIP</span>
                  <span className="bg-amber-400 text-slate-950 text-[10px] font-black uppercase px-1.5 py-0.5 rounded-full">
                    Gratuit
                  </span>
                  <Info className="w-3.5 h-3.5 text-amber-800" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsVipCornerActive(false)}
                  aria-label="Quitter le Coin VIP"
                  className="text-xs font-bold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 px-3 py-1.5 rounded-full transition-colors cursor-pointer inline-flex items-center gap-1"
                >
                  <span>Quitter</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Specialized Desktop Filters (Replaced by FilterSheet on Mobile, Section 5.5) */}
            {isDesktop && (
              <>
                {/* Specialized Filters: IMMOBILIER */}
                {activeCategory === 'IMMOBILIER' && (
                  <ImmobilierFilterBar
                    selectedProvince={immoProvince}
                    onChangeProvince={setImmoProvince}
                    selectedCity={immoCity}
                    onChangeCity={setImmoCity}
                    selectedNeighborhood={immoNeighborhood}
                    onChangeNeighborhood={setImmoNeighborhood}
                    selectedTransaction={immoTransaction}
                    onChangeTransaction={handleChangeImmoTransaction}
                    selectedPropertyType={immoPropertyType}
                    onChangePropertyType={setImmoPropertyType}
                    onResetFilters={() => {
                      handleResetImmoFilters();
                      setGlobalTransaction('ALL');
                    }}
                  />
                )}

                {/* Specialized Filters: MATERIEL ROULANT */}
                {activeCategory === 'MATERIEL_ROULANT' && (
                  <VehiclesFilterBar
                    selectedSubcategory={vehicleSubcategory}
                    onChangeSubcategory={setVehicleSubcategory}
                    selectedBrand={vehicleBrand}
                    onChangeBrand={setVehicleBrand}
                    selectedModel={vehicleModel}
                    onChangeModel={setVehicleModel}
                    selectedTransaction={vehicleTransaction}
                    onChangeTransaction={handleChangeVehicleTransaction}
                    selectedProvince={vehicleProvince}
                    onChangeProvince={setVehicleProvince}
                    selectedCity={vehicleCity}
                    onChangeCity={setVehicleCity}
                    onResetFilters={() => {
                      handleResetVehiclesFilters();
                      setGlobalTransaction('ALL');
                    }}
                  />
                )}

                {/* Specialized Filters: BRIC A BRAC (Sous-catégories) */}
                {activeCategory === 'BRIC_A_BRAC' && (
                  <div className="bg-amber-950/90 text-white rounded-2xl p-4 border border-amber-800 shadow-md space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-800/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 bg-amber-600 rounded-lg text-white">
                          <Package className="w-4 h-4" />
                        </span>
                        <div>
                          <h4 className="font-black text-sm text-white">
                            Bric-à-Brac & Équipements d'occasion
                          </h4>
                          <p className="text-[11px] text-amber-200">
                            Filtrez par rayon (Électronique, Électroménager, Informatique, Meubles...)
                          </p>
                        </div>
                      </div>
                      {bricCategory !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setBricCategory('ALL')}
                          className="text-xs font-bold text-amber-300 hover:text-white cursor-pointer"
                        >
                          Réinitialiser le filtre ✕
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setBricCategory('ALL')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          bricCategory === 'ALL'
                            ? 'bg-amber-500 text-slate-950 shadow-xs'
                            : 'bg-amber-900/50 hover:bg-amber-900 text-amber-100 border border-amber-800'
                        }`}
                      >
                        Tous les articles
                      </button>
                      {BRIC_A_BRAC_CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setBricCategory(cat)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            bricCategory === cat
                              ? 'bg-amber-500 text-slate-950 shadow-xs'
                              : 'bg-amber-900/50 hover:bg-amber-900 text-amber-100 border border-amber-800'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Specialized Filters: COURS A DOMICILE (Point 9) */}
                {activeCategory === 'COURS_A_DOMICILE' && (
                  <TutoringFilterBar
                    selectedKind={tutoringKind}
                    onChangeKind={setTutoringKind}
                    selectedSubject={tutoringSubject}
                    onChangeSubject={setTutoringSubject}
                    selectedLevel={tutoringLevel}
                    onChangeLevel={setTutoringLevel}
                    selectedProvince={tutoringProvince}
                    onChangeProvince={setTutoringProvince}
                    selectedCity={tutoringCity}
                    onChangeCity={setTutoringCity}
                    onResetFilters={() => {
                      setTutoringKind('ALL');
                      setTutoringSubject('ALL');
                      setTutoringLevel('ALL');
                      setTutoringProvince('');
                      setTutoringCity('');
                    }}
                  />
                )}

                {/* Specialized Filters: NECROLOGIE (Point 1: Diffusion nationale, sans filtre province) */}
                {activeCategory === 'NECROLOGIE' && (
                  <NecrologieFilterBar
                    selectedMinistry={necroMinistry}
                    onChangeMinistry={setNecroMinistry}
                    onResetFilters={() => {
                      setNecroMinistry('ALL');
                    }}
                  />
                )}

                {/* Specialized Filters: EMPLOI (Point 8: Distinction Offre vs Demande) */}
                {activeCategory === 'EMPLOI' && (
                  <EmploiFilterBar
                    selectedJobKind={emploiJobKind}
                    onChangeJobKind={handleChangeEmploiJobKind}
                    selectedKind={emploiJobKind}
                    onChangeKind={handleChangeEmploiJobKind}
                    selectedJobType={emploiJobType}
                    onChangeJobType={setEmploiJobType}
                    selectedProvince={emploiProvince}
                    onChangeProvince={setEmploiProvince}
                    selectedCity={emploiCity}
                    onChangeCity={setEmploiCity}
                    onResetFilters={() => {
                      handleResetEmploiFilters();
                      setGlobalTransaction('ALL');
                    }}
                  />
                )}

                {/* Specialized Filters: AVIS DE RECHERCHE (Point 2) */}
                {activeCategory === 'AVIS_DE_RECHERCHE' && (
                  <div className="bg-red-950/90 text-white rounded-2xl p-4 border border-red-800 shadow-md space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-red-800/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 bg-red-600 rounded-lg text-white">
                          <Search className="w-4 h-4" />
                        </span>
                        <div>
                          <h4 className="font-black text-sm text-white">
                            Avis de Recherche & Signalements Publics
                          </h4>
                          <p className="text-[11px] text-red-200">
                            Disparitions, objets ou documents officiels perdus, animaux et signalements urgents au Gabon
                          </p>
                        </div>
                      </div>
                      {avisFilterCategory !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setAvisFilterCategory('ALL')}
                          className="text-xs font-bold text-red-300 hover:text-white cursor-pointer"
                        >
                          Réinitialiser le filtre ✕
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setAvisFilterCategory('ALL')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          avisFilterCategory === 'ALL'
                            ? 'bg-red-600 text-white shadow-xs'
                            : 'bg-red-900/50 hover:bg-red-900 text-red-200 border border-red-800'
                        }`}
                      >
                        Tous les avis
                      </button>
                      {AVIS_RECHERCHE_CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setAvisFilterCategory(cat)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            avisFilterCategory === cat
                              ? 'bg-red-600 text-white shadow-xs'
                              : 'bg-red-900/50 hover:bg-red-900 text-red-200 border border-red-800'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Specialized Filters: AUTRES EMPLOIS (Point 2) */}
                {activeCategory === 'AUTRES_EMPLOIS' && (
                  <div className="bg-teal-950/90 text-white rounded-2xl p-4 border border-teal-800 shadow-md space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-teal-800/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 bg-teal-600 rounded-lg text-white">
                          <Briefcase className="w-4 h-4" />
                        </span>
                        <div>
                          <h4 className="font-black text-sm text-white">
                            Autres Emplois, Métiers & Recrutement
                          </h4>
                          <p className="text-[11px] text-teal-200">
                            Consultez les profils de demandeurs d'emploi (avec CV téléchargeable) et les offres de recrutement
                          </p>
                        </div>
                      </div>
                      {autresEmploisFilterSub !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setAutresEmploisFilterSub('ALL')}
                          className="text-xs font-bold text-teal-300 hover:text-white cursor-pointer"
                        >
                          Réinitialiser le filtre ✕
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setAutresEmploisFilterSub('ALL')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          autresEmploisFilterSub === 'ALL'
                            ? 'bg-teal-600 text-white shadow-xs'
                            : 'bg-teal-900/50 hover:bg-teal-900 text-teal-200 border border-teal-800'
                        }`}
                      >
                        Toutes les offres & profils
                      </button>
                      {AUTRES_EMPLOIS_SUBCATEGORIES.map((sub) => (
                        <button
                          key={sub}
                          type="button"
                          onClick={() => setAutresEmploisFilterSub(sub)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            autresEmploisFilterSub === sub
                              ? 'bg-teal-600 text-white shadow-xs'
                              : 'bg-teal-900/50 hover:bg-teal-900 text-teal-200 border border-teal-800'
                          }`}
                        >
                          {sub === "Demandeur d'emploi" ? "📄 Demandeurs d'emploi (CVs)" : sub}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Specialized Filters: ÉVÉNEMENTS */}
                {activeCategory === 'EVENEMENTS' && (
                  <div className="bg-fuchsia-950/90 text-white rounded-2xl p-4 border border-fuchsia-800 shadow-md space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-fuchsia-800/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 bg-fuchsia-600 rounded-lg text-white shrink-0">
                          <PartyPopper className="w-4 h-4" />
                        </span>
                        <div>
                          <h4 className="font-black text-sm text-white">
                            Événements au Gabon
                          </h4>
                          <p className="text-[11px] text-fuchsia-200">
                            Mariages, soirées, anniversaires, galas, concerts et cérémonies à venir. Les événements passés sont retirés automatiquement.
                          </p>
                        </div>
                      </div>
                      {eventFilterType !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setEventFilterType('ALL')}
                          className="text-xs font-bold text-fuchsia-300 hover:text-white cursor-pointer self-start sm:self-auto"
                        >
                          Réinitialiser le filtre ✕
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEventFilterType('ALL')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          eventFilterType === 'ALL'
                            ? 'bg-fuchsia-600 text-white shadow-xs'
                            : 'bg-fuchsia-900/50 hover:bg-fuchsia-900 text-fuchsia-200 border border-fuchsia-800'
                        }`}
                      >
                        Tous les événements
                      </button>
                      {EVENT_TYPES.map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => setEventFilterType(type)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            eventFilterType === type
                              ? 'bg-fuchsia-600 text-white shadow-xs'
                              : 'bg-fuchsia-900/50 hover:bg-fuchsia-900 text-fuchsia-200 border border-fuchsia-800'
                          }`}
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {/* U9 : Filtre localisation générique (Bric-à-Brac, Avis de recherche, Autres emplois, Événements) */}
                {(activeCategory === 'BRIC_A_BRAC' ||
                  activeCategory === 'AVIS_DE_RECHERCHE' ||
                  activeCategory === 'AUTRES_EMPLOIS' ||
                  activeCategory === 'EVENEMENTS') && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wider shrink-0">
                      Localisation :
                    </span>
                    <select
                      value={extraProvince}
                      onChange={(e) => {
                        setExtraProvince(e.target.value);
                        setExtraCity('');
                      }}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800"
                    >
                      <option value="">Toutes les provinces</option>
                      {GABON_PROVINCES.map((p) => (
                        <option key={p.code} value={p.name}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={extraCity}
                      onChange={(e) => setExtraCity(e.target.value)}
                      disabled={!extraProvince}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50"
                    >
                      <option value="">Toutes les villes</option>
                      {(GABON_PROVINCES.find((p) => p.name === extraProvince)?.cities || []).map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    {(extraProvince || extraCity) && (
                      <button
                        type="button"
                        onClick={() => {
                          setExtraProvince('');
                          setExtraCity('');
                        }}
                        className="text-xs font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                      >
                        Réinitialiser ✕
                      </button>
                    )}
                  </div>
                )}

                {/* Global Location ('ALL') + Budget / Prix Min-Max (toutes catégories tarifées) */}
                {activeCategory !== 'NECROLOGIE' && activeCategory !== 'AVIS_DE_RECHERCHE' && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs flex flex-wrap items-center gap-3">
                    {activeCategory === 'ALL' && (
                      <>
                        <span className="text-xs font-black text-slate-800 uppercase tracking-wider shrink-0 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Localisation :</span>
                        </span>
                        <select
                          value={globalProvince}
                          onChange={(e) => {
                            setGlobalProvince(e.target.value);
                            setGlobalCity('');
                          }}
                          className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800"
                        >
                          <option value="">Toutes les provinces</option>
                          {GABON_PROVINCES.map((p) => (
                            <option key={p.code} value={p.name}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <select
                          value={globalCity}
                          onChange={(e) => setGlobalCity(e.target.value)}
                          disabled={!globalProvince}
                          className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50"
                        >
                          <option value="">Toutes les villes</option>
                          {(GABON_PROVINCES.find((p) => p.name === globalProvince)?.cities || []).map((c) => (
                            <option key={c.name} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </>
                    )}

                    <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                      <span className="text-xs font-black text-slate-800 uppercase tracking-wider shrink-0">
                        Budget (FCFA) :
                      </span>
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        value={priceMin}
                        onChange={(e) => setPriceMin(e.target.value)}
                        placeholder="Prix min"
                        aria-label="Prix minimum en FCFA"
                        className="w-28 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800"
                      />
                      <span className="text-xs text-slate-400">à</span>
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        value={priceMax}
                        onChange={(e) => setPriceMax(e.target.value)}
                        placeholder="Prix max"
                        aria-label="Prix maximum en FCFA"
                        className="w-28 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800"
                      />
                      {(priceMin || priceMax || (activeCategory === 'ALL' && (globalProvince || globalCity))) && (
                        <button
                          type="button"
                          onClick={() => {
                            setPriceMin('');
                            setPriceMax('');
                            if (activeCategory === 'ALL') {
                              setGlobalProvince('');
                              setGlobalCity('');
                            }
                          }}
                          className="text-xs font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer px-1"
                        >
                          Effacer ✕
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Ads Grid Section Header */}
            <div
              id="catalog-results-header"
              ref={searchResultsHeaderRef}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 scroll-mt-20"
            >
              <div>
                <h3 className="text-base sm:text-lg font-black text-slate-900 flex flex-wrap items-center gap-2">
                  <span>
                    {searchQuery.trim()
                      ? `Résultats pour « ${searchQuery.trim()} »${activeCategory !== 'ALL' ? ` (${MAIN_CATEGORY_LABELS[activeCategory]})` : ''}`
                      : isVipCornerActive
                      ? '👑 Sélection Prestige • Coin VIP Gabon'
                      : activeCategory === 'ALL'
                      ? 'Toutes les annonces en ligne'
                      : activeCategory === 'IMMOBILIER'
                      ? 'Annonces Immobilières au Gabon'
                      : activeCategory === 'MATERIEL_ROULANT'
                      ? 'Matériel Roulant & Véhicules'
                      : activeCategory === 'BRIC_A_BRAC'
                      ? 'Bric-à-Brac & Équipements'
                      : activeCategory === 'COURS_A_DOMICILE'
                      ? 'Cours à Domicile'
                      : activeCategory === 'NECROLOGIE'
                      ? 'Avis d\'Obsèques & Nécrologie'
                      : activeCategory === 'AVIS_DE_RECHERCHE'
                      ? 'Avis de Recherche & Signalements'
                      : activeCategory === 'AUTRES_EMPLOIS'
                      ? 'Autres Emplois & Recrutement'
                      : activeCategory === 'EVENEMENTS'
                      ? 'Événements : Mariages, Soirées & Galas'
                      : 'Offres & Demandes d\'Emploi'}
                  </span>
                  <span className={`${isVipCornerActive ? 'bg-amber-100 text-amber-950 border border-amber-300' : 'bg-emerald-100 text-emerald-800'} text-xs font-bold px-2 py-0.5 rounded-full`}>
                    {searchQuery.trim()
                      ? `${filteredAds.length} résultat${filteredAds.length > 1 ? 's' : ''}`
                      : `${filteredAds.length} active${filteredAds.length > 1 ? 's' : ''}`}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Annonces vérifiées et modérées • Tarifs affichés en Francs CFA (XAF)
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Sort Mode Switcher: Requirement 5 */}
                <div className="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs text-xs font-bold text-slate-700">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <label htmlFor="catalog-feed-sort" className="text-[11px] text-slate-500 font-semibold hidden sm:inline shrink-0">Trier par :</label>
                  <select
                    id="catalog-feed-sort"
                    value={feedSortMode}
                    onChange={(e) => setFeedSortMode(e.target.value as any)}
                    className="bg-transparent text-xs font-bold text-slate-800 outline-hidden cursor-pointer"
                  >
                    <option value="RECOMMENDED">✨ Pour vous (Recommandées)</option>
                    <option value="RECENT">🕒 Plus récentes</option>
                    <option value="PRICE_ASC">💰 Prix croissant</option>
                    <option value="PRICE_DESC">💎 Prix décroissant</option>
                    <option value="POPULAR">🔥 Plus consultées</option>
                  </select>
                </div>

                {/* View Mode Switcher: Grid vs Compact List (Brief 5.3) */}
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Affichage en grille"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center ${
                      viewMode === 'grid'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Grid className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('compact')}
                    aria-label="Affichage compact en liste"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center ${
                      viewMode === 'compact'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                </div>

                {(activeFilterChips.length > 0 ||
                  activeCategory !== 'ALL' ||
                  isFavoritesOnly) && (
                  <button
                    type="button"
                    onClick={() => {
                      handleResetAllCategoryFilters();
                      setActiveCategory('ALL');
                      setIsFavoritesOnly(false);
                    }}
                    className="text-xs text-emerald-700 hover:text-emerald-800 font-bold underline cursor-pointer px-2 py-1"
                  >
                    Réinitialiser filtres
                  </button>
                )}
              </div>
            </div>

            {/* Banner Annonces Favorites si activé */}
            {isFavoritesOnly && (
              <div className="bg-rose-50 border border-rose-200 text-rose-950 p-4 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-2.5">
                  <Heart className="w-5 h-5 text-rose-600 fill-rose-600 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold">Vos Annonces Favorites</h3>
                    <p className="text-xs text-rose-700">{filteredAds.length} annonce(s) enregistrée(s)</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFavoritesOnly(false)}
                  className="bg-white hover:bg-rose-100 text-rose-800 font-bold text-xs px-3 py-1.5 rounded-xl border border-rose-200 transition-colors cursor-pointer"
                >
                  Voir tout le catalogue
                </button>
              </div>
            )}

            {/* Listings Grid or Compact List */}
            {isCatalogLoading && filteredAds.length === 0 ? (
              viewMode === 'compact' ? (
                <div
                  key="catalog-loading-compact"
                  className="space-y-3 max-w-3xl mx-auto"
                  aria-label="Chargement des annonces"
                >
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="bg-white rounded-2xl border border-slate-200 p-3 flex gap-3.5">
                      <Skeleton className="w-[104px] h-[104px] shrink-0" />
                      <div className="flex-1 space-y-2 py-1">
                        <Skeleton className="h-5 w-1/3" />
                        <Skeleton className="h-4 w-4/5" />
                        <Skeleton className="h-3.5 w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  key="catalog-loading-grid"
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6"
                  aria-label="Chargement des annonces"
                >
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <Skeleton aspectRatio="16/10" variant="rectangular" className="w-full" />
                      <div className="p-3.5 space-y-2.5">
                        <Skeleton className="h-6 w-1/2" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-3.5 w-2/3" />
                        <div className="pt-2 flex gap-2">
                          <Skeleton className="h-11 flex-1" />
                          <Skeleton className="h-11 w-11" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : filteredAds.length > 0 ? (() => {
              const totalPages = Math.max(1, Math.ceil(filteredAds.length / ADS_PER_PAGE));
              const safePage = Math.min(Math.max(1, currentPage), totalPages);
              const pageStart = (safePage - 1) * ADS_PER_PAGE;
              const pageAds = filteredAds.slice(pageStart, pageStart + ADS_PER_PAGE);

              const goToPage = (nextPage: number) => {
                const clamped = Math.min(Math.max(1, nextPage), totalPages);
                if (clamped === safePage) return;
                setCurrentPage(clamped);
                searchResultsHeaderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              };

              const getVisiblePageItems = (): Array<number | 'ellipsis'> => {
                if (totalPages <= 10) {
                  return Array.from({ length: totalPages }, (_, i) => i + 1);
                }
                const items: Array<number | 'ellipsis'> = [1];
                const windowStart = Math.max(2, safePage - 2);
                const windowEnd = Math.min(totalPages - 1, safePage + 2);
                if (windowStart > 2) items.push('ellipsis');
                for (let p = windowStart; p <= windowEnd; p++) items.push(p);
                if (windowEnd < totalPages - 1) items.push('ellipsis');
                items.push(totalPages);
                return items;
              };

              return (
                <>
                  {viewMode === 'compact' ? (
                    <div className="space-y-3 max-w-3xl mx-auto">
                      {pageAds.map((ad, idx) => (
                        <AdCardCompact
                          key={ad.id}
                          ad={ad}
                          isPriority={idx < 4}
                          isFavorite={activeFavoriteIds.includes(ad.id)}
                          onToggleFavorite={handleToggleFavorite}
                          onSelectAd={(selected) => handleSelectAdDetail(selected)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
                      {pageAds.map((ad, idx) => {
                        const isOwner = isAdOwner(ad, currentUser);
                        return (
                          <AdCard
                            key={ad.id}
                            ad={ad}
                            isPriority={idx < 4}
                            isOwner={isOwner}
                            isFavorite={activeFavoriteIds.includes(ad.id)}
                            onToggleFavorite={handleToggleFavorite}
                            onSelectAd={(selected) => handleSelectAdDetail(selected)}
                            onOpenExtendModal={isOwner ? () => handleTriggerExtend(ad) : undefined}
                            onEditAd={isOwner ? () => handleTriggerEdit(ad) : undefined}
                          />
                        );
                      })}
                    </div>
                  )}

                  {totalPages > 1 && (
                    <nav
                      aria-label="Pagination du catalogue"
                      className="flex items-center justify-center gap-1 sm:gap-2 pt-8 pb-2 flex-wrap"
                    >
                      <button
                        type="button"
                        onClick={() => goToPage(safePage - 1)}
                        disabled={safePage <= 1}
                        aria-label="Page précédente"
                        className="w-11 h-11 rounded-full border border-slate-200 bg-white flex items-center justify-center transition-colors mr-1 sm:mr-3 cursor-pointer text-slate-600 hover:border-slate-400 hover:text-slate-900 disabled:text-slate-300 disabled:border-slate-100 disabled:cursor-not-allowed"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>

                      {getVisiblePageItems().map((item, idx) =>
                        item === 'ellipsis' ? (
                          <span
                            key={`ellipsis-${idx}`}
                            className="px-1.5 text-sm text-slate-400 select-none"
                            aria-hidden="true"
                          >
                            …
                          </span>
                        ) : (
                          <button
                            key={item}
                            type="button"
                            onClick={() => goToPage(item)}
                            aria-label={`Page ${item}`}
                            aria-current={item === safePage ? 'page' : undefined}
                            className={`min-w-[36px] sm:min-w-[40px] min-h-[44px] px-2 flex flex-col items-center justify-center text-sm transition-colors cursor-pointer ${
                              item === safePage
                                ? 'text-slate-900 font-bold'
                                : 'text-slate-500 font-medium hover:text-slate-900'
                            }`}
                          >
                            <span
                              className={`pb-1 px-0.5 leading-none border-b-2 transition-colors ${
                                item === safePage ? 'border-slate-900' : 'border-transparent'
                              }`}
                            >
                              {item}
                            </span>
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => goToPage(safePage + 1)}
                        disabled={safePage >= totalPages}
                        aria-label="Page suivante"
                        className="w-11 h-11 rounded-full border border-slate-200 bg-white flex items-center justify-center transition-colors ml-1 sm:ml-3 cursor-pointer text-slate-600 hover:border-slate-400 hover:text-slate-900 disabled:text-slate-300 disabled:border-slate-100 disabled:cursor-not-allowed"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </nav>
                  )}
                </>
              );
            })() : isFavoritesOnly && visibleFavoriteIds.length === 0 ? (
              <div
                key="catalog-favorites-empty"
                className="bg-white rounded-3xl p-10 text-center border border-slate-200 shadow-xs max-w-md mx-auto space-y-4"
              >
                <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
                  <Heart className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="font-extrabold text-base text-slate-900">Aucun favori pour le moment</h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Touchez le cœur d'une annonce pour la retrouver ici.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFavoritesOnly(false)}
                  className="bg-emerald-600 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer"
                >
                  Voir tout le catalogue
                </button>
              </div>
            ) : (
              <div
                key={`catalog-zero-results-${activeCategory}-${searchQuery.trim()}-${isVipCornerActive ? 'vip' : 'all'}-${isFavoritesOnly ? 'fav' : 'pub'}`}
                className="space-y-8"
              >
                <div className="bg-white rounded-3xl p-10 text-center border border-slate-200 shadow-xs max-w-md mx-auto space-y-4">
                  <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                    <Search className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="font-extrabold text-base text-slate-900">
                      Aucune annonce ne correspond à vos filtres
                    </h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Essayez d'élargir votre recherche ou de réinitialiser la province ou la ville.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleResetAllCategoryFilters();
                      setActiveCategory('ALL');
                      setIsFavoritesOnly(false);
                    }}
                    className="bg-emerald-600 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer"
                  >
                    Réinitialiser tous les filtres
                  </button>
                </div>

                {zeroResultsSuggestions.length > 0 && (
                  <section id="catalog-voir-plutot" className="space-y-4 pt-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-amber-500" />
                          <span>Voir plutôt</span>
                        </h4>
                        <p className="text-xs text-slate-500">
                          Annonces mises en avant qui pourraient également vous intéresser
                        </p>
                      </div>
                    </div>

                    {viewMode === 'compact' ? (
                      <div
                        key={`catalog-voir-plutot-compact-${activeCategory}-${searchQuery.trim()}`}
                        className="space-y-3 max-w-3xl mx-auto"
                      >
                        {zeroResultsSuggestions.map((ad) => (
                          <AdCardCompact
                            key={ad.id}
                            ad={ad}
                            isFavorite={activeFavoriteIds.includes(ad.id)}
                            onToggleFavorite={handleToggleFavorite}
                            onSelectAd={(selected) => handleSelectAdDetail(selected)}
                          />
                        ))}
                      </div>
                    ) : (
                      <div
                        key={`catalog-voir-plutot-grid-${activeCategory}-${searchQuery.trim()}`}
                        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6"
                      >
                        {zeroResultsSuggestions.map((ad) => {
                          const isOwner = isAdOwner(ad, currentUser);
                          return (
                            <AdCard
                              key={ad.id}
                              ad={ad}
                              isOwner={isOwner}
                              isFavorite={activeFavoriteIds.includes(ad.id)}
                              onToggleFavorite={handleToggleFavorite}
                              onSelectAd={(selected) => handleSelectAdDetail(selected)}
                              onOpenExtendModal={isOwner ? () => handleTriggerExtend(ad) : undefined}
                              onEditAd={isOwner ? () => handleTriggerEdit(ad) : undefined}
                            />
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </div>

        {/* TAB 2: USER DEDICATED DASHBOARD ("MON ESPACE ANNONCEUR") */}
        {frontendTab === 'user-dashboard' && (
          currentUser ? (
            <React.Suspense fallback={<div className="p-12 text-center text-slate-400 font-bold">Chargement de votre espace...</div>}>
              <UserDashboard
                currentUser={currentUser}
                ads={ads}
                onOpenPublishModal={handleTriggerPublish}
                onOpenExtendModal={(ad) => handleTriggerExtend(ad)}
                onEditAd={(ad) => handleTriggerEdit(ad)}
                onSelectAdDetail={(ad) => handleSelectAdDetail(ad)}
                onDeleteAd={handleDeleteAd}
                onLogout={handleLogout}
                onBoostAd={handleBoostAd}
                onUpdateUser={handleUpdateUserProfile}
                onSwitchToAdmin={onSwitchToAdmin}
                onToggleFavorite={handleToggleFavorite}
                initialTab={dashboardInitialTab}
                notifications={userNotifications}
                fcmVapidKey={fcmVapidKey}
                hasMoreNotifications={userNotifications.length >= notifLimit && notifLimit < 200}
                onLoadMoreNotifications={() => setNotifLimit((prev) => Math.min(200, prev + 40))}
                onNotificationNavigate={handleNotificationNavigate}
                onOpenCompanyPage={handleOpenCompanyPage}
              />
            </React.Suspense>
          ) : (
            <div className="bg-white rounded-3xl p-8 sm:p-12 text-center border border-slate-200 shadow-sm max-w-lg mx-auto space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
                <User className="w-8 h-8" />
              </div>
              <h2 className="text-xl font-black text-slate-900">Espace Personnel Annonceur</h2>
              <p className="text-xs text-slate-600">
                Connectez-vous via votre numéro de téléphone gabonais (+241) pour retrouver vos annonces déposées, suivre leur validation en modération et gérer leur durée.
              </p>
              <button
                onClick={() => {
                  if (!authReady) {
                    showToast("Initialisation de votre session en cours, veuillez patienter...");
                    return;
                  }
                  setPostLoginIntent('DASHBOARD');
                  setAuthTriggerPurpose('DASHBOARD');
                  setIsPhoneAuthOpen(true);
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs px-6 py-3 rounded-xl shadow-md transition-all inline-flex items-center gap-2"
              >
                <User className="w-4 h-4" />
                <span>Se connecter à mon Espace</span>
              </button>
            </div>
          )
        )}
      </main>

      {/* Frontend Footer - Extra bottom padding on mobile/tablet so floating bottom nav doesn't overlap footer */}
      <footer className="bg-emerald-950 text-emerald-100 border-t border-emerald-900 mt-14 pt-10 pb-28 lg:pb-10 text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 pb-8 border-b border-emerald-900/80">
            {/* Brand Column */}
            <div className="space-y-3">
              <BizboosterLogo variant="horizontal" theme="dark" iconSize={38} />
              <p className="text-emerald-200/80 text-xs leading-relaxed">
                Portail gabonais de petites annonces entre particuliers et professionnels dans les 9 provinces du Gabon.
              </p>
            </div>

            {/* Categories Column */}
            <div className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-amber-400">
                Catégories (9 rubriques)
              </h3>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-emerald-200/90">
                {(
                  [
                    ['IMMOBILIER', 'Immobilier'],
                    ['MATERIEL_ROULANT', 'Matériel roulant'],
                    ['EMPLOI', 'Emploi & Bâtiment'],
                    ['BRIC_A_BRAC', 'Bric-à-Brac'],
                    ['EVENEMENTS', 'Événements'],
                    ['COURS_A_DOMICILE', 'Cours à domicile'],
                    ['AUTRES_EMPLOIS', 'Autres emplois'],
                    ['ALL', 'Tout voir'],
                  ] as const
                ).map(([cat, label]) => (
                  <li key={cat}>
                    <button
                      type="button"
                      onClick={() => {
                        setFrontendTab('catalog');
                        setActiveCategory(cat);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="hover:text-amber-300 transition-colors cursor-pointer text-left"
                    >
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Navigation & Legal Column */}
            <div className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-amber-400">
                Plateforme & Informations
              </h3>
              <ul className="space-y-2 text-xs text-emerald-200/90">
                <li>
                  <button
                    type="button"
                    onClick={handleTriggerPublish}
                    className="hover:text-amber-300 transition-colors cursor-pointer font-semibold"
                  >
                    + Déposer une annonce
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      if (currentUser) {
                        setFrontendTab('user-dashboard');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      } else {
                        if (!authReady) {
                          showToast("Initialisation de votre session en cours, veuillez patienter...");
                          return;
                        }
                        setPostLoginIntent('DASHBOARD');
                        setAuthTriggerPurpose('DASHBOARD');
                        setIsPhoneAuthOpen(true);
                      }
                    }}
                    className="hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    {currentUser ? 'Mon Espace Annonceur' : 'Connexion Annonceur'}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setIsCguModalOpen(true)}
                    className="hover:text-amber-300 underline underline-offset-2 transition-colors cursor-pointer text-left"
                  >
                    Conditions Générales (CGU) & Non-responsabilité
                  </button>
                </li>
              </ul>
            </div>

            {/* Trust & Mobile Money Column */}
            <div className="space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-amber-400">
                Paiements & Sécurité
              </h3>
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-1.5 bg-red-500/15 border border-red-400/30 text-red-200 px-2.5 py-1 rounded-lg text-[11px] font-bold">
                  ✓ Airtel Money
                </span>
                <span className="inline-flex items-center gap-1.5 bg-sky-500/15 border border-sky-400/30 text-sky-200 px-2.5 py-1 rounded-lg text-[11px] font-bold">
                  ✓ Moov Money
                </span>
                <span className="inline-flex items-center gap-1.5 bg-amber-500/15 border border-amber-400/30 text-amber-200 px-2.5 py-1 rounded-lg text-[11px] font-bold">
                  ✓ Visa / Mastercard
                </span>
              </div>
              <p className="text-[11px] text-emerald-200/80 leading-relaxed">
                Consultation 100% gratuite • Vente & Location • Modération active des publications.
              </p>
            </div>
          </div>

          <div className="pt-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-emerald-300/75">
            <span>© {new Date().getFullYear()} BIZBOOSTER Gabon — Solution anti-perte de temps</span>
            <span>Paiements mobiles &amp; cartes sécurisés • Gabon</span>
          </div>
        </div>
        {/* Spacer guarantee: BottomTabBar (+ raised publish button + safe area) will never cover footer content */}
        <div className="h-24 pb-[env(safe-area-inset-bottom)] lg:hidden" aria-hidden="true" />
      </footer>

      {/* MODALS */}
      <React.Suspense
        fallback={
          isPhoneAuthOpen ||
          Boolean(activeSelectedAd) ||
          isPublishModalOpen ||
          Boolean(selectedAdForExtend) ||
          Boolean(adToEdit) ||
          isFilterSheetOpen ? (
            <ModalLoadingOverlay label="Chargement de l'interface..." />
          ) : null
        }
      >
        {/* 1. Phone SMS Login & Terms Acceptance Modal */}
        <PhoneAuthModal
          isOpen={isPhoneAuthOpen}
          onClose={() => setIsPhoneAuthOpen(false)}
          onSuccessLogin={handleLoginSuccess}
          initialMode={authTriggerPurpose === 'PUBLISH' ? 'PUBLISH_TRIGGER' : 'LOGIN'}
          allowedAuthCountries={allowedAuthCountries}
        />

        {/* 2. Detail View: Modal on Desktop (>=1024px), Full-Screen Page on Mobile (<1024px) */}
        {activeSelectedAd && (
          isDesktop ? (
            <AdDetailModal
              ad={activeSelectedAd}
              onClose={handleCloseAdDetail}
              onOpenExtendModal={(ad) => handleTriggerExtend(ad)}
              onEditAd={(ad) => handleTriggerEdit(ad)}
              currentUser={currentUser}
              isFavorite={activeSelectedAd ? activeFavoriteIds.includes(activeSelectedAd.id) : false}
              onToggleFavorite={handleToggleFavorite}
              onRequireAuth={() => {
                setAuthTriggerPurpose('DASHBOARD');
                setIsPhoneAuthOpen(true);
              }}
              onOpenCompanyPage={handleOpenCompanyPage}
              onOpenKyc={() => {
                handleCloseAdDetail();
                setDashboardInitialTab('ADS');
                setFrontendTab('user-dashboard');
                showToast("Complétez votre vérification d'identité depuis votre espace personnel.");
              }}
            />
          ) : (
            <AdDetailPage
              ad={activeSelectedAd}
              onClose={handleCloseAdDetail}
              onOpenExtendModal={(ad) => handleTriggerExtend(ad)}
              onEditAd={(ad) => handleTriggerEdit(ad)}
              currentUser={currentUser}
              isFavorite={activeSelectedAd ? activeFavoriteIds.includes(activeSelectedAd.id) : false}
              onToggleFavorite={handleToggleFavorite}
              onRequireAuth={() => {
                setAuthTriggerPurpose('DASHBOARD');
                setIsPhoneAuthOpen(true);
              }}
              onOpenCompanyPage={handleOpenCompanyPage}
              onOpenKyc={() => {
                handleCloseAdDetail();
                setDashboardInitialTab('ADS');
                setFrontendTab('user-dashboard');
                showToast("Complétez votre vérification d'identité depuis votre espace personnel.");
              }}
            />
          )
        )}

        {/* 2b. Public Company Showcase Overlay (/entreprise/:slugOrId) */}
        {companySlug && (
          <div className="fixed inset-0 z-40 bg-slate-100 overflow-y-auto pb-24">
            <div className="max-w-6xl mx-auto p-4 sm:p-6">
              <React.Suspense fallback={<div className="p-12 text-center text-slate-400 font-bold">Chargement de la vitrine entreprise...</div>}>
                <CompanyShowcasePage
                  slugOrId={companySlug}
                  allAds={ads}
                  favoriteIds={activeFavoriteIds}
                  onToggleFavorite={handleToggleFavorite}
                  onSelectAd={(ad) => handleSelectAdDetail(ad)}
                  onBack={handleCloseCompanyPage}
                />
              </React.Suspense>
            </div>
          </div>
        )}

        {/* 2c. Alert Subscription Modal */}
        {isAlertModalOpen && currentUser && (
          <React.Suspense fallback={null}>
            <AlertSubscriptionModal
              initialFilters={{
                mainCategory: activeCategory,
                keyword: searchQuery.trim() || undefined,
                province: globalProvince || immoProvince || vehicleProvince || emploiProvince || tutoringProvince || extraProvince || undefined,
                city: globalCity || immoCity || vehicleCity || emploiCity || tutoringCity || extraCity || undefined,
                vehicleBrand: vehicleBrand || undefined,
                vehicleModel: vehicleModel || undefined,
                priceMin: priceMin ? Number(priceMin) : undefined,
                priceMax: priceMax ? Number(priceMax) : undefined,
                verifiedEmployerOnly: verifiedEmployerOnly || undefined,
              }}
              fcmVapidKey={fcmVapidKey}
              onClose={() => setIsAlertModalOpen(false)}
              onSaved={(msg) => showToast(msg, 'success')}
            />
          </React.Suspense>
        )}

        {/* 3. Full Publishing & Mobile Payment Wizard */}
        <PublishAdModal
          isOpen={isPublishModalOpen}
          onClose={() => setIsPublishModalOpen(false)}
          onAdPublished={handleAdPublished}
          currentUser={currentUser}
          userAds={myAds}
          onUpdateUser={handleUpdateUserProfile}
          onSwitchToUserDashboard={() => {
            setFrontendTab('user-dashboard');
          }}
        />

        {/* 4. Extend Ad Validity Modal */}
        <ExtendAdModal
          ad={selectedAdForExtend}
          currentUser={currentUser}
          onClose={() => setSelectedAdForExtend(null)}
          onExtendSuccess={handleExtendSuccess}
        />

        {/* 4b. Coin VIP Info Modal */}
        {isVipInfoModalOpen && (
          <div
            className="app-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Informations Coin VIP"
            onClick={() => setIsVipInfoModalOpen(false)}
          >
            <div
              className="app-modal-dialog bg-white rounded-3xl w-full max-w-md shadow-2xl border border-amber-200 overflow-hidden animate-in fade-in zoom-in-95"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-gradient-to-r from-amber-500 to-yellow-500 px-5 py-4 flex items-center justify-between text-slate-950">
                <div className="flex items-center gap-2.5">
                  <span className="text-xl">👑</span>
                  <div>
                    <h3 className="font-black text-sm">Coin VIP — Biens d'Exception</h3>
                    <span className="text-[10px] font-black uppercase tracking-wider opacity-80">
                      Placement 100% Gratuit
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsVipInfoModalOpen(false)}
                  className="p-1.5 rounded-full hover:bg-black/10 cursor-pointer"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
                <p>
                  Le <strong>Coin VIP</strong> regroupe les annonces les plus prestigieuses du Gabon.
                </p>
                <ul className="space-y-1.5 list-disc pl-4">
                  <li>
                    <strong>Immobilier :</strong> villas, maisons, appartements, terrains dès <strong>75M FCFA</strong> ou locations dès <strong>1M FCFA/mois</strong>.
                  </li>
                  <li>
                    <strong>Matériel Roulant :</strong> voitures dès <strong>25M FCFA</strong>, motos de luxe dès <strong>5M FCFA</strong> ou locations dès <strong>50k FCFA/jour</strong>.
                  </li>
                </ul>
                <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3 font-medium">
                  Les annonces qualifiées y sont automatiquement mises en avant sans aucun frais supplémentaire.
                </p>
                <button
                  type="button"
                  onClick={() => setIsVipInfoModalOpen(false)}
                  className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 4c. Offre de Bienvenue Modal (après inscription réussie) */}
        {showWelcomeOfferModal && currentUser && (
          <div
            className="app-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Offre de Bienvenue"
            onClick={() => setShowWelcomeOfferModal(false)}
          >
            <div
              className="app-modal-dialog bg-white rounded-3xl w-full max-w-sm shadow-2xl border border-emerald-200 overflow-hidden animate-in fade-in zoom-in-95"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-gradient-to-r from-emerald-700 to-teal-700 px-5 py-5 text-white text-center space-y-1">
                <span className="inline-block bg-amber-400 text-slate-950 text-xs font-black px-3 py-1 rounded-full">
                  -{currentUser.welcomePromoDiscountPercent || 60}%
                </span>
                <h3 className="font-black text-lg pt-1">Offre de Bienvenue</h3>
              </div>
              <div className="p-5 text-center space-y-4">
                <p className="text-sm text-slate-700 leading-relaxed">
                  Bienvenue sur BIZBOOSTER Gabon ! Profitez de{' '}
                  <strong className="text-emerald-700">
                    -{currentUser.welcomePromoDiscountPercent || 60}%
                  </strong>{' '}
                  sur les frais de base de vos{' '}
                  <strong>{currentUser.welcomePromoMaxAds || 3} premières annonces</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => setShowWelcomeOfferModal(false)}
                  className="w-full py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-sm cursor-pointer transition-colors"
                >
                  Compris
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 5. Warning confirmation modal for editing an already online ad */}
        <ConfirmEditOnlineModal
          isOpen={!!adPendingEditConfirm}
          ad={adPendingEditConfirm}
          onClose={() => setAdPendingEditConfirm(null)}
          onConfirm={() => {
            if (adPendingEditConfirm) {
              setAdToEdit(adPendingEditConfirm);
              setAdPendingEditConfirm(null);
            }
          }}
        />

        {/* 6. Edit Ad Modal */}
        <EditAdModal
          isOpen={!!adToEdit}
          ad={adToEdit}
          currentUser={currentUser}
          onClose={() => setAdToEdit(null)}
          onSave={handleSaveEditedAd}
        />

        {/* 7. Mobile Unified Filter Sheet (Section 5.5) */}
        {isFilterSheetOpen && (
          <FilterSheet
            isOpen={isFilterSheetOpen}
            onClose={() => setIsFilterSheetOpen(false)}
            activeCategory={activeCategory}
            resultsCount={filteredAds.length}
            immoTransaction={immoTransaction}
            onChangeImmoTransaction={handleChangeImmoTransaction}
            immoPropertyType={immoPropertyType}
            onChangeImmoPropertyType={setImmoPropertyType}
            immoProvince={immoProvince}
            onChangeImmoProvince={setImmoProvince}
            immoCity={immoCity}
            onChangeImmoCity={setImmoCity}
            immoNeighborhood={immoNeighborhood}
            onChangeImmoNeighborhood={setImmoNeighborhood}
            vehicleSubcategory={vehicleSubcategory}
            onChangeVehicleSubcategory={setVehicleSubcategory}
            vehicleBrand={vehicleBrand}
            onChangeVehicleBrand={setVehicleBrand}
            vehicleModel={vehicleModel}
            onChangeVehicleModel={setVehicleModel}
            vehicleTransaction={vehicleTransaction}
            onChangeVehicleTransaction={handleChangeVehicleTransaction}
            vehicleProvince={vehicleProvince}
            onChangeVehicleProvince={setVehicleProvince}
            vehicleCity={vehicleCity}
            onChangeVehicleCity={setVehicleCity}
            bricCategory={bricCategory}
            onChangeBricCategory={setBricCategory}
            extraProvince={extraProvince}
            onChangeExtraProvince={setExtraProvince}
            extraCity={extraCity}
            onChangeExtraCity={setExtraCity}
            emploiJobKind={emploiJobKind}
            onChangeEmploiJobKind={handleChangeEmploiJobKind}
            emploiJobType={emploiJobType}
            onChangeEmploiJobType={setEmploiJobType}
            emploiProvince={emploiProvince}
            onChangeEmploiProvince={setEmploiProvince}
            emploiCity={emploiCity}
            onChangeEmploiCity={setEmploiCity}
            tutoringKind={tutoringKind}
            onChangeTutoringKind={setTutoringKind}
            tutoringSubject={tutoringSubject}
            onChangeTutoringSubject={setTutoringSubject}
            tutoringLevel={tutoringLevel}
            onChangeTutoringLevel={setTutoringLevel}
            tutoringProvince={tutoringProvince}
            onChangeTutoringProvince={setTutoringProvince}
            tutoringCity={tutoringCity}
            onChangeTutoringCity={setTutoringCity}
            necroMinistry={necroMinistry}
            onChangeNecroMinistry={setNecroMinistry}
            avisFilterCategory={avisFilterCategory}
            onChangeAvisFilterCategory={setAvisFilterCategory}
            autresEmploisFilterSub={autresEmploisFilterSub}
            onChangeAutresEmploisFilterSub={setAutresEmploisFilterSub}
            eventFilterType={eventFilterType}
            onChangeEventFilterType={setEventFilterType}
            globalTransaction={globalTransaction}
            onChangeGlobalTransaction={handleChangeGlobalTransaction}
            globalProvince={globalProvince}
            onChangeGlobalProvince={setGlobalProvince}
            globalCity={globalCity}
            onChangeGlobalCity={setGlobalCity}
            priceMin={priceMin}
            onChangePriceMin={setPriceMin}
            priceMax={priceMax}
            onChangePriceMax={setPriceMax}
            isVipCornerActive={isVipCornerActive}
            onToggleVipCorner={() => setIsVipCornerActive(!isVipCornerActive)}
            verifiedEmployerOnly={verifiedEmployerOnly}
            onToggleVerifiedEmployerOnly={() => setVerifiedEmployerOnly((prev) => !prev)}
            onResetAllFilters={handleResetAllCategoryFilters}
          />
        )}
      </React.Suspense>

      {/* 5. Logout Confirmation Modal */}
      <LogoutConfirmModal
        isOpen={isLogoutConfirmOpen}
        onClose={() => setIsLogoutConfirmOpen(false)}
        onConfirm={handleConfirmLogout}
        title="Déconnexion de votre compte"
        message="Êtes-vous certain de vouloir vous déconnecter de votre Espace Annonceur BizBooster Gabon ?"
        confirmText="Déconnexion"
        cancelText="Rester connecté"
      />

      {/* 6. CGU & Clause de Non-responsabilité Modal (Point 2) */}
      <CguModal
        isOpen={isCguModalOpen}
        onClose={() => setIsCguModalOpen(false)}
      />

      {/* 7. Delete Ad Confirmation Modal (Replaces browser confirm dialog - Point 6) */}
      <DeleteConfirmModal
        isOpen={!!adPendingDelete}
        onClose={() => setAdPendingDelete(null)}
        onConfirm={handleConfirmDeleteAd}
        title="Supprimer cette annonce ?"
        adTitle={adPendingDelete?.title}
        message="Êtes-vous certain de vouloir supprimer cette annonce ? Cette action est irréversible et retirera définitivement votre annonce du catalogue."
        confirmText="Supprimer définitivement"
        cancelText="Annuler"
      />

      {/* 8. Mobile Arc Category Menu (Point 2) */}
      <MobileArcCategoryMenu
        isOpen={isMobileArcMenuOpen}
        onClose={() => setIsMobileArcMenuOpen(false)}
        activeCategory={activeCategory}
        onSelectCategory={(cat) => {
          handleSelectCategory(cat);
          setIsMobileArcMenuOpen(false);
        }}
        categoryCounts={categoryCounts}
      />

      {/* 9. User Preferences First Visit Modal (Point 3) */}
      <UserPreferencesModal
        isOpen={isPrefModalOpen}
        initialPreferences={currentUser?.preferences}
        onClose={() => setIsPrefModalOpen(false)}
        onSavePreferences={(prefs) => {
          setGuestPreferencesHandled(true);
          setInMemorySelectedPreferences(prefs);
          if (currentUser?.id) {
            updateDoc(doc(db, 'users', currentUser.id), {
              preferences: { ...prefs, skipped: false },
            })
              .then(() => {
                showToast("Vos préférences d'annonces ont été enregistrées !", 'success');
              })
              .catch((err) => {
                console.warn('Could not save preferences to Firestore:', err);
                showToast(
                  "Impossible d'enregistrer vos préférences sur le serveur. Elles restent actives localement.",
                  'error'
                );
              });
          } else {
            try {
              window.localStorage.setItem(
                GUEST_PREFS_STATE_KEY,
                JSON.stringify({ status: 'saved', savedAtMs: Date.now() })
              );
            } catch {}
            showToast("Vos préférences d'annonces ont été enregistrées !", 'success');
          }
        }}
        onSkipPreferences={() => {
          setGuestPreferencesHandled(true);
          if (currentUser?.id) {
            updateDoc(doc(db, 'users', currentUser.id), {
              preferences: {
                preferredCategories: currentUser.preferences?.preferredCategories || [],
                preferredProvinces: currentUser.preferences?.preferredProvinces || [],
                skipped: true,
              },
            }).catch(() => {});
          } else {
            try {
              window.localStorage.setItem(
                GUEST_PREFS_STATE_KEY,
                JSON.stringify({ status: 'skipped', skippedAtMs: Date.now() })
              );
            } catch {}
          }
        }}
      />

      {/* 10. Notifications In-App Système (Modale en haut d'écran, max 15s) */}
      <InAppNotificationModal
        currentUser={currentUser}
        notifications={userNotifications}
        userAds={userAds}
        onSelectAdDetail={(ad) => handleSelectAdDetail(ad)}
        onOpenExtendModal={(ad) => handleTriggerExtend(ad)}
        onEditAd={(ad) => handleTriggerEdit(ad)}
        onOpenSubscriptions={() => {
          setCompanySlug(null);
          setDashboardInitialTab('SUBSCRIPTIONS');
          setFrontendTab('user-dashboard');
        }}
        onOpenNotificationsTab={() => {
          setCompanySlug(null);
          setDashboardInitialTab('NOTIFICATIONS');
          setFrontendTab('user-dashboard');
        }}
        onOpenCompanyPage={handleOpenCompanyPage}
        onBoostAd={(ad) => handleBoostAd(ad.id)}
      />

      {/* 11. Bouton Retour en haut de page dans l'espace catalogue (Point 6) */}
      {frontendTab === 'catalog' && showScrollTop && (
        <button
          onClick={scrollToTopInstant}
          className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] lg:bottom-8 right-5 z-30 bg-emerald-700 hover:bg-emerald-800 text-white p-3.5 rounded-full shadow-2xl border-2 border-emerald-400/50 hover:scale-110 active:scale-95 transition-all cursor-pointer flex items-center justify-center group"
          title="Retour immédiat en haut de page"
          aria-label="Retour immédiat en haut du catalogue"
          id="scroll-to-top-button"
        >
          <ArrowUp className="w-5 h-5 text-white transition-transform group-hover:-translate-y-0.5" />
        </button>
      )}

      {/* 6. Native Mobile Bottom Navigation Bar (5 tabs, 56px center button, safe area aware) */}
      <BottomTabBar
        activeTab={currentBottomTab}
        onTabChange={(tab) => {
          if (tab === 'home') {
            setIsFavoritesOnly(false);
            setFrontendTab('catalog');
            setIsSearchFocused(false);
            setShowTopSearchBar(true);
            scrollToTopInstant();
          } else if (tab === 'search') {
            setIsFavoritesOnly(false);
            setFrontendTab('catalog');
            setShowTopSearchBar(true);
            setIsSearchFocused(true);
            setTimeout(() => {
              topSearchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              topSearchInputRef.current?.focus();
            }, 60);
          } else if (tab === 'favorites') {
            // La liste des favoris s'ouvre sans filtre, pour correspondre au compteur
            handleSelectCategory('ALL');
            handleResetAllCategoryFilters();
            setIsFavoritesOnly(true);
            setFrontendTab('catalog');
            scrollToTopInstant();
          } else if (tab === 'account') {
            if (currentUser) {
              setFrontendTab('user-dashboard');
              scrollToTopInstant();
            } else {
              if (!authReady) {
                showToast("Initialisation de votre session en cours, veuillez patienter...");
                return;
              }
              setPostLoginIntent('DASHBOARD');
              setAuthTriggerPurpose('DASHBOARD');
              setIsPhoneAuthOpen(true);
            }
          }
        }}
        onPublishClick={handleTriggerPublish}
        favoritesCount={visibleFavoriteIds.length}
        isLoggedIn={Boolean(currentUser)}
      />
    </div>
  );
}

export default function App() {
  const { currentUser, setCurrentUser, authReady, profileError, setProfileError } = useUserProfile();
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isBypassHost = isTestingBypassHost(currentHostname);

  // Configuration publique temps réel (settings/public_config) :
  // - showTestAds : défaut OFF (false)
  // - comingSoon  : défaut ON (true) sur les domaines personnalisés (ex: bizboosterstore.com) ;
  //                 bizbooster-gabon-e08ff.web.app et localhost restent toujours accessibles pour les tests.
  const [showTestAds, setShowTestAds] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('bizbooster_show_test_ads');
      if (saved !== null) return saved === 'true';
    } catch {}
    return false;
  });
  const [comingSoonMode, setComingSoonMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('bizbooster_coming_soon');
      if (saved !== null) return saved === 'true';
    } catch {}
    return true;
  });
  const [fcmVapidKey, setFcmVapidKey] = useState<string>('');
  const [allowedAuthCountries, setAllowedAuthCountries] = useState<SupportedCountry[]>([
    ...DEFAULT_ALLOWED_AUTH_COUNTRIES,
  ]);
  const [publicConfigResolved, setPublicConfigResolved] = useState<boolean>(() => {
    if (isBypassHost) return true;
    try {
      return localStorage.getItem('bizbooster_coming_soon') !== null;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const fallbackTimer = setTimeout(() => {
      setPublicConfigResolved(true);
    }, 2500);

    const unsub = onSnapshot(
      doc(db, 'settings', 'public_config'),
      (snap) => {
        clearTimeout(fallbackTimer);
        const data = snap.exists() ? snap.data() : undefined;
        // showTestAds : absent = OFF ; comingSoon : absent = ON par défaut avant ouverture officielle
        const testAdsVal = data?.showTestAds === true;
        const comingSoonVal = resolveComingSoonFlag(data);
        syncAppCheckRuntime(
          auth.app,
          data?.appCheckEnabled === true,
          typeof data?.appCheckSiteKey === 'string' ? data.appCheckSiteKey : undefined
        );
        setShowTestAds(testAdsVal);
        setComingSoonMode(comingSoonVal);
        setFcmVapidKey(typeof data?.fcmVapidKey === 'string' ? data.fcmVapidKey : '');
        setAllowedAuthCountries(sanitizeAllowedAuthCountries(data?.allowedAuthCountries));
        setPublicConfigResolved(true);
        try {
          localStorage.setItem('bizbooster_show_test_ads', String(testAdsVal));
          localStorage.setItem('bizbooster_coming_soon', String(comingSoonVal));
        } catch {}
      },
      (err) => {
        clearTimeout(fallbackTimer);
        console.warn('public_config listener error:', err);
        setPublicConfigResolved(true);
      }
    );

    const handleTestAdsToggle = (e: any) => {
      if (typeof e?.detail?.showTestAds === 'boolean') {
        setShowTestAds(e.detail.showTestAds);
      }
    };
    const handleComingSoonToggle = (e: any) => {
      if (typeof e?.detail?.comingSoon === 'boolean') {
        setComingSoonMode(e.detail.comingSoon);
      }
    };
    window.addEventListener('bizbooster_test_ads_toggled', handleTestAdsToggle);
    window.addEventListener('bizbooster_coming_soon_toggled', handleComingSoonToggle);

    return () => {
      clearTimeout(fallbackTimer);
      unsub();
      window.removeEventListener('bizbooster_test_ads_toggled', handleTestAdsToggle);
      window.removeEventListener('bizbooster_coming_soon_toggled', handleComingSoonToggle);
    };
  }, []);

  const [currentView, setCurrentView] = useState<'frontend' | 'admin'>(() => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname.startsWith('/admin')) {
        return 'admin';
      }
    }
    return 'frontend';
  });

  useEffect(() => {
    const handlePopState = () => {
      // Point 5: Prevent the browser back button on frontend from routing to /admin
      if (window.location.pathname.startsWith('/admin')) {
        if (currentView === 'frontend') {
          // If already on frontend, replace state to root and stay on frontend
          window.history.replaceState(null, '', '/');
          return;
        }
        setCurrentView('admin');
      } else {
        setCurrentView('frontend');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentView]);

  const switchToAdmin = () => {
    setCurrentView('admin');
    if (!window.location.pathname.startsWith('/admin')) {
      window.history.pushState(null, '', '/admin');
    }
  };

  const switchToFrontend = () => {
    setCurrentView('frontend');
    // Point 5: Use replaceState so /admin is NOT kept in browser history behind frontend
    window.history.replaceState(null, '', '/');
  };

  if (!publicConfigResolved) {
    return (
      <div className="min-h-dvh bg-slate-950 flex flex-col items-center justify-center p-6 text-white">
        <div className="animate-pulse">
          <BizboosterLogo variant="stacked" iconSize={56} theme="dark" showTagline />
        </div>
      </div>
    );
  }

  if (shouldShowComingSoonPage(comingSoonMode, currentHostname)) {
    return (
      <ErrorBoundary
        fallbackTitle="Une anomalie d'affichage est survenue"
        onReset={() => window.location.reload()}
      >
        <React.Suspense
          fallback={
            <div className="min-h-dvh bg-slate-950 flex flex-col items-center justify-center p-6 text-white">
              <BizboosterLogo variant="stacked" iconSize={56} theme="dark" showTagline />
            </div>
          }
        >
          <ComingSoonPage />
        </React.Suspense>
      </ErrorBoundary>
    );
  }

  if (import.meta.env.DEV && typeof window !== 'undefined' && window.location.pathname === '/__ui') {
    return (
      <React.Suspense
        fallback={
          <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-500 text-sm">
            Chargement de la bibliothèque de composants...
          </div>
        }
      >
        <UiKitchenSink />
        <ToastContainer />
      </React.Suspense>
    );
  }

  if (currentView === 'admin') {
    if (!authReady) {
      return (
        <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white p-6">
          <div className="w-10 h-10 border-4 border-amber-400 border-t-transparent rounded-full animate-spin mb-4" />
          <p className="text-sm font-semibold text-slate-300">Vérification des accréditations administratives...</p>
        </div>
      );
    }

    // Garde d'accès dans le routeur (S-11 & S18) : Ne jamais charger le chunk AdminApp si non connecté ou non-admin
    if (!currentUser || !isUserAdmin(currentUser)) {
      return (
        <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center select-none">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center mb-5 shadow-xl">
            <ShieldCheck className="w-8 h-8 text-rose-400" />
          </div>
          <h1 className="text-2xl font-black mb-2">
            {currentUser ? 'Accès Cockpit Administrateur Refusé' : 'Espace Administration Protégé'}
          </h1>
          <p className="text-slate-400 text-sm max-w-md mb-6 leading-relaxed">
            {currentUser
              ? "Cette interface d'arbitrage et de modération est strictement réservée au personnel administratif de BIZBOOSTER Gabon."
              : "Veuillez vous connecter avec un compte administrateur autorisé ou accéder directement au portail d'administration dédié."}
          </p>
          <button
            onClick={switchToFrontend}
            className="px-6 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-lg"
          >
            Retourner au portail public
          </button>
        </div>
      );
    }

    return (
      <ErrorBoundary fallbackTitle="Anomalie d'affichage dans le Cockpit Administrateur" onReset={switchToFrontend}>
        <React.Suspense
          fallback={
            <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center text-white p-6 space-y-4">
              <div className="flex flex-col items-center justify-center animate-pulse">
                <BizboosterLogo variant="stacked" iconSize={52} theme="dark" />
              </div>
              <div className="flex items-center gap-2.5 text-emerald-400 text-sm font-bold">
                <div className="w-4 h-4 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                <span>Chargement du Cockpit Administrateur…</span>
              </div>
            </div>
          }
        >
          <AdminApp currentUser={currentUser} onSwitchToFrontend={switchToFrontend} />
        </React.Suspense>
        <ToastContainer />
      </ErrorBoundary>
    );
  }

  return (
    <>
      <ErrorBoundary
        fallbackTitle="Une anomalie d'affichage est survenue"
        onReset={() => window.location.reload()}
      >
        <PublicApp
          currentUser={currentUser}
          setCurrentUser={setCurrentUser}
          authReady={authReady}
          profileError={profileError}
          setProfileError={setProfileError}
          showTestAds={showTestAds}
          fcmVapidKey={fcmVapidKey}
          allowedAuthCountries={allowedAuthCountries}
          onSwitchToAdmin={isUserAdmin(currentUser) ? switchToAdmin : undefined}
        />
      </ErrorBoundary>
      <ToastContainer />
    </>
  );
}
