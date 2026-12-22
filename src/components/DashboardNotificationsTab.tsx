import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellPlus,
  BellRing,
  CheckCheck,
  FileText,
  Users,
  Trash2,
  Loader2,
  ExternalLink,
  UserPlus,
  Building2,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { doc, collection, onSnapshot, orderBy, query, updateDoc, where, limit } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../services/firebase';
import {
  AlertSubscription,
  CompanyInvite,
  JobApplication,
  JobApplicationStatus,
  UserNotificationItem,
  UserProfile,
} from '../types';
import {
  deleteAlertSubscriptionApi,
  deleteAllUserNotifications,
  deleteUserNotification,
  markAllUserNotificationsRead,
  markUserNotificationRead,
  subscribeAlertSubscriptions,
  upsertAlertSubscriptionApi,
} from '../services/notificationService';
import {
  disableFcmWebPush,
  enableFcmWebPush,
  getBrowserNotificationPermission,
} from '../utils/webPush';
import { resolveSignedDocumentUrl } from '../utils/privateDocs';
import { AlertSubscriptionModal } from './AlertSubscriptionModal';

interface DashboardNotificationsTabProps {
  currentUser: UserProfile;
  notifications: UserNotificationItem[];
  fcmVapidKey?: string;
  hasMoreNotifications?: boolean;
  onLoadMoreNotifications?: () => void;
  onNotificationNavigate?: (notif: UserNotificationItem) => void;
  onShowAlert?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const PUSH_CATEGORY_ITEMS: Array<{
  key: 'payments' | 'ads' | 'subscriptions' | 'alerts' | 'applications' | 'account';
  label: string;
  description: string;
}> = [
  { key: 'payments', label: 'Paiements', description: 'Confirmations, échecs et vérifications de paiement' },
  { key: 'ads', label: 'Annonces', description: 'Validation, rejet, suspension et expiration' },
  { key: 'subscriptions', label: 'Abonnements & Boosters', description: 'Activation, renouvellement, rappels J-3 et fin de boost' },
  { key: 'alerts', label: 'Alertes de recherche', description: 'Résumés horaires des nouvelles annonces' },
  { key: 'applications', label: 'Candidatures & Entreprise', description: 'Candidatures, invitations et justificatifs' },
  { key: 'account', label: 'Compte & KYC', description: 'Vérification d’identité et sécurité' },
];

const APP_STATUS_LABELS: Record<JobApplicationStatus, string> = {
  NEW: 'Nouveau',
  IN_REVIEW: 'En cours',
  SHORTLISTED: 'Présélectionné',
  REJECTED: 'Refusé',
};

const APP_STATUS_STYLES: Record<JobApplicationStatus, string> = {
  NEW: 'bg-sky-100 text-sky-900 border-sky-200',
  IN_REVIEW: 'bg-amber-100 text-amber-900 border-amber-200',
  SHORTLISTED: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  REJECTED: 'bg-rose-100 text-rose-900 border-rose-200',
};

export const DashboardNotificationsTab: React.FC<DashboardNotificationsTabProps> = ({
  currentUser,
  notifications,
  fcmVapidKey,
  hasMoreNotifications = false,
  onLoadMoreNotifications,
  onNotificationNavigate,
  onShowAlert,
}) => {
  const [subTab, setSubTab] = useState<'INBOX' | 'ALERTS' | 'APPLICATIONS' | 'TEAM'>('INBOX');
  const [alerts, setAlerts] = useState<AlertSubscription[]>([]);
  const [showCreateAlert, setShowCreateAlert] = useState(false);
  const [myApplications, setMyApplications] = useState<JobApplication[]>([]);
  const [receivedApplications, setReceivedApplications] = useState<JobApplication[]>([]);
  const [pendingInvites, setPendingInvites] = useState<CompanyInvite[]>([]);
  const [sentInvites, setSentInvites] = useState<CompanyInvite[]>([]);
  const [invitePhone, setInvitePhone] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const isCompanyOwnerOrVerified = Boolean(
    !currentUser.isEmployerBadgePaused &&
    (currentUser.isVerifiedEmployer || currentUser.businessVerificationStatus === 'VERIFIED')
  );
  const companyId = currentUser.companyId || (isCompanyOwnerOrVerified ? currentUser.id : '');
  const isOwner = isCompanyOwnerOrVerified && (!currentUser.companyRole || currentUser.companyRole === 'OWNER');
  const browserPushPref = currentUser.notificationPreferences?.browserPushEnabled === true;
  const browserPermission = getBrowserNotificationPermission();
  const isPermissionBlocked = browserPermission === 'denied';
  const browserPushEnabled = browserPushPref && browserPermission === 'granted';
  const pushCategories = currentUser.notificationPreferences?.categories || {};
  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    const unsubAlerts = subscribeAlertSubscriptions(currentUser.id, setAlerts);
    const unsubMyApps = onSnapshot(
      query(
        collection(db, 'job_applications'),
        where('candidateUid', '==', currentUser.id),
        orderBy('createdAt', 'desc'),
        limit(50)
      ),
      (snap) => setMyApplications(snap.docs.map((d) => ({ ...(d.data() as Omit<JobApplication, 'id'>), id: d.id }))),
      () => {}
    );
    const unsubMyInvites = onSnapshot(
      query(
        collection(db, 'company_invites'),
        where('inviteeUid', '==', currentUser.id),
        where('status', '==', 'PENDING')
      ),
      (snap) => setPendingInvites(snap.docs.map((d) => ({ ...(d.data() as Omit<CompanyInvite, 'id'>), id: d.id }))),
      () => {}
    );

    let unsubRecApps: (() => void) | null = null;
    let unsubSentInv: (() => void) | null = null;
    if (companyId) {
      unsubRecApps = onSnapshot(
        query(
          collection(db, 'job_applications'),
          where('companyId', '==', companyId),
          orderBy('createdAt', 'desc'),
          limit(100)
        ),
        (snap) => setReceivedApplications(snap.docs.map((d) => ({ ...(d.data() as Omit<JobApplication, 'id'>), id: d.id }))),
        () => {}
      );
      if (isOwner) {
        unsubSentInv = onSnapshot(
          query(
            collection(db, 'company_invites'),
            where('companyId', '==', companyId),
            orderBy('createdAt', 'desc'),
            limit(30)
          ),
          (snap) => setSentInvites(snap.docs.map((d) => ({ ...(d.data() as Omit<CompanyInvite, 'id'>), id: d.id }))),
          () => {}
        );
      }
    }

  return () => {
      unsubAlerts();
      unsubMyApps();
      unsubMyInvites();
      unsubRecApps?.();
      unsubSentInv?.();
    };
  }, [currentUser.id, companyId, isOwner]);

  const handleToggleBrowserPush = async () => {
    setBusyAction('push');
    try {
      if (browserPushEnabled || browserPushPref) {
        await disableFcmWebPush();
        onShowAlert?.('Notifications navigateur désactivées.', 'info');
      } else {
        const res = await enableFcmWebPush(auth.app, fcmVapidKey);
        if (res.enabled) {
          onShowAlert?.('Notifications navigateur activées !', 'success');
        } else {
          onShowAlert?.(res.reason || 'Notifications navigateur non disponibles.', 'info');
        }
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePushCategory = async (
    categoryKey: 'payments' | 'ads' | 'subscriptions' | 'alerts' | 'applications' | 'account'
  ) => {
    const nextValue = pushCategories[categoryKey] === false;
    setBusyAction(`cat_${categoryKey}`);
    try {
      await updateDoc(doc(db, 'users', currentUser.id), {
        [`notificationPreferences.categories.${categoryKey}`]: nextValue,
        'notificationPreferences.browserPushEnabled': browserPushPref,
        'notificationPreferences.updatedAt': new Date().toISOString(),
      });
    } catch (err: any) {
      onShowAlert?.(err?.message || 'Impossible de mettre à jour vos préférences.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenCv = async (app: JobApplication) => {
    setBusyAction(app.id);
    try {
      const signed = await resolveSignedDocumentUrl({
        pathOrUrl: app.cvPath,
        folder: 'cvs',
        applicationId: app.id,
      });
      window.open(signed, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      onShowAlert?.(err?.message || "Impossible d'ouvrir ce CV.", 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateAppStatus = async (app: JobApplication, status: JobApplicationStatus) => {
    setBusyAction(`status_${app.id}`);
    try {
      const fn = httpsCallable<{ applicationId: string; status: JobApplicationStatus }, { success: boolean }>(
        functions,
        'updateApplicationStatus'
      );
      await fn({ applicationId: app.id, status });
      onShowAlert?.(`Statut mis à jour : ${APP_STATUS_LABELS[status]}.`, 'success');
    } catch (err: any) {
      onShowAlert?.(err?.message || 'Erreur lors de la mise à jour.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInviteRecruiter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invitePhone.trim()) return;
    setBusyAction('invite');
    try {
      const fn = httpsCallable<{ phone: string }, { success: boolean }>(functions, 'inviteCompanyRecruiter');
      await fn({ phone: invitePhone.trim() });
      setInvitePhone('');
      onShowAlert?.('Invitation recruteur envoyée.', 'success');
    } catch (err: any) {
      onShowAlert?.(err?.message || "Impossible d'envoyer l'invitation.", 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRespondInvite = async (inviteId: string, accept: boolean) => {
    setBusyAction(inviteId);
    try {
      const fn = httpsCallable<{ inviteId: string; accept: boolean }, { success: boolean }>(
        functions,
        'respondCompanyInvite'
      );
      await fn({ inviteId, accept });
      onShowAlert?.(accept ? 'Vous avez rejoint l’équipe entreprise !' : 'Invitation refusée.', 'success');
    } catch (err: any) {
      onShowAlert?.(err?.message || 'Action impossible.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadNotifs === 0) return;
    setBusyAction('mark_all_read');
    try {
      // ANOM-09 : Appeler la Cloud Function bouclée (traite aussi > 40 chargées)
      await markAllUserNotificationsRead();
      onShowAlert?.('Toutes les notifications ont été marquées comme lues.', 'success');
    } catch (err: any) {
      onShowAlert?.(
        err?.message || 'Impossible de marquer toutes les notifications comme lues.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteNotification = async (id: string) => {
    setBusyAction(`del_${id}`);
    try {
      await deleteUserNotification(id);
    } catch (err: any) {
      onShowAlert?.(err?.message || 'Impossible de supprimer cette notification.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAllNotifications = async () => {
    if (notifications.length === 0) return;
    setBusyAction('del_all_notifs');
    try {
      await deleteAllUserNotifications(currentUser.id);
      onShowAlert?.('Toutes vos notifications ont été supprimées.', 'success');
    } catch (err: any) {
      onShowAlert?.(err?.message || 'Impossible de supprimer les notifications.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sous-onglets */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200">
        {[
          { id: 'INBOX', label: `Notifications (${unreadNotifs})`, icon: Bell },
          { id: 'ALERTS', label: `Mes alertes (${alerts.length})`, icon: BellRing },
          {
            id: 'APPLICATIONS',
            label: `Candidatures (${receivedApplications.length + myApplications.length})`,
            icon: FileText,
          },
          { id: 'TEAM', label: `Équipe (${pendingInvites.length + sentInvites.length})`, icon: Users },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id as any)}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-all cursor-pointer ${
              subTab === id
                ? 'bg-emerald-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Invitations d'équipe en attente */}
      {pendingInvites.length > 0 && (
        <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-black text-teal-950 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-teal-700" />
            <span>Invitations d&apos;équipe en attente</span>
          </p>
          {pendingInvites.map((inv) => (
            <div key={inv.id} className="bg-white rounded-xl p-3 border border-teal-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs">
                <strong className="text-slate-900">{inv.companyName}</strong>
                <span className="text-slate-500"> vous invite comme Recruteur vérifié</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === inv.id}
                  onClick={() => handleRespondInvite(inv.id, false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 cursor-pointer"
                >
                  Refuser
                </button>
                <button
                  type="button"
                  disabled={busyAction === inv.id}
                  onClick={() => handleRespondInvite(inv.id, true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-black text-white bg-teal-700 hover:bg-teal-800 cursor-pointer"
                >
                  Accepter
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 1. Boîte de notifications */}
      {subTab === 'INBOX' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">Historique des notifications (90 jours)</h3>
              <p className="text-xs text-slate-500">
                Les alertes groupées affichent le nombre total de nouvelles annonces.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {unreadNotifs > 0 && (
                <button
                  type="button"
                  disabled={busyAction === 'mark_all_read'}
                  onClick={handleMarkAllRead}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyAction === 'mark_all_read' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="w-3.5 h-3.5" />
                  )}
                  <span>Tout marquer comme lu</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction === 'del_all_notifs'}
                  onClick={handleDeleteAllNotifications}
                  className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyAction === 'del_all_notifs' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>Tout supprimer</span>
                </button>
              )}
            </div>
          </div>

          {notifications.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">Aucune notification enregistrée.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => {
                    if (!n.isRead) markUserNotificationRead(n.id).catch(() => {});
                    onNotificationNavigate?.(n);
                  }}
                  className={`py-3 px-3 rounded-xl flex items-start justify-between gap-3 cursor-pointer hover:bg-slate-50 ${
                    !n.isRead ? 'bg-emerald-50/40' : ''
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className={`text-xs ${!n.isRead ? 'font-black text-slate-900' : 'font-semibold text-slate-700'}`}>
                      {n.title}
                    </p>
                    <p className="text-xs text-slate-600">{n.message}</p>
                    <p className="text-[10px] text-slate-400">
                      {n.dispatchedAt ? new Date(n.dispatchedAt).toLocaleString('fr-FR') : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!n.isRead && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          markUserNotificationRead(n.id).catch((err) => {
                            onShowAlert?.(err?.message || 'Erreur lors du marquage comme lu.', 'error');
                          });
                        }}
                        className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-1 rounded-lg cursor-pointer"
                      >
                        Marquer lu
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyAction === `del_${n.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteNotification(n.id);
                      }}
                      title="Supprimer cette notification"
                      aria-label="Supprimer cette notification"
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === `del_${n.id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {hasMoreNotifications && onLoadMoreNotifications && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={onLoadMoreNotifications}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Charger plus de notifications
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2. Alertes catégories / recherches + Notifications navigateur */}
      {subTab === 'ALERTS' && (
        <div className="space-y-4">
          <div className="bg-sky-50 border border-sky-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black text-sky-950">Notifications navigateur</p>
                <p className="text-[11px] text-sky-800">
                  {isPermissionBlocked
                    ? 'Autorisation bloquée dans les réglages de votre navigateur. Débloquez-la dans les paramètres du site pour recevoir des push.'
                    : browserPushPref && browserPermission === 'default'
                      ? 'Activez à nouveau la permission navigateur sur cet appareil.'
                      : 'Désactivées par défaut. Activez-les pour recevoir vos alertes même lorsque l’onglet est fermé.'}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction === 'push'}
                onClick={handleToggleBrowserPush}
                className={`px-4 py-2 rounded-xl text-xs font-black cursor-pointer inline-flex items-center gap-1.5 ${
                  browserPushEnabled
                    ? 'bg-emerald-700 text-white'
                    : isPermissionBlocked
                      ? 'bg-amber-100 border border-amber-300 text-amber-900 hover:bg-amber-200'
                      : 'bg-white border border-sky-300 text-sky-900 hover:bg-sky-100'
                }`}
              >
                {busyAction === 'push' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {browserPushEnabled
                    ? 'Notifications activées (Désactiver)'
                    : isPermissionBlocked
                      ? 'Bloquées par le navigateur'
                      : 'Activer les notifications'}
                </span>
              </button>
            </div>

            {browserPushPref && (
              <div className="pt-3 border-t border-sky-200/80 space-y-2">
                <p className="text-[11px] font-black text-sky-950 uppercase tracking-wider">
                  Préférences Push par catégorie
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PUSH_CATEGORY_ITEMS.map((cat) => {
                    const enabled = pushCategories[cat.key] !== false;
                    return (
                      <label
                        key={cat.key}
                        className="flex items-start justify-between gap-2 bg-white/90 border border-sky-200/80 rounded-xl p-2.5 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="block text-xs font-bold text-slate-900">{cat.label}</span>
                          <span className="block text-[10px] text-slate-500">{cat.description}</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={busyAction === `cat_${cat.key}`}
                          onChange={() => handleTogglePushCategory(cat.key)}
                          className="mt-0.5 h-4 w-4 rounded border-sky-300 text-emerald-700 cursor-pointer shrink-0"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">Mes alertes de recherche ({alerts.length}/20)</h3>
              <button
                type="button"
                onClick={() => setShowCreateAlert(true)}
                className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                <BellPlus className="w-4 h-4" />
                <span>Nouvelle alerte</span>
              </button>
            </div>

            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Aucune alerte configurée. Créez une alerte précise (ex: Toyota Prado Libreville) pour recevoir un digest horaire.
              </p>
            ) : (
              <div className="space-y-2.5">
                {alerts.map((al) => (
                  <div key={al.id} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-black text-slate-900">{al.label}</p>
                      <p className="text-[11px] text-slate-600">
                        {[
                          al.filters?.mainCategory !== 'ALL' ? al.filters?.mainCategory : 'Toutes catégories',
                          al.filters?.vehicleBrand,
                          al.filters?.vehicleModel,
                          al.filters?.province,
                          al.filters?.city,
                          al.filters?.keyword,
                          al.filters?.verifiedEmployerOnly ? 'Entreprises vérifiées' : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {al.totalMatchedCount || 0} correspondance(s) reçue(s) • Push: {al.pushEnabled ? 'ON' : 'OFF'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          upsertAlertSubscriptionApi({
                            id: al.id,
                            label: al.label,
                            filters: al.filters,
                            isActive: !al.isActive,
                            pushEnabled: al.pushEnabled,
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          al.isActive ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {al.isActive ? 'Active' : 'En pause'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAlertSubscriptionApi(al.id)}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                        title="Supprimer cette alerte"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. Boîte de réception Candidatures (Employeur) + Mes candidatures (Candidat) */}
      {subTab === 'APPLICATIONS' && (
        <div className="space-y-5">
          {companyId && (
            <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
              <h3 className="text-sm font-black text-slate-900">
                Candidatures reçues ({receivedApplications.length})
              </h3>
              {receivedApplications.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">Aucune candidature reçue pour le moment.</p>
              ) : (
                <div className="space-y-3">
                  {receivedApplications.map((app) => (
                    <div key={app.id} className="p-4 rounded-2xl border border-slate-200 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-black text-slate-900">
                            {app.candidateName} — <span className="text-emerald-800">{app.adTitle}</span>
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono">{app.candidatePhone}</p>
                        </div>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${APP_STATUS_STYLES[app.status]}`}>
                          {APP_STATUS_LABELS[app.status]}
                        </span>
                      </div>
                      {app.message && <p className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl">{app.message}</p>}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyAction === app.id}
                          onClick={() => handleOpenCv(app)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 hover:underline cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Ouvrir le CV ({app.cvFileName})</span>
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(['NEW', 'IN_REVIEW', 'SHORTLISTED', 'REJECTED'] as JobApplicationStatus[]).map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={busyAction === `status_${app.id}` || app.status === st}
                              onClick={() => handleUpdateAppStatus(app, st)}
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer disabled:opacity-40 ${
                                app.status === st ? APP_STATUS_STYLES[st] : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {APP_STATUS_LABELS[st]}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-sm font-black text-slate-900">
              Mes candidatures envoyées ({myApplications.length})
            </h3>
            {myApplications.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Vous n&apos;avez pas encore postulé en 1 clic.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {myApplications.map((app) => (
                  <div key={app.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{app.adTitle}</p>
                      <p className="text-[11px] text-slate-500">
                        CV : {app.cvFileName} • {new Date(app.createdAt).toLocaleDateString('fr-FR')}
                      </p>
                    </div>
                    <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border ${APP_STATUS_STYLES[app.status]}`}>
                      {APP_STATUS_LABELS[app.status]}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. Équipe Multi-Recruteurs */}
      {subTab === 'TEAM' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
          <h3 className="text-sm font-black text-slate-900">Équipe Recruteurs Entreprise</h3>
          {!isOwner ? (
            <p className="text-xs text-slate-600">
              {currentUser.companyRole === 'RECRUITER'
                ? 'Vous êtes membre Recruteur rattaché à une entreprise vérifiée.'
                : "La gestion des sous-comptes recruteurs est réservée aux propriétaires d'un compte Employeur / Entreprise vérifié."}
            </p>
          ) : (
            <>
              <form onSubmit={handleInviteRecruiter} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="tel"
                  value={invitePhone}
                  onChange={(e) => setInvitePhone(e.target.value)}
                  placeholder="Téléphone vérifié du recruteur (+241...)"
                  className="flex-1 px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                />
                <button
                  type="submit"
                  disabled={busyAction === 'invite'}
                  className="px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-black rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Inviter (KYC vérifié requis)</span>
                </button>
              </form>
              <p className="text-[11px] text-slate-500">
                Chaque recruteur invité doit posséder un compte BizBooster avec une identité <strong>KYC vérifiée</strong>.
              </p>

              <div className="divide-y divide-slate-100">
                {sentInvites.map((inv) => (
                  <div key={inv.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <strong className="text-slate-900">{inv.inviteeName || inv.inviteePhone}</strong>
                      <span className="text-slate-500"> ({inv.inviteePhone})</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold">
                      {inv.status === 'ACCEPTED' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : inv.status === 'DECLINED' ? (
                        <XCircle className="w-3.5 h-3.5 text-rose-500" />
                      ) : null}
                      {inv.status}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {showCreateAlert && (
        <AlertSubscriptionModal
          fcmVapidKey={fcmVapidKey}
          onClose={() => setShowCreateAlert(false)}
          onSaved={(msg) => onShowAlert?.(msg, 'success')}
        />
      )}
    </div>
  );
};
