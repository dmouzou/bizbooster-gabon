import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  User,
  Phone,
  ShieldCheck,
  CheckCircle2,
  Clock,
  XCircle,
  Eye,
  PlusCircle,
  RefreshCw,
  LogOut,
  MapPin,
  Calendar,
  AlertCircle,
  ExternalLink,
  Trash2,
  Building2,
  Car,
  Package,
  Briefcase,
  Sparkles,
  ShieldAlert,
  FileText,
  X,
  Edit3,
  Crown,
  Zap,
  Check,
  ArrowRight,
  Star,
  Flame,
  KeyRound,
  Lock,
  EyeOff,
  Layers,
  AlertTriangle,
  PauseCircle,
  Heart,
  ArrowUpDown,
  Smartphone,
  CreditCard,
  Upload,
  Loader2,
  Bell,
  MessageCircle,
} from 'lucide-react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, clearLocalFirestoreCache } from '../services/firebase';
import { trackDownloadRequest } from '../services/platformMetrics';
import { Ad, EmployerProofType, UserNotificationItem, UserProfile, SubscriptionTier, BoosterPackType, AdPackType, PaymentOperator, isUserAdmin, isUserSuperAdmin } from '../types';
import { compressImageForUpload } from '../utils/imageCompressor';
import { resolveSignedDocumentUrl, uploadPrivateDocument } from '../utils/privateDocs';
import { formatFCFA, formatRemainingTime, formatFrozenRemainingTime, isAdOwner, formatPriceDisplay, formatAdPrice, getPriceOrSalaryLabel, formatPriceUnit, isJobAd, isBuildingSectorJobAd, getAdTransactionBadge, calculateBill } from '../utils/formatters';
import { isAdBoostFeatured, setInMemorySelectedPreferences } from '../utils/personalization';
import { getCategoryLabel } from '../data/categoriesData';
import { UserPreferencesModal, UserPreferences } from './UserPreferencesModal';
import { GABON_PROVINCES } from '../data/gabonLocations';
import { KycUploadModal } from './KycUploadModal';
import { MobilePaymentSimulator } from './MobilePaymentSimulator';
import { ReactivateAdModal } from './ReactivateAdModal';
import { SubscriptionUpgradeModal } from './SubscriptionUpgradeModal';
import { AdCard } from './AdCard';
import { getVisibleFavoriteIds } from '../utils/ads';
import { getAdCoverImage } from '../utils/adIllustrations';
import { AppAlertModal, AlertModalConfig } from './AppAlertModal';
import { normalizeGabonPhone, toSyntheticEmail, getAuthErrorMessage } from '../utils/phone';
import { withGlobalLoading } from '../utils/loadingManager';
import { pollPaymentStatus, attachAdPayment, previewQuote, PreviewQuoteResult } from '../services/payment';
import { CouponCodeBox } from './CouponCodeBox';
import { DashboardNotificationsTab } from './DashboardNotificationsTab';
import { CompanyShowcaseEditor } from './CompanyShowcaseEditor';

interface UserDashboardProps {
  currentUser: UserProfile;
  ads: Ad[];
  onOpenPublishModal: () => void;
  onOpenExtendModal: (ad: Ad) => void;
  onEditAd: (ad: Ad) => void;
  onSelectAdDetail: (ad: Ad) => void;
  onDeleteAd: (adId: string) => void;
  onLogout: () => void;
  onBoostAd?: (adId: string) => Promise<void>;
  onUpdateUser?: (updated: Partial<UserProfile>) => Promise<void>;
  onSwitchToAdmin?: () => void;
  onToggleFavorite?: (adId: string) => void;
  initialTab?: 'ADS' | 'FAVORITES' | 'NOTIFICATIONS' | 'SUBSCRIPTIONS' | 'PROFILE';
  notifications?: UserNotificationItem[];
  fcmVapidKey?: string;
  hasMoreNotifications?: boolean;
  onLoadMoreNotifications?: () => void;
  onNotificationNavigate?: (notif: UserNotificationItem) => void;
  onOpenCompanyPage?: (slugOrId: string) => void;
}

const TIER_ORDER: Record<SubscriptionTier, number> = {
  STANDARD: 0,
  PRO: 1,
  ELITE: 2,
  BUSINESS: 3,
};

const TIER_PRICES: Record<SubscriptionTier, number> = {
  STANDARD: 0,
  PRO: 29000,
  ELITE: 59000,
  BUSINESS: 99000,
};

const TIER_QUOTAS: Record<SubscriptionTier, number> = {
  STANDARD: 3,
  PRO: 4,
  ELITE: 7,
  BUSINESS: 10,
};

const SUBSCRIPTION_TIERS = [
  {
    tier: 'PRO' as const,
    name: 'Pro',
    price: 29000,
    period: '/ mois',
    badgeColor: 'bg-blue-600 text-white',
    ringColor: 'border-blue-300 hover:border-blue-500',
    description: 'Idéal pour indépendants, artisans et petites activités.',
    features: [
      "4 annonces gratuites incluses par mois (au-delà : facturées au tarif standard)",
      "Plafond de 4 annonces simultanées actives",
      "1 Boost 'En Tête de Liste' offert par mois (valeur 5 000 F)",
      "-25% de réduction sur toutes les prolongations",
      "Badge abonné 'Pro' sur toutes vos annonces",
      'Support prioritaire via WhatsApp',
    ],
  },
  {
    tier: 'ELITE' as const,
    name: 'Élite',
    popular: true,
    price: 59000,
    period: '/ mois',
    badgeColor: 'bg-purple-600 text-white',
    ringColor: 'border-purple-300 hover:border-purple-500',
    description: 'Parfait pour agences immobilières et concessionnaires auto.',
    features: [
      "7 annonces gratuites incluses par mois (au-delà : facturées au tarif standard)",
      "Plafond de 7 annonces simultanées actives",
      "3 Boosts 'En Tête de Liste' offerts par mois (valeur 15 000 F)",
      '-50% de réduction sur toutes les prolongations',
      'Badge prestige doré et visibilité renforcée',
      'Support prioritaire dédié 7j/7',
      'Statistiques avancées des contacts & clics WhatsApp',
    ],
  },
  {
    tier: 'BUSINESS' as const,
    name: 'Business',
    price: 99000,
    period: '/ mois',
    badgeColor: 'bg-emerald-600 text-white',
    ringColor: 'border-emerald-300 hover:border-emerald-500',
    description: 'Plafond maximal pour grandes entreprises et promoteurs.',
    features: [
      "10 annonces gratuites incluses par mois (au-delà : facturées au tarif standard)",
      "Plafond de 10 annonces simultanées (Plafond ultime du site)",
      "6 Boosts 'En Tête de Liste' offerts par mois (valeur 30 000 F)",
      'Prolongations 100% GRATUITES et illimitées (Exemption totale)',
      "Badge officiel 'Entreprise Partenaire Business'",
      'Référencement prioritaire en tête de rubrique',
      'Publication assistée directement par WhatsApp avec conseiller dédié',
    ],
  },
];

const BOOSTER_PACKS = [
  {
    type: 'BOOST_5' as const,
    name: 'Pack 5 Boosters',
    price: 15000,
    boostsCount: 5,
    description: '5 boosts "En Tête de Liste" (7 jours par boost) pour propulser vos annonces en première position.',
  },
  {
    type: 'BOOST_10' as const,
    name: 'Pack 10 Boosters',
    price: 25000,
    boostsCount: 10,
    description: '10 boosts "En Tête de Liste" (7 jours par boost) avec forte remise pour maximiser vos contacts.',
  },
];

