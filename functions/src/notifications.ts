import * as crypto from "node:crypto";
import {onCall, HttpsError} from "firebase-functions/v2/https";
import {FieldValue, Firestore, Timestamp, Transaction, getFirestore} from "firebase-admin/firestore";
import {getMessaging} from "firebase-admin/messaging";
import {ALLOWED_CORS_ORIGINS} from "./securityHelpers";
import {assertNotBanned} from "./adminAuth";

export const NOTIFICATION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_ALERT_SUBSCRIPTIONS_PER_USER = 20;
export const MAX_PUSH_TOKENS_PER_USER = 10;

export type PushNotificationCategory =
  | "payments"
  | "ads"
  | "subscriptions"
  | "alerts"
  | "applications"
  | "account";

export const ALL_PUSH_CATEGORIES: PushNotificationCategory[] = [
  "payments",
  "ads",
  "subscriptions",
  "alerts",
  "applications",
  "account",
];

/**
 * Mappe un type de notification métier vers sa catégorie de préférence Web Push (Q1-C).
 */
export function resolvePushCategory(type: string): PushNotificationCategory {
  const t = String(type || "").toUpperCase();
  if (t.startsWith("PAYMENT_")) return "payments";
  if (t.startsWith("SUBSCRIPTION_") || t === "AD_BOOST_EXPIRED" || t === "BOOST_ACTIVATED" || t === "BOOSTER_PACK_ACTIVATED" || t === "QUOTA_EXHAUSTED") {
    return "subscriptions";
  }
  if (t === "ALERT_DIGEST") return "alerts";
  if (t.includes("APPLICATION") || t.startsWith("COMPANY_") || t.startsWith("EMPLOYER_PROOF_") || t === "EMPLOYER_BADGE_PAUSED") {
    return "applications";
  }
  if (t.startsWith("AD_") || t.startsWith("EXTENSION_")) return "ads";
  return "account";
}

/**
 * Construit le lien de redirection cible pour les notifications Web Push (ANOM-07).
 */
export function buildPushTargetUrl(data?: Record<string, string>): string {
  const d = data || {};
  if (d.adId) {
    return `/?ad=${encodeURIComponent(d.adId)}`;
  }
  if (d.companyId && d.type === "EMPLOYER_VERIFIED") {
    return `/entreprise/${encodeURIComponent(d.companyId)}`;
  }
  if (d.targetType === "SUBSCRIPTION" || d.type?.startsWith("SUBSCRIPTION_") || d.type === "QUOTA_EXHAUSTED") {
    return "/?tab=subscriptions";
  }
  return "/?tab=notifications";
}

const CALLABLE_OPTIONS = {
  cors: ALLOWED_CORS_ORIGINS,
  region: "us-central1",
};

export interface UserNotificationPayload {
  userId: string;
  notifId: string;
  type: string;
  severity?: "INFO" | "SUCCESS" | "WARNING" | "ERROR";
  title: string;
  message: string;
  targetType?: "AD" | "USER" | "PAYMENT" | "ALERT" | "APPLICATION" | "COMPANY" | "SUBSCRIPTION" | "SYSTEM";
  targetId?: string | null;
  adId?: string | null;
  companyId?: string | null;
  subscriptionId?: string | null;
  applicationId?: string | null;
  newCount?: number;
  unreadCount?: number;
  timestampMs?: number;
}

export interface AdminNotificationPayload {
  notifId: string;
  audience: "ADMIN" | "SUPER_ADMIN";
  type: string;
  severity?: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  message: string;
  targetType?: "AD" | "USER" | "PAYMENT" | "REPORT" | "COMPANY" | "SYSTEM";
  targetId?: string | null;
  timestampMs?: number;
}

export interface AlertSubscriptionFilters {
  mainCategory?: string;
  subCategory?: string;
  transactionType?: string;
  vehicleBrand?: string;
  vehicleModel?: string;
  province?: string;
  city?: string;
  priceMin?: number | null;
  priceMax?: number | null;
  keyword?: string;
  verifiedEmployerOnly?: boolean;
}

