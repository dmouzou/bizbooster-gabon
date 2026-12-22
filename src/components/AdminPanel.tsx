import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Eye,
  DollarSign,
  Smartphone,
  MessageSquare,
  MapPin,
  Calendar,
  ExternalLink,
  Users,
  Search,
  Check,
  X,
  Trash2,
  BarChart3,
  Server,
  LogOut,
  FileCheck,
  ShieldAlert,
  Star,
  FileText,
  BadgeAlert,
  ChevronRight,
  ChevronDown,
  Filter,
  Crown,
  Sparkles,
  FlaskConical,
  Database,
  HardDrive,
  Send,
  DownloadCloud,
  Layers,
  Coins,
  TrendingUp,
  RefreshCw,
  Lock,
  EyeOff,
  Save,
  Loader2,
  Ban,
  Globe,
  Tag,
  Activity,
  Building2,
  Bell,
} from 'lucide-react';
import { signOut, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { doc, setDoc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../services/firebase';
import { Ad, AdReport, ActivityJournalEntry, AdminNotificationItem, MainCategory, ModerationLog, PromotionItem, SubscriptionTier, UserProfile, isUserAdmin, isUserSuperAdmin } from '../types';
import { formatFCFA, formatAdPrice, formatRemainingTime, getAdTransactionBadge, isBuildingSectorJobAd } from '../utils/formatters';
import { getAdCoverImage } from '../utils/adIllustrations';
import { isTestAd, MODERATION_PRESET_REASONS, KYC_PRESET_REASONS, TIER_WEIGHTS, isPriorityTier, adBelongsToUser, isValidStorageUrl } from '../utils/ads';
import { isValidPrivateDocumentRef, resolveSignedDocumentUrl, sanitizeHttpsUrl } from '../utils/privateDocs';
import { resolveComingSoonFlag } from '../utils/comingSoon';
import { detectCountryFromPhone, toSyntheticEmail } from '../utils/phone';
import {
  getFirebaseQuotaComparison,
  DEFAULT_QUOTA_COMPARISON,
  getTodayString,
  trackDownloadRequest,
  resetSmsCounters,
  resetDownloadCounters,
  fetchExactStorageMetrics,
  type ExactStorageMetrics,
} from '../services/platformMetrics';
import { RealTimeAnalytics } from './RealTimeAnalytics';
import { LogoutConfirmModal } from './LogoutConfirmModal';
import { AppAlertModal, AlertModalConfig } from './AppAlertModal';
import { InfobipAdminPanel } from './InfobipAdminPanel';
import { PromotionsAdminPanel } from './PromotionsAdminPanel';
import { ActivityJournalPanel } from './ActivityJournalPanel';
import { BizboosterLogo } from './BizboosterLogo';
import { withGlobalLoading } from '../utils/loadingManager';

interface AdminPanelProps {
  currentUser?: UserProfile | null;
  ads: Ad[];
  users?: UserProfile[];
  reports?: AdReport[];
  payments?: any[];
  moderationLogs?: ModerationLog[];
  activityLogs?: ActivityJournalEntry[];
  promotions?: PromotionItem[];
  adminNotifications?: AdminNotificationItem[];
  onApproveAd: (adId: string) => Promise<void> | void;
  onRejectAd: (adId: string, reason: string) => Promise<void> | void;
  onSuspendAd?: (adId: string, reason: string) => Promise<void> | void;
  onRequestAdChanges?: (adId: string, reason: string) => Promise<void> | void;
  onHideAd?: (adId: string, reason: string) => Promise<void> | void;
  onRestoreAd?: (adId: string, targetStatus?: 'PENDING_REVIEW' | 'ACTIVE') => Promise<void> | void;
  onRejectExtension?: (adId: string, reason: string) => Promise<void> | void;
  onDeleteAd: (adId: string) => Promise<void> | void;
  onSelectAdDetail: (ad: Ad) => void;
  onSwitchToFrontend: () => void;
  onToggleExemption?: (userId: string, isExempt: boolean) => Promise<void> | void;
  onApproveKyc?: (userId: string) => Promise<void> | void;
  onRejectKyc?: (userId: string, reason: string) => Promise<void> | void;
  onApproveEmployer?: (userId: string, proofExpiresAt?: string | null) => Promise<void> | void;
  onRejectEmployer?: (userId: string, reason: string) => Promise<void> | void;
  onMarkAdminNotificationRead?: (notifId: string) => Promise<void> | void;
  onMarkAllAdminNotificationsRead?: () => Promise<void> | void;
  onLogKycView?: (userId: string) => Promise<void> | void;
  onUpdateUserSubscription?: (userId: string, tier: SubscriptionTier) => Promise<void> | void;
  onUpdateUserBoosters?: (userId: string, count: number) => Promise<void> | void;
  onUpdateUserRole?: (userId: string, role: 'USER' | 'ADMIN' | 'SUPER_ADMIN') => Promise<void> | void;
  onResolveReport?: (reportId: string, notes?: string) => Promise<void> | void;
  onDismissReport?: (reportId: string, notes?: string) => Promise<void> | void;
  onAssignReport?: (reportId: string, assigneeName?: string) => Promise<void> | void;
  onEscalateReport?: (reportId: string, note?: string) => Promise<void> | void;
  onReopenReport?: (reportId: string) => Promise<void> | void;
  onDeleteReportedAd?: (adId: string, reportId: string) => Promise<void> | void;
  onBanUser?: (userId: string, reason?: string) => Promise<void> | void;
  onUnbanUser?: (userId: string, reason?: string) => Promise<void> | void;
  onRefundPayment?: (paymentId: string, reason: string, restoreCoupon: boolean) => Promise<void> | void;
  onResolveNeedsReviewPayment?: (paymentId: string, resolution: 'SUCCESS' | 'FAILED', note: string) => Promise<void> | void;
  onDeleteUserAccount?: (userId: string, reason?: string) => Promise<void> | void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  currentUser,
  ads,
  users = [],
  reports = [],
  payments = [],
  moderationLogs = [],
  activityLogs = [],
  promotions = [],
  adminNotifications = [],
  onApproveAd,
  onRejectAd,
  onSuspendAd,
  onRequestAdChanges,
  onHideAd,
  onRestoreAd,
  onRejectExtension,
  onDeleteAd,
  onSelectAdDetail,
  onSwitchToFrontend,
  onToggleExemption,
  onApproveKyc,
  onRejectKyc,
  onApproveEmployer,
  onRejectEmployer,
  onMarkAdminNotificationRead,
  onMarkAllAdminNotificationsRead,
  onLogKycView,
  onUpdateUserSubscription,
  onUpdateUserBoosters,
  onUpdateUserRole,
  onResolveReport,
  onDismissReport,
  onAssignReport,
  onEscalateReport,
  onReopenReport,
  onDeleteReportedAd,
  onBanUser,
  onUnbanUser,
  onRefundPayment,
  onResolveNeedsReviewPayment,
  onDeleteUserAccount,
}) => {
  const isSuper = isUserSuperAdmin(currentUser);

  // Point 3: SUPER ADMIN one-click option to show or hide all test ads (defaults to false / OFF)
  const [showTestAds, setShowTestAds] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('bizbooster_show_test_ads');
      if (saved !== null) return saved === 'true';
    } catch {}
    return false;
  });

  // Mode « Bientôt en ligne » (Coming Soon) contrôlé par le Super Admin (défaut ON / true)
  const [comingSoonMode, setComingSoonMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('bizbooster_coming_soon');
      if (saved !== null) return saved === 'true';
    } catch {}
    return true;
  });
  const [isTogglingComingSoon, setIsTogglingComingSoon] = useState(false);

  // Source unique de vérité : settings/public_config (le même document que lit le site public).
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'public_config'),
      (snap) => {
        const data = snap.exists() ? snap.data() : undefined;
        const testAdsVal = data?.showTestAds === true;
        const comingSoonVal = resolveComingSoonFlag(data);
        setShowTestAds(testAdsVal);
        setComingSoonMode(comingSoonVal);
        try {
          localStorage.setItem('bizbooster_show_test_ads', String(testAdsVal));
          localStorage.setItem('bizbooster_coming_soon', String(comingSoonVal));
        } catch {}
      },
      (err) => console.warn('AdminPanel public_config listener error:', err)
    );
    return () => unsub();
  }, []);

  // S-13 : Suppression de la synchronisation de registeredUserIds dans system_config (évite fuite, conflit et limite de 1 MiB)
  // B-04 : Détection de test unifiée et sécurisée via isTestAd (drapeau ad.isTest)
  const testAdsCount = useMemo(
    () => ads.filter(isTestAd).length,
    [ads]
  );
  const [alertModalConfig, setAlertModalConfig] = useState<AlertModalConfig | null>(null);

  const showAlert = (message: string, type: 'success' | 'error' | 'info' = 'info', title?: string) => {
    setAlertModalConfig({
      isOpen: true,
      type: type || 'info',
      title: title || (type === 'error' ? 'Erreur' : 'Information'),
      message,
    });
  };

  const handleToggleTestAds = async () => {
    if (!isSuper) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Action non autorisée',
        message: 'Seul un Super Admin peut modifier la visibilité des annonces de test.',
      });
      return;
    }
    const nextVal = !showTestAds;
    try {
      // Un seul document écrit : plus de copie dans system_config qui pourrait se désynchroniser.
      await setDoc(
        doc(db, 'settings', 'public_config'),
        { showTestAds: nextVal, updatedAt: new Date().toISOString() },
        { merge: true }
      );

      setShowTestAds(nextVal);
      httpsCallable(functions, 'logAdminAction')({
        action: 'PUBLIC_CONFIG_UPDATED',
        summary: `Affichage des annonces de test ${nextVal ? 'activé' : 'désactivé'}`,
        targetId: 'public_config',
        targetLabel: 'Annonces de test',
        metadata: { field: 'showTestAds', value: nextVal },
        sensitive: false,
      }).catch(() => {});
      try {
        localStorage.setItem('bizbooster_show_test_ads', String(nextVal));
        window.dispatchEvent(new CustomEvent('bizbooster_test_ads_toggled', { detail: { showTestAds: nextVal } }));
      } catch (storageErr) {
        // ignore storage errors
      }
    } catch (e: any) {
      console.error('Could not persist test ads toggle to Firestore:', e);
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: "Erreur de configuration",
        message: e?.message || "Impossible d'enregistrer la modification.",
      });
    }
  };

  const [comingSoonPasswordModal, setComingSoonPasswordModal] = useState<{
    isOpen: boolean;
    targetVal: boolean;
    password: string;
    loading: boolean;
    error: string | null;
  }>({ isOpen: false, targetVal: false, password: '', loading: false, error: null });

  const handleToggleComingSoon = () => {
    if (!isSuper) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Action non autorisée',
        message: 'Seul un Super Admin peut activer ou désactiver la page « Bientôt en ligne ».',
      });
      return;
    }
    if (isTogglingComingSoon || comingSoonPasswordModal.loading) return;
    setComingSoonPasswordModal({
      isOpen: true,
      targetVal: !comingSoonMode,
      password: '',
      loading: false,
      error: null,
    });
  };

  const handleConfirmToggleComingSoon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuper || !auth.currentUser || comingSoonPasswordModal.loading) return;
    if (!comingSoonPasswordModal.password) {
      setComingSoonPasswordModal((prev) => ({
        ...prev,
        error: 'Veuillez saisir votre mot de passe Super Administrateur.',
      }));
      return;
    }

    const nextVal = comingSoonPasswordModal.targetVal;
    setComingSoonPasswordModal((prev) => ({ ...prev, loading: true, error: null }));
    setIsTogglingComingSoon(true);
    try {
      const rawPhone = currentUser?.phoneNumber || currentUser?.contactPhone || '';
      const email =
        auth.currentUser.email ||
        (rawPhone ? toSyntheticEmail(rawPhone, detectCountryFromPhone(rawPhone) || 'GA') : '');
      if (!email) {
        setComingSoonPasswordModal((prev) => ({
          ...prev,
          loading: false,
          error: 'Identifiant email introuvable pour vérifier le mot de passe.',
        }));
        return;
      }

      const cred = EmailAuthProvider.credential(email, comingSoonPasswordModal.password);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await auth.currentUser.getIdToken(true);

      await setDoc(
        doc(db, 'settings', 'public_config'),
        { comingSoon: nextVal, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      setComingSoonMode(nextVal);
      httpsCallable(functions, 'logAdminAction')({
        action: 'PUBLIC_CONFIG_UPDATED',
        summary: `Mode « Bientôt en ligne » ${nextVal ? 'activé' : 'désactivé'}`,
        targetId: 'public_config',
        targetLabel: 'Mode Bientôt en ligne',
        metadata: { field: 'comingSoon', value: nextVal },
        sensitive: true,
      }).catch(() => {});
      try {
        localStorage.setItem('bizbooster_coming_soon', String(nextVal));
        window.dispatchEvent(new CustomEvent('bizbooster_coming_soon_toggled', { detail: { comingSoon: nextVal } }));
      } catch {
        // ignore storage errors
      }
      setComingSoonPasswordModal({
        isOpen: false,
        targetVal: nextVal,
        password: '',
        loading: false,
        error: null,
      });
      showAlert(
        nextVal
          ? 'Le mode « Bientôt en ligne » est maintenant ACTIVÉ. Le site public affiche la page d’attente à tous les visiteurs.'
          : 'Le mode « Bientôt en ligne » est DÉSACTIVÉ. Le site public est de nouveau accessible.',
        'success',
        nextVal ? 'Site public fermé au public' : 'Site public en ligne'
      );
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setComingSoonPasswordModal((prev) => ({
          ...prev,
          loading: false,
          error: 'Mot de passe Super Administrateur incorrect.',
        }));
      } else if (code === 'auth/too-many-requests') {
        setComingSoonPasswordModal((prev) => ({
          ...prev,
          loading: false,
          error: 'Trop de tentatives. Patientez quelques minutes avant de réessayer.',
        }));
      } else {
        console.error('Could not persist comingSoon toggle to Firestore:', err);
        setComingSoonPasswordModal((prev) => ({
          ...prev,
          loading: false,
          error: err?.message || "Impossible d'enregistrer le statut « Bientôt en ligne ».",
        }));
      }
    } finally {
      setIsTogglingComingSoon(false);
    }
  };

  // Active Admin Tab
  const [activeTab, setActiveTab] = useState<
    'MODERATION' | 'OBSERVATOIRE' | 'ADVERTISERS' | 'REPORTS' | 'SCALABILITY' | 'PAYMENTS' | 'INFOBIP' | 'PROMOTIONS' | 'JOURNAL'
  >('MODERATION');

  // Modale de suppression complète de compte par Super Admin (mot de passe requis)
  const [deleteAccountModal, setDeleteAccountModal] = useState<{
    user: UserProfile | null;
    password: string;
    reason: string;
    loading: boolean;
    error: string | null;
  }>({ user: null, password: '', reason: '', loading: false, error: null });

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = deleteAccountModal.user;
    if (!target || !onDeleteUserAccount || !auth.currentUser || !currentUser) return;
    if (!deleteAccountModal.password) {
      setDeleteAccountModal((prev) => ({
        ...prev,
        error: 'Veuillez saisir votre mot de passe Super Administrateur.',
      }));
      return;
    }

    setDeleteAccountModal((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const rawPhone = currentUser.phoneNumber || currentUser.contactPhone || '';
      const email =
        auth.currentUser.email ||
        (rawPhone ? toSyntheticEmail(rawPhone, detectCountryFromPhone(rawPhone) || 'GA') : '');
      if (!email) {
        setDeleteAccountModal((prev) => ({
          ...prev,
          loading: false,
          error: 'Identifiant email introuvable pour vérifier le mot de passe.',
        }));
        return;
      }
      const cred = EmailAuthProvider.credential(email, deleteAccountModal.password);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await auth.currentUser.getIdToken(true);
      await onDeleteUserAccount(target.id, deleteAccountModal.reason.trim() || undefined);
      setDeleteAccountModal({ user: null, password: '', reason: '', loading: false, error: null });
    } catch (err: any) {
      const msg =
        err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential'
          ? 'Mot de passe Super Administrateur incorrect.'
          : err?.message || 'Échec de la suppression du compte.';
      setDeleteAccountModal((prev) => ({
        ...prev,
        loading: false,
        error: msg,
      }));
    }
  };

  // Métriques temps réel de scalabilité et comparaison quota Firebase
  const [metricsTick, setMetricsTick] = useState(0);
  const [liveScalabilityMetrics, setLiveScalabilityMetrics] = useState<{
    smsSentToday?: number;
    smsSentAllTime?: number;
    totalDownloadRequests?: number;
    totalDownloadBandwidthBytes?: number;
    totalDownloadRequestsAllTime?: number;
    totalDownloadBandwidthBytesAllTime?: number;
  }>({});
  const [exactStorageMetrics, setExactStorageMetrics] = useState<ExactStorageMetrics | null>(null);
  const [exactStorageLoading, setExactStorageLoading] = useState(false);
  const [exactStorageError, setExactStorageError] = useState<string | null>(null);

  // Configuration Passerelle de Paiement (myPvit par défaut + SingPay en repli)
  const [defaultGateway, setDefaultGateway] = useState<'mypvit' | 'singpay'>('mypvit');
  const [isSavingDefaultGateway, setIsSavingDefaultGateway] = useState(false);
  const [showSingPayLegacy, setShowSingPayLegacy] = useState(false);

  const [mypvitConfig, setMypvitConfig] = useState<{
    operationAccountCode: string;
    operationAccountCodeAirtel: string;
    operationAccountCodeMoov: string;
    operationAccountCodeVisa: string;
    codeUrlPayment: string;
    codeUrlStatus: string;
    codeUrlSecret: string;
    codeUrlLink: string;
    callbackUrlCode: string;
    successRedirectionUrlCode: string;
    failedRedirectionUrlCode: string;
    secretPassword: string;
    secretPasswordAirtel: string;
    secretPasswordMoov: string;
    secretPasswordVisa: string;
    secretKey: string;
    hasSecretPassword: boolean;
    hasSecretPasswordAirtel: boolean;
    hasSecretPasswordMoov: boolean;
    hasSecretPasswordVisa: boolean;
    hasSecretKey: boolean;
    hasWebhookSecret: boolean;
    isConfigured: boolean;
    operatorAvailability?: {
      AIRTEL_MONEY: boolean;
      MOOV_MONEY: boolean;
      VISA_MASTERCARD: boolean;
    };
    isLive: boolean;
    updatedAt?: string | null;
    updatedBy?: string | null;
    version?: number;
    webhookUrl?: string;
  }>({
    operationAccountCode: '',
    operationAccountCodeAirtel: '',
    operationAccountCodeMoov: '',
    operationAccountCodeVisa: '',
    codeUrlPayment: '',
    codeUrlStatus: '',
    codeUrlSecret: '',
    codeUrlLink: '',
    callbackUrlCode: '',
    successRedirectionUrlCode: '',
    failedRedirectionUrlCode: '',
    secretPassword: '',
    secretPasswordAirtel: '',
    secretPasswordMoov: '',
    secretPasswordVisa: '',
    secretKey: '',
    hasSecretPassword: false,
    hasSecretPasswordAirtel: false,
    hasSecretPasswordMoov: false,
    hasSecretPasswordVisa: false,
    hasSecretKey: false,
    hasWebhookSecret: false,
    isConfigured: false,
    isLive: false,
  });

  const [isSavingMypvit, setIsSavingMypvit] = useState(false);
  const [mypvitSaveSuccess, setMypvitSaveSuccess] = useState(false);
  const [showMypvitPassword, setShowMypvitPassword] = useState(false);
  const [showMypvitSecretKey, setShowMypvitSecretKey] = useState(false);
  const [showMypvitOperatorPasswords, setShowMypvitOperatorPasswords] = useState(false);
  const [rotatedMypvitWebhookUrl, setRotatedMypvitWebhookUrl] = useState<string | null>(null);
  const [isRotatingMypvitSecret, setIsRotatingMypvitSecret] = useState(false);
  const [copiedMypvitWebhook, setCopiedMypvitWebhook] = useState(false);

  // Tests Sandbox myPvit (Validation Passage en Production : 2 succès + 2 échecs)
  const [sandboxOperator, setSandboxOperator] = useState<'AIRTEL_MONEY' | 'MOOV_MONEY' | 'VISA_MASTERCARD'>('AIRTEL_MONEY');
  const [sandboxPhone, setSandboxPhone] = useState('');
  const [sandboxRunning, setSandboxRunning] = useState<'SUCCESS' | 'FAILED' | null>(null);
  const [sandboxCheckingRef, setSandboxCheckingRef] = useState<string | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [sandboxLocalTests, setSandboxLocalTests] = useState<Array<{
    reference: string;
    transactionId?: string;
    amount: number;
    operator: string;
    expectedScenario: 'SUCCESS' | 'FAILED';
    status: string;
    message?: string;
    createdAt: string;
  }>>([]);
  const sandboxUnsubsRef = useRef<Record<string, () => void>>({});

  useEffect(() => {
    return () => {
      Object.values(sandboxUnsubsRef.current).forEach((unsub) => {
        try { unsub(); } catch {}
      });
      sandboxUnsubsRef.current = {};
    };
  }, []);

  const mergedSandboxTests = useMemo(() => {
    const byRef = new Map<string, {
      reference: string;
      transactionId?: string;
      amount: number;
      operator: string;
      expectedScenario: 'SUCCESS' | 'FAILED';
      status: string;
      message?: string;
      createdAt: string;
    }>();

    payments
      .filter((p) => p?.isSandboxTest === true || p?.productId === 'SANDBOX_TEST')
      .forEach((p) => {
        const ref = String(p.reference || p.id || '');
        if (!ref) return;
        byRef.set(ref, {
          reference: ref,
          transactionId: p.mypvitTransactionId || '',
          amount: Number(p.amount) || 0,
          operator: String(p.operator || 'AIRTEL_MONEY'),
          expectedScenario: p.expectedScenario === 'FAILED' || Number(p.amount) > 1000 ? 'FAILED' : 'SUCCESS',
          status: String(p.status || 'PENDING'),
          message: p.errorReason || p.providerStatus || '',
          createdAt: String(p.createdAt || ''),
        });
      });

    sandboxLocalTests.forEach((t) => {
      const existing = byRef.get(t.reference);
      if (!existing) {
        byRef.set(t.reference, t);
      } else {
        byRef.set(t.reference, {
          ...t,
          ...existing,
          transactionId: existing.transactionId || t.transactionId,
          message: existing.message || t.message,
        });
      }
    });

    return Array.from(byRef.values()).sort((a, b) =>
      String(b.createdAt).localeCompare(String(a.createdAt))
    );
  }, [payments, sandboxLocalTests]);

  const sandboxSuccessCount = mergedSandboxTests.filter((t) => t.status === 'SUCCESS').length;
  const sandboxFailedCount = mergedSandboxTests.filter(
    (t) => t.status === 'FAILED' && Boolean(t.transactionId)
  ).length;

  const handleRunSandboxTest = async (scenario: 'SUCCESS' | 'FAILED') => {
    if (!isSuper || sandboxRunning) return;
    if (mypvitConfig.isLive) {
      setSandboxError("Test Sandbox désactivé : la passerelle myPvit est en mode Production (isLive=ON).");
      return;
    }
    setSandboxError(null);
    const digits = sandboxPhone.replace(/\D/g, '');
    if (sandboxOperator !== 'VISA_MASTERCARD' && digits.length < 8) {
      setSandboxError('Saisissez un numéro de téléphone gabonais valide à 8 chiffres (ex: 74000000 ou 62000000).');
      return;
    }

    setSandboxRunning(scenario);
    try {
      const runTest = httpsCallable<any, any>(functions, 'testMyPvitSandboxPayment');
      const amount = scenario === 'SUCCESS' ? 500 : 1500;
      const res = await runTest({
        scenario,
        operator: sandboxOperator,
        phoneNumber: sandboxOperator === 'VISA_MASTERCARD' ? undefined : sandboxPhone,
        amount,
      });
      const data = res.data || {};
      const safeCheckoutUrl = sanitizeHttpsUrl(data.checkoutUrl);
      if (safeCheckoutUrl) {
        try {
          window.open(safeCheckoutUrl, '_blank', 'noopener,noreferrer');
        } catch {
          // Ignore popup blocker
        }
      }
      const ref = String(data.reference || '');
      if (ref) {
        setSandboxLocalTests((prev) => [
          {
            reference: ref,
            transactionId: data.transactionId || '',
            amount: Number(data.amount) || amount,
            operator: data.operator || sandboxOperator,
            expectedScenario: scenario,
            status: data.status || 'PENDING',
            message: data.message || '',
            createdAt: new Date().toISOString(),
          },
          ...prev.filter((item) => item.reference !== ref),
        ]);

        if (!sandboxUnsubsRef.current[ref]) {
          sandboxUnsubsRef.current[ref] = onSnapshot(
            doc(db, 'payments', ref),
            (snap) => {
              if (!snap.exists()) return;
              const d = snap.data() || {};
              setSandboxLocalTests((prev) =>
                prev.map((item) =>
                  item.reference === ref
                    ? {
                        ...item,
                        status: String(d.status || item.status),
                        transactionId: d.mypvitTransactionId || item.transactionId,
                        message: d.errorReason || d.providerStatus || item.message,
                      }
                    : item
                )
              );
            },
            (err) => {
              console.warn('Sandbox payment listener error:', err?.message);
              setSandboxError("Impossible de suivre le statut temps réel du paiement sandbox.");
            }
          );
        }
      }
    } catch (err: any) {
      setSandboxError(err?.message || 'Erreur lors du lancement du test Sandbox myPvit.');
    } finally {
      setSandboxRunning(null);
    }
  };

  const handleCheckSandboxStatus = async (reference: string) => {
    if (!isSuper || sandboxCheckingRef) return;
    setSandboxCheckingRef(reference);
    try {
      const checkFn = httpsCallable<{ reference: string }, any>(functions, 'checkPaymentStatus');
      const res = await checkFn({ reference });
      const d = res.data || {};
      setSandboxLocalTests((prev) =>
        prev.map((item) =>
          item.reference === reference
            ? {
                ...item,
                status: String(d.status || item.status),
                transactionId: d.transactionId || item.transactionId,
                message: d.failureReason || d.message || d.providerStatus || item.message,
              }
            : item
        )
      );
    } catch (err: any) {
      setSandboxError(err?.message || 'Erreur lors de la vérification du statut Sandbox.');
    } finally {
      setSandboxCheckingRef(null);
    }
  };

  const [gatewayConfig, setGatewayConfig] = useState<{
    clientId: string;
    clientSecret: string;
    hasClientSecret: boolean;
    hasWebhookSecret: boolean;
    walletId: string;
    disbursementId: string;
    hasDisbursementId: boolean;
    isLive: boolean;
    updatedAt?: string | null;
    updatedBy?: string | null;
    version?: number;
    webhookUrl?: string;
  }>({
    clientId: '',
    clientSecret: '',
    hasClientSecret: false,
    hasWebhookSecret: false,
    walletId: '',
    disbursementId: '',
    hasDisbursementId: false,
    isLive: false,
  });

  const [initialDisbursementId, setInitialDisbursementId] = useState<string>('');

  const [disbursementConfirmModal, setDisbursementConfirmModal] = useState<{
    isOpen: boolean;
    oldDisbursementId: string;
    newDisbursementId: string;
    confirmInput: string;
  }>({
    isOpen: false,
    oldDisbursementId: '',
    newDisbursementId: '',
    confirmInput: '',
  });

  const [reauthModal, setReauthModal] = useState<{
    isOpen: boolean;
    password: string;
    error: string | null;
    loading: boolean;
    pendingPayload?: {
      rotateWebhookSecret?: boolean;
      rotateMypvitWebhookSecret?: boolean;
      target?: 'mypvit' | 'singpay' | 'gateway';
      nextDefaultGateway?: 'mypvit' | 'singpay';
    } | null;
  }>({
    isOpen: false,
    password: '',
    error: null,
    loading: false,
    pendingPayload: null,
  });

  const [rotatedWebhookUrl, setRotatedWebhookUrl] = useState<string | null>(null);
  const [isRotatingSecret, setIsRotatingSecret] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [isSavingGateway, setIsSavingGateway] = useState(false);
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [gatewaySaveSuccess, setGatewaySaveSuccess] = useState(false);

  const loadGatewayConfig = useCallback(async () => {
    if (!isSuper) return;
    try {
      const getCfg = httpsCallable<void, any>(functions, 'getGatewayConfig');
      const res = await getCfg();
      const data = res.data || {};
      const activeGw: 'mypvit' | 'singpay' =
        data.defaultGateway === 'singpay' ? 'singpay' : 'mypvit';
      setDefaultGateway(activeGw);
      if (activeGw === 'singpay') {
        setShowSingPayLegacy(true);
      }

      if (data.mypvit) {
        const mp = data.mypvit;
        setMypvitConfig((prev) => ({
          ...prev,
          operationAccountCode: mp.operationAccountCode || '',
          operationAccountCodeAirtel: mp.operationAccountCodeAirtel || '',
          operationAccountCodeMoov: mp.operationAccountCodeMoov || '',
          operationAccountCodeVisa: mp.operationAccountCodeVisa || '',
          codeUrlPayment: mp.codeUrlPayment || '',
          codeUrlStatus: mp.codeUrlStatus || '',
          codeUrlSecret: mp.codeUrlSecret || '',
          codeUrlLink: mp.codeUrlLink || '',
          callbackUrlCode: mp.callbackUrlCode || '',
          successRedirectionUrlCode: mp.successRedirectionUrlCode || '',
          failedRedirectionUrlCode: mp.failedRedirectionUrlCode || '',
          secretPassword: '',
          secretPasswordAirtel: '',
          secretPasswordMoov: '',
          secretPasswordVisa: '',
          secretKey: '',
          hasSecretPassword: Boolean(mp.hasSecretPassword),
          hasSecretPasswordAirtel: Boolean(mp.hasSecretPasswordAirtel),
          hasSecretPasswordMoov: Boolean(mp.hasSecretPasswordMoov),
          hasSecretPasswordVisa: Boolean(mp.hasSecretPasswordVisa),
          hasSecretKey: Boolean(mp.hasSecretKey),
          hasWebhookSecret: Boolean(mp.hasWebhookSecret),
          isConfigured: Boolean(mp.isConfigured),
          operatorAvailability: mp.operatorAvailability || undefined,
          isLive: mp.isLive === true,
          updatedAt: mp.updatedAt || null,
          updatedBy: mp.updatedBy || null,
          version: mp.version || 1,
          webhookUrl: mp.webhookUrl || '',
        }));
      }

      setGatewayConfig((prev) => ({
        ...prev,
        clientId: data.clientId || '',
        clientSecret: '',
        hasClientSecret: Boolean(data.hasClientSecret),
        hasWebhookSecret: Boolean(data.hasWebhookSecret),
        walletId: data.walletId || '',
        disbursementId: data.disbursementId || '',
        hasDisbursementId: Boolean(data.hasDisbursementId ?? data.disbursementId),
        isLive: data.isLive === true,
        updatedAt: data.updatedAt || null,
        updatedBy: data.updatedBy || null,
        version: data.version || 1,
        webhookUrl: data.webhookUrl || '',
      }));
      setInitialDisbursementId(data.disbursementId || '');
    } catch (err) {
      console.warn('loadGatewayConfig notice:', err);
    }
  }, [isSuper]);

  useEffect(() => {
    if (isSuper) {
      loadGatewayConfig();
    }
  }, [isSuper, loadGatewayConfig]);

  // Si un non-super admin se retrouve sur un onglet réservé au Super Admin, redirection automatique vers MODERATION
  useEffect(() => {
    if (!isSuper && (activeTab === 'PAYMENTS' || activeTab === 'INFOBIP' || activeTab === 'PROMOTIONS')) {
      setActiveTab('MODERATION');
    }
  }, [isSuper, activeTab]);

  const executeSwitchDefaultGateway = async (nextGateway: 'mypvit' | 'singpay') => {
    if (!isSuper || isSavingDefaultGateway) return;
    setIsSavingDefaultGateway(true);
    try {
      const saveCfg = httpsCallable<any, any>(functions, 'saveGatewayConfig');
      await withGlobalLoading(
        saveCfg({ defaultGateway: nextGateway }),
        `Activation de ${nextGateway === 'mypvit' ? 'myPvit' : 'SingPay'}...`
      );
      setDefaultGateway(nextGateway);
      if (nextGateway === 'singpay') {
        setShowSingPayLegacy(true);
      }
      await loadGatewayConfig();
    } catch (err: any) {
      const errMsg = err?.message || '';
      if (errMsg.includes('reauth-required') || err?.code === 'failed-precondition') {
        setReauthModal({
          isOpen: true,
          password: '',
          error: null,
          loading: false,
          pendingPayload: { target: 'gateway', nextDefaultGateway: nextGateway },
        });
        return;
      }
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: 'Impossible de changer la passerelle par défaut : ' + errMsg,
      });
    } finally {
      setIsSavingDefaultGateway(false);
    }
  };

  const executeSaveMyPvitConfig = async () => {
    if (!isSuper) return;
    setIsSavingMypvit(true);
    try {
      const saveCfg = httpsCallable<any, any>(functions, 'saveGatewayConfig');
      const mpPayload: Record<string, unknown> = {
        operationAccountCode: mypvitConfig.operationAccountCode.trim(),
        operationAccountCodeAirtel: mypvitConfig.operationAccountCodeAirtel.trim(),
        operationAccountCodeMoov: mypvitConfig.operationAccountCodeMoov.trim(),
        operationAccountCodeVisa: mypvitConfig.operationAccountCodeVisa.trim(),
        codeUrlPayment: mypvitConfig.codeUrlPayment.trim(),
        codeUrlStatus: mypvitConfig.codeUrlStatus.trim(),
        codeUrlSecret: mypvitConfig.codeUrlSecret.trim(),
        codeUrlLink: mypvitConfig.codeUrlLink.trim(),
        callbackUrlCode: mypvitConfig.callbackUrlCode.trim(),
        successRedirectionUrlCode: mypvitConfig.successRedirectionUrlCode.trim(),
        failedRedirectionUrlCode: mypvitConfig.failedRedirectionUrlCode.trim(),
        isLive: mypvitConfig.isLive,
      };
      if (mypvitConfig.secretPassword.trim()) {
        mpPayload.secretPassword = mypvitConfig.secretPassword.trim();
      }
      if (mypvitConfig.secretPasswordAirtel.trim()) {
        mpPayload.secretPasswordAirtel = mypvitConfig.secretPasswordAirtel.trim();
      }
      if (mypvitConfig.secretPasswordMoov.trim()) {
        mpPayload.secretPasswordMoov = mypvitConfig.secretPasswordMoov.trim();
      }
      if (mypvitConfig.secretPasswordVisa.trim()) {
        mpPayload.secretPasswordVisa = mypvitConfig.secretPasswordVisa.trim();
      }
      if (mypvitConfig.secretKey.trim()) {
        mpPayload.secretKey = mypvitConfig.secretKey.trim();
      }

      await withGlobalLoading(
        saveCfg({ defaultGateway, mypvit: mpPayload }),
        'Enregistrement myPvit...'
      );
      setMypvitSaveSuccess(true);
      setTimeout(() => setMypvitSaveSuccess(false), 4000);
      await loadGatewayConfig();
    } catch (err: any) {
      const errMsg = err?.message || '';
      if (errMsg.includes('reauth-required') || err?.code === 'failed-precondition') {
        setReauthModal({
          isOpen: true,
          password: '',
          error: null,
          loading: false,
          pendingPayload: { target: 'mypvit' },
        });
        return;
      }
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: "Erreur lors de l'enregistrement de la configuration myPvit: " + errMsg,
      });
    } finally {
      setIsSavingMypvit(false);
    }
  };

  const handleSaveMyPvitConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuper) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Accès Refusé',
        message: 'Seul le Super Administrateur est autorisé à configurer les clés myPvit.',
      });
      return;
    }
    await executeSaveMyPvitConfig();
  };

  const executeRotateMypvitWebhookSecret = async () => {
    if (!isSuper) return;
    setIsRotatingMypvitSecret(true);
    try {
      const saveCfg = httpsCallable<any, any>(functions, 'saveGatewayConfig');
      const res = await saveCfg({ mypvit: { rotateWebhookSecret: true } });
      if (res.data?.mypvitWebhookUrl) {
        setRotatedMypvitWebhookUrl(res.data.mypvitWebhookUrl);
      }
      await loadGatewayConfig();
    } catch (err: any) {
      if (err?.message?.includes('reauth') || err?.code === 'unauthenticated' || err?.code === 'failed-precondition') {
        setReauthModal({
          isOpen: true,
          password: '',
          error: 'Re-authentification requise pour effectuer la rotation du secret webhook myPvit.',
          loading: false,
          pendingPayload: { rotateMypvitWebhookSecret: true },
        });
      } else {
        setAlertModalConfig({
          isOpen: true,
          type: 'error',
          title: 'Erreur',
          message: 'Impossible de régénérer le secret webhook myPvit : ' + (err?.message || ''),
        });
      }
    } finally {
      setIsRotatingMypvitSecret(false);
    }
  };

  const handleRotateMypvitWebhookSecret = () => {
    if (!isSuper) return;
    setAlertModalConfig({
      isOpen: true,
      type: 'confirm',
      title: 'Régénérer le secret de Callback myPvit ?',
      message: 'Attention : cette action invalidera immédiatement l’ancien secret. Mettez à jour l’URL générée dans votre tableau de bord myPvit (section URLs Callback) après rotation. Confirmez-vous ?',
      confirmLabel: 'Régénérer',
      cancelLabel: 'Annuler',
      onConfirm: () => {
        executeRotateMypvitWebhookSecret();
      },
    });
  };

  const executeSaveGatewayConfig = async () => {
    setIsSavingGateway(true);
    try {
      const saveCfg = httpsCallable<any, any>(functions, 'saveGatewayConfig');
      const payload: Record<string, unknown> = {
        walletId: gatewayConfig.walletId.trim(),
        isLive: gatewayConfig.isLive,
      };
      if (gatewayConfig.clientId && !gatewayConfig.clientId.startsWith('••••')) {
        payload.clientId = gatewayConfig.clientId.trim();
      }
      if (gatewayConfig.clientSecret.trim()) {
        payload.clientSecret = gatewayConfig.clientSecret.trim();
      }
      const trimmedDisbursement = gatewayConfig.disbursementId.trim();
      if (trimmedDisbursement && !trimmedDisbursement.startsWith('••••')) {
        payload.disbursementId = trimmedDisbursement;
      }

      await withGlobalLoading(saveCfg(payload), 'Enregistrement SingPay...');
      setGatewaySaveSuccess(true);
      setTimeout(() => setGatewaySaveSuccess(false), 4000);
      await loadGatewayConfig();
    } catch (err: any) {
      const errMsg = err?.message || '';
      if (errMsg.includes('reauth-required') || err?.code === 'failed-precondition') {
        setReauthModal({
          isOpen: true,
          password: '',
          error: null,
          loading: false,
          pendingPayload: { target: 'singpay' },
        });
        return;
      }
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: "Erreur lors de l'enregistrement de la configuration SingPay: " + errMsg,
      });
    } finally {
      setIsSavingGateway(false);
    }
  };

  const handleSaveGatewayConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuper) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Accès Refusé',
        message: 'Seul le Super Administrateur est autorisé à configurer les clés de la passerelle de paiement SingPay.',
      });
      return;
    }

    const trimmedDisbursement = gatewayConfig.disbursementId.trim();
    const disbursementChanged =
      trimmedDisbursement !== '' &&
      !trimmedDisbursement.startsWith('••••') &&
      trimmedDisbursement !== initialDisbursementId;

    if (disbursementChanged) {
      setDisbursementConfirmModal({
        isOpen: true,
        oldDisbursementId: initialDisbursementId,
        newDisbursementId: trimmedDisbursement,
        confirmInput: '',
      });
      return;
    }

    await executeSaveGatewayConfig();
  };

  const handleReauthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !currentUser) return;
    setReauthModal((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const rawPhone = currentUser.phoneNumber || currentUser.contactPhone || '';
      const email =
        auth.currentUser.email ||
        (rawPhone ? toSyntheticEmail(rawPhone, detectCountryFromPhone(rawPhone) || 'GA') : '');
      if (!email) {
        setReauthModal((prev) => ({
          ...prev,
          loading: false,
          error: 'Compte email introuvable pour la ré-authentification par mot de passe.',
        }));
        return;
      }
      const cred = EmailAuthProvider.credential(email, reauthModal.password);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await auth.currentUser.getIdToken(true);
      const pending = reauthModal.pendingPayload;
      setReauthModal({ isOpen: false, password: '', error: null, loading: false, pendingPayload: null });
      if (pending?.rotateWebhookSecret) {
        await executeRotateWebhookSecret();
      } else if (pending?.rotateMypvitWebhookSecret) {
        await executeRotateMypvitWebhookSecret();
      } else if (pending?.target === 'gateway' && pending.nextDefaultGateway) {
        await executeSwitchDefaultGateway(pending.nextDefaultGateway);
      } else if (pending?.target === 'mypvit') {
        await executeSaveMyPvitConfig();
      } else {
        await executeSaveGatewayConfig();
      }
    } catch (err: any) {
      setReauthModal((prev) => ({
        ...prev,
        loading: false,
        error: 'Mot de passe incorrect ou échec de reconnexion. Veuillez réessayer.',
      }));
    }
  };

  const executeRotateWebhookSecret = async () => {
    if (!isSuper) return;
    setIsRotatingSecret(true);
    try {
      const saveCfg = httpsCallable<any, any>(functions, 'saveGatewayConfig');
      const res = await saveCfg({ rotateWebhookSecret: true });
      if (res.data?.webhookUrl) {
        setRotatedWebhookUrl(res.data.webhookUrl);
      }
      await loadGatewayConfig();
    } catch (err: any) {
      const errMsg = String(err?.message || '');
      const errCode = String(err?.code || '');
      if (
        errMsg.includes('reauth') ||
        errCode.includes('unauthenticated') ||
        errCode.includes('failed-precondition')
      ) {
        setReauthModal({
          isOpen: true,
          password: '',
          error: 'Re-authentification requise pour effectuer la rotation du secret.',
          loading: false,
          pendingPayload: { rotateWebhookSecret: true },
        });
      } else {
        setAlertModalConfig({
          isOpen: true,
          type: 'error',
          title: 'Erreur',
          message: 'Impossible de régénérer le secret de webhook : ' + (err?.message || ''),
        });
      }
    } finally {
      setIsRotatingSecret(false);
    }
  };

  const handleRotateWebhookSecret = () => {
    if (!isSuper) return;
    setAlertModalConfig({
      isOpen: true,
      type: 'confirm',
      title: 'Régénérer le secret de Webhook ?',
      message: 'Attention : cette action invalidera immédiatement le secret actuel. Tant que la nouvelle URL générée n’est pas mise à jour dans le tableau de bord SingPay, les paiements ne seront pas notifiés automatiquement. Confirmez-vous la rotation ?',
      confirmLabel: 'Régénérer',
      cancelLabel: 'Annuler',
      onConfirm: () => {
        executeRotateWebhookSecret();
      },
    });
  };

  useEffect(() => {
    if (activeTab !== 'PAYMENTS') {
      setRotatedWebhookUrl(null);
      setRotatedMypvitWebhookUrl(null);
    }
  }, [activeTab]);

  useEffect(() => {
    // S-07 : Ne souscrire aux métriques de scalabilité que si SUPER ADMIN et sur l'onglet SCALABILITY
    if (!isSuper || activeTab !== 'SCALABILITY') return;

    const unsub = onSnapshot(
      doc(db, 'system_counters', 'scalability_metrics'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const today = getTodayString();
          const isSmsToday = data.todayDate === today;
          const todayCount = isSmsToday ? Number(data.smsSentToday) || 0 : 0;
          const allTimeCount = Number(data.smsSentAllTime) || 0;
          const isDownloadToday = data.downloadTodayDate === today;
          const downloadReqAllTime = Number(data.totalDownloadRequests) || 0;
          const downloadBytesAllTime = Number(data.totalDownloadBandwidthBytes) || 0;
          const downloadReqToday = isDownloadToday
            ? Number(data.downloadRequestsToday ?? downloadReqAllTime) || 0
            : 0;
          const downloadBytesToday = isDownloadToday
            ? Number(data.downloadBandwidthBytesToday ?? downloadBytesAllTime) || 0
            : 0;

          setLiveScalabilityMetrics({
            smsSentToday: todayCount,
            smsSentAllTime: allTimeCount,
            totalDownloadRequests: downloadReqToday,
            totalDownloadBandwidthBytes: downloadBytesToday,
            totalDownloadRequestsAllTime: downloadReqAllTime,
            totalDownloadBandwidthBytesAllTime: downloadBytesAllTime,
          });
          localStorage.setItem('bizbooster_sms_sent_date', today);
          localStorage.setItem('bizbooster_sms_sent_today', String(todayCount));
          localStorage.setItem('bizbooster_sms_sent_all_time', String(allTimeCount));
          localStorage.setItem('bizbooster_download_requests_count', String(downloadReqToday));
          localStorage.setItem('bizbooster_download_bandwidth_bytes', String(downloadBytesToday));
        }
      },
      (err) => {
        console.warn('Live scalability metrics listener error:', err);
      }
    );
    return () => unsub();
  }, [isSuper, activeTab]);

  useEffect(() => {
    if (!isSuper || activeTab !== 'SCALABILITY') return;
    let active = true;
    setExactStorageLoading(true);
    setExactStorageError(null);
    // ANOM-ELE-07 : utilise le cache serveur (1h) par défaut ; forceRefresh uniquement sur clic manuel (metricsTick > 0)
    fetchExactStorageMetrics(metricsTick > 0)
      .then((metrics) => {
        if (active) setExactStorageMetrics(metrics);
      })
      .catch((err: any) => {
        if (active) {
          setExactStorageError(err?.message || 'Impossible de lire les métriques exactes du bucket.');
        }
      })
      .finally(() => {
        if (active) setExactStorageLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isSuper, activeTab, metricsTick]);

  const quotaComparison = useMemo(() => {
    if (!isSuper || activeTab !== 'SCALABILITY') {
      return DEFAULT_QUOTA_COMPARISON;
    }
    return getFirebaseQuotaComparison(ads, users, liveScalabilityMetrics, exactStorageMetrics);
  }, [isSuper, activeTab, ads, users, liveScalabilityMetrics, exactStorageMetrics]);

  // Moderation filters
  type ModerationStatusFilter = 'PENDING' | 'PRIORITY' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED' | 'EXPIRED' | 'PENDING_PAYMENT' | 'ALL';
  const [statusFilter, setStatusFilter] = useState<ModerationStatusFilter>('PENDING');
  const [categoryFilter, setCategoryFilter] = useState<MainCategory | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Requirement 5: Trier par dans le fichier de modération
  type ModerationSortOption = 'DATE_DESC' | 'DATE_ASC' | 'PRIORITY_TIER' | 'PRICE_DESC' | 'PRICE_ASC' | 'REPORTS_DESC';
  const [moderationSortBy, setModerationSortBy] = useState<ModerationSortOption>('DATE_DESC');

  // Point 4: Advertisers Directory filters & Sort
  type AdvertiserSortOption = 'DATE_DESC' | 'DATE_ASC' | 'NAME_ASC' | 'TIER_DESC' | 'ADS_DESC' | 'REVENUE_DESC';
  const [advSortBy, setAdvSortBy] = useState<AdvertiserSortOption>('DATE_DESC');
  const [advSearchQuery, setAdvSearchQuery] = useState('');
  const [advKycFilter, setAdvKycFilter] = useState<'ALL' | 'EXEMPT' | 'VERIFIED' | 'PENDING' | 'EMPLOYER_PENDING' | 'NOT_SUBMITTED' | 'REJECTED'>('ALL');

  // Reports filters (Point 4: Trier par)
  const [reportStatusFilter, setReportStatusFilter] = useState<'ALL' | 'PENDING' | 'ESCALATED' | 'RESOLVED' | 'DISMISSED'>('PENDING');
  const [reportSearchQuery, setReportSearchQuery] = useState('');
  const [reportSortBy, setReportSortBy] = useState<'DATE_DESC' | 'DATE_ASC' | 'REPORTS_COUNT' | 'REASON'>('DATE_DESC');

  // Pagination côté client (O-04, O-05 : évite la saturation du DOM sur de grands catalogues)
  const [visibleAdsCount, setVisibleAdsCount] = useState(50);
  const [visibleUsersCount, setVisibleUsersCount] = useState(50);

  // B-11, B-12 : Verrou anti-double clic par identifiant
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const setBusy = (id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  // Modal states
  const [rejectingAd, setRejectingAd] = useState<Ad | null>(null);
  const [adActionMode, setAdActionMode] = useState<'REJECT' | 'SUSPEND' | 'CHANGES' | 'HIDE'>('REJECT');
  const [rejectReason, setRejectReason] = useState('');
  const [customRejectText, setCustomRejectText] = useState('');

  // B-11 : Modal dédié au refus de la prolongation payée (maintient l'annonce ACTIVE)
  const [rejectingExtensionAd, setRejectingExtensionAd] = useState<Ad | null>(null);
  const [extensionRejectReason, setExtensionRejectReason] = useState('Paiement de prolongation non validé ou non conforme.');

  // B-15 : Modal de résolution de signalement avec transmission explicite de notes
  const [resolvingReport, setResolvingReport] = useState<AdReport | null>(null);
  const [resolutionNoteInput, setResolutionNoteInput] = useState("Signalement vérifié et traité par l'équipe de modération.");

  // KYC review modal (B-12 : valeur initiale alignée sur KYC_PRESET_REASONS[0])
  const [previewKycUser, setPreviewKycUser] = useState<UserProfile | null>(null);
  const [kycSignedUrl, setKycSignedUrl] = useState<string | null>(null);
  const [kycDocLoading, setKycDocLoading] = useState(false);
  const [kycImageLoaded, setKycImageLoaded] = useState(false);
  const [kycImageError, setKycImageError] = useState(false);
  const [kycDocErrorMsg, setKycDocErrorMsg] = useState<string | null>(null);
  const [rejectingKycUser, setRejectingKycUser] = useState<UserProfile | null>(null);
  const [kycRejectionReason, setKycRejectionReason] = useState(KYC_PRESET_REASONS[0]);

  // Employer / Business review modal & admin notification drawer
  const [previewEmployerUser, setPreviewEmployerUser] = useState<UserProfile | null>(null);
  const [employerSignedUrl, setEmployerSignedUrl] = useState<string | null>(null);
  const [employerDocLoading, setEmployerDocLoading] = useState(false);
  const [employerDocLoaded, setEmployerDocLoaded] = useState(false);
  const [employerDocError, setEmployerDocError] = useState(false);
  const [employerDocErrorMsg, setEmployerDocErrorMsg] = useState<string | null>(null);
  const [employerNoExpiry, setEmployerNoExpiry] = useState(true);
  const [employerExpiryDate, setEmployerExpiryDate] = useState('');
  const [rejectingEmployerUser, setRejectingEmployerUser] = useState<UserProfile | null>(null);
  const [employerRejectionReason, setEmployerRejectionReason] = useState(
    'Justificatif entreprise illisible, expiré ou non conforme (RCCM, NIF, contrat ou attestation requis).'
  );
  const [isAdminNotifOpen, setIsAdminNotifOpen] = useState(false);

  const onLogKycViewRef = useRef(onLogKycView);
  useEffect(() => {
    onLogKycViewRef.current = onLogKycView;
  }, [onLogKycView]);

  const loggedKycViewUidRef = useRef<string | null>(null);

  // S-14 : Résolution d'URL signée éphémère & journalisation de la consultation de pièce d'identité
  useEffect(() => {
    let active = true;
    let createdBlobUrl: string | null = null;
    if (previewKycUser) {
      setKycImageLoaded(false);
      setKycImageError(false);
      setKycDocErrorMsg(null);
      setKycSignedUrl(null);
      if (loggedKycViewUidRef.current !== previewKycUser.id) {
        loggedKycViewUidRef.current = previewKycUser.id;
        if (onLogKycViewRef.current) {
          Promise.resolve(onLogKycViewRef.current(previewKycUser.id)).catch((err) => {
            console.warn('Erreur logKycView:', err);
          });
        }
      }
      if (!previewKycUser.idDocumentUrl || !isValidPrivateDocumentRef(previewKycUser.idDocumentUrl, ['kyc'])) {
        setKycImageError(true);
        setKycDocErrorMsg('Référence KYC invalide ou non sécurisée.');
      } else {
        setKycDocLoading(true);
        resolveSignedDocumentUrl({
          pathOrUrl: previewKycUser.idDocumentUrl,
          folder: 'kyc',
        })
          .then((signed) => {
            if (!active) {
              if (signed.startsWith('blob:')) URL.revokeObjectURL(signed);
              return;
            }
            if (signed.startsWith('blob:')) createdBlobUrl = signed;
            setKycSignedUrl(signed);
            if ((previewKycUser.idDocumentUrl || '').toLowerCase().includes('.pdf')) {
              setKycImageLoaded(true);
            }
          })
          .catch((err: any) => {
            if (active) {
              setKycImageError(true);
              setKycDocErrorMsg(err?.message || 'Impossible de charger la pièce KYC.');
            }
          })
          .finally(() => {
            if (active) setKycDocLoading(false);
          });
      }
    } else {
      loggedKycViewUidRef.current = null;
      setKycSignedUrl(null);
      setKycDocLoading(false);
      setKycDocErrorMsg(null);
    }
    return () => {
      active = false;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [previewKycUser?.id]);

  // Résolution d'URL signée pour les justificatifs Employeur / Entreprise
  useEffect(() => {
    let active = true;
    let createdBlobUrl: string | null = null;
    if (previewEmployerUser) {
      setEmployerDocLoaded(false);
      setEmployerDocError(false);
      setEmployerDocErrorMsg(null);
      setEmployerSignedUrl(null);
      if (previewEmployerUser.proofExpiresAt) {
        setEmployerNoExpiry(false);
        setEmployerExpiryDate(previewEmployerUser.proofExpiresAt.slice(0, 10));
      } else {
        setEmployerNoExpiry(true);
        setEmployerExpiryDate('');
      }
      if (
        !previewEmployerUser.businessProofUrl ||
        !isValidPrivateDocumentRef(previewEmployerUser.businessProofUrl, ['business_verifications'])
      ) {
        setEmployerDocError(true);
        setEmployerDocErrorMsg('Référence de justificatif invalide ou non sécurisée.');
      } else {
        setEmployerDocLoading(true);
        resolveSignedDocumentUrl({
          pathOrUrl: previewEmployerUser.businessProofUrl,
          folder: 'business_verifications',
        })
          .then((signed) => {
            if (!active) {
              if (signed.startsWith('blob:')) URL.revokeObjectURL(signed);
              return;
            }
            if (signed.startsWith('blob:')) createdBlobUrl = signed;
            setEmployerSignedUrl(signed);
            if ((previewEmployerUser.businessProofUrl || '').toLowerCase().includes('.pdf')) {
              setEmployerDocLoaded(true);
            }
          })
          .catch((err: any) => {
            if (active) {
              setEmployerDocError(true);
              setEmployerDocErrorMsg(err?.message || 'Impossible de charger le justificatif entreprise.');
            }
          })
          .finally(() => {
            if (active) setEmployerDocLoading(false);
          });
      }
    } else {
      setEmployerSignedUrl(null);
      setEmployerDocLoading(false);
      setEmployerDocErrorMsg(null);
    }
    return () => {
      active = false;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [previewEmployerUser?.id]);

  // I-08 : Constantes déplacées au niveau module dans utils/ads.ts
  const PRESET_REASONS = MODERATION_PRESET_REASONS;

  // O-05 : Debounce de recherche pour fluidifier la saisie sous 50ms
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState(searchQuery);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedSearchQuery(searchQuery), 200);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  const [debouncedAdvSearchQuery, setDebouncedAdvSearchQuery] = useState(advSearchQuery);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedAdvSearchQuery(advSearchQuery), 200);
    return () => clearTimeout(handler);
  }, [advSearchQuery]);

  useEffect(() => {
    setVisibleAdsCount(50);
  }, [statusFilter, categoryFilter, debouncedSearchQuery, moderationSortBy]);

  useEffect(() => {
    setVisibleUsersCount(50);
  }, [advKycFilter, debouncedAdvSearchQuery, advSortBy]);

  // O-05 : Map utilisateur O(1) pour accélérer la résolution de forfait et d'appartenance
  const userByIdMap = useMemo(() => new Map((users || []).map((u) => [u.id, u])), [users]);

  // Helper to identify priority validation users (Pro, Elite, Business)
  const isAdPriorityUser = useCallback((ad: Ad) => {
    const user = ad.userId ? userByIdMap.get(ad.userId) : undefined;
    const tier = ad.ownerTier || user?.subscriptionTier;
    return isPriorityTier(tier);
  }, [userByIdMap]);

  // S-16 & O-05 : Pré-calcul O(1) des statistiques annonceurs par userId strict
  const userStatsMap = useMemo(() => {
    const map = new Map<string, { totalAds: number; activeAds: number; totalSpent: number }>();
    ads.forEach((a) => {
      if (!a.userId || isTestAd(a)) return;
      const cur = map.get(a.userId) || { totalAds: 0, activeAds: 0, totalSpent: 0 };
      cur.totalAds++;
      if (a.status === 'ACTIVE') cur.activeAds++;
      if (a.paymentVerified || a.status === 'ACTIVE') {
        cur.totalSpent += Number(a.paidAmount) || 0;
      }
      map.set(a.userId, cur);
    });
    return map;
  }, [ads]);

  const getTime = (d?: string | number) => {
    if (!d) return 0;
    const t = new Date(d).getTime();
    return isNaN(t) ? 0 : t;
  };

  // Counts & financial metrics
  const stats = useMemo(() => {
    let pending = 0;
    let priority = 0;
    let active = 0;
    let rejected = 0;
    let suspended = 0;
    let expired = 0;
    let pendingPayment = 0;
    let totalRevenue = 0;
    let totalViews = 0;

    ads.forEach((ad) => {
      const isPendingAd = ad.status === 'PENDING_REVIEW' || !!ad.pendingExtension;
      if (isPendingAd) {
        pending++;
        if (isAdPriorityUser(ad)) {
          priority++;
        }
      } else if (ad.status === 'ACTIVE') {
        active++;
      } else if (ad.status === 'REJECTED') {
        rejected++;
      } else if (ad.status === 'SUSPENDED') {
        suspended++;
      } else if (ad.status === 'EXPIRED') {
        expired++;
      } else if (ad.status === 'PENDING_PAYMENT') {
        pendingPayment++;
      }

      // Point 2 & B-15: Audience & Recettes excluent strictement les tests et annonces rejetées
      if (!isTestAd(ad)) {
        if (ad.paymentVerified || ad.status === 'ACTIVE') {
          totalRevenue += Number(ad.paidAmount) || 0;
        }
        totalViews += Number(ad.viewsCount) || 0;
      }
    });

    const testAdIds = new Set(ads.filter((a) => isTestAd(a)).map((a) => a.id));
    const isTestOrSandboxPayment = (p: any) => {
      if (!p) return true;
      if (p.isTest === true || p.isSandbox === true || p.isSandboxTest === true) return true;
      if (p.productId === 'SANDBOX_TEST') return true;
      const env = String(p.environment || p.mode || '').toUpperCase();
      if (env === 'SANDBOX' || env === 'TEST') return true;
      const ref = String(p.reference || p.id || '').toUpperCase();
      if (ref.startsWith('TEST-') || ref.startsWith('SBX') || ref.startsWith('DEMO-')) return true;
      if (p.adId && testAdIds.has(String(p.adId))) return true;
      if (p.metadata?.adId && testAdIds.has(String(p.metadata.adId))) return true;
      return false;
    };
    const paymentsTotal = Array.isArray(payments) && payments.length > 0
      ? payments
          .filter((p) => p?.status === 'SUCCESS' && !isTestOrSandboxPayment(p))
          .reduce((acc, p) => acc + (Number(p?.amount) || 0), 0)
      : totalRevenue;

    return {
      total: ads.length,
      pending,
      priority,
      active,
      rejected,
      suspended,
      expired,
      pendingPayment,
      totalRevenue: paymentsTotal,
      totalViews,
    };
  }, [ads, isAdPriorityUser, payments]);

  const needsReviewPayments = useMemo(
    () => (payments || []).filter((p) => p?.status === 'NEEDS_REVIEW'),
    [payments]
  );

  // Reports counts
  const reportStats = useMemo(() => {
    let pending = 0;
    let resolved = 0;
    let dismissed = 0;

    reports.forEach((r) => {
      if (r.status === 'PENDING') pending++;
      else if (r.status === 'RESOLVED') resolved++;
      else if (r.status === 'DISMISSED') dismissed++;
    });

    return {
      total: reports.length,
      pending,
      resolved,
      dismissed,
    };
  }, [reports]);

  // Filtered ads in moderation queue with sorting (B-04, O-05)
  const filteredAds = useMemo(() => {
    const list = ads.filter((ad) => {
      const isPending = ad.status === 'PENDING_REVIEW' || !!ad.pendingExtension;
      if (statusFilter === 'PENDING' && !isPending) return false;
      if (statusFilter === 'PRIORITY' && (!isPending || !isAdPriorityUser(ad))) return false;
      if (statusFilter === 'ACTIVE' && ad.status !== 'ACTIVE') return false;
      if (statusFilter === 'REJECTED' && ad.status !== 'REJECTED') return false;
      if (statusFilter === 'SUSPENDED' && ad.status !== 'SUSPENDED') return false;
      if (statusFilter === 'EXPIRED' && ad.status !== 'EXPIRED') return false;
      if (statusFilter === 'PENDING_PAYMENT' && ad.status !== 'PENDING_PAYMENT') return false;

      // Point 3 & B-04: Filtre Super Admin robuste basé sur ad.isTest
      if (isSuper && !showTestAds && isTestAd(ad)) return false;

      if (categoryFilter !== 'ALL' && ad.mainCategory !== categoryFilter) return false;

      if (debouncedSearchQuery.trim()) {
        const q = debouncedSearchQuery.toLowerCase();
        const matchesTitle = (ad.title || '').toLowerCase().includes(q);
        const matchesPhone = (ad.contactPhone || '').toLowerCase().includes(q);
        const matchesName = (ad.contactName || '').toLowerCase().includes(q);
        const matchesCity = (ad.location?.city || '').toLowerCase().includes(q);
        if (!matchesTitle && !matchesPhone && !matchesName && !matchesCity) return false;
      }

      return true;
    });

    // Apply Sorting (Requirement 5)
    return list.sort((a, b) => {
      if (moderationSortBy === 'PRIORITY_TIER') {
        const userA = a.userId ? userByIdMap.get(a.userId) : undefined;
        const userB = b.userId ? userByIdMap.get(b.userId) : undefined;
        const tierA = a.isOwnerVip || userA?.isExempt ? 'VIP' : a.ownerTier || userA?.subscriptionTier || 'STANDARD';
        const tierB = b.isOwnerVip || userB?.isExempt ? 'VIP' : b.ownerTier || userB?.subscriptionTier || 'STANDARD';
        const diff = (TIER_WEIGHTS[tierB] || 1) - (TIER_WEIGHTS[tierA] || 1);
        if (diff !== 0) return diff;
        return getTime(b.createdAt || b.publishedAt) - getTime(a.createdAt || a.publishedAt);
      }
      if (moderationSortBy === 'DATE_ASC') {
        return getTime(a.createdAt || a.publishedAt) - getTime(b.createdAt || b.publishedAt);
      }
      if (moderationSortBy === 'PRICE_DESC') {
        return (Number(b.price) || 0) - (Number(a.price) || 0);
      }
      if (moderationSortBy === 'PRICE_ASC') {
        return (Number(a.price) || 0) - (Number(b.price) || 0);
      }
      if (moderationSortBy === 'REPORTS_DESC') {
        return (Number(b.reportsCount) || 0) - (Number(a.reportsCount) || 0);
      }
      // Default: DATE_DESC
      return getTime(b.createdAt || b.publishedAt) - getTime(a.createdAt || a.publishedAt);
    });
  }, [ads, userByIdMap, statusFilter, categoryFilter, debouncedSearchQuery, moderationSortBy, isSuper, showTestAds, isAdPriorityUser]);

  // Registered Advertisers List (grounded in users collection with O(1) userStatsMap)
  const filteredUsers = useMemo(() => {
    const list = users.filter((u) => {
      const isExempt = Boolean(u.exemptFromPaymentAndKyc || u.isExempt);
      const kycStatus = u.idVerificationStatus || 'NOT_SUBMITTED';

      if (advKycFilter === 'EXEMPT' && !isExempt) return false;
      if (advKycFilter === 'VERIFIED' && kycStatus !== 'VERIFIED') return false;
      if (advKycFilter === 'PENDING' && kycStatus !== 'PENDING') return false;
      if (advKycFilter === 'EMPLOYER_PENDING' && u.businessVerificationStatus !== 'PENDING') return false;
      if (advKycFilter === 'NOT_SUBMITTED' && kycStatus !== 'NOT_SUBMITTED') return false;
      if (advKycFilter === 'REJECTED' && kycStatus !== 'REJECTED') return false;

      if (debouncedAdvSearchQuery.trim()) {
        const q = debouncedAdvSearchQuery.toLowerCase();
        const name = (u.name || '').toLowerCase();
        const phone = (u.contactPhone || u.phoneNumber || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q)) return false;
      }

      return true;
    });

    return list.sort((a, b) => {
      if (advSortBy === 'DATE_DESC') {
        return getTime(b.createdAt) - getTime(a.createdAt);
      }
      if (advSortBy === 'DATE_ASC') {
        return getTime(a.createdAt) - getTime(b.createdAt);
      }
      if (advSortBy === 'NAME_ASC') {
        return (a.name || '').localeCompare(b.name || '', 'fr-FR');
      }
      if (advSortBy === 'TIER_DESC') {
        const tierRank = (u: UserProfile) => {
          if (u.isExempt || u.exemptFromPaymentAndKyc) return 4;
          const t = u.subscriptionTier;
          return t === 'BUSINESS' ? 4 : t === 'ELITE' ? 3 : t === 'PRO' ? 2 : 1;
        };
        return tierRank(b) - tierRank(a);
      }
      if (advSortBy === 'ADS_DESC') {
        const countA = userStatsMap.get(a.id)?.activeAds || 0;
        const countB = userStatsMap.get(b.id)?.activeAds || 0;
        return countB - countA;
      }
      if (advSortBy === 'REVENUE_DESC') {
        const revA = userStatsMap.get(a.id)?.totalSpent || 0;
        const revB = userStatsMap.get(b.id)?.totalSpent || 0;
        return revB - revA;
      }
      return 0;
    });
  }, [users, advKycFilter, debouncedAdvSearchQuery, advSortBy, userStatsMap]);

  // Filtered & Sorted Reports (Point 4: Trier par)
  const filteredReports = useMemo(() => {
    const list = reports.filter((r) => {
      if (reportStatusFilter !== 'ALL' && r.status !== reportStatusFilter) return false;
      if (reportSearchQuery.trim()) {
        const q = reportSearchQuery.toLowerCase();
        const title = (r.adTitle || '').toLowerCase();
        const reason = (r.reason || '').toLowerCase();
        const details = (r.details || '').toLowerCase();
        const phone = (r.reporterPhone || '').toLowerCase();
        if (!title.includes(q) && !reason.includes(q) && !details.includes(q) && !phone.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (reportSortBy === 'DATE_DESC') {
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      }
      if (reportSortBy === 'DATE_ASC') {
        return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
      }
      if (reportSortBy === 'REPORTS_COUNT') {
        const adA = ads.find((ad) => ad.id === a.adId);
        const adB = ads.find((ad) => ad.id === b.adId);
        const countA = Number(adA?.reportsCount || 0);
        const countB = Number(adB?.reportsCount || 0);
        return countB - countA;
      }
      if (reportSortBy === 'REASON') {
        return (a.reason || '').localeCompare(b.reason || '');
      }
      return 0;
    });
  }, [reports, reportStatusFilter, reportSearchQuery, reportSortBy, ads]);

  const pendingKycCount = useMemo(
    () => users.filter((u) => u.idVerificationStatus === 'PENDING').length,
    [users]
  );

  const pendingEmployerCount = useMemo(
    () => users.filter((u) => u.businessVerificationStatus === 'PENDING').length,
    [users]
  );

  const unreadAdminNotifCount = useMemo(
    () => adminNotifications.filter((n) => !n.isRead).length,
    [adminNotifications]
  );

  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);

  const handleAdminLogout = () => {
    setIsLogoutConfirmOpen(true);
  };

  const handleApproveAdWithBusy = async (adId: string) => {
    if (busyIds.has(adId)) return;
    setBusy(adId, true);
    try {
      await onApproveAd(adId);
    } catch (err: any) {
      console.error('Erreur approbation:', err);
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: "Échec de l'approbation",
        message: err.message || "Impossible d'approuver cette annonce.",
      });
    } finally {
      setBusy(adId, false);
    }
  };

  const handleConfirmRejectAd = async () => {
    if (!rejectingAd) return;
    const adId = rejectingAd.id;
    if (busyIds.has(adId)) return;
    const finalReason = customRejectText.trim() || rejectReason || 'Non-conformité aux règles de publication.';
    setBusy(adId, true);
    try {
      if (adActionMode === 'SUSPEND' && onSuspendAd) {
        await onSuspendAd(adId, finalReason);
      } else if (adActionMode === 'HIDE' && onHideAd) {
        await onHideAd(adId, finalReason);
      } else if (adActionMode === 'CHANGES' && onRequestAdChanges) {
        await onRequestAdChanges(adId, finalReason);
      } else {
        await onRejectAd(adId, finalReason);
      }
      setRejectingAd(null);
      setAdActionMode('REJECT');
      setRejectReason('');
      setCustomRejectText('');
    } catch (err: any) {
      console.error('Erreur modération annonce:', err);
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: adActionMode === 'SUSPEND' ? 'Échec de la suspension' : 'Échec du rejet',
        message: err.message || "Impossible d'effectuer cette action.",
      });
    } finally {
      setBusy(adId, false);
    }
  };

  const handleConfirmRejectExtension = async () => {
    if (!rejectingExtensionAd || !onRejectExtension) return;
    const adId = rejectingExtensionAd.id;
    if (busyIds.has(adId)) return;
    const finalReason = extensionRejectReason.trim();
    if (!finalReason) return;
    setBusy(adId, true);
    try {
      await onRejectExtension(adId, finalReason);
      setRejectingExtensionAd(null);
    } catch (err: any) {
      console.error('Erreur rejet extension:', err);
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: "Échec du refus de prolongation",
        message: err.message || "Impossible de refuser cette prolongation.",
      });
    } finally {
      setBusy(adId, false);
    }
  };

  const handleApproveKycUser = (u: UserProfile) => {
    if (busyIds.has(u.id)) return;
    setAlertModalConfig({
      isOpen: true,
      type: 'confirm',
      title: "Valider la pièce d'identité (KYC) ?",
      message: `Confirmez-vous l'attribution du statut vérifié pour l'annonceur « ${u.name || u.contactPhone} » ? Le badge Annonceur Vérifié sera immédiatement actif.`,
      onConfirm: async () => {
        setBusy(u.id, true);
        try {
          if (onApproveKyc) await onApproveKyc(u.id);
        } catch (err: any) {
          console.error('Erreur approbation KYC:', err);
          setAlertModalConfig({
            isOpen: true,
            type: 'error',
            title: 'Échec de validation KYC',
            message: err.message || "Impossible de valider la pièce.",
          });
        } finally {
          setBusy(u.id, false);
        }
      },
    });
  };

  const handleConfirmRejectKyc = async () => {
    if (!rejectingKycUser || !onRejectKyc) return;
    const uid = rejectingKycUser.id;
    if (busyIds.has(uid)) return;
    const finalReason = kycRejectionReason.trim();
    if (!finalReason || finalReason.length < 5) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Motif insuffisant',
        message: 'Veuillez sélectionner ou renseigner un motif de rejet explicite (minimum 5 caractères).',
      });
      return;
    }
    setBusy(uid, true);
    try {
      await onRejectKyc(uid, finalReason);
      setRejectingKycUser(null);
      setKycRejectionReason(KYC_PRESET_REASONS[0]);
    } catch (err: any) {
      console.error('Erreur rejet KYC:', err);
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Échec du rejet KYC',
        message: err.message || "Impossible de rejeter ce document KYC.",
      });
    } finally {
      setBusy(uid, false);
    }
  };

  const handleToggleExemptionWithConfirm = (userId: string, userName: string, currentExempt: boolean) => {
    if (busyIds.has(userId) || !onToggleExemption) return;
    setAlertModalConfig({
      isOpen: true,
      type: 'confirm',
      title: currentExempt ? 'Révoquer le statut Partenaire VIP ?' : 'Accorder le statut Partenaire VIP ?',
      message: currentExempt
        ? `Voulez-vous révoquer l'exonération des frais de publication pour « ${userName} » ?`
        : `Voulez-vous attribuer l'exonération intégrale des frais de publication pour « ${userName} » ?`,
      onConfirm: async () => {
        setBusy(userId, true);
        try {
          await onToggleExemption(userId, !currentExempt);
        } catch (err: any) {
          setAlertModalConfig({
            isOpen: true,
            type: 'error',
            title: 'Erreur exonération',
            message: err.message || "Impossible de modifier l'exonération.",
          });
        } finally {
          setBusy(userId, false);
        }
      },
    });
  };

  const handleUpdateSubscriptionWithConfirm = (userId: string, userName: string, currentTier: string, newTier: SubscriptionTier) => {
    if (busyIds.has(userId) || currentTier === newTier || !onUpdateUserSubscription) return;
    setAlertModalConfig({
      isOpen: true,
      type: 'confirm',
      title: "Modifier l'abonnement partenaire ?",
      message: `Confirmez-vous le passage du compte « ${userName} » de ${currentTier} vers le forfait ${newTier} ?`,
      onConfirm: async () => {
        setBusy(userId, true);
        try {
          await onUpdateUserSubscription(userId, newTier);
        } catch (err: any) {
          setAlertModalConfig({
            isOpen: true,
            type: 'error',
            title: 'Erreur abonnement',
            message: err.message || "Impossible de modifier l'abonnement.",
          });
        } finally {
          setBusy(userId, false);
        }
      },
    });
  };

  const handleUpdateBoostersWithBusy = async (userId: string, count: number) => {
    if (busyIds.has(userId) || !onUpdateUserBoosters) return;
    setBusy(userId, true);
    try {
      await onUpdateUserBoosters(userId, count);
    } catch (err: any) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur boosters',
        message: err.message || 'Impossible de modifier le solde de boosters.',
      });
    } finally {
      setBusy(userId, false);
    }
  };

  const handleConfirmResolveReport = async () => {
    if (!resolvingReport || !onResolveReport) return;
    const reportId = resolvingReport.id;
    if (busyIds.has(reportId)) return;
    setBusy(reportId, true);
    try {
      await onResolveReport(reportId, resolutionNoteInput.trim());
      setResolvingReport(null);
    } catch (err: any) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur résolution',
        message: err.message || 'Impossible de marquer ce signalement comme résolu.',
      });
    } finally {
      setBusy(reportId, false);
    }
  };

  const handleDismissReportWithBusy = async (reportId: string) => {
    if (busyIds.has(reportId) || !onDismissReport) return;
    setBusy(reportId, true);
    try {
      await onDismissReport(reportId, "Signalement classé sans suite après vérification.");
    } catch (err: any) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur classement',
        message: err.message || 'Impossible de classer ce signalement.',
      });
    } finally {
      setBusy(reportId, false);
    }
  };

  const formatReportDate = (val: any) => {
    if (!val) return '';
    if (typeof val === 'string') {
      const d = new Date(val);
      return isNaN(d.getTime()) ? val : d.toLocaleString('fr-FR');
    }
    if (val?.toDate && typeof val.toDate === 'function') return val.toDate().toLocaleString('fr-FR');
    if (typeof val?.seconds === 'number') return new Date(val.seconds * 1000).toLocaleString('fr-FR');
    return String(val);
  };

  // S-11 : Garde d'accès stricte dans AdminPanel (exécutée après tous les hooks pour respecter les règles de React)
  if (!isUserAdmin(currentUser)) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex flex-col items-center justify-center p-6 text-center select-none">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center mb-4">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black mb-2">Accès restreint au Cockpit</h1>
        <p className="text-slate-400 text-sm max-w-md mb-6 leading-relaxed">
          Votre compte ne dispose pas des privilèges administrateur nécessaires pour accéder à cette interface.
        </p>
        {onSwitchToFrontend && (
          <button
            onClick={onSwitchToFrontend}
            className="px-6 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm transition-all cursor-pointer shadow-md"
          >
            Retourner au site public
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-6 animate-in fade-in duration-200">
      {/* Admin Executive Header / Top Bar (ANOM-MOY-01 : sans overflow-hidden pour ne pas rogner le menu notifications) */}
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 text-white rounded-3xl p-6 sm:p-7 border border-slate-800 shadow-xl relative">
        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {isSuper ? (
                <>
                  <span className="bg-amber-400 text-slate-950 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full tracking-wider flex items-center gap-1 shadow-sm">
                    <Crown className="w-3.5 h-3.5 fill-slate-950" />
                    SUPER ADMIN Cockpit
                  </span>
                  <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-extrabold px-2 py-0.5 rounded-full">
                    Contrôle Total (Partenaires, Forfaits & Boosters)
                  </span>
                </>
              ) : (
                <>
                  <span className="bg-indigo-600 text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full tracking-wider flex items-center gap-1 shadow-sm">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Console de Modération Admin
                  </span>
                  <span className="bg-slate-700/60 text-slate-300 border border-slate-600 text-[10px] font-semibold px-2 py-0.5 rounded-full">
                    Modérateur Connecté
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-3">
              <BizboosterLogo variant="mark" iconSize={38} className="shrink-0" />
              <div>
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-2 flex-wrap">
                  <span>BIZBOOSTER</span>
                  <span className="text-xs text-emerald-400 font-bold bg-emerald-950/80 border border-emerald-700/60 px-2 py-0.5 rounded-full">
                    {isSuper ? 'Super Administration' : 'Panneau de Modération'}
                  </span>
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 mt-0.5 max-w-2xl">
                  {isSuper
                    ? "Modération complète, gestion des partenaires VIP, forfaits abonnements, attribution des boosters et observatoire du marché."
                    : "Modération des annonces, contrôle d'identité KYC, observatoire marché en direct et traitement des signalements de fraude."}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Admin Inbox Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsAdminNotifOpen((v) => !v)}
                className="relative px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                aria-label="Notifications administrateur"
              >
                <Bell className="w-4 h-4 text-emerald-400" />
                {unreadAdminNotifCount > 0 && (
                  <span className="bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                    {unreadAdminNotifCount > 99 ? '99+' : unreadAdminNotifCount}
                  </span>
                )}
              </button>
              {isAdminNotifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl z-60 overflow-hidden">
                  <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between">
                    <span className="text-xs font-black">Boîte de réception Admin</span>
                    <div className="flex items-center gap-2">
                      {unreadAdminNotifCount > 0 && onMarkAllAdminNotificationsRead && (
                        <button
                          type="button"
                          onClick={() => { void onMarkAllAdminNotificationsRead(); }}
                          className="text-[10px] font-bold text-emerald-300 hover:text-emerald-200 cursor-pointer"
                        >
                          Tout lire
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsAdminNotifOpen(false)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                    {adminNotifications.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">Aucune notification admin.</p>
                    ) : (
                      adminNotifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (!n.isRead && onMarkAdminNotificationRead) {
                              void onMarkAdminNotificationRead(n.id);
                            }
                            if (n.type === 'EMPLOYER_PENDING') {
                              setActiveTab('ADVERTISERS');
                              setAdvKycFilter('EMPLOYER_PENDING');
                            } else if (n.type === 'KYC_PENDING') {
                              setActiveTab('ADVERTISERS');
                              setAdvKycFilter('PENDING');
                            } else if (n.type === 'NEW_REPORT') {
                              setActiveTab('REPORTS');
                            } else if (n.type === 'PAYMENT_NEEDS_REVIEW' && isSuper) {
                              setActiveTab('PAYMENTS');
                            } else if (n.type === 'AD_PENDING_REVIEW') {
                              setActiveTab('MODERATION');
                            }
                            setIsAdminNotifOpen(false);
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors cursor-pointer space-y-0.5 ${
                            n.isRead ? 'opacity-70' : 'bg-emerald-50/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-black text-slate-900 truncate">{n.title}</span>
                            {!n.isRead && <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />}
                          </div>
                          <p className="text-[11px] text-slate-600 line-clamp-2">{n.message}</p>
                          <span className="text-[10px] text-slate-400">
                            {new Date(n.timestamp).toLocaleString('fr-FR')}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Attention signal for pending identity submissions (Point 6) */}
            {pendingKycCount > 0 && (
              <button
                onClick={() => {
                  setActiveTab('ADVERTISERS');
                  setAdvKycFilter('PENDING');
                }}
                className="px-3.5 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/50 rounded-xl text-xs font-black transition-all flex items-center gap-2 animate-pulse cursor-pointer shadow-sm"
                title="Cliquer pour examiner les pièces d'identité en attente"
              >
                <Clock className="w-4 h-4 text-amber-400" />
                <span>{pendingKycCount} KYC en attente</span>
              </button>
            )}

            {pendingEmployerCount > 0 && (
              <button
                onClick={() => {
                  setActiveTab('ADVERTISERS');
                  setAdvKycFilter('EMPLOYER_PENDING');
                }}
                className="px-3.5 py-2 bg-blue-500/20 hover:bg-blue-500/30 text-blue-200 border border-blue-400/50 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer shadow-sm"
                title="Cliquer pour examiner les dossiers Employeur / Entreprise en attente"
              >
                <Building2 className="w-4 h-4 text-blue-300" />
                <span>{pendingEmployerCount} Employeur{pendingEmployerCount > 1 ? 's' : ''}</span>
              </button>
            )}

            {isSuper && (
              <button
                type="button"
                onClick={handleToggleComingSoon}
                disabled={isTogglingComingSoon}
                className={`px-3.5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer shadow-sm border disabled:opacity-60 disabled:cursor-not-allowed ${
                  comingSoonMode
                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700'
                }`}
                title={
                  comingSoonMode
                    ? 'Cliquer pour désactiver le mode « Bientôt en ligne » et rouvrir le site public'
                    : 'Cliquer pour fermer le site public et afficher la page « Bientôt en ligne »'
                }
              >
                {isTogglingComingSoon ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : comingSoonMode ? (
                  <Lock className="w-4 h-4 text-slate-950" />
                ) : (
                  <Globe className="w-4 h-4 text-emerald-400" />
                )}
                <span>{comingSoonMode ? 'Bientôt en ligne' : 'Site Public'}</span>
                <span
                  className={`text-[9px] px-1.5 py-0.5 rounded-full font-black uppercase ${
                    comingSoonMode ? 'bg-slate-950 text-amber-300' : 'bg-emerald-600 text-white'
                  }`}
                >
                  {comingSoonMode ? 'ON' : 'LIVE'}
                </span>
              </button>
            )}

            <button
              onClick={onSwitchToFrontend}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold transition-all shadow-md flex items-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-4 h-4 text-emerald-200" />
              <span>Ouvrir l'App Frontend Client</span>
            </button>

            {/* Red Logout Button (Point 9) */}
            <button
              onClick={handleAdminLogout}
              className="px-3.5 py-2.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white rounded-xl text-xs font-black transition-all shadow-sm border border-red-500 flex items-center gap-1.5 cursor-pointer"
              title="Se déconnecter de l'administration"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Déconnexion</span>
            </button>
          </div>
        </div>

        {/* Tab Navigation inside Admin Application */}
        <div className="flex flex-wrap items-center gap-2 mt-6 pt-5 border-t border-slate-800/80">
          {/* TAB 1: MODERATION QUEUE */}
          <button
            onClick={() => setActiveTab('MODERATION')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
              activeTab === 'MODERATION'
                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md'
                : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <FileCheck className="w-4 h-4" />
            <span>File de Modération</span>
            {stats.pending > 0 && (
              <span
                className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                  activeTab === 'MODERATION' ? 'bg-slate-950 text-amber-400' : 'bg-amber-500 text-slate-950'
                }`}
              >
                {stats.pending}
              </span>
            )}
          </button>

          {/* TAB 2: OBSERVATOIRE MARCHÉ */}
          <button
            onClick={() => setActiveTab('OBSERVATOIRE')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
              activeTab === 'OBSERVATOIRE'
                ? 'bg-emerald-500 text-white border-emerald-400 shadow-md'
                : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Observatoire Marché & BI</span>
            <span className="bg-emerald-400/20 text-emerald-300 text-[10px] px-1.5 py-0.2 rounded-full font-bold">
              Chiffres Exacts
            </span>
          </button>

          {/* TAB 3: ADVERTISERS DIRECTORY with KYC signal (Point 6) */}
          <button
            onClick={() => setActiveTab('ADVERTISERS')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
              activeTab === 'ADVERTISERS'
                ? 'bg-indigo-500 text-white border-indigo-400 shadow-md'
                : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Répertoire Annonceurs ({users.length})</span>
            {pendingKycCount > 0 && (
              <span
                className={`text-[10px] font-black px-2 py-0.5 rounded-full animate-pulse flex items-center gap-1 ${
                  activeTab === 'ADVERTISERS' ? 'bg-slate-950 text-amber-300' : 'bg-amber-400 text-slate-950'
                }`}
                title={`${pendingKycCount} pièce(s) d'identité en attente d'examen`}
              >
                <Clock className="w-2.5 h-2.5" />
                <span>{pendingKycCount} KYC</span>
              </span>
            )}
            {pendingEmployerCount > 0 && (
              <span
                className={`text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-1 ${
                  activeTab === 'ADVERTISERS' ? 'bg-slate-950 text-indigo-300' : 'bg-indigo-500 text-white'
                }`}
                title={`${pendingEmployerCount} dossier(s) Employeur en attente d'examen`}
              >
                <Building2 className="w-2.5 h-2.5" />
                <span>{pendingEmployerCount} Entr.</span>
              </span>
            )}
          </button>

          {/* TAB 4: FRAUD REPORTS */}
          <button
            onClick={() => setActiveTab('REPORTS')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border ${
              activeTab === 'REPORTS'
                ? 'bg-red-500 text-white border-red-400 shadow-md'
                : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            <span>Signalements & Fraude</span>
            {reportStats.pending > 0 && (
              <span
                className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                  activeTab === 'REPORTS' ? 'bg-slate-950 text-red-300' : 'bg-red-500 text-white'
                }`}
              >
                {reportStats.pending} à traiter
              </span>
            )}
          </button>

          {/* TAB 5: SCALABILITY AUDIT */}
          <button
            onClick={() => setActiveTab('SCALABILITY')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
              activeTab === 'SCALABILITY'
                ? 'bg-purple-500 text-white border-purple-400 shadow-md'
                : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <Server className="w-4 h-4" />
            <span>Capacité & Scalabilité</span>
            {isSuper && quotaComparison.isAnyQuotaExceeded && (
              <span className="bg-red-500 text-white text-[10px] font-black px-1.5 py-0.2 rounded-full animate-pulse flex items-center gap-1">
                <span>Dépassement</span>
              </span>
            )}
          </button>

          {/* TAB 6: PASSERELLE DE PAIEMENT (MYPVIT PAR DÉFAUT + SINGPAY) */}
          {isSuper && (() => {
            const isMypvitDefault = defaultGateway === 'mypvit';
            const activeConfigured = isMypvitDefault
              ? mypvitConfig.isConfigured
              : Boolean(gatewayConfig.clientId && (gatewayConfig.hasClientSecret || gatewayConfig.clientSecret));
            const activeLive = isMypvitDefault ? mypvitConfig.isLive : gatewayConfig.isLive;
            return (
              <button
                onClick={() => setActiveTab('PAYMENTS')}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
                  activeTab === 'PAYMENTS'
                    ? 'bg-blue-600 text-white border-blue-500 shadow-md'
                    : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
                }`}
              >
                <Smartphone className="w-4 h-4" />
                <span>Passerelle {isMypvitDefault ? 'myPvit' : 'SingPay'}</span>
                <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                  activeConfigured && activeLive
                    ? 'bg-emerald-400 text-slate-950'
                    : activeConfigured
                    ? 'bg-slate-300 text-slate-900'
                    : 'bg-amber-400 text-slate-950 animate-pulse'
                }`}>
                  {activeConfigured
                    ? activeLive
                      ? 'Passerelle Active'
                      : 'En pause'
                    : 'À configurer'}
                </span>
              </button>
            );
          })()}

          {/* TAB 7: AUTHENTIFICATION SMS INFOBIP (SUPER ADMIN UNIQUEMENT) */}
          {isSuper && (
            <button
              onClick={() => setActiveTab('INFOBIP')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
                activeTab === 'INFOBIP'
                  ? 'bg-indigo-600 text-white border-indigo-500 shadow-md'
                  : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>SMS & App Check</span>
            </button>
          )}

          {/* TAB 8: PROMOTIONS & COUPONS (SUPER ADMIN UNIQUEMENT) */}
          {isSuper && (
            <button
              onClick={() => setActiveTab('PROMOTIONS')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
                activeTab === 'PROMOTIONS'
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md'
                  : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
              }`}
            >
              <Tag className="w-4 h-4" />
              <span>Promotions</span>
              <span
                className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                  activeTab === 'PROMOTIONS' ? 'bg-slate-950 text-emerald-400' : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {promotions.filter((p) => p.isActive).length} ON
              </span>
            </button>
          )}

          {/* TAB 9: JOURNAL D'ACTIVITÉ HOLISTIQUE (TOUS ADMINS, LOGS SENSIBLES SUPER ADMIN UNIQUEMENT) */}
          <button
            onClick={() => setActiveTab('JOURNAL')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 border cursor-pointer ${
              activeTab === 'JOURNAL'
                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md'
                : 'bg-slate-900/80 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <Activity className="w-4 h-4" />
            <span>Journal d&apos;Activité</span>
            <span
              className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                activeTab === 'JOURNAL' ? 'bg-slate-950 text-amber-400' : 'bg-slate-800 text-slate-300'
              }`}
            >
              {activityLogs.filter((e) => (isSuper ? true : !e.sensitive)).length}
            </span>
          </button>
        </div>
      </div>

      {/* BANNIÈRE SUPER ADMIN : MODE BIENTÔT EN LIGNE ACTIF */}
      {isSuper && comingSoonMode && (
        <div className="bg-gradient-to-r from-amber-500/15 via-amber-400/10 to-slate-900 border-2 border-amber-400/60 rounded-2xl px-5 py-4 shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-400 text-slate-950 shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-black uppercase tracking-wider text-amber-900 bg-amber-300 px-2 py-0.5 rounded-full">
                  Mode « Bientôt en ligne » actif
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-slate-800 mt-1">
                Le site public affiche actuellement la page d’attente à tous les visiteurs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleComingSoon}
            disabled={isTogglingComingSoon}
            className="px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 text-amber-300 text-xs font-black transition-all cursor-pointer shrink-0 disabled:opacity-60"
          >
            {isTogglingComingSoon ? 'Mise à jour...' : 'Mettre le site en ligne'}
          </button>
        </div>
      )}

      {/* POINT 4: NOTIFICATION SUPER ADMIN EN CAS DE DÉPASSEMENT DES QUOTAS DU PLAN GRATUIT FIREBASE */}
      {isSuper && quotaComparison.isAnyQuotaExceeded && (
        <div className="bg-linear-to-r from-red-950 via-rose-900 to-amber-950 border-2 border-red-500/70 rounded-3xl p-5 shadow-xl text-white space-y-3">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-red-500/20 rounded-2xl text-red-300 border border-red-400/50 shrink-0 mt-0.5">
                <ShieldAlert className="w-6 h-6 text-red-300 animate-pulse" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="bg-red-600 text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full tracking-wider">
                    Dépassement Quota Firebase Spark
                  </span>
                  <span className="bg-amber-400/20 text-amber-300 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-400/30">
                    Facturation Blaze Requise
                  </span>
                  <span className="text-[11px] text-slate-300 font-bold">
                    Super Admin Uniquement
                  </span>
                </div>
                <h3 className="text-base sm:text-lg font-black text-white">
                  Frais supplémentaires cumulés à régler : ${(quotaComparison.totalAccruedCostUSD ?? 0).toFixed(2)} USD (${(quotaComparison.totalAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA)
                </h3>
                <div className="flex flex-wrap gap-2 text-xs text-rose-200 pt-0.5">
                  {quotaComparison.alerts.map((al, idx) => (
                    <span key={idx} className="bg-black/40 px-2 py-0.5 rounded-md border border-white/10 font-medium">
                      ⚠️ {al}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <button
              onClick={() => setActiveTab('SCALABILITY')}
              className="px-4 py-2.5 bg-white hover:bg-slate-100 text-rose-950 rounded-xl text-xs font-black shadow-lg transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Server className="w-4 h-4 text-rose-700" />
              <span>Consulter l'audit Capacité & Frais</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* VIEW 1: OBSERVATOIRE MARCHÉ EN DIRECT (STRICTLY RESERVED TO ADMIN) */}
      {activeTab === 'OBSERVATOIRE' && (
        <div className="space-y-4">
          <RealTimeAnalytics ads={ads} users={users} payments={payments} />
        </div>
      )}

      {/* VIEW 2: MODERATION QUEUE */}
      {activeTab === 'MODERATION' && (
        <div className="space-y-4">
          {/* Quick Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div
              onClick={() => setStatusFilter('PENDING')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                statusFilter === 'PENDING'
                  ? 'bg-amber-500/10 border-amber-500 text-slate-900 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-amber-700 font-bold mb-1">
                <span>En attente</span>
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-amber-600">
                {stats.pending}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">À traiter au total</span>
            </div>

            {/* Requirement 2: Validations Prioritaires Quick Card */}
            <div
              onClick={() => setStatusFilter('PRIORITY')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                statusFilter === 'PRIORITY'
                  ? 'bg-amber-400/20 border-amber-500 text-slate-900 shadow-xs ring-2 ring-amber-400/30'
                  : 'bg-amber-50/60 border-amber-300/80 hover:border-amber-400'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-amber-900 font-black mb-1">
                <span className="flex items-center gap-1">⚡ Priorités (Pro+)</span>
                <Sparkles className="w-4 h-4 text-amber-600 fill-amber-500" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-amber-700">
                {stats.priority}
              </div>
              <span className="text-[10px] text-amber-800 font-bold">Pro, Élite, Business</span>
            </div>

            <div
              onClick={() => setStatusFilter('ACTIVE')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                statusFilter === 'ACTIVE'
                  ? 'bg-emerald-500/10 border-emerald-500 text-slate-900 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-emerald-700 font-bold mb-1">
                <span>En ligne (Actives)</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-emerald-600">
                {stats.active}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Visibles sur le frontend</span>
            </div>

            <div
              onClick={() => setStatusFilter('REJECTED')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                statusFilter === 'REJECTED'
                  ? 'bg-red-500/10 border-red-500 text-slate-900 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-red-700 font-bold mb-1">
                <span>Annonces Rejetées</span>
                <XCircle className="w-4 h-4 text-red-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-red-600">
                {stats.rejected}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Avec motif de refus</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
              <div className="flex items-center justify-between text-xs text-indigo-700 font-bold mb-1">
                <span>Recettes Mobile Money</span>
                <DollarSign className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-xl sm:text-2xl font-black text-slate-900">
                {formatFCFA(stats.totalRevenue)}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Airtel & Moov encaissés</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
              <div className="flex items-center justify-between text-xs text-blue-700 font-bold mb-1">
                <span>Audience (Vues)</span>
                <Eye className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-xl sm:text-2xl font-black text-blue-700 font-mono">
                {stats.totalViews.toLocaleString('fr-FR')}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Total vues enregistrées</span>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-500 mr-1">Filtrer statut :</span>
              <button
                onClick={() => setStatusFilter('PENDING')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'PENDING'
                    ? 'bg-amber-500 text-slate-950 shadow-xs font-black'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>En attente</span>
                <span className="bg-slate-900 text-white text-[10px] px-1.5 py-0.2 rounded-full">
                  {stats.pending}
                </span>
              </button>

              {/* Requirement 2: Rubrique Validations Prioritaires */}
              <button
                onClick={() => setStatusFilter('PRIORITY')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'PRIORITY'
                    ? 'bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 shadow-xs font-black ring-2 ring-amber-400/40'
                    : 'bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-600 fill-amber-500" />
                <span>⚡ Validations prioritaires</span>
                <span className="bg-slate-950 text-amber-300 text-[10px] font-black px-1.5 py-0.2 rounded-full">
                  {stats.priority}
                </span>
              </button>

              <button
                onClick={() => setStatusFilter('ACTIVE')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'ACTIVE'
                    ? 'bg-emerald-600 text-white shadow-xs font-bold'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>En ligne ({stats.active})</span>
              </button>

              <button
                onClick={() => setStatusFilter('REJECTED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'REJECTED'
                    ? 'bg-red-600 text-white shadow-xs font-bold'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>Rejetées ({stats.rejected})</span>
              </button>

              <button
                onClick={() => setStatusFilter('SUSPENDED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'SUSPENDED'
                    ? 'bg-orange-600 text-white shadow-xs font-bold'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>Suspendues ({stats.suspended})</span>
              </button>

              <button
                onClick={() => setStatusFilter('EXPIRED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'EXPIRED'
                    ? 'bg-slate-600 text-white shadow-xs font-bold'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>Expirées ({stats.expired})</span>
              </button>

              <button
                onClick={() => setStatusFilter('PENDING_PAYMENT')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === 'PENDING_PAYMENT'
                    ? 'bg-amber-700 text-white shadow-xs font-bold'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>Paiement requis ({stats.pendingPayment})</span>
              </button>

              <button
                onClick={() => setStatusFilter('ALL')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  statusFilter === 'ALL'
                    ? 'bg-slate-900 text-white shadow-xs font-bold'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Toutes ({stats.total})
              </button>

              {/* Point 3: SUPER ADMIN One-Click Test Ads Toggle */}
              {isSuper && (
                <button
                  type="button"
                  onClick={handleToggleTestAds}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-xs border ${
                    showTestAds
                      ? 'bg-purple-100 text-purple-900 border-purple-300 hover:bg-purple-200'
                      : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                  }`}
                  title={
                    showTestAds
                      ? '1 clic pour masquer toutes les annonces tests'
                      : '1 clic pour afficher toutes les annonces tests'
                  }
                >
                  <FlaskConical className={`w-3.5 h-3.5 ${showTestAds ? 'text-purple-700' : 'text-slate-400'}`} />
                  <span>
                    {showTestAds
                      ? `🧪 Annonces Tests : Affichées (${testAdsCount})`
                      : `🧪 Annonces Tests : Masquées (${testAdsCount})`}
                  </span>
                  <span
                    className={`text-[9px] px-1.5 py-0.2 rounded-full font-black uppercase ${
                      showTestAds ? 'bg-purple-700 text-white' : 'bg-slate-600 text-white'
                    }`}
                  >
                    {showTestAds ? 'ON' : 'OFF'}
                  </span>
                </button>
              )}
            </div>

            {/* Controls: Trier par & Search in moderation */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              {/* Requirement 5: Option Trier par */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-500 whitespace-nowrap">Trier par :</span>
                <select
                  value={moderationSortBy}
                  onChange={(e) => setModerationSortBy(e.target.value as ModerationSortOption)}
                  className="text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden cursor-pointer"
                >
                  <option value="DATE_DESC">Date (Plus récentes)</option>
                  <option value="DATE_ASC">Date (Plus anciennes - FIFO)</option>
                  <option value="PRIORITY_TIER">⚡ Forfait (Business &gt; Élite &gt; Pro)</option>
                  <option value="PRICE_DESC">Prix (Plus élevé d'abord)</option>
                  <option value="PRICE_ASC">Prix (Plus bas d'abord)</option>
                  <option value="REPORTS_DESC">Signalements (Fraude)</option>
                </select>
              </div>

              {/* Search in moderation */}
              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Chercher par titre, ville, tel..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* List of Ads in Moderation */}
          {filteredAds.length > 0 ? (
            <div className="space-y-4">
              {filteredAds.slice(0, visibleAdsCount).map((ad) => {
                const isPending = ad.status === 'PENDING_REVIEW' || !!ad.pendingExtension;
                const isActive = ad.status === 'ACTIVE';
                const isRejected = ad.status === 'REJECTED';
                const isSuspended = ad.status === 'SUSPENDED';
                const isExpired = ad.status === 'EXPIRED';
                const isPendingPayment = ad.status === 'PENDING_PAYMENT';
                const isPriorityAd = isAdPriorityUser(ad);

                return (
                  <div
                    key={ad.id}
                    className={`bg-white rounded-2xl border p-5 shadow-xs transition-all flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5 ${
                      isPriorityAd && isPending
                        ? 'border-amber-400 ring-2 ring-amber-400/30 bg-amber-50/10'
                        : isPending
                        ? 'border-amber-300 ring-2 ring-amber-400/20'
                        : isRejected
                        ? 'border-red-200 bg-red-50/20'
                        : 'border-slate-200'
                    }`}
                  >
                    {/* Left: Thumbnail & Details */}
                    <div className="flex flex-col sm:flex-row items-start gap-4 flex-1">
                      <div className="w-full sm:w-36 h-28 rounded-xl overflow-hidden bg-slate-100 shrink-0 relative">
                        <img
                          src={getAdCoverImage(ad)}
                          alt={ad.title || 'Annonce'}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                        {(ad.images?.length || 0) > 1 && (
                          <span className="absolute bottom-1 right-1 bg-slate-900/80 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">
                            +{(ad.images?.length || 1) - 1} photos
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5 flex-1">
                        {/* Status + Category + Transaction Tag + Priority Tag */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isPending && (
                            <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <Clock className="w-3 h-3 text-amber-700" />
                              En attente de validation
                            </span>
                          )}
                          {isPriorityAd && isPending && (
                            <span className="bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 font-black text-[10px] uppercase px-2 py-0.5 rounded-sm flex items-center gap-1 shadow-2xs border border-amber-300">
                              <Sparkles className="w-3 h-3 fill-slate-950" />
                              <span>⚡ Validation prioritaire ({ad.ownerTier || users.find((u) => u.id === ad.userId)?.subscriptionTier || 'PRO'})</span>
                            </span>
                          )}
                          {isActive && (
                            <span className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                              En Ligne sur Frontend
                            </span>
                          )}
                          {ad.pendingExtension && (
                            <span className="bg-purple-100 text-purple-900 border border-purple-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1 shadow-2xs">
                              <Clock className="w-3 h-3 text-purple-700" />
                              Extension payée en attente ({ad.pendingExtension.days || 30}j)
                            </span>
                          )}
                          {isRejected && (
                            <span className="bg-red-100 text-red-900 border border-red-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <XCircle className="w-3 h-3 text-red-700" />
                              Rejetée
                            </span>
                          )}
                          {isSuspended && (
                            <span className="bg-orange-100 text-orange-900 border border-orange-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <Ban className="w-3 h-3 text-orange-700" />
                              Suspendue
                            </span>
                          )}
                          {isExpired && (
                            <span className="bg-slate-200 text-slate-800 border border-slate-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <Clock className="w-3 h-3 text-slate-600" />
                              Expirée
                            </span>
                          )}
                          {isPendingPayment && (
                            <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <Coins className="w-3 h-3 text-amber-700" />
                              Paiement en attente
                            </span>
                          )}

                          {isTestAd(ad) && (
                            <span className="bg-purple-100 text-purple-900 border border-purple-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                              <FlaskConical className="w-3 h-3 text-purple-700" />
                              Test
                            </span>
                          )}

                          {(() => {
                            const badge = getAdTransactionBadge(ad);
                            return (
                              <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-sm ${badge.badgeClass}`}>
                                {badge.label}
                              </span>
                            );
                          })()}

                          <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-sm">
                            {ad.mainCategory}
                          </span>

                          {(ad.reportsCount ?? 0) > 0 && (
                            <span className="bg-red-500 text-white text-[10px] font-black uppercase px-2 py-0.5 rounded-full flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              {ad.reportsCount} signalement(s)
                            </span>
                          )}
                        </div>

                        {/* Title & Price */}
                        <h3
                          className="font-extrabold text-base text-slate-900 hover:text-emerald-700 cursor-pointer"
                          onClick={() => onSelectAdDetail(ad)}
                        >
                          {ad.title}
                        </h3>

                        {!isBuildingSectorJobAd(ad) && (
                          <div className="text-emerald-700 font-black text-sm">
                            {formatAdPrice(ad)}
                            {ad.priceUnit && ad.priceUnit !== 'total' && (
                              <span className="text-xs text-slate-500 font-medium">/{ad.priceUnit}</span>
                            )}
                          </div>
                        )}

                        {/* Meta info: Location + Advertiser contact + Views */}
                        <div className="flex flex-wrap items-center gap-y-1 gap-x-3 text-xs text-slate-500">
                          {ad.location && (
                            <span className="flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-slate-400" />
                              {ad.location.city} ({ad.location.neighborhood})
                            </span>
                          )}

                          <span className="flex items-center gap-1 font-semibold text-slate-700">
                            <Smartphone className="w-3 h-3 text-emerald-600" />
                            {ad.contactPhone} ({ad.contactName})
                          </span>

                          <span className="flex items-center gap-1 font-bold text-blue-700 bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-md">
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            <span>{ad.viewsCount || 0} vue{(ad.viewsCount || 0) > 1 ? 's' : ''}</span>
                          </span>

                          <span className="text-slate-400">
                            Paiement : <strong>{formatFCFA(ad.paidAmount)}</strong> ({ad.paymentMethod || 'Exonération / Direct'} - Réf: {ad.transactionRef || 'N/A'})
                          </span>
                        </div>

                        {/* Rejection reason banner if rejected */}
                        {isRejected && ad.moderationReason && (
                          <div className="mt-2 p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
                            <strong>Motif du rejet notifié :</strong> {ad.moderationReason}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right: Actions */}
                    <div className="flex flex-wrap lg:flex-col items-center justify-end gap-2 w-full lg:w-auto shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                      <button
                        onClick={() => onSelectAdDetail(ad)}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Examiner</span>
                      </button>

                      {/* B-11 : Traitement scindé entre prolongation payée et approbation classique */}
                      {ad.pendingExtension ? (
                        <>
                          <button
                            disabled={busyIds.has(ad.id)}
                            onClick={() => handleApproveAdWithBusy(ad.id)}
                            className="px-3.5 py-2 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                            title="Valider la prolongation et prolonger l'échéance"
                          >
                            <Check className="w-4 h-4" />
                            <span>{busyIds.has(ad.id) ? 'Validation...' : "Valider l'extension"}</span>
                          </button>
                          <button
                            disabled={busyIds.has(ad.id)}
                            onClick={() => setRejectingExtensionAd(ad)}
                            className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                            title="Refuser la prolongation (l'annonce reste en ligne)"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Refuser l'extension</span>
                          </button>
                          <button
                            disabled={busyIds.has(ad.id)}
                            onClick={() => {
                              setAdActionMode(onSuspendAd ? 'SUSPEND' : 'REJECT');
                              setRejectingAd(ad);
                              setRejectReason(PRESET_REASONS[1]);
                            }}
                            className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                            title="Suspendre l'annonce entière"
                          >
                            Suspendre l'annonce
                          </button>
                        </>
                      ) : isPending ? (
                        <>
                          <button
                            disabled={busyIds.has(ad.id)}
                            onClick={() => handleApproveAdWithBusy(ad.id)}
                            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                            <span>{busyIds.has(ad.id) ? 'Approbation...' : 'Approuver & Publier'}</span>
                          </button>

                          <button
                            disabled={busyIds.has(ad.id)}
                            onClick={() => {
                              setAdActionMode('REJECT');
                              setRejectingAd(ad);
                              setRejectReason(PRESET_REASONS[0]);
                            }}
                            className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-xl text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Rejeter</span>
                          </button>

                          {onRequestAdChanges && (
                            <button
                              disabled={busyIds.has(ad.id)}
                              onClick={() => {
                                setAdActionMode('CHANGES');
                                setRejectingAd(ad);
                                setRejectReason('Merci de compléter ou corriger les informations de votre annonce.');
                              }}
                              className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                            >
                              Demander modif.
                            </button>
                          )}
                        </>
                      ) : isActive ? (
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            disabled={busyIds.has(ad.id)}
                            onClick={() => {
                              setAdActionMode(onSuspendAd ? 'SUSPEND' : 'REJECT');
                              setRejectingAd(ad);
                              setRejectReason(PRESET_REASONS[1]);
                            }}
                            className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                          >
                            Suspendre
                          </button>
                          {onHideAd && (
                            <button
                              disabled={busyIds.has(ad.id)}
                              onClick={() => {
                                setAdActionMode('HIDE');
                                setRejectingAd(ad);
                                setRejectReason('Annonce masquée temporairement par la modération.');
                              }}
                              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                            >
                              Masquer
                            </button>
                          )}
                        </div>
                      ) : (ad.status === 'SUSPENDED' || ad.status === 'REJECTED') && onRestoreAd ? (
                        <button
                          disabled={busyIds.has(ad.id)}
                          onClick={async () => {
                            setBusy(ad.id, true);
                            try {
                              await onRestoreAd(ad.id, ad.paymentVerified ? 'ACTIVE' : 'PENDING_REVIEW');
                            } finally {
                              setBusy(ad.id, false);
                            }
                          }}
                          className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                        >
                          Restaurer
                        </button>
                      ) : null}

                      <button
                        disabled={busyIds.has(ad.id)}
                        onClick={() => onDeleteAd(ad.id)}
                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors cursor-pointer"
                        title="Supprimer définitivement"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredAds.length > visibleAdsCount && (
                <div className="text-center pt-4">
                  <button
                    onClick={() => setVisibleAdsCount((prev) => prev + 50)}
                    className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition-colors shadow-xs cursor-pointer"
                  >
                    Charger 50 annonces supplémentaires ({visibleAdsCount} affichées sur {filteredAds.length})
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-10 text-center border border-slate-200">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h4 className="font-extrabold text-slate-800 text-sm">
                Aucune annonce dans cette catégorie de modération
              </h4>
              <p className="text-xs text-slate-500 mt-1">
                Toutes les annonces soumises ont été traitées ou correspondent à d'autres filtres.
              </p>
            </div>
          )}

          {/* Journaux récents de modération & d'audit */}
          {moderationLogs.length > 0 && (
            <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-600" />
                  <span>Derniers journaux de modération ({moderationLogs.length})</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setActiveTab('JOURNAL')}
                  className="text-xs font-extrabold text-indigo-700 hover:text-indigo-900 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Ouvrir le Journal holistique</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                {moderationLogs.slice(0, 20).map((log) => (
                  <div key={log.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900">{log.action}</span>
                      {log.adTitle && <span className="text-slate-600"> · {log.adTitle}</span>}
                      {log.reason && <span className="text-slate-500 italic"> — {log.reason}</span>}
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0 font-mono">
                      {log.timestamp
                        ? new Date(
                            typeof (log.timestamp as any)?.toMillis === 'function'
                              ? (log.timestamp as any).toMillis()
                              : typeof (log.timestamp as any)?.seconds === 'number'
                                ? (log.timestamp as any).seconds * 1000
                                : log.timestamp
                          ).toLocaleString('fr-FR')
                        : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: ADVERTISERS DIRECTORY (REPERTOIRE ANNONCEURS) */}
      {activeTab === 'ADVERTISERS' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" />
                <h3 className="font-black text-lg text-slate-900">
                  Répertoire Complet des Annonceurs Inscrits
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {isSuper
                  ? "Gestion des comptes, vérification KYC, forfaits abonnements et gestion des partenaires VIP."
                  : "Gestion des comptes annonceurs et vérification des pièces d'identité KYC."}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 px-3 py-1.5 rounded-xl">
                {users.length} annonceur{users.length > 1 ? 's' : ''} enregistré{users.length > 1 ? 's' : ''}
              </span>
            </div>
          </div>

          {/* Filters & Search for advertisers */}
          <div className="flex flex-col md:flex-row items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-1.5 w-full md:w-auto">
              <span className="text-xs font-bold text-slate-500 mr-1">Filtre :</span>
              <button
                onClick={() => setAdvKycFilter('ALL')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  advKycFilter === 'ALL' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                Tous ({users.length})
              </button>
              {isSuper && (
                <button
                  onClick={() => setAdvKycFilter('EXEMPT')}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                    advKycFilter === 'EXEMPT' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
                  }`}
                >
                  ⭐ Exonérés VIP ({users.filter((u) => u.exemptFromPaymentAndKyc || u.isExempt).length})
                </button>
              )}
              <button
                onClick={() => setAdvKycFilter('PENDING')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  advKycFilter === 'PENDING' ? 'bg-blue-600 text-white font-black' : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                ⏳ KYC À Valider ({users.filter((u) => u.idVerificationStatus === 'PENDING').length})
              </button>
              <button
                onClick={() => setAdvKycFilter('EMPLOYER_PENDING')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  advKycFilter === 'EMPLOYER_PENDING' ? 'bg-blue-600 text-white font-black' : 'bg-white text-blue-700 hover:bg-blue-50 border border-blue-200'
                }`}
              >
                🏢 Employeurs À Valider ({pendingEmployerCount})
              </button>
              <button
                onClick={() => setAdvKycFilter('VERIFIED')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  advKycFilter === 'VERIFIED' ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                ✓ KYC Validés ({users.filter((u) => u.idVerificationStatus === 'VERIFIED').length})
              </button>
              <button
                onClick={() => setAdvKycFilter('REJECTED')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  advKycFilter === 'REJECTED' ? 'bg-red-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                ✕ KYC Rejetés ({users.filter((u) => u.idVerificationStatus === 'REJECTED').length})
              </button>
              <button
                onClick={() => setAdvKycFilter('NOT_SUBMITTED')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  advKycFilter === 'NOT_SUBMITTED' ? 'bg-slate-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                Non soumis ({users.filter((u) => !u.idVerificationStatus || u.idVerificationStatus === 'NOT_SUBMITTED').length})
              </button>
            </div>

            {/* Point 4: Controls for Advertisers: Option Trier par & Search */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-500 whitespace-nowrap">Trier par :</span>
                <select
                  value={advSortBy}
                  onChange={(e) => setAdvSortBy(e.target.value as AdvertiserSortOption)}
                  className="text-xs font-bold bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer"
                >
                  <option value="DATE_DESC">Date (Plus récents inscrits)</option>
                  <option value="DATE_ASC">Date (Plus anciens inscrits)</option>
                  <option value="NAME_ASC">Nom (A → Z)</option>
                  <option value="TIER_DESC">⚡ Forfait (Business &gt; Élite &gt; Pro)</option>
                  <option value="ADS_DESC">Volume d'annonces (Actives)</option>
                  <option value="REVENUE_DESC">Dépenses (Total payé)</option>
                </select>
              </div>

              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={advSearchQuery}
                  onChange={(e) => setAdvSearchQuery(e.target.value)}
                  placeholder="Rechercher nom, téléphone..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* Advertisers Table */}
          {filteredUsers.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <th className="p-3 rounded-l-xl">Annonceur</th>
                    <th className="p-3">Numéro Gabon (+241)</th>
                    <th className="p-3">Annonces (Actives)</th>
                    <th className="p-3">Total Payé</th>
                    {isSuper && <th className="p-3">Statut Exonération</th>}
                    <th className="p-3">Forfait / Abonnement</th>
                    <th className="p-3">Boosters (max 20)</th>
                    <th className="p-3">Pièce d'Identité (KYC)</th>
                    {isSuper && <th className="p-3">Rôle Système</th>}
                    <th className="p-3 rounded-r-xl text-right">Actions {isSuper ? 'Superviseur' : 'Modérateur'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.slice(0, visibleUsersCount).map((u) => {
                    const isExempt = Boolean(u.exemptFromPaymentAndKyc || u.isExempt);
                    const kycStatus = u.idVerificationStatus || 'NOT_SUBMITTED';

                    // O-05 & S-16: Statistiques O(1) précalculées par userId
                    const userStats = userStatsMap.get(u.id) || { totalAds: 0, activeAds: 0, totalSpent: 0 };
                    const isStaff = isUserAdmin(u);

                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                        {/* Name & Role */}
                        <td className="p-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">
                              {(u.name || 'U').charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <span className="font-extrabold text-slate-900 block">{u.name}</span>
                              <span className="text-[10px] text-slate-400">
                                {isUserSuperAdmin(u) ? '👑 Super Admin' : isUserAdmin(u) ? '👑 Modérateur' : 'Annonceur'}
                                {u.createdAt ? ` • Inscrit le ${new Date(u.createdAt).toLocaleDateString('fr-FR')}` : ''}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Phone & Operator */}
                        <td className="p-3 font-mono">
                          <div className="font-bold text-slate-800">{u.contactPhone || u.phoneNumber || 'N/A'}</div>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.2 rounded inline-block mt-0.5 ${
                              u.operator === 'AIRTEL'
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : u.operator === 'MOOV'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {u.operator === 'AIRTEL'
                              ? 'Airtel Money'
                              : u.operator === 'MOOV'
                              ? 'Moov Money'
                              : 'Opérateur inconnu'}
                          </span>
                        </td>

                        {/* Ads Count */}
                        <td className="p-3">
                          <span className="font-bold text-slate-900">{userStats.totalAds}</span>
                          <span className="text-slate-400"> ({userStats.activeAds} en ligne)</span>
                        </td>

                        {/* Total Spent */}
                        <td className="p-3 font-mono font-bold text-slate-900">
                          {formatFCFA(userStats.totalSpent)}
                        </td>

                        {/* Exemption VIP Status (Super Admin Only) - Point 6: Not for moderators */}
                        {isSuper && (
                          <td className="p-3">
                            {isStaff ? (
                              <span className="text-slate-400 text-[10px] italic">
                                Non applicable (Équipe)
                              </span>
                            ) : isExempt ? (
                              <span className="bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                <Star className="w-3 h-3 text-amber-600 fill-amber-500" />
                                Exonéré VIP (Gratuit)
                              </span>
                            ) : (
                              <span className="bg-slate-100 text-slate-700 text-[10px] font-medium px-2 py-0.5 rounded-full">
                                Standard (Payant)
                              </span>
                            )}
                          </td>
                        )}

                        {/* Subscription Tier (Forfait) - Point 6: Not for moderators */}
                        <td className="p-3">
                          {isStaff ? (
                            <span className="text-slate-400 text-[10px] italic">
                              Non applicable (Équipe)
                            </span>
                          ) : (
                            <div className="space-y-1">
                              <div>
                                <span
                                  className={`text-[10px] font-black px-2 py-0.5 rounded-full inline-flex items-center gap-1 border ${
                                    u.subscriptionTier === 'BUSINESS'
                                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                                      : u.subscriptionTier === 'ELITE'
                                      ? 'bg-purple-100 text-purple-900 border-purple-300'
                                      : u.subscriptionTier === 'PRO'
                                      ? 'bg-blue-100 text-blue-900 border-blue-300'
                                      : 'bg-slate-100 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  {u.subscriptionTier === 'BUSINESS'
                                    ? '🥇 Business (10 ads)'
                                    : u.subscriptionTier === 'ELITE'
                                    ? '🥈 Élite (7 ads)'
                                    : u.subscriptionTier === 'PRO'
                                    ? '🥉 Pro (4 ads)'
                                    : 'Standard (0 gratuit)'}
                                </span>
                              </div>
                              {isSuper && onUpdateUserSubscription && (
                                <select
                                  value={u.subscriptionTier || 'STANDARD'}
                                  disabled={busyIds.has(u.id)}
                                  onChange={(e) => handleUpdateSubscriptionWithConfirm(u.id, u.name || u.contactPhone || 'Annonceur', u.subscriptionTier || 'STANDARD', e.target.value as SubscriptionTier)}
                                  className="text-[11px] font-bold bg-white border border-slate-300 rounded-lg px-2 py-1 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden cursor-pointer block disabled:opacity-50"
                                  title="Modifier ou révoquer le forfait d'abonnement (Super Admin)"
                                >
                                  <option value="STANDARD">Standard (Sans forfait)</option>
                                  <option value="PRO">Pro (4 annonces)</option>
                                  <option value="ELITE">Élite (7 annonces)</option>
                                  <option value="BUSINESS">Business (10 annonces)</option>
                                </select>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Boosters (Solde & Attribution max 20) - Point 6: Not for moderators */}
                        <td className="p-3">
                          {isStaff ? (
                            <span className="text-slate-400 text-[10px] italic">
                              Non applicable
                            </span>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1">
                                <span className="font-extrabold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md text-[11px]">
                                  ⚡ {u.freeBoostsRemaining || 0} / 20
                                </span>
                              </div>
                              {isSuper && onUpdateUserBoosters && (
                                <div className="flex items-center gap-1 pt-0.5">
                                  {[
                                    {
                                      label: '-',
                                      next: Math.max(0, (u.freeBoostsRemaining || 0) - 1),
                                      disabled: (u.freeBoostsRemaining || 0) <= 0,
                                      cls: 'w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 disabled:opacity-30 disabled:cursor-not-allowed font-black text-xs flex items-center justify-center cursor-pointer',
                                      title: 'Diminuer de 1 booster (Super Admin)',
                                    },
                                    {
                                      label: '+1',
                                      next: Math.min(20, (u.freeBoostsRemaining || 0) + 1),
                                      disabled: (u.freeBoostsRemaining || 0) >= 20,
                                      cls: 'w-6 h-6 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 disabled:opacity-30 disabled:cursor-not-allowed font-black text-xs flex items-center justify-center cursor-pointer border border-emerald-200',
                                      title: 'Ajouter 1 booster (Super Admin)',
                                    },
                                    {
                                      label: '+5',
                                      next: Math.min(20, (u.freeBoostsRemaining || 0) + 5),
                                      disabled: (u.freeBoostsRemaining || 0) >= 20,
                                      cls: 'px-1.5 h-6 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-800 disabled:opacity-30 disabled:cursor-not-allowed font-black text-[10px] flex items-center justify-center cursor-pointer border border-amber-200',
                                      title: 'Ajouter 5 boosters (max 20) (Super Admin)',
                                    },
                                  ].map((btn) => (
                                    <button
                                      key={btn.label}
                                      type="button"
                                      onClick={() =>
                                        setAlertModalConfig({
                                          isOpen: true,
                                          type: 'confirm',
                                          title: 'Modifier le solde de boosters ?',
                                          message: `Passer les boosters gratuits de "${u.name || u.contactPhone}" de ${u.freeBoostsRemaining || 0} à ${btn.next} ?`,
                                          confirmLabel: 'Confirmer',
                                          cancelLabel: 'Annuler',
                                          onConfirm: () => handleUpdateBoostersWithBusy(u.id, btn.next),
                                        })
                                      }
                                      disabled={busyIds.has(u.id) || btn.disabled}
                                      className={btn.cls}
                                      title={btn.title}
                                    >
                                      {btn.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* KYC Status & Thumbnail - Point 6: Not required for staff */}
                        <td className="p-3">
                          {isStaff ? (
                            <span className="text-slate-400 text-[10px] italic">
                              Non requis (Équipe)
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {kycStatus === 'VERIFIED' && (
                                <span className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                  Validée ({u.idDocumentType || 'CNI'})
                                </span>
                              )}
                              {kycStatus === 'PENDING' && (
                                <span className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1 animate-pulse">
                                  <Clock className="w-3 h-3 text-amber-600" />
                                  En attente d'examen
                                </span>
                              )}
                              {kycStatus === 'REJECTED' && (
                                <span className="bg-red-100 text-red-900 border border-red-300 font-extrabold text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                  <XCircle className="w-3 h-3 text-red-600" />
                                  Rejetée
                                </span>
                              )}
                              {kycStatus === 'NOT_SUBMITTED' && (
                                <span className="text-slate-400 text-[10px] italic">
                                  Non transmise
                                </span>
                              )}

                              {u.idDocumentUrl && (
                                <div className="flex items-center gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      trackDownloadRequest(2200000);
                                      setPreviewKycUser(u);
                                    }}
                                    className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 underline flex items-center gap-1 cursor-pointer"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>Voir la pièce ({u.idDocumentType || 'CNI'})</span>
                                  </button>
                                </div>
                              )}

                              {u.businessVerificationStatus === 'PENDING' && (
                                <div className="pt-1 border-t border-slate-100 space-y-1">
                                  <span className="bg-blue-100 text-blue-900 border border-blue-300 font-extrabold text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                    <Building2 className="w-3 h-3 text-blue-600" />
                                    Employeur en attente
                                  </span>
                                  {u.businessProofUrl && (
                                    <button
                                      type="button"
                                      onClick={() => setPreviewEmployerUser(u)}
                                      className="text-[10px] font-bold text-blue-700 hover:text-blue-900 underline flex items-center gap-1 cursor-pointer"
                                    >
                                      <FileText className="w-3 h-3" />
                                      <span>Voir justificatif entreprise</span>
                                    </button>
                                  )}
                                </div>
                              )}
                              {u.businessVerificationStatus === 'VERIFIED' && (
                                <div className="pt-1 border-t border-slate-100 flex items-center gap-1 flex-wrap">
                                  <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                                    u.isEmployerBadgePaused
                                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                                      : 'bg-blue-50 text-blue-800 border-blue-200'
                                  }`}>
                                    <Building2 className="w-3 h-3" />
                                    {u.isEmployerBadgePaused ? 'Employeur (en pause)' : 'Employeur vérifié'}
                                  </span>
                                  {u.businessProofUrl && (
                                    <button
                                      type="button"
                                      onClick={() => setPreviewEmployerUser(u)}
                                      className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                                    >
                                      Justificatif
                                    </button>
                                  )}
                                </div>
                              )}
                              {u.businessVerificationStatus === 'EXPIRED' && (
                                <div className="pt-1 border-t border-slate-100">
                                  <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3" />
                                    Justificatif expiré
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* System Role (Super Admin Only - Strict Policies 2a & 2b) */}
                        {isSuper && (
                          <td className="p-3">
                            <div className="space-y-1.5">
                              {isUserSuperAdmin(u) ? (
                                <div className="space-y-0.5">
                                  <span className="bg-amber-100 text-amber-950 border border-amber-300 font-black text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1 shadow-2xs">
                                    <Crown className="w-3 h-3 text-amber-600 fill-amber-500" />
                                    Super Admin
                                  </span>
                                  <span className="text-[9px] text-slate-400 block font-medium">
                                    🔒 Révocation protégée par la fonction serveur setRole (impossible pour le dernier Super Admin ou sur soi-même)
                                  </span>
                                </div>
                              ) : isUserAdmin(u) ? (
                                <div className="space-y-1">
                                  <span className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                    <ShieldCheck className="w-3 h-3 text-purple-700" />
                                    Modérateur (Admin)
                                  </span>
                                  {onUpdateUserRole && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAlertModalConfig({
                                          isOpen: true,
                                          type: 'confirm',
                                          title: 'Promouvoir Super Administrateur ?',
                                          message: `Êtes-vous certain de vouloir promouvoir le modérateur "${u.name || u.contactPhone}" en SUPER ADMINISTRATEUR ?\n\nConformément à la règle de gouvernance, un Super Administrateur ne peut plus être rétrogradé depuis cette interface web (toute révocation future devra obligatoirement être réalisée manuellement dans la base de données Firestore).`,
                                          confirmLabel: 'Confirmer la promotion',
                                          cancelLabel: 'Annuler',
                                          onConfirm: () => {
                                            onUpdateUserRole(u.id, 'SUPER_ADMIN');
                                          },
                                        });
                                      }}
                                      className="text-[10px] font-black bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 text-slate-950 px-2 py-1 rounded-lg shadow-xs flex items-center gap-1 cursor-pointer transition-all"
                                      title="Promouvoir ce modérateur en Super Administrateur"
                                    >
                                      <Crown className="w-3 h-3 fill-slate-950" />
                                      <span>Promouvoir Super Admin</span>
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="bg-slate-100 text-slate-600 border border-slate-200 font-bold text-[10px] px-2 py-0.5 rounded-full inline-block">
                                    Annonceur Standard
                                  </span>
                                  <span className="text-[9px] text-slate-400 block">
                                    Compte annonceur
                                  </span>
                                </div>
                              )}
                            </div>
                          </td>
                        )}

                        {/* Actions - Point 6: Exemption & KYC actions reserved for advertisers; Super Admin account deletion for any non-SuperAdmin */}
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {isStaff ? (
                              <span className="text-slate-400 text-[10px] italic">
                                Équipe interne
                              </span>
                            ) : (
                              <>
                                {/* Toggle Exemption Button (Super Admin Only) */}
                                {isSuper && onToggleExemption && (
                                  <button
                                    disabled={busyIds.has(u.id)}
                                    onClick={() => handleToggleExemptionWithConfirm(u.id, u.name || u.contactPhone || 'Annonceur', isExempt)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all border cursor-pointer disabled:opacity-50 ${
                                      isExempt
                                        ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                                        : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                                    }`}
                                    title={isExempt ? "Révoquer l'exonération VIP" : "Accorder l'exonération VIP (gratuit et sans KYC)"}
                                  >
                                    {isExempt ? 'Révoquer VIP' : 'Exonérer (VIP)'}
                                  </button>
                                )}

                                {/* Reject KYC shortcut (approval requires inspecting document in preview modal - S7) */}
                                {u.idDocumentUrl && kycStatus === 'PENDING' && onRejectKyc && (
                                  <button
                                    disabled={busyIds.has(u.id)}
                                    onClick={() => setRejectingKycUser(u)}
                                    className="p-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg transition-colors cursor-pointer"
                                    title="Rejeter la pièce"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}

                                {/* F9 : Action de blocage permanent / Q-01 : Débannissement Super Admin */}
                                {onBanUser && !u.isBanned && (
                                  <button
                                    disabled={busyIds.has(u.id)}
                                    onClick={() => {
                                      setAlertModalConfig({
                                        isOpen: true,
                                        type: 'confirm',
                                        title: 'Bloquer définitivement cet utilisateur ?',
                                        message: `Êtes-vous certain de vouloir bloquer définitivement "${u.name || u.contactPhone}" ?\n\nCette action va :\n1. Désactiver son compte Firebase Auth\n2. Révoquer ses jetons de session\n3. Suspendre toutes ses annonces\n4. Ajouter ses coordonnées à la liste de blocage.`,
                                        confirmLabel: 'Bloquer définitivement',
                                        cancelLabel: 'Annuler',
                                        onConfirm: async () => {
                                          setBusy(u.id, true);
                                          try {
                                            await onBanUser(u.id, "Non-respect des conditions d'utilisation");
                                          } finally {
                                            setBusy(u.id, false);
                                          }
                                        },
                                      });
                                    }}
                                    className="p-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer bg-red-50 text-red-700 border-red-200 hover:bg-red-100 disabled:opacity-50"
                                    title="Bloquer définitivement cet utilisateur (F9)"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {u.isBanned && isSuper && onUnbanUser && (
                                  <button
                                    disabled={busyIds.has(u.id)}
                                    onClick={() => {
                                      setAlertModalConfig({
                                        isOpen: true,
                                        type: 'confirm',
                                        title: 'Réactiver ce compte banni ?',
                                        message: `Voulez-vous débannir et réactiver "${u.name || u.contactPhone}" ?`,
                                        confirmLabel: 'Réactiver',
                                        cancelLabel: 'Annuler',
                                        onConfirm: async () => {
                                          setBusy(u.id, true);
                                          try {
                                            await onUnbanUser(u.id, 'Réactivation administrative par Super Admin');
                                          } finally {
                                            setBusy(u.id, false);
                                          }
                                        },
                                      });
                                    }}
                                    className="px-2 py-1 text-[10px] font-black rounded-lg border bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                                    title="Réactiver / Débannir (Super Admin)"
                                  >
                                    Débannir
                                  </button>
                                )}
                              </>
                            )}

                            {/* Super Admin : Supprimer définitivement tout compte (sauf un autre Super Admin) avec mot de passe */}
                            {isSuper && onDeleteUserAccount && !isUserSuperAdmin(u) && u.id !== currentUser?.id && (
                              <button
                                type="button"
                                disabled={busyIds.has(u.id)}
                                onClick={() =>
                                  setDeleteAccountModal({
                                    user: u,
                                    password: '',
                                    reason: '',
                                    loading: false,
                                    error: null,
                                  })
                                }
                                className="p-1.5 bg-slate-900 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg transition-colors cursor-pointer"
                                title="Supprimer définitivement ce compte et toutes ses données (Super Admin)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredUsers.length > visibleUsersCount && (
                <div className="text-center p-4 border-t border-slate-100 bg-slate-50/50">
                  <button
                    onClick={() => setVisibleUsersCount((prev) => prev + 50)}
                    className="px-5 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-colors shadow-xs cursor-pointer"
                  >
                    Charger 50 annonceurs supplémentaires ({visibleUsersCount} affichés sur {filteredUsers.length})
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-slate-50 rounded-2xl p-8 text-center text-slate-500 text-xs">
              Aucun annonceur ne correspond aux filtres de recherche.
            </div>
          )}
        </div>
      )}

      {/* VIEW 4: FRAUD REPORTS & COMPLAINTS (SIGNALEMENTS & FRAUDE) */}
      {activeTab === 'REPORTS' && (
        <div className="space-y-4">
          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div
              onClick={() => setReportStatusFilter('PENDING')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                reportStatusFilter === 'PENDING'
                  ? 'bg-red-500/10 border-red-500 text-slate-900 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-red-700 font-bold mb-1">
                <span>Signalements en attente</span>
                <BadgeAlert className="w-4 h-4 text-red-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-red-600">
                {reportStats.pending}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">À instruire immédiatement</span>
            </div>

            <div
              onClick={() => setReportStatusFilter('RESOLVED')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                reportStatusFilter === 'RESOLVED'
                  ? 'bg-emerald-500/10 border-emerald-500 text-slate-900 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-emerald-700 font-bold mb-1">
                <span>Signalements Traités</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-emerald-600">
                {reportStats.resolved}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Annonces supprimées ou régularisées</span>
            </div>

            <div
              onClick={() => setReportStatusFilter('DISMISSED')}
              className={`p-3.5 rounded-2xl cursor-pointer transition-all border ${
                reportStatusFilter === 'DISMISSED'
                  ? 'bg-slate-200 border-slate-400 text-slate-900 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-700 font-bold mb-1">
                <span>Classés Sans Suite</span>
                <XCircle className="w-4 h-4 text-slate-500" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-slate-700">
                {reportStats.dismissed}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Signalements non fondés</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
              <div className="flex items-center justify-between text-xs text-indigo-700 font-bold mb-1">
                <span>Total Signalements</span>
                <ShieldAlert className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-slate-900">
                {reportStats.total}
              </div>
              <span className="text-[10px] text-slate-500 font-medium">Historique complet des alertes</span>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <span className="text-xs font-bold text-slate-500 mr-1">Statut :</span>
              <button
                onClick={() => setReportStatusFilter('PENDING')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  reportStatusFilter === 'PENDING'
                    ? 'bg-red-600 text-white font-black shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>En attente ({reportStats.pending})</span>
              </button>
              <button
                onClick={() => setReportStatusFilter('RESOLVED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  reportStatusFilter === 'RESOLVED'
                    ? 'bg-emerald-600 text-white font-black shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Résolus ({reportStats.resolved})
              </button>
              <button
                onClick={() => setReportStatusFilter('DISMISSED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  reportStatusFilter === 'DISMISSED'
                    ? 'bg-slate-900 text-white font-black shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Classés sans suite ({reportStats.dismissed})
              </button>
              <button
                onClick={() => setReportStatusFilter('ALL')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  reportStatusFilter === 'ALL'
                    ? 'bg-indigo-600 text-white font-black shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Tous ({reportStats.total})
              </button>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full md:w-auto">
              {/* Point 4: Trier par dans Signalement et Fraudes */}
              <div className="flex items-center gap-1.5 w-full sm:w-auto">
                <span className="text-xs font-bold text-slate-500 whitespace-nowrap">Trier par :</span>
                <select
                  value={reportSortBy}
                  onChange={(e) => setReportSortBy(e.target.value as any)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden cursor-pointer"
                  id="admin-reports-sort-select"
                >
                  <option value="DATE_DESC">Date (Plus récent)</option>
                  <option value="DATE_ASC">Date (Plus ancien)</option>
                  <option value="REPORTS_COUNT">Les plus signalés (Annonce)</option>
                  <option value="REASON">Motif (A-Z)</option>
                </select>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={reportSearchQuery}
                  onChange={(e) => setReportSearchQuery(e.target.value)}
                  placeholder="Chercher par annonce, motif, tél..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* List of Reports */}
          {filteredReports.length > 0 ? (
            <div className="space-y-3">
              {filteredReports.map((report) => {
                const isPending = report.status === 'PENDING' || report.status === 'ESCALATED';
                const isResolved = report.status === 'RESOLVED';
                const relatedAd = ads.find((a) => a.id === report.adId);
                const fraudScore = typeof report.fraudScore === 'number' ? report.fraudScore : null;
                const fraudLevel = report.fraudLevel;

                return (
                  <div
                    key={report.id}
                    className={`bg-white rounded-2xl border p-5 shadow-xs transition-all flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 ${
                      isPending ? 'border-red-300 ring-2 ring-red-400/20 bg-red-50/10' : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="bg-red-100 text-red-900 border border-red-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3 text-red-700" />
                          {report.reason}
                        </span>

                        {fraudScore !== null && (
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                              fraudLevel === 'HIGH'
                                ? 'bg-red-600 text-white border-red-700'
                                : fraudLevel === 'MEDIUM'
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            Risque {fraudLevel || 'LOW'} · {fraudScore}/100
                          </span>
                        )}

                        {report.assignedToName && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                            Assigné : {report.assignedToName}
                          </span>
                        )}

                        <span
                          className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            report.status === 'ESCALATED'
                              ? 'bg-purple-100 text-purple-900'
                              : isPending
                                ? 'bg-amber-100 text-amber-900'
                                : isResolved
                                  ? 'bg-emerald-100 text-emerald-900'
                                  : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isPending ? 'À Traiter' : isResolved ? 'Traité / Résolu' : 'Classé Sans Suite'}
                        </span>

                        <span className="text-[11px] text-slate-400">
                          {formatReportDate(report.createdAt)}
                        </span>
                      </div>

                      <h4 className="font-extrabold text-sm sm:text-base text-slate-900">
                        Annonce concernée : <span className="text-red-700">{report.adTitle}</span>
                      </h4>

                      <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                        <strong>Précisions du signalant :</strong> {report.details}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                        {report.reporterPhone && (
                          <span>
                            Contact du signalant : <strong className="text-slate-800">{report.reporterPhone}</strong>
                          </span>
                        )}
                        {report.adOwnerPhone && (
                          <span>
                            Annonceur mis en cause : <strong className="text-slate-800">{report.adOwnerPhone}</strong>
                          </span>
                        )}
                        {(report.resolutionNotes || (report as any).resolutionNote) && (
                          <span className="text-emerald-700 font-medium">
                            Note de résolution : {report.resolutionNotes || (report as any).resolutionNote}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Actions on Report */}
                    <div className="flex flex-wrap lg:flex-col items-center justify-end gap-2 shrink-0 w-full lg:w-auto pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                      {relatedAd && (
                        <button
                          onClick={() => onSelectAdDetail(relatedAd)}
                          className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Voir l'annonce</span>
                        </button>
                      )}

                      {isPending && (
                        <>
                          {onDeleteReportedAd && relatedAd && (
                            <button
                              disabled={busyIds.has(report.id)}
                              onClick={() => onDeleteReportedAd(report.adId, report.id)}
                              className="px-3.5 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Supprimer l'annonce</span>
                            </button>
                          )}

                          {onResolveReport && (
                            <button
                              disabled={busyIds.has(report.id)}
                              onClick={() => setResolvingReport(report)}
                              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Résoudre</span>
                            </button>
                          )}

                          {onDismissReport && (
                            <button
                              disabled={busyIds.has(report.id)}
                              onClick={() =>
                                setAlertModalConfig({
                                  isOpen: true,
                                  type: 'confirm',
                                  title: 'Classer ce signalement sans suite ?',
                                  message: `Confirmez-vous le classement sans suite du signalement concernant "${report.adTitle || report.adId}" ?`,
                                  confirmLabel: 'Classer sans suite',
                                  cancelLabel: 'Annuler',
                                  onConfirm: () => handleDismissReportWithBusy(report.id),
                                })
                              }
                              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-600 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                            >
                              Classer sans suite
                            </button>
                          )}

                          {onAssignReport && (
                            <button
                              disabled={busyIds.has(report.id)}
                              onClick={() => onAssignReport(report.id, currentUser?.name || 'Modérateur')}
                              className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              M&apos;assigner
                            </button>
                          )}

                          {onEscalateReport && report.status !== 'ESCALATED' && (
                            <button
                              disabled={busyIds.has(report.id)}
                              onClick={() => onEscalateReport(report.id, `Escaladé depuis signalement (${report.reason})`)}
                              className="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-xl text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              Escalader
                            </button>
                          )}

                          {onBanUser && relatedAd?.userId && (
                            <button
                              disabled={busyIds.has(report.id)}
                              onClick={() =>
                                setAlertModalConfig({
                                  isOpen: true,
                                  type: 'confirm',
                                  title: 'Bannir l\'auteur de cette annonce ?',
                                  message: `Bloquer définitivement l'auteur de "${report.adTitle || report.adId}" suite à ce signalement ?`,
                                  confirmLabel: 'Bannir',
                                  cancelLabel: 'Annuler',
                                  onConfirm: () => onBanUser(relatedAd.userId!, `Suite au signalement : ${report.reason}`),
                                })
                              }
                              className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              Bannir l&apos;auteur
                            </button>
                          )}
                        </>
                      )}

                      {!isPending && onReopenReport && (
                        <button
                          disabled={busyIds.has(report.id)}
                          onClick={() => onReopenReport(report.id)}
                          className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          Réouvrir
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-10 text-center border border-slate-200">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h4 className="font-extrabold text-slate-800 text-sm">
                Aucun signalement dans ce statut
              </h4>
              <p className="text-xs text-slate-500 mt-1">
                La plateforme est saine ou tous les signalements de fraude ont été résolus.
              </p>
            </div>
          )}
        </div>
      )}

      {/* VIEW 5: SCALABILITY & ARCHITECTURE AUDIT (STRICTLY RESERVED TO SUPER ADMIN FOR FINANCIAL METRICS) */}
      {activeTab === 'SCALABILITY' && (
        <div className="space-y-6">
          {!isSuper ? (
            /* Restriction notice for non-super admins */
            <div className="bg-slate-900 text-white rounded-3xl p-8 sm:p-12 border border-slate-800 text-center space-y-4 shadow-xl">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-500/30">
                <Lock className="w-8 h-8 text-amber-400" />
              </div>
              <span className="bg-amber-400/20 text-amber-300 text-[10px] font-black uppercase px-3 py-1 rounded-full border border-amber-400/30">
                Confidentialité Restreinte
              </span>
              <h3 className="text-xl sm:text-2xl font-black">
                Rubrique Réservée Exclusivement au Super Administrateur
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 max-w-xl mx-auto leading-relaxed">
                Les métriques d'infrastructure (nombre de codes SMS OTP distribués, volume stocké dans Firebase Storage, total des requêtes de téléchargement de documents) ainsi que le suivi des coûts et la comparaison avec le plan gratuit Firebase (Spark/Blaze) sont strictement confidentiels.
              </p>
            </div>
          ) : (
            <>
              {/* SECTION 1: SUPER ADMIN INFRASTRUCTURE & BILLING AUDIT */}
              <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pb-5 border-b border-slate-100">
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Annonces réelles</span>
                    <span className="text-xl font-black text-slate-900 font-mono">{ads.filter((a) => !isTestAd(a)).length}</span>
                    <span className="text-[10px] text-slate-400 block">{testAdsCount} démo</span>
                  </div>
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Annonceurs</span>
                    <span className="text-xl font-black text-slate-900 font-mono">
                      {users.filter((u) => !isUserAdmin(u) && !u.isBanned).length}
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      {users.filter((u) => !u.isBanned && !u.isEmployerBadgePaused && (u.isVerifiedEmployer === true || u.businessVerificationStatus === 'VERIFIED')).length} employeurs actifs
                    </span>
                  </div>
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Paiements réels</span>
                    <span className="text-xl font-black text-emerald-700 font-mono">
                      {(payments || []).filter((p) => {
                        if (p?.status !== 'SUCCESS') return false;
                        if (p?.isTest === true || p?.isSandbox === true || p?.isSandboxTest === true) return false;
                        if (p?.productId === 'SANDBOX_TEST') return false;
                        const env = String(p?.environment || p?.mode || '').toUpperCase();
                        if (env === 'SANDBOX' || env === 'TEST') return false;
                        const ref = String(p?.reference || p?.id || '').toUpperCase();
                        if (ref.startsWith('TEST-') || ref.startsWith('SBX') || ref.startsWith('DEMO-')) return false;
                        return true;
                      }).length}
                    </span>
                    <span className="text-[10px] text-slate-400 block">confirmés (150 récents)</span>
                  </div>
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Signalements</span>
                    <span className="text-xl font-black text-slate-900 font-mono">{reports.length}</span>
                    <span className="text-[10px] text-amber-600 block">{reportStats.pending} en attente</span>
                  </div>
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Journal</span>
                    <span className="text-xl font-black text-slate-900 font-mono">{activityLogs.length}</span>
                    <span className="text-[10px] text-slate-400 block">entrées chargées</span>
                  </div>
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Promotions</span>
                    <span className="text-xl font-black text-slate-900 font-mono">{promotions.length}</span>
                    <span className="text-[10px] text-emerald-600 block">{promotions.filter((p) => p.isActive).length} actives</span>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="bg-purple-100 text-purple-900 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-sm">
                        Super Admin · Métriques & Facturation
                      </span>
                      <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-sm flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-ping"></span>
                        Temps Réel
                      </span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1.5">
                      Capacité, Scalabilité & Suivi des Quotas Firebase
                    </h2>
                    <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                      Mesures réelles de la plateforme : volume exact du bucket Firebase Storage, requêtes de téléchargement suivies et envois SMS OTP (Infobip).
                    </p>
                  </div>

                  {/* Manual refresh action */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      disabled={exactStorageLoading}
                      onClick={() => setMetricsTick((prev) => prev + 1)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer border border-slate-200"
                      title="Forcer le rafraîchissement complet des métriques (ignore le cache 1h)"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-slate-600 ${exactStorageLoading ? 'animate-spin' : ''}`} />
                      <span>{exactStorageLoading ? 'Mesure...' : 'Actualiser'}</span>
                    </button>
                  </div>
                </div>

                {/* ACTIVE QUOTA ALERT BANNER FOR SUPER ADMIN */}
                {quotaComparison.isAnyQuotaExceeded && (
                  <div className="bg-linear-to-r from-red-950 via-rose-900 to-amber-950 border-2 border-red-500/80 rounded-2xl p-4 sm:p-5 text-white shadow-lg space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="p-2.5 bg-red-500/20 rounded-xl text-red-300 border border-red-400/40 shrink-0 mt-0.5">
                        <AlertTriangle className="w-5 h-5 text-red-300 animate-pulse" />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="bg-red-500 text-white text-[10px] font-black uppercase px-2 py-0.5 rounded-full">
                            Alerte Dépassement Quota Gratuit
                          </span>
                          <span className="text-xs text-amber-300 font-bold">
                            Plan Firebase Spark dépassé
                          </span>
                        </div>
                        <h4 className="text-base font-black text-white">
                          Frais supplémentaires accumulés requis à payer : ${(quotaComparison.totalAccruedCostUSD ?? 0).toFixed(2)} USD ({(quotaComparison.totalAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA)
                        </h4>
                        <div className="space-y-1 text-xs text-rose-200 pt-1">
                          {(quotaComparison.alerts || []).map((alertText, idx) => (
                            <p key={idx} className="flex items-center gap-1.5">
                              <span className="text-amber-400 font-black">●</span>
                              <span>{alertText}</span>
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* THE 3 ACCURATE METRICS CARDS */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {/* METRIC A: SMS OTP CODES SENT (INFOBIP) */}
                  <div className="p-5 rounded-2xl border transition-all space-y-3 bg-slate-50 border-slate-200">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-black text-xs">
                          <Send className="w-4 h-4 text-amber-700" />
                        </div>
                        <div>
                          <h4 className="font-extrabold text-sm text-slate-900">Codes SMS OTP</h4>
                          <span className="text-[11px] text-slate-500">Infobip SMS · UTC+1</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAlertModalConfig({
                              isOpen: true,
                              type: 'confirm',
                              title: 'Réinitialiser le compteur SMS',
                              message: 'Voulez-vous réinitialiser le compteur de SMS journalier et global à 0 ?',
                              confirmLabel: 'Réinitialiser',
                              cancelLabel: 'Annuler',
                              onConfirm: async () => {
                                try {
                                  await resetSmsCounters(false);
                                  showAlert('Compteur SMS du jour réinitialisé (historique cumulé conservé).', 'success');
                                } catch (err: any) {
                                  showAlert(err?.message || 'Échec de la réinitialisation SMS.', 'error');
                                }
                              },
                              onCancel: () => setAlertModalConfig(null),
                            });
                          }}
                          className="text-[10px] font-bold text-slate-500 hover:text-rose-600 bg-slate-100 hover:bg-rose-50 px-2 py-0.5 rounded-full border border-slate-200 transition-colors cursor-pointer"
                          title="Remettre le compteur de SMS à zéro"
                        >
                          🔄 Réinitialiser
                        </button>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                          EXACT
                        </span>
                      </div>
                    </div>

                    <div className="bg-white p-3.5 rounded-xl border border-slate-200/90 space-y-1.5">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">
                        Envoyés aujourd'hui (Africa/Libreville)
                      </span>
                      <div className="flex items-baseline gap-2">
                        <p className="text-3xl font-black text-slate-900">
                          {quotaComparison.smsSentToday ?? 0}
                        </p>
                        <span className="text-xs text-slate-500 font-semibold">SMS</span>
                      </div>
                      <div className="pt-1.5 flex items-center justify-between text-xs border-t border-slate-100 text-slate-600">
                        <span>Total historique :</span>
                        <span className="font-extrabold text-slate-900">{quotaComparison.smsSentAllTime ?? 0} SMS</span>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-500 leading-tight">
                      Comptabilise uniquement les SMS OTP réellement expédiés via Infobip. La facturation SMS dépend de votre contrat Infobip (hors quota Firebase).
                    </p>
                  </div>

                  {/* METRIC B: EXACT FIREBASE STORAGE SIZE */}
                  <div className={`p-5 rounded-2xl border transition-all space-y-3 ${
                    quotaComparison.isStorageQuotaExceeded
                      ? 'bg-red-50/60 border-red-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-800 flex items-center justify-center font-black text-xs">
                          <HardDrive className="w-4 h-4 text-indigo-700" />
                        </div>
                        <div>
                          <h4 className="font-extrabold text-sm text-slate-900">Volume Storage</h4>
                          <span className="text-[11px] text-slate-500">Mesure réelle du bucket</span>
                        </div>
                      </div>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                        exactStorageLoading
                          ? 'bg-slate-200 text-slate-700'
                          : !quotaComparison.isExactStorageMeasured
                          ? 'bg-amber-100 text-amber-800'
                          : quotaComparison.isStorageQuotaExceeded
                          ? 'bg-red-500 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {exactStorageLoading
                          ? 'CALCUL...'
                          : !quotaComparison.isExactStorageMeasured
                          ? 'INDISPO'
                          : quotaComparison.isStorageQuotaExceeded
                          ? 'DÉPASSÉ'
                          : 'CONFORME'}
                      </span>
                    </div>

                    <div className="bg-white p-3.5 rounded-xl border border-slate-200/90 space-y-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">
                        Taille Exacte des Fichiers ({quotaComparison.totalStorageFiles} fichiers)
                      </span>
                      {exactStorageError ? (
                        <p className="text-xs text-rose-700 font-bold py-2">{exactStorageError}</p>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-2">
                            <p className={`text-3xl font-black ${
                              quotaComparison.isStorageQuotaExceeded ? 'text-red-600' : 'text-indigo-600'
                            }`}>
                              {exactStorageLoading && !quotaComparison.isExactStorageMeasured
                                ? '—'
                                : (quotaComparison.totalStorageGB ?? 0) >= 1
                                ? `${quotaComparison.totalStorageGB} Go`
                                : `${(((quotaComparison.totalStorageBytes ?? 0) / (1024 * 1024)) || 0).toFixed(2)} Mo`}
                            </p>
                            <span className="text-xs text-slate-500 font-semibold">
                              / {quotaComparison.storageFreeTierGB ?? 5.0} Go inclus
                            </span>
                          </div>
                          <div className="pt-1 flex items-center justify-between text-xs border-t border-slate-100 text-slate-600">
                            <span>Taux d'utilisation gratuit :</span>
                            <span className="font-extrabold text-slate-900">
                              {((((quotaComparison.totalStorageGB ?? 0) / (quotaComparison.storageFreeTierGB || 5)) * 100) || 0).toFixed(2)}%
                            </span>
                          </div>
                          <div className="pt-1.5">
                            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  quotaComparison.isStorageQuotaExceeded
                                    ? 'bg-red-500'
                                    : ((quotaComparison.totalStorageGB ?? 0) / Math.max(0.01, quotaComparison.storageFreeTierGB || 5)) >= 0.8
                                    ? 'bg-amber-500'
                                    : 'bg-indigo-500'
                                }`}
                                style={{
                                  width: `${Math.min(100, Math.round(((quotaComparison.totalStorageGB ?? 0) / Math.max(0.01, quotaComparison.storageFreeTierGB || 5)) * 100))}%`,
                                }}
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {quotaComparison.isExactStorageMeasured && (
                      <div className="grid grid-cols-2 gap-1.5 text-[10px] text-slate-600">
                        {Object.entries(quotaComparison.storageByFolder)
                          .filter(([, m]) => m.count > 0)
                          .map(([folder, m]) => (
                            <div key={folder} className="bg-white/90 border border-slate-200 rounded-lg px-2 py-1 flex items-center justify-between">
                              <span className="font-bold truncate">{folder}</span>
                              <span className="font-mono text-slate-800 ml-1">
                                {(m.bytes / (1024 * 1024)).toFixed(1)} Mo
                              </span>
                            </div>
                          ))}
                      </div>
                    )}

                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Excédent au-delà de 5 Go :</span>
                        <span className={`font-black ${(quotaComparison.storageExcessGB ?? 0) > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                          {(quotaComparison.storageExcessGB ?? 0) > 0 ? `+${quotaComparison.storageExcessGB} Go` : '0 Go'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Tarif unitaire excédent :</span>
                        <span className="font-bold text-slate-800">${quotaComparison.storageExtraUnitPriceUSD ?? 0.026} USD / Go / mois</span>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/80 font-black text-slate-900">
                        <span>Frais estimés stockage :</span>
                        <span className="text-indigo-700">
                          ${(quotaComparison.storageAccruedCostUSD ?? 0).toFixed(3)} USD ({(quotaComparison.storageAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA)
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* METRIC C: DOWNLOAD REQUESTS AND BANDWIDTH */}
                  <div className={`p-5 rounded-2xl border transition-all space-y-3 ${
                    quotaComparison.isDownloadQuotaExceeded
                      ? 'bg-purple-50/60 border-purple-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-800 flex items-center justify-center font-black text-xs">
                          <DownloadCloud className="w-4 h-4 text-purple-700" />
                        </div>
                        <div>
                          <h4 className="font-extrabold text-sm text-slate-900">Téléchargements</h4>
                          <span className="text-[11px] text-slate-500">Documents & exports suivis</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAlertModalConfig({
                              isOpen: true,
                              type: 'confirm',
                              title: 'Réinitialiser les téléchargements',
                              message: 'Voulez-vous réinitialiser le compteur de téléchargements et de bande passante à 0 ?',
                              confirmLabel: 'Réinitialiser',
                              cancelLabel: 'Annuler',
                              onConfirm: async () => {
                                try {
                                  await resetDownloadCounters(false);
                                  showAlert('Compteur téléchargements du jour réinitialisé (historique cumulé conservé).', 'success');
                                } catch (err: any) {
                                  showAlert(err?.message || 'Échec de la réinitialisation téléchargements.', 'error');
                                }
                              },
                              onCancel: () => setAlertModalConfig(null),
                            });
                          }}
                          className="text-[10px] font-bold text-slate-500 hover:text-purple-600 bg-slate-100 hover:bg-purple-50 px-2 py-0.5 rounded-full border border-slate-200 transition-colors cursor-pointer"
                          title="Remettre le compteur de téléchargements à zéro"
                        >
                          🔄 Réinitialiser
                        </button>
                        <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                          quotaComparison.isDownloadQuotaExceeded
                            ? 'bg-red-500 text-white'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {quotaComparison.isDownloadQuotaExceeded ? 'DÉPASSÉ' : 'CONFORME'}
                        </span>
                      </div>
                    </div>

                    <div className="bg-white p-3.5 rounded-xl border border-slate-200/90 space-y-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">
                        Requêtes suivies aujourd'hui (UTC+1)
                      </span>
                      <div className="flex items-baseline gap-2">
                        <p className={`text-3xl font-black ${
                          quotaComparison.isDownloadQuotaExceeded ? 'text-purple-700' : 'text-slate-900'
                        }`}>
                          {quotaComparison.totalDownloadRequests ?? 0}
                        </p>
                        <span className="text-xs text-slate-500 font-semibold">
                          / {(quotaComparison.downloadFreeTierOpsPerDay ?? 50000).toLocaleString('fr-FR')} req/j
                        </span>
                      </div>
                      <div className="pt-1 flex items-center justify-between text-xs border-t border-slate-100 text-slate-600">
                        <span>Volume transféré aujourd'hui :</span>
                        <span className="font-extrabold text-slate-900">{quotaComparison.totalDownloadBandwidthGB ?? 0} Go</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>Cumul enregistré :</span>
                        <span className="font-bold text-slate-700">
                          {quotaComparison.totalDownloadRequestsAllTime ?? 0} req ({quotaComparison.totalDownloadBandwidthAllTimeGB ?? 0} Go)
                        </span>
                      </div>
                      <div className="pt-1.5">
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              quotaComparison.isDownloadQuotaExceeded
                                ? 'bg-red-500'
                                : ((quotaComparison.totalDownloadRequests ?? 0) / Math.max(1, quotaComparison.downloadFreeTierOpsPerDay ?? 50000)) >= 0.8
                                ? 'bg-amber-500'
                                : 'bg-blue-500'
                            }`}
                            style={{
                              width: `${Math.min(100, Math.round(((quotaComparison.totalDownloadRequests ?? 0) / Math.max(1, quotaComparison.downloadFreeTierOpsPerDay ?? 50000)) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Quota gratuit bande passante :</span>
                        <span className="font-bold text-slate-800">{quotaComparison.downloadFreeTierBandwidthGB ?? 1.0} Go / jour inclus</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Bande passante excédentaire :</span>
                        <span className={`font-black ${(quotaComparison.downloadExcessGB ?? 0) > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                          {(quotaComparison.downloadExcessGB ?? 0) > 0 ? `+${quotaComparison.downloadExcessGB} Go` : '0 Go'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/80 font-black text-slate-900">
                        <span>Frais estimés bande passante :</span>
                        <span className="text-purple-700">
                          ${(quotaComparison.downloadAccruedCostUSD ?? 0).toFixed(3)} USD ({(quotaComparison.downloadAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA)
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-500 leading-tight">
                      Comptabilise les téléchargements déclenchés dans l'application (CV, fiches de poste, justificatifs).
                    </p>
                  </div>
                </div>

                {/* COMPARATIVE BREAKDOWN TABLE: SPARK (FREE) VS REAL USAGE VS BLAZE (ACCRUED COSTS) */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-extrabold text-slate-900 text-sm">
                        Comparatif Exhaustif : Forfait Gratuit Firebase (Spark) vs Forfait Réel (Blaze)
                      </h4>
                      <p className="text-xs text-slate-500">
                        Détail des seuils gratuits et calcul des frais supplémentaires exigés par Google Cloud / Firebase en cas de dépassement.
                      </p>
                    </div>
                    <span className="text-xs font-black text-slate-700 bg-white px-3 py-1 rounded-xl border border-slate-200">
                      Taux : 1 USD = 615 FCFA
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                          <th className="py-2.5 px-3">Composant Firebase</th>
                          <th className="py-2.5 px-3">Quota Plan Gratuit (Spark)</th>
                          <th className="py-2.5 px-3">Consommation Réelle</th>
                          <th className="py-2.5 px-3">Dépassement Constaté</th>
                          <th className="py-2.5 px-3">Tarif Unitaire Dépassement</th>
                          <th className="py-2.5 px-3 text-right">Frais Requis à Payer</th>
                          <th className="py-2.5 px-3 text-center">Statut Quota</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 font-medium text-slate-700">
                        {/* Row 1: SMS OTP (Infobip) */}
                        <tr className="hover:bg-white/80 transition-colors">
                          <td className="py-3 px-3">
                            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                              <Send className="w-3.5 h-3.5 text-amber-600" />
                              <span>SMS OTP (Infobip)</span>
                            </div>
                            <span className="text-[10px] text-slate-400">Fournisseur externe (hors Firebase Phone Auth)</span>
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-700">Selon contrat Infobip</td>
                          <td className="py-3 px-3 font-extrabold text-slate-900">
                            {quotaComparison.smsSentToday ?? 0} aujourd'hui
                            <span className="block text-[10px] text-slate-500 font-normal">
                              ({quotaComparison.smsSentAllTime ?? 0} cumulés)
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <span className="text-slate-600 font-medium">Suivi Infobip</span>
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-700">Console Infobip</td>
                          <td className="py-3 px-3 text-right font-bold text-slate-700">
                            Facturé par Infobip
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                              EXACT
                            </span>
                          </td>
                        </tr>

                        {/* Row 2: Storage */}
                        <tr className="hover:bg-white/80 transition-colors">
                          <td className="py-3 px-3">
                            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                              <HardDrive className="w-3.5 h-3.5 text-indigo-600" />
                              <span>Cloud Storage (Fichiers & Médias)</span>
                            </div>
                            <span className="text-[10px] text-slate-400">Mesure réelle du bucket ({quotaComparison.totalStorageFiles} fichiers)</span>
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800">5.0 Go inclus</td>
                          <td className="py-3 px-3 font-extrabold text-slate-900">
                            {!quotaComparison.isExactStorageMeasured
                              ? 'En attente de mesure'
                              : (quotaComparison.totalStorageGB ?? 0) >= 1
                              ? `${quotaComparison.totalStorageGB} Go`
                              : `${(((quotaComparison.totalStorageBytes ?? 0) / (1024 * 1024)) || 0).toFixed(2)} Mo`}
                          </td>
                          <td className="py-3 px-3">
                            {(quotaComparison.storageExcessGB ?? 0) > 0 ? (
                              <span className="font-black text-red-600 bg-red-100 px-2 py-0.5 rounded">
                                +{quotaComparison.storageExcessGB} Go
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-bold">Aucun dépassement</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800">${quotaComparison.storageExtraUnitPriceUSD ?? 0.026} USD / Go / mois</td>
                          <td className="py-3 px-3 text-right font-black text-indigo-700">
                            ${(quotaComparison.storageAccruedCostUSD ?? 0).toFixed(3)} USD
                            <span className="block text-[10px] text-slate-500 font-normal">
                              ({(quotaComparison.storageAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA)
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                              !quotaComparison.isExactStorageMeasured
                                ? 'bg-amber-100 text-amber-800'
                                : quotaComparison.isStorageQuotaExceeded
                                ? 'bg-red-500 text-white'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}>
                              {!quotaComparison.isExactStorageMeasured
                                ? 'EN ATTENTE'
                                : quotaComparison.isStorageQuotaExceeded
                                ? 'DÉPASSÉ'
                                : 'CONFORME'}
                            </span>
                          </td>
                        </tr>

                        {/* Row 3: Downloads & Bandwidth */}
                        <tr className="hover:bg-white/80 transition-colors">
                          <td className="py-3 px-3">
                            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                              <DownloadCloud className="w-3.5 h-3.5 text-purple-600" />
                              <span>Requêtes Téléchargement & Bande Passante</span>
                            </div>
                            <span className="text-[10px] text-slate-400">Téléchargements suivis aujourd'hui (UTC+1)</span>
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800">
                            50 000 req/j & 1.0 Go/j
                          </td>
                          <td className="py-3 px-3 font-extrabold text-slate-900">
                            {quotaComparison.totalDownloadRequests ?? 0} req ({quotaComparison.totalDownloadBandwidthGB ?? 0} Go)
                          </td>
                          <td className="py-3 px-3">
                            {(quotaComparison.downloadExcessGB ?? 0) > 0 ? (
                              <span className="font-black text-red-600 bg-red-100 px-2 py-0.5 rounded">
                                +{quotaComparison.downloadExcessGB} Go
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-bold">Aucun dépassement</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-800">${quotaComparison.downloadExtraUnitPriceUSD ?? 0.12} USD / Go</td>
                          <td className="py-3 px-3 text-right font-black text-purple-700">
                            ${(quotaComparison.downloadAccruedCostUSD ?? 0).toFixed(3)} USD
                            <span className="block text-[10px] text-slate-500 font-normal">
                              ({(quotaComparison.downloadAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA)
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                              quotaComparison.isDownloadQuotaExceeded
                                ? 'bg-red-500 text-white'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}>
                              {quotaComparison.isDownloadQuotaExceeded ? 'DÉPASSÉ' : 'CONFORME'}
                            </span>
                          </td>
                        </tr>
                      </tbody>

                      {/* SUMMARY TOTAL ROW */}
                      <tfoot>
                        <tr className="bg-slate-900 text-white font-black text-xs">
                          <td colSpan={5} className="py-3.5 px-4 rounded-l-xl uppercase tracking-wider text-right">
                            Total Frais Supplémentaires Requis à Payer (Forfait Blaze Firebase) :
                          </td>
                          <td className="py-3.5 px-3 text-right text-amber-300 text-sm">
                            ${(quotaComparison.totalAccruedCostUSD ?? 0).toFixed(2)} USD
                            <span className="block text-[11px] text-emerald-300 font-extrabold">
                              {(quotaComparison.totalAccruedCostFCFA ?? 0).toLocaleString('fr-FR')} FCFA
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-center rounded-r-xl">
                            <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                              quotaComparison.isAnyQuotaExceeded
                                ? 'bg-red-500 text-white animate-pulse'
                                : 'bg-emerald-500 text-white'
                            }`}>
                              {quotaComparison.isAnyQuotaExceeded ? 'ACTION REQUISE' : 'GRATUIT'}
                            </span>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>

              {/* SECTION 2: ENGINEERING ARCHITECTURE & READ/WRITE SCALABILITY */}
              <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
                <div>
                  <span className="bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-sm">
                    Rapport d'Ingénierie & Capacité
                  </span>
                  <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
                    Combien d'utilisateurs cette application peut-elle supporter ?
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Analyse architecturale détaillée des performances en lecture (visiteurs gratuits) et en écriture (annonceurs connectés).
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-black text-sm">
                        1
                      </div>
                      <div>
                        <h4 className="font-extrabold text-sm text-slate-900">Visiteurs Publics (Lecture)</h4>
                        <span className="text-[11px] text-emerald-700 font-bold">100% Gratuit sans login</span>
                      </div>
                    </div>

                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Capacité Concurrente</span>
                      <p className="text-2xl font-black text-emerald-600">100 000+ à 1 000 000+</p>
                      <span className="text-[11px] text-slate-500">visiteurs simultanés via CDN Edge</span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      Les visiteurs consultant le catalogue d'annonces sur l'application Frontend ne sollicitent que des lectures statiques ou mises en cache. Servi via Cloud CDN, le coût est quasi nul et l'application ne sature pas même lors de pics de trafic massifs au Gabon.
                    </p>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-black text-sm">
                        2
                      </div>
                      <div>
                        <h4 className="font-extrabold text-sm text-slate-900">Annonceurs (Authentifiés)</h4>
                        <span className="text-[11px] text-indigo-700 font-bold">SMS OTP + Publication</span>
                      </div>
                    </div>

                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Débit d'Écriture Backend</span>
                      <p className="text-2xl font-black text-indigo-600">10 000 requêtes / sec</p>
                      <span className="text-[11px] text-slate-500">avec Firestore ou PostgreSQL Cloud SQL</span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      Les annonceurs se connectant par numéro (+241) avec code OTP reçoivent un jeton de session JWT. La création d'annonce et le stockage des photos (Google Cloud Storage) s'effectuent de façon asynchrone sans bloquer l'expérience utilisateur.
                    </p>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-black text-sm">
                        3
                      </div>
                      <div>
                        <h4 className="font-extrabold text-sm text-slate-900">SMS & App Check</h4>
                        <span className="text-[11px] text-amber-700 font-bold">Airtel Gabon & Moov Africa</span>
                      </div>
                    </div>

                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] font-bold text-slate-400 uppercase">Envois SMS OTP</span>
                      <p className="text-2xl font-black text-amber-600">500 à 1 000 SMS / sec</p>
                      <span className="text-[11px] text-slate-500">via Infobip 2FA SMS</span>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      Le seul facteur limitant au Gabon est le débit de distribution des SMS par les opérateurs locaux (Airtel / Moov). Avec une route directe SMPP, la plateforme délivre le code OTP en moins de 3 secondes.
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* VIEW 6: PASSERELLE DE PAIEMENT MYPVIT (PAR DÉFAUT) + REPLI SINGPAY */}
      {activeTab === 'PAYMENTS' && isSuper && (
        <div className="space-y-6">
          {/* Header & Sélecteur de passerelle par défaut */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-5">
            <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="bg-blue-100 text-blue-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-sm">
                    Passerelle Officielle Gabon
                  </span>
                  <span className="bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-sm">
                    Défaut : {defaultGateway === 'mypvit' ? 'myPvit' : 'SingPay'}
                  </span>
                  {defaultGateway === 'mypvit' ? (
                    mypvitConfig.isConfigured ? (
                      mypvitConfig.isLive ? (
                        <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block" />
                          myPvit Actif (Airtel & Moov)
                        </span>
                      ) : (
                        <span className="bg-slate-200 text-slate-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-slate-300">
                          myPvit en pause
                        </span>
                      )
                    ) : (
                      <span className="bg-amber-100 text-amber-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-amber-300">
                        Configuration myPvit requise
                      </span>
                    )
                  ) : gatewayConfig.clientId && gatewayConfig.hasClientSecret && gatewayConfig.walletId && (gatewayConfig.hasDisbursementId || gatewayConfig.disbursementId) ? (
                    gatewayConfig.isLive ? (
                      <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block" />
                        SingPay Actif (Repli)
                      </span>
                    ) : (
                      <span className="bg-slate-200 text-slate-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-slate-300">
                        SingPay en pause
                      </span>
                    )
                  ) : (
                    <span className="bg-slate-100 text-slate-600 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-slate-300">
                      Configuration SingPay requise
                    </span>
                  )}
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-2">
                  Passerelle de Paiement Gabon — myPvit & SingPay
                </h2>
                <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                  <strong>myPvit</strong> est la passerelle par défaut pour les paiements Mobile Money USSD Push (<strong>Airtel Money</strong> et <strong>Moov Money</strong>, frais opérateur à la charge du client). SingPay reste conservé en passerelle secondaire / réconciliation historique.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href="https://docs.mypvit.pro/fr"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer"
                >
                  <span>Documentation myPvit</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            {/* Sélecteur de passerelle par défaut */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={isSavingDefaultGateway}
                onClick={() => {
                  if (defaultGateway !== 'mypvit') {
                    executeSwitchDefaultGateway('mypvit');
                  }
                }}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                  defaultGateway === 'mypvit'
                    ? 'bg-blue-50 border-blue-500 ring-2 ring-blue-500/20'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-slate-900">myPvit (Par défaut)</span>
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                    defaultGateway === 'mypvit'
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}>
                    {defaultGateway === 'mypvit' ? 'Sélectionné' : 'Activer'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Airtel Money + Moov Money via USSD Push REST v2 (<code>owner_charge: CUSTOMER</code>).
                </p>
              </button>

              <button
                type="button"
                disabled={isSavingDefaultGateway}
                onClick={() => {
                  if (defaultGateway !== 'singpay') {
                    executeSwitchDefaultGateway('singpay');
                  }
                }}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                  defaultGateway === 'singpay'
                    ? 'bg-indigo-50 border-indigo-500 ring-2 ring-indigo-500/20'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-slate-900">SingPay (Secondaire / Repli)</span>
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                    defaultGateway === 'singpay'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}>
                    {defaultGateway === 'singpay' ? 'Sélectionné' : 'Basculer'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Passerelle historique SingPay Gabon (Airtel Money uniquement, Moov en standby).
                </p>
              </button>
            </div>

            {/* Status Alert Banner myPvit */}
            {mypvitConfig.isConfigured ? (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-900 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <p className="font-extrabold text-emerald-950">Passerelle myPvit configurée</p>
                  <p className="text-emerald-800 leading-relaxed text-[11px]">
                    Callback : <strong className="font-mono">{mypvitConfig.callbackUrlCode}</strong> ·
                    Auth : <strong>{mypvitConfig.codeUrlSecret && mypvitConfig.hasSecretPassword ? 'Renouvellement auto (/renew-secret)' : 'Clé X-Secret statique'}</strong>
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      mypvitConfig.operatorAvailability?.AIRTEL_MONEY
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                      Airtel Money : {mypvitConfig.operatorAvailability?.AIRTEL_MONEY ? 'Actif' : 'Non configuré'}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      mypvitConfig.operatorAvailability?.MOOV_MONEY
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                      Moov Money : {mypvitConfig.operatorAvailability?.MOOV_MONEY ? 'Actif' : 'Non configuré'}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      mypvitConfig.operatorAvailability?.VISA_MASTERCARD
                        ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                      Visa / Mastercard : {mypvitConfig.operatorAvailability?.VISA_MASTERCARD ? 'Actif' : 'Incomplet'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-extrabold text-amber-950">Identifiants API myPvit requis</p>
                  <p className="text-amber-800 leading-relaxed text-[11px]">
                    Renseignez votre code de compte d'opération (<code>ACC_...</code>), vos codes d'URL (paiement, statut, secret), votre code callback et votre mot de passe API (ou clé X-Secret) ci-dessous.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Formulaire myPvit */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-4 border-b border-slate-100 gap-2">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base">Configuration des Clés API myPvit</h3>
                <p className="text-xs text-slate-500">Stockage sécurisé dans <code>private_config/mypvit</code>, accessible uniquement côté serveur Cloud Functions.</p>
              </div>
              <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
                {mypvitConfig.updatedAt ? `Dernière modification : ${new Date(mypvitConfig.updatedAt).toLocaleDateString('fr-FR')} par ${mypvitConfig.updatedBy ? mypvitConfig.updatedBy.slice(0, 8) : 'Super Admin'}` : 'Configuration initiale'}
              </span>
            </div>

            {/* Section Callback URL myPvit */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-slate-800 block">URL de Callback myPvit</span>
                  <span className="text-[11px] text-slate-500">À enregistrer dans votre tableau de bord myPvit (URLs ➔ +Url type Callback) pour obtenir votre <code>callback_url_code</code>.</span>
                </div>
                <button
                  type="button"
                  disabled={isRotatingMypvitSecret}
                  onClick={handleRotateMypvitWebhookSecret}
                  className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRotatingMypvitSecret ? 'animate-spin' : ''}`} />
                  <span>Régénérer le secret</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={mypvitConfig.webhookUrl || ''}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono text-slate-700 select-all"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (mypvitConfig.webhookUrl) {
                      navigator.clipboard.writeText(mypvitConfig.webhookUrl)
                        .then(() => {
                          setCopiedMypvitWebhook(true);
                          setTimeout(() => setCopiedMypvitWebhook(false), 2000);
                        })
                        .catch((err) => console.warn('Erreur écriture presse-papier:', err));
                    }
                  }}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold shrink-0 cursor-pointer"
                >
                  {copiedMypvitWebhook ? 'Copié !' : 'Copier'}
                </button>
              </div>
              {rotatedMypvitWebhookUrl && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5">
                  <p className="text-xs font-bold text-amber-900">
                    Nouveau secret myPvit généré ! Copiez l'URL complète ci-dessous (affichée une seule fois) :
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={rotatedMypvitWebhookUrl}
                      className="w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-xs font-mono text-amber-950 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(rotatedMypvitWebhookUrl)
                          .then(() => {
                            setCopiedMypvitWebhook(true);
                            setTimeout(() => setCopiedMypvitWebhook(false), 2000);
                          })
                          .catch((err) => console.warn('Erreur écriture presse-papier:', err));
                      }}
                      className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer"
                    >
                      Copier
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveMyPvitConfig} className="space-y-5">
              {/* Section Comptes d'opération par opérateur */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div>
                    <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                      Comptes d'opération myPvit (<code className="text-blue-600 lowercase">ACC_...</code>) par opérateur
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      En Production, chaque opérateur dispose de son propre code <code>ACC_...</code> dans votre console PVit. Chaque moyen de paiement s'active automatiquement côté client dès que ses identifiants sont renseignés.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Compte Airtel Money */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-slate-700">
                        Compte Airtel Money (Production)
                      </label>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        mypvitConfig.operationAccountCodeAirtel.trim() || mypvitConfig.operationAccountCode.trim()
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}>
                        {mypvitConfig.operationAccountCodeAirtel.trim() || mypvitConfig.operationAccountCode.trim() ? 'Actif' : 'Inactif'}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={mypvitConfig.operationAccountCodeAirtel}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, operationAccountCodeAirtel: e.target.value })}
                      placeholder="Ex: ACC_6B2472CD8F0DC"
                      className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                    />
                  </div>

                  {/* Compte Moov Money */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-slate-700">
                        Compte Moov Money (Production)
                      </label>
                      {(() => {
                        const hasAnyPerOp = Boolean(
                          mypvitConfig.operationAccountCodeAirtel.trim() ||
                            mypvitConfig.operationAccountCodeMoov.trim() ||
                            mypvitConfig.operationAccountCodeVisa.trim()
                        );
                        const moovReady = Boolean(
                          mypvitConfig.operationAccountCodeMoov.trim() ||
                            (!hasAnyPerOp && mypvitConfig.operationAccountCode.trim())
                        );
                        return (
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            moovReady ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                          }`}>
                            {moovReady ? 'Actif' : 'Inactif'}
                          </span>
                        );
                      })()}
                    </div>
                    <input
                      type="text"
                      value={mypvitConfig.operationAccountCodeMoov}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, operationAccountCodeMoov: e.target.value })}
                      placeholder="Ex: ACC_MOOV_XXXXXX"
                      className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                    />
                  </div>

                  {/* Compte Visa / Mastercard */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-slate-700">
                        Compte Visa / Mastercard (Production)
                      </label>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        mypvitConfig.operationAccountCodeVisa.trim() &&
                        mypvitConfig.codeUrlLink.trim() &&
                        mypvitConfig.successRedirectionUrlCode.trim() &&
                        mypvitConfig.failedRedirectionUrlCode.trim()
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}>
                        {mypvitConfig.operationAccountCodeVisa.trim() &&
                        mypvitConfig.codeUrlLink.trim() &&
                        mypvitConfig.successRedirectionUrlCode.trim() &&
                        mypvitConfig.failedRedirectionUrlCode.trim()
                          ? 'Actif'
                          : 'Incomplet'}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={mypvitConfig.operationAccountCodeVisa}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, operationAccountCodeVisa: e.target.value })}
                      placeholder="Ex: ACC_VISA_XXXXXX"
                      className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                    />
                    <span className="text-[10px] text-slate-400">Requiert aussi le Code URL Link et les 2 codes de redirection ci-dessous.</span>
                  </div>

                  {/* Compte Sandbox / Repli générique */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Compte Sandbox / Repli générique (Optionnel)
                    </label>
                    <input
                      type="text"
                      value={mypvitConfig.operationAccountCode}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, operationAccountCode: e.target.value })}
                      placeholder="Ex: ACC_6B0EA55EDC179 (laisser vide si comptes prod dédiés)"
                      className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                    />
                    <span className="text-[10px] text-slate-400">Utilisé comme compte de repli si un opérateur n'a pas de code spécifique (ex: compte TEST).</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Callback URL Code */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code Callback URL (<code className="text-blue-600 lowercase">callback_url_code</code>)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.callbackUrlCode}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, callbackUrlCode: e.target.value })}
                    placeholder="Ex: CB_XXXXXXXX"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Code attribué par myPvit après enregistrement de l'URL de callback ci-dessus.</span>
                </div>

                {/* Code URL Link (Visa / Mastercard) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code URL Link (<code className="text-indigo-600 lowercase">code_url_link</code> — Carte bancaire)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.codeUrlLink}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, codeUrlLink: e.target.value })}
                    placeholder="Ex: JFRUVAF6ISRHKD79 ou /JFRUVAF6ISRHKD79/link"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Endpoint LINK de votre console myPvit pour les paiements Visa / Mastercard.</span>
                </div>

                {/* Code URL Redirection Succès */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code URL Redirection Succès (Visa / Mastercard)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.successRedirectionUrlCode}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, successRedirectionUrlCode: e.target.value })}
                    placeholder="Ex: SUCC_XXXXXX"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Ex. d'URL à enregistrer sur myPvit : <code>https://bizboosterstore.com/?payment=success</code> (n'importe quelle URL HTTPS de votre site fonctionne).</span>
                </div>

                {/* Code URL Redirection Échec */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code URL Redirection Échec (Visa / Mastercard)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.failedRedirectionUrlCode}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, failedRedirectionUrlCode: e.target.value })}
                    placeholder="Ex: FAIL_XXXXXX"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Ex. d'URL à enregistrer sur myPvit : <code>https://bizboosterstore.com/?payment=failed</code> (n'importe quelle URL HTTPS de votre site fonctionne).</span>
                </div>

                {/* Code URL Paiement */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code URL Paiement (<code className="text-blue-600 lowercase">code_url_payment</code>)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.codeUrlPayment}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, codeUrlPayment: e.target.value })}
                    placeholder="Ex: AZLPKK2PHOMR8R9D ou /v2/AZLPKK2PHOMR8R9D/rest"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Code ou chemin complet REST paiement copié depuis votre console myPvit.</span>
                </div>

                {/* Code URL Statut */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code URL Statut (<code className="text-blue-600 lowercase">code_url_status</code>)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.codeUrlStatus}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, codeUrlStatus: e.target.value })}
                    placeholder="Ex: YNIPGRDR5E600BAS ou /YNIPGRDR5E600BAS/status"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Code ou chemin complet CHECK STATUS depuis votre console myPvit.</span>
                </div>

                {/* Code URL Secret */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Code URL Renew-Secret (<code className="text-blue-600 lowercase">code_url_secret</code>)
                  </label>
                  <input
                    type="text"
                    value={mypvitConfig.codeUrlSecret}
                    onChange={(e) => setMypvitConfig({ ...mypvitConfig, codeUrlSecret: e.target.value })}
                    placeholder="Ex: E398AEQ2VJK0KDZQ ou /E398AEQ2VJK0KDZQ/renew-secret"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Compatible v1 et v2 (renouvellement automatique de X-Secret).</span>
                </div>

                {/* Mot de passe API Renew-Secret */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Mot de passe API (<code className="text-blue-600 lowercase">renew-secret</code>)
                  </label>
                  <div className="relative">
                    <input
                      type={showMypvitPassword ? 'text' : 'password'}
                      value={mypvitConfig.secretPassword}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, secretPassword: e.target.value })}
                      placeholder={mypvitConfig.hasSecretPassword ? 'Laisser vide pour conserver ••••••••' : 'Mot de passe API configuré sur myPvit'}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMypvitPassword(!showMypvitPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showMypvitPassword ? 'Masquer' : 'Afficher'}
                    >
                      {showMypvitPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {mypvitConfig.hasSecretPassword ? 'Mot de passe enregistré. Laisser vide pour le conserver.' : 'Permet au serveur de renouveler X-Secret automatiquement.'}
                  </span>
                </div>

                {/* Clé X-Secret Statique (optionnelle / repli) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Clé X-Secret (Optionnel si Renew-Secret actif)
                  </label>
                  <div className="relative">
                    <input
                      type={showMypvitSecretKey ? 'text' : 'password'}
                      value={mypvitConfig.secretKey}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, secretKey: e.target.value })}
                      placeholder={mypvitConfig.hasSecretKey ? 'Laisser vide pour conserver ••••' : 'sk_live_... (si saisie manuelle)'}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMypvitSecretKey(!showMypvitSecretKey)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showMypvitSecretKey ? 'Masquer' : 'Afficher'}
                    >
                      {showMypvitSecretKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {mypvitConfig.hasSecretKey ? 'Clé secrète enregistrée. Laisser vide pour la conserver.' : 'Utilisée directement en en-tête X-Secret si Renew-Secret n’est pas configuré.'}
                  </span>
                </div>

                {/* Interrupteur Paiements myPvit actifs */}
                <div className="space-y-1.5 flex flex-col justify-center">
                  <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    État des Paiements myPvit
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer w-fit">
                    <input
                      type="checkbox"
                      checked={mypvitConfig.isLive}
                      onChange={(e) => setMypvitConfig({ ...mypvitConfig, isLive: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="relative shrink-0 w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:shadow-xs after:transition-all peer-checked:bg-emerald-600"></div>
                    <span className="ml-3 text-xs font-extrabold text-slate-800">
                      {mypvitConfig.isLive ? 'Paiements myPvit actifs' : 'Paiements myPvit suspendus'}
                    </span>
                  </label>
                  <span className="text-[10px] text-slate-400">
                    {mypvitConfig.isLive
                      ? 'Les paiements myPvit sont activés (enregistrez pour appliquer).'
                      : 'Activez cet interrupteur puis enregistrez pour autoriser les paiements myPvit.'}
                  </span>
                </div>
              </div>

              {/* Section optionnelle : mots de passe API par opérateur */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowMypvitOperatorPasswords(!showMypvitOperatorPasswords)}
                  className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer"
                >
                  <span>Mots de passe API spécifiques par opérateur (optionnel — par défaut partagé ci-dessus)</span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${showMypvitOperatorPasswords ? 'rotate-180' : ''}`} />
                </button>
                {showMypvitOperatorPasswords && (
                  <div className="p-4 bg-white grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-200">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-700">Mot de passe Airtel</label>
                      <input
                        type="password"
                        value={mypvitConfig.secretPasswordAirtel}
                        onChange={(e) => setMypvitConfig({ ...mypvitConfig, secretPasswordAirtel: e.target.value })}
                        placeholder={mypvitConfig.hasSecretPasswordAirtel ? 'Enregistré (laisser vide)' : 'Utilise le mot de passe principal'}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-700">Mot de passe Moov</label>
                      <input
                        type="password"
                        value={mypvitConfig.secretPasswordMoov}
                        onChange={(e) => setMypvitConfig({ ...mypvitConfig, secretPasswordMoov: e.target.value })}
                        placeholder={mypvitConfig.hasSecretPasswordMoov ? 'Enregistré (laisser vide)' : 'Utilise le mot de passe principal'}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-700">Mot de passe Visa / Mastercard</label>
                      <input
                        type="password"
                        value={mypvitConfig.secretPasswordVisa}
                        onChange={(e) => setMypvitConfig({ ...mypvitConfig, secretPasswordVisa: e.target.value })}
                        placeholder={mypvitConfig.hasSecretPasswordVisa ? 'Enregistré (laisser vide)' : 'Utilise le mot de passe principal'}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono text-slate-900"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between pt-4 border-t border-slate-100 gap-3">
                <div>
                  {mypvitSaveSuccess && (
                    <span className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Configuration myPvit enregistrée avec succès dans Firebase !
                    </span>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSavingMypvit}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-md transition-all flex items-center gap-2 cursor-pointer w-full sm:w-auto justify-center"
                >
                  {isSavingMypvit ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{isSavingMypvit ? 'Enregistrement...' : 'Enregistrer la configuration myPvit'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Tests Sandbox myPvit (Validation Passage en Production) */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-indigo-600" />
                  <span>Tests Sandbox myPvit (Passage en Production)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pour débloquer le mode Production sur myPvit, effectuez au moins <strong>2 succès</strong> (montant ≤ 1 000 FCFA) et <strong>2 échecs</strong> (montant &gt; 1 000 FCFA) avec réponse callback valide depuis votre compte test.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-[11px] font-black px-2.5 py-1 rounded-full border ${
                  sandboxSuccessCount >= 2
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}>
                  Succès : {Math.min(sandboxSuccessCount, 2)} / 2{sandboxSuccessCount > 2 ? ` (${sandboxSuccessCount})` : ''}
                </span>
                <span className={`text-[11px] font-black px-2.5 py-1 rounded-full border ${
                  sandboxFailedCount >= 2
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}>
                  Échecs : {Math.min(sandboxFailedCount, 2)} / 2{sandboxFailedCount > 2 ? ` (${sandboxFailedCount})` : ''}
                </span>
              </div>
            </div>

            {mypvitConfig.isLive && (
              <div className="bg-red-50 border border-red-300 rounded-2xl p-3 text-xs text-red-900 flex items-center gap-2 font-bold">
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                <span>Mode Production (isLive=ON) actif : les tests Sandbox sont automatiquement bloqués pour éviter tout débit réel.</span>
              </div>
            )}

            {!mypvitConfig.isConfigured && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Enregistrez d'abord vos identifiants myPvit ci-dessus avant de lancer les tests Sandbox.</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Opérateur de test
                </label>
                <select
                  value={sandboxOperator}
                  onChange={(e) => setSandboxOperator(e.target.value as 'AIRTEL_MONEY' | 'MOOV_MONEY' | 'VISA_MASTERCARD')}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                >
                  <option value="AIRTEL_MONEY">Airtel Money (74 / 76 / 77)</option>
                  <option value="MOOV_MONEY">Moov Money (60 / 62 / 65 / 66)</option>
                  <option value="VISA_MASTERCARD">Visa / Mastercard (/link)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  {sandboxOperator === 'VISA_MASTERCARD' ? 'Numéro client (optionnel)' : 'Numéro de test (+241)'}
                </label>
                <input
                  type="tel"
                  value={sandboxPhone}
                  onChange={(e) => {
                    setSandboxPhone(e.target.value);
                    setSandboxError(null);
                  }}
                  placeholder={
                    sandboxOperator === 'AIRTEL_MONEY'
                      ? 'Ex: 74000000'
                      : sandboxOperator === 'VISA_MASTERCARD'
                        ? 'Optionnel pour carte bancaire'
                        : 'Ex: 62000000'
                  }
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!mypvitConfig.isConfigured || mypvitConfig.isLive || sandboxRunning !== null}
                  onClick={() => handleRunSandboxTest('SUCCESS')}
                  className="flex-1 px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {sandboxRunning === 'SUCCESS' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Test Succès (500 F)</span>
                </button>
                <button
                  type="button"
                  disabled={!mypvitConfig.isConfigured || mypvitConfig.isLive || sandboxRunning !== null}
                  onClick={() => handleRunSandboxTest('FAILED')}
                  className="flex-1 px-3.5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {sandboxRunning === 'FAILED' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Test Échec (1 500 F)</span>
                </button>
              </div>
            </div>

            {sandboxError && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs font-semibold text-red-800 flex items-center gap-2">
                <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{sandboxError}</span>
              </div>
            )}

            {mergedSandboxTests.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[10px] uppercase">
                    <tr>
                      <th className="py-2 px-3">Référence</th>
                      <th className="py-2 px-3">ID myPvit</th>
                      <th className="py-2 px-3">Scénario / Montant</th>
                      <th className="py-2 px-3">Statut</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mergedSandboxTests.slice(0, 10).map((t) => (
                      <tr key={t.reference} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono font-bold text-slate-800">{t.reference}</td>
                        <td className="py-2 px-3 font-mono text-slate-600">{t.transactionId || '—'}</td>
                        <td className="py-2 px-3">
                          <span className="font-bold text-slate-800">{formatFCFA(t.amount)}</span>
                          <span className="ml-1.5 text-[10px] text-slate-500">({t.expectedScenario})</span>
                        </td>
                        <td className="py-2 px-3">
                          <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            t.status === 'SUCCESS'
                              ? 'bg-emerald-100 text-emerald-800'
                              : t.status === 'FAILED'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}>
                            {t.status}
                          </span>
                          {t.message && (
                            <span className="block text-[10px] text-slate-500 truncate max-w-[220px] mt-0.5">
                              {t.message}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            disabled={sandboxCheckingRef === t.reference}
                            onClick={() => handleCheckSandboxStatus(t.reference)}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className={`w-3 h-3 ${sandboxCheckingRef === t.reference ? 'animate-spin' : ''}`} />
                            <span>Vérifier</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Section repliable : Configuration SingPay (Secondaire / Repli) */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-4 border-b border-slate-100 gap-2">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                  <span>Configuration SingPay (Passerelle de repli)</span>
                  <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                    {defaultGateway === 'singpay' ? 'Active' : 'Secondaire'}
                  </span>
                </h3>
                <p className="text-xs text-slate-500">Conservée pour bascule de secours ou suivi des transactions SingPay existantes.</p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href="https://client.singpay.ga/doc/reference/index.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <span>Doc SingPay</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setShowSingPayLegacy(!showSingPayLegacy)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  {showSingPayLegacy ? 'Masquer SingPay' : 'Configurer SingPay'}
                </button>
              </div>
            </div>

            {showSingPayLegacy && (
              <div className="space-y-6">
                {gatewayConfig.clientId && gatewayConfig.hasClientSecret && gatewayConfig.walletId && (gatewayConfig.hasDisbursementId || gatewayConfig.disbursementId) ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-900 flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-extrabold text-emerald-950">Passerelle SingPay prête</p>
                      <p className="text-emerald-800 leading-relaxed text-[11px]">
                        Wallet de reversement (<code className="text-emerald-900">disbursement</code>) :{' '}
                        <strong className="font-mono">{gatewayConfig.disbursementId || '••••••••'}</strong>.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-extrabold text-amber-950">Identifiants API SingPay incomplets</p>
                      <p className="text-amber-800 leading-relaxed text-[11px]">
                        Renseignez Client ID, Client Secret, Wallet ID et Disbursement ID si vous souhaitez activer SingPay en secours.
                      </p>
                    </div>
                  </div>
                )}

            {/* Section Webhook */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-slate-800 block">URL de Webhook SingPay</span>
                  <span className="text-[11px] text-slate-500">À enregistrer dans la console partenaire SingPay.</span>
                </div>
                <button
                  type="button"
                  disabled={isRotatingSecret}
                  onClick={handleRotateWebhookSecret}
                  className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRotatingSecret ? 'animate-spin' : ''}`} />
                  <span>Régénérer le secret</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={gatewayConfig.webhookUrl || ''}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono text-slate-700 select-all"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (gatewayConfig.webhookUrl) {
                      navigator.clipboard.writeText(gatewayConfig.webhookUrl)
                        .then(() => {
                          setCopiedWebhook(true);
                          setTimeout(() => setCopiedWebhook(false), 2000);
                        })
                        .catch((err) => console.warn('Erreur écriture presse-papier:', err));
                    }
                  }}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold shrink-0 cursor-pointer"
                >
                  {copiedWebhook ? 'Copié !' : 'Copier'}
                </button>
              </div>
              {rotatedWebhookUrl && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5">
                  <p className="text-xs font-bold text-amber-900">
                    Nouveau secret généré ! Copiez l'URL complète ci-dessous (affichée une seule fois) :
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={rotatedWebhookUrl}
                      className="w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-xs font-mono text-amber-950 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(rotatedWebhookUrl)
                          .then(() => {
                            setCopiedWebhook(true);
                            setTimeout(() => setCopiedWebhook(false), 2000);
                          })
                          .catch((err) => console.warn('Erreur écriture presse-papier:', err));
                      }}
                      className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer"
                    >
                      Copier
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveGatewayConfig} className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Client ID */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Client ID SingPay (<code className="text-blue-600 lowercase">x-client-id</code>)
                  </label>
                  <input
                    type="text"
                    value={gatewayConfig.clientId}
                    onChange={(e) => setGatewayConfig({ ...gatewayConfig, clientId: e.target.value })}
                    placeholder="Ex: 9b2d3e4f-..."
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">Identifiant client (masqué une fois enregistré).</span>
                </div>

                {/* Client Secret */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Client Secret SingPay (<code className="text-blue-600 lowercase">x-client-secret</code>)
                  </label>
                  <div className="relative">
                    <input
                      type={showSecretKey ? 'text' : 'password'}
                      value={gatewayConfig.clientSecret}
                      onChange={(e) => setGatewayConfig({ ...gatewayConfig, clientSecret: e.target.value })}
                      placeholder={gatewayConfig.hasClientSecret ? 'Laisser vide pour conserver •••• 1234' : 'Saisir le Client Secret'}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecretKey(!showSecretKey)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showSecretKey ? 'Masquer' : 'Afficher'}
                    >
                      {showSecretKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {gatewayConfig.hasClientSecret ? 'Clé secrète enregistrée. Laisser vide pour la conserver.' : 'Clé secrète OAuth 2.0 confidentielle.'}
                  </span>
                </div>

                {/* Wallet ID */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Wallet ID du Portefeuille (<code className="text-blue-600 lowercase">x-wallet</code>)
                  </label>
                  <input
                    type="text"
                    value={gatewayConfig.walletId}
                    onChange={(e) => setGatewayConfig({ ...gatewayConfig, walletId: e.target.value })}
                    placeholder="Ex: 60a7e4b9c..."
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">ID du portefeuille sur SingPay (affiché en clair pour vérification).</span>
                </div>

                {/* SingPay Disbursement Wallet ID */}
                <div className="space-y-1.5 md:col-span-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      ID Portefeuille de Reversement (<code className="text-indigo-600 lowercase">disbursement</code>)
                    </label>
                    {(gatewayConfig.hasDisbursementId || gatewayConfig.disbursementId) && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.2 rounded-full">
                        Actif
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={gatewayConfig.disbursementId}
                    onChange={(e) => setGatewayConfig({ ...gatewayConfig, disbursementId: e.target.value })}
                    placeholder={
                      gatewayConfig.hasDisbursementId
                        ? 'Saisir un nouvel ID pour remplacer la valeur masquée'
                        : 'Identifiant du portefeuille de reversement (SINGPAY_DISBURSEMENT_ID)'
                    }
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                  <span className="text-[10px] text-slate-400">
                    Identifiant alphanumérique du portefeuille SingPay où les frais collectés seront transférés (masqué une fois enregistré ; aussi configurable via Secret Manager <code>SINGPAY_DISBURSEMENT_ID</code>).
                  </span>
                </div>

                {/* Interrupteur Paiements actifs */}
                <div className="space-y-1.5 flex flex-col justify-center">
                  <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    État des Paiements
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer w-fit">
                    <input
                      type="checkbox"
                      checked={gatewayConfig.isLive}
                      onChange={(e) => setGatewayConfig({ ...gatewayConfig, isLive: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="relative shrink-0 w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:shadow-xs after:transition-all peer-checked:bg-emerald-600"></div>
                    <span className="ml-3 text-xs font-extrabold text-slate-800">
                      {gatewayConfig.isLive ? 'Paiements actifs' : 'Paiements suspendus'}
                    </span>
                  </label>
                  <span className="text-[10px] text-slate-400">Permet de suspendre temporairement les paiements sans effacer les clés.</span>
                </div>
              </div>

              {/* Feedback and submit */}
              <div className="flex flex-col sm:flex-row items-center justify-between pt-4 border-t border-slate-100 gap-3">
                <div>
                  {gatewaySaveSuccess && (
                    <span className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Configuration SingPay enregistrée avec succès dans Firebase !
                    </span>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSavingGateway}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-md transition-all flex items-center gap-2 cursor-pointer w-full sm:w-auto justify-center"
                >
                  {isSavingGateway ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{isSavingGateway ? 'Enregistrement...' : 'Enregistrer la configuration SingPay'}</span>
                </button>
              </div>
            </form>
              </div>
            )}
          </div>

          {/* Technical Architecture Details */}
          <div className="bg-slate-900 text-white rounded-3xl p-6 sm:p-8 border border-slate-800 shadow-sm space-y-4">
            <h3 className="font-extrabold text-base flex items-center gap-2 text-white">
              <Lock className="w-5 h-5 text-blue-400" />
              <span>Architecture de Sécurité des Passerelles (myPvit & SingPay)</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-300">
              <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/60 space-y-1.5">
                <span className="font-bold text-blue-300 block">1. Documents Fermés au Navigateur</span>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Les identifiants API sont stockés dans les documents privés Firestore <code>private_config/mypvit</code>, <code>private_config/singpay</code> et <code>private_config/gateway</code>, inaccessibles aux clients web et gérés côté Cloud Functions.
                </p>
              </div>
              <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/60 space-y-1.5">
                <span className="font-bold text-emerald-300 block">2. Journalisation d'Audit & Reconnexion</span>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Chaque modification de clés ou de passerelle génère un enregistrement immuable dans <code>gateway_audit</code> (jamais de secret) et exige une session connectée depuis moins de 10 minutes.
                </p>
              </div>
              <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/60 space-y-1.5">
                <span className="font-bold text-purple-300 block">3. Rotation X-Secret & Contrôle Montant</span>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Les secrets myPvit (<code>renew-secret</code> / <code>X-Secret</code>) et SingPay ne reviennent jamais au navigateur. Chaque callback est confirmé par requête GET serveur et contrôle strict du montant.
                </p>
              </div>
            </div>
          </div>

          {/* Modal de Confirmation de changement de portefeuille de reversement */}
          {disbursementConfirmModal.isOpen && (
            <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden p-6 space-y-4">
                <div className="flex items-center gap-2 text-amber-600 font-extrabold text-base">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                  <span>Confirmation de changement de portefeuille de reversement</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Attention : modifier l'identifiant <code>disbursement</code> redirige l'intégralité des paiements clients collectés vers ce nouveau portefeuille SingPay.
                </p>
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs space-y-2">
                  <div>
                    <span className="font-bold text-slate-700 block">Portefeuille de reversement (<code className="lowercase">disbursement</code>) :</span>
                    <span className="text-slate-400 font-mono">Ancien : {disbursementConfirmModal.oldDisbursementId || 'Non défini'}</span>
                    <span className="text-emerald-700 font-bold block font-mono">Nouveau : {disbursementConfirmModal.newDisbursementId}</span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 block">
                    Saisissez <span className="font-mono text-red-600 font-black">CONFIRMER</span> pour valider :
                  </label>
                  <input
                    type="text"
                    value={disbursementConfirmModal.confirmInput}
                    onChange={(e) => setDisbursementConfirmModal({ ...disbursementConfirmModal, confirmInput: e.target.value })}
                    placeholder="CONFIRMER"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setDisbursementConfirmModal({ isOpen: false, oldDisbursementId: '', newDisbursementId: '', confirmInput: '' })}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={disbursementConfirmModal.confirmInput !== 'CONFIRMER'}
                    onClick={async () => {
                      setDisbursementConfirmModal((prev) => ({ ...prev, isOpen: false }));
                      await executeSaveGatewayConfig();
                    }}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-md cursor-pointer"
                  >
                    Confirmer la modification
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* P8 : Paiements à vérifier manuellement (NEEDS_REVIEW) */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Paiements nécessitant une vérification manuelle ({needsReviewPayments.length})</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Transactions arrivées en fin de tentatives automatiques (myPvit / SingPay) sans confirmation définitive.
                </p>
              </div>
              <span className="text-[11px] font-bold text-slate-500">
                Total récent suivi : {payments.length} transaction(s)
              </span>
            </div>

            {needsReviewPayments.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-[10px] uppercase">
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Transaction / Passerelle</th>
                      <th className="py-2 px-3">Montant</th>
                      <th className="py-2 px-3">Téléphone masqué</th>
                      <th className="py-2 px-3">Objet & Diagnostic</th>
                      <th className="py-2 px-3 text-right">Actions Super Admin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {needsReviewPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-amber-50/40">
                        <td className="py-2.5 px-3 font-mono text-slate-600">
                          {p.createdAt ? new Date(p.createdAt).toLocaleString('fr-FR') : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                          <div>{p.mypvitTransactionId || p.singpayTransactionId || p.id}</div>
                          <div className="text-[10px] text-slate-500 font-normal">
                            {p.gateway || '—'} · {p.operator || '—'} · {p.providerStatus || p.status}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-black text-amber-800">
                          {formatFCFA(Number(p.amount) || 0)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          {p.clientPhoneMasked || p.phoneNumber || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          <div>{p.productId || p.purpose || '—'}</div>
                          {p.errorReason && (
                            <div className="text-[10px] text-rose-700 max-w-xs truncate" title={p.errorReason}>
                              {p.errorReason}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                          {onResolveNeedsReviewPayment && (
                            <button
                              type="button"
                              onClick={() => {
                                const note = window.prompt(`Motif d'arbitrage pour passer ${p.id} en FAILED :`, 'Vérifié auprès de la passerelle');
                                if (note && note.trim().length >= 5) {
                                  Promise.resolve(onResolveNeedsReviewPayment(p.id, 'FAILED', note.trim())).catch(() => {});
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10px] font-bold cursor-pointer"
                            >
                              Clore FAILED
                            </button>
                          )}
                          {onRefundPayment && (
                            <button
                              type="button"
                              onClick={() => {
                                const reason = window.prompt(`Motif de remboursement manuel pour ${p.id} :`, 'Remboursement manuel validé');
                                if (reason && reason.trim().length >= 5) {
                                  const restore = window.confirm('Restaurer également le coupon / promotion éventuel(le) associé(e) ?');
                                  Promise.resolve(onRefundPayment(p.id, reason.trim(), restore)).catch(() => {});
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Rembourser
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                Aucun paiement en statut NEEDS_REVIEW actuellement.
              </p>
            )}
          </div>

          {/* Modal de Reconnexion récente exigée */}
          {reauthModal.isOpen && (
            <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden p-6 space-y-4">
                <div className="flex items-center gap-2 text-red-600 font-extrabold text-base">
                  <Lock className="w-5 h-5 text-red-600 shrink-0" />
                  <span>Reconnexion de sécurité requise</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Votre dernière connexion date de plus de 10 minutes. Veuillez saisir votre mot de passe pour autoriser la modification critique des clés de paiement.
                </p>
                <form onSubmit={handleReauthSubmit} className="space-y-3">
                  <input
                    type="password"
                    value={reauthModal.password}
                    onChange={(e) => setReauthModal({ ...reauthModal, password: e.target.value })}
                    placeholder="Votre mot de passe"
                    required
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                  />
                  {reauthModal.error && (
                    <p className="text-xs text-red-600 font-bold">{reauthModal.error}</p>
                  )}
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setReauthModal({ isOpen: false, password: '', error: null, loading: false })}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      disabled={reauthModal.loading || !reauthModal.password}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-md cursor-pointer"
                    >
                      {reauthModal.loading ? 'Vérification...' : 'Valider la reconnexion'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 7: AUTHENTIFICATION SMS INFOBIP (SUPER ADMIN UNIQUEMENT) */}
      {activeTab === 'INFOBIP' && isSuper && (
        <InfobipAdminPanel isSuper={isSuper} onShowAlert={showAlert} />
      )}

      {/* VIEW 8: PROMOTIONS & COUPONS (SUPER ADMIN UNIQUEMENT) */}
      {activeTab === 'PROMOTIONS' && isSuper && (
        <PromotionsAdminPanel promotions={promotions} />
      )}

      {/* VIEW 9: JOURNAL D'ACTIVITÉ HOLISTIQUE (TOUS ADMINS, SENSIBLE = SUPER ADMIN) */}
      {activeTab === 'JOURNAL' && (
        <ActivityJournalPanel entries={activityLogs} isSuper={isSuper} />
      )}

      {/* MODAL SUPPRESSION DE COMPTE SUPER ADMIN (MOT DE PASSE REQUIS) */}
      {deleteAccountModal.user && (
        <div className="fixed inset-0 z-60 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-red-200 overflow-hidden my-auto">
            <div className="bg-red-700 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Trash2 className="w-5 h-5 text-red-200" />
                <div>
                  <h3 className="font-black text-base">Supprimer ce compte définitivement</h3>
                  <p className="text-[11px] text-red-100">Action irréversible • Journalisée (Super Admin)</p>
                </div>
              </div>
              <button
                type="button"
                disabled={deleteAccountModal.loading}
                onClick={() => setDeleteAccountModal({ user: null, password: '', reason: '', loading: false, error: null })}
                className="p-1.5 rounded-xl hover:bg-red-600 text-red-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmDeleteAccount} className="p-5 space-y-4">
              <div className="bg-red-50 border border-red-200 rounded-2xl p-3.5 text-xs text-red-900 space-y-1.5">
                <div className="font-black">
                  Compte ciblé : {deleteAccountModal.user.name || 'Sans nom'} (
                  {isUserAdmin(deleteAccountModal.user) ? 'Modérateur' : 'Annonceur'})
                </div>
                <div className="font-mono text-[11px] text-red-800">
                  {deleteAccountModal.user.contactPhone || deleteAccountModal.user.phoneNumber || deleteAccountModal.user.id}
                </div>
                <p className="text-[11px] text-red-800 leading-relaxed pt-1">
                  Seront supprimés : profil utilisateur, favoris, préférences, brouillons, toutes ses annonces passées et en ligne (+ photos/vidéos/CVs), pièce KYC et accès Auth. Les paiements seront préservés et anonymisés pour l&apos;audit comptable.
                </p>
              </div>

              {deleteAccountModal.error && (
                <div className="bg-red-100 border border-red-300 text-red-900 text-xs font-bold rounded-xl p-3">
                  {deleteAccountModal.error}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Motif de la suppression (optionnel)
                </label>
                <input
                  type="text"
                  value={deleteAccountModal.reason}
                  onChange={(e) => setDeleteAccountModal((prev) => ({ ...prev, reason: e.target.value }))}
                  placeholder="Ex: Demande utilisateur / Fraude avérée..."
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mot de passe Super Administrateur *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    autoFocus
                    value={deleteAccountModal.password}
                    onChange={(e) => setDeleteAccountModal((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder="Saisissez votre mot de passe pour confirmer"
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={deleteAccountModal.loading}
                  onClick={() => setDeleteAccountModal({ user: null, password: '', reason: '', loading: false, error: null })}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={deleteAccountModal.loading || !deleteAccountModal.password}
                  className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {deleteAccountModal.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>Supprimer définitivement</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 0: PASSWORD CONFIRMATION FOR CLOSING / OPENING PUBLIC SITE */}
      {comingSoonPasswordModal.isOpen && (
        <div
          className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="coming-soon-password-title"
        >
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
            <div
              className={`${
                comingSoonPasswordModal.targetVal ? 'bg-amber-500 text-slate-950' : 'bg-emerald-700 text-white'
              } p-5 flex items-center justify-between`}
            >
              <div className="flex items-center gap-2">
                {comingSoonPasswordModal.targetVal ? (
                  <Lock className="w-5 h-5" />
                ) : (
                  <Globe className="w-5 h-5" />
                )}
                <h3 id="coming-soon-password-title" className="font-black text-base">
                  {comingSoonPasswordModal.targetVal
                    ? 'Fermer le site public'
                    : 'Afficher le site public'}
                </h3>
              </div>
              <button
                type="button"
                disabled={comingSoonPasswordModal.loading}
                onClick={() =>
                  setComingSoonPasswordModal({
                    isOpen: false,
                    targetVal: false,
                    password: '',
                    loading: false,
                    error: null,
                  })
                }
                aria-label="Fermer"
                className={`p-1.5 rounded-xl cursor-pointer ${
                  comingSoonPasswordModal.targetVal
                    ? 'hover:bg-amber-400 text-slate-900'
                    : 'hover:bg-emerald-600 text-emerald-100'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmToggleComingSoon} className="p-5 space-y-4">
              <div
                className={`rounded-2xl p-3.5 text-xs leading-relaxed border ${
                  comingSoonPasswordModal.targetVal
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                {comingSoonPasswordModal.targetVal ? (
                  <>
                    Cette action va <strong>fermer l&apos;accès au site public</strong> et afficher la page « Bientôt en ligne » à tous les visiteurs.
                  </>
                ) : (
                  <>
                    Cette action va <strong>rouvrir le site public</strong> et le rendre accessible à tous les visiteurs immédiatement.
                  </>
                )}
              </div>

              {comingSoonPasswordModal.error && (
                <div className="bg-red-100 border border-red-300 text-red-900 text-xs font-bold rounded-xl p-3">
                  {comingSoonPasswordModal.error}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mot de passe Super Administrateur *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    autoFocus
                    value={comingSoonPasswordModal.password}
                    onChange={(e) =>
                      setComingSoonPasswordModal((prev) => ({
                        ...prev,
                        password: e.target.value,
                        error: null,
                      }))
                    }
                    placeholder="Saisissez votre mot de passe pour confirmer"
                    className={`w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-xs font-semibold focus:ring-2 focus:outline-hidden ${
                      comingSoonPasswordModal.targetVal
                        ? 'focus:ring-amber-500'
                        : 'focus:ring-emerald-500'
                    }`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={comingSoonPasswordModal.loading}
                  onClick={() =>
                    setComingSoonPasswordModal({
                      isOpen: false,
                      targetVal: false,
                      password: '',
                      loading: false,
                      error: null,
                    })
                  }
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={comingSoonPasswordModal.loading || !comingSoonPasswordModal.password}
                  className={`px-4 py-2.5 rounded-xl disabled:opacity-50 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer ${
                    comingSoonPasswordModal.targetVal
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {comingSoonPasswordModal.loading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : comingSoonPasswordModal.targetVal ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <Globe className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {comingSoonPasswordModal.targetVal
                      ? 'Confirmer la fermeture'
                      : 'Mettre le site en ligne'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 1: REJECTION / SUSPENSION REASON FOR AD */}
      {rejectingAd && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className={`${adActionMode === 'SUSPEND' ? 'bg-amber-600' : 'bg-red-600'} text-white p-5 flex items-center justify-between`}>
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-200" />
                <h3 className="font-extrabold text-base">
                  {adActionMode === 'SUSPEND'
                    ? "Suspendre l'annonce (retrait catalogue)"
                    : adActionMode === 'HIDE'
                      ? "Masquer l'annonce du catalogue"
                      : adActionMode === 'CHANGES'
                        ? 'Demander des modifications'
                        : "Rejeter l'annonce"}
                </h3>
              </div>
              <button
                onClick={() => {
                  setRejectingAd(null);
                  setAdActionMode('REJECT');
                  setCustomRejectText('');
                  setRejectReason('');
                }}
                className="text-white/80 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <span className="text-xs text-slate-500">Annonce concernée :</span>
                <p className="font-extrabold text-slate-900 text-sm">{rejectingAd.title}</p>
                <p className="text-xs text-slate-600">
                  Déposée par {rejectingAd.contactName} ({rejectingAd.contactPhone})
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  {adActionMode === 'SUSPEND' ? 'Sélectionner un motif de suspension prédéfini :' : 'Sélectionner un motif de rejet prédéfini :'}
                </label>
                <select
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                >
                  {PRESET_REASONS.map((r, i) => (
                    <option key={i} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Ou préciser un motif sur-mesure :
                </label>
                <textarea
                  value={customRejectText}
                  onChange={(e) => setCustomRejectText(e.target.value)}
                  maxLength={500}
                  rows={3}
                  placeholder="Ex: Photos non conformes, prix erroné, contenu contraire aux CGU..."
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-red-500 focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busyIds.has(rejectingAd.id)}
                  onClick={() => {
                    setRejectingAd(null);
                    setAdActionMode('REJECT');
                    setCustomRejectText('');
                    setRejectReason('');
                  }}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 disabled:opacity-50"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={busyIds.has(rejectingAd.id)}
                  onClick={handleConfirmRejectAd}
                  className={`px-5 py-2.5 ${adActionMode === 'SUSPEND' ? 'bg-amber-600 hover:bg-amber-700' : adActionMode === 'CHANGES' ? 'bg-blue-600 hover:bg-blue-700' : adActionMode === 'HIDE' ? 'bg-slate-700 hover:bg-slate-800' : 'bg-red-600 hover:bg-red-700'} disabled:opacity-50 text-white text-xs font-extrabold rounded-xl shadow-md transition-all`}
                >
                  {busyIds.has(rejectingAd.id)
                    ? 'Traitement...'
                    : adActionMode === 'SUSPEND'
                      ? 'Confirmer la suspension'
                      : adActionMode === 'CHANGES'
                        ? 'Envoyer la demande'
                        : adActionMode === 'HIDE'
                          ? 'Confirmer le masquage'
                          : 'Confirmer le rejet et notifier'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: FULL-SIZE KYC DOCUMENT VIEWER (S-06, S-14, Signed URLs & PDF) */}
      {previewKycUser && (() => {
        const isStorageSafe = isValidPrivateDocumentRef(previewKycUser.idDocumentUrl, ['kyc']);
        const isPdf = (previewKycUser.idDocumentUrl || '').toLowerCase().includes('.pdf');
        const kycStatus = (previewKycUser.idVerificationStatus || '').toUpperCase();
        const isPending = kycStatus === 'PENDING';
        const canApprove = isPending && isStorageSafe && Boolean(kycSignedUrl) && kycImageLoaded && !kycImageError && !busyIds.has(previewKycUser.id);

        return (
          <div className="fixed inset-0 z-60 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
              <div className="bg-indigo-950 text-white p-5 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="bg-indigo-500 text-white text-[10px] font-black uppercase px-2 py-0.5 rounded">
                      {previewKycUser.idDocumentType || 'CNI'}
                    </span>
                    <h3 className="font-extrabold text-base">Pièce d'Identité Annonceur</h3>
                  </div>
                  <p className="text-xs text-indigo-300 mt-0.5">
                    {previewKycUser.name} ({previewKycUser.contactPhone || previewKycUser.phoneNumber})
                  </p>
                </div>
                <button
                  onClick={() => setPreviewKycUser(null)}
                  className="text-indigo-300 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto flex-1 space-y-4">
                <div className="bg-slate-100 rounded-2xl overflow-hidden border border-slate-200 flex flex-col items-center justify-center p-2 min-h-64 relative">
                  {!isStorageSafe ? (
                    <div className="p-4 text-center text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl max-w-md">
                      <p className="font-bold mb-1">Origine de document non sécurisée (S-14)</p>
                      <p className="text-[11px] text-rose-600">L'URL du document ne provient pas d'un bucket officiel Firebase ou Google Cloud Storage. L'affichage et l'approbation sont bloqués par mesure de sécurité.</p>
                    </div>
                  ) : kycImageError ? (
                    <div className="p-4 text-center text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl max-w-md">
                      <p className="font-bold mb-1">Échec du chargement du document (S-06)</p>
                      <p className="text-[11px] text-rose-600">{kycDocErrorMsg || "Impossible de charger la pièce d'identité (erreur réseau, URL expirée ou fichier inaccessible). La validation est strictement conditionnée à la visualisation intégrale du document."}</p>
                    </div>
                  ) : (
                    <>
                      {(kycDocLoading || !kycImageLoaded || !kycSignedUrl) && (
                        <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                          <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                          <span>Chargement sécurisé du document...</span>
                        </div>
                      )}
                      {kycSignedUrl && (isPdf ? (
                        <iframe
                          src={kycSignedUrl}
                          title="Pièce d'identité PDF"
                          className="w-full h-[60vh] rounded-xl border border-slate-200 bg-white"
                        />
                      ) : (
                        <img
                          key={kycSignedUrl}
                          src={kycSignedUrl}
                          alt="Pièce d'identité"
                          referrerPolicy="no-referrer"
                          onLoad={() => setKycImageLoaded(true)}
                          onError={() => setKycImageError(true)}
                          className={`max-h-[60vh] max-w-full object-contain rounded-xl shadow-sm transition-opacity duration-200 ${!kycImageLoaded ? 'opacity-0 absolute pointer-events-none' : 'opacity-100'}`}
                        />
                      ))}
                    </>
                  )}
                </div>

                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs text-slate-600 flex flex-wrap justify-between gap-2">
                  <span>
                    Type : <strong>{previewKycUser.idDocumentType || 'CNI'}</strong>
                  </span>
                  <span>
                    Statut : <strong className={kycStatus === 'VERIFIED' ? 'text-emerald-700' : kycStatus === 'REJECTED' ? 'text-red-700' : 'text-amber-700'}>{previewKycUser.idVerificationStatus || 'En attente'}</strong>
                  </span>
                  {previewKycUser.idSubmittedAt && (
                    <span>
                      Transmise le : {new Date(previewKycUser.idSubmittedAt).toLocaleString('fr-FR')}
                    </span>
                  )}
                </div>

                {!isPending && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                    Cette pièce d'identité n'est pas en attente (statut actuel : {previewKycUser.idVerificationStatus || 'Inconnu'}). Seules les demandes au statut « PENDING » peuvent être validées.
                  </p>
                )}
              </div>

              <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setPreviewKycUser(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800"
                >
                  Fermer
                </button>

                <div className="flex items-center gap-2">
                  {onRejectKyc && isPending && (
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingKycUser(previewKycUser);
                        setPreviewKycUser(null);
                      }}
                      className="px-4 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold rounded-xl transition-all"
                    >
                      Rejeter la pièce
                    </button>
                  )}

                  {onApproveKyc && (
                    <button
                      type="button"
                      disabled={!canApprove}
                      onClick={() => {
                        handleApproveKycUser(previewKycUser);
                        setPreviewKycUser(null);
                      }}
                      title={
                        !isPending
                          ? "Le statut de l'utilisateur n'est pas PENDING"
                          : !isStorageSafe
                          ? "L'URL de la pièce n'est pas sécurisée"
                          : kycImageError
                          ? "Le chargement de l'image a échoué"
                          : !kycImageLoaded
                          ? "Attendez le chargement complet du document"
                          : "Valider l'Identité"
                      }
                      className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>{busyIds.has(previewKycUser.id) ? 'Traitement...' : "Valider l'Identité"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 1B: REFUSER L'EXTENSION (B-11) */}
      {rejectingExtensionAd && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-rose-900 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-300" />
                <h3 className="font-extrabold text-base">Refuser la demande d'extension</h3>
              </div>
              <button
                onClick={() => setRejectingExtensionAd(null)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <span className="text-xs text-slate-500">Annonce concernée :</span>
                <p className="font-extrabold text-slate-900 text-sm">{rejectingExtensionAd.title}</p>
                <p className="text-xs text-slate-600 mt-1">
                  💡 <strong>Important :</strong> Le refus de la prolongation ne supprime ni ne suspend l'annonce. Celle-ci restera en ligne jusqu'à son échéance normale.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Motif du refus de l'extension :
                </label>
                <input
                  type="text"
                  value={extensionRejectReason}
                  onChange={(e) => setExtensionRejectReason(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-rose-500 focus:outline-hidden"
                  placeholder="Ex: Paiement non confirmé, référence introuvable..."
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setRejectingExtensionAd(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={busyIds.has(rejectingExtensionAd.id)}
                  onClick={handleConfirmRejectExtension}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl shadow-md transition-all cursor-pointer"
                >
                  {busyIds.has(rejectingExtensionAd.id) ? 'Traitement...' : "Confirmer le refus de prolongation"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: RESOLUTION DE SIGNALEMENT (B-15) */}
      {resolvingReport && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-600">
                <CheckCircle2 className="w-5 h-5" />
                <h3 className="font-extrabold text-base text-slate-900">Résoudre le signalement</h3>
              </div>
              <button onClick={() => setResolvingReport(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Signalement pour l'annonce <strong>« {resolvingReport.adTitle || resolvingReport.adId} »</strong>. Veuillez consigner la note de résolution administrative.
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                Note de résolution :
              </label>
              <textarea
                value={resolutionNoteInput}
                onChange={(e) => setResolutionNoteInput(e.target.value)}
                rows={3}
                className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                placeholder="Ex: Contact vendeur vérifié, faux positif, annonce conforme..."
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setResolvingReport(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busyIds.has(resolvingReport.id)}
                onClick={handleConfirmResolveReport}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-sm cursor-pointer"
              >
                {busyIds.has(resolvingReport.id) ? 'Enregistrement...' : 'Confirmer la résolution'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3B: EMPLOYER / BUSINESS VERIFICATION PREVIEW & APPROVAL */}
      {previewEmployerUser && (() => {
        const isSafe = isValidPrivateDocumentRef(previewEmployerUser.businessProofUrl, ['business_verifications']);
        const isPdf = (previewEmployerUser.businessProofUrl || '').toLowerCase().includes('.pdf');
        const isPending = previewEmployerUser.businessVerificationStatus === 'PENDING';
        const canApprove =
          isPending &&
          isSafe &&
          Boolean(employerSignedUrl) &&
          employerDocLoaded &&
          !employerDocError &&
          !busyIds.has(previewEmployerUser.id) &&
          (employerNoExpiry || Boolean(employerExpiryDate));

        return (
          <div className="fixed inset-0 z-60 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
              <div className="bg-blue-900 text-white p-5 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="bg-blue-500 text-white text-[10px] font-black uppercase px-2 py-0.5 rounded">
                      {previewEmployerUser.businessProofType || 'RCCM'}
                    </span>
                    <h3 className="font-extrabold text-base">Dossier Employeur / Entreprise</h3>
                  </div>
                  <p className="text-xs text-blue-200 mt-0.5">
                    {previewEmployerUser.name} ({previewEmployerUser.companyPhone || previewEmployerUser.contactPhone})
                  </p>
                </div>
                <button onClick={() => setPreviewEmployerUser(null)} className="text-blue-200 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto flex-1 space-y-4">
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs space-y-1 text-slate-700">
                  <p><strong>Téléphone entreprise :</strong> {previewEmployerUser.companyPhone || previewEmployerUser.contactPhone || '—'}</p>
                  <p><strong>Adresse :</strong> {previewEmployerUser.businessAddress || '—'}</p>
                  <p><strong>N° RCCM / NIF :</strong> {previewEmployerUser.businessRegistrationNumber || '—'}</p>
                  <p><strong>Statut :</strong> {previewEmployerUser.businessVerificationStatus}</p>
                </div>

                <div className="bg-slate-100 rounded-2xl overflow-hidden border border-slate-200 flex flex-col items-center justify-center p-2 min-h-60 relative">
                  {!isSafe ? (
                    <p className="p-4 text-xs text-rose-700 font-bold text-center">Référence de justificatif invalide ou non sécurisée.</p>
                  ) : employerDocError ? (
                    <div className="p-4 text-center space-y-1 max-w-md bg-rose-50 border border-rose-200 rounded-xl">
                      <p className="text-xs text-rose-700 font-bold">Impossible de charger le justificatif entreprise.</p>
                      {employerDocErrorMsg && (
                        <p className="text-[11px] text-rose-600 break-words">{employerDocErrorMsg}</p>
                      )}
                      <p className="text-[10px] text-slate-500 font-mono break-all pt-1">
                        {previewEmployerUser.businessProofUrl}
                      </p>
                    </div>
                  ) : (
                    <>
                      {(employerDocLoading || !employerDocLoaded || !employerSignedUrl) && (
                        <div className="py-10 flex flex-col items-center gap-2 text-xs text-slate-500">
                          <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                          <span>Chargement sécurisé du justificatif...</span>
                        </div>
                      )}
                      {employerSignedUrl && (isPdf ? (
                        <iframe
                          src={employerSignedUrl}
                          title="Justificatif Entreprise PDF"
                          className="w-full h-[55vh] rounded-xl border border-slate-200 bg-white"
                        />
                      ) : (
                        <img
                          key={employerSignedUrl}
                          src={employerSignedUrl}
                          alt="Justificatif entreprise"
                          referrerPolicy="no-referrer"
                          onLoad={() => setEmployerDocLoaded(true)}
                          onError={() => setEmployerDocError(true)}
                          className={`max-h-[55vh] max-w-full object-contain rounded-xl ${!employerDocLoaded ? 'opacity-0 absolute pointer-events-none' : 'opacity-100'}`}
                        />
                      ))}
                    </>
                  )}
                </div>

                {isPending && (
                  <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 space-y-2.5">
                    <p className="text-xs font-black text-blue-950">Validité du justificatif (fixée par l'Admin)</p>
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={employerNoExpiry}
                        onChange={(e) => setEmployerNoExpiry(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Sans date d'expiration</span>
                    </label>
                    {!employerNoExpiry && (
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-bold text-slate-700">Date d'expiration :</label>
                        <input
                          type="date"
                          value={employerExpiryDate}
                          onChange={(e) => setEmployerExpiryDate(e.target.value)}
                          className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <button type="button" onClick={() => setPreviewEmployerUser(null)} className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 cursor-pointer">
                  Fermer
                </button>
                <div className="flex items-center gap-2">
                  {onRejectEmployer && isPending && (
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingEmployerUser(previewEmployerUser);
                        setPreviewEmployerUser(null);
                      }}
                      className="px-4 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold rounded-xl cursor-pointer"
                    >
                      Refuser le dossier
                    </button>
                  )}
                  {onApproveEmployer && isPending && (
                    <button
                      type="button"
                      disabled={!canApprove}
                      onClick={async () => {
                        const target = previewEmployerUser;
                        const expiryIso = employerNoExpiry || !employerExpiryDate
                          ? null
                          : new Date(`${employerExpiryDate}T23:59:59.000Z`).toISOString();
                        setPreviewEmployerUser(null);
                        setBusy(target.id, true);
                        try {
                          await onApproveEmployer(target.id, expiryIso);
                        } finally {
                          setBusy(target.id, false);
                        }
                      }}
                      className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-sm cursor-pointer flex items-center gap-1.5"
                    >
                      <Check className="w-4 h-4" />
                      <span>Valider l'Entreprise</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 3C: EMPLOYER REJECTION REASON */}
      {rejectingEmployerUser && onRejectEmployer && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-red-600">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="font-extrabold text-base text-slate-900">Motif du rejet Employeur</h3>
              </div>
              <button onClick={() => setRejectingEmployerUser(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Précisez le motif de refus pour le dossier entreprise de <strong>{rejectingEmployerUser.name}</strong>.
            </p>
            <textarea
              rows={3}
              value={employerRejectionReason}
              onChange={(e) => setEmployerRejectionReason(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800"
            />
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button type="button" onClick={() => setRejectingEmployerUser(null)} className="px-4 py-2 text-xs font-bold text-slate-600 cursor-pointer">
                Annuler
              </button>
              <button
                type="button"
                disabled={busyIds.has(rejectingEmployerUser.id) || employerRejectionReason.trim().length < 5}
                onClick={async () => {
                  const target = rejectingEmployerUser;
                  setBusy(target.id, true);
                  try {
                    await onRejectEmployer(target.id, employerRejectionReason.trim());
                    setRejectingEmployerUser(null);
                  } finally {
                    setBusy(target.id, false);
                  }
                }}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-black rounded-xl cursor-pointer"
              >
                Confirmer le refus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: KYC REJECTION REASON */}
      {rejectingKycUser && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-red-600">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="font-extrabold text-base text-slate-900">Motif du rejet de la pièce</h3>
              </div>
              <button onClick={() => setRejectingKycUser(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Précisez la raison pour laquelle la pièce d'identité de <strong>{rejectingKycUser.name}</strong> n'est pas acceptée. L'utilisateur pourra en soumettre une nouvelle.
            </p>

            <select
              value={kycRejectionReason}
              onChange={(e) => setKycRejectionReason(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800"
            >
              {KYC_PRESET_REASONS.map((r, i) => (
                <option key={i} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setRejectingKycUser(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busyIds.has(rejectingKycUser.id)}
                onClick={handleConfirmRejectKyc}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-sm"
              >
                {busyIds.has(rejectingKycUser.id) ? 'Traitement...' : 'Confirmer le refus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Logout Confirmation Modal */}
      <LogoutConfirmModal
        isOpen={isLogoutConfirmOpen}
        onClose={() => setIsLogoutConfirmOpen(false)}
        onConfirm={async () => {
          let signOutFailed = false;
          try {
            if (auth.currentUser) {
              try {
                const { disableFcmWebPush } = await import('../utils/webPush');
                await disableFcmWebPush(undefined, { disablePreference: false });
              } catch {
                // non bloquant
              }
            }
            await signOut(auth);
          } catch (err: any) {
            signOutFailed = true;
            showAlert(err?.message || 'Échec de la déconnexion. Veuillez réessayer.', 'error');
          } finally {
            if (!signOutFailed) {
              try {
                sessionStorage.clear();
                localStorage.removeItem('bizbooster_active_panel');
                localStorage.removeItem('bizbooster_publish_draft');
                localStorage.removeItem('bizbooster_show_test_ads');
                localStorage.removeItem('bizbooster_coming_soon');
                localStorage.removeItem('bizbooster_sms_sent_date');
                localStorage.removeItem('bizbooster_sms_sent_today');
                localStorage.removeItem('bizbooster_sms_sent_all_time');
                localStorage.removeItem('bizbooster_download_requests_count');
                localStorage.removeItem('bizbooster_download_bandwidth_bytes');
              } catch {}
              window.location.reload();
            }
          }
        }}
        title="Déconnexion de l'Administration"
        message="Êtes-vous certain de vouloir fermer votre session d'administration BizBooster ?"
        confirmText="Déconnexion"
        cancelText="Annuler"
      />

      {/* Reusable App Alert / Confirm Modal (Point 1) */}
      <AppAlertModal
        config={alertModalConfig}
        onClose={() => setAlertModalConfig(null)}
      />
    </div>
  );
};
