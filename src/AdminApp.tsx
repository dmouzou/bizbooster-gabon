import React, { useEffect, useMemo, useState } from 'react';
import { normalizeJobSeekerSalary } from './utils/formatters';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './services/firebase';
import { normalizePhone, toSyntheticEmail, detectCountryFromPhone } from './utils/phone';
import { Ad, AdReport, ActivityJournalEntry, AdminNotificationItem, ModerationLog, PromotionItem, SubscriptionTier, UserProfile, isUserAdmin, isUserSuperAdmin } from './types';
import { syncAppCheckRuntime } from './utils/appCheck';
import { AdminPanel } from './components/AdminPanel';
import { AdDetailModal } from './components/AdDetailModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { getFrontendUrl } from './utils/navigation';
import { mergeAdViewCounts } from './utils/viewCounters';
import { AppAlertModal, AlertModalConfig } from './components/AppAlertModal';
import { BizboosterLogo } from './components/BizboosterLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalLoadingBar } from './components/ui/GlobalLoadingBar';
import { withGlobalLoading } from './utils/loadingManager';

type AdminStatus = 'loading' | 'signedOut' | 'denied' | 'admin';

interface AdminAppProps {
  currentUser?: UserProfile | null;
  onSwitchToFrontend?: () => void;
}