export function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r/g, "").trim().slice(0, maxLen);
}

export function createNotificationExpireAt(baseMs = Date.now()): Timestamp {
  return Timestamp.fromMillis(baseMs + NOTIFICATION_TTL_MS);
}

/**
 * Construit le document normalisé user_notifications (expireAt +90 jours TTL).
 */
export function buildUserNotificationDoc(params: UserNotificationPayload): Record<string, unknown> {
  const ts = params.timestampMs ?? Date.now();
  const safeNotifId = cleanText(params.notifId, 120) || `evt_${ts}`;
  const fullId = `${params.userId}_${safeNotifId}`;
  return {
    id: fullId,
    notifId: safeNotifId,
    userId: params.userId,
    type: cleanText(params.type, 64),
    severity: params.severity || "INFO",
    title: cleanText(params.title, 140),
    message: cleanText(params.message, 600),
    targetType: params.targetType || (params.adId ? "AD" : "SYSTEM"),
    targetId: params.targetId ?? params.adId ?? null,
    adId: params.adId ?? null,
    companyId: params.companyId ?? null,
    subscriptionId: params.subscriptionId ?? null,
    applicationId: params.applicationId ?? null,
    ...(typeof params.newCount === "number" ? {newCount: params.newCount} : {}),
    ...(typeof params.unreadCount === "number" ? {unreadCount: params.unreadCount} : {}),
    isRead: false,
    readAt: null,
    status: "DISPATCHED",
    dispatchedAt: new Date(ts).toISOString(),
    createdAt: FieldValue.serverTimestamp(),
    timestamp: ts,
    expireAt: createNotificationExpireAt(ts),
  };
}

export function txWriteUserNotification(
  tx: Transaction,
  db: Firestore,
  params: UserNotificationPayload
): void {
  if (!params.userId) return;
  const docData = buildUserNotificationDoc(params);
  tx.set(db.collection("user_notifications").doc(String(docData.id)), docData);
}

export async function safeWriteUserNotification(
  db: Firestore,
  params: UserNotificationPayload & {sendPush?: boolean; collapseTag?: string}
): Promise<void> {
  if (!params.userId) return;
  try {
    const docData = buildUserNotificationDoc(params);
    await db.collection("user_notifications").doc(String(docData.id)).set(docData);
    if (params.sendPush) {
      await sendFcmPushToUser(db, params.userId, {
        title: String(docData.title),
        body: String(docData.message),
        tag: params.collapseTag || String(docData.notifId),
        category: resolvePushCategory(String(docData.type)),
        data: {
          notifId: String(docData.id),
          type: String(docData.type),
          targetType: String(docData.targetType || ""),
          targetId: String(docData.targetId || ""),
          adId: String(docData.adId || ""),
          companyId: String(docData.companyId || ""),
          subscriptionId: String(docData.subscriptionId || ""),
          applicationId: String(docData.applicationId || ""),
        },
      });
    }
  } catch (err) {
    console.warn("[notifications] safeWriteUserNotification failed:", err);
  }
}

export async function safeWriteAdminNotification(
  db: Firestore,
  params: AdminNotificationPayload
): Promise<void> {
  try {
    const ts = params.timestampMs ?? Date.now();
    const safeId = cleanText(params.notifId, 140) || `adm_${ts}`;
    await db.collection("admin_notifications").doc(safeId).set({
      id: safeId,
      audience: params.audience,
      type: cleanText(params.type, 64),
      severity: params.severity || "INFO",
      title: cleanText(params.title, 140),
      message: cleanText(params.message, 600),
      targetType: params.targetType || "SYSTEM",
      targetId: params.targetId ?? null,
      isRead: false,
      readBy: null,
      readAt: null,
      dispatchedAt: new Date(ts).toISOString(),
      createdAt: FieldValue.serverTimestamp(),
      timestamp: ts,
      expireAt: createNotificationExpireAt(ts),
    });
  } catch (err) {
    console.warn("[notifications] safeWriteAdminNotification failed:", err);
  }
}

