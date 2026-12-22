import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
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
import { db, functions } from './firebase';
import {
  AlertSubscription,
  AlertSubscriptionFilters,
  UserNotificationItem,
} from '../types';

const LOCAL_STORAGE_PREFIX = 'bizbooster_seen_notifications_';
const MAX_LOCAL_CACHE = 150;

export interface PersistedNotificationLog {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  adId?: string | null;
  dispatchedAt: string;
  timestamp: number;
  status: 'DISPATCHED';
}

/**
 * Générateur déterministe d'identifiant de notification de rejet (rétrocompatibilité tests).
 */
export function rejectionNotifId(ad: {
  id: string;
  moderatedAt?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
}): string {
  const timestamp = ad.moderatedAt || ad.updatedAt || ad.createdAt || 'rejected';
  return `rej_${ad.id}_${timestamp}`;
}

export function getLocalSeenNotificationIds(userId: string): Set<string> {
  const seenSet = new Set<string>();
  if (!userId) return seenSet;
  try {
    const localRaw = localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${userId}`);
    if (localRaw) {
      const parsed = JSON.parse(localRaw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => seenSet.add(String(id)));
      }
    }
  } catch {
    // ignore storage errors
  }
  return seenSet;
}

export function markNotificationAsSeenLocally(userId: string, notifId: string): void {
  if (!userId || !notifId) return;
  try {
    const key = `${LOCAL_STORAGE_PREFIX}${userId}`;
    const raw = localStorage.getItem(key);
    let ids: string[] = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) ids = parsed;
      } catch {
        ids = [];
      }
    }
    if (!ids.includes(notifId)) {
      ids = [...ids, notifId].slice(-MAX_LOCAL_CACHE);
      localStorage.setItem(key, JSON.stringify(ids));
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Souscription temps réel aux notifications serveur (source unique de vérité, paginable).
 */
export function subscribeUserNotifications(
  userId: string,
  onUpdate: (items: UserNotificationItem[]) => void,
  onError?: (err: Error) => void,
  maxItems = 40
): () => void {
  const safeLimit = Math.max(20, Math.min(200, Math.floor(maxItems || 40)));
  const q = query(
    collection(db, 'user_notifications'),
    where('userId', '==', userId),
    orderBy('timestamp', 'desc'),
    limit(safeLimit)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        ...(d.data() as Omit<UserNotificationItem, 'id'>),
        id: d.id,
      }));
      onUpdate(items);
    },
    (err) => {
      console.warn('[NotificationService] Listener user_notifications:', err);
      onError?.(err);
    }
  );
}

/**
 * Compte exact côté serveur des notifications non lues (sans plafond de 40 — ANOM-09).
 */
export async function fetchUnreadNotificationsCount(userId: string): Promise<number> {
  if (!userId) return 0;
  try {
    const q = query(
      collection(db, 'user_notifications'),
      where('userId', '==', userId),
      where('isRead', '==', false)
    );
    const snap = await getCountFromServer(q);
    return snap.data().count;
  } catch (err) {
    console.warn('[NotificationService] Count unread error:', err);
    return 0;
  }
}

/**
 * Marque UNE notification comme lue (aucune suppression utilisateur autorisée).
 */
export async function markUserNotificationRead(docId: string): Promise<void> {
  if (!docId) return;
  await updateDoc(doc(db, 'user_notifications', docId), {
    isRead: true,
    readAt: new Date().toISOString(),
  });
}

/**
 * Marque toutes les notifications non lues de l'utilisateur comme lues.
 * Utilise un writeBatch Firestore direct (compatible avec firestore.rules et instantané),
 * avec repli sur la Cloud Function si nécessaire.
 */
export async function markAllUserNotificationsRead(
  userId?: string,
  notificationIds?: string[]
): Promise<number> {
  const nowIso = new Date().toISOString();
  if (Array.isArray(notificationIds) && notificationIds.length > 0) {
    let updated = 0;
    for (let i = 0; i < notificationIds.length; i += 400) {
      const chunk = notificationIds.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((id) => {
        batch.update(doc(db, 'user_notifications', id), { isRead: true, readAt: nowIso });
      });
      await batch.commit();
      updated += chunk.length;
    }
    return updated;
  }

  if (userId) {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'user_notifications'),
          where('userId', '==', userId),
          limit(400)
        )
      );
      const unreadDocs = snap.docs.filter((d) => d.data()?.isRead !== true);
      if (unreadDocs.length === 0) return 0;
      const batch = writeBatch(db);
      unreadDocs.forEach((d) => {
        batch.update(d.ref, { isRead: true, readAt: nowIso });
      });
      await batch.commit();
      return unreadDocs.length;
    } catch (clientErr) {
      console.warn('[NotificationService] Batch client markAllRead fallback:', clientErr);
    }
  }

  const fn = httpsCallable<void, { updated: number }>(functions, 'markAllNotificationsRead');
  const res = await fn();
  return Number(res.data?.updated || 0);
}

/**
 * Supprime définitivement une notification appartenant à l'utilisateur connecté.
 */
export async function deleteUserNotification(docId: string): Promise<void> {
  if (!docId) return;
  await deleteDoc(doc(db, 'user_notifications', docId));
}

/**
 * Supprime définitivement toutes les notifications de l'utilisateur connecté.
 */
export async function deleteAllUserNotifications(userId: string): Promise<number> {
  if (!userId) return 0;
  let totalDeleted = 0;
  while (true) {
    const snap = await getDocs(
      query(
        collection(db, 'user_notifications'),
        where('userId', '==', userId),
        limit(400)
      )
    );
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    totalDeleted += snap.size;
    if (snap.size < 400) break;
  }
  return totalDeleted;
}

/**
 * Souscription aux alertes catégories / recherches de l'utilisateur.
 */
export function subscribeAlertSubscriptions(
  userId: string,
  onUpdate: (subs: AlertSubscription[]) => void
): () => void {
  const q = query(
    collection(db, 'alert_subscriptions'),
    where('userId', '==', userId),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const subs = snap.docs.map((d) => ({
        ...(d.data() as Omit<AlertSubscription, 'id'>),
        id: d.id,
      }));
      onUpdate(subs);
    },
    (err) => console.warn('[NotificationService] Listener alert_subscriptions:', err)
  );
}

export async function upsertAlertSubscriptionApi(params: {
  id?: string;
  label: string;
  filters: AlertSubscriptionFilters;
  isActive?: boolean;
  pushEnabled?: boolean;
}): Promise<{ id: string; success: boolean }> {
  const fn = httpsCallable<typeof params, { id: string; success: boolean }>(
    functions,
    'upsertAlertSubscription'
  );
  const res = await fn(params);
  return res.data;
}

export async function deleteAlertSubscriptionApi(id: string): Promise<void> {
  const fn = httpsCallable<{ id: string }, { success: boolean }>(
    functions,
    'deleteAlertSubscription'
  );
  await fn({ id });
}

/**
 * Compatibilité héritée : ne tente plus de forger ni d'écraser user_notifications.
 */
export async function persistSeenOnce(
  userId: string,
  notif: { id: string }
): Promise<void> {
  if (!userId || !notif.id) return;
  markNotificationAsSeenLocally(userId, notif.id);
}

export async function saveDispatchedNotification(
  userId: string,
  notif: { id: string }
): Promise<void> {
  return persistSeenOnce(userId, notif);
}