export const UserDashboard: React.FC<UserDashboardProps> = ({
  currentUser,
  ads,
  onOpenPublishModal,
  onOpenExtendModal,
  onEditAd,
  onSelectAdDetail,
  onDeleteAd,
  onLogout,
  onBoostAd,
  onUpdateUser,
  onSwitchToAdmin,
  onToggleFavorite,
  initialTab = 'ADS',
  notifications = [],
  fcmVapidKey = '',
  hasMoreNotifications = false,
  onLoadMoreNotifications,
  onNotificationNavigate,
  onOpenCompanyPage,
}) => {
  const [dashboardTab, setDashboardTab] = useState<'ADS' | 'FAVORITES' | 'NOTIFICATIONS' | 'SUBSCRIPTIONS' | 'PROFILE'>(initialTab);
  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  useEffect(() => {
    setDashboardTab(initialTab);
  }, [initialTab]);
  // Point 5: Inclus la case 'Expirées' et la fonction 'Trier par'
  type UserDashboardFilterStatus = 'ALL' | 'ACTIVE' | 'PENDING' | 'PENDING_PAYMENT' | 'EXPIRED' | 'REJECTED' | 'SUSPENDED';
  const [filterStatus, setFilterStatus] = useState<UserDashboardFilterStatus>('ALL');
  type UserAdsSortOption = 'DATE_DESC' | 'DATE_ASC' | 'EXPIRY_ASC' | 'VIEWS_DESC' | 'PRICE_DESC' | 'PRICE_ASC';
  const [adsSortBy, setAdsSortBy] = useState<UserAdsSortOption>('DATE_DESC');
  const [isKycModalOpen, setIsKycModalOpen] = useState(false);
  const [isPreferencesModalOpen, setIsPreferencesModalOpen] = useState(false);
  const [previewDocModal, setPreviewDocModal] = useState<string | null>(null);
  const [isOpeningDocPreview, setIsOpeningDocPreview] = useState(false);
  const [reactivatingFreeAdId, setReactivatingFreeAdId] = useState<string | null>(null);

  // Demande / gestion Employeur / Entreprise Vérifié
  const [empCompanyPhone, setEmpCompanyPhone] = useState(
    currentUser.companyPhone || currentUser.contactPhone || currentUser.phoneNumber || ''
  );
  const [empBusinessAddress, setEmpBusinessAddress] = useState(currentUser.businessAddress || '');
  const [empRegNumber, setEmpRegNumber] = useState(currentUser.businessRegistrationNumber || '');
  const [empProofType, setEmpProofType] = useState<EmployerProofType>(
    currentUser.businessProofType || 'RCCM'
  );
  const [empProofFile, setEmpProofFile] = useState<File | null>(null);
  const [empSubmitting, setEmpSubmitting] = useState(false);
  const [empError, setEmpError] = useState<string | null>(null);
  const [empSuccess, setEmpSuccess] = useState<string | null>(null);

  const handleOpenSignedDocPreview = async (
    pathOrUrl: string,
    folder: 'kyc' | 'business_verifications'
  ) => {
    setIsOpeningDocPreview(true);
    try {
      const signed = await resolveSignedDocumentUrl({ pathOrUrl, folder });
      const lower = pathOrUrl.toLowerCase();
      if (lower.includes('.pdf')) {
        window.open(signed, '_blank', 'noopener,noreferrer');
      } else {
        setPreviewDocModal(signed);
      }
    } catch (err: any) {
      showAlert(err?.message || "Impossible d'ouvrir le document sécurisé.", 'error', 'Document protégé');
    } finally {
      setIsOpeningDocPreview(false);
    }
  };

  const handleSubmitEmployerVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpError(null);
    setEmpSuccess(null);

    const digits = empCompanyPhone.replace(/\D/g, '');
    if (!empCompanyPhone.trim() || digits.length < 8 || digits.length > 15) {
      setEmpError('Veuillez renseigner un numéro de téléphone société valide (8 à 15 chiffres).');
      return;
    }
    if (empBusinessAddress.trim().length < 5) {
      setEmpError("Veuillez saisir l'adresse professionnelle complète (min. 5 caractères).");
      return;
    }
    if (!empProofFile && !currentUser.businessProofUrl) {
      setEmpError('Veuillez téléverser un justificatif professionnel valide (RCCM, contrat, patente).');
      return;
    }

    setEmpSubmitting(true);
    try {
      let proofPath = currentUser.businessProofUrl || '';
      if (empProofFile) {
        let blobOrFile: Blob | File = empProofFile;
        let uploadName = empProofFile.name;
        const isImg =
          empProofFile.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(empProofFile.name);
        if (isImg) {
          const compressed = await compressImageForUpload(empProofFile, 1600, 0.88);
          blobOrFile = compressed.blob;
          uploadName = `business_proof.${compressed.mimeType === 'image/webp' ? 'webp' : 'jpg'}`;
        }
        proofPath = await withGlobalLoading(
          uploadPrivateDocument(blobOrFile, 'business_verifications', currentUser.id, uploadName),
          'Envoi sécurisé du justificatif entreprise...'
        );
      }

      const nowIso = new Date().toISOString();
      // accountType et isEmployerAccount sont verrouillés par firestore.rules
      // et appliqués exclusivement côté serveur par approveEmployerVerification.
      await updateDoc(doc(db, 'users', currentUser.id), {
        companyPhone: empCompanyPhone.trim(),
        businessAddress: empBusinessAddress.trim(),
        businessRegistrationNumber: empRegNumber.trim() || null,
        businessProofType: empProofType,
        businessProofUrl: proofPath,
        businessVerificationStatus: 'PENDING',
        businessSubmittedAt: nowIso,
      });

      setEmpProofFile(null);
      setEmpSuccess('Dossier Employeur / Entreprise transmis ! Nos modérateurs vont le vérifier.');
    } catch (err: any) {
      console.error('Employer verification error:', err);
      setEmpError(err?.message || "Erreur lors de l'envoi du dossier professionnel.");
    } finally {
      setEmpSubmitting(false);
    }
  };
  const [adToReactivate, setAdToReactivate] = useState<Ad | null>(null);
  const [adToRegularize, setAdToRegularize] = useState<Ad | null>(null);
  const [regularizeQuote, setRegularizeQuote] = useState<PreviewQuoteResult | null>(null);
  const [boostCouponCode, setBoostCouponCode] = useState<string>('');
  const [boostCouponError, setBoostCouponError] = useState<string | null>(null);
  const [boostQuote, setBoostQuote] = useState<PreviewQuoteResult | null>(null);
  const [boostQuoteLoading, setBoostQuoteLoading] = useState<boolean>(false);

  // ANOM-24 : Charger le devis officiel serveur pour régulariser une annonce PENDING_PAYMENT
  useEffect(() => {
    if (!adToRegularize) {
      setRegularizeQuote(null);
      return;
    }
    let cancelled = false;
    previewQuote({
      productId: 'AD_PUBLISH',
      metadata: {
        adId: adToRegularize.id,
        durationDays: adToRegularize.durationDays || 30,
        photoCount: adToRegularize.images?.length || 0,
        hasVideo: Boolean(adToRegularize.videoUrl),
        withBoost: Boolean(adToRegularize.boostRequested),
        requiresSubscription: false,
      },
    })
      .then((q) => {
        if (!cancelled) setRegularizeQuote(q);
      })
      .catch(() => {
        if (!cancelled) setRegularizeQuote(null);
      });
    return () => {
      cancelled = true;
    };
  }, [adToRegularize]);

  // Boost modal state (Requirement 4: single vs pack)
  const [adToBoost, setAdToBoost] = useState<Ad | null>(null);
  const [isBoostingAd, setIsBoostingAd] = useState(false);
  const [showBoostPayment, setShowBoostPayment] = useState(false);
  const [boostOption, setBoostOption] = useState<'SINGLE' | 'PACK'>('SINGLE');
  const [selectedPackForBoost, setSelectedPackForBoost] = useState<(typeof BOOSTER_PACKS)[number] | null>(null);
  const [showBoosterPacksModal, setShowBoosterPacksModal] = useState(false);
  const [isActivatingBoosterPack, setIsActivatingBoosterPack] = useState(false);
  const [isWaitingPayment, setIsWaitingPayment] = useState(false);

  // Profile update state (Requirement 3c)
  const [profileName, setProfileName] = useState(currentUser.name || '');
  const [profileProvince, setProfileProvince] = useState(currentUser.location?.province || 'Estuaire');
  const [profileCity, setProfileCity] = useState(currentUser.location?.city || 'Libreville');
  const [profileNeighborhood, setProfileNeighborhood] = useState(currentUser.location?.neighborhood || '');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileSuccessMsg, setProfileSuccessMsg] = useState<string | null>(null);

  // Resync profile fields when currentUser updates (D2)
  useEffect(() => {
    setProfileName(currentUser.name || '');
    setProfileProvince(currentUser.location?.province || 'Estuaire');
    setProfileCity(currentUser.location?.city || 'Libreville');
    setProfileNeighborhood(currentUser.location?.neighborhood || '');
  }, [currentUser]);

  // App Alert Modal State (Point 1: replaces native alert/confirm)
  const [alertModalConfig, setAlertModalConfig] = useState<AlertModalConfig | null>(null);

  const showAlert = (message: string, type: 'success' | 'error' | 'info' = 'info', title?: string) => {
    setAlertModalConfig({
      isOpen: true,
      message,
      type,
      title,
    });
  };

  // Modification de mot de passe sécurisée (Section 3.7 : Réauthentification directe sans SMS)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  // Auto-suppression de compte utilisateur
  const [showSelfDeleteModal, setShowSelfDeleteModal] = useState(false);
  const [selfDeletePassword, setSelfDeletePassword] = useState('');
  const [selfDeleteReason, setSelfDeleteReason] = useState('');
  const [selfDeleteConfirmText, setSelfDeleteConfirmText] = useState('');
  const [selfDeleteLoading, setSelfDeleteLoading] = useState(false);
  const [selfDeleteError, setSelfDeleteError] = useState<string | null>(null);
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [pwdLoading, setPwdLoading] = useState(false);
  const pwdLockRef = useRef(false);

  // Cities matching selected province in profile
  const profileCities = GABON_PROVINCES.find((p) => p.name === profileProvince)?.cities || [];

  // Subscriptions & Booster Pack payment simulator state
  const [itemToPurchase, setItemToPurchase] = useState<{
    type: 'SUBSCRIPTION' | 'BOOSTER_PACK';
    title: string;
    price: number;
    tier?: SubscriptionTier;
    boostCount?: number;
    packType?: BoosterPackType;
  } | null>(null);

  const [upgradedTierModal, setUpgradedTierModal] = useState<SubscriptionTier | null>(null);

  const isExempt = !!(currentUser.exemptFromPaymentAndKyc || currentUser.isExempt);
  const kycStatus = currentUser.idVerificationStatus || 'NOT_SUBMITTED';
  const isKycVerified = kycStatus === 'VERIFIED';
  // Point 1: ID card is an optional trust badge, no longer required for transactions or publishing
  const isAllowedToTransact = true;

  const handleSafeOpenPublish = () => {
    onOpenPublishModal();
  };

  const handleOpenBoostModal = (ad: Ad) => {
    setAdToBoost(ad);
    setSelectedPackForBoost(null);
    setBoostOption('SINGLE');
  };

  // Filter ads strictly belonging to this user
  const myAds = ads.filter((ad) => isAdOwner(ad, currentUser));

  // User favorite ads list
  const favoriteAds = useMemo(() => {
    const favIds = currentUser.favoriteAdIds || [];
    const visibleIds = new Set(getVisibleFavoriteIds(ads, favIds, true));
    return ads.filter((ad) => visibleIds.has(ad.id));
  }, [ads, currentUser.favoriteAdIds]);

  const activeCount = myAds.filter((a) => a.status === 'ACTIVE').length;
  const pendingCount = myAds.filter((a) => a.status === 'PENDING_REVIEW').length;
  const pendingPaymentCount = myAds.filter((a) => a.status === 'PENDING_PAYMENT').length;
  const rejectedCount = myAds.filter((a) => a.status === 'REJECTED').length;
  const totalViews = myAds.reduce((sum, a) => sum + (a.viewsCount || 0), 0);

  // Count simultaneous active/pending ads (P6, D11)
  const now = Date.now();
  const userSimultaneousAds = myAds.filter(
    (a) => a.status !== 'REJECTED' && a.status !== 'EXPIRED' && (!a.expiresAt || new Date(a.expiresAt).getTime() > now)
  );
  const simultaneousCount = userSimultaneousAds.length;

  const currentTier: SubscriptionTier = currentUser.subscriptionTier || 'STANDARD';

  // Requirement 4: Subscription Expiration & Quota Downgrade Management
  const isSubscriptionExpired = useMemo(() => {
    if (isExempt) return false;
    if (!currentUser.subscriptionTier || currentUser.subscriptionTier === 'STANDARD') return false;
    if (!currentUser.subscriptionExpiresAt) return false;
    return new Date(currentUser.subscriptionExpiresAt).getTime() < Date.now();
  }, [currentUser.subscriptionTier, currentUser.subscriptionExpiresAt, isExempt]);

  const effectiveTier: SubscriptionTier = isSubscriptionExpired
    ? 'STANDARD'
    : currentUser.subscriptionTier || 'STANDARD';

  const maxQuota = useMemo(() => {
    if (isExempt) return 10; // VIP Partner limit is 10 to reflect Business version
    if (effectiveTier === 'BUSINESS') return 10;
    if (effectiveTier === 'ELITE') return 7;
    if (effectiveTier === 'PRO') return 4;
    return 3; // Standard users: max 3 simultaneous paid ads
  }, [effectiveTier, isExempt]);

  const freeAdsQuota = useMemo(() => {
    if (isExempt) return 10;
    if (effectiveTier === 'STANDARD') return 0;
    return maxQuota;
  }, [effectiveTier, isExempt, maxQuota]);

  // Subscription upgrade/downgrade logic (Point 5)
  const isSubscriptionActive = !isSubscriptionExpired && effectiveTier !== 'STANDARD';

  const subscriptionStartedAtMs = useMemo(() => {
    if (currentUser.subscriptionStartedAt) {
      return new Date(currentUser.subscriptionStartedAt).getTime();
    }
    if (currentUser.subscriptionExpiresAt) {
      const expiresMs = new Date(currentUser.subscriptionExpiresAt).getTime();
      return Math.max(0, expiresMs - 30 * 86400000);
    }
    return Date.now();
  }, [currentUser.subscriptionStartedAt, currentUser.subscriptionExpiresAt]);

  const subscriptionAgeDays = useMemo(() => {
    if (!isSubscriptionActive) return 0;
    return Math.max(0, (Date.now() - subscriptionStartedAtMs) / (24 * 3600 * 1000));
  }, [isSubscriptionActive, subscriptionStartedAtMs]);

  const hasExceededOneWeek = subscriptionAgeDays > 7;

  const [downgradeConfirmationTier, setDowngradeConfirmationTier] = useState<(typeof SUBSCRIPTION_TIERS)[number] | null>(null);
  const [isDowngrading, setIsDowngrading] = useState<boolean>(false);
  const [dashCouponCode, setDashCouponCode] = useState<string>('');
  const [dashCouponError, setDashCouponError] = useState<string | null>(null);
  const [dashQuote, setDashQuote] = useState<PreviewQuoteResult | null>(null);
  const [dashQuoteLoading, setDashQuoteLoading] = useState<boolean>(false);

  const getTierUpgradeInfo = (targetTier: SubscriptionTier) => {
    const currentRank = TIER_ORDER[effectiveTier] || 0;
    const targetRank = TIER_ORDER[targetTier] || 0;
    const targetPrice = TIER_PRICES[targetTier] || 0;
    const currentPrice = TIER_PRICES[effectiveTier] || 0;

    // Q3 (A) : Autoriser le renouvellement anticipé du même forfait (+30 jours cumulés)
    if (isSubscriptionActive && targetRank === currentRank) {
      return {
        type: 'RENEWAL' as const,
        priceToPay: targetPrice,
      };
    }

    if (targetRank === currentRank) {
      return {
        type: 'SAME' as const,
        priceToPay: 0,
      };
    }

    // Downgrade (e.g. Business -> Elite or Pro, or Elite -> Pro)
    if (isSubscriptionActive && targetRank < currentRank) {
      return {
        type: 'DOWNGRADE' as const,
        priceToPay: 0,
      };
    }

    // Upgrade (e.g. Pro -> Elite or Business, or Elite -> Business)
    if (isSubscriptionActive && targetRank > currentRank) {
      if (hasExceededOneWeek) {
        return {
          type: 'UPGRADE_FULL' as const,
          priceToPay: targetPrice,
        };
      } else {
        const surplus = Math.max(0, targetPrice - currentPrice);
        return {
          type: 'UPGRADE_SURPLUS' as const,
          priceToPay: surplus,
        };
      }
    }

    // New subscription (Standard free user or expired subscription)
    return {
      type: 'NEW' as const,
      priceToPay: targetPrice,
    };
  };

  // Ads currently suspended due to quota excess
  const suspendedQuotaAds = useMemo(() => {
    return myAds.filter(
      (a) => a.status === 'SUSPENDED' && ((a as any).suspensionReason === 'FORFAIT_EXPIRE_QUOTA' || !(a as any).suspensionReason)
    );
  }, [myAds]);

  const activeAdsCount = useMemo(
    () => myAds.filter((a) => a.status === 'ACTIVE').length,
    [myAds]
  );

  const handleReactivateFree = async (ad: Ad) => {
    setReactivatingFreeAdId(ad.id);
    try {
      const fn = httpsCallable<{ adId: string }, { success: boolean; expiresAt: string }>(
        functions,
        'reactivateSuspendedAdFree'
      );
      await fn({ adId: ad.id });
      showAlert(
        `Votre annonce « ${ad.title} » a été réactivée gratuitement dans le cadre de votre forfait ${effectiveTier}.`,
        'success',
        'Annonce réactivée'
      );
    } catch (err: any) {
      showAlert(
        err?.message || "Impossible de réactiver cette annonce pour le moment.",
        'error',
        'Réactivation impossible'
      );
    } finally {
      setReactivatingFreeAdId(null);
    }
  };

  // La suspension en cas de dépassement de quota est gérée exclusivement côté serveur (expireAds / Cloud Functions)

  const expiredCount = myAds.filter(
    (ad) => ad.status === 'EXPIRED' || new Date(ad.expiresAt).getTime() <= Date.now()
  ).length;

  const displayedAds = myAds
    .filter((ad) => {
      const isExp = ad.status === 'EXPIRED' || (ad.expiresAt && new Date(ad.expiresAt).getTime() <= Date.now());
      if (filterStatus === 'EXPIRED') return isExp;
      if (filterStatus === 'ACTIVE') return ad.status === 'ACTIVE' && !isExp;
      if (filterStatus === 'PENDING') return ad.status === 'PENDING_REVIEW';
      if (filterStatus === 'PENDING_PAYMENT') return ad.status === 'PENDING_PAYMENT';
      if (filterStatus === 'REJECTED') return ad.status === 'REJECTED';
      if (filterStatus === 'SUSPENDED') return ad.status === 'SUSPENDED';
      return true;
    })
    .sort((a, b) => {
      if (adsSortBy === 'DATE_DESC') {
        return new Date(b.publishedAt || b.createdAt || 0).getTime() - new Date(a.publishedAt || a.createdAt || 0).getTime();
      }
      if (adsSortBy === 'DATE_ASC') {
        return new Date(a.publishedAt || a.createdAt || 0).getTime() - new Date(b.publishedAt || b.createdAt || 0).getTime();
      }
      if (adsSortBy === 'EXPIRY_ASC') {
        return new Date(a.expiresAt || 0).getTime() - new Date(b.expiresAt || 0).getTime();
      }
      if (adsSortBy === 'VIEWS_DESC') {
        return (b.viewsCount || 0) - (a.viewsCount || 0);
      }
      if (adsSortBy === 'PRICE_DESC') {
        return (b.price || 0) - (a.price || 0);
      }
      if (adsSortBy === 'PRICE_ASC') {
        return (a.price || 0) - (b.price || 0);
      }
      return 0;
    });

  // Requirement 4: Boost purchase success (Single Boost ou Booster Pack géré côté serveur)
  const handleBoostPurchaseSuccess = async (paymentInfo?: { operator?: PaymentOperator; transactionRef?: string }) => {
    if (!adToBoost) return;
    setIsBoostingAd(true);
    try {
      if (paymentInfo?.transactionRef) {
        const res = await pollPaymentStatus({ reference: paymentInfo.transactionRef });
        if (res.status === 'NEEDS_REVIEW' || (res.status === 'SUCCESS' && res.attributed === false)) {
          showAlert(
            "Votre paiement a été reçu et est en cours de vérification par notre équipe technique (référence : " +
              paymentInfo.transactionRef +
              ').',
            'info',
            'Vérification en cours'
          );
          setAdToBoost(null);
          setShowBoostPayment(false);
          setSelectedPackForBoost(null);
          return;
        }
        if (res.status !== 'SUCCESS') {
          showAlert(
            res.failureReason || res.message || "Le paiement n'a pas encore été confirmé par le serveur.",
            'error',
            'Paiement non confirmé'
          );
          return;
        }
      }
      const packPurchased = selectedPackForBoost;
      showAlert(
        packPurchased
          ? `Votre ${packPurchased.name} est activé ! 1 boost est appliqué si votre annonce est active, et le reste est crédité sur votre solde.`
          : `Félicitations ! Votre paiement a été validé. Votre annonce "${adToBoost.title}" est propulsée En Tête pour 7 jours.`,
        'success',
        packPurchased ? 'Pack Boosters Activé !' : 'Annonce Propulsée !'
      );
      setAdToBoost(null);
      setShowBoostPayment(false);
      setSelectedPackForBoost(null);
    } catch (e: any) {
      console.error('Boost purchase error:', e);
      showAlert("Erreur lors de l'activation du boost : " + (e?.message || 'Réessayez.'), 'error');
    } finally {
      setIsBoostingAd(false);
    }
  };

  // Requirement 3c: Save personal info (Name & Location)
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateUser) return;
    if (!profileName.trim()) {
      showAlert('Veuillez renseigner votre nom complet.', 'error');
      return;
    }
    setIsSavingProfile(true);
    setProfileSuccessMsg(null);
    try {
      const isKycLocked = currentUser.isKycVerified || currentUser.idVerificationStatus === 'VERIFIED';
      await onUpdateUser({
        ...(isKycLocked ? {} : { name: profileName.trim() }),
        location: {
          province: profileProvince,
          city: profileCity,
          neighborhood: profileNeighborhood.trim(),
        },
      });
      setProfileSuccessMsg('Vos informations personnelles ont été mises à jour avec succès.');
      setTimeout(() => setProfileSuccessMsg(null), 4000);
    } catch (err: any) {
      console.error('Error saving profile:', err);
      showAlert('Erreur lors de la sauvegarde : ' + (err?.message || 'Réessayez.'), 'error');
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Section 3.7 : Changement de mot de passe du tableau de bord par réauthentification directe
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdLockRef.current || pwdLoading) return;
    setPwdError(null);
    setPwdSuccess(null);

    if (!currentPassword) {
      setPwdError('Veuillez saisir votre mot de passe actuel.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setPwdError('Le nouveau mot de passe doit comporter au moins 6 caractères.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwdError('Les deux nouveaux mots de passe ne correspondent pas.');
      return;
    }
    if (!auth.currentUser) {
      setPwdError('Session expirée. Veuillez vous reconnecter.');
      return;
    }

    const phone = currentUser.contactPhone || currentUser.phoneNumber || '';
    const userCountry = (currentUser as { country?: any }).country || 'GA';
    const syntheticEmail = auth.currentUser.email || toSyntheticEmail(phone, userCountry);
    if (!syntheticEmail) {
      setPwdError('Identifiant invalide associé à ce compte.');
      return;
    }

    pwdLockRef.current = true;
    setPwdLoading(true);
    let passwordUpdated = false;
    let sessionsRevoked = false;
    try {
      await withGlobalLoading(async () => {
        const cred = EmailAuthProvider.credential(syntheticEmail, currentPassword);
        // Réauthentification avec le mot de passe actuel + rafraîchissement auth_time
        await reauthenticateWithCredential(auth.currentUser!, cred);
        await auth.currentUser!.getIdToken(true);
        // Mise à jour de Firebase Auth en premier (l'ordre compte, Section 3.7)
        await updatePassword(auth.currentUser!, newPassword);
        passwordUpdated = true;
        // Journalise et révoque toutes les anciennes sessions sur les autres appareils
        let freshCustomToken: string | undefined;
        try {
          const revRes = await httpsCallable<
            { returnCustomToken?: boolean },
            { success: boolean; sessionsRevoked?: boolean; customToken?: string }
          >(
            functions,
            'logUserPasswordChanged'
          )({ returnCustomToken: true });
          sessionsRevoked = Boolean(revRes?.data?.sessionsRevoked);
          freshCustomToken = revRes?.data?.customToken;
        } catch (revErr) {
          console.warn('logUserPasswordChanged failed after password update:', revErr);
        }
        // Émet un nouveau jeton frais sur l'appareil courant après révocation globale
        if (sessionsRevoked) {
          try {
            if (freshCustomToken) {
              await signInWithCustomToken(auth, freshCustomToken);
            } else {
              await signInWithEmailAndPassword(auth, syntheticEmail, newPassword);
            }
          } catch (reloginErr) {
            console.warn('Silent relogin after password change failed:', reloginErr);
          }
        }
      }, 'Mise à jour du mot de passe...');

      setPwdSuccess(
        sessionsRevoked
          ? 'Votre mot de passe a été modifié et vos autres sessions ont été déconnectées.'
          : 'Votre mot de passe a été modifié avec succès. (La déconnexion immédiate des autres appareils sera effective à l’expiration de leurs jetons.)'
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setTimeout(() => setPwdSuccess(null), 6000);
    } catch (err: any) {
      console.error('Password change error in UserDashboard:', err);
      if (passwordUpdated) {
        setPwdSuccess('Votre mot de passe a été modifié. Veuillez vous reconnecter avec votre nouveau mot de passe.');
      } else {
        const msg = getAuthErrorMessage(err, userCountry);
        setPwdError(msg);
      }
    } finally {
      setPwdLoading(false);
      pwdLockRef.current = false;
    }
  };

  const handleConfirmSelfDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selfDeleteLoading) return;
    setSelfDeleteError(null);

    if (selfDeleteConfirmText.trim().toUpperCase() !== 'SUPPRIMER') {
      setSelfDeleteError('Veuillez saisir exactement le mot SUPPRIMER pour confirmer.');
      return;
    }
    if (!selfDeletePassword) {
      setSelfDeleteError('Veuillez saisir votre mot de passe actuel pour confirmer.');
      return;
    }
    if (!auth.currentUser) {
      setSelfDeleteError('Session expirée. Veuillez vous reconnecter.');
      return;
    }

    const phone = currentUser.contactPhone || currentUser.phoneNumber || '';
    const userCountry = (currentUser as { country?: any }).country || 'GA';
    const syntheticEmail = auth.currentUser.email || toSyntheticEmail(phone, userCountry);
    if (!syntheticEmail) {
      setSelfDeleteError('Identifiant de compte introuvable.');
      return;
    }

    setSelfDeleteLoading(true);
    try {
      await withGlobalLoading(async () => {
        const cred = EmailAuthProvider.credential(syntheticEmail, selfDeletePassword);
        await reauthenticateWithCredential(auth.currentUser!, cred);
        await auth.currentUser!.getIdToken(true);
        const delFn = httpsCallable<{ reason?: string }, { success: boolean }>(
          functions,
          'deleteMyAccount'
        );
        await delFn({ reason: selfDeleteReason.trim() || undefined });
        try {
          await signOut(auth);
        } catch {
          // Déjà supprimé côté Auth
        }
        try {
          sessionStorage.clear();
          const uid = currentUser.id;
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (
              k &&
              (k.startsWith('bizbooster_publish_draft') ||
                k.startsWith('bizbooster_user_') ||
                k === `bizbooster_seen_notifications_${uid}` ||
                k === 'bizbooster_guest_favorites' ||
                k === 'bizbooster_interactions_today')
            ) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
        } catch {
          // ignore storage errors
        }
        await clearLocalFirestoreCache();
      }, 'Suppression définitive du compte...');

      window.location.replace('/');
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setSelfDeleteError('Mot de passe actuel incorrect.');
      } else if (code === 'auth/too-many-requests') {
        setSelfDeleteError('Trop de tentatives. Patientez quelques minutes avant de réessayer.');
      } else {
        setSelfDeleteError(err?.message || 'Impossible de supprimer votre compte pour le moment.');
      }
    } finally {
      setSelfDeleteLoading(false);
    }
  };

  const handleConfirmBoost = async (ad: Ad) => {
    if (!onBoostAd) return;
    if (!isAllowedToTransact) {
      showAlert("Vérification d'identité obligatoire : Votre identité doit être vérifiée avant de pouvoir booster une annonce.", 'error', "Identité requise");
      setIsKycModalOpen(true);
      return;
    }
    setIsBoostingAd(true);
    try {
      await onBoostAd(ad.id);
      setAdToBoost(null);
      setShowBoostPayment(false);
    } catch (e) {
      console.error(e);
      showAlert('Erreur lors de la mise en tête de votre annonce. Réessayez.', 'error');
    } finally {
      setIsBoostingAd(false);
    }
  };

  const handleSelectSubscription = async (tier: (typeof SUBSCRIPTION_TIERS)[number]) => {
    if (isExempt) {
      try {
        const activateCallable = httpsCallable<{ type: string; tier?: string }, { success: boolean }>(functions, 'activateExemptSubscription');
        await withGlobalLoading(
          activateCallable({ type: 'SUBSCRIPTION', tier: tier.tier }),
          `Activation du forfait ${tier.name}...`
        );
        setUpgradedTierModal(tier.tier);
      } catch (err: any) {
        console.error('Error activating plan for VIP:', err);
        showAlert(`Erreur lors de l'activation du forfait ${tier.name} : ${err?.message || 'Vérifiez votre connexion et réessayez.'}`, 'error');
      }
      return;
    }

    const upgradeInfo = getTierUpgradeInfo(tier.tier);

    // If downgrade: show warning confirmation modal (free of charge - Point 5)
    if (upgradeInfo.type === 'DOWNGRADE') {
      setDowngradeConfirmationTier(tier);
      return;
    }

    // If upgrade, renewal or new subscription:
    setItemToPurchase({
      type: 'SUBSCRIPTION',
      title: upgradeInfo.type === 'RENEWAL'
        ? `Renouvellement ${tier.name} (+30 jours : ${formatFCFA(upgradeInfo.priceToPay)})`
        : upgradeInfo.type === 'UPGRADE_SURPLUS'
          ? `Surclassement vers ${tier.name} (Surplus 1ère semaine, proratisé : ${formatFCFA(upgradeInfo.priceToPay)})`
          : `Abonnement ${tier.name} (${formatFCFA(upgradeInfo.priceToPay)}/mois)`,
      price: upgradeInfo.priceToPay,
      tier: tier.tier,
    });
  };

  const handleConfirmDowngrade = async (targetTier: (typeof SUBSCRIPTION_TIERS)[number]) => {
    setIsDowngrading(true);
    try {
      const fn = httpsCallable<{ targetTier: SubscriptionTier }, { success: boolean }>(
        functions,
        'scheduleDowngradeSubscription'
      );
      await withGlobalLoading(
        fn({ targetTier: targetTier.tier }),
        'Programmation du changement de forfait...'
      );
      setDowngradeConfirmationTier(null);
      const expiryDate = currentUser?.subscriptionExpiresAt
        ? new Date(currentUser.subscriptionExpiresAt).toLocaleDateString('fr-FR')
        : 'la fin de la période active';
      // Q4 (A) : Message fidèle au fonctionnement Mobile Money USSD Push (pas de prélèvement automatique)
      showAlert(
        `Votre forfait actuel reste actif jusqu'au ${expiryDate}. À cette date, votre compte repassera en Standard et vous recevrez une notification vous invitant à souscrire au forfait ${targetTier.name} (aucun prélèvement automatique).`,
        'info',
        "Changement de fin de cycle enregistré"
      );
    } catch (err: any) {
      console.error('Error downgrading:', err);
      showAlert("Erreur lors de la prise en compte : " + (err?.message || 'Réessayez.'), 'error');
    } finally {
      setIsDowngrading(false);
    }
  };

  const handleSelectBoosterPack = async (pack: (typeof BOOSTER_PACKS)[number]) => {
    if (isActivatingBoosterPack) return;
    if (isExempt) {
      try {
        setIsActivatingBoosterPack(true);
        const activateCallable = httpsCallable<{ type: string; packCount?: number }, { success: boolean }>(functions, 'activateExemptSubscription');
        await withGlobalLoading(
          activateCallable({ type: 'BOOSTER_PACK', packCount: pack.boostsCount }),
          `Activation ${pack.name}...`
        );
        showAlert(`${pack.name} activé avec succès pour votre compte partenaire VIP (max 20) !`, 'success', "Pack Boosters Activé !");
      } catch (err: any) {
        console.error('Error adding booster pack for VIP:', err);
        showAlert(`Erreur lors de l'activation des boosters : ${err?.message || 'Vérifiez votre connexion et réessayez.'}`, 'error');
      } finally {
        setIsActivatingBoosterPack(false);
      }
      return;
    }

    setItemToPurchase({
      type: 'BOOSTER_PACK',
      title: `${pack.name} (${pack.boostsCount} Boosts "En Tête")`,
      price: pack.price,
      boostCount: pack.boostsCount,
      packType: pack.type,
    });
  };

  const handlePurchaseSuccess = async (paymentInfo: { operator: PaymentOperator; transactionRef: string }) => {
    if (!itemToPurchase) return;
    try {
      if (paymentInfo?.transactionRef) {
        const res = await pollPaymentStatus({ reference: paymentInfo.transactionRef });
        if (res.status === 'NEEDS_REVIEW' || (res.status === 'SUCCESS' && res.attributed === false)) {
          showAlert(
            `Votre paiement (${paymentInfo.transactionRef}) est en cours de vérification manuelle par notre équipe.`,
            'info',
            'Vérification en cours'
          );
          setItemToPurchase(null);
          return;
        }
        if (res.status !== 'SUCCESS') {
          showAlert(
            res.failureReason || res.message || "Le paiement n'est pas encore confirmé.",
            'error',
            'Paiement non confirmé'
          );
          return;
        }
      }
      if (itemToPurchase.type === 'SUBSCRIPTION' && itemToPurchase.tier) {
        const upgradedTier = itemToPurchase.tier;
        setItemToPurchase(null);
        setUpgradedTierModal(upgradedTier);
      } else if (itemToPurchase.type === 'BOOSTER_PACK' && itemToPurchase.boostCount) {
        const boostCount = itemToPurchase.boostCount;
        setItemToPurchase(null);
        showAlert(`${boostCount} Boosters activés avec succès par le serveur ! Votre solde est mis à jour en temps réel.`, 'success', "Pack Boosters Activé !");
      }
    } catch (e: any) {
      console.error('Purchase update error:', e);
      showAlert("Erreur lors de l'activation de votre achat : " + (e?.message || 'Veuillez réessayer.'), 'error');
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Admin Privileged Cockpit Banner */}
      {isUserAdmin(currentUser) && (
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 border-2 border-amber-400/60 rounded-3xl p-5 sm:p-6 text-white shadow-xl shadow-amber-950/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black shadow-md shadow-amber-400/30 shrink-0">
              <ShieldCheck className="w-6 h-6 text-slate-950" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-extrabold text-base sm:text-lg tracking-tight">Cockpit d'Administration & Modération</span>
                <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full uppercase tracking-wider">
                  {isUserSuperAdmin(currentUser) ? '👑 Super Admin' : '👑 Modérateur Admin'}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                Votre profil possède les accès d'arbitrage éditorial, vérification des pièces d'identité KYC, validation des prolongations et consultation de l'Observatoire du Marché.
              </p>
            </div>
          </div>
          <button
            onClick={onSwitchToAdmin}
            className="bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 active:from-amber-500 active:to-amber-600 text-slate-950 font-black text-xs sm:text-sm px-5 py-3 rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer shrink-0 transform hover:scale-102"
          >
            <ExternalLink className="w-4 h-4 text-slate-950" />
            <span>Ouvrir le Panneau Admin</span>
          </button>
        </div>
      )}

      {/* User Identity & Profile Banner (Harmonious & Responsive Layout - Point 5) */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white rounded-3xl p-6 sm:p-7 border border-slate-800 shadow-xl">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          {/* Left Column: Full room for Profile Details & Badges */}
          <div className="flex items-start gap-4 flex-1 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center text-white font-black text-2xl shadow-lg border border-emerald-400/30 shrink-0">
              {(currentUser.name || 'U').charAt(0).toUpperCase()}
            </div>
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl sm:text-2xl font-black text-white truncate">
                  {currentUser.name || 'Annonceur'}
                </h2>
                <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full flex items-center gap-1 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Numéro Gabon Vérifié
                </span>
                {currentUser.operator && (
                  <span
                    className={`text-[10px] font-black px-2.5 py-0.5 rounded shrink-0 ${
                      currentUser.operator === 'AIRTEL'
                        ? 'bg-red-900/60 text-red-200 border border-red-500/30'
                        : 'bg-blue-900/60 text-blue-200 border border-blue-500/30'
                    }`}
                  >
                    {currentUser.operator === 'AIRTEL' ? 'Airtel Gabon' : 'Moov Africa Gabon'}
                  </span>
                )}

                {/* Subscription status badge */}
                {currentTier !== 'STANDARD' && (
                  <span
                    className={`font-black text-[10px] uppercase px-2.5 py-0.5 rounded-full flex items-center gap-1 shrink-0 shadow-2xs ${
                      isSubscriptionExpired
                        ? 'bg-red-900/80 text-red-200 border border-red-500/40'
                        : 'bg-amber-400 text-slate-950'
                    }`}
                  >
                    <Crown className="w-3 h-3 fill-current" />
                    Plan {currentTier} {isSubscriptionExpired ? '(Expiré)' : ''}
                  </span>
                )}
              </div>

              {/* Informative metadata row */}
              <div className="text-xs text-slate-300 flex items-center gap-2 flex-wrap">
                <span className="font-mono font-bold text-white tracking-wide bg-slate-800/80 px-2 py-0.5 rounded-md border border-slate-700">
                  {currentUser.contactPhone || currentUser.phoneNumber || 'Numéro vérifié'}
                </span>
                <span className="text-slate-500">•</span>
                <span className="text-slate-300">Charte CGU acceptée</span>
                <span className="text-slate-500">•</span>
                <span className="text-emerald-300 font-bold">
                  Annonces actives : {myAds.filter((a) => a.status === 'ACTIVE').length} / {maxQuota}
                </span>
                {currentUser.subscriptionExpiresAt && currentTier !== 'STANDARD' && (
                  <>
                    <span className="text-slate-500">•</span>
                    <span className={isSubscriptionExpired ? 'text-rose-300 font-semibold' : 'text-amber-300'}>
                      {isSubscriptionExpired
                        ? `Forfait expiré le ${new Date(currentUser.subscriptionExpiresAt).toLocaleDateString('fr-FR')}`
                        : `Valide jusqu'au ${new Date(currentUser.subscriptionExpiresAt).toLocaleDateString('fr-FR')}`}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Balanced Booster Pill & Quick Action Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full lg:w-auto shrink-0">
            {/* Green Box: Sleek, well-proportioned Boosters Disponibles widget */}
            <div className="bg-gradient-to-br from-emerald-600 to-teal-800 text-white rounded-2xl px-4 py-2.5 border border-emerald-400/50 shadow-md flex items-center justify-between sm:justify-start gap-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-xs text-amber-300 border border-white/30 flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4 fill-amber-300 text-amber-300" />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-100 block">
                    Boosters Disponibles
                  </span>
                  <div className="flex items-baseline gap-1">
                    <span className="text-xl font-black text-white leading-none">
                      {currentUser.freeBoostsRemaining || 0}
                    </span>
                    <span className="text-[10px] font-bold text-emerald-200">
                      / 20 max
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setShowBoosterPacksModal(true)}
                className="text-[10px] font-black bg-white text-emerald-950 hover:bg-emerald-50 px-2.5 py-1.5 rounded-lg shadow-xs transition-all cursor-pointer flex items-center gap-1 shrink-0 ml-1.5"
                title="Acheter ou recharger vos boosters"
              >
                <span>Recharger</span>
                <ArrowRight className="w-2.5 h-2.5" />
              </button>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center gap-2">
              <button
                onClick={handleSafeOpenPublish}
                className="flex-1 sm:flex-initial bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-extrabold text-xs px-3.5 py-2.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Déposer une annonce</span>
              </button>

              <button
                onClick={onLogout}
                className="px-3.5 py-2 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-sm border border-red-500 cursor-pointer"
                title="Se déconnecter de votre compte"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Déconnexion</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Advertiser Space Tabs (Responsive Segmented Control) */}
      <div className="bg-slate-100 p-1.5 rounded-2xl border border-slate-200/80 grid grid-cols-2 sm:flex sm:flex-nowrap gap-1.5 overflow-x-auto no-scrollbar">
        <button
          onClick={() => setDashboardTab('ADS')}
          className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
            dashboardTab === 'ADS'
              ? 'bg-slate-950 text-white shadow-xs font-black'
              : 'text-slate-700 hover:text-slate-950 hover:bg-white/60'
          }`}
        >
          <Building2 className="w-4 h-4 shrink-0" />
          <span className="truncate">Mes Annonces ({myAds.length})</span>
        </button>

        <button
          onClick={() => setDashboardTab('FAVORITES')}
          className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
            dashboardTab === 'FAVORITES'
              ? 'bg-rose-600 text-white shadow-xs font-black'
              : 'text-slate-700 hover:text-rose-700 hover:bg-white/60'
          }`}
          id="tab-user-favorites"
        >
          <Heart className={`w-4 h-4 shrink-0 ${dashboardTab === 'FAVORITES' ? 'fill-current text-white' : 'text-rose-500'}`} />
          <span className="truncate">Favoris ({favoriteAds.length})</span>
        </button>

        <button
          onClick={() => setDashboardTab('NOTIFICATIONS')}
          className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
            dashboardTab === 'NOTIFICATIONS'
              ? 'bg-sky-600 text-white shadow-xs font-black'
              : 'text-slate-700 hover:text-sky-800 hover:bg-white/60'
          }`}
          id="tab-user-notifications"
        >
          <Bell className={`w-4 h-4 shrink-0 ${dashboardTab === 'NOTIFICATIONS' ? 'text-white' : 'text-sky-600'}`} />
          <span className="truncate">Notifications</span>
          {unreadNotificationsCount > 0 && (
            <span className="bg-rose-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shrink-0">
              {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setDashboardTab('SUBSCRIPTIONS')}
          className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
            dashboardTab === 'SUBSCRIPTIONS'
              ? 'bg-amber-500 text-slate-950 shadow-xs font-black'
              : 'text-slate-700 hover:text-amber-800 hover:bg-white/60'
          }`}
        >
          <Crown className={`w-4 h-4 shrink-0 ${dashboardTab === 'SUBSCRIPTIONS' ? 'fill-slate-950' : 'text-amber-600'}`} />
          <span className="truncate">Forfaits</span>
          {currentTier !== 'STANDARD' && (
            <span className="bg-slate-950 text-white text-[9px] px-1.5 py-0.2 rounded-sm uppercase ml-1 shrink-0">
              {currentTier}
            </span>
          )}
        </button>

        <button
          onClick={() => setDashboardTab('PROFILE')}
          className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
            dashboardTab === 'PROFILE'
              ? 'bg-emerald-600 text-white shadow-xs font-black'
              : 'text-slate-700 hover:text-emerald-800 hover:bg-white/60'
          }`}
        >
          <User className={`w-4 h-4 shrink-0 ${dashboardTab === 'PROFILE' ? 'text-white' : 'text-emerald-600'}`} />
          <span className="truncate">Profil</span>
        </button>
      </div>

      {/* TAB 1: ADS MANAGEMENT */}
      {dashboardTab === 'ADS' && (
        <div className="space-y-6">
          {/* KYC / VIP Status Banner */}
          {isExempt ? (
            <div className="bg-gradient-to-r from-amber-500/15 via-amber-400/10 to-transparent border border-amber-400/50 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-600 border border-amber-500/30 flex items-center justify-center shrink-0">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm text-slate-900">Statut Privilégié / Partenaire VIP</span>
                    <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border border-amber-300">
                      0 FCFA • Exemption Totale Active
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Votre compte bénéficie d'une dispense spéciale accordée par l'administration BizBooster (0 FCFA facturé, max 10 annonces simultanées).
                  </p>
                </div>
              </div>
              <button
                onClick={handleSafeOpenPublish}
                className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 shrink-0"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Déposer sans frais</span>
              </button>
            </div>
          ) : isKycVerified ? (
            <div className="bg-emerald-50/70 border border-emerald-300 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 border border-emerald-300 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm text-slate-900">Identité Certifiée & Conforme</span>
                    <span className="bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      {currentUser.idDocumentType === 'CNI' ? 'CNI Gabonaise' : currentUser.idDocumentType === 'PASSPORT' ? 'Passeport' : 'Titre de Séjour'} Validé
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Votre document d'identité a été validé par la modération. Vous disposez du badge officiel de confiance « Vérifié » sur votre profil et vos annonces.
                  </p>
                </div>
              </div>
              {currentUser.idDocumentUrl && (
                <button
                  disabled={isOpeningDocPreview}
                  onClick={() => {
                    trackDownloadRequest(2200000);
                    handleOpenSignedDocPreview(currentUser.idDocumentUrl!, 'kyc');
                  }}
                  className="text-xs font-bold text-emerald-800 bg-white hover:bg-emerald-100/70 border border-emerald-200 px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {isOpeningDocPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                  <span>Voir ma pièce d'identité</span>
                </button>
              )}
            </div>
          ) : kycStatus === 'PENDING' ? (
            <div className="bg-amber-50/80 border border-amber-300 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 border border-amber-300 flex items-center justify-center shrink-0">
                  <Clock className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm text-slate-900">Pièce d'identité en cours d'examen</span>
                    <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border border-amber-300">
                      Modération en cours
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Votre pièce d'identité ({currentUser.idDocumentType || 'CNI'}) a été transmise avec succès. Notre équipe contrôle sa conformité. La vérification étant facultative, vous pouvez d'ores et déjà publier vos annonces et effectuer vos transactions. Dès validation par notre équipe, le badge de confiance « Vérifié » sera automatiquement attribué à votre profil et à toutes vos annonces.
                  </p>
                </div>
              </div>
            </div>
          ) : kycStatus === 'REJECTED' ? (
            <div className="bg-red-50 border border-red-300 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-700 border border-red-300 flex items-center justify-center shrink-0">
                  <XCircle className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm text-red-950">Vérification d'identité refusée</span>
                    <span className="bg-red-100 text-red-800 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border border-red-300">
                      Action requise
                    </span>
                  </div>
                  <p className="text-xs text-red-800 mt-1">
                    {currentUser.idRejectionReason || "Votre pièce d'identité n'a pas pu être validée. Vous pouvez soumettre un nouveau document lisible."}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsKycModalOpen(true)}
                className="bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs px-5 py-2.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 shrink-0 w-full sm:w-auto cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Resoumettre ma pièce</span>
              </button>
            </div>
          ) : (
            <div className="bg-gradient-to-r from-emerald-50/80 via-slate-50 to-blue-50/50 border border-emerald-300/80 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 border border-emerald-300 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm text-slate-900">Badge « Vérifié » (Facultatif - Signal de Confiance)</span>
                    <span className="bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border border-emerald-300">
                      Confiance Acheteurs
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Conformément aux réalités locales, la vérification d'identité est facultative : elle ne bloque pas vos publications ni vos transactions. Transmettez votre document pour obtenir le badge Vérifié et rassurer vos acquéreurs.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsKycModalOpen(true)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs px-5 py-2.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 shrink-0 w-full sm:w-auto cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Demander le Badge Vérifié</span>
              </button>
            </div>
          )}

          {/* KPI Cards for the User */}
          <div className="grid gap-3 sm:gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
            <div
              onClick={() => setFilterStatus('ALL')}
              className={`bg-white p-4 rounded-2xl border cursor-pointer transition-all ${
                filterStatus === 'ALL' ? 'border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <span className="text-[11px] font-bold text-slate-500 block mb-1">Total Déposées</span>
              <div className="text-2xl font-black text-slate-900">{myAds.length}</div>
              <span className="text-[10px] text-slate-400">Toutes rubriques</span>
            </div>

            <div
              onClick={() => setFilterStatus('PENDING')}
              className={`bg-white p-4 rounded-2xl border cursor-pointer transition-all ${
                filterStatus === 'PENDING' ? 'border-amber-500 ring-2 ring-amber-500/20 shadow-xs' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-amber-700">En cours d'examen</span>
                <Clock className="w-3.5 h-3.5 text-amber-600" />
              </div>
              <div className="text-2xl font-black text-amber-600">{pendingCount}</div>
              <span className="text-[10px] text-amber-700">Modération</span>
            </div>

            {pendingPaymentCount > 0 && (
              <div
                onClick={() => setFilterStatus('PENDING_PAYMENT')}
                className={`bg-white p-4 rounded-2xl border cursor-pointer transition-all ${
                  filterStatus === 'PENDING_PAYMENT' ? 'border-amber-500 ring-2 ring-amber-500/20 shadow-xs' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-800">Paiement en attente</span>
                  <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                </div>
                <div className="text-2xl font-black text-amber-700">{pendingPaymentCount}</div>
                <span className="text-[10px] text-amber-600">À régulariser</span>
              </div>
            )}

            <div
              onClick={() => setFilterStatus('ACTIVE')}
              className={`bg-white p-4 rounded-2xl border cursor-pointer transition-all ${
                filterStatus === 'ACTIVE' ? 'border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-emerald-700">En Ligne Publique</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              </div>
              <div className="text-2xl font-black text-emerald-700">{activeCount}</div>
              <span className="text-[10px] text-emerald-700">Visibles par le public</span>
            </div>

            {/* Case "Expirées" (contour rouge uniquement si sélectionnée) */}
            <div
              onClick={() => setFilterStatus('EXPIRED')}
              className={`bg-white p-4 rounded-2xl cursor-pointer transition-all ${
                filterStatus === 'EXPIRED'
                  ? 'border-2 border-red-600 ring-2 ring-red-500/30 shadow-md bg-red-50/20'
                  : 'border border-slate-200 hover:border-slate-300 shadow-2xs'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-red-700">Expirées</span>
                <Clock className="w-3.5 h-3.5 text-red-600" />
              </div>
              <div className="text-2xl font-black text-red-700">{expiredCount}</div>
              <span className="text-[10px] text-red-600 font-bold">À prolonger</span>
            </div>

            {/* Case "Rejetées" (Point 11) */}
            <div
              onClick={() => setFilterStatus('REJECTED')}
              className={`bg-white p-4 rounded-2xl border cursor-pointer transition-all ${
                filterStatus === 'REJECTED'
                  ? 'border-rose-600 ring-2 ring-rose-500/20 shadow-xs bg-rose-50/30'
                  : 'border-slate-200 hover:border-rose-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-rose-700">Rejetées</span>
                <XCircle className="w-3.5 h-3.5 text-rose-600" />
              </div>
              <div className="text-2xl font-black text-rose-700">{rejectedCount}</div>
              <span className="text-[10px] text-rose-600 font-medium">À corriger</span>
            </div>

            {suspendedQuotaAds.length > 0 ? (
              <div
                onClick={() => setFilterStatus('SUSPENDED')}
                className={`bg-white p-4 rounded-2xl border cursor-pointer transition-all ${
                  filterStatus === 'SUSPENDED'
                    ? 'border-amber-500 ring-2 ring-amber-500/20 shadow-xs'
                    : 'border-amber-200 bg-amber-50/30 hover:border-amber-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-800">En pause</span>
                  <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                </div>
                <div className="text-2xl font-black text-amber-700">{suspendedQuotaAds.length}</div>
                <span className="text-[10px] text-amber-600">Plafond Forfait</span>
              </div>
            ) : (
              <div className="bg-white p-4 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-blue-700">Vues Cumulées</span>
                  <Eye className="w-3.5 h-3.5 text-blue-600" />
                </div>
                <div className="text-2xl font-black text-blue-700">{totalViews}</div>
                <span className="text-[10px] text-slate-400">Total consultations</span>
              </div>
            )}
          </div>

          {/* Welcome Promo Banner (-60% sur 3 premières annonces) */}
          {currentUser.welcomePromoEligible && (currentUser.welcomePromoRemainingAds ?? 0) > 0 && !isExempt && (
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border-2 border-emerald-400 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                  -60%
                </div>
                <div className="text-xs">
                  <span className="bg-emerald-600 text-white text-[10px] font-black uppercase px-2 py-0.5 rounded-sm">
                    Offre Bienvenue Active
                  </span>
                  <h4 className="font-extrabold text-emerald-950 mt-1">
                    60 % de réduction sur vos {currentUser.welcomePromoMaxAds || 3} premières annonces
                  </h4>
                  <p className="text-emerald-800 mt-0.5">
                    Il vous reste <strong>{currentUser.welcomePromoRemainingAds}</strong> annonce{(currentUser.welcomePromoRemainingAds || 0) > 1 ? 's' : ''} bénéficiant de -60 % sur les frais de publication de base.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenPublishModal}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shrink-0 cursor-pointer"
              >
                Publier maintenant
              </button>
            </div>
          )}

          {/* Requirement 4: Alert Banner for Suspended Ads due to expired plan (masqué si forfait actif) */}
          {suspendedQuotaAds.length > 0 && !isSubscriptionActive && !isExempt && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-3xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 border border-amber-300 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm text-slate-900">
                      {suspendedQuotaAds.length} annonce{suspendedQuotaAds.length > 1 ? 's' : ''} en pause suite à l'expiration de votre forfait
                    </span>
                    <span className="bg-amber-200 text-amber-900 text-[10px] font-black px-2.5 py-0.5 rounded-full">
                      Plafond Standard ({maxQuota} annonces)
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                    Vos annonces financées par votre abonnement expiré ont été automatiquement suspendues tout en restant conservées intactes (en formule Standard sans abonnement, 0 annonce gratuite est incluse, dans la limite de {maxQuota} annonces payantes simultanées). Renouvelez votre forfait ou payez la réactivation à l'unité (selon les jours restants gelés) pour les remettre en ligne.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setDashboardTab('SUBSCRIPTIONS')}
                className="bg-slate-900 hover:bg-slate-800 text-amber-400 font-extrabold text-xs px-4 py-2.5 rounded-xl shadow-md transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Crown className="w-4 h-4 fill-amber-400" />
                <span>Renouveler mon forfait</span>
              </button>
            </div>
          )}

          {/* Sorting and Filters Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500">Filtré par :</span>
              <span className="text-xs font-black text-slate-800 bg-slate-100 px-2.5 py-1 rounded-lg">
                {filterStatus === 'ALL' && 'Toutes les annonces'}
                {filterStatus === 'ACTIVE' && 'En ligne publiques'}
                {filterStatus === 'PENDING' && 'En attente de modération'}
                {filterStatus === 'PENDING_PAYMENT' && 'Paiement en attente'}
                {filterStatus === 'EXPIRED' && 'Expirées'}
                {filterStatus === 'SUSPENDED' && 'En pause (Forfait)'}
                {filterStatus === 'REJECTED' && 'Rejetées'}
              </span>
              <span className="text-xs text-slate-400">({displayedAds.length})</span>
            </div>

            <div className="flex items-center gap-2">
              <ArrowUpDown className="w-4 h-4 text-slate-400" />
              <label htmlFor="user-ads-sort" className="text-xs font-bold text-slate-600">Trier par :</label>
              <select
                id="user-ads-sort"
                value={adsSortBy}
                onChange={(e) => setAdsSortBy(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold rounded-xl px-3 py-1.5 focus:ring-2 focus:ring-emerald-500 outline-hidden cursor-pointer"
              >
                <option value="DATE_DESC">Plus récentes d'abord</option>
                <option value="DATE_ASC">Plus anciennes d'abord</option>
                <option value="EXPIRY_ASC">Date d'expiration proche</option>
                <option value="VIEWS_DESC">Les plus consultées</option>
                <option value="PRICE_DESC">Prix le plus élevé</option>
                <option value="PRICE_ASC">Prix le plus bas</option>
              </select>
            </div>
          </div>

          {/* Ads List */}
          {displayedAds.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {displayedAds.map((ad) => {
                const remaining = formatRemainingTime(ad.expiresAt);
                // Une annonce en attente (modération ou paiement) n'a pas encore d'échéance: elle n'est pas expirée
                const isNotYetPublished = ad.status === 'PENDING_REVIEW' || ad.status === 'PENDING_PAYMENT';
                const isExpired = isNotYetPublished ? false : remaining.isExpired;
                const remainingLabel = remaining.label;
                const isPending = ad.status === 'PENDING_REVIEW';
                const isActive = ad.status === 'ACTIVE' && !isExpired;
                const isRejected = ad.status === 'REJECTED';
                const isBoosted = isAdBoostFeatured(ad);

                return (
                  <div
                    key={ad.id}
                    className={`bg-white rounded-2xl border p-4 sm:p-5 flex flex-col justify-between transition-all ${
                      isBoosted
                        ? 'border-amber-400 ring-2 ring-amber-400/20 shadow-md'
                        : isRejected
                        ? 'border-red-300 bg-red-50/20'
                        : isPending
                        ? 'border-amber-300 bg-amber-50/20'
                        : isExpired
                        ? 'border-slate-300 opacity-70 bg-slate-50'
                        : 'border-slate-200 hover:border-emerald-300 shadow-xs'
                    }`}
                  >
                    <div>
                      {/* Boosted badge */}
                      {isBoosted && (
                        <div className="mb-2 bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 font-black text-[10px] uppercase px-2.5 py-1 rounded-lg flex items-center justify-between shadow-xs">
                          <span className="flex items-center gap-1">
                            <Sparkles className="w-3 h-3 fill-slate-950" />
                            ANNONCE BOOSTÉE
                          </span>
                          <span className="text-[9px] font-bold">Actif ✓</span>
                        </div>
                      )}

                      {/* Header row with thumbnail & details */}
                      <div className="flex gap-3 mb-3">
                        <img
                          src={getAdCoverImage(ad)}
                          alt=""
                          className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl object-cover border border-slate-200 shrink-0 bg-slate-100"
                          referrerPolicy="no-referrer"
                        />

                        <div className="flex-1 min-w-0">
                          {/* Header badges */}
                          <div className="flex items-center justify-between gap-1.5 mb-1.5 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const badge = getAdTransactionBadge(ad);
                                return (
                                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-sm ${badge.badgeClass}`}>
                                    {badge.label}
                                  </span>
                                );
                              })()}
                              {ad.mainCategory !== 'EVENEMENTS' && ad.mainCategory !== 'AVIS_DE_RECHERCHE' && (
                                <span className="text-[10px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-sm">
                                  {ad.mainCategory}
                                </span>
                              )}
                            </div>

                            <span
                              className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full ${
                                ad.status === 'PENDING_PAYMENT'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : ad.status === 'SUSPENDED'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : isPending
                                  ? 'bg-blue-100 text-blue-900 border border-blue-300'
                                  : isActive
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : isRejected
                                  ? 'bg-red-100 text-red-800 border border-red-300'
                                  : 'bg-slate-100 text-slate-700 border border-slate-300'
                              }`}
                            >
                              {ad.status === 'PENDING_PAYMENT'
                                ? 'Paiement en attente'
                                : ad.status === 'SUSPENDED'
                                ? 'En pause (Forfait)'
                                : isPending
                                ? 'En attente de modération'
                                : isActive
                                ? 'En ligne'
                                : isRejected
                                ? 'Rejetée'
                                : 'Expirée'}
                            </span>
                          </div>

                          <h3
                            onClick={() => onSelectAdDetail(ad)}
                            className="font-black text-slate-900 text-sm sm:text-base hover:text-emerald-700 cursor-pointer line-clamp-1 mb-1"
                          >
                            {ad.title}
                          </h3>

                          {!isBuildingSectorJobAd(ad) && (
                            <div className="text-emerald-700 font-black text-sm">
                              {formatAdPrice(ad)}
                              {formatPriceUnit(ad.priceUnit, isJobAd(ad)) && (
                                <span className="text-xs text-slate-500 font-medium"> {formatPriceUnit(ad.priceUnit, isJobAd(ad))}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Motif de rejet si annonce rejetée (Point 11) */}
                      {isRejected && (
                        <div className="mb-3 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800">
                          <div className="font-bold flex items-center gap-1.5 text-red-900 mb-0.5">
                            <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                            <span>Motif du refus de modération :</span>
                          </div>
                          <p className="text-[11px] leading-relaxed">
                            {ad.rejectionReason || "Cette annonce n'a pas été validée car elle ne respecte pas les critères de publication. Veuillez la corriger pour la soumettre à nouveau."}
                          </p>
                        </div>
                      )}

                      {/* Details */}
                      <div className="space-y-1 text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80 mb-3">
                        {ad.location && (
                          <div className="flex items-center gap-1.5 truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{ad.location.city}, quartier {ad.location.neighborhood} ({ad.location.province})</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60 flex-wrap gap-2">
                          <span className="font-bold text-blue-700 flex items-center gap-1">
                            <Eye className="w-3 h-3 text-blue-600" />
                            {ad.viewsCount || 0} vue{(ad.viewsCount || 0) > 1 ? 's' : ''}
                          </span>
                          {((ad.whatsappClicks || 0) > 0 || (ad.phoneClicks || 0) > 0 || (ad.portalClicks || 0) > 0) && (
                            <span className="flex items-center gap-2 text-[10px] font-bold text-slate-600">
                              {(ad.whatsappClicks || 0) > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-700" title="Clics WhatsApp">
                                  <MessageCircle className="w-3 h-3" />
                                  {ad.whatsappClicks}
                                </span>
                              )}
                              {(ad.phoneClicks || 0) > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-sky-700" title="Clics Appel">
                                  <Phone className="w-3 h-3" />
                                  {ad.phoneClicks}
                                </span>
                              )}
                              {(ad.portalClicks || 0) > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-indigo-700" title="Clics Portail">
                                  <ExternalLink className="w-3 h-3" />
                                  {ad.portalClicks}
                                </span>
                              )}
                            </span>
                          )}
                          {isActive && (
                            <span className="font-bold text-slate-800 flex items-center gap-1">
                              <Clock className="w-3 h-3 text-amber-600" />
                              {remainingLabel}
                            </span>
                          )}
                          {ad.status === 'SUSPENDED' && (
                            <span className="font-bold text-amber-700 flex items-center gap-1">
                              <PauseCircle className="w-3 h-3 text-amber-600" />
                              {formatFrozenRemainingTime(ad.expiresAt, ad.suspendedAt || ad.updatedAt).label}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Card Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          onClick={() => onSelectAdDetail(ad)}
                          className="min-h-[44px] px-3 py-2 text-xs font-bold text-slate-700 hover:text-slate-900 flex items-center gap-1.5 rounded-xl hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Aperçu</span>
                        </button>

                        <button
                          onClick={() => {
                            if (!isRejected && isExpired) {
                              showAlert("Cette annonce est expirée. Vous devez d'abord la prolonger pour pouvoir la modifier.", 'info', "Prolongation requise");
                              onOpenExtendModal(ad);
                              return;
                            }
                            onEditAd(ad);
                          }}
                          className={`min-h-[44px] px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 border cursor-pointer ${
                            isRejected
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                          }`}
                          title={isRejected ? "Corriger l'annonce pour la soumettre à nouveau" : isExpired ? "Prolonger l'annonce avant de la modifier" : "Modifier cette annonce"}
                        >
                          <Edit3 className="w-3.5 h-3.5 text-current" />
                          <span>{isRejected ? 'Corriger' : 'Modifier'}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {ad.status === 'PENDING_PAYMENT' && (
                          <button
                            onClick={() => setAdToRegularize(ad)}
                            className="min-h-[44px] px-3 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                            title="Finaliser le paiement de cette annonce pour l'envoyer en modération"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>Régulariser</span>
                          </button>
                        )}
                        {ad.status === 'SUSPENDED' && (!ad.suspensionReason || ad.suspensionReason === 'FORFAIT_EXPIRE_QUOTA') && (
                          (isSubscriptionActive || isExempt) && activeAdsCount < maxQuota ? (
                            <button
                              type="button"
                              disabled={reactivatingFreeAdId === ad.id}
                              onClick={() => handleReactivateFree(ad)}
                              className="min-h-[44px] px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                              title="Réactiver gratuitement dans le cadre de votre forfait actif"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${reactivatingFreeAdId === ad.id ? 'animate-spin' : ''}`} />
                              <span>Renouveler (gratuit)</span>
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => setAdToReactivate(ad)}
                                className="min-h-[44px] px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                                title="Payer la réactivation à l'unité selon vos jours restants gelés"
                              >
                                <CreditCard className="w-3.5 h-3.5 text-amber-300" />
                                <span>Réactiver</span>
                              </button>
                              <button
                                onClick={() => setDashboardTab('SUBSCRIPTIONS')}
                                className="min-h-[44px] px-3 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                                title="Renouveler votre forfait pour réactiver vos annonces"
                              >
                                <Crown className="w-3.5 h-3.5 fill-slate-950" />
                                <span>Forfait</span>
                              </button>
                            </>
                          )
                        )}

                        {/* Requirement 6: Boost to top button */}
                        {isActive && (
                          <button
                            onClick={() => handleOpenBoostModal(ad)}
                            className={`min-h-[44px] px-3 py-2 font-bold text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer ${
                              isBoosted
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 text-slate-950 font-black'
                            }`}
                            title="Booster cette annonce en tête de liste"
                          >
                            <Sparkles className="w-3.5 h-3.5 fill-slate-950" />
                            <span>{isBoosted ? 'En tête' : 'Booster'}</span>
                          </button>
                        )}

                        {Boolean(ad.expiresAt && (ad.status === 'ACTIVE' || ad.status === 'EXPIRED')) && (
                          <button
                            onClick={() => onOpenExtendModal(ad)}
                            className="min-h-[44px] px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                            <span>Prolonger</span>
                          </button>
                        )}

                        <button
                          onClick={() => onDeleteAd(ad.id)}
                          className="min-h-[44px] min-w-[44px] p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors cursor-pointer flex items-center justify-center border border-slate-200"
                          title="Supprimer mon annonce"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-10 text-center border border-slate-200 shadow-xs max-w-lg mx-auto space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <PlusCircle className="w-7 h-7" />
              </div>
              <div>
                <h3 className="font-black text-lg text-slate-900">
                  {filterStatus === 'ALL' ? 'Vous n\'avez pas encore déposé d\'annonce' : 'Aucune annonce dans ce statut'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Publiez votre bien immobilier (vente ou location), véhicule, objet ou offre d'emploi au Gabon en quelques minutes.
                </p>
              </div>

              <button
                onClick={handleSafeOpenPublish}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs px-5 py-3 rounded-xl shadow-md transition-all inline-flex items-center gap-2 cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Déposer ma première annonce</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB: FAVORITES */}
      {dashboardTab === 'FAVORITES' && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Heart className="w-5 h-5 fill-rose-500" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Mes Annonces Favorites
                </h3>
                <p className="text-xs text-slate-500">
                  Retrouvez et contactez facilement les annonceurs de vos biens sauvegardés.
                </p>
              </div>
            </div>
            <div className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg w-fit">
              {favoriteAds.length} annonce{favoriteAds.length > 1 ? 's' : ''} sauvegardée{favoriteAds.length > 1 ? 's' : ''}
            </div>
          </div>

          {favoriteAds.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6">
              {favoriteAds.map((ad) => (
                <AdCard
                  key={ad.id}
                  ad={ad}
                  onSelectAd={onSelectAdDetail}
                  isFavorite={true}
                  onToggleFavorite={onToggleFavorite}
                />
              ))}
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-10 text-center border border-slate-200 shadow-xs max-w-md mx-auto space-y-4">
              <div className="w-16 h-16 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center mx-auto">
                <Heart className="w-8 h-8" />
              </div>
              <h4 className="text-base font-extrabold text-slate-900">Aucun favori pour le moment</h4>
              <p className="text-xs text-slate-600 leading-relaxed">
                Vous n'avez pas encore d'annonces enregistrées dans vos favoris. Parcourez les annonces du catalogue et cliquez sur le cœur ❤️ d'une vignette pour l'ajouter à vos favoris instantanément !
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SUBSCRIPTION TIERS & AD PACKS (Requirement 6 & Requirement 4) */}
      {dashboardTab === 'SUBSCRIPTIONS' && (
        <div className="space-y-8 animate-in fade-in duration-200">
          {/* Current Tier status card */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white rounded-3xl p-6 sm:p-7 border border-slate-800 shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Crown className="w-5 h-5 text-amber-400 fill-amber-400" />
                <span className="text-xs font-black uppercase tracking-wider text-amber-400">
                  Votre Formule Actuelle
                </span>
              </div>
              <h3 className="text-2xl font-black text-white">
                Plan {currentTier === 'STANDARD' ? 'Standard' : currentTier}
              </h3>
              <p className="text-xs text-slate-300 mt-1 max-w-xl">
                {currentTier === 'STANDARD'
                  ? 'La formule Standard autorise jusqu’à 3 annonces actives simultanées (tarif normal, sans annonce gratuite incluse). Au-delà de 3 annonces actives, ou pour profiter d’annonces incluses mensuelles, vous pouvez souscrire à un forfait Pro, Élite ou Business.'
                  : `Votre abonnement ${currentTier} est actif jusqu'au ${currentUser.subscriptionExpiresAt ? new Date(currentUser.subscriptionExpiresAt).toLocaleDateString('fr-FR') : 'prochain renouvellement'}.`}
              </p>
            </div>

            <div className="bg-slate-800/80 border border-slate-700 p-4 rounded-2xl flex items-center gap-4 shrink-0 flex-wrap">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Annonces gratuites</span>
                <span className="text-xl font-black text-emerald-400">
                  {freeAdsQuota === 0
                    ? '0 / 0'
                    : `${Math.min(currentUser.consumedFreeAdsCount || 0, freeAdsQuota)} / ${freeAdsQuota}`}
                </span>
                <span className="text-[10px] text-slate-400 block">
                  {freeAdsQuota === 0 ? 'sur abonnement' : 'utilisées'}
                </span>
              </div>
              <div className="w-px h-8 bg-slate-700 hidden sm:block" />
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Plafond simultané</span>
                <span className="text-xl font-black text-white">{maxQuota} annonces</span>
                <span className="text-[10px] text-slate-400 block">actives max</span>
              </div>
              <div className="w-px h-8 bg-slate-700 hidden sm:block" />
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Boosts offerts</span>
                <span className="text-xl font-black text-amber-400">{currentUser.freeBoostsRemaining || 0}</span>
                <span className="text-[10px] text-slate-400 block">disponibles</span>
              </div>
            </div>
          </div>

          {/* Section: Subscription Tiers (Pro, Elite, Business) */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  Modèles d'Abonnement Professionnels
                </h3>
                <p className="text-xs text-slate-500">
                  Augmentez votre quota d'annonces simultanées (jusqu'à 10 pour Business) et bénéficiez de réductions sur les prolongations.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {SUBSCRIPTION_TIERS.map((tier) => {
                const isCurrent = effectiveTier === tier.tier;
                const upgradeInfo = getTierUpgradeInfo(tier.tier);

                return (
                  <div
                    key={tier.tier}
                    className={`bg-white rounded-3xl border-2 p-6 flex flex-col justify-between transition-all relative ${
                      isCurrent
                        ? 'border-emerald-600 ring-2 ring-emerald-500/20 shadow-lg'
                        : tier.popular
                        ? 'border-purple-300 shadow-md ring-1 ring-purple-200'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    {tier.popular && !isCurrent && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-purple-600 text-white text-[10px] font-black uppercase px-3 py-1 rounded-full shadow-sm">
                        Recommandé
                      </span>
                    )}

                    {isCurrent && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-emerald-600 text-white text-[10px] font-black uppercase px-3 py-1 rounded-full shadow-sm">
                        Forfait Actuel ✓
                      </span>
                    )}

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${tier.badgeColor}`}>
                          {tier.name}
                        </span>
                        <Crown className={`w-4 h-4 ${tier.tier === 'BUSINESS' ? 'text-emerald-600' : 'text-slate-400'}`} />
                      </div>

                      <div className="flex items-baseline gap-1 my-3">
                        <span className="text-2xl font-black text-slate-900">{formatFCFA(tier.price)}</span>
                        <span className="text-xs font-semibold text-slate-500">{tier.period}</span>
                      </div>

                      <p className="text-xs text-slate-600 mb-4">{tier.description}</p>

                      <ul className="space-y-2.5 text-xs text-slate-700 border-t border-slate-100 pt-4">
                        {tier.features.map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2 leading-relaxed">
                            <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-6 mt-6 border-t border-slate-100 space-y-2">
                      {!isExempt && (() => {
                        const tierBoosts = tier.tier === 'BUSINESS' ? 6 : tier.tier === 'ELITE' ? 3 : 1;
                        const curBoosts = currentUser.freeBoostsRemaining ?? currentUser.freeBoosts ?? 0;
                        const curTierBoosts = effectiveTier === 'BUSINESS' ? 6 : effectiveTier === 'ELITE' ? 3 : effectiveTier === 'PRO' ? 1 : 0;
                        const boostsToAdd = upgradeInfo.type === 'UPGRADE_SURPLUS'
                          ? Math.max(0, tierBoosts - curTierBoosts)
                          : tierBoosts;
                        const overflow = curBoosts + boostsToAdd - 20;
                        if (overflow <= 0) return null;
                        return (
                          <p className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                            Plafond 20 boosters : +{Math.max(0, 20 - curBoosts)} crédité(s) sur {boostsToAdd} ({overflow} non cumulable(s)).
                          </p>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => handleSelectSubscription(tier)}
                        className={`w-full py-3 px-4 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                          isExempt
                            ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 font-black shadow-md'
                            : isCurrent
                              ? 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-md'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md'
                        }`}
                      >
                        <span>
                          {isExempt
                            ? isCurrent
                              ? `Forfait ${tier.name} Actif`
                              : `Activer ${tier.name} (Gratuit VIP)`
                            : isCurrent
                              ? `Renouveler ${tier.name} (+30j)`
                              : upgradeInfo.type === 'DOWNGRADE'
                                ? `Passer à ${tier.name} à l'échéance`
                                : `Choisir ${tier.name}`}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section: Booster Packs (Requirement 4) */}
          <div className="space-y-4 pt-4 border-t border-slate-200">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-500" />
                <h3 className="text-lg font-black text-slate-900">
                  Packs de Boosters "En Tête de Liste"
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {isExempt
                  ? "Propulsez vos annonces en première position pendant 7 jours. Activez un pack de 5 ou 10 boosters inclus avec votre statut partenaire privilégié."
                  : "Propulsez vos annonces en première position pendant 7 jours. Achetez un pack de 5 ou 10 boosters à tarif préférentiel (jusqu'à 20 boosters par utilisateur)."}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {BOOSTER_PACKS.map((pack) => {
                // Q6 (A) & ANOM-20 : Bloquer si solde actuel + pack > 20 boosters
                const curBoosts = currentUser.freeBoostsRemaining ?? currentUser.freeBoosts ?? 0;
                const isBoosterFull = isExempt ? curBoosts >= 20 : curBoosts + pack.boostsCount > 20;

                return (
                  <div
                    key={pack.type}
                    className="bg-white rounded-3xl border-2 border-slate-200 hover:border-amber-400 p-5 flex flex-col justify-between transition-all shadow-xs"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                          <Zap className="w-4 h-4 text-amber-500" />
                          <span>{pack.name}</span>
                        </span>
                        <span className="text-[10px] font-black bg-amber-100 text-amber-900 px-2 py-0.5 rounded-sm">
                          +{pack.boostsCount} Boosts
                        </span>
                      </div>
                      <div className="text-xl font-black text-emerald-700 mt-2">
                        {isExempt ? (
                          <span className="text-amber-600 font-black">Gratuit (Partenaire VIP)</span>
                        ) : (
                          formatFCFA(pack.price)
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-1">{pack.description}</p>
                    </div>

                    <button
                      type="button"
                      disabled={isBoosterFull}
                      onClick={() => handleSelectBoosterPack(pack)}
                      className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all mt-4 flex items-center justify-center gap-1.5 cursor-pointer ${
                        isBoosterFull
                          ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                          : isExempt
                          ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 font-black'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <span>
                        {isBoosterFull
                          ? 'Plafond atteint (20 max)'
                          : isExempt
                          ? `Activer +${pack.boostsCount} Boosts (0 FCFA)`
                          : `Acheter le ${pack.name}`}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB: NOTIFICATIONS, ALERTS, APPLICATIONS & TEAM */}
      {dashboardTab === 'NOTIFICATIONS' && (
        <DashboardNotificationsTab
          currentUser={currentUser}
          notifications={notifications}
          fcmVapidKey={fcmVapidKey}
          hasMoreNotifications={hasMoreNotifications}
          onLoadMoreNotifications={onLoadMoreNotifications}
          onNotificationNavigate={onNotificationNavigate}
          onShowAlert={(msg, type) => showAlert(msg, type)}
        />
      )}

      {/* TAB 3: PERSONAL INFORMATION & SECURITY (Requirement 3c) */}
      {dashboardTab === 'PROFILE' && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <User className="w-5 h-5 text-emerald-600" />
                <h3 className="font-black text-lg text-slate-900">
                  Mes Informations Personnelles & Sécurité
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Gérez votre nom d'annonceur, votre localisation géographique au Gabon et votre mot de passe de sécurité.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Card 1: Personal Info & Location */}
            <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <MapPin className="w-4 h-4 text-emerald-600" />
                <h4 className="font-black text-sm text-slate-900 uppercase tracking-wide">
                  Coordonnées & Localisation
                </h4>
              </div>

              {profileSuccessMsg && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs p-3 rounded-xl flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{profileSuccessMsg}</span>
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Nom complet ou Nom de l'Agence
                    </label>
                    {(currentUser.isKycVerified || currentUser.idVerificationStatus === 'VERIFIED') && (
                      <span className="text-[10px] font-black text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-emerald-600" />
                        Certifié KYC
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder="Ex: Paul OBAME ou Immobilier Gabon"
                    disabled={currentUser.isKycVerified || currentUser.idVerificationStatus === 'VERIFIED'}
                    className={`w-full text-xs font-bold rounded-xl px-3 py-2.5 focus:outline-hidden ${
                      currentUser.isKycVerified || currentUser.idVerificationStatus === 'VERIFIED'
                        ? 'bg-slate-100 border border-slate-200 text-slate-500 cursor-not-allowed'
                        : 'bg-slate-50 border border-slate-300 focus:bg-white focus:ring-2 focus:ring-emerald-500'
                    }`}
                    required
                  />
                  {(currentUser.isKycVerified || currentUser.idVerificationStatus === 'VERIFIED') && (
                    <span className="text-[10px] text-slate-400 mt-1 block">
                      Nom officiel certifié par votre pièce d'identité. Pour le modifier, contactez l'administration.
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Numéro de Téléphone Vérifié (+241)
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={currentUser.contactPhone || currentUser.phoneNumber || ''}
                      readOnly
                      disabled
                      className="w-full text-xs font-bold bg-slate-100 border border-slate-200 rounded-xl px-3 py-2.5 text-slate-500 cursor-not-allowed"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-600" />
                      Vérifié
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    Pour modifier votre numéro, contactez l'administration.
                  </span>
                </div>

                {/* Province & City Selection */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Province
                    </label>
                    <select
                      value={profileProvince}
                      onChange={(e) => {
                        const prov = e.target.value;
                        setProfileProvince(prov);
                        const match = GABON_PROVINCES.find((p) => p.name === prov)?.cities || [];
                        if (match.length > 0) {
                          setProfileCity(match[0].name);
                        }
                      }}
                      className="w-full text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                    >
                      {GABON_PROVINCES.map((p) => (
                        <option key={p.code} value={p.name}>
                          {p.name} ({p.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Ville
                    </label>
                    <select
                      value={profileCity}
                      onChange={(e) => setProfileCity(e.target.value)}
                      className="w-full text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                    >
                      {profileCities.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Quartier de Résidence / Localité
                  </label>
                  <input
                    type="text"
                    value={profileNeighborhood}
                    onChange={(e) => setProfileNeighborhood(e.target.value)}
                    placeholder="Ex: Akébé, Nzeng-Ayong, Glass, Alénakiri..."
                    className="w-full text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSavingProfile ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>Enregistrer mes coordonnées</span>
                </button>
              </form>
            </div>

            {/* Card 2: Security & Password Management */}
            <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <KeyRound className="w-4 h-4 text-emerald-600" />
                <h4 className="font-black text-sm text-slate-900 uppercase tracking-wide">
                  Mot de passe & Sécurité du Compte
                </h4>
              </div>

              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Statut du mot de passe :</span>
                  <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black px-2 py-0.5 rounded-full border border-emerald-300">
                    Actif
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Dernier changement :</span>
                  <span className="font-bold text-slate-800">
                    {currentUser.lastPasswordChangeDate
                      ? new Date(currentUser.lastPasswordChangeDate).toLocaleDateString('fr-FR', {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'Non enregistré'}
                  </span>
                </div>
                <div className="pt-1 text-[11px] text-slate-500 border-t border-slate-200/60 leading-relaxed">
                  Pour votre sécurité, la modification nécessite la saisie de votre mot de passe actuel.
                </div>
              </div>

              {pwdSuccess && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs p-3 rounded-xl flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{pwdSuccess}</span>
                </div>
              )}

              {pwdError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{pwdError}</span>
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-3 pt-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Mot de passe actuel
                  </label>
                  <div className="relative">
                    <input
                      type={showCurrentPwd ? 'text' : 'password'}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Votre mot de passe actuel"
                      className="w-full pl-3 pr-10 py-2.5 text-base sm:text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                      required
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPwd(!showCurrentPwd)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                    >
                      {showCurrentPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Nouveau mot de passe (min. 6 caractères)
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPwd ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Nouveau mot de passe"
                      className="w-full pl-3 pr-10 py-2.5 text-base sm:text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                      required
                      minLength={6}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPwd(!showNewPwd)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                    >
                      {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Confirmer le nouveau mot de passe
                  </label>
                  <input
                    type="password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Répétez le nouveau mot de passe"
                    className="w-full px-3 py-2.5 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    required
                    minLength={6}
                    autoComplete="new-password"
                  />
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={pwdLoading}
                    className="w-full py-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-black text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {pwdLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                    <span>Mettre à jour le mot de passe</span>
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Card 2b: Préférences d'annonces (Catégories & Provinces) */}
          <div className="bg-white rounded-3xl p-6 border border-emerald-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700 shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900 uppercase tracking-wide">
                    Préférences d&apos;annonces
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Priorisez vos catégories et provinces préférées dans le catalogue.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-center">
                {((currentUser.preferences?.preferredCategories?.length || 0) > 0 ||
                  (currentUser.preferences?.preferredProvinces?.length || 0) > 0) && (
                  <button
                    type="button"
                    onClick={async () => {
                      const cleared: UserPreferences = {
                        preferredCategories: [],
                        preferredProvinces: [],
                        configuredAt: new Date().toISOString(),
                      };
                      try {
                        await updateDoc(doc(db, 'users', currentUser.id), {
                          preferences: { ...cleared, skipped: false },
                        });
                        setInMemorySelectedPreferences(cleared);
                        showAlert("Vos préférences d'annonces ont été réinitialisées.", 'success');
                      } catch {
                        showAlert("Impossible de réinitialiser vos préférences pour le moment.", 'error');
                      }
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                  >
                    Réinitialiser
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsPreferencesModalOpen(true)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Modifier mes préférences</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Catégories favorites
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {currentUser.preferences?.preferredCategories &&
                  currentUser.preferences.preferredCategories.length > 0 ? (
                    currentUser.preferences.preferredCategories.map((cat) => (
                      <span
                        key={cat}
                        className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold text-[11px]"
                      >
                        {getCategoryLabel(cat)}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400 italic">Aucune catégorie sélectionnée</span>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Provinces privilégiées
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {currentUser.preferences?.preferredProvinces &&
                  currentUser.preferences.preferredProvinces.length > 0 ? (
                    currentUser.preferences.preferredProvinces.map((prov) => (
                      <span
                        key={prov}
                        className="px-2.5 py-1 rounded-full bg-slate-900 text-white font-bold text-[11px]"
                      >
                        {prov}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400 italic">Toutes les provinces</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Card 3: Espace & Certification Employeur / Entreprise */}
          <div className="bg-white rounded-3xl p-6 border border-blue-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-100 text-blue-700">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900 uppercase tracking-wide">
                    Espace Employeur / Entreprise Vérifié
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Accès aux CV réservés Employeurs, publication sans numéro obligatoire, lien portail externe et jusqu'à 3 numéros de contact.
                  </p>
                </div>
              </div>
              {currentUser.isVerifiedEmployer || currentUser.businessVerificationStatus === 'VERIFIED' ? (
                currentUser.isEmployerBadgePaused ? (
                  <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase px-3 py-1 rounded-full inline-flex items-center gap-1 self-start">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    <span>Badge en pause</span>
                  </span>
                ) : (
                  <span className="bg-blue-100 text-blue-900 border border-blue-300 text-[10px] font-black uppercase px-3 py-1 rounded-full inline-flex items-center gap-1 self-start">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>Entreprise Vérifiée</span>
                  </span>
                )
              ) : currentUser.businessVerificationStatus === 'EXPIRED' ? (
                <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase px-3 py-1 rounded-full inline-flex items-center gap-1 self-start">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>Justificatif expiré</span>
                </span>
              ) : currentUser.businessVerificationStatus === 'PENDING' ? (
                <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase px-3 py-1 rounded-full inline-flex items-center gap-1 self-start">
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>Vérification en cours</span>
                </span>
              ) : currentUser.businessVerificationStatus === 'REJECTED' ? (
                <span className="bg-red-100 text-red-900 border border-red-300 text-[10px] font-black uppercase px-3 py-1 rounded-full inline-flex items-center gap-1 self-start">
                  <XCircle className="w-3.5 h-3.5 text-red-600" />
                  <span>Dossier refusé</span>
                </span>
              ) : (
                <span className="bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold uppercase px-3 py-1 rounded-full self-start">
                  Compte Standard
                </span>
              )}
            </div>

            {currentUser.businessRejectionReason && currentUser.businessVerificationStatus === 'REJECTED' && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-xs p-3 rounded-xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Motif du rejet :</strong> {currentUser.businessRejectionReason}
                </div>
              </div>
            )}

            {empSuccess && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs p-3 rounded-xl flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{empSuccess}</span>
              </div>
            )}
            {empError && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{empError}</span>
              </div>
            )}

            {(currentUser.isVerifiedEmployer || currentUser.businessVerificationStatus === 'VERIFIED') &&
              (currentUser.isEmployerBadgePaused || currentUser.proofGraceUntil) && (
                <div className="bg-amber-50 border border-amber-300 text-amber-950 text-xs p-3.5 rounded-xl flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    {currentUser.isEmployerBadgePaused ? (
                      <p>
                        <strong>Badge Employeur temporairement en pause :</strong> la période de grâce de 14 jours après l'expiration de votre justificatif est écoulée. Vos annonces restent actives, mais renouvelez votre justificatif pour réactiver le badge.
                      </p>
                    ) : (
                      <p>
                        <strong>Renouvellement requis :</strong> votre justificatif entreprise arrive à échéance
                        {currentUser.proofExpiresAt ? ` (${new Date(currentUser.proofExpiresAt).toLocaleDateString('fr-FR')})` : ''}.
                        {currentUser.proofGraceUntil ? ` Période de grâce jusqu'au ${new Date(currentUser.proofGraceUntil).toLocaleDateString('fr-FR')}.` : ''}
                      </p>
                    )}
                  </div>
                </div>
              )}

            {currentUser.businessVerificationStatus === 'EXPIRED' && (
              <div className="bg-amber-50 border border-amber-300 text-amber-950 text-xs p-3.5 rounded-xl flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Justificatif expiré :</strong> veuillez téléverser un nouveau justificatif ci-dessous pour rétablir votre badge Employeur / Entreprise vérifié. Vos annonces existantes restent en ligne.
                </div>
              </div>
            )}

            {currentUser.isVerifiedEmployer || currentUser.businessVerificationStatus === 'VERIFIED' ? (
              <div className="space-y-4">
                <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1 text-blue-950">
                    <p><strong>Téléphone entreprise :</strong> {currentUser.companyPhone || currentUser.contactPhone}</p>
                    <p><strong>Adresse :</strong> {currentUser.businessAddress}</p>
                    {currentUser.businessRegistrationNumber && (
                      <p><strong>Immatriculation :</strong> {currentUser.businessRegistrationNumber}</p>
                    )}
                    <p>
                      <strong>Validité justificatif :</strong>{' '}
                      {currentUser.proofExpiresAt
                        ? new Date(currentUser.proofExpiresAt).toLocaleDateString('fr-FR')
                        : "Sans date d'expiration"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    {(currentUser.companySlug || currentUser.companyId || currentUser.id) && onOpenCompanyPage && (
                      <button
                        type="button"
                        onClick={() => onOpenCompanyPage(currentUser.companySlug || currentUser.companyId || currentUser.id)}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Voir ma vitrine</span>
                      </button>
                    )}
                    {currentUser.businessProofUrl && (
                      <button
                        type="button"
                        disabled={isOpeningDocPreview}
                        onClick={() => handleOpenSignedDocPreview(currentUser.businessProofUrl!, 'business_verifications')}
                        className="px-4 py-2 bg-white hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        {isOpeningDocPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                        <span>Voir mon justificatif</span>
                      </button>
                    )}
                  </div>
                </div>

                {(!currentUser.companyRole || currentUser.companyRole === 'OWNER') && (
                  <CompanyShowcaseEditor
                    currentUser={currentUser}
                    onOpenCompanyPage={onOpenCompanyPage}
                    onShowAlert={(msg, type) => showAlert(msg, type)}
                  />
                )}
              </div>
            ) : currentUser.businessVerificationStatus === 'PENDING' ? (
              <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-amber-950">
                <div className="space-y-1">
                  <p className="font-bold">Votre demande Employeur / Entreprise est en cours d'examen.</p>
                  <p className="text-[11px] text-amber-800">
                    Vous pouvez utiliser le site et publier des annonces normalement pendant la vérification de votre justificatif ({currentUser.businessProofType || 'RCCM'}).
                  </p>
                </div>
                {currentUser.businessProofUrl && (
                  <button
                    type="button"
                    disabled={isOpeningDocPreview}
                    onClick={() => handleOpenSignedDocPreview(currentUser.businessProofUrl!, 'business_verifications')}
                    className="px-4 py-2 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {isOpeningDocPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                    <span>Consulter le justificatif</span>
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitEmployerVerification} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Téléphone officiel de l'entreprise *
                    </label>
                    <input
                      type="tel"
                      value={empCompanyPhone}
                      onChange={(e) => setEmpCompanyPhone(e.target.value)}
                      placeholder="Ex: +241 77 00 11 22"
                      className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      N° RCCM / NIF (facultatif)
                    </label>
                    <input
                      type="text"
                      value={empRegNumber}
                      onChange={(e) => setEmpRegNumber(e.target.value)}
                      placeholder="Ex: GA-LBV-2024-B..."
                      className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                    Adresse professionnelle valide *
                  </label>
                  <input
                    type="text"
                    value={empBusinessAddress}
                    onChange={(e) => setEmpBusinessAddress(e.target.value)}
                    placeholder="Ex: Quartier Batterie IV, Libreville"
                    className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Nature du justificatif *
                    </label>
                    <select
                      value={empProofType}
                      onChange={(e) => setEmpProofType(e.target.value as EmployerProofType)}
                      className="w-full text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 focus:bg-white focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="RCCM">Registre du Commerce (RCCM)</option>
                      <option value="CONTRAT">Contrat / Mandat commercial</option>
                      <option value="PATENTE">Patente / Agrément</option>
                      <option value="AUTRE">Autre pièce officielle</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Pièce justificative * (JPG, PNG, PDF • max 10 Mo)
                    </label>
                    <label className="cursor-pointer flex items-center gap-2 px-3 py-2 bg-blue-50/70 border border-dashed border-blue-400 rounded-xl text-xs font-bold text-blue-900 hover:bg-blue-50 transition-colors">
                      <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="truncate">
                        {empProofFile ? empProofFile.name : 'Téléverser le justificatif entreprise'}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          if (f.size > 10 * 1024 * 1024) {
                            setEmpError('Le fichier ne doit pas dépasser 10 Mo.');
                            return;
                          }
                          setEmpError(null);
                          setEmpProofFile(f);
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={empSubmitting}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer"
                  >
                    {empSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Building2 className="w-4 h-4" />}
                    <span>Soumettre mon dossier Employeur / Entreprise</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Card 4: Zone dangereuse — Auto-suppression du compte (réservée aux comptes standards) */}
          {!isUserAdmin(currentUser) && !isUserSuperAdmin(currentUser) && (
            <div className="bg-red-50/60 rounded-3xl p-6 border border-red-200 shadow-sm space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h4 className="font-black text-sm text-red-900 uppercase tracking-wide flex items-center gap-2">
                    <Trash2 className="w-4 h-4 text-red-600 shrink-0" />
                    <span>Supprimer définitivement mon compte</span>
                  </h4>
                  <p className="text-xs text-red-800/90 leading-relaxed max-w-2xl">
                    Cette action est <strong>irréversible</strong> : elle supprime votre profil, toutes vos annonces et médias associés, vos notifications et vos alertes. Les justificatifs de paiement restent archivés de façon anonymisée pour obligations comptables.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelfDeletePassword('');
                    setSelfDeleteReason('');
                    setSelfDeleteConfirmText('');
                    setSelfDeleteError(null);
                    setShowSelfDeleteModal(true);
                  }}
                  className="px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-black rounded-xl shadow-xs transition-colors shrink-0 cursor-pointer flex items-center gap-2 self-start sm:self-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Supprimer mon compte</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modale d'auto-suppression de compte utilisateur */}
      {showSelfDeleteModal && (
        <div
          className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !selfDeleteLoading && setShowSelfDeleteModal(false)}
        >
          <div
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-red-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="self-delete-modal-title"
          >
            <div className="bg-red-600 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 id="self-delete-modal-title" className="font-black text-base">
                  Suppression définitive du compte
                </h3>
              </div>
              <button
                type="button"
                disabled={selfDeleteLoading}
                onClick={() => setShowSelfDeleteModal(false)}
                aria-label="Fermer"
                className="p-1 rounded-lg hover:bg-white/15 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmSelfDeleteAccount} className="p-5 space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed">
                Toutes vos données personnelles, annonces et médias seront supprimés définitivement. Pour confirmer votre identité, saisissez <strong>SUPPRIMER</strong> puis votre mot de passe actuel.
              </p>

              {selfDeleteError && (
                <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{selfDeleteError}</span>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Confirmation (tapez SUPPRIMER)
                </label>
                <input
                  type="text"
                  value={selfDeleteConfirmText}
                  onChange={(e) => setSelfDeleteConfirmText(e.target.value)}
                  placeholder="SUPPRIMER"
                  required
                  disabled={selfDeleteLoading}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Mot de passe actuel *
                </label>
                <input
                  type="password"
                  value={selfDeletePassword}
                  onChange={(e) => setSelfDeletePassword(e.target.value)}
                  placeholder="Votre mot de passe actuel"
                  required
                  autoComplete="current-password"
                  disabled={selfDeleteLoading}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Motif (optionnel)
                </label>
                <input
                  type="text"
                  value={selfDeleteReason}
                  onChange={(e) => setSelfDeleteReason(e.target.value)}
                  placeholder="Ex: Je n'utilise plus la plateforme"
                  maxLength={300}
                  disabled={selfDeleteLoading}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={selfDeleteLoading}
                  onClick={() => setShowSelfDeleteModal(false)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={selfDeleteLoading || !selfDeletePassword || selfDeleteConfirmText.trim().toUpperCase() !== 'SUPPRIMER'}
                  className="px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl text-xs font-black shadow-md cursor-pointer flex items-center gap-1.5"
                >
                  {selfDeleteLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>{selfDeleteLoading ? 'Suppression...' : 'Supprimer définitivement'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Boost Modal (Requirement 4: Single Boost or Booster Pack Choice) */}
      {adToBoost && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl p-5 sm:p-6 border border-slate-200 space-y-4 my-auto">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold">
                  ⭐
                </div>
                <h4 className="font-black text-sm text-slate-900 uppercase">
                  Mettre en Tête de Liste (7 jours)
                </h4>
              </div>
              <button
                onClick={() => {
                  if (isWaitingPayment) return;
                  setAdToBoost(null);
                  setShowBoostPayment(false);
                  setSelectedPackForBoost(null);
                }}
                disabled={isWaitingPayment}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 disabled:opacity-30 cursor-pointer"
                title={isWaitingPayment ? "Paiement en cours... Ne fermez pas la fenêtre" : "Fermer"}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs">
              <span className="font-bold text-slate-900 line-clamp-1">{adToBoost.title}</span>
              <span className="text-slate-500 block text-[11px] mt-0.5">
                Cette annonce sera épinglée tout en haut des résultats de recherche et de sa catégorie pendant 7 jours.
              </span>
            </div>

            {/* Condition: Evaluate payment first so simulator doesn't unmount on purchase (D6) */}
            {showBoostPayment ? (
              <div className="pt-2 space-y-3">
                <CouponCodeBox
                  appliedCode={boostCouponCode}
                  onApplyCode={async (code) => {
                    setBoostCouponCode(code);
                    setBoostCouponError(null);
                    setBoostQuoteLoading(true);
                    try {
                      const pid = boostOption === 'SINGLE' || !selectedPackForBoost ? 'BOOST_SINGLE' : selectedPackForBoost.type;
                      const q = await previewQuote({
                        productId: pid,
                        metadata: { adId: adToBoost.id, couponCode: code },
                      });
                      setBoostQuote(q);
                    } catch (err: any) {
                      setBoostCouponError(err?.message || 'Code promo invalide.');
                      setBoostQuote(null);
                    } finally {
                      setBoostQuoteLoading(false);
                    }
                  }}
                  onClearCode={() => {
                    setBoostCouponCode('');
                    setBoostCouponError(null);
                    setBoostQuote(null);
                  }}
                  appliedPromo={boostQuote?.appliedPromo}
                  loading={boostQuoteLoading}
                  error={boostCouponError}
                />
                <MobilePaymentSimulator
                  productId={boostOption === 'SINGLE' || !selectedPackForBoost ? 'BOOST_SINGLE' : selectedPackForBoost.type}
                  metadata={{
                    adId: adToBoost.id,
                    boostOption,
                    packType: selectedPackForBoost?.type,
                    ...(boostCouponCode && !boostCouponError ? { couponCode: boostCouponCode } : {}),
                  }}
                  amount={boostQuote?.amount ?? (boostOption === 'SINGLE' || !selectedPackForBoost ? 5000 : selectedPackForBoost.price)}
                  itemDescription={
                    boostOption === 'SINGLE' || !selectedPackForBoost
                      ? `Mise en tête de liste 7 jours - ${adToBoost.title}`
                      : `${selectedPackForBoost.name} (${selectedPackForBoost.boostsCount} Boosts) - ${adToBoost.title}`
                  }
                  onSuccess={(info) => {
                    setIsWaitingPayment(false);
                    setBoostCouponCode('');
                    setBoostCouponError(null);
                    setBoostQuote(null);
                    handleBoostPurchaseSuccess(info);
                  }}
                  onCancel={() => {
                    setIsWaitingPayment(false);
                    setBoostCouponCode('');
                    setBoostCouponError(null);
                    setBoostQuote(null);
                    setShowBoostPayment(false);
                    setSelectedPackForBoost(null);
                  }}
                  onPaymentPendingChange={setIsWaitingPayment}
                  initialPhone=""
                />
              </div>
            ) : ((currentUser.freeBoostsRemaining || 0) > 0 || isExempt) ? (
              <div className="space-y-3">
                <div className="bg-emerald-50 border border-emerald-300 p-3 rounded-xl text-xs text-emerald-900 font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    {isExempt
                      ? 'Inclus gratuitement pour votre compte partenaire VIP (0 FCFA)'
                      : `Vous disposez de ${currentUser.freeBoostsRemaining} booster(s) disponible(s). 1 booster sera déduit.`}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={isBoostingAd}
                  onClick={() => handleConfirmBoost(adToBoost)}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Activer la mise en tête (0 FCFA)</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Mode Selector: 1 Boost vs Booster Pack (Requirement 4) */}
                <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setBoostOption('SINGLE')}
                    className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${
                      boostOption === 'SINGLE'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    1 Boost (Cette annonce)
                  </button>
                  <button
                    type="button"
                    onClick={() => setBoostOption('PACK')}
                    className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${
                      boostOption === 'PACK'
                        ? 'bg-amber-400 text-slate-950 font-black shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    ⚡ Packs de Boosters (Éco)
                  </button>
                </div>

                {boostOption === 'SINGLE' ? (
                  <div className="space-y-3">
                    <div className="flex justify-between items-center bg-slate-900 text-white p-4 rounded-2xl">
                      <span className="text-xs">Tarif à l'unité (7 jours) :</span>
                      <span className="text-lg font-black text-amber-400">5 000 FCFA</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowBoostPayment(true)}
                      className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <ShieldCheck className="w-4 h-4 text-amber-300" />
                      <span>Payer 5 000 FCFA</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-[11px] text-slate-500">
                      1 boost sera directement appliqué à cette annonce, et les autres boosters seront conservés sur votre solde pour vos futures annonces.
                    </p>
                    {BOOSTER_PACKS.map((pack) => (
                      <div
                        key={pack.type}
                        className="bg-slate-50 hover:bg-amber-50/50 border border-slate-200 hover:border-amber-300 p-3.5 rounded-2xl flex items-center justify-between gap-3 transition-all"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-black text-xs text-slate-900">{pack.name}</span>
                            <span className="bg-amber-100 text-amber-900 font-extrabold text-[10px] px-2 py-0.5 rounded-full border border-amber-200">
                              {pack.boostsCount} boosts
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-emerald-700 block mt-0.5">
                            {formatFCFA(pack.price)} (soit {formatFCFA(Math.round(pack.price / pack.boostsCount))}/boost)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPackForBoost(pack);
                            setShowBoostPayment(true);
                          }}
                          className="bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs px-3.5 py-2 rounded-xl shadow-xs transition-all shrink-0 cursor-pointer"
                        >
                          Acheter
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Booster Packs Dedicated Modal (Point 2) */}
      {showBoosterPacksModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl p-5 sm:p-7 border border-slate-200 space-y-5 my-auto">
            <div className="flex justify-between items-start gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-500/20 text-amber-600 flex items-center justify-center font-black shrink-0 border border-amber-500/30 shadow-inner">
                  <Zap className="w-6 h-6 fill-amber-500 text-amber-500" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base sm:text-lg text-slate-900 tracking-tight">
                    Recharger vos Boosters
                  </h3>
                  <p className="text-xs text-slate-500">
                    Propulsez vos annonces en première position pendant 7 jours
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowBoosterPacksModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Current Balance Bar */}
            <div className="bg-gradient-to-r from-emerald-600 to-teal-800 text-white rounded-2xl p-4 flex items-center justify-between shadow-sm">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-amber-300" />
                <div>
                  <span className="text-[10px] font-bold text-emerald-200 uppercase tracking-wider block">
                    Votre solde actuel
                  </span>
                  <span className="text-lg font-black text-white">
                    {currentUser.freeBoostsRemaining || 0} booster{(currentUser.freeBoostsRemaining || 0) > 1 ? 's' : ''} disponible{(currentUser.freeBoostsRemaining || 0) > 1 ? 's' : ''}
                  </span>
                </div>
              </div>
              <span className="text-xs font-bold text-emerald-200 bg-white/10 px-2.5 py-1 rounded-lg">
                Plafond : 20 max
              </span>
            </div>

            {/* Explanatory text */}
            <p className="text-xs text-slate-600 leading-relaxed">
              Choisissez un pack de rechargement. Les boosters acquis sont conservés sur votre compte et peuvent être activés à tout moment sur vos annonces depuis votre espace annonceur.
            </p>

            {/* Pack Cards */}
            <div className="space-y-3.5">
              {BOOSTER_PACKS.map((pack) => {
                // Q6 (A) & ANOM-20 : Bloquer si solde actuel + pack > 20 boosters
                const curBoosts = currentUser.freeBoostsRemaining ?? currentUser.freeBoosts ?? 0;
                const isBoosterFull = isExempt ? curBoosts >= 20 : curBoosts + pack.boostsCount > 20;
                return (
                  <div
                    key={pack.type}
                    className="bg-slate-50 hover:bg-amber-50/60 border-2 border-slate-200 hover:border-amber-400 rounded-2xl p-4 sm:p-5 transition-all shadow-xs space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-sm text-slate-900">{pack.name}</span>
                        <span className="bg-amber-100 text-amber-900 font-extrabold text-[10px] px-2.5 py-0.5 rounded-full border border-amber-300">
                          +{pack.boostsCount} Boosts
                        </span>
                      </div>
                      <span className="text-base font-black text-emerald-700">
                        {isExempt ? (
                          <span className="text-amber-600 font-bold text-xs">Gratuit (Partenaire VIP)</span>
                        ) : (
                          formatFCFA(pack.price)
                        )}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {pack.description}
                    </p>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] font-bold text-slate-500">
                        Soit {formatFCFA(Math.round(pack.price / pack.boostsCount))} par boost de 7 jours
                      </span>
                      <button
                        type="button"
                        disabled={isBoosterFull}
                        onClick={() => {
                          setShowBoosterPacksModal(false);
                          handleSelectBoosterPack(pack);
                        }}
                        className={`py-2 px-4 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-xs ${
                          isBoosterFull
                            ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                            : isExempt
                            ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        <Zap className="w-3.5 h-3.5 fill-current" />
                        <span>
                          {isBoosterFull
                            ? 'Plafond atteint (20 max)'
                            : isExempt
                            ? 'Activer gratuitement'
                            : 'Recharger ce pack'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowBoosterPacksModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subscription / Pack Purchase Modal */}
      {itemToPurchase && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl p-5 sm:p-6 border border-slate-200 space-y-4 my-auto">
            <div className="flex justify-between items-center">
              <div>
                <h4 className="font-black text-sm text-slate-900">{itemToPurchase.title}</h4>
                <p className="text-[11px] text-slate-500">Paiement sécurisé Mobile Money Gabon</p>
              </div>
              <button
                onClick={() => {
                  if (isWaitingPayment) return;
                  setItemToPurchase(null);
                }}
                disabled={isWaitingPayment}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 disabled:opacity-30 cursor-pointer"
                title={isWaitingPayment ? "Paiement en cours... Ne fermez pas la fenêtre" : "Fermer"}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <CouponCodeBox
              appliedCode={dashCouponCode}
              onApplyCode={async (code) => {
                setDashCouponCode(code);
                setDashCouponError(null);
                setDashQuoteLoading(true);
                try {
                  const q = await previewQuote({
                    productId: itemToPurchase.type === 'SUBSCRIPTION' ? `SUB_${itemToPurchase.tier}` : itemToPurchase.packType,
                    metadata: {
                      type: itemToPurchase.type,
                      tier: itemToPurchase.tier,
                      packType: itemToPurchase.packType,
                      boostCount: itemToPurchase.boostCount,
                      couponCode: code,
                    },
                  });
                  setDashQuote(q);
                } catch (err: any) {
                  setDashCouponError(err?.message || 'Code promo invalide.');
                  setDashQuote(null);
                } finally {
                  setDashQuoteLoading(false);
                }
              }}
              onClearCode={() => {
                setDashCouponCode('');
                setDashCouponError(null);
                setDashQuote(null);
              }}
              appliedPromo={dashQuote?.appliedPromo}
              loading={dashQuoteLoading}
              error={dashCouponError}
            />

            <MobilePaymentSimulator
              productId={itemToPurchase.type === 'SUBSCRIPTION' ? `SUB_${itemToPurchase.tier}` : itemToPurchase.packType}
              metadata={{
                type: itemToPurchase.type,
                tier: itemToPurchase.tier,
                packType: itemToPurchase.packType,
                boostCount: itemToPurchase.boostCount,
                ...(dashCouponCode && !dashCouponError ? { couponCode: dashCouponCode } : {}),
              }}
              amount={dashQuote?.amount ?? itemToPurchase.price}
              itemDescription={itemToPurchase.title}
              onSuccess={(info) => {
                setIsWaitingPayment(false);
                setDashCouponCode('');
                setDashCouponError(null);
                setDashQuote(null);
                handlePurchaseSuccess(info);
              }}
              onCancel={() => {
                setIsWaitingPayment(false);
                setDashCouponCode('');
                setDashCouponError(null);
                setDashQuote(null);
                setItemToPurchase(null);
              }}
              onPaymentPendingChange={setIsWaitingPayment}
              initialPhone=""
            />
          </div>
        </div>
      )}

      {/* P10 : Regularize PENDING_PAYMENT Ad Modal */}
      {adToRegularize && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl p-5 sm:p-6 border border-slate-200 space-y-4 my-auto">
            <div className="flex justify-between items-center">
              <h4 className="font-black text-sm text-slate-900 uppercase">
                Régulariser le paiement
              </h4>
              <button
                onClick={() => !isWaitingPayment && setAdToRegularize(null)}
                disabled={isWaitingPayment}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 disabled:opacity-30 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <MobilePaymentSimulator
              productId="AD_PUBLISH"
              metadata={{
                adId: adToRegularize.id,
                durationDays: adToRegularize.durationDays || 30,
                photoCount: adToRegularize.images?.length || 0,
                hasVideo: Boolean(adToRegularize.videoUrl),
                withBoost: Boolean(adToRegularize.boostRequested),
                requiresSubscription: false,
              }}
              amount={
                regularizeQuote?.amount ??
                (calculateBill(
                  adToRegularize.durationDays || 30,
                  adToRegularize.images?.length || 0,
                  Boolean(adToRegularize.videoUrl),
                  effectiveTier
                ).total + (adToRegularize.boostRequested ? 5000 : 0))
              }
              itemDescription={`Régularisation : ${adToRegularize.title}`}
              onSuccess={async (info) => {
                setIsWaitingPayment(false);
                try {
                  await attachAdPayment({
                    adId: adToRegularize.id,
                    paymentReference: info.transactionRef,
                  });
                  setAdToRegularize(null);
                  showAlert(
                    "Paiement confirmé ! Votre annonce a été transmise à l'équipe de modération.",
                    'success',
                    'Paiement régularisé'
                  );
                } catch (err: any) {
                  showAlert(
                    'Erreur lors du rattachement du paiement : ' + (err?.message || 'Réessayez.'),
                    'error'
                  );
                }
              }}
              onCancel={() => {
                setIsWaitingPayment(false);
                setAdToRegularize(null);
              }}
              onPaymentPendingChange={setIsWaitingPayment}
              initialPhone=""
            />
          </div>
        </div>
      )}

      {/* Reactivate Paused Ad Modal */}
      <ReactivateAdModal
        ad={adToReactivate}
        onClose={() => setAdToReactivate(null)}
        onReactivateSuccess={() => {
          setAdToReactivate(null);
          showAlert(
            "Votre annonce a été réactivée avec succès et remise en ligne pour sa durée restante.",
            'success',
            'Annonce réactivée'
          );
        }}
      />

      {/* Identity Verification Upload Modal */}
      <KycUploadModal
        isOpen={isKycModalOpen}
        onClose={() => setIsKycModalOpen(false)}
        currentUser={currentUser}
      />

      {/* Document Lightbox Preview Modal */}
      {previewDocModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="relative max-w-2xl w-full bg-white rounded-3xl overflow-hidden shadow-2xl p-5 border border-slate-200">
            <div className="flex justify-between items-center mb-3">
              <div>
                <h4 className="font-black text-sm text-slate-900">Pièce d'identité enregistrée</h4>
                <p className="text-[11px] text-slate-500">Document transmis pour vérification anti-fraude</p>
              </div>
              <button
                onClick={() => setPreviewDocModal(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-auto rounded-2xl border border-slate-200 bg-slate-950/5 flex items-center justify-center p-2">
              <img src={previewDocModal} alt="Pièce d'identité" className="max-w-full max-h-[65vh] object-contain rounded-xl" />
            </div>
          </div>
        </div>
      )}
      {/* Downgrade Warning Confirmation Modal (Point 5) */}
      {downgradeConfirmationTier && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-black text-slate-900">
                Mise en garde : Rétrograder vers le forfait {downgradeConfirmationTier.name}
              </h3>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                Vous bénéficiez actuellement du forfait supérieur <strong>{effectiveTier}</strong> ({TIER_QUOTAS[effectiveTier]} annonces max).
              </p>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-xs text-amber-950 space-y-2">
              <p className="font-bold flex items-center gap-1.5 text-amber-900">
                <span>⚠️ Conséquences de la rétrogradation :</span>
              </p>
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-amber-900">
                <li>Votre quota simultané passera de <strong>{TIER_QUOTAS[effectiveTier]}</strong> à <strong>{TIER_QUOTAS[downgradeConfirmationTier.tier]} annonces</strong>.</li>
                <li>Les éventuelles annonces actives dépassant {TIER_QUOTAS[downgradeConfirmationTier.tier]} seront automatiquement suspendues.</li>
                <li><strong>Aucun frais supplémentaire</strong> ne vous sera facturé pour ce changement.</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDowngrading}
                onClick={() => setDowngradeConfirmationTier(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={isDowngrading}
                onClick={() => handleConfirmDowngrade(downgradeConfirmationTier)}
                className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
              >
                {isDowngrading ? 'Mise à jour...' : 'Confirmer la rétrogradation (Gratuit)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subscription Upgrade Celebration Modal */}
      <SubscriptionUpgradeModal
        isOpen={Boolean(upgradedTierModal)}
        tier={upgradedTierModal || 'PRO'}
        onClose={() => setUpgradedTierModal(null)}
        onGoToPublish={() => {
          setUpgradedTierModal(null);
          handleSafeOpenPublish();
        }}
      />

      {/* User Preferences Editor Modal */}
      <UserPreferencesModal
        isOpen={isPreferencesModalOpen}
        initialPreferences={
          currentUser.preferences
            ? {
                preferredCategories: (currentUser.preferences.preferredCategories || []) as any,
                preferredProvinces: currentUser.preferences.preferredProvinces || [],
                configuredAt: currentUser.preferences.configuredAt,
              }
            : null
        }
        onClose={() => setIsPreferencesModalOpen(false)}
        onSavePreferences={async (prefs) => {
          try {
            await updateDoc(doc(db, 'users', currentUser.id), {
              preferences: { ...prefs, skipped: false },
            });
            setInMemorySelectedPreferences(prefs);
            showAlert("Vos préférences d'annonces ont été mises à jour.", 'success');
          } catch {
            showAlert("Impossible d'enregistrer vos préférences pour le moment. Veuillez réessayer.", 'error');
          }
        }}
      />

      {/* App Alert / Confirmation Modal (Point 1) */}
      <AppAlertModal
        config={alertModalConfig}
        onClose={() => setAlertModalConfig(null)}
      />
    </div>
  );
};