/**
 * Envoie une notification FCM Web Push si l'utilisateur a activé `browserPushEnabled`,
 * autorisé la catégorie correspondante (Q1-C), et possède au moins un jeton valide dans `push_tokens`.
 */
export async function sendFcmPushToUser(
  db: Firestore,
  userId: string,
  payload: {
    title: string;
    body: string;
    tag?: string;
    category?: PushNotificationCategory;
    data?: Record<string, string>;
  }
): Promise<{sent: number; pruned: number}> {
  if (!userId) return {sent: 0, pruned: 0};
  try {
    const userSnap = await db.collection("users").doc(userId).get();
    if (!userSnap.exists) return {sent: 0, pruned: 0};
    const userData = userSnap.data() || {};
    const prefs = userData.notificationPreferences;
    if (userData.isBanned || prefs?.browserPushEnabled !== true) {
      return {sent: 0, pruned: 0};
    }

    // Q1 (C) : Respect des préférences granulaires par catégorie (défaut = activé si non renseigné)
    const category = payload.category || resolvePushCategory(payload.data?.type || "");
    const categoryPrefs =
      prefs?.categories && typeof prefs.categories === "object"
        ? (prefs.categories as Record<string, unknown>)
        : null;
    if (categoryPrefs && categoryPrefs[category] === false) {
      return {sent: 0, pruned: 0};
    }

    const tokenSnap = await db
      .collection("push_tokens")
      .where("userId", "==", userId)
      .limit(MAX_PUSH_TOKENS_PER_USER)
      .get();
    if (tokenSnap.empty) return {sent: 0, pruned: 0};

    const tokens: Array<{id: string; token: string}> = [];
    tokenSnap.forEach((docSnap) => {
      const t = docSnap.data()?.token;
      if (typeof t === "string" && t.length > 10) {
        tokens.push({id: docSnap.id, token: t});
      }
    });
    if (tokens.length === 0) return {sent: 0, pruned: 0};

    const title = cleanText(payload.title, 100);
    const body = cleanText(payload.body, 220);
    const tag = payload.tag || "bizbooster";
    const dataPayload: Record<string, string> = {
      ...(payload.data || {}),
      title,
      body,
      tag,
    };
    const targetUrl = buildPushTargetUrl(dataPayload);

    // ANOM-07 : Payload data-only pour un contrôle complet via onBackgroundMessage / notificationclick
    // dans firebase-messaging-sw.js (sans enveloppe FCM_MSG ni double affichage), + fcmOptions.link.
    const res = await getMessaging().sendEachForMulticast({
      tokens: tokens.map((t) => t.token),
      data: {
        ...dataPayload,
        url: targetUrl,
      },
      webpush: {
        headers: {
          Urgency: category === "payments" || category === "account" ? "high" : "normal",
        },
        fcmOptions: {
          link: targetUrl,
        },
      },
    });

    let pruned = 0;
    const batch = db.batch();
    res.responses.forEach((r, idx) => {
      const code = r.error?.code || "";
      if (
        !r.success &&
        (code === "messaging/registration-token-not-registered" ||
          code === "messaging/invalid-registration-token")
      ) {
        batch.delete(db.collection("push_tokens").doc(tokens[idx].id));
        pruned++;
      }
    });
    if (pruned > 0) {
      await batch.commit();
    }
    return {sent: res.successCount, pruned};
  } catch (err) {
    console.warn("[notifications] sendFcmPushToUser skipped/error:", err);
    return {sent: 0, pruned: 0};
  }
}

/**
 * Agrège toutes les nouvelles annonces correspondant à une alerte dans UNE seule notification
 * non lue indiquant le nombre total de nouveautés.
 */