export default function AdminApp({ currentUser, onSwitchToFrontend }: AdminAppProps = {}) {
  const [status, setStatus] = useState<AdminStatus>('loading');
  const [currentAdmin, setCurrentAdmin] = useState<UserProfile | null>(null);
  const [ads, setAds] = useState<Ad[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [reports, setReports] = useState<AdReport[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [moderationLogs, setModerationLogs] = useState<ModerationLog[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityJournalEntry[]>([]);
  const [promotions, setPromotions] = useState<PromotionItem[]>([]);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotificationItem[]>([]);
  const [adminListenerError, setAdminListenerError] = useState<string | null>(null);
  const [counterViews, setCounterViews] = useState<Record<string, number>>({});
  const [selectedAd, setSelectedAd] = useState<Ad | null>(null);
  const [deleteModalState, setDeleteModalState] = useState<{
    isOpen: boolean;
    adId: string;
    reportId?: string;
    title: string;
    adTitle?: string;
    message: string;
  } | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [alertModalConfig, setAlertModalConfig] = useState<AlertModalConfig | null>(null);

  const showAlert = (message: string, type: 'success' | 'error' | 'info' = 'info', title?: string) => {
    setAlertModalConfig({
      isOpen: true,
      message,
      type,
      title,
    });
  };

  // Synchronisation App Check (reCAPTCHA Enterprise) sur l'interface Admin avant et après connexion
  useEffect(() => {
    const unsubConfig = onSnapshot(
      doc(db, 'settings', 'public_config'),
      (snap) => {
        const data = snap.exists() ? snap.data() : undefined;
        syncAppCheckRuntime(
          auth.app,
          data?.appCheckEnabled === true,
          typeof data?.appCheckSiteKey === 'string' ? data.appCheckSiteKey : ''
        );
      },
      (err) => console.warn('AdminApp public_config listener error:', err)
    );
    return () => unsubConfig();
  }, []);

  // 1. Contrôle d'accès : vérification stricte par profil transmis ou session Auth (S-11 : identité par uid/claims uniquement)
  useEffect(() => {
    if (currentUser !== undefined) {
      if (currentUser && (currentUser as any).isBanned !== true && isUserAdmin(currentUser)) {
        setCurrentAdmin(currentUser);
        setStatus('admin');
        try {
          localStorage.setItem('bizbooster_active_panel', 'admin');
        } catch {}
        // LOW-05 : Vérifier que le jeton Auth est toujours valide et non banni en arrière-plan
        auth.currentUser?.getIdTokenResult(true).then((tok) => {
          if (tok.claims.isBanned === true) {
            signOut(auth).catch(() => {});
            setCurrentAdmin(null);
            setStatus('denied');
          }
        }).catch(() => {});
      } else if (currentUser) {
        setCurrentAdmin(null);
        setStatus('denied');
      } else {
        setCurrentAdmin(null);
        setStatus('signedOut');
      }
      return;
    }

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setStatus('signedOut');
        setCurrentAdmin(null);
        return;
      }
      try {
        const tokenResult = await fbUser.getIdTokenResult(true);
        if (tokenResult.claims.isBanned === true) {
          await signOut(auth).catch(() => {});
          setCurrentAdmin(null);
          setStatus('denied');
          return;
        }
        const roleClaim = tokenResult.claims.role;
        const hasRoleClaim = roleClaim !== undefined;
        if (hasRoleClaim) {
          const normClaim = String(roleClaim || '').trim().toUpperCase().replace(/[\s_-]+/g, '');
          if (normClaim === 'ADMIN' || normClaim === 'SUPERADMIN') {
            const normalizedClaim = normClaim === 'SUPERADMIN' ? 'SUPER_ADMIN' : 'ADMIN';
            let loadedProfile: UserProfile | null = null;
            try {
              const snap = await getDoc(doc(db, 'users', fbUser.uid));
              if (snap.exists()) {
                const data = snap.data() as Record<string, unknown>;
                if (data.isBanned === true) {
                  await signOut(auth).catch(() => {});
                  setCurrentAdmin(null);
                  setStatus('denied');
                  return;
                }
                loadedProfile = { id: snap.id, ...data, role: normalizedClaim } as UserProfile;
              }
            } catch {
              // Fallback claims minimal si le document n'est pas encore lisible
            }
            setCurrentAdmin(
              loadedProfile || {
                id: fbUser.uid,
                role: normalizedClaim,
                name: fbUser.displayName || 'Admin',
                contactPhone: fbUser.phoneNumber || '',
                isVerified: true,
                termsAccepted: true,
                termsAcceptedAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
              }
            );
            setStatus('admin');
            return;
          }
          setCurrentAdmin(null);
          setStatus('denied');
          return;
        }

        const snap = await getDoc(doc(db, 'users', fbUser.uid));
        if (snap.exists()) {
          const profile = { id: snap.id, ...snap.data() } as UserProfile;
          if ((profile as any).isBanned !== true && isUserAdmin(profile)) {
            setCurrentAdmin(profile);
            setStatus('admin');
            return;
          }
        }

        setCurrentAdmin(null);
        setStatus('denied');
      } catch (err) {
        console.error('Admin verification error:', err);
        setCurrentAdmin(null);
        setStatus('denied');
      }
    });

    return () => unsub();
  }, [currentUser]);

  // 2. Only once we know the user is an admin, listen to ALL ads, users and reports in real time
  useEffect(() => {
    if (status !== 'admin') {
      setAds([]);
      setUsers([]);
      setReports([]);
      setPayments([]);
      setModerationLogs([]);
      setActivityLogs([]);
      setPromotions([]);
      setAdminListenerError(null);
      setCounterViews({});
      return;
    }

    const isSuper = isUserSuperAdmin(currentAdmin);
    setAdminListenerError(null);
    const onListenerError = (label: string) => (err: any) => {
      console.error(`Admin ${label} listener error:`, err);
      setAdminListenerError(`Erreur de synchronisation Firestore (${label}) : ${err?.message || 'Accès refusé ou réseau indisponible.'}`);
    };

    const unsubAds = onSnapshot(
      collection(db, 'ads'),
      (snap) => setAds(snap.docs.map((d) => normalizeJobSeekerSalary({ ...d.data(), id: d.id } as Ad))),
      onListenerError('annonces')
    );

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => setUsers(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as UserProfile)),
      onListenerError('utilisateurs')
    );

    const unsubReports = onSnapshot(
      collection(db, 'reports'),
      (snap) => setReports(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as AdReport)),
      onListenerError('signalements')
    );

    const unsubCounters = onSnapshot(
      collection(db, 'ad_counters'),
      (snap) => {
        const next: Record<string, number> = {};
        snap.docs.forEach((d) => {
          const v = d.data()?.views;
          if (typeof v === 'number') {
            next[d.id] = v;
          }
        });
        setCounterViews(next);
      },
      onListenerError('compteurs de vues')
    );

    let unsubPayments: (() => void) | null = null;
    if (isSuper) {
      unsubPayments = onSnapshot(
        query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(150)),
        (snap) => setPayments(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
        onListenerError('paiements')
      );
    } else {
      setPayments([]);
    }

    const unsubModerationLogs = onSnapshot(
      query(collection(db, 'moderation_logs'), orderBy('timestamp', 'desc'), limit(100)),
      (snap) => setModerationLogs(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ModerationLog)),
      onListenerError('journaux de modération')
    );

    const activityQuery = isSuper
      ? query(collection(db, 'activity_logs'), orderBy('timestamp', 'desc'), limit(250))
      : query(
          collection(db, 'activity_logs'),
          where('sensitive', '==', false),
          orderBy('timestamp', 'desc'),
          limit(250)
        );
    const unsubActivityLogs = onSnapshot(
      activityQuery,
      (snap) => setActivityLogs(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as ActivityJournalEntry)),
      onListenerError("journal d'activité")
    );

    let unsubPromotions: (() => void) | null = null;
    if (isSuper) {
      unsubPromotions = onSnapshot(
        collection(db, 'promotions'),
        (snap) => setPromotions(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as PromotionItem)),
        onListenerError('promotions')
      );
    } else {
      setPromotions([]);
    }

    const adminNotifQuery = isSuper
      ? query(collection(db, 'admin_notifications'), orderBy('timestamp', 'desc'), limit(50))
      : query(
          collection(db, 'admin_notifications'),
          where('audience', '==', 'ADMIN'),
          orderBy('timestamp', 'desc'),
          limit(50)
        );
    const unsubAdminNotifs = onSnapshot(
      adminNotifQuery,
      (snap) => setAdminNotifications(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as AdminNotificationItem)),
      onListenerError('notifications admin')
    );

    return () => {
      unsubAds();
      unsubUsers();
      unsubReports();
      unsubCounters();
      if (unsubPayments) unsubPayments();
      unsubModerationLogs();
      unsubActivityLogs();
      if (unsubPromotions) unsubPromotions();
      unsubAdminNotifs();
    };
  }, [status, currentAdmin?.role]);

  // 3. Modération via Cloud Functions sécurisées (Phase 3 - Étape 3.1)
  const handleApproveAd = async (adId: string) => {
    try {
      const approveAdCallable = httpsCallable<{ adId: string }, { success: boolean; adId: string }>(
        functions,
        'approveAd'
      );
      await withGlobalLoading(approveAdCallable({ adId }), "Approbation de l'annonce...");
      showAlert("Annonce approuvée avec succès !", 'success');
    } catch (e: any) {
      console.error(e);
      showAlert("Échec de l'approbation : " + (e?.message || 'Vérifiez votre connexion et vos droits.'), 'error');
    }
  };

  const handleRejectAd = async (adId: string, reason: string) => {
    try {
      const rejectAdCallable = httpsCallable<{ adId: string; reason: string }, { success: boolean }>(
        functions,
        'rejectAd'
      );
      await withGlobalLoading(rejectAdCallable({ adId, reason }), "Rejet de l'annonce...");
      showAlert("Annonce rejetée avec succès.", 'success');
    } catch (e: any) {
      console.error(e);
      throw e;
    }
  };

  const handleSuspendAd = async (adId: string, reason: string) => {
    try {
      const suspendAdCallable = httpsCallable<{ adId: string; reason: string }, { success: boolean }>(
        functions,
        'suspendAd'
      );
      await withGlobalLoading(suspendAdCallable({ adId, reason }), "Suspension de l'annonce...");
      showAlert("Annonce suspendue avec succès (retirée du catalogue public).", 'success');
    } catch (e: any) {
      console.error(e);
      throw e;
    }
  };

  const handleRequestAdChanges = async (adId: string, reason: string) => {
    try {
      const fn = httpsCallable<{ adId: string; reason: string }, { success: boolean }>(
        functions,
        'requestAdChanges'
      );
      await withGlobalLoading(fn({ adId, reason }), 'Demande de modifications...');
      showAlert('Demande de modifications envoyée à l\'annonceur.', 'success');
    } catch (e: any) {
      console.error(e);
      throw e;
    }
  };

  const handleHideAd = async (adId: string, reason: string) => {
    try {
      const fn = httpsCallable<{ adId: string; reason: string }, { success: boolean }>(
        functions,
        'hideAd'
      );
      await withGlobalLoading(fn({ adId, reason }), 'Masquage de l\'annonce...');
      showAlert('Annonce masquée du catalogue public.', 'success');
    } catch (e: any) {
      console.error(e);
      throw e;
    }
  };

  const handleRestoreAd = async (adId: string, targetStatus?: 'PENDING_REVIEW' | 'ACTIVE') => {
    try {
      const fn = httpsCallable<{ adId: string; targetStatus?: string }, { success: boolean }>(
        functions,
        'restoreAd'
      );
      await withGlobalLoading(fn({ adId, targetStatus }), 'Restauration de l\'annonce...');
      showAlert(
        targetStatus === 'ACTIVE' ? 'Annonce restaurée et remise en ligne.' : 'Annonce remise en file de modération.',
        'success'
      );
    } catch (e: any) {
      console.error(e);
      showAlert('Échec de la restauration : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleRejectExtension = async (adId: string, reason: string) => {
    try {
      const rejectExtCallable = httpsCallable<{ adId: string; reason: string }, { success: boolean }>(
        functions,
        'rejectExtension'
      );
      await withGlobalLoading(rejectExtCallable({ adId, reason }), "Refus de la prolongation...");
      showAlert("Demande de prolongation refusée.", 'success');
    } catch (e: any) {
      console.error(e);
      throw e;
    }
  };

  const handleDeleteAd = (adId: string) => {
    const targetAd = ads.find((a) => a.id === adId);
    setDeleteModalState({
      isOpen: true,
      adId,
      title: 'Supprimer définitivement cette annonce ?',
      adTitle: targetAd?.title,
      message: 'Cette action retirera définitivement cette annonce de la base de données.',
    });
  };

  const handleConfirmDeleteModal = async () => {
    if (!deleteModalState) return;
    const { adId, reportId } = deleteModalState;
    setDeleteModalState(null);
    try {
      const deleteAdCallable = httpsCallable<{ adId: string; reason: string }, { success: boolean }>(
        functions,
        'deleteAd'
      );
      await withGlobalLoading(
        deleteAdCallable({
          adId,
          reason: reportId ? 'Annonce frauduleuse' : 'Suppression modération',
        }),
        "Suppression de l'annonce..."
      );
      showAlert('Annonce supprimée avec succès.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Échec de la suppression : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  // 4. KYC & VIP Exemption handlers (VIP exemption STRICTLY restricted to SUPER ADMIN)
  const handleToggleExemption = async (userId: string, isExempt: boolean) => {
    if (!isUserSuperAdmin(currentAdmin)) {
      showAlert("Action réservée exclusivement au SUPER ADMIN : création/révocation de partenaire VIP interdite.", 'error', 'Accès Refusé');
      return;
    }
    try {
      const setExemptionCallable = httpsCallable<{ userId: string; isExempt: boolean }, { success: boolean }>(
        functions,
        'setExemption'
      );
      await withGlobalLoading(setExemptionCallable({ userId, isExempt }), "Mise à jour du statut VIP...");
      showAlert(isExempt ? 'Exonération accordée avec succès.' : 'Exonération révoquée avec succès.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert("Erreur lors de la mise à jour de l'exonération : " + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleApproveKyc = async (userId: string) => {
    try {
      const targetUser = users.find((u) => u.id === userId);
      const approveKycCallable = httpsCallable<{ uid: string; idDocumentUrl?: string }, { success: boolean }>(
        functions,
        'approveKyc'
      );
      await withGlobalLoading(
        approveKycCallable({ uid: userId, idDocumentUrl: targetUser?.idDocumentUrl }),
        "Validation KYC en cours..."
      );
      showAlert("Pièce d'identité validée avec succès.", 'success');
    } catch (e: any) {
      console.error(e);
      showAlert("Erreur lors de la validation KYC : " + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleRejectKyc = async (userId: string, reason: string) => {
    try {
      const rejectKycCallable = httpsCallable<{ uid: string; reason: string }, { success: boolean }>(
        functions,
        'rejectKyc'
      );
      await withGlobalLoading(rejectKycCallable({ uid: userId, reason }), "Rejet KYC en cours...");
      showAlert("Pièce d'identité rejetée.", 'success');
    } catch (e: any) {
      console.error(e);
      showAlert("Erreur lors du rejet KYC : " + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleLogKycView = async (targetUserId: string) => {
    try {
      const logKycCallable = httpsCallable<{ targetUserId: string }, { success: boolean }>(
        functions,
        'logKycView'
      );
      await logKycCallable({ targetUserId });
    } catch (e: any) {
      console.warn('Impossible de journaliser la consultation KYC:', e?.message);
    }
  };

  const handleApproveEmployer = async (userId: string, proofExpiresAt?: string | null) => {
    try {
      const targetUser = users.find((u) => u.id === userId);
      const approveEmployerCallable = httpsCallable<
        { uid: string; businessProofUrl?: string; proofExpiresAt?: string | null },
        { success: boolean }
      >(functions, 'approveEmployerVerification');
      await withGlobalLoading(
        approveEmployerCallable({
          uid: userId,
          businessProofUrl: targetUser?.businessProofUrl,
          proofExpiresAt: proofExpiresAt === undefined ? null : proofExpiresAt,
        }),
        'Validation Employeur / Entreprise en cours...'
      );
      showAlert('Profil Employeur / Entreprise validé avec succès.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert(
        'Erreur lors de la validation Employeur : ' + (e?.message || 'Erreur.'),
        'error'
      );
    }
  };

  const handleMarkAdminNotificationRead = async (notifId: string) => {
    try {
      await updateDoc(doc(db, 'admin_notifications', notifId), {
        isRead: true,
        readAt: new Date().toISOString(),
        readBy: currentAdmin?.id || auth.currentUser?.uid || null,
      });
    } catch (e: any) {
      console.warn('Impossible de marquer la notification admin comme lue:', e?.message);
    }
  };

  const handleMarkAllAdminNotificationsRead = async () => {
    const unread = adminNotifications.filter((n) => !n.isRead);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      const readerId = currentAdmin?.id || auth.currentUser?.uid || null;
      unread.slice(0, 400).forEach((n) => {
        batch.update(doc(db, 'admin_notifications', n.id), {
          isRead: true,
          readAt: nowIso,
          readBy: readerId,
        });
      });
      await batch.commit();
    } catch (e: any) {
      console.warn('Impossible de marquer toutes les notifications admin comme lues:', e?.message);
    }
  };

  const handleRejectEmployer = async (userId: string, reason: string) => {
    try {
      const rejectEmployerCallable = httpsCallable<
        { uid: string; reason: string },
        { success: boolean }
      >(functions, 'rejectEmployerVerification');
      await withGlobalLoading(
        rejectEmployerCallable({ uid: userId, reason }),
        'Rejet du dossier Employeur en cours...'
      );
      showAlert('Dossier Employeur / Entreprise rejeté.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert(
        'Erreur lors du rejet Employeur : ' + (e?.message || 'Erreur.'),
        'error'
      );
    }
  };

  // 4b. Subscription & Boosters management (STRICTLY restricted to SUPER ADMIN)
  const handleUpdateUserSubscription = async (userId: string, tier: SubscriptionTier) => {
    if (!isUserSuperAdmin(currentAdmin)) {
      showAlert("Action réservée exclusivement au SUPER ADMIN : modification d'abonnement interdite.", 'error', 'Accès Refusé');
      return;
    }
    try {
      const setSubscriptionCallable = httpsCallable<
        { userId: string; subscriptionTier: string; durationDays: number },
        { success: boolean }
      >(functions, 'setSubscription');
      await withGlobalLoading(
        setSubscriptionCallable({ userId, subscriptionTier: tier, durationDays: 30 }),
        "Application de l'abonnement..."
      );
      showAlert(`Forfait ${tier} appliqué avec succès.`, 'success');
    } catch (e: any) {
      console.error(e);
      showAlert("Erreur lors de la mise à jour de l'abonnement : " + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleUpdateUserBoosters = async (userId: string, count: number) => {
    if (!isUserSuperAdmin(currentAdmin)) {
      showAlert("Action réservée exclusivement au SUPER ADMIN : modification des boosters interdite.", 'error', 'Accès Refusé');
      return;
    }
    try {
      const targetUser = users.find((u) => u.id === userId);
      const current = Number(targetUser?.freeBoostsRemaining) || 0;
      const delta = Math.round(count) - current;
      if (delta === 0) return;

      const adjustBoostersCallable = httpsCallable<{ userId: string; delta: number }, { success: boolean }>(
        functions,
        'adjustBoosters'
      );
      await withGlobalLoading(adjustBoostersCallable({ userId, delta }), "Ajustement des boosters...");
      showAlert('Solde de boosters ajusté.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur lors de la modification des boosters : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleUpdateUserRole = async (userId: string, newRole: 'USER' | 'ADMIN' | 'SUPER_ADMIN') => {
    if (!isUserSuperAdmin(currentAdmin)) {
      showAlert("Action réservée exclusivement au SUPER ADMIN : modification des rôles interdite.", 'error', 'Accès Refusé');
      return;
    }
    const targetUser = users.find((u) => u.id === userId);
    if (!targetUser) return;

    // Règle 2b: Un Super Admin ne peut pas être révoqué par un autre Super Admin depuis l'interface
    if ((targetUser.role as any) === 'SUPER_ADMIN' || (targetUser.role as any) === 'SUPER ADMIN') {
      showAlert("Action interdite : un Super Administrateur ne peut pas être rétrogradé depuis cette interface. Toute révocation doit être effectuée manuellement dans la base de données Firestore.", 'error', 'Action interdite');
      return;
    }

    // Règle 2a: Un utilisateur standard ne peut pas devenir un admin/modérateur depuis cette interface
    if (targetUser.role !== 'ADMIN') {
      showAlert("Action refusée : un utilisateur standard ne peut pas être nommé modérateur/admin depuis cette interface (création réservée manuellement avec identifiants distincts).", 'error', 'Action refusée');
      return;
    }

    // Règle 2b: Un modérateur ne peut être que promu SUPER ADMIN
    if (newRole !== 'SUPER_ADMIN') {
      showAlert("Un modérateur ne peut être que promu au rang de Super Administrateur.", 'error', 'Action refusée');
      return;
    }

    try {
      const setRoleCallable = httpsCallable<{ targetUid: string; role: string }, { success: boolean }>(
        functions,
        'setRole'
      );
      await withGlobalLoading(
        setRoleCallable({ targetUid: userId, role: 'SUPER_ADMIN' }),
        "Mise à jour du rôle..."
      );
      showAlert(`Le modérateur "${targetUser.name || targetUser.contactPhone}" a été promu Super Administrateur avec succès.`, 'success', 'Promotion Réussie');
    } catch (e: any) {
      console.error(e);
      const msg = String(e?.message || '');
      if (msg.includes('reauth-required')) {
        showAlert(
          "Votre connexion Super Admin date de plus de 10 minutes. Veuillez vous reconnecter puis relancer la promotion.",
          'error',
          'Ré-authentification requise'
        );
      } else {
        showAlert("Erreur lors de la mise à jour du rôle : " + (msg || 'Erreur.'), 'error');
      }
    }
  };

  // 5. Fraud Reports handlers
  const handleResolveReport = async (reportId: string, notes?: string) => {
    try {
      const resolveReportCallable = httpsCallable<{ reportId: string; note?: string }, { success: boolean }>(
        functions,
        'resolveReport'
      );
      await withGlobalLoading(resolveReportCallable({ reportId, note: notes }), "Résolution du signalement...");
      showAlert('Signalement résolu avec succès.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur lors du traitement du signalement : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleDismissReport = async (reportId: string, notes?: string) => {
    try {
      const dismissReportCallable = httpsCallable<{ reportId: string; note?: string }, { success: boolean }>(
        functions,
        'dismissReport'
      );
      await withGlobalLoading(dismissReportCallable({ reportId, note: notes }), "Classement du signalement...");
      showAlert('Signalement classé sans suite.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur lors du classement du signalement : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleDeleteReportedAd = (adId: string, reportId: string) => {
    const targetAd = ads.find((a) => a.id === adId);
    setDeleteModalState({
      isOpen: true,
      adId,
      reportId,
      title: "Supprimer l'annonce signalée ?",
      adTitle: targetAd?.title,
      message: 'Cette annonce sera définitivement supprimée et le signalement sera marqué comme résolu.',
    });
  };

  const handleBanUser = async (targetUserId: string, reason?: string) => {
    try {
      const banCallable = httpsCallable<{ targetUserId: string; reason?: string }, { success: boolean }>(
        functions,
        'banUser'
      );
      await withGlobalLoading(banCallable({ targetUserId, reason }), "Blocage de l'utilisateur...");
      showAlert('Utilisateur bloqué définitivement et annonces suspendues.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur lors du blocage permanent : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleUnbanUser = async (targetUserId: string, reason?: string) => {
    try {
      const unbanCallable = httpsCallable<{ targetUserId: string; reason?: string }, { success: boolean }>(
        functions,
        'unbanUser'
      );
      await withGlobalLoading(unbanCallable({ targetUserId, reason }), 'Réactivation du compte...');
      showAlert('Compte réactivé avec succès.', 'success');
    } catch (e: any) {
      console.error(e);
      const msg = String(e?.message || '');
      if (msg.includes('reauth-required')) {
        showAlert(
          'Votre connexion Super Admin date de plus de 10 minutes. Veuillez vous reconnecter puis réessayer.',
          'error',
          'Ré-authentification requise'
        );
      } else {
        showAlert('Erreur lors de la réactivation : ' + (msg || 'Erreur.'), 'error');
      }
    }
  };

  const handleAssignReport = async (reportId: string, assigneeName?: string) => {
    try {
      const fn = httpsCallable<{ reportId: string; assigneeName?: string }, { success: boolean }>(
        functions,
        'assignReport'
      );
      await withGlobalLoading(fn({ reportId, assigneeName }), 'Assignation du signalement...');
      showAlert('Signalement assigné.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur assignation : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleEscalateReport = async (reportId: string, note?: string) => {
    try {
      const fn = httpsCallable<{ reportId: string; note?: string }, { success: boolean }>(
        functions,
        'escalateReport'
      );
      await withGlobalLoading(fn({ reportId, note }), 'Escalade du signalement...');
      showAlert('Signalement escaladé au Super Admin.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur escalade : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleReopenReport = async (reportId: string) => {
    try {
      const fn = httpsCallable<{ reportId: string }, { success: boolean }>(
        functions,
        'reopenReport'
      );
      await withGlobalLoading(fn({ reportId }), 'Réouverture du signalement...');
      showAlert('Signalement réouvert.', 'success');
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur réouverture : ' + (e?.message || 'Erreur.'), 'error');
    }
  };

  const handleRefundPayment = async (paymentId: string, reason: string, restoreCoupon: boolean) => {
    try {
      const fn = httpsCallable<
        { paymentId: string; reason: string; restoreCoupon: boolean },
        { success: boolean }
      >(functions, 'refundPayment');
      await withGlobalLoading(fn({ paymentId, reason, restoreCoupon }), 'Enregistrement du remboursement...');
      showAlert(`Remboursement enregistré pour ${paymentId}.`, 'success');
    } catch (e: any) {
      console.error(e);
      const msg = String(e?.message || '');
      showAlert(
        msg.includes('reauth-required')
          ? 'Session > 10 minutes : veuillez vous reconnecter pour rembourser.'
          : 'Erreur remboursement : ' + (msg || 'Erreur.'),
        'error'
      );
      throw e;
    }
  };

  const handleResolveNeedsReviewPayment = async (
    paymentId: string,
    resolution: 'SUCCESS' | 'FAILED',
    note: string
  ) => {
    try {
      const fn = httpsCallable<
        { paymentId: string; resolution: 'SUCCESS' | 'FAILED'; note: string },
        { success: boolean }
      >(functions, 'resolveNeedsReviewPayment');
      await withGlobalLoading(fn({ paymentId, resolution, note }), 'Arbitrage du paiement...');
      showAlert(`Paiement ${paymentId} passé à ${resolution}.`, 'success');
    } catch (e: any) {
      console.error(e);
      const msg = String(e?.message || '');
      showAlert(
        msg.includes('reauth-required')
          ? 'Session > 10 minutes : veuillez vous reconnecter pour arbitrer.'
          : 'Erreur arbitrage : ' + (msg || 'Erreur.'),
        'error'
      );
      throw e;
    }
  };

  const handleDeleteUserAccount = async (targetUserId: string, reason?: string) => {
    try {
      const delCallable = httpsCallable<
        { targetUserId: string; reason?: string },
        {
          success: boolean;
          deletedAdsCount: number;
          deletedNotifsCount: number;
          anonymizedPaymentsCount: number;
        }
      >(functions, 'deleteUserAccount');
      const res = await withGlobalLoading(
        delCallable({ targetUserId, reason }),
        'Suppression complète du compte...'
      );
      showAlert(
        `Compte supprimé définitivement (${res.data.deletedAdsCount} annonce(s) et médias supprimés, ${res.data.anonymizedPaymentsCount} paiement(s) anonymisé(s)).`,
        'success'
      );
    } catch (e: any) {
      console.error(e);
      showAlert('Erreur lors de la suppression du compte : ' + (e?.message || 'Erreur.'), 'error');
      throw e;
    }
  };

  // Étape 4.2 & S-18 : Modération sur les annonces réelles uniquement (pas de démo en production)
  const allAds = useMemo(() => mergeAdViewCounts(ads, counterViews), [ads, counterViews]);

  const handleSwitchToFrontend = () => {
    try {
      localStorage.setItem('bizbooster_active_panel', 'frontend');
    } catch (e) {
      console.warn(e);
    }
    if (onSwitchToFrontend) {
      onSwitchToFrontend();
    } else {
      window.location.replace(getFrontendUrl());
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setBusy(true);
    try {
      let targetEmail = email.trim();
      if (!targetEmail.includes('@')) {
        const detectedCountry = detectCountryFromPhone(targetEmail) || 'GA';
        const digits = normalizePhone(targetEmail, detectedCountry);
        targetEmail = toSyntheticEmail(digits, detectedCountry);
      }
      const cred = await signInWithEmailAndPassword(auth, targetEmail, password);
      const tokenResult = await cred.user.getIdTokenResult(true);
      const roleClaim = tokenResult.claims.role;
      let isAuthorized = false;
      if (tokenResult.claims.isBanned === true) {
        isAuthorized = false;
      } else if (roleClaim !== undefined) {
        const norm = String(roleClaim || '').trim().toUpperCase().replace(/[\s_-]+/g, '');
        isAuthorized = norm === 'ADMIN' || norm === 'SUPERADMIN';
      } else {
        const snap = await getDoc(doc(db, 'users', cred.user.uid));
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          isAuthorized = (data as any).isBanned !== true && isUserAdmin(data);
        }
      }
      if (!isAuthorized) {
        await signOut(auth).catch(() => {});
        setLoginError('Accès refusé : ce compte ne dispose pas des privilèges administrateur.');
        return;
      }
      const logAuthFn = httpsCallable(functions, 'logAuthActivity');
      logAuthFn({ eventType: 'ADMIN_LOGIN' }).catch(() => {});
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      if (code === 'auth/too-many-requests') {
        setLoginError('Trop de tentatives. Patientez quelques minutes avant de réessayer.');
      } else {
        setLoginError('Identifiants incorrects (email ou mot de passe).');
      }
    } finally {
      setBusy(false);
    }
  };

  // ---------------- Screens ----------------
  if (status === 'loading') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-900 text-white p-4 space-y-4">
        <div className="flex flex-col items-center justify-center animate-pulse">
          <BizboosterLogo variant="stacked" iconSize={52} theme="dark" />
        </div>
        <div className="flex items-center gap-2.5 text-emerald-400 text-sm font-bold">
          <div className="w-4 h-4 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
          <span>Chargement du Cockpit Administrateur…</span>
        </div>
        <p className="text-xs text-slate-400">Vérification des droits d'accès...</p>
        <button
          onClick={handleSwitchToFrontend}
          className="text-xs text-slate-400 hover:text-white underline mt-2 cursor-pointer"
        >
          Retourner au catalogue public
        </button>
      </div>
    );
  }

  if (status === 'signedOut') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900/95 p-4">
        <form onSubmit={handleLogin} className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-center">
          <div className="flex flex-col items-center justify-center">
            <BizboosterLogo variant="stacked" iconSize={48} className="mb-2" />
            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 mt-1">Espace Administration</span>
          </div>
          <p className="text-xs text-slate-500">Accès réservé à l'équipe de modération et d'administration.</p>
          {loginError && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5 font-semibold">{loginError}</div>}
          <input
            type="text"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email ou Téléphone (+241)"
            required
            className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mot de passe"
            required
            className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-extrabold py-3 rounded-xl text-sm transition-all shadow-md cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Connexion en cours…' : 'Se connecter au Cockpit'}
          </button>
          <button
            type="button"
            onClick={handleSwitchToFrontend}
            className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-2.5 rounded-xl text-xs transition-colors cursor-pointer"
          >
            ← Retour au site grand public
          </button>
        </form>
      </div>
    );
  }

  if (status === 'denied') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900/95 p-4">
        <div className="bg-white max-w-sm rounded-2xl shadow-2xl border border-slate-200 p-6 text-center space-y-3">
          <h1 className="text-lg font-black text-slate-900">Accès refusé</h1>
          <p className="text-xs text-slate-500">Ce compte ne dispose pas des privilèges administrateur nécessaires pour accéder au Back-Office.</p>
          <div className="pt-2 space-y-2">
            <button onClick={() => signOut(auth)} className="w-full py-2.5 bg-red-50 hover:bg-red-100 text-red-700 rounded-xl text-xs font-bold transition-colors cursor-pointer border border-red-200">
              Se déconnecter
            </button>
            <button
              onClick={handleSwitchToFrontend}
              className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              Retourner au catalogue public
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary
      fallbackTitle="Anomalie d'affichage dans le Cockpit Administrateur"
      onReset={handleSwitchToFrontend}
    >
      <div className="min-h-screen bg-slate-100">
        <GlobalLoadingBar />
        {adminListenerError && (
          <div className="bg-red-600 text-white px-4 py-2.5 text-xs font-bold flex items-center justify-between gap-3">
            <span>{adminListenerError}</span>
            <button
              type="button"
              onClick={() => setAdminListenerError(null)}
              className="underline shrink-0 cursor-pointer"
            >
              Masquer
            </button>
          </div>
        )}
        <AdminPanel
        currentUser={currentAdmin}
        ads={allAds}
        users={users}
        reports={reports}
        payments={payments}
        moderationLogs={moderationLogs}
        activityLogs={activityLogs}
        promotions={promotions}
        adminNotifications={adminNotifications}
        onApproveAd={handleApproveAd}
        onRejectAd={handleRejectAd}
        onSuspendAd={handleSuspendAd}
        onRequestAdChanges={handleRequestAdChanges}
        onHideAd={handleHideAd}
        onRestoreAd={handleRestoreAd}
        onRejectExtension={handleRejectExtension}
        onDeleteAd={handleDeleteAd}
        onSelectAdDetail={setSelectedAd}
        onSwitchToFrontend={handleSwitchToFrontend}
        onToggleExemption={handleToggleExemption}
        onApproveKyc={handleApproveKyc}
        onRejectKyc={handleRejectKyc}
        onApproveEmployer={handleApproveEmployer}
        onRejectEmployer={handleRejectEmployer}
        onMarkAdminNotificationRead={handleMarkAdminNotificationRead}
        onMarkAllAdminNotificationsRead={handleMarkAllAdminNotificationsRead}
        onUpdateUserSubscription={handleUpdateUserSubscription}
        onUpdateUserBoosters={handleUpdateUserBoosters}
        onUpdateUserRole={handleUpdateUserRole}
        onResolveReport={handleResolveReport}
        onDismissReport={handleDismissReport}
        onAssignReport={handleAssignReport}
        onEscalateReport={handleEscalateReport}
        onReopenReport={handleReopenReport}
        onDeleteReportedAd={handleDeleteReportedAd}
        onLogKycView={handleLogKycView}
        onBanUser={handleBanUser}
        onUnbanUser={handleUnbanUser}
        onRefundPayment={handleRefundPayment}
        onResolveNeedsReviewPayment={handleResolveNeedsReviewPayment}
        onDeleteUserAccount={handleDeleteUserAccount}
      />
      <AdDetailModal
        ad={selectedAd ? allAds.find((a) => a.id === selectedAd.id) || selectedAd : null}
        onClose={() => setSelectedAd(null)}
        onOpenExtendModal={() => {}}
        currentUser={currentAdmin}
      />
      {deleteModalState && (
        <DeleteConfirmModal
          isOpen={deleteModalState.isOpen}
          onClose={() => setDeleteModalState(null)}
          onConfirm={handleConfirmDeleteModal}
          title={deleteModalState.title}
          adTitle={deleteModalState.adTitle}
          message={deleteModalState.message}
          confirmText="Supprimer définitivement"
          cancelText="Annuler"
        />
      )}
        <AppAlertModal
          config={alertModalConfig}
          onClose={() => setAlertModalConfig(null)}
        />
      </div>
    </ErrorBoundary>
  );
}