export async function upsertAggregatedAlertNotification(
  db: Firestore,
  params: {
    userId: string;
    subscriptionId: string;
    label: string;
    newMatchesCount: number;
    sampleTitle?: string;
    pushEnabled?: boolean;
    nowMs?: number;
  }
): Promise<number> {
  const {userId, subscriptionId, label, newMatchesCount, sampleTitle, pushEnabled} = params;
  if (!userId || !subscriptionId || newMatchesCount <= 0) return 0;

  const ts = params.nowMs ?? Date.now();
  const notifId = `alert_${subscriptionId}`;
  const docRef = db.collection("user_notifications").doc(`${userId}_${notifId}`);

  const totalUnread = await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const prev = snap.exists ? snap.data() || {} : {};
    const prevUnread = prev.isRead === false ? Number(prev.unreadCount || prev.newCount || 0) : 0;
    const nextUnread = prevUnread + newMatchesCount;
    const prevTotal = Number(prev.newCount || 0);
    const nextTotal = prev.isRead === false ? prevTotal + newMatchesCount : newMatchesCount;

    const title =
      nextUnread === 1
        ? `1 nouvelle annonce — ${cleanText(label, 80)}`
        : `${nextUnread} nouvelles annonces — ${cleanText(label, 80)}`;
    const sample = sampleTitle ? ` (ex: ${cleanText(sampleTitle, 60)})` : "";
    const message =
      nextUnread === 1
        ? `Une nouvelle annonce correspond à votre alerte « ${cleanText(label, 80)} »${sample}.`
        : `${nextUnread} nouvelles annonces correspondent à votre alerte « ${cleanText(label, 80)} »${sample}.`;

    tx.set(docRef, {
      id: `${userId}_${notifId}`,
      notifId,
      userId,
      type: "ALERT_DIGEST",
      severity: "INFO",
      title,
      message,
      targetType: "ALERT",
      targetId: subscriptionId,
      subscriptionId,
      adId: null,
      newCount: nextTotal,
      unreadCount: nextUnread,
      isRead: false,
      readAt: null,
      status: "DISPATCHED",
      dispatchedAt: new Date(ts).toISOString(),
      createdAt: FieldValue.serverTimestamp(),
      timestamp: ts,
      expireAt: createNotificationExpireAt(ts),
    });
    return nextUnread;
  });

  if (pushEnabled) {
    const pushTitle =
      totalUnread === 1
        ? `1 nouvelle annonce : ${cleanText(label, 60)}`
        : `${totalUnread} nouvelles annonces : ${cleanText(label, 60)}`;
    await sendFcmPushToUser(db, userId, {
      title: pushTitle,
      body: sampleTitle
        ? `Dernière : ${cleanText(sampleTitle, 100)}`
        : "Ouvrez BizBooster pour découvrir les nouveautés.",
      tag: notifId,
      category: "alerts",
      data: {
        notifId: `${userId}_${notifId}`,
        type: "ALERT_DIGEST",
        targetType: "ALERT",
        targetId: subscriptionId,
        subscriptionId,
      },
    });
  }

  return totalUnread;
}

/**
 * Normalisation texte partagée pour le matching précis des alertes de catégories/recherches.
 */
function normalizeMatchText(str: string): string {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`\-_/.,;:!?()[\]{}"«»]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const FR_STOP_WORDS = new Set([
  "de", "du", "des", "la", "le", "les", "un", "une", "a", "au", "aux", "en",
  "et", "ou", "pour", "par", "avec", "sans", "sur", "dans", "che", "d", "l",
]);

function matchesWordToken(haystackTokens: string[], token: string): boolean {
  if (!token) return true;
  for (const word of haystackTokens) {
    if (word === token) return true;
    if (token.length >= 3 && (word === `${token}s` || word === `${token}x` || `${word}s` === token || `${word}x` === token)) {
      return true;
    }
    if (token.length >= 5 && word.startsWith(token)) return true;
  }
  return false;
}

export function sanitizeAlertFilters(raw: unknown): AlertSubscriptionFilters {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const filters: AlertSubscriptionFilters = {};
  if (typeof src.mainCategory === "string" && src.mainCategory.trim() && src.mainCategory !== "ALL") {
    filters.mainCategory = cleanText(src.mainCategory, 40);
  } else {
    filters.mainCategory = "ALL";
  }
  if (typeof src.subCategory === "string" && src.subCategory.trim()) {
    filters.subCategory = cleanText(src.subCategory, 80);
  }
  if (typeof src.transactionType === "string" && src.transactionType.trim() && src.transactionType !== "ALL") {
    filters.transactionType = cleanText(src.transactionType, 40);
  }
  if (typeof src.vehicleBrand === "string" && src.vehicleBrand.trim()) {
    filters.vehicleBrand = cleanText(src.vehicleBrand, 60);
  }
  if (typeof src.vehicleModel === "string" && src.vehicleModel.trim()) {
    filters.vehicleModel = cleanText(src.vehicleModel, 80);
  }
  if (typeof src.province === "string" && src.province.trim()) {
    filters.province = cleanText(src.province, 60);
  }
  if (typeof src.city === "string" && src.city.trim()) {
    filters.city = cleanText(src.city, 60);
  }
  if (typeof src.priceMin === "number" && Number.isFinite(src.priceMin) && src.priceMin >= 0) {
    filters.priceMin = Math.round(src.priceMin);
  } else {
    filters.priceMin = null;
  }
  if (typeof src.priceMax === "number" && Number.isFinite(src.priceMax) && src.priceMax >= 0) {
    filters.priceMax = Math.round(src.priceMax);
  } else {
    filters.priceMax = null;
  }
  if (typeof src.keyword === "string" && src.keyword.trim()) {
    filters.keyword = cleanText(src.keyword, 100);
  }
  filters.verifiedEmployerOnly = src.verifiedEmployerOnly === true;
  return filters;
}

export function matchesAlertSubscription(
  ad: Record<string, any>,
  filters: AlertSubscriptionFilters
): boolean {
  if (!ad || ad.status !== "ACTIVE" || ad.isTest) return false;
  if (filters.mainCategory && filters.mainCategory !== "ALL" && ad.mainCategory !== filters.mainCategory) {
    return false;
  }
  if (filters.verifiedEmployerOnly && !ad.isEmployerVerified) {
    return false;
  }
  if (filters.transactionType && filters.transactionType !== "ALL" && ad.transactionType !== filters.transactionType) {
    return false;
  }
  if (filters.province) {
    const p = normalizeMatchText(String(ad.location?.province || ""));
    if (p !== normalizeMatchText(filters.province)) return false;
  }
  if (filters.city) {
    const c = normalizeMatchText(String(ad.location?.city || ""));
    if (c !== normalizeMatchText(filters.city)) return false;
  }
  if (filters.subCategory) {
    const target = normalizeMatchText(filters.subCategory);
    const candidates = [
      ad.propertyType,
      ad.vehicleData?.category,
      ad.bricCategory,
      ad.domesticJobType,
      ad.tutoringData?.subject,
      ad.necrologieData?.ministry,
      ad.avisRechercheData?.category,
      ad.autresEmploisData?.subCategory,
      ad.autresEmploisData?.profession,
      ad.eventData?.eventType,
    ]
      .filter(Boolean)
      .map((v) => normalizeMatchText(String(v)));
    if (!candidates.some((c) => c === target || c.includes(target))) return false;
  }
  if (filters.vehicleBrand) {
    const targetBrand = normalizeMatchText(filters.vehicleBrand);
    const adBrand = normalizeMatchText(String(ad.vehicleData?.brand || ""));
    if (adBrand !== targetBrand) {
      const titleTokens = normalizeMatchText(`${ad.title || ""} ${ad.description || ""}`).split(" ");
      if (!matchesWordToken(titleTokens, targetBrand)) return false;
    }
  }
  if (filters.vehicleModel) {
    const targetModel = normalizeMatchText(filters.vehicleModel);
    const adModel = normalizeMatchText(String(ad.vehicleData?.model || ""));
    if (!adModel.includes(targetModel)) {
      const titleNorm = normalizeMatchText(`${ad.title || ""} ${ad.description || ""}`);
      if (!titleNorm.includes(targetModel)) return false;
    }
  }
  const price = Number(ad.price) || 0;
  if (typeof filters.priceMin === "number" && price < filters.priceMin) return false;
  if (typeof filters.priceMax === "number" && price > filters.priceMax) return false;
  if (filters.keyword) {
    const qTokens = normalizeMatchText(filters.keyword)
      .split(" ")
      .filter((t) => t && !FR_STOP_WORDS.has(t));
    if (qTokens.length > 0) {
      const haystack = normalizeMatchText([
        ad.title || "",
        ad.description || "",
        ad.propertyType || "",
        ad.vehicleData?.brand || "",
        ad.vehicleData?.model || "",
        ad.vehicleData?.category || "",
        ad.bricCategory || "",
        ad.domesticJobType || "",
        ad.autresEmploisData?.profession || "",
        ad.autresEmploisData?.subCategory || "",
        ad.tutoringData?.subject || "",
        ad.eventData?.eventType || "",
        ad.location?.city || "",
        ad.location?.neighborhood || "",
        ad.contactName || "",
      ].join(" "));
      const hTokens = haystack.split(" ").filter(Boolean);
      if (!qTokens.every((t) => matchesWordToken(hTokens, t))) return false;
    }
  }
  return true;
}

/**
 * Digest horaire : parcourt les nouvelles annonces publiées depuis la dernière exécution
 * et regroupe toutes les correspondances en UNE notification agrégée par alerte.
 */
export async function runHourlyAlertDigests(db: Firestore, nowMs = Date.now()): Promise<{
  checkedAds: number;
  alertsNotified: number;
  totalMatches: number;
}> {
  const stateRef = db.collection("system_counters").doc("alert_digest_state");
  const stateSnap = await stateRef.get();
  const lastRunIso = stateSnap.exists ? String(stateSnap.data()?.lastRunAt || "") : "";
  const nowIso = new Date(nowMs).toISOString();

  if (!lastRunIso) {
    // Premier passage : amorce la borne sans notifier tout l'historique existant
    await stateRef.set({lastRunAt: nowIso, updatedAt: nowIso}, {merge: true});
    return {checkedAds: 0, alertsNotified: 0, totalMatches: 0};
  }

  // Pagination pour ne perdre aucune annonce si >500 annonces publiées en 1h (ANOM-27)
  const newAds: Array<Record<string, any>> = [];
  let lastAdDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  const maxPages = 10;
  for (let page = 0; page < maxPages; page++) {
    let q = db
      .collection("ads")
      .where("status", "==", "ACTIVE")
      .where("publishedAt", ">", lastRunIso)
      .orderBy("publishedAt", "asc")
      .limit(500);
    if (lastAdDoc) q = q.startAfter(lastAdDoc);
    const snap = await q.get();
    if (snap.empty) break;
    snap.docs.forEach((d) => newAds.push({id: d.id, ...(d.data() || {})}));
    lastAdDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < 500) break;
  }

  await stateRef.set({lastRunAt: nowIso, updatedAt: nowIso}, {merge: true});
  if (newAds.length === 0) {
    return {checkedAds: 0, alertsNotified: 0, totalMatches: 0};
  }

  const bannedCache = new Map<string, boolean>();
  const isUserEligible = async (uid: string): Promise<boolean> => {
    if (bannedCache.has(uid)) return !bannedCache.get(uid);
    const uSnap = await db.collection("users").doc(uid).get();
    const ineligible = !uSnap.exists || uSnap.data()?.isBanned === true;
    bannedCache.set(uid, ineligible);
    return !ineligible;
  };

  let alertsNotified = 0;
  let totalMatches = 0;
  let lastSubDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;

  for (let page = 0; page < 20; page++) {
    let sq = db
      .collection("alert_subscriptions")
      .where("isActive", "==", true)
      .limit(500);
    if (lastSubDoc) sq = sq.startAfter(lastSubDoc);
    const subsSnap = await sq.get();
    if (subsSnap.empty) break;

    for (const subDoc of subsSnap.docs) {
      const sub = subDoc.data() || {};
      const userId = String(sub.userId || "");
      if (!userId) continue;
      const filters = sanitizeAlertFilters(sub.filters);
      const matches = newAds.filter(
        (ad) => ad.userId !== userId && matchesAlertSubscription(ad, filters)
      );
      if (matches.length === 0) continue;
      if (!(await isUserEligible(userId))) continue;

      alertsNotified++;
      totalMatches += matches.length;
      await upsertAggregatedAlertNotification(db, {
        userId,
        subscriptionId: subDoc.id,
        label: String(sub.label || "Votre alerte"),
        newMatchesCount: matches.length,
        sampleTitle: String(matches[matches.length - 1].title || ""),
        pushEnabled: sub.pushEnabled === true,
        nowMs,
      });
      await subDoc.ref.set(
        {
          totalMatchedCount: FieldValue.increment(matches.length),
          lastDigestAt: nowIso,
        },
        {merge: true}
      );
    }

    lastSubDoc = subsSnap.docs[subsSnap.docs.length - 1];
    if (subsSnap.size < 500) break;
  }

  return {checkedAds: newAds.length, alertsNotified, totalMatches};
}

export const registerFcmToken = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const token = typeof request.data?.token === "string" ? request.data.token.trim() : "";
  if (token.length < 20 || token.length > 4096) {
    throw new HttpsError("invalid-argument", "Jeton FCM invalide.");
  }
  const db = getFirestore();
  const tokenId = crypto.createHash("sha256").update(token).digest("hex").slice(0, 40);

  const existing = await db.collection("push_tokens").where("userId", "==", uid).get();
  if (existing.size >= MAX_PUSH_TOKENS_PER_USER && !existing.docs.some((d) => d.id === tokenId)) {
    const oldest = existing.docs.sort(
      (a, b) => Number(a.data().updatedAtMs || 0) - Number(b.data().updatedAtMs || 0)
    )[0];
    if (oldest) await oldest.ref.delete();
  }

  const nowMs = Date.now();
  await db.collection("push_tokens").doc(tokenId).set({
    userId: uid,
    token,
    userAgent: cleanText(request.rawRequest?.headers?.["user-agent"], 200),
    updatedAt: new Date(nowMs).toISOString(),
    updatedAtMs: nowMs,
  });

  await db.collection("users").doc(uid).set(
    {
      notificationPreferences: {
        browserPushEnabled: true,
        updatedAt: new Date(nowMs).toISOString(),
      },
    },
    {merge: true}
  );
  return {success: true};
});

export const unregisterFcmToken = onCall(CALLABLE_OPTIONS, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Authentification requise.");
  const db = getFirestore();
  const uid = request.auth.uid;
  const token = typeof request.data?.token === "string" ? request.data.token.trim() : "";
  const allDevices = request.data?.allDevices === true;
  const disablePref = request.data?.disablePreference !== false;

  // ANOM-06 : Ne supprimer tous les appareils que si explicitement demandé (allDevices: true).
  if (token) {
    const tokenId = crypto.createHash("sha256").update(token).digest("hex").slice(0, 40);
    const snap = await db.collection("push_tokens").doc(tokenId).get();
    if (snap.exists && snap.data()?.userId === uid) {
      await snap.ref.delete();
    }
  } else if (allDevices) {
    const snap = await db.collection("push_tokens").where("userId", "==", uid).get();
    const batch = db.batch();
    snap.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  if (disablePref) {
    await db.collection("users").doc(uid).set(
      {
        notificationPreferences: {
          browserPushEnabled: false,
          updatedAt: new Date().toISOString(),
        },
      },
      {merge: true}
    );
  }
  return {success: true};
});

export const upsertAlertSubscription = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const db = getFirestore();
  const data = (request.data || {}) as Record<string, unknown>;
  const existingId = typeof data.id === "string" && data.id.trim() ? data.id.trim() : "";
  const label = cleanText(data.label, 120);
  if (label.length < 2) {
    throw new HttpsError("invalid-argument", "Veuillez donner un nom à votre alerte (min. 2 caractères).");
  }
  const filters = sanitizeAlertFilters(data.filters);
  const hasCriterion =
    (filters.mainCategory && filters.mainCategory !== "ALL") ||
    Boolean(filters.subCategory) ||
    Boolean(filters.vehicleBrand) ||
    Boolean(filters.vehicleModel) ||
    Boolean(filters.province) ||
    Boolean(filters.city) ||
    Boolean(filters.keyword) ||
    filters.verifiedEmployerOnly === true ||
    typeof filters.priceMin === "number" ||
    typeof filters.priceMax === "number";
  if (!hasCriterion) {
    throw new HttpsError("invalid-argument", "Sélectionnez au moins un critère de filtre ou mot-clé.");
  }

  const nowIso = new Date().toISOString();
  if (existingId) {
    const docRef = db.collection("alert_subscriptions").doc(existingId);
    const snap = await docRef.get();
    if (!snap.exists || snap.data()?.userId !== uid) {
      throw new HttpsError("permission-denied", "Alerte introuvable ou non autorisée.");
    }
    await docRef.set(
      {
        label,
        filters,
        isActive: data.isActive !== false,
        pushEnabled: data.pushEnabled === true,
        updatedAt: nowIso,
      },
      {merge: true}
    );
    return {id: existingId, success: true};
  }

  const currentSnap = await db.collection("alert_subscriptions").where("userId", "==", uid).get();
  if (currentSnap.size >= MAX_ALERT_SUBSCRIPTIONS_PER_USER) {
    throw new HttpsError(
      "resource-exhausted",
      `Vous avez atteint la limite de ${MAX_ALERT_SUBSCRIPTIONS_PER_USER} alertes actives.`
    );
  }

  const newRef = db.collection("alert_subscriptions").doc();
  await newRef.set({
    id: newRef.id,
    userId: uid,
    label,
    filters,
    isActive: data.isActive !== false,
    pushEnabled: data.pushEnabled === true,
    totalMatchedCount: 0,
    lastDigestAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  return {id: newRef.id, success: true};
});

export const deleteAlertSubscription = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const id = typeof request.data?.id === "string" ? request.data.id.trim() : "";
  if (!id) throw new HttpsError("invalid-argument", "Identifiant d'alerte requis.");
  const db = getFirestore();
  const docRef = db.collection("alert_subscriptions").doc(id);
  const snap = await docRef.get();
  if (!snap.exists || snap.data()?.userId !== uid) {
    throw new HttpsError("permission-denied", "Alerte introuvable ou non autorisée.");
  }
  await docRef.delete();
  return {success: true};
});

export const markAllNotificationsRead = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const db = getFirestore();
  const nowIso = new Date().toISOString();
  let updated = 0;

  // ANOM-09 : Boucle par lots de 400 pour traiter l'intégralité des non lues
  for (let page = 0; page < 25; page++) {
    const snap = await db
      .collection("user_notifications")
      .where("userId", "==", uid)
      .where("isRead", "==", false)
      .limit(400)
      .get();
    if (snap.empty) break;

    const batch = db.batch();
    snap.forEach((docSnap) => {
      batch.update(docSnap.ref, {isRead: true, readAt: nowIso});
    });
    await batch.commit();
    updated += snap.size;
    if (snap.size < 400) break;
  }
  return {updated};
});
