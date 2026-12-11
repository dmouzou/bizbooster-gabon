import {setGlobalOptions} from "firebase-functions/v2";
import {onSchedule} from "firebase-functions/v2/scheduler";
import {
  onDocumentCreated,
  onDocumentUpdated,
  onDocumentWritten,
  onDocumentDeleted,
} from "firebase-functions/v2/firestore";
import {onCall, onRequest, HttpsError} from "firebase-functions/v2/https";
import {defineSecret} from "firebase-functions/params";
import {
  getFirestore,
  AggregateField,
  FieldValue,
} from "firebase-admin/firestore";
import {getAuth, UserRecord} from "firebase-admin/auth";
import {initializeApp} from "firebase-admin/app";
import * as crypto from "crypto";
import {isAdVipCornerEligible} from "./vipCorner";
import {isExplicitTestAd} from "./testAds";
import {syncAdViewCounters} from "./syncViewCounters";
import {
  extractOwnedStoragePath,
  deleteOwnedStorageFiles,
} from "./storageHelpers";
import {
  calculateServerPrice,
  quoteOrder,
  PricingError,
  PriceContext,
  Quote,
  PRICING_DURATIONS,
  SUBSCRIPTION_QUOTAS,
  MAX_VALIDITY_DAYS,
} from "./pricing";
import {assertSuperAdmin, MOOV_PREFIXES, AIRTEL_PREFIXES} from "./adminAuth";

export const SIMULTANEOUS_AD_LIMITS: Record<string, number> = {
  STANDARD: 3,
  PRO: 4,
  ELITE: 7,
  BUSINESS: 10,
  VIP: 10,
};

export const MOOV_PAYMENT_ENABLED = false;

export const FUNCTION_REGION = process.env.FUNCTION_REGION || "us-central1";

setGlobalOptions({
  region: FUNCTION_REGION,
  maxInstances: 10,
  memory: "256MiB",
  timeoutSeconds: 60,
});

initializeApp();

/**
 * Normalise un numéro de téléphone gabonais (+241).
 *
 * @param {string} input - Le numéro de téléphone saisi.
 * @return {{e164: string, rawDigits: string}} Format E.164 et chiffres bruts.
 */
function normalizeGabonPhone(input: string): {
  e164: string;
  rawDigits: string;
} {
  const digits = (input || "").replace(/\D/g, "");
  let clean = digits;
  if (clean.startsWith("00241")) {
    clean = clean.slice(5);
  } else if (clean.startsWith("241")) {
    clean = clean.slice(3);
  }
  if (clean.length === 9 && clean.startsWith("0")) {
    clean = clean.slice(1);
  }
  return {
    e164: `+241${clean}`,
    rawDigits: clean,
  };
}

/**
 * Normalise un numéro international pour les 7 pays supportés.
 *
 * @param {string} input - Le numéro saisi.
 * @return {{e164: string, rawDigits: string}} Format E.164 et chiffres bruts.
 */
function normalizeInternationalPhone(input: string): {
  e164: string;
  rawDigits: string;
} {
  const str = input || "";
  const digits = str.replace(/\D/g, "");

  if (str.startsWith("+237") || digits.startsWith("00237")) {
    const clean = digits.startsWith("00237") ?
      digits.slice(5) : digits.slice(3);
    return {e164: `+237${clean}`, rawDigits: clean};
  }
  if (str.startsWith("+221") || digits.startsWith("00221")) {
    const clean = digits.startsWith("00221") ?
      digits.slice(5) : digits.slice(3);
    return {e164: `+221${clean}`, rawDigits: clean};
  }
  if (str.startsWith("+223") || digits.startsWith("00223")) {
    const clean = digits.startsWith("00223") ?
      digits.slice(5) : digits.slice(3);
    return {e164: `+223${clean}`, rawDigits: clean};
  }
  if (str.startsWith("+228") || digits.startsWith("00228")) {
    const clean = digits.startsWith("00228") ?
      digits.slice(5) : digits.slice(3);
    return {e164: `+228${clean}`, rawDigits: clean};
  }
  if (str.startsWith("+233") || digits.startsWith("00233")) {
    const clean = digits.startsWith("00233") ?
      digits.slice(5) : digits.slice(3);
    return {e164: `+233${clean}`, rawDigits: clean};
  }
  if (
    str.startsWith("+91") ||
    digits.startsWith("0091") ||
    (digits.startsWith("91") && digits.length > 10)
  ) {
    let clean = digits;
    if (clean.startsWith("0091")) {
      clean = clean.slice(4);
    } else if (clean.startsWith("91") && clean.length > 10) {
      clean = clean.slice(2);
    }
    if (clean.length === 11 && clean.startsWith("0")) {
      clean = clean.slice(1);
    }
    return {e164: `+91${clean}`, rawDigits: clean};
  }
  return normalizeGabonPhone(input);
}

/**
 * Résout l'utilisateur Firebase Auth correspondant à un compte (Section 0.5).
 *
 * @param {string} docId - ID du document utilisateur dans Firestore.
 * @param {string} rawDigits - Chiffres du numéro pour l'e-mail synthétique.
 * @param {string} e164 - Numéro normalisé au format E.164.
 * @return {Promise<UserRecord>} L'utilisateur Auth résolu.
 */
export async function resolveAuthUser(
  docId: string,
  rawDigits: string,
  e164: string
): Promise<UserRecord> {
  const authAdmin = getAuth();
  if (docId) {
    try {
      return await authAdmin.getUser(docId);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code !== "auth/user-not-found") {
        throw err;
      }
    }
  }
  if (rawDigits) {
    try {
      return await authAdmin.getUserByEmail(`${rawDigits}@bizbooster.ga`);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code !== "auth/user-not-found") {
        throw err;
      }
    }
  }
  if (e164) {
    try {
      return await authAdmin.getUserByPhoneNumber(e164);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code !== "auth/user-not-found") {
        throw err;
      }
    }
  }
  throw new HttpsError(
    "not-found",
    "Utilisateur Firebase Auth introuvable pour ce compte."
  );
}

// Statuts d'annonces standardisés et partagés (Lot 2 - Correction 2 & B6)
export const AD_STATUSES = [
  "ACTIVE",
  "EXPIRED",
  "PENDING_PAYMENT",
  "PENDING_REVIEW",
  "REJECTED",
  "SUSPENDED",
] as const;
export type AdStatus = (typeof AD_STATUSES)[number];

export const EXTENDABLE_AD_STATUSES = ["ACTIVE", "EXPIRED"] as const;
export type ExtendableAdStatus = (typeof EXTENDABLE_AD_STATUSES)[number];

export {SUBSCRIPTION_QUOTAS};

// S1: Numéros de test Firebase Auth supprimés (fournisseur téléphone désactivé en faveur de Twilio Verify)
export const FIREBASE_TEST_PHONE_NUMBERS: string[] = [];

/**
 * 2. Expiration automatique des annonces et gestion des dépassements de
 * quota (Phase 7) :
 * - Expire les annonces actives dont la date de validité est passée.
 * - Découpe les écritures en batches de 500 opérations max.
 * - Ignore les partenaires avec isExempt ou exemptFromPaymentAndKyc lors
 *   des rétrogradations et suspensions.
 * - Rétrograde les abonnements expirés (PRO/ELITE/BUSINESS vers STANDARD).
 * - Suspend automatiquement les annonces excédentaires au-delà du plafond
 *   simultané Standard (3 annonces, 0 annonce gratuite).
 */
export const expireAds = onSchedule("every 60 minutes", async () => {
  const db = getFirestore();
  const now = new Date().toISOString();
  const CHUNK_SIZE = 500;

  // Étape A: Expirer les annonces dont expiresAt <= now (B9: isolée en try/catch)
  try {
    const expiredAdsSnap = await db
      .collection("ads")
      .where("status", "==", "ACTIVE")
      .where("expiresAt", "<=", now)
      .get();

    const expiredDocs = expiredAdsSnap.docs;
    for (let i = 0; i < expiredDocs.length; i += CHUNK_SIZE) {
      const chunk = expiredDocs.slice(i, i + CHUNK_SIZE);
      const batch = db.batch();
      chunk.forEach((doc) =>
        batch.update(doc.ref, {status: "EXPIRED", updatedAt: now})
      );
      await batch.commit();
    }
  } catch (errA) {
    console.error("[expireAds] Erreur étape A (expiration annonces):", errA);
  }

  // Étape A2: Terminer les boosts échus (B9: isolée en try/catch)
  try {
    const expiredBoostsSnap = await db
      .collection("ads")
      .where("isFeatured", "==", true)
      .where("featuredUntil", "<=", now)
      .get();

    for (let i = 0; i < expiredBoostsSnap.docs.length; i += CHUNK_SIZE) {
      const chunk = expiredBoostsSnap.docs.slice(i, i + CHUNK_SIZE);
      const boostBatch = db.batch();
      chunk.forEach((d) => {
        boostBatch.update(d.ref, {isFeatured: false, updatedAt: now});
      });
      await boostBatch.commit();
    }
  } catch (errA2) {
    console.error("[expireAds] Erreur étape A2 (expiration boosts):", errA2);
  }

  // Étape B: Détecter les utilisateurs dont l'abonnement mensuel a expiré (B9: isolée en try/catch)
  try {
    const expiredUsersSnap = await db
      .collection("users")
      .where("subscriptionTier", "in", ["PRO", "ELITE", "BUSINESS"])
      .where("subscriptionExpiresAt", "<=", now)
      .get();

    for (const userDoc of expiredUsersSnap.docs) {
      const userData = userDoc.data() || {};

      // Ignore les partenaires exemptés lors des rétrogradations et suspensions (Phase 7)
      if (userData.isExempt || userData.exemptFromPaymentAndKyc) {
        continue;
      }

      const userId = userDoc.id;

      // Quota Standard partagé (0 annonce gratuite pour Standard)
      const standardQuota = SUBSCRIPTION_QUOTAS.STANDARD ?? 0;
      const activeAdsSnap = await db
        .collection("ads")
        .where("userId", "==", userId)
        .where("status", "==", "ACTIVE")
        .get();

      // B23: Ne suspendre QUE les annonces issues du quota/forfait (paidAmount === 0 ou absent)
      // Les annonces payées à l'unité (paidAmount > 0) ne doivent JAMAIS être suspendues pour fin de forfait
      const quotaEligibleAds = activeAdsSnap.docs.filter((d) => {
        const paid = Number(d.data().paidAmount || 0);
        return paid === 0;
      });

      if (quotaEligibleAds.length > standardQuota) {
        const sortedDocs = [...quotaEligibleAds].sort((a, b) => {
          const tA = new Date(
            a.data().createdAt || a.data().publishedAt || 0
          ).getTime();
          const tB = new Date(
            b.data().createdAt || b.data().publishedAt || 0
          ).getTime();
          return tA - tB;
        });

        const excessDocs = sortedDocs.slice(standardQuota);
        for (let i = 0; i < excessDocs.length; i += CHUNK_SIZE) {
          const chunk = excessDocs.slice(i, i + CHUNK_SIZE);
          const quotaBatch = db.batch();
          chunk.forEach((doc) => {
            quotaBatch.update(doc.ref, {
              status: "SUSPENDED",
              suspensionReason: "FORFAIT_EXPIRE_QUOTA",
              suspendedAt: now,
              updatedAt: now,
            });
          });
          await quotaBatch.commit();
        }
      }

      // B9: Rétrograder en STANDARD APRÈS la suspension des annonces en excès
      await userDoc.ref.update({
        subscriptionTier: "STANDARD",
        subscriptionExpiredAt: now,
        updatedAt: now,
      });

      // Mettre à jour ownerTier sur les annonces restantes de l'utilisateur rétrogradé
      const userRemainingAdsSnap = await db
        .collection("ads")
        .where("userId", "==", userId)
        .where("status", "in", ["ACTIVE", "PENDING_REVIEW"])
        .get();
      for (let i = 0; i < userRemainingAdsSnap.docs.length; i += CHUNK_SIZE) {
        const chunk = userRemainingAdsSnap.docs.slice(i, i + CHUNK_SIZE);
        const tierBatch = db.batch();
        chunk.forEach((d) => {
          tierBatch.update(d.ref, {
            ownerTier: "STANDARD",
            isOwnerVip: false,
            updatedAt: now,
          });
        });
        await tierBatch.commit();
      }
    }
  } catch (errB) {
    console.error("[expireAds] Erreur étape B (expiration abonnements):", errB);
  }
});

/**
 * 3. Mise à jour des compteurs de l'Observatoire (system_counters)
 * Optimisé Phase 7 :
 * - Ignore les écritures limitées à l'incrément de vues ou signalements.
 * - Utilise des requêtes d'agrégation count() et sum() natives O(1).
 */
export const updateCounters = onDocumentWritten(
  "ads/{adId}",
  async (event) => {
    const before = event.data?.before;
    const after = event.data?.after;

    const beforeData = before?.data() || {};
    const afterData = after?.data() || {};

    const beforeStatus = beforeData.status;
    const afterStatus = afterData.status;
    const beforePrice = beforeData.price;
    const afterPrice = afterData.price;

    // B27: Seules les modifications affectant le catalogue actif déclenchent les agrégations
    const statusChangedToOrFromActive =
      (beforeStatus === "ACTIVE" && afterStatus !== "ACTIVE") ||
      (beforeStatus !== "ACTIVE" && afterStatus === "ACTIVE");
    const activePriceChanged =
      (afterStatus === "ACTIVE" || beforeStatus === "ACTIVE") &&
      beforePrice !== afterPrice;

    if (!statusChangedToOrFromActive && !activePriceChanged) {
      return;
    }

    const db = getFirestore();
    const activeQuery = db.collection("ads").where("status", "==", "ACTIVE");

    const countSnap = await activeQuery.count().get();
    const totalActiveAds = countSnap.data().count;

    const aggregateSnap = await activeQuery
      .aggregate({
        totalValue: AggregateField.sum("price"),
      })
      .get();
    const totalCatalogValue = aggregateSnap.data().totalValue || 0;

    await db.doc("system_counters/global").set(
      {
        totalActiveAds,
        totalCatalogValueFCFA: totalCatalogValue,
        updatedAt: new Date().toISOString(),
      },
      {merge: true}
    );
  });

interface SingPayTransactionData {
  id?: string;
  _id?: string;
  reference?: string;
  status?: string;
  result?: string;
  amount?: string | number;
  client_msisdn?: string;
}

interface SingPayResponsePayload {
  transaction?: SingPayTransactionData;
  status?: {
    code?: string;
    message?: string;
    success?: boolean;
    result_code?: string;
  };
  message?: string;
}

// Phase 6: Définition des secrets SingPay via Secret Manager (defineSecret)
const singpayClientId = defineSecret("SINGPAY_CLIENT_ID");
const singpayClientSecret = defineSecret("SINGPAY_CLIENT_SECRET");
const singpayWalletId = defineSecret("SINGPAY_WALLET_ID");
const singpayWebhookSecret = defineSecret("SINGPAY_WEBHOOK_SECRET");
const singpayDisbursementId = defineSecret("SINGPAY_DISBURSEMENT_ID");

// Table des préfixes d'opérateurs stricte et authentification admin (Phase 6)
export { MOOV_PREFIXES, AIRTEL_PREFIXES, assertSuperAdmin };

// Catalogue des produits et tarification officielle côté serveur (Phase 6)
export const SERVER_PRODUCTS: Record<string, number> = {
  SUB_PRO: 29000,
  PRO: 29000,
  SUB_ELITE: 59000,
  ELITE: 59000,
  SUB_BUSINESS: 99000,
  BUSINESS: 99000,
  BOOST_SINGLE: 5000,
  SINGLE: 5000,
  BOOST_5: 15000,
  BOOST_10: 25000,
};

export interface SingPayConfigData {
  clientId: string;
  clientSecret: string;
  walletId: string;
  webhookSecret: string;
  disbursementId: string;
  isLive: boolean;
  version?: number;
  updatedAt?: string;
  updatedBy?: string;
}

let cachedSingPayConfig: SingPayConfigData | null = null;
let cachedConfigExpiry = 0;

export function clearSingPayConfigCache() {
  cachedSingPayConfig = null;
  cachedConfigExpiry = 0;
}

/**
 * Récupère la configuration SingPay :
 * 1. Document Firestore private_config/singpay (source de vérité)
 * 2. Repli sur Secret Manager / process.env si non configuré
 * 3. Cache mémoire de 60 secondes
 * 4. Aucun repli webhookSecret = clientSecret
 */
export async function getSingPayConfig(): Promise<SingPayConfigData> {
  const now = Date.now();
  if (cachedSingPayConfig && cachedConfigExpiry > now) {
    return cachedSingPayConfig;
  }

  const db = getFirestore();
  let firestoreDoc: Record<string, unknown> | null = null;
  try {
    const snap = await db.collection("private_config").doc("singpay").get();
    if (snap.exists) {
      firestoreDoc = snap.data() || null;
    }
  } catch (err) {
    console.warn("getSingPayConfig: Erreur lecture private_config/singpay:", err);
  }

  let secClientId = "";
  let secClientSecret = "";
  let secWalletId = "";
  let secWebhookSecret = "";
  let secDisbursementId = "";

  try {
    secClientId = singpayClientId.value() || process.env.SINGPAY_CLIENT_ID || "";
  } catch {
    secClientId = process.env.SINGPAY_CLIENT_ID || "";
  }
  try {
    secClientSecret = singpayClientSecret.value() || process.env.SINGPAY_CLIENT_SECRET || "";
  } catch {
    secClientSecret = process.env.SINGPAY_CLIENT_SECRET || "";
  }
  try {
    secWalletId = singpayWalletId.value() || process.env.SINGPAY_WALLET_ID || "";
  } catch {
    secWalletId = process.env.SINGPAY_WALLET_ID || "";
  }
  try {
    secWebhookSecret = singpayWebhookSecret.value() || process.env.SINGPAY_WEBHOOK_SECRET || "";
  } catch {
    secWebhookSecret = process.env.SINGPAY_WEBHOOK_SECRET || "";
  }
  try {
    secDisbursementId = singpayDisbursementId.value() || process.env.SINGPAY_DISBURSEMENT_ID || "";
  } catch {
    secDisbursementId = process.env.SINGPAY_DISBURSEMENT_ID || "";
  }

  const clientId = (firestoreDoc?.clientId as string) || secClientId;
  const clientSecret = (firestoreDoc?.clientSecret as string) || secClientSecret;
  const walletId = (firestoreDoc?.walletId as string) || secWalletId;
  const webhookSecret = (firestoreDoc?.webhookSecret as string) || secWebhookSecret;
  const disbursementId = (firestoreDoc?.disbursementId as string) || secDisbursementId;
  // B30: Échouer fermé si la configuration n'est pas explicite
  const isLive = firestoreDoc?.isLive !== undefined ? Boolean(firestoreDoc.isLive) : false;
  const version = typeof firestoreDoc?.version === "number" ? firestoreDoc.version : 1;
  const updatedAt = (firestoreDoc?.updatedAt as string) || undefined;
  const updatedBy = (firestoreDoc?.updatedBy as string) || undefined;

  cachedSingPayConfig = {
    clientId,
    clientSecret,
    walletId,
    webhookSecret,
    disbursementId,
    isLive,
    version,
    updatedAt,
    updatedBy,
  };
  cachedConfigExpiry = now + 60000;

  return cachedSingPayConfig;
}

export function maskNumber(val?: string): string {
  if (!val) return "";
  const digits = val.replace(/\D/g, "");
  if (digits.length <= 4) return "••••";
  return `+241 •• •• ${digits.slice(-4)}`;
}

export function validateNoControlOrWhitespace(value: string, fieldName: string) {
  if (/\s/.test(value)) {
    throw new HttpsError(
      "invalid-argument",
      `Le champ ${fieldName} ne doit pas contenir d'espaces internes.`
    );
  }
  if (/[\x00-\x1F\x7F]/.test(value)) {
    throw new HttpsError(
      "invalid-argument",
      `Le champ ${fieldName} contient des caractères de contrôle non autorisés.`
    );
  }
}

export function maskIdentifier(val?: string): string {
  if (!val) return "";
  if (val.length <= 4) return "••••";
  return `••••••••${val.slice(-4)}`;
}

export function validateDisbursementId(raw: string): string {
  const trimmed = String(raw || "").trim();
  validateNoControlOrWhitespace(trimmed, "Disbursement ID");
  if (!trimmed) {
    throw new HttpsError(
      "invalid-argument",
      "Le champ Disbursement ID ne peut pas être vide."
    );
  }
  if (trimmed.length > 128) {
    throw new HttpsError("invalid-argument", "Disbursement ID trop long (max 128).");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    throw new HttpsError(
      "invalid-argument",
      "Disbursement ID doit être un identifiant alphanumérique valide."
    );
  }
  return trimmed;
}

export function formatSingPayClientMsisdn(rawDigits: string): string {
  return `0${rawDigits}`;
}

export function buildSingPayPaymentPayload(params: {
  amount: number;
  reference: string;
  rawDigits: string;
  walletId: string;
  disbursementId: string;
}) {
  return {
    amount: params.amount,
    reference: params.reference,
    client_msisdn: formatSingPayClientMsisdn(params.rawDigits),
    portefeuille: params.walletId,
    disbursement: params.disbursementId,
    isTransfer: false,
  };
}

/**
 * Renvoie la configuration de la passerelle au Super Admin (masquage strict des secrets).
 */
export const getGatewayConfig = onCall(
  {
    cors: true,
    secrets: [
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayWebhookSecret,
      singpayDisbursementId,
    ],
  },
  async (request) => {
    await assertSuperAdmin(request);
    const cfg = await getSingPayConfig();

    const maskedClientId = cfg.clientId
      ? (cfg.clientId.length > 4 ? `••••••••••••${cfg.clientId.slice(-4)}` : "••••")
      : "";
    const maskedDisbursementId = maskIdentifier(cfg.disbursementId);

    const projectId = process.env.GCLOUD_PROJECT || "bizbooster-gabon";
    const webhookUrl = `https://us-central1-${projectId}.cloudfunctions.net/singpayWebhook`;

    return {
      clientId: maskedClientId,
      hasClientSecret: Boolean(cfg.clientSecret),
      hasWebhookSecret: Boolean(cfg.webhookSecret),
      walletId: cfg.walletId,
      disbursementId: maskedDisbursementId,
      hasDisbursementId: Boolean(cfg.disbursementId),
      isLive: cfg.isLive,
      updatedAt: cfg.updatedAt || null,
      updatedBy: cfg.updatedBy || null,
      version: cfg.version || 1,
      webhookUrl,
    };
  }
);

/**
 * Enregistre les clés et le portefeuille de reversement configurés par le Super Admin.
 */
export const saveGatewayConfig = onCall(
  {
    cors: true,
    secrets: [
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayWebhookSecret,
      singpayDisbursementId,
    ],
  },
  async (request) => {
    const uid = await assertSuperAdmin(request);

    // Reconnexion récente exigée (max 10 minutes)
    const authTime = Number(request.auth?.token?.auth_time || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (authTime > 0 && (nowSec - authTime > 600)) {
      throw new HttpsError(
        "failed-precondition",
        "reauth-required"
      );
    }

    const data = (request.data || {}) as {
      clientId?: string;
      clientSecret?: string;
      walletId?: string;
      disbursementId?: string;
      isLive?: boolean;
      rotateWebhookSecret?: boolean;
    };

    const db = getFirestore();

    // Limite de débit : 10 enregistrements par heure (P11 : toujours autoriser l'arrêt d'urgence isLive=false)
    const isKillSwitchOnly = data.isLive === false;
    if (!isKillSwitchOnly) {
      const oneHourAgo = new Date(Date.now() - 3600000).toISOString();
      const recentAudits = await db
        .collection("gateway_audit")
        .where("at", ">=", oneHourAgo)
        .get();
      if (recentAudits.size >= 10) {
        throw new HttpsError(
          "resource-exhausted",
          "Limite de 10 enregistrements par heure atteinte pour la passerelle."
        );
      }
    }

    const projectId = process.env.GCLOUD_PROJECT || "bizbooster-gabon";
    const webhookBaseUrl = `https://us-central1-${projectId}.cloudfunctions.net/singpayWebhook`;
    let generatedWebhookUrl: string | null = null;
    let newWebhookSecret: string | null = null;

    if (data.rotateWebhookSecret === true) {
      newWebhookSecret = crypto.randomBytes(32).toString("hex");
      generatedWebhookUrl = `${webhookBaseUrl}?secret=${newWebhookSecret}`;
    }

    if (data.clientId !== undefined && data.clientId !== "") {
      validateNoControlOrWhitespace(data.clientId, "Client ID");
      if (data.clientId.length > 256) {
        throw new HttpsError("invalid-argument", "Client ID trop long (max 256).");
      }
    }
    if (data.clientSecret !== undefined && data.clientSecret !== "") {
      validateNoControlOrWhitespace(data.clientSecret, "Client Secret");
      if (data.clientSecret.length > 256) {
        throw new HttpsError("invalid-argument", "Client Secret trop long (max 256).");
      }
    }
    if (data.walletId !== undefined && data.walletId !== "") {
      validateNoControlOrWhitespace(data.walletId, "Wallet ID");
      if (data.walletId.length > 128) {
        throw new HttpsError("invalid-argument", "Wallet ID trop long (max 128).");
      }
    }

    let normalizedDisbursementId: string | undefined;
    if (data.disbursementId !== undefined && data.disbursementId !== "") {
      normalizedDisbursementId = validateDisbursementId(data.disbursementId);
    }

    const configRef = db.collection("private_config").doc("singpay");
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(configRef);
      const current = snap.exists ? (snap.data() as SingPayConfigData) : ({} as Partial<SingPayConfigData>);
      const version = ((current.version as number) || 0) + 1;

      const changedFields: string[] = [];
      const updates: Record<string, unknown> = {
        version,
        updatedAt: nowIso,
        updatedBy: uid,
      };

      if (data.clientId !== undefined && data.clientId !== "") {
        updates.clientId = data.clientId;
        changedFields.push("clientId");
      }
      if (data.clientSecret !== undefined && data.clientSecret !== "") {
        updates.clientSecret = data.clientSecret;
        changedFields.push("clientSecret");
      }
      if (data.walletId !== undefined && data.walletId !== "") {
        updates.walletId = data.walletId;
        changedFields.push("walletId");
      }
      if (data.isLive !== undefined) {
        updates.isLive = Boolean(data.isLive);
        changedFields.push("isLive");
      }
      if (newWebhookSecret) {
        updates.webhookSecret = newWebhookSecret;
        changedFields.push("webhookSecret");
      }

      let disbursementChanged = false;
      const oldDisbursementMasked = maskIdentifier(current.disbursementId);
      let newDisbursementMasked = oldDisbursementMasked;
      if (normalizedDisbursementId !== undefined) {
        updates.disbursementId = normalizedDisbursementId;
        changedFields.push("disbursementId");
        disbursementChanged = true;
        newDisbursementMasked = maskIdentifier(normalizedDisbursementId);
      }

      tx.set(configRef, updates, {merge: true});

      // Ligne d'audit (sans aucune valeur secrète)
      const auditRef = db.collection("gateway_audit").doc();
      tx.set(auditRef, {
        at: nowIso,
        uid,
        changedFields,
        disbursementChanged,
        oldDisbursementMasked,
        newDisbursementMasked,
        version,
      });

      return {
        success: true,
        version,
        changedFields,
        webhookUrl: generatedWebhookUrl,
      };
    });

    clearSingPayConfigCache();
    return result;
  }
);

/**
 * Migration ponctuelle depuis settings/payment_gateway vers private_config/singpay.
 */
export const migrateGatewayConfig = onCall(
  {cors: true},
  async (request) => {
    const uid = await assertSuperAdmin(request);
    const db = getFirestore();
    const oldRef = db.collection("settings").doc("payment_gateway");
    const oldSnap = await oldRef.get();
    if (!oldSnap.exists) {
      return {migrated: false, message: "Aucune ancienne configuration à migrer."};
    }

    const data = oldSnap.data() || {};
    const newDoc: Record<string, unknown> = {
      clientId: data.singpayClientId || data.clientId || "",
      clientSecret: data.singpayClientSecret || data.clientSecret || "",
      walletId: data.singpayWalletId || data.walletId || "",
      webhookSecret: data.singpayWebhookSecret || data.webhookSecret || "",
      disbursementId: data.singpayDisbursementId || data.disbursementId || "",
      isLive: data.isLive === true,
      version: 1,
      updatedAt: new Date().toISOString(),
      updatedBy: uid,
    };

    await db.collection("private_config").doc("singpay").set(newDoc, {merge: true});
    await oldRef.delete();
    clearSingPayConfigCache();
    return {migrated: true, version: 1};
  }
);

export {calculateServerPrice};


export interface PaymentOutcome {
  status: "INITIATING" | "PENDING" | "SUCCESS" | "FAILED" | "EXPIRED" | "NEEDS_REVIEW";
  singpayStatus?: string;
  singpayResult?: string | null;
  errorReason?: string;
  amountReceived?: number;
}

export const PAYMENT_STATUS_RANKS: Record<string, number> = {
  INITIATING: 0,
  PENDING: 1,
  EXPIRED: 2,
  FAILED: 3,
  NEEDS_REVIEW: 3,
  SUCCESS: 4,
};

/**
 * Traitement unique et atomique de transition d'état et attribution des avantages (Phase 4.1).
 * Toute attribution passe EXCLUSIVEMENT par cette fonction.
 */
export async function settlePayment(
  paymentRefOrId: string,
  rawOutcome: PaymentOutcome
): Promise<{ success: boolean; status: string; attributed: boolean }> {
  const db = getFirestore();
  const paymentDocRef = db.collection("payments").doc(paymentRefOrId);

  return await db.runTransaction(async (tx) => {
    // 1. LECTURES D'ABORD (Règle Firestore transactionnelle : toutes les lectures avant écritures)
    const paymentSnap = await tx.get(paymentDocRef);
    if (!paymentSnap.exists) {
      console.warn(`settlePayment: Paiement ${paymentRefOrId} introuvable.`);
      return { success: false, status: "NOT_FOUND", attributed: false };
    }

    const payment = paymentSnap.data() || {};
    const currentStatus = String(payment.status || "INITIATING").toUpperCase();
    const outcome = { ...rawOutcome };

    // 4.3 Contrôle strict du montant reçu (Correction 3 : absent ou différent => NEEDS_REVIEW)
    if (outcome.status === "SUCCESS") {
      if (
        outcome.amountReceived === undefined ||
        outcome.amountReceived === null ||
        Number(outcome.amountReceived) !== Number(payment.amount)
      ) {
        console.warn(
          `settlePayment: Montant altéré ou absent pour ${paymentRefOrId}: attendu ${payment.amount}, reçu ${outcome.amountReceived}`
        );
        outcome.status = "NEEDS_REVIEW";
        outcome.errorReason = outcome.amountReceived === undefined
          ? `Montant non retourné par SingPay (attendu ${payment.amount} FCFA)`
          : `Incohérence montant: attendu ${payment.amount} FCFA, reçu ${outcome.amountReceived} FCFA`;
      }
    }

    // Machine d'états
    const currentRank = PAYMENT_STATUS_RANKS[currentStatus] ?? 0;
    const targetRank = PAYMENT_STATUS_RANKS[outcome.status] ?? -1;

    // Règle: aucune baisse de rang sauf EXPIRED ou FAILED vers SUCCESS
    if (currentStatus === "SUCCESS") {
      // Déjà SUCCESS: terminal et immuable
      return { success: true, status: "SUCCESS", attributed: Boolean(payment.attributed) };
    }
    if (currentStatus === "FAILED" && outcome.status !== "SUCCESS") {
      // FAILED ne peut transiter que vers SUCCESS (P1 : confirmation fournisseur tardive)
      return { success: false, status: "FAILED", attributed: false };
    }
    if (currentStatus === "EXPIRED" && outcome.status !== "SUCCESS") {
      // EXPIRED ne peut transiter que vers SUCCESS (paiement mobile différé)
      return { success: false, status: "EXPIRED", attributed: false };
    }
    const isLateSuccess = (currentStatus === "EXPIRED" || currentStatus === "FAILED") && outcome.status === "SUCCESS";
    if (targetRank < currentRank && !isLateSuccess) {
      console.warn(
        `settlePayment: Transition interdite de ${currentStatus} vers ${outcome.status} pour ${paymentRefOrId}.`
      );
      return { success: false, status: currentStatus, attributed: Boolean(payment.attributed) };
    }

    const now = new Date();
    const nowIso = now.toISOString();

    // Si pas SUCCESS, simple transition de statut (FAILED, EXPIRED, NEEDS_REVIEW, PENDING)
    if (outcome.status !== "SUCCESS") {
      const updates: Record<string, unknown> = {
        status: outcome.status,
        updatedAt: nowIso,
      };
      if (outcome.singpayStatus) updates.singpayStatus = outcome.singpayStatus;
      if (outcome.singpayResult !== undefined) updates.singpayResult = outcome.singpayResult;
      if (outcome.errorReason) updates.errorReason = outcome.errorReason;
      if (outcome.amountReceived !== undefined) updates.amountReceived = outcome.amountReceived;

      if (outcome.status === "FAILED") {
        console.error(JSON.stringify({
          severity: "ERROR",
          alert: "PAYMENT_FAILURE",
          paymentRef: paymentRefOrId,
          errorReason: outcome.errorReason,
          singpayStatus: outcome.singpayStatus,
        }));
      } else if (outcome.status === "NEEDS_REVIEW") {
        console.warn(JSON.stringify({
          severity: "WARNING",
          alert: "PAYMENT_NEEDS_REVIEW",
          paymentRef: paymentRefOrId,
          errorReason: outcome.errorReason,
          singpayStatus: outcome.singpayStatus,
        }));
      }

      tx.set(paymentDocRef, updates, { merge: true });
      return { success: true, status: outcome.status, attributed: false };
    }

    // Ici outcome.status === "SUCCESS"
    if (payment.attributed === true) {
      return { success: true, status: "SUCCESS", attributed: true };
    }

    const userId = payment.userId as string;
    if (!userId) {
      console.warn(`settlePayment: Aucun userId sur ${paymentRefOrId}.`);
      tx.set(paymentDocRef, {
        status: "NEEDS_REVIEW",
        errorReason: "Paiement sans userId associé.",
        updatedAt: nowIso,
      }, { merge: true });
      return { success: false, status: "NEEDS_REVIEW", attributed: false };
    }

    // Lire l'utilisateur (LECTURE)
    const userRef = db.collection("users").doc(userId);
    const userSnap = await tx.get(userRef);
    const userData = userSnap.exists ? (userSnap.data() || {}) : {};

    const productId = (payment.productId as string) || "";
    const metadata = (payment.metadata as Record<string, unknown>) || {};
    const adId = typeof metadata.adId === "string" ? metadata.adId.trim() : "";

    // Lire l'annonce si applicable (LECTURE)
    let adRef: FirebaseFirestore.DocumentReference | null = null;
    let adData: Record<string, unknown> | null = null;
    if (adId) {
      adRef = db.collection("ads").doc(adId);
      const adSnap = await tx.get(adRef);
      if (adSnap.exists) {
        adData = adSnap.data() || {};
      }
    }

    // 2. CALCUL DES MODIFICATIONS SELON LES RÈGLES PAR PRODUIT (Tableau page 7)
    const userUpdates: Record<string, unknown> = { updatedAt: nowIso };
    const adUpdates: Record<string, unknown> = { updatedAt: nowIso };
    const paymentUpdates: Record<string, unknown> = {
      status: "SUCCESS",
      attributed: true,
      attributedAt: nowIso,
      updatedAt: nowIso,
    };
    if (outcome.singpayStatus) paymentUpdates.singpayStatus = outcome.singpayStatus;
    if (outcome.singpayResult !== undefined) paymentUpdates.singpayResult = outcome.singpayResult;
    if (outcome.amountReceived !== undefined) paymentUpdates.amountReceived = outcome.amountReceived;

    let hasUserUpdates = false;
    let hasAdUpdates = false;

    // Produit : SUB_PRO / SUB_ELITE / SUB_BUSINESS
    if (
      productId === "SUB_PRO" || productId === "PRO" ||
      productId === "SUB_ELITE" || productId === "ELITE" ||
      productId === "SUB_BUSINESS" || productId === "BUSINESS"
    ) {
      const tier = productId.replace("SUB_", "");
      const boostsToAdd = tier === "BUSINESS" ? 6 : tier === "ELITE" ? 3 : 1;
      const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);
      const newBoosts = Math.min(20, currentBoosts + boostsToAdd);

      userUpdates.subscriptionTier = tier;
      userUpdates.subscriptionStartedAt = nowIso;
      userUpdates.subscriptionExpiresAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
      userUpdates.freeBoostsRemaining = newBoosts;
      userUpdates.freeBoosts = newBoosts;
      userUpdates.consumedFreeAdsCount = 0;
      hasUserUpdates = true;

      // B23 & P18: Réactivation automatique des annonces suspendues pour fin de forfait lors d'un réabonnement
      // P18 : Déduire les annonces déjà actives pour ne pas dépasser le quota autorisé
      try {
        const quota = SUBSCRIPTION_QUOTAS[tier] ?? 10;
        const activeAdsSnap = await db
          .collection("ads")
          .where("userId", "==", userId)
          .where("status", "==", "ACTIVE")
          .get();
        const activeCount = activeAdsSnap.size;
        const availableSlots = Math.max(0, quota - activeCount);

        const suspendedAdsSnap = await db
          .collection("ads")
          .where("userId", "==", userId)
          .where("status", "==", "SUSPENDED")
          .where("suspensionReason", "==", "FORFAIT_EXPIRE_QUOTA")
          .get();

        if (availableSlots > 0 && !suspendedAdsSnap.empty) {
          const toReactivate = suspendedAdsSnap.docs.slice(0, availableSlots);
          for (const doc of toReactivate) {
            const d = doc.data() || {};
            const frozenMs = computeFrozenRemainingMs(d, now.getTime());
            const existingExpMs = parseTimestampMs(d.expiresAt);
            const maxAllowed = now.getTime() + MAX_VALIDITY_DAYS * 24 * 3600 * 1000;
            const reactivateUpdates: Record<string, unknown> = {
              status: "ACTIVE",
              ownerTier: tier,
              suspensionReason: FieldValue.delete(),
              suspendedAt: FieldValue.delete(),
              updatedAt: nowIso,
            };
            if (frozenMs > 0 && existingExpMs < now.getTime() + frozenMs) {
              reactivateUpdates.expiresAt = new Date(
                Math.min(maxAllowed, now.getTime() + frozenMs)
              ).toISOString();
            }
            tx.update(doc.ref, reactivateUpdates);
          }
        }
      } catch (reErr) {
        console.warn("[settlePayment] Réactivation annonces suspendues:", reErr);
      }
    } else if (productId === "BOOST_SINGLE" || productId === "SINGLE") {
      // BOOST_SINGLE : Annonce obligatoire mise en avant +7 jours
      if (adRef && adData && (adData.userId === userId || !adData.userId)) {
        const currentUntil = adData.featuredUntil ? new Date(adData.featuredUntil as string).getTime() : 0;
        const baseUntil = Math.max(currentUntil, now.getTime());
        const newFeaturedUntil = new Date(baseUntil + 7 * 24 * 3600 * 1000).toISOString();

        adUpdates.isFeatured = true;
        adUpdates.featuredAt = (adData.isFeatured && adData.featuredAt) ? adData.featuredAt : nowIso;
        adUpdates.featuredUntil = newFeaturedUntil;
        hasAdUpdates = true;
      }
    } else if (productId === "BOOST_5" || productId === "BOOST_10") {
      const count = productId === "BOOST_5" ? 5 : 10;
      const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);

      if (adRef && adData && (adData.userId === userId || !adData.userId)) {
        // Avec annonce : mise en avant +7 jours et solde +(count - 1)
        const currentUntil = adData.featuredUntil ? new Date(adData.featuredUntil as string).getTime() : 0;
        const baseUntil = Math.max(currentUntil, now.getTime());
        const newFeaturedUntil = new Date(baseUntil + 7 * 24 * 3600 * 1000).toISOString();

        adUpdates.isFeatured = true;
        adUpdates.featuredAt = (adData.isFeatured && adData.featuredAt) ? adData.featuredAt : nowIso;
        adUpdates.featuredUntil = newFeaturedUntil;
        hasAdUpdates = true;

        const newBoosts = Math.min(20, currentBoosts + (count - 1));
        userUpdates.freeBoostsRemaining = newBoosts;
        userUpdates.freeBoosts = newBoosts;
        userUpdates.activeBoosterPack = productId;
        hasUserUpdates = true;
      } else {
        // Sans annonce : solde +count
        const newBoosts = Math.min(20, currentBoosts + count);
        userUpdates.freeBoostsRemaining = newBoosts;
        userUpdates.freeBoosts = newBoosts;
        userUpdates.activeBoosterPack = productId;
        hasUserUpdates = true;
      }
    } else if (productId === "AD_EXTEND") {
      // AD_EXTEND : jours des métadonnées assainies, max 365 jours
      const days = Number(metadata.days || 0);
      const adStatus = String(adData?.status || "").toUpperCase();
      if (adRef && adData && days > 0 && EXTENDABLE_AD_STATUSES.includes(adStatus as any)) {
        const currentExp = adData.expiresAt ? new Date(adData.expiresAt as string).getTime() : now.getTime();
        const baseTime = Math.max(currentExp, now.getTime());
        const maxAllowed = now.getTime() + 365 * 24 * 3600 * 1000;
        const targetTime = Math.min(maxAllowed, baseTime + days * 24 * 3600 * 1000);

        adUpdates.expiresAt = new Date(targetTime).toISOString();
        if (adStatus === "EXPIRED") {
          adUpdates.status = "ACTIVE";
        }
        hasAdUpdates = true;
        paymentUpdates.consumedByAdId = adId || true;
      } else {
        // P17 : Si l'annonce n'est pas éligible à la prolongation, passer en NEEDS_REVIEW
        paymentUpdates.status = "NEEDS_REVIEW";
        paymentUpdates.attributed = false;
        paymentUpdates.errorReason = `Annonce non éligible à la prolongation (statut: ${adStatus || "inconnu"}).`;
      }
    } else if (productId === "AD_REACTIVATE") {
      // AD_REACTIVATE : réactivation d'une annonce en pause suite à expiration d'abonnement
      const adStatus = String(adData?.status || "").toUpperCase();
      const reason = String(adData?.suspensionReason || "");
      if (
        adRef &&
        adData &&
        adStatus === "SUSPENDED" &&
        (!reason || reason === "FORFAIT_EXPIRE_QUOTA")
      ) {
        const frozenMs = computeFrozenRemainingMs(adData, now.getTime());
        const grantedMs = frozenMs > 0 ? frozenMs : 3 * 24 * 3600 * 1000;
        const maxAllowed = now.getTime() + MAX_VALIDITY_DAYS * 24 * 3600 * 1000;
        const newExpiresAt = new Date(
          Math.min(maxAllowed, now.getTime() + grantedMs)
        ).toISOString();

        const prevPaid = Number(adData.paidAmount || 0);
        const paymentAmount = Number(payment.amount || 0);
        const currentImagesCount = Array.isArray(adData.images) ? adData.images.length : 0;

        adUpdates.status = "ACTIVE";
        adUpdates.expiresAt = newExpiresAt;
        adUpdates.suspensionReason = FieldValue.delete();
        adUpdates.suspendedAt = FieldValue.delete();
        adUpdates.reactivatedAt = nowIso;
        adUpdates.paidAmount = prevPaid + Math.max(paymentAmount, 1);
        adUpdates.paymentMethod = payment.operator || "AIRTEL_MONEY";
        adUpdates.transactionRef = payment.reference || paymentRefOrId;
        adUpdates.maxPhotos = Math.max(Number(adData.maxPhotos || 3), currentImagesCount);
        hasAdUpdates = true;
        paymentUpdates.consumedByAdId = adId || true;
      } else {
        // P17 : Annonce déjà réactivée ou non SUSPENDED -> NEEDS_REVIEW
        paymentUpdates.status = "NEEDS_REVIEW";
        paymentUpdates.attributed = false;
        paymentUpdates.errorReason = `Annonce non réactivable (statut actuel: ${adStatus || "inconnu"}).`;
      }
    } else if (productId === "AD_PUBLISH") {
      // AD_PUBLISH : Achat abonnement éventuel, consommation quota ou boost gratuit, marquage consumedByAdId
      paymentUpdates.consumedByAdId = adId || true;

      if (metadata.requiresSubscription && metadata.selectedTierToBuy) {
        const tier = String(metadata.selectedTierToBuy);
        const boostsToAdd = tier === "BUSINESS" ? 6 : tier === "ELITE" ? 3 : 1;
        const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);
        let finalBoosts = Math.min(20, currentBoosts + boostsToAdd);
        if (metadata.withBoost) {
          finalBoosts = Math.max(0, finalBoosts - 1);
        }

        userUpdates.subscriptionTier = tier;
        userUpdates.subscriptionStartedAt = nowIso;
        userUpdates.subscriptionExpiresAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
        userUpdates.freeBoostsRemaining = finalBoosts;
        userUpdates.freeBoosts = finalBoosts;
        userUpdates.consumedFreeAdsCount = 0;
        hasUserUpdates = true;
      } else {
        if (metadata.usesFreeQuota) {
          userUpdates.consumedFreeAdsCount = Number(userData.consumedFreeAdsCount || 0) + 1;
          hasUserUpdates = true;
        }
        if (metadata.boostSource === "FREE_BALANCE") {
          const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);
          const finalBoosts = Math.max(0, currentBoosts - 1);
          userUpdates.freeBoostsRemaining = finalBoosts;
          userUpdates.freeBoosts = finalBoosts;
          hasUserUpdates = true;
        }
      }
    }

    // 3. ÉCRITURES ATOMIQUES
    if (hasUserUpdates) {
      tx.set(userRef, userUpdates, { merge: true });
    }
    if (hasAdUpdates && adRef) {
      tx.set(adRef, adUpdates, { merge: true });
    }
    tx.set(paymentDocRef, paymentUpdates, { merge: true });

    return { success: true, status: "SUCCESS", attributed: true };
  });
}

/**
 * Enveloppe de compatibilité : route exclusivement vers settlePayment (Phase 4.4).
 */
export async function applyPaymentAttribution(
  paymentRefOrId: string
): Promise<boolean> {
  const res = await settlePayment(paymentRefOrId, { status: "SUCCESS" });
  return res.attributed;
}

/**
 * 4. Passerelle SingPay Gabon (Paiement Moov Money / Airtel Money réel)
 * Déclenche un appel à l'API SingPay pour envoyer un USSD Push sur le mobile.
 */
/**
 * Appel HTTP vers SingPay avec délai d'attente strict (20s) et aucun retry (Phase 3.6).
 */
export async function singpayFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 20000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    return res;
  } catch (err: unknown) {
    if (
      (err as Error)?.name === "AbortError" ||
      (err as any)?.cause?.name === "AbortError"
    ) {
      throw new Error(`Délai d'attente SingPay dépassé (${timeoutMs / 1000}s).`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function parseTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "string") {
    const ms = new Date(val).getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (
    typeof val === "object" &&
    val !== null &&
    "toMillis" in (val as Record<string, unknown>) &&
    typeof (val as {toMillis?: unknown}).toMillis === "function"
  ) {
    return (val as {toMillis: () => number}).toMillis();
  }
  return 0;
}

/**
 * Calcule le temps restant gelé d'une annonce en pause (entre suspendedAt et expiresAt).
 */
export function computeFrozenRemainingMs(
  adData: Record<string, unknown>,
  fallbackNowMs = Date.now()
): number {
  const expMs = parseTimestampMs(adData.expiresAt);
  if (expMs <= 0) return 0;
  const suspMs =
    parseTimestampMs(adData.suspendedAt) ||
    parseTimestampMs(adData.updatedAt) ||
    fallbackNowMs;
  return Math.max(0, expMs - suspMs);
}

/**
 * Construit le contexte de tarification PriceContext (Phase 3.2).
 */
export function buildPriceContext(
  userData: Record<string, unknown>,
  adData?: Record<string, unknown> | null
): PriceContext {
  const isExempt = Boolean(
    userData.isExempt || userData.exemptFromPaymentAndKyc
  );

  const rawTier = String(userData.subscriptionTier || "STANDARD").toUpperCase();
  let effectiveTier = ["PRO", "ELITE", "BUSINESS"].includes(rawTier)
    ? rawTier
    : "STANDARD";

  const expTime = parseTimestampMs(userData.subscriptionExpiresAt);
  if (effectiveTier !== "STANDARD" && expTime > 0 && expTime < Date.now()) {
    effectiveTier = "STANDARD";
  }

  let subscriptionAgeDays = 0;
  if (effectiveTier !== "STANDARD") {
    const startTime = parseTimestampMs(userData.subscriptionStartedAt);
    if (startTime > 0 && Date.now() > startTime) {
      subscriptionAgeDays = Math.floor(
        (Date.now() - startTime) / (1000 * 60 * 60 * 24)
      );
    }
  }

  // Quota gratuit : STANDARD = 0 (Décision D3)
  const tierQuota = SUBSCRIPTION_QUOTAS[effectiveTier] ?? 0;
  const consumed = Number(userData.consumedFreeAdsCount || 0);
  const hasFreeAdQuota = isExempt || (tierQuota > 0 && consumed < tierQuota);

  const freeBoosts = Math.max(
    0,
    Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0)
  );

  let adRemainingDays: number | undefined;
  let adFrozenRemainingDays: number | undefined;
  let adPhotoCount: number | undefined;
  let adHasVideo: boolean | undefined;

  if (adData) {
    const adExpTime = parseTimestampMs(adData.expiresAt);
    if (adExpTime > 0) {
      adRemainingDays =
        adExpTime > Date.now()
          ? Math.ceil((adExpTime - Date.now()) / (1000 * 60 * 60 * 24))
          : 0;
      const frozenMs = computeFrozenRemainingMs(adData);
      adFrozenRemainingDays =
        frozenMs > 0 ? Math.ceil(frozenMs / (1000 * 60 * 60 * 24)) : 0;
    }
    adPhotoCount = Array.isArray(adData.images) ? adData.images.length : 0;
    adHasVideo = Boolean(adData.videoUrl);
  }

  return {
    isExempt,
    effectiveTier,
    subscriptionAgeDays,
    hasFreeAdQuota,
    freeBoosts,
    adRemainingDays,
    adFrozenRemainingDays,
    adPhotoCount,
    adHasVideo,
  };
}

function assertReactivatableAd(adData: Record<string, unknown> | null) {
  if (!adData) {
    throw new HttpsError("not-found", "Annonce ciblée introuvable.");
  }
  const adStatus = String(adData.status || "").toUpperCase();
  const suspensionReason = String(adData.suspensionReason || "");
  if (
    adStatus !== "SUSPENDED" ||
    (suspensionReason && suspensionReason !== "FORFAIT_EXPIRE_QUOTA")
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Cette annonce n'est pas en pause pour abonnement expiré."
    );
  }
}

/**
 * Prévisualisation du devis côté serveur pour affichage dans l'interface client (Phase 8.1).
 */
export const previewQuote = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError(
        "unauthenticated",
        "Authentification requise pour prévisualiser un devis."
      );
    }

    const {productId, metadata} = (request.data || {}) as {
      productId?: unknown;
      metadata?: Record<string, unknown>;
    };

    if (!productId || typeof productId !== "string") {
      throw new HttpsError("invalid-argument", "Produit requis.");
    }

    const db = getFirestore();
    const userDoc = await db.collection("users").doc(request.auth.uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};

    let adData: Record<string, unknown> | null = null;
    const cleanAdId =
      metadata && typeof metadata.adId === "string" ? metadata.adId.trim() : "";
    if (cleanAdId) {
      const adDoc = await db.collection("ads").doc(cleanAdId).get();
      if (adDoc.exists) {
        adData = adDoc.data() || null;
      }
    }

    if (productId === "AD_REACTIVATE") {
      assertReactivatableAd(adData);
      if (adData && adData.userId !== request.auth.uid) {
        const isSuperOrAdmin =
          request.auth.token.role === "SUPER_ADMIN" ||
          request.auth.token.role === "SUPER ADMIN" ||
          request.auth.token.role === "ADMIN" ||
          userData.role === "SUPER_ADMIN" ||
          userData.role === "SUPER ADMIN" ||
          userData.role === "ADMIN";
        if (!isSuperOrAdmin) {
          throw new HttpsError("permission-denied", "Cette annonce ne vous appartient pas.");
        }
      }
    }

    const priceContext = buildPriceContext(userData, adData);
    try {
      const quote = quoteOrder(productId, metadata, priceContext);
      return {
        productId: quote.productId,
        amount: quote.amount,
        lines: quote.lines,
        metadata: quote.metadata,
      };
    } catch (err) {
      if (err instanceof PricingError) {
        throw new HttpsError("invalid-argument", err.message);
      }
      throw err;
    }
  }
);

/**
 * P0 : Valide l'éligibilité de l'annonce ciblée pour l'initiation de paiement.
 */
export function validateAdTargetForPayment(
  productId: string,
  cleanAdId: string,
  adDocExists: boolean,
  adData: Record<string, unknown> | null,
  callerUid: string,
  isSuperOrAdmin: boolean
): { isValid: boolean; error?: { code: string; message: string } } {
  const isPublish = productId === "AD_PUBLISH";
  if (!cleanAdId) {
    return { isValid: true };
  }
  if (!adDocExists) {
    // AD_PUBLISH : l'annonce est créée APRÈS le paiement (id pré-généré côté client)
    if (!isPublish) {
      return {
        isValid: false,
        error: { code: "not-found", message: "Annonce ciblée introuvable." },
      };
    }
    return { isValid: true };
  }

  const data = adData || {};
  if (data.userId !== callerUid && !isSuperOrAdmin) {
    return {
      isValid: false,
      error: { code: "permission-denied", message: "Cette annonce ne vous appartient pas." },
    };
  }

  const adStatus = String(data.status || "").toUpperCase();
  if (isPublish && adStatus !== "PENDING_PAYMENT") {
    return {
      isValid: false,
      error: { code: "already-exists", message: "Une annonce existe déjà avec cet identifiant." },
    };
  }

  if (productId === "AD_EXTEND" && !EXTENDABLE_AD_STATUSES.includes(adStatus as any)) {
    return {
      isValid: false,
      error: { code: "failed-precondition", message: "Cette annonce ne peut pas être prolongée (statut non éligible)." },
    };
  }
  if (adStatus === "REJECTED" || adStatus === "DELETED") {
    return {
      isValid: false,
      error: { code: "failed-precondition", message: "Cette annonce ne peut plus être modifiée ou prolongée." },
    };
  }

  return { isValid: true };
}

/**
 * 4. Passerelle SingPay Gabon (Phase 3 : Initiation sécurisée, idempotente et traçable)
 */
export const initiateSingPayPayment = onCall(
  {
    cors: true,
    secrets: [
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayDisbursementId,
    ],
  },
  async (request) => {
    // Exiger une session connectée (Phase 3)
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError(
        "unauthenticated",
        "Authentification requise pour initier un paiement."
      );
    }
    const callerUid = request.auth.uid;

    const {
      productId,
      metadata,
      phoneNumber,
      operator,
      idempotencyKey,
    } = (request.data || {}) as {
      productId?: unknown;
      metadata?: Record<string, unknown>;
      phoneNumber?: unknown;
      operator?: unknown;
      idempotencyKey?: unknown;
    };

    // 3.1 Refuser si productId est absent (supprime tout repli sur amount ou description client)
    if (!productId || typeof productId !== "string") {
      throw new HttpsError("invalid-argument", "Produit requis.");
    }

    if (!phoneNumber) {
      throw new HttpsError("invalid-argument", "Numéro de téléphone requis.");
    }

    // 3.7 Interrupteur isLive : si faux, refuser immédiatement
    const cfg = await getSingPayConfig();
    if (cfg.isLive === false) {
      throw new HttpsError(
        "unavailable",
        "Les paiements sont temporairement suspendus."
      );
    }

    const requestedOperator =
      operator === "AIRTEL_MONEY" ? "AIRTEL_MONEY" : "MOOV_MONEY";

    if (requestedOperator === "MOOV_MONEY" && !MOOV_PAYMENT_ENABLED) {
      throw new HttpsError(
        "failed-precondition",
        "Le paiement Moov Money est temporairement en standby. Veuillez utiliser Airtel Money."
      );
    }

    const {rawDigits} = normalizeGabonPhone(String(phoneNumber));

    // P12 : Validation stricte des 8 chiffres gabonais côté serveur
    if (!/^\d{8}$/.test(rawDigits)) {
      throw new HttpsError(
        "invalid-argument",
        "Numéro Mobile Money gabonais invalide (8 chiffres requis)."
      );
    }

    // Validation stricte des opérateurs selon les préfixes officiels
    const isMoov = MOOV_PREFIXES.some((p) => rawDigits.startsWith(p));
    const isAirtel = AIRTEL_PREFIXES.some((p) => rawDigits.startsWith(p));

    if (requestedOperator === "MOOV_MONEY" && !isMoov) {
      throw new HttpsError(
        "invalid-argument",
        "Numéro Moov Money invalide (préfixes requis: 060, 062, 065, 066)."
      );
    }

    if (requestedOperator === "AIRTEL_MONEY" && !isAirtel) {
      throw new HttpsError(
        "invalid-argument",
        "Numéro Airtel Money invalide (préfixes requis: 074, 076, 077)."
      );
    }

    const db = getFirestore();
    const userDoc = await db.collection("users").doc(request.auth.uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};

    // 3.2 Contrôle de l'annonce si metadata.adId est présent (P0)
    let adData: Record<string, unknown> | null = null;
    const cleanAdId =
      metadata && typeof metadata.adId === "string" ? metadata.adId.trim() : "";
    if (cleanAdId) {
      const adDoc = await db.collection("ads").doc(cleanAdId).get();
      const isSuperOrAdmin =
        request.auth.token.role === "SUPER_ADMIN" ||
        request.auth.token.role === "SUPER ADMIN" ||
        request.auth.token.role === "ADMIN" ||
        userData.role === "SUPER_ADMIN" ||
        userData.role === "SUPER ADMIN" ||
        userData.role === "ADMIN";

      const check = validateAdTargetForPayment(
        productId,
        cleanAdId,
        adDoc.exists,
        adDoc.exists ? (adDoc.data() || {}) : null,
        request.auth.uid,
        isSuperOrAdmin
      );
      if (!check.isValid && check.error) {
        throw new HttpsError(check.error.code as any, check.error.message);
      }

      if (adDoc.exists) {
        adData = adDoc.data() || {};
        if (productId === "AD_REACTIVATE") {
          assertReactivatableAd(adData);
        }
      }
    }

    // 3.2 & 3.3 Construire le contexte et devis via quoteOrder
    const priceContext = buildPriceContext(userData, adData);
    let quote: Quote;
    try {
      quote = quoteOrder(productId, metadata, priceContext);
    } catch (err) {
      if (err instanceof PricingError) {
        throw new HttpsError("invalid-argument", err.message);
      }
      throw err;
    }

    if (quote.amount <= 0 && !priceContext.isExempt && !quote.metadata.usesFreeQuota && quote.productId !== "AD_EXTEND") {
      throw new HttpsError(
        "invalid-argument",
        "Le montant calculé par le serveur doit être supérieur à 0 FCFA."
      );
    }

    // P7 : Vérification côté serveur du plafond d'annonces simultanées (3 / 4 / 7 / 10)
    if (
      quote.productId === "AD_PUBLISH" &&
      !priceContext.isExempt &&
      !quote.metadata.requiresSubscription
    ) {
      const maxSimultaneous =
        SIMULTANEOUS_AD_LIMITS[priceContext.effectiveTier] ?? 3;
      const activeAdsSnap = await db
        .collection("ads")
        .where("userId", "==", callerUid)
        .where("status", "in", ["ACTIVE", "PENDING_REVIEW"])
        .get();
      const countOther = activeAdsSnap.docs.filter(
        (d) => d.id !== cleanAdId
      ).length;
      if (countOther >= maxSimultaneous) {
        throw new HttpsError(
          "failed-precondition",
          `Plafond de ${maxSimultaneous} annonces simultanées atteint pour le forfait ${priceContext.effectiveTier}. Passez à un forfait supérieur pour publier davantage.`
        );
      }
    }

    // 3.4 Idempotence : référence = BZB_<uid8>_<hash(idempotencyKey)>
    const uid8 = callerUid.slice(0, 8);
    const rawKey =
      typeof idempotencyKey === "string" && idempotencyKey.trim()
        ? idempotencyKey.trim()
        : crypto.randomUUID();
    const keyHash = crypto
      .createHash("sha256")
      .update(rawKey)
      .digest("hex")
      .slice(0, 12);
    const serverReference = `BZB_${uid8}_${keyHash}`;

    const clientMsisdn = formatSingPayClientMsisdn(rawDigits);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();

    // P12 : Les commandes à 0 FCFA (exonéré, quota gratuit, prolongation Business) ne doivent pas appeler SingPay
    if (quote.amount <= 0) {
      const zeroPayRef = db.collection("payments").doc(serverReference);
      await zeroPayRef.set({
        reference: serverReference,
        userId: callerUid,
        productId: quote.productId,
        metadata: quote.metadata,
        amount: 0,
        lines: quote.lines,
        operator: requestedOperator,
        clientPhoneMasked: maskNumber(clientMsisdn),
        status: "INITIATING",
        attributed: false,
        configVersion: cfg.version || 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        expiresAt,
      }, {merge: true});
      await settlePayment(serverReference, {
        status: "SUCCESS",
        singpayStatus: "ZeroAmount",
        singpayResult: "SUCCESS",
        amountReceived: 0,
      });
      return {
        reference: serverReference,
        amount: 0,
        expiresAt,
        lines: quote.lines,
        operator: requestedOperator,
        status: "SUCCESS",
      };
    }

    // P12 : Limite de débit USSD push par numéro cible (max 5 pushs / 15 min)
    const targetRateRef = db.collection("payment_rate_limits").doc(`msisdn_${rawDigits}`);
    const nowMs = Date.now();
    await db.runTransaction(async (tx) => {
      const rSnap = await tx.get(targetRateRef);
      const rData = rSnap.data() || {};
      const windowStart = Number(rData.windowStart || 0);
      const inWindow = nowMs - windowStart < 15 * 60 * 1000;
      const count = inWindow ? Number(rData.count || 0) : 0;
      if (count >= 5) {
        throw new HttpsError(
          "resource-exhausted",
          "Trop de tentatives de paiement vers ce numéro. Patientez 15 minutes."
        );
      }
      tx.set(targetRateRef, {
        windowStart: inWindow ? windowStart : nowMs,
        count: count + 1,
        updatedAt: nowIso,
      });
    });

    const paymentRef = db.collection("payments").doc(serverReference);

    // Vérification d'idempotence et création INITIATING dans une transaction
    const idempotencyCheck = await db.runTransaction(async (tx) => {
      const snap = await tx.get(paymentRef);
      if (snap.exists) {
        const d = snap.data() || {};
        if (d.userId === callerUid) {
          return {
            exists: true,
            reference: d.reference,
            amount: d.amount,
            expiresAt: d.expiresAt,
            lines: d.lines || [],
            operator: d.operator,
            status: d.status,
          };
        } else {
          throw new HttpsError("already-exists", "Référence de paiement déjà utilisée.");
        }
      }

      // 3.5 Créer payments/{ref} en INITIATING avant l'appel SingPay
      tx.set(paymentRef, {
        reference: serverReference,
        userId: callerUid,
        productId: quote.productId,
        metadata: quote.metadata,
        amount: quote.amount,
        lines: quote.lines,
        operator: requestedOperator,
        clientPhoneMasked: maskNumber(clientMsisdn),
        status: "INITIATING",
        attributed: false,
        configVersion: cfg.version || 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        expiresAt,
      });

      return {exists: false};
    });

    if (idempotencyCheck.exists) {
      return {
        reference: idempotencyCheck.reference,
        amount: idempotencyCheck.amount,
        expiresAt: idempotencyCheck.expiresAt,
        lines: idempotencyCheck.lines,
        operator: idempotencyCheck.operator,
        status: idempotencyCheck.status,
      };
    }

    // Vérifier s'il existe déjà un paiement INITIATING ou PENDING récent (< 3 min)
    const recentPayments = await db
      .collection("payments")
      .where("userId", "==", callerUid)
      .where("status", "in", ["INITIATING", "PENDING"])
      .get();

    const duplicate = recentPayments.docs.find((doc) => {
      if (doc.id === serverReference) return false;
      const d = doc.data();
      const createdTime = new Date(d.createdAt).getTime();
      if (Date.now() - createdTime > 3 * 60 * 1000) return false;
      const sameProduct = d.productId === quote.productId;
      const sameAd =
        (!quote.metadata.adId && !d.metadata?.adId) ||
        quote.metadata.adId === d.metadata?.adId;
      return sameProduct && sameAd;
    });

    if (duplicate) {
      await paymentRef.delete().catch(() => {});
      throw new HttpsError(
        "already-exists",
        "Un paiement est déjà en cours pour cette demande. Veuillez patienter ou vérifier votre téléphone."
      );
    }

    // Récupération des clés SingPay
    const clientId = cfg.clientId;
    const clientSecret = cfg.clientSecret;
    const walletId = cfg.walletId;

    if (!clientId || !clientSecret || !walletId) {
      await paymentRef.update({
        status: "FAILED",
        errorReason: "Identifiants SingPay non configurés sur le serveur.",
        updatedAt: new Date().toISOString(),
      });
      throw new HttpsError(
        "failed-precondition",
        "Identifiants SingPay non configurés sur le serveur."
      );
    }

    const disbursementId = String(cfg.disbursementId || "").trim();
    if (!disbursementId) {
      await paymentRef.update({
        status: "FAILED",
        errorReason: "Disbursement ID SingPay non configuré sur le serveur.",
        updatedAt: new Date().toISOString(),
      });
      throw new HttpsError(
        "failed-precondition",
        "Disbursement ID SingPay non configuré sur le serveur."
      );
    }

    const paymentPayload = buildSingPayPaymentPayload({
      amount: quote.amount,
      reference: serverReference,
      rawDigits,
      walletId,
      disbursementId,
    });

    const operatorEndpointCode =
      requestedOperator === "AIRTEL_MONEY" ? "74" : "62";
    const paymentUrl = `https://gateway.singpay.ga/v1/${operatorEndpointCode}/paiement`;

    // 3.6 Appel SingPay via singpayFetch (20s timeout, aucun retry)
    try {
      const resp = await singpayFetch(
        paymentUrl,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-client-id": clientId,
            "x-client-secret": clientSecret,
            "x-wallet": walletId,
          },
          body: JSON.stringify(paymentPayload),
        },
        20000
      );

      const responseText = await resp.text();
      let responseJson: SingPayResponsePayload | null = null;
      try {
        responseJson = JSON.parse(responseText);
      } catch {
        // format texte
      }

      if (!resp.ok || !responseJson?.status?.success) {
        const errorMsg =
          responseJson?.status?.message ||
          responseJson?.message ||
          responseText ||
          `Erreur SingPay code HTTP ${resp.status}`;

        await paymentRef.update({
          status: "FAILED",
          errorReason: errorMsg,
          updatedAt: new Date().toISOString(),
        });

        throw new HttpsError("internal", `SingPay: ${errorMsg}`);
      }

      const singpayTx = responseJson.transaction || {};
      const singpayTxId = singpayTx.id || singpayTx._id || "";

      await db.runTransaction(async (transaction) => {
        const pSnap = await transaction.get(paymentRef);
        if (!pSnap.exists) return;
        const currentSt = String(pSnap.data()?.status || "INITIATING").toUpperCase();
        if (currentSt === "INITIATING") {
          transaction.update(paymentRef, {
            status: "PENDING",
            singpayTransactionId: singpayTxId,
            singpayStatus: singpayTx.status || "Start",
            singpayResult: singpayTx.result || null,
            updatedAt: new Date().toISOString(),
          });
        }
      });

      // 3.8 Réponse : { reference, amount, expiresAt, lines, operator }
      return {
        reference: serverReference,
        amount: quote.amount,
        expiresAt,
        lines: quote.lines,
        operator: requestedOperator,
      };
    } catch (err: unknown) {
      if (err instanceof HttpsError) {
        throw err;
      }
      const e = err as Error;
      // P1 : Ne pas marquer immédiatement FAILED lors d'un timeout ou erreur réseau vers SingPay
      // car le push USSD a pu être émis côté opérateur. Conserver en PENDING pour la réconciliation.
      await paymentRef.update({
        status: "PENDING",
        errorReason: e.message || "Erreur de communication SingPay (vérification en cours)",
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
      throw new HttpsError("internal", `SingPay: ${e.message}`);
    }
  }
);

export interface MappedPaymentResult {
  status: "SUCCESS" | "FAILED" | "PENDING";
  result: string;
  singpayStatus: string;
  failureReason?: string;
}

/**
 * Table de correspondance unique partagée par tous les flux SingPay (Phase 5.2).
 */
export function mapSingPayResult(
  tx: SingPayTransactionData | Record<string, unknown>
): MappedPaymentResult {
  const txStatus = String(tx.status || "");
  const txResult = String(tx.result || "");

  if (
    txResult === "Success" ||
    (txStatus === "Terminate" && txResult === "Success")
  ) {
    return {
      status: "SUCCESS",
      result: txResult || "Success",
      singpayStatus: txStatus,
    };
  }

  if (txResult === "PasswordError") {
    return {
      status: "FAILED",
      result: txResult,
      singpayStatus: txStatus,
      failureReason: "Code PIN erroné saisi sur le mobile.",
    };
  }

  if (txResult === "BalanceError") {
    return {
      status: "FAILED",
      result: txResult,
      singpayStatus: txStatus,
      failureReason: "Solde mobile insuffisant sur le compte client.",
    };
  }

  if (txResult === "TimeOutError") {
    return {
      status: "FAILED",
      result: txResult,
      singpayStatus: txStatus,
      failureReason: "Délai d'attente dépassé (timeout USSD).",
    };
  }

  if (
    txResult === "Error" ||
    (txStatus === "Terminate" && txResult && txResult !== "Success")
  ) {
    return {
      status: "FAILED",
      result: txResult,
      singpayStatus: txStatus,
      failureReason: "Paiement refusé ou annulé par l'utilisateur.",
    };
  }

  return {
    status: "PENDING",
    result: txResult,
    singpayStatus: txStatus,
  };
}

/**
 * 5. Vérification du statut d'une transaction SingPay (Phase 5.1).
 */
export const checkSingPayPaymentStatus = onCall(
  {
    cors: true,
    secrets: [
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
    ],
  },
  async (request) => {
    // 5.1 Exiger l'authentification
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError(
        "unauthenticated",
        "Authentification requise pour vérifier le statut d'un paiement."
      );
    }

    const {reference} = (request.data || {}) as { reference?: unknown };

    // 5.1 N'accepter que reference (plus d'identifiant libre)
    if (!reference || typeof reference !== "string") {
      throw new HttpsError(
        "invalid-argument",
        "Référence de paiement requise."
      );
    }

    const db = getFirestore();
    const paymentDocRef = db.collection("payments").doc(reference);
    const snap = await paymentDocRef.get();
    if (!snap.exists) {
      throw new HttpsError("not-found", "Paiement introuvable.");
    }

    const paymentData = snap.data() || {};

    // 5.1 Refuser si le paiement n'appartient pas à l'appelant, sauf admin
    const isAdmin = await checkIsAdmin(request.auth.uid, request.auth);
    if (paymentData.userId !== request.auth.uid && !isAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Accès refusé pour cette référence de paiement."
      );
    }

    // 5.1 Si le statut est final, le renvoyer sans appeler SingPay
    if (paymentData.status === "SUCCESS" || paymentData.status === "FAILED") {
      return {
        status: paymentData.status,
        result: paymentData.singpayResult || (paymentData.status === "SUCCESS" ? "Success" : "Error"),
        reference: paymentData.reference,
        transactionId: paymentData.singpayTransactionId || "",
        message:
          paymentData.status === "SUCCESS"
            ? "Paiement validé avec succès."
            : paymentData.errorReason || "Paiement non abouti.",
      };
    }

    // 5.1 Limiter à un appel SingPay toutes les 4 secondes par paiement
    const lastCheckedAt = paymentData.lastCheckedAt
      ? new Date(paymentData.lastCheckedAt as string).getTime()
      : 0;
    const now = Date.now();
    if (now - lastCheckedAt < 4000) {
      return {
        status: (paymentData.status as string) || "PENDING",
        result: (paymentData.singpayResult as string) || "",
        reference: paymentData.reference,
        transactionId: paymentData.singpayTransactionId || "",
        throttled: true,
      };
    }

    await paymentDocRef.set(
      { lastCheckedAt: new Date(now).toISOString() },
      { merge: true }
    );

    const cfg = await getSingPayConfig();
    const clientId = cfg.clientId;
    const clientSecret = cfg.clientSecret;
    const walletId = cfg.walletId;

    if (!clientId || !clientSecret) {
      return {
        status: (paymentData.status as string) || "PENDING",
        message: "Clés SingPay non configurées.",
      };
    }

    const targetTxId = paymentData.singpayTransactionId as string;
    let endpoint = "";
    const headers: Record<string, string> = {
      "x-client-id": clientId,
      "x-client-secret": clientSecret,
    };

    if (targetTxId) {
      endpoint = `https://gateway.singpay.ga/v1/transaction/api/status/${encodeURIComponent(
        targetTxId
      )}`;
    } else {
      endpoint = `https://gateway.singpay.ga/v1/transaction/api/search/by-reference/${encodeURIComponent(
        reference
      )}`;
      headers["x-wallet"] = walletId;
    }

    try {
      const resp = await singpayFetch(endpoint, { method: "GET", headers }, 10000);
      const responseText = await resp.text();
      let responseJson: SingPayResponsePayload | null = null;
      try {
        responseJson = JSON.parse(responseText);
      } catch {
        // format brut
      }

      if (!resp.ok) {
        return {
          status: (paymentData.status as string) || "PENDING",
          message: "En attente de validation auprès de l'opérateur.",
        };
      }

      const tx = responseJson?.transaction || {};
      const mapped = mapSingPayResult(tx);

      // 5.1 Passer par settlePayment
      if (mapped.status !== "PENDING" || mapped.singpayStatus !== paymentData.singpayStatus) {
        const settleRes = await settlePayment(reference, {
          status: mapped.status,
          singpayStatus: mapped.singpayStatus,
          singpayResult: mapped.result,
          errorReason: mapped.failureReason,
          amountReceived: tx.amount !== undefined ? Number(tx.amount) : undefined,
        });

        return {
          status: settleRes.status,
          result: mapped.result,
          singpayStatus: mapped.singpayStatus,
          failureReason: mapped.failureReason || null,
          transactionId: tx.id || targetTxId,
          reference: tx.reference || reference,
        };
      }

      return {
        status: (paymentData.status as string) || "PENDING",
        result: mapped.result,
        singpayStatus: mapped.singpayStatus,
        transactionId: tx.id || targetTxId,
        reference: tx.reference || reference,
      };
    } catch (err: unknown) {
      const e = err as Error;
      return {
        status: (paymentData.status as string) || "PENDING",
        message: e.message,
      };
    }
  }
);

/**
 * 6. Webhook de rappel officiel SingPay (Phase 5.3 & 5.4).
 */
export const singpayWebhook = onRequest(
  {
    cors: true,
    secrets: [
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayWebhookSecret,
    ],
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        res.status(405).json({error: "Method Not Allowed"});
        return;
      }

      const cfg = await getSingPayConfig();
      const expectedSecret = cfg.webhookSecret;

      // 5.4 Transport du secret : en-tête x-webhook-secret ou paramètre ?secret= (P4)
      const headerSecret = (req.headers["x-webhook-secret"] as string) || "";
      const querySecret = typeof req.query?.secret === "string" ? req.query.secret : "";
      const receivedSecret = headerSecret || querySecret;

      // 5.3 Comparaison avec crypto.timingSafeEqual et suppression du repli Client Secret
      if (!expectedSecret || !receivedSecret) {
        res.status(401).json({error: "Unauthorized"});
        return;
      }

      const bufExpected = Buffer.from(expectedSecret);
      const bufReceived = Buffer.from(receivedSecret);
      if (
        bufExpected.length !== bufReceived.length ||
        !crypto.timingSafeEqual(bufExpected, bufReceived)
      ) {
        res.status(401).json({error: "Unauthorized"});
        return;
      }

      const data = (req.body || {}) as {
        transaction?: SingPayTransactionData;
        id?: string;
        _id?: string;
        reference?: string;
        result?: string;
        status?: string;
        amount?: number;
      };
      const tx: SingPayTransactionData = data.transaction || data;
      const reference = tx.reference;

      // 5.3 Référence inconnue = réponse 200 « ignoré »
      if (!reference || typeof reference !== "string") {
        res.status(200).json({status: "ignored", reason: "missing-reference"});
        return;
      }

      const db = getFirestore();
      const docRef = db.collection("payments").doc(reference);
      const paySnap = await docRef.get();
      if (!paySnap.exists) {
        res.status(200).json({status: "ignored", reason: "payment-not-found"});
        return;
      }

      const mapped = mapSingPayResult(tx);
      let outcome: PaymentOutcome = {
        status: mapped.status,
        singpayStatus: mapped.singpayStatus,
        singpayResult: mapped.result,
        errorReason: mapped.failureReason,
        amountReceived: tx.amount !== undefined ? Number(tx.amount) : undefined,
      };

      // 5.3 Avant tout SUCCESS, confirmer par un GET de statut auprès de SingPay
      if (mapped.status === "SUCCESS") {
        const txId = tx.id || tx._id || paySnap.data()?.singpayTransactionId;
        let confirmed = false;
        if (cfg.clientId && cfg.clientSecret) {
          try {
            let verifyUrl = "";
            const verifyHeaders: Record<string, string> = {
              "x-client-id": cfg.clientId,
              "x-client-secret": cfg.clientSecret,
            };
            if (txId) {
              verifyUrl = `https://gateway.singpay.ga/v1/transaction/api/status/${encodeURIComponent(String(txId))}`;
            } else {
              verifyUrl = `https://gateway.singpay.ga/v1/transaction/api/search/by-reference/${encodeURIComponent(reference)}`;
              verifyHeaders["x-wallet"] = cfg.walletId;
            }

            const verifyResp = await singpayFetch(verifyUrl, { method: "GET", headers: verifyHeaders }, 10000);
            if (verifyResp.ok) {
              const verifyJson = (await verifyResp.json()) as SingPayResponsePayload;
              const verifyTx = verifyJson.transaction || {};
              const verifiedMapped = mapSingPayResult(verifyTx);
              if (verifiedMapped.status === "SUCCESS") {
                confirmed = true;
                if (verifyTx.amount !== undefined) {
                  outcome.amountReceived = Number(verifyTx.amount);
                }
              }
            }
          } catch (fetchErr) {
            console.warn("singpayWebhook: validation statut côté serveur échouée (erreur réseau):", fetchErr);
            // Répondre 500 pour que SingPay renvoie le webhook (B7, B21)
            res.status(500).json({error: "Verification unavailable, retry requested"});
            return;
          }
        }

        if (!confirmed) {
          console.warn(
            `singpayWebhook: Confirmation GET refusée ou impossible pour ${reference}. En attente réconciliation.`
          );
          outcome = {
            status: "NEEDS_REVIEW",
            errorReason: "Validation GET SingPay non certifiée après réception du webhook.",
          };
        }
      }

      // 5.3 Passer par settlePayment (idempotent, 1 seule attribution même avec 5 replays)
      await settlePayment(reference, outcome);
      res.status(200).json({received: true});
    } catch (err: unknown) {
      console.error("singpayWebhook error:", err);
      res.status(500).json({error: "Internal Server Error"});
    }
  }
);

/**
 * Réconciliation planifiée automatique (Phase 5.5).
 * Exécutée toutes les 2 minutes pour clore les paiements sans dépendre du webhook ni du client.
 */
export const reconcilePayments = onSchedule(
  {
    schedule: "every 2 minutes",
    timeoutSeconds: 300,
    secrets: [singpayClientId, singpayClientSecret, singpayWalletId],
  },
  async () => {
    const db = getFirestore();
    const cfg = await getSingPayConfig();
    const now = Date.now();
    const sixtySecAgo = new Date(now - 60000).toISOString();
    const twoMinAgo = new Date(now - 120000).toISOString();

    // 1. INITIATING de plus de 2 minutes -> FAILED
    const stuckInitiating = await db
      .collection("payments")
      .where("status", "==", "INITIATING")
      .where("createdAt", "<=", twoMinAgo)
      .limit(50)
      .get();

    for (const doc of stuckInitiating.docs) {
      await settlePayment(doc.id, {
        status: "FAILED",
        errorReason: "Paiement abandonné avant envoi opérateur (timeout INITIATING).",
      });
    }

    // 2. PENDING de plus de 60 s (au plus 50 paiements)
    const pendingSnap = await db
      .collection("payments")
      .where("status", "==", "PENDING")
      .where("createdAt", "<=", sixtySecAgo)
      .limit(50)
      .get();

    for (const doc of pendingSnap.docs) {
      const data = doc.data() || {};
      const expiresTime = data.expiresAt ? new Date(data.expiresAt as string).getTime() : 0;

      // PENDING dépassant expiresAt sans succès -> EXPIRED
      if (expiresTime > 0 && now > expiresTime) {
        let checkedSuccess = false;
        if (cfg.clientId && cfg.clientSecret) {
          try {
            const txId = data.singpayTransactionId;
            let queryUrl = "";
            const headers: Record<string, string> = {
              "x-client-id": cfg.clientId,
              "x-client-secret": cfg.clientSecret,
            };
            if (txId) {
              queryUrl = `https://gateway.singpay.ga/v1/transaction/api/status/${encodeURIComponent(String(txId))}`;
            } else {
              queryUrl = `https://gateway.singpay.ga/v1/transaction/api/search/by-reference/${encodeURIComponent(doc.id)}`;
              headers["x-wallet"] = cfg.walletId;
            }
            const res = await singpayFetch(queryUrl, { method: "GET", headers }, 8000);
            if (res.ok) {
              const json = (await res.json()) as SingPayResponsePayload;
              const mapped = mapSingPayResult(json.transaction || {});
              if (mapped.status === "SUCCESS") {
                await settlePayment(doc.id, {
                  status: "SUCCESS",
                  singpayStatus: mapped.singpayStatus,
                  singpayResult: mapped.result,
                  amountReceived: json.transaction?.amount !== undefined ? Number(json.transaction.amount) : undefined,
                });
                checkedSuccess = true;
              }
            }
          } catch {
            // Ignorer l'erreur réseau
          }
        }
        if (!checkedSuccess) {
          await settlePayment(doc.id, {
            status: "EXPIRED",
            errorReason: "Délai de validation mobile dépassé (3 minutes).",
          });
        }
        continue;
      }

      // Interroger SingPay pour les PENDING actifs de plus de 60 s
      if (cfg.clientId && cfg.clientSecret) {
        try {
          const txId = data.singpayTransactionId;
          let queryUrl = "";
          const headers: Record<string, string> = {
            "x-client-id": cfg.clientId,
            "x-client-secret": cfg.clientSecret,
          };
          if (txId) {
            queryUrl = `https://gateway.singpay.ga/v1/transaction/api/status/${encodeURIComponent(String(txId))}`;
          } else {
            queryUrl = `https://gateway.singpay.ga/v1/transaction/api/search/by-reference/${encodeURIComponent(doc.id)}`;
            headers["x-wallet"] = cfg.walletId;
          }
          const res = await singpayFetch(queryUrl, { method: "GET", headers }, 8000);
          if (res.ok) {
            const json = (await res.json()) as SingPayResponsePayload;
            const mapped = mapSingPayResult(json.transaction || {});
            if (mapped.status !== "PENDING") {
              await settlePayment(doc.id, {
                status: mapped.status,
                singpayStatus: mapped.singpayStatus,
                singpayResult: mapped.result,
                errorReason: mapped.failureReason,
                amountReceived: json.transaction?.amount !== undefined ? Number(json.transaction.amount) : undefined,
              });
            }
          }
        } catch (e) {
          console.warn(`reconcilePayments: Erreur vérification SingPay pour ${doc.id}:`, e);
        }
      }
    }

    // 3. Traiter également les paiements en NEEDS_REVIEW suite à incident réseau webhook (B7 & P8)
    const needsReviewSnap = await db
      .collection("payments")
      .where("status", "==", "NEEDS_REVIEW")
      .where("createdAt", "<=", sixtySecAgo)
      .limit(30)
      .get();

    for (const doc of needsReviewSnap.docs) {
      const data = doc.data() || {};
      const attempts = Number(data.reconcileAttempts || 0);
      if (attempts >= 12) continue;
      if (cfg.clientId && cfg.clientSecret) {
        try {
          const txId = data.singpayTransactionId;
          let queryUrl = "";
          const headers: Record<string, string> = {
            "x-client-id": cfg.clientId,
            "x-client-secret": cfg.clientSecret,
          };
          if (txId) {
            queryUrl = `https://gateway.singpay.ga/v1/transaction/api/status/${encodeURIComponent(String(txId))}`;
          } else {
            queryUrl = `https://gateway.singpay.ga/v1/transaction/api/search/by-reference/${encodeURIComponent(doc.id)}`;
            headers["x-wallet"] = cfg.walletId;
          }
          const res = await singpayFetch(queryUrl, { method: "GET", headers }, 8000);
          if (res.ok) {
            const json = (await res.json()) as SingPayResponsePayload;
            const mapped = mapSingPayResult(json.transaction || {});
            if (mapped.status === "SUCCESS") {
              await settlePayment(doc.id, {
                status: "SUCCESS",
                singpayStatus: mapped.singpayStatus,
                singpayResult: mapped.result,
                amountReceived: json.transaction?.amount !== undefined ? Number(json.transaction.amount) : undefined,
              });
              continue;
            }
          }
          await doc.ref.update({
            reconcileAttempts: attempts + 1,
            lastReconciledAt: new Date().toISOString(),
          }).catch(() => {});
        } catch (e) {
          console.warn(`reconcilePayments: Erreur vérification SingPay NEEDS_REVIEW pour ${doc.id}:`, e);
        }
      }
    }
  }
);

// B27: onPaymentStatusChange supprimé (était un trigger vide facturé à chaque écriture de paiement)

/**
 * Fonction appelable permettant au client de consulter l'état
 * d'attribution des bénéfices après confirmation du paiement.
 */
export const claimPaymentBenefits = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError(
        "unauthenticated",
        "Authentification requise pour réclamer les bénéfices."
      );
    }
    const {reference} = (request.data || {}) as { reference?: unknown };
    if (!reference || typeof reference !== "string") {
      throw new HttpsError(
        "invalid-argument",
        "Référence de paiement requise."
      );
    }
    const db = getFirestore();
    const paySnap = await db
      .collection("payments")
      .doc(reference)
      .get();
    if (!paySnap.exists) {
      throw new HttpsError("not-found", "Paiement introuvable.");
    }
    const payData = paySnap.data() || {};
    if (payData.userId !== request.auth.uid) {
      throw new HttpsError("permission-denied", "Accès non autorisé.");
    }
    return {
      status: payData.status,
      attributed: Boolean(payData.attributed),
      success: payData.status === "SUCCESS" && Boolean(payData.attributed),
    };
  }
);

/**
 * 7. Enregistrement atomique des SMS envoyés côté serveur (Phase 8).
 * Utilise FieldValue.increment(1) et ignore les numéros de test Firebase.
 */
export const recordSmsSent = onCall(
  {cors: true},
  async (request) => {
    const {phoneNumber} = request.data || {};
    if (!phoneNumber || typeof phoneNumber !== "string") {
      throw new HttpsError("invalid-argument", "Numéro de téléphone requis.");
    }
    const {e164} = normalizeInternationalPhone(phoneNumber);
    if (!e164) {
      throw new HttpsError("invalid-argument", "Format de téléphone invalide.");
    }

    if (FIREBASE_TEST_PHONE_NUMBERS.includes(e164)) {
      return {success: true, test: true};
    }

    const db = getFirestore();
    // S11 : Limite de débit sur recordSmsSent (max 5 par numéro / 15 min)
    const cleanDigits = e164.replace(/\D/g, "");
    const smsLimitRef = db.collection("sms_rate_limits").doc(`rec_${cleanDigits}`);
    const nowMs = Date.now();

    // A4 : Alignement fuseau horaire Libreville (UTC+1) avec le panneau admin
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Libreville",
    }).format(new Date(nowMs));
    const metricRef = db.doc("system_counters/scalability_metrics");

    await db.runTransaction(async (tx) => {
      const [limitSnap, snap] = await Promise.all([
        tx.get(smsLimitRef),
        tx.get(metricRef),
      ]);
      const limitData = limitSnap.data() || {};
      const windowStart = Number(limitData.windowStart || 0);
      const inWindow = nowMs - windowStart < 15 * 60 * 1000;
      const count = inWindow ? Number(limitData.count || 0) : 0;
      if (count >= 5) {
        throw new HttpsError(
          "resource-exhausted",
          "Trop de notifications SMS enregistrées pour ce numéro."
        );
      }

      tx.set(smsLimitRef, {
        windowStart: inWindow ? windowStart : nowMs,
        count: count + 1,
        updatedAt: new Date(nowMs).toISOString(),
      });

      const data = snap.data() || {};
      const isNewDay = data.todayDate !== today;

      tx.set(
        metricRef,
        {
          todayDate: today,
          smsSentToday: isNewDay ? 1 : FieldValue.increment(1),
          smsSentAllTime: FieldValue.increment(1),
          lastSmsSentAt: new Date(nowMs).toISOString(),
        },
        {merge: true}
      );
    });

    return {success: true};
  }
);

/**
 * Vérifie si l'utilisateur appelant possède les prérogatives d'administrateur.
 * @param {string} uid - L'identifiant utilisateur.
 * @param {object} [authData] - Le contexte d'authentification.
 * @return {Promise<boolean>} Vrai si administrateur.
 */
async function checkIsAdmin(
  uid: string,
  authData?: {token?: Record<string, unknown>}
): Promise<boolean> {
  const role = authData?.token?.role;
  if (
    role === "ADMIN" ||
    role === "SUPER_ADMIN" ||
    role === "SUPER ADMIN"
  ) {
    return true;
  }
  const db = getFirestore();
  const userDoc = await db.collection("users").doc(uid).get();
  if (!userDoc.exists) return false;
  const data = userDoc.data() || {};
  const docRole = String(data.role || "").toUpperCase().replace(/[\s_-]+/g, "");
  return docRole === "ADMIN" || docRole === "SUPERADMIN";
}

/**
 * Calcule le palier effectif et les badges VIP/Vérifié d'un utilisateur.
 * @param {Record<string, unknown>} userData - Profil utilisateur.
 * @return {object} Palier effectif et statuts VIP.
 */
function computeEffectiveOwnerTier(userData: Record<string, unknown>): {
  ownerTier: string;
  isOwnerVip: boolean;
  isOwnerVerified: boolean;
} {
  const isExempt = Boolean(
    userData.isExempt || userData.exemptFromPaymentAndKyc
  );
  let ownerTier = (userData.subscriptionTier as string) || "STANDARD";
  if (!isExempt && ownerTier !== "STANDARD") {
    const expiresAt = userData.subscriptionExpiresAt ?
      new Date(userData.subscriptionExpiresAt as string).getTime() : 0;
    if (expiresAt > 0 && expiresAt <= Date.now()) {
      ownerTier = "STANDARD";
    }
  }
  const isOwnerVip = ownerTier === "VIP" || isExempt;
  const isOwnerVerified =
    isOwnerVip ||
    userData.idVerificationStatus === "VERIFIED" ||
    userData.isKycVerified === true;
  return {ownerTier, isOwnerVip, isOwnerVerified};
}

export interface ResolvedAdPayment {
  verified: boolean;
  durationDays?: number;
  expiresAt?: string;
  paidAmount?: number;
  paymentMethod?: string | null;
  transactionRef?: string | null;
  boostRequested?: boolean;
  maxPhotos?: number;
  withVideo?: boolean;
  failureReason?: string;
}

/**
 * Résolution et validation stricte du paiement d'une annonce (Phase 6.1).
 * Dérive durée, échéance et photos des métadonnées du paiement côté serveur.
 */
export async function resolveAdPayment(
  adId: string,
  userId: string,
  paymentReference?: string | null
): Promise<ResolvedAdPayment> {
  if (!paymentReference || typeof paymentReference !== "string") {
    return {
      verified: false,
      failureReason: "Référence de paiement absente.",
    };
  }

  const db = getFirestore();
  const payDocRef = db.collection("payments").doc(paymentReference);

  return await db.runTransaction(async (transaction) => {
    const paySnap = await transaction.get(payDocRef);
    if (!paySnap.exists) {
      return {
        verified: false,
        failureReason: "Document de paiement introuvable.",
      };
    }

    const payData = paySnap.data() || {};
    if (payData.status !== "SUCCESS") {
      return {
        verified: false,
        failureReason: `Statut paiement non validé (${payData.status}).`,
      };
    }

    if (payData.userId !== userId) {
      return {
        verified: false,
        failureReason: "Le paiement appartient à un autre compte.",
      };
    }

    if (payData.productId !== "AD_PUBLISH") {
      return {
        verified: false,
        failureReason: "Produit de paiement invalide pour la publication.",
      };
    }

    const payMeta = (payData.metadata as Record<string, unknown>) || {};
    if (payMeta.adId && payMeta.adId !== adId) {
      return {
        verified: false,
        failureReason: "Le paiement cible une autre annonce.",
      };
    }

    if (payData.consumedByAdId && payData.consumedByAdId !== adId) {
      return {
        verified: false,
        failureReason: "Ce paiement a déjà été consommé par une autre annonce.",
      };
    }

    // Marquer le paiement comme consommé par cette annonce de manière transactionnelle
    transaction.update(payDocRef, {
      consumedByAdId: adId,
      updatedAt: new Date().toISOString(),
    });

    const durationDays = Number(payMeta.durationDays) || 30;
    const now = Date.now();
    const expiresAt = new Date(now + durationDays * 86400000).toISOString();
    const maxPhotos = Number(payMeta.photoCount) || 3;
    const boostRequested = Boolean(payMeta.withBoost);
    const withVideo = Boolean(payMeta.withVideo ?? payMeta.hasVideo);

    return {
      verified: true,
      durationDays,
      expiresAt,
      paidAmount: payData.amount || 0,
      paymentMethod: payData.operator || null,
      transactionRef: payData.singpayTransactionId || paymentReference,
      boostRequested,
      maxPhotos,
      withVideo,
    };
  });
}

/**
 * Phase 8 : Génère des mots-clés normalisés (sans accents, minuscules) pour la recherche serveur.
 */
export function generateSearchKeywords(adData: Record<string, unknown>): string[] {
  const parts: string[] = [
    String(adData.title || ""),
    String(adData.description || ""),
    String(adData.mainCategory || ""),
    String(adData.propertyType || ""),
    String((adData.location as any)?.city || ""),
    String((adData.location as any)?.province || ""),
    String((adData.location as any)?.neighborhood || ""),
    String(adData.contactName || ""),
  ];
  const vehicleData = adData.vehicleData as any;
  if (vehicleData?.brand) parts.push(String(vehicleData.brand));
  if (vehicleData?.model) parts.push(String(vehicleData.model));

  const rawText = parts.join(" ").toLowerCase();
  const normalized = rawText.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const tokens = normalized.split(/[^a-z0-9]+/);
  const keywordsSet = new Set<string>();
  for (const t of tokens) {
    if (t.length >= 2 && t.length <= 30) {
      keywordsSet.add(t);
    }
  }
  return Array.from(keywordsSet).slice(0, 100);
}

/**
 * Phase 6.1 onAdCreated : Initialisation serveur des annonces.
 * Pose ownerTier, isOwnerVip, isOwnerVerified, isVipCorner, vérifie le paiement
 * ou applique le quota gratuit côté serveur.
 */
export const onAdCreated = onDocumentCreated(
  "ads/{adId}",
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const adId = event.params.adId;
    const adData = snap.data() || {};
    const userId = adData.userId;
    if (!userId) return;

    const db = getFirestore();
    const userDoc = await db.collection("users").doc(userId).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};

    const effective = computeEffectiveOwnerTier(userData);
    const isVip = isAdVipCornerEligible({
      ...adData,
      isVipCorner: effective.isOwnerVip ? true : undefined,
    });

    const isExempt = Boolean(
      userData.isExempt || userData.exemptFromPaymentAndKyc
    );
    // Quota standard = 0 (Décision D3)
    const quota = SUBSCRIPTION_QUOTAS[effective.ownerTier || "STANDARD"] ?? 0;

    // F1: Seules les annonces/comptes portant un préfixe explicite de test/démo sont marqués isTest
    const isTest = isExplicitTestAd(adId, userId);

    const updates: Record<string, unknown> = {
      ownerTier: effective.ownerTier,
      isOwnerVip: effective.isOwnerVip,
      isOwnerVerified: effective.isOwnerVerified,
      isVipCorner: isVip,
      isTest,
      searchKeywords: generateSearchKeywords(adData),
      updatedAt: new Date().toISOString(),
    };

    // S8 : Filtrer les URLs médias pour n'accepter que le bucket du projet sous le dossier du propriétaire
    if (Array.isArray(adData.images)) {
      const sanitizedImages = adData.images.filter(
        (u: unknown) =>
          typeof u === "string" &&
          extractOwnedStoragePath(u, userId, ["ads"]) !== null
      );
      if (sanitizedImages.length !== adData.images.length) {
        updates.images = sanitizedImages;
      }
    }
    if (
      adData.videoUrl &&
      extractOwnedStoragePath(adData.videoUrl, userId, ["videos"]) === null
    ) {
      updates.videoUrl = FieldValue.delete();
    }

    // S16 : Verrouiller contactName après validation KYC
    if (effective.isOwnerVerified && (userData.verifiedName || userData.name)) {
      updates.contactName = userData.verifiedName || userData.name;
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    // P7 : Vérification côté serveur du plafond d'annonces simultanées (3 / 4 / 7 / 10)
    let simultaneousLimitExceeded = false;
    if (!isExempt && !adData.paymentReference) {
      const maxSimultaneous =
        SIMULTANEOUS_AD_LIMITS[effective.ownerTier || "STANDARD"] ?? 3;
      const activeSnap = await db
        .collection("ads")
        .where("userId", "==", userId)
        .where("status", "in", ["ACTIVE", "PENDING_REVIEW"])
        .get();
      const otherCount = activeSnap.docs.filter((d) => d.id !== adId).length;
      if (otherCount >= maxSimultaneous) {
        simultaneousLimitExceeded = true;
      }
    }

    // B10: Validation stricte de durationDays contre PRICING_DURATIONS
    const rawDuration = Number(adData.durationDays);
    const durationDays =
      PRICING_DURATIONS[rawDuration] !== undefined && rawDuration > 0 && rawDuration <= 365
        ? rawDuration
        : 30;

    // B11: Si une référence de paiement est fournie, passer par resolveAdPayment
    if (adData.paymentReference) {
      const resolved = await resolveAdPayment(
        adId,
        userId,
        adData.paymentReference as string
      );

      if (!resolved.verified) {
        updates.status = "PENDING_PAYMENT";
        updates.paymentVerified = false;
        updates.moderationReason = resolved.failureReason || "PAIEMENT_REQUIS";
        updates.isFeatured = false;
        updates.featuredAt = null;
        updates.featuredUntil = null;
      } else {
        updates.paymentVerified = true;
        updates.durationDays = resolved.durationDays;
        updates.expiresAt = resolved.expiresAt;
        updates.paidAmount = resolved.paidAmount;
        updates.paymentMethod = resolved.paymentMethod;
        updates.transactionRef = resolved.transactionRef;

        // B18: Poser boostRequested, le décompte débutera à l'approbation
        if (resolved.boostRequested) {
          updates.boostRequested = true;
        }

        if (
          resolved.maxPhotos &&
          Array.isArray(adData.images) &&
          adData.images.length > resolved.maxPhotos
        ) {
          updates.images = adData.images.slice(0, resolved.maxPhotos);
        }

        // P5 : Retirer la vidéo si elle n'a pas été achetée
        if (!resolved.withVideo && !isExempt && adData.videoUrl) {
          updates.videoUrl = FieldValue.delete();
        }
      }
    } else if (isExempt) {
      // Utilisateur exempté : publication sans frais
      updates.paymentVerified = true;
      updates.paidAmount = 0;
      updates.durationDays = durationDays;
      updates.expiresAt = new Date(now + durationDays * 86400000).toISOString();
      if (adData.boostRequested || adData.withBoost) {
        updates.boostRequested = true;
      }
    } else if (simultaneousLimitExceeded) {
      updates.status = "PENDING_PAYMENT";
      updates.paymentVerified = false;
      updates.moderationReason = "QUOTA_SIMULTANE_ATTEINT";
      updates.isFeatured = false;
      updates.featuredAt = null;
      updates.featuredUntil = null;
    } else {
      // P6 : Vérification et décrémentation atomique du quota gratuit en transaction
      let isCoveredByQuota = false;
      if (quota > 0) {
        await db.runTransaction(async (tx) => {
          const uSnap = await tx.get(userDoc.ref);
          if (uSnap.exists) {
            const uData = uSnap.data() || {};
            const currentConsumed = Number(uData.consumedFreeAdsCount || 0);
            if (currentConsumed < quota) {
              tx.update(userDoc.ref, {
                consumedFreeAdsCount: FieldValue.increment(1),
                updatedAt: nowIso,
              });
              isCoveredByQuota = true;
            }
          }
        });
      }

      if (isCoveredByQuota) {
        // Inclus dans le quota d'abonnement actif (sans extras payants)
        updates.paymentVerified = true;
        updates.paidAmount = 0;
        updates.durationDays = durationDays;
        updates.expiresAt = new Date(now + durationDays * 86400000).toISOString();

        // P5 : Plafonner les photos selon le forfait (3, 4 ou 5) et retirer la vidéo
        const freePhotosAllowed =
          effective.ownerTier === "BUSINESS" ? 5 : effective.ownerTier === "ELITE" ? 4 : 3;
        if (Array.isArray(adData.images) && adData.images.length > freePhotosAllowed) {
          updates.images = adData.images.slice(0, freePhotosAllowed);
        }
        if (adData.videoUrl) {
          updates.videoUrl = FieldValue.delete();
        }
      } else {
        // Sans paiement et non couvert par un quota ou une exemption
        updates.status = "PENDING_PAYMENT";
        updates.paymentVerified = false;
        updates.moderationReason = "PAIEMENT_REQUIS";
        updates.isFeatured = false;
        updates.featuredAt = null;
        updates.featuredUntil = null;
      }
    }

    await snap.ref.update(updates);
  }
);

/**
 * Phase 5 - 1. Mise en pause du boost si une annonce active
 * repasse en modération.
 */
export const onAdStatusUpdated = onDocumentUpdated(
  "ads/{adId}",
  async (event) => {
    const before = event.data?.before?.data() || {};
    const after = event.data?.after?.data() || {};
    const updates: Record<string, unknown> = {};

    if (
      before.status === "ACTIVE" &&
      after.status === "PENDING_REVIEW" &&
      after.isFeatured
    ) {
      if (!after.featuredPausedAt) {
        updates.featuredPausedAt = new Date().toISOString();
      }
    }

    if (
      before.title !== after.title ||
      before.description !== after.description ||
      before.mainCategory !== after.mainCategory ||
      JSON.stringify(before.location) !== JSON.stringify(after.location)
    ) {
      updates.searchKeywords = generateSearchKeywords(after);
    }

    if (Object.keys(updates).length > 0) {
      await event.data?.after?.ref.update(updates);
    }
  }
);

/**
 * Phase 2 - 2. approveAd : Validation d'annonce par un administrateur.
 * Démarre le compteur de validité et le boost de 7 jours à la validation.
 */
export const approveAd = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    const isAdmin = await checkIsAdmin(request.auth.uid, request.auth);
    if (!isAdmin) {
      throw new HttpsError(
        "permission-denied",
        "Accès réservé aux administrateurs."
      );
    }

    const {adId} = request.data || {};
    if (!adId) {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
    }

    const db = getFirestore();
    const adRef = db.collection("ads").doc(String(adId));

    return await db.runTransaction(async (transaction) => {
      const adSnap = await transaction.get(adRef);
      if (!adSnap.exists) {
        throw new HttpsError("not-found", "Annonce introuvable.");
      }

      const ad = adSnap.data() || {};

      // B14: Garde de statut strict - seul PENDING_REVIEW est approuvable
      if (ad.status !== "PENDING_REVIEW") {
        throw new HttpsError(
          "failed-precondition",
          `Impossible d'approuver une annonce au statut ${ad.status}. Seul PENDING_REVIEW est autorisé.`
        );
      }

      // B14: Exiger paymentVerified === true
      if (ad.paymentVerified !== true) {
        throw new HttpsError(
          "failed-precondition",
          "Impossible d'approuver une annonce dont le paiement n'est pas vérifié."
        );
      }

      const now = Date.now();
      const nowIso = new Date(now).toISOString();

      if (ad.pendingExtension) {
        const base = Math.max(
          ad.expiresAt ? new Date(ad.expiresAt).getTime() : now,
          now
        );
        const maxExpiry = now + 365 * 86400000;
        const requestedDays = Math.min(
          Number(ad.pendingExtension.days) || 30,
          365
        );
        const computedExpiry = base + requestedDays * 86400000;
        const newExpiry = new Date(
          Math.min(computedExpiry, maxExpiry)
        ).toISOString();
        const effectiveAddedDays = Math.max(
          1,
          Math.round((new Date(newExpiry).getTime() - base) / 86400000)
        );

        transaction.update(adRef, {
          status: "ACTIVE",
          expiresAt: newExpiry,
          durationDays: Math.min(
            365,
            (Number(ad.durationDays) || 0) + effectiveAddedDays
          ),
          paymentMethod:
            ad.pendingExtension.operator || ad.paymentMethod || null,
          transactionRef:
            ad.pendingExtension.transactionRef || ad.transactionRef || null,
          pendingExtension: FieldValue.delete(),
          moderatedAt: nowIso,
          moderatedBy: request.auth!.uid,
          moderationReason: FieldValue.delete(),
          updatedAt: nowIso,
        });
      } else {
        // B3 & F2: Conserver expiresAt si publishedAt existe et expiresAt est dans le futur,
        // et restituer la durée de pause en modération (reviewPausedAt)
        let expiresAt: string;
        const publishedAt = ad.publishedAt || nowIso;
        if (ad.publishedAt && ad.expiresAt && new Date(ad.expiresAt).getTime() > now) {
          if (ad.reviewPausedAt) {
            const pausedMs = Math.max(0, now - new Date(ad.reviewPausedAt).getTime());
            const maxAllowed = now + MAX_VALIDITY_DAYS * 86400000;
            expiresAt = new Date(
              Math.min(maxAllowed, new Date(ad.expiresAt).getTime() + pausedMs)
            ).toISOString();
          } else {
            expiresAt = ad.expiresAt;
          }
        } else {
          const rawDuration = Number(ad.durationDays);
          const durationDays =
            PRICING_DURATIONS[rawDuration] !== undefined && rawDuration > 0 && rawDuration <= 365
              ? rawDuration
              : 30;
          expiresAt = new Date(now + durationDays * 86400000).toISOString();
        }

        const updates: Record<string, unknown> = {
          status: "ACTIVE",
          publishedAt,
          expiresAt,
          moderatedAt: nowIso,
          moderatedBy: request.auth!.uid,
          moderationReason: FieldValue.delete(),
          reviewPausedAt: FieldValue.delete(),
          updatedAt: nowIso,
        };

        // Si le boost était en pause pendant la re-modération, le prolonger
        if (ad.featuredPausedAt && ad.featuredUntil) {
          const pausedAtMs = new Date(ad.featuredPausedAt).getTime();
          const pauseDuration = Math.max(0, now - pausedAtMs);
          const newFeaturedUntil = new Date(
            new Date(ad.featuredUntil).getTime() + pauseDuration
          ).toISOString();
          updates.isFeatured = true;
          updates.featuredUntil = newFeaturedUntil;
          updates.featuredPausedAt = FieldValue.delete();
        } else if (ad.boostRequested || ad.withBoost) {
          // B18: Démarre le décompte de boost de 7 jours à l'approbation
          updates.isFeatured = true;
          updates.featuredAt = nowIso;
          updates.featuredUntil = new Date(now + 7 * 86400000).toISOString();
          updates.boostRequested = FieldValue.delete();
          updates.withBoost = FieldValue.delete();
        }

        transaction.update(adRef, updates);
      }

      // Journal d'audit serveur atomique pour la modération (B-13, S-10)
      const logRef = db.collection("moderation_logs").doc();
      transaction.set(logRef, {
        action: "APPROVE_AD",
        targetId: adId,
        adminId: request.auth!.uid,
        adminEmail: (request.auth!.token as any)?.email || null,
        adTitle: ad.title || "Sans titre",
        timestamp: FieldValue.serverTimestamp(),
      });

      // Notification utilisateur pour l'annonce validée (F3)
      if (ad.userId) {
        const notifId = `val_${adId}_${Date.now()}`;
        const notifRef = db.collection("user_notifications").doc(`${ad.userId}_${notifId}`);
        transaction.set(notifRef, {
          id: notifId,
          notifId,
          userId: ad.userId,
          type: "AD_VALIDATED",
          title: "Annonce validée et publiée !",
          message: `Votre annonce « ${ad.title || "Sans titre"} » a été validée par l'équipe de modération et est maintenant visible sur le portail public.`,
          adId,
          dispatchedAt: nowIso,
          timestamp: Date.now(),
          status: "DISPATCHED",
        });
      }

      return {success: true, adId};
    });

    return {success: true, adId};
  }
);

/**
 * Phase 2 - 3. boostAd : Activation d'un boost gratuit côté serveur.
 * Transaction Firestore garantissant l'intégrité du solde et la prolongation.
 */
export const boostAd = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentification requise pour booster une annonce."
      );
    }
    const {adId} = request.data || {};
    if (!adId) {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
    }

    const db = getFirestore();
    const adRef = db.collection("ads").doc(String(adId));
    const userRef = db.collection("users").doc(request.auth.uid);

    return await db.runTransaction(async (transaction) => {
      const adSnap = await transaction.get(adRef);
      if (!adSnap.exists) {
        throw new HttpsError("not-found", "Annonce introuvable.");
      }
      const ad = adSnap.data() || {};
      if (ad.userId !== request.auth!.uid) {
        throw new HttpsError(
          "permission-denied",
          "Vous n'êtes pas le propriétaire de cette annonce."
        );
      }
      if (ad.status !== "ACTIVE") {
        throw new HttpsError(
          "failed-precondition",
          "Seule une annonce active peut être boostée."
        );
      }
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      if (ad.expiresAt && new Date(ad.expiresAt).getTime() <= now) {
        throw new HttpsError(
          "failed-precondition",
          "Impossible de booster une annonce expirée."
        );
      }

      const userSnap = await transaction.get(userRef);
      const userData = userSnap.exists ? userSnap.data() || {} : {};
      const isExempt = Boolean(
        userData.isExempt ||
        userData.exemptFromPaymentAndKyc ||
        userData.subscriptionTier === "VIP"
      );
      const freeBoosts = Number(
        userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0
      );

      if (!isExempt && freeBoosts <= 0) {
        throw new HttpsError(
          "failed-precondition",
          "Solde de boosters gratuit insuffisant."
        );
      }

      if (!isExempt) {
        const nextBoosts = Math.max(0, freeBoosts - 1);
        transaction.update(userRef, {
          freeBoostsRemaining: nextBoosts,
          freeBoosts: nextBoosts,
          updatedAt: nowIso,
        });
      }

      const existingUntil = ad.featuredUntil ?
        new Date(ad.featuredUntil).getTime() : 0;
      const baseUntil = Math.max(existingUntil, now);

      // B29: Plafond de boost à 30 jours maximum à partir de maintenant ou expiration annonce
      const maxBoostLimit = Math.min(
        now + 30 * 86400000,
        ad.expiresAt ? new Date(ad.expiresAt).getTime() : now + 30 * 86400000
      );
      if (baseUntil >= maxBoostLimit) {
        throw new HttpsError(
          "failed-precondition",
          "Le cumul maximal de boost (30 jours) est déjà atteint pour cette annonce."
        );
      }
      const newFeaturedUntil = new Date(
        Math.min(baseUntil + 7 * 86400000, maxBoostLimit)
      ).toISOString();

      const adUpdates: Record<string, unknown> = {
        isFeatured: true,
        featuredUntil: newFeaturedUntil,
        updatedAt: nowIso,
      };
      if (!ad.isFeatured || !ad.featuredAt) {
        adUpdates.featuredAt = nowIso;
      }
      transaction.update(adRef, adUpdates);

      return {
        success: true,
        featuredUntil: newFeaturedUntil,
        freeBoostsRemaining: isExempt ?
          freeBoosts :
          Math.max(0, freeBoosts - 1),
      };
    });
  }
);

/**
 * Phase 2 - 5. syncOwnerTierOnUserChange : Mise à jour en cascade des annonces
 * lors de la modification de l'abonnement ou du statut KYC de l'utilisateur.
 */
export const syncOwnerTierOnUserChange = onDocumentUpdated(
  "users/{uid}",
  async (event) => {
    const before = event.data?.before?.data() || {};
    const after = event.data?.after?.data() || {};

    const tierChanged = before.subscriptionTier !== after.subscriptionTier;
    const expiryChanged =
      before.subscriptionExpiresAt !== after.subscriptionExpiresAt;
    const exemptChanged =
      before.isExempt !== after.isExempt ||
      before.exemptFromPaymentAndKyc !== after.exemptFromPaymentAndKyc;
    const kycChanged =
      before.idVerificationStatus !== after.idVerificationStatus ||
      before.isKycVerified !== after.isKycVerified;

    if (!tierChanged && !expiryChanged && !exemptChanged && !kycChanged) {
      return;
    }

    const effective = computeEffectiveOwnerTier(after);
    const db = getFirestore();
    const CHUNK_SIZE = 500;

    const adsSnap = await db
      .collection("ads")
      .where("userId", "==", event.params.uid)
      .where("status", "in", ["ACTIVE", "PENDING_REVIEW"])
      .get();

    for (let i = 0; i < adsSnap.docs.length; i += CHUNK_SIZE) {
      const chunk = adsSnap.docs.slice(i, i + CHUNK_SIZE);
      const batch = db.batch();
      chunk.forEach((d) => {
        const adData = d.data();
        const isVip = isAdVipCornerEligible({
          ...adData,
          isVipCorner: effective.isOwnerVip ? true : undefined,
        });
        batch.update(d.ref, {
          ownerTier: effective.ownerTier,
          isOwnerVip: effective.isOwnerVip,
          isOwnerVerified: effective.isOwnerVerified,
          isVipCorner: isVip,
          updatedAt: new Date().toISOString(),
        });
      });
      await batch.commit();
    }
  }
);

// registerView durci exporté depuis ./registerView (Annexe C, Étape 3.2 & 3.3)

/**
 * Phase 6.3 extendAdVip : Prolongation gratuite réservée aux abonnés Business actifs et membres VIP.
 */
export const extendAdVip = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    const {adId, days} = (request.data || {}) as { adId?: unknown; days?: unknown };
    if (!adId || typeof adId !== "string") {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
    }

    const db = getFirestore();
    const userDoc = await db.collection("users").doc(request.auth.uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};
    const isVipExempt = Boolean(
      userData.isExempt ||
      userData.exemptFromPaymentAndKyc ||
      userData.subscriptionTier === "VIP"
    );

    const isBusinessActive =
      userData.subscriptionTier === "BUSINESS" &&
      Boolean(
        userData.subscriptionExpiresAt &&
        new Date(userData.subscriptionExpiresAt).getTime() > Date.now()
      );

    // 6.3 Accepter le cas Business gratuit (devis à 0 pour un abonné Business actif)
    if (!isVipExempt && !isBusinessActive) {
      throw new HttpsError(
        "permission-denied",
        "La prolongation sans frais est réservée aux abonnés Business actifs et membres VIP."
      );
    }

    const adRef = db.collection("ads").doc(adId);
    const adSnap = await adRef.get();
    if (!adSnap.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const ad = adSnap.data() || {};
    if (ad.userId !== request.auth.uid) {
      throw new HttpsError("permission-denied", "Accès non autorisé.");
    }

    const adStatus = String(ad.status || "").toUpperCase();
    if (!EXTENDABLE_AD_STATUSES.includes(adStatus as any)) {
      throw new HttpsError(
        "failed-precondition",
        "Cette annonce ne peut pas être prolongée (statut non éligible)."
      );
    }

    const now = Date.now();
    const base = Math.max(
      ad.expiresAt ? new Date(ad.expiresAt).getTime() : now,
      now
    );
    const parsedDays = Number(days ?? 30);
    if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
      throw new HttpsError("invalid-argument", "Le nombre de jours doit être strictement positif.");
    }
    const requestedDays = Math.min(Math.floor(parsedDays), 365);
    const maxExpiry = now + 365 * 86400000;
    const computedExpiry = Math.min(base + requestedDays * 86400000, maxExpiry);
    const newExpiresAt = new Date(computedExpiry).toISOString();
    const effectiveAddedDays = Math.max(
      1,
      Math.round((computedExpiry - base) / 86400000)
    );

    const adUpdates: Record<string, unknown> = {
      expiresAt: newExpiresAt,
      durationDays: Math.min(
        365,
        (Number(ad.durationDays) || 0) + effectiveAddedDays
      ),
      lastExtendedAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };
    if (adStatus === "EXPIRED") {
      adUpdates.status = "ACTIVE";
    }

    await adRef.update(adUpdates);
    return {success: true, expiresAt: newExpiresAt};
  }
);

/**
 * Phase 6.2 requestExtension : Prolongation sécurisée par paiement validé ou compte gratuit.
 */
export const requestExtension = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    const {
      adId,
      days,
      paymentReference,
    } = (request.data || {}) as {
      adId?: unknown;
      days?: unknown;
      paymentReference?: unknown;
    };
    if (!adId || typeof adId !== "string") {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
    }

    const db = getFirestore();
    const userDoc = await db.collection("users").doc(request.auth.uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};

    const isVipExempt = Boolean(
      userData.isExempt ||
      userData.exemptFromPaymentAndKyc ||
      userData.subscriptionTier === "VIP"
    );
    const isBusinessActive =
      userData.subscriptionTier === "BUSINESS" &&
      Boolean(
        userData.subscriptionExpiresAt &&
        new Date(userData.subscriptionExpiresAt).getTime() > Date.now()
      );

    const adRef = db.collection("ads").doc(adId);
    const adSnap = await adRef.get();
    if (!adSnap.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const ad = adSnap.data() || {};
    if (ad.userId !== request.auth.uid) {
      throw new HttpsError("permission-denied", "Accès non autorisé.");
    }
    const adStatus = String(ad.status || "").toUpperCase();
    if (!EXTENDABLE_AD_STATUSES.includes(adStatus as any)) {
      throw new HttpsError(
        "failed-precondition",
        "Cette annonce ne peut pas être prolongée (statut non éligible)."
      );
    }

    // Gratuit pour Business actif et membres exemptés
    if (isVipExempt || isBusinessActive) {
      const now = Date.now();
      const base = Math.max(
        ad.expiresAt ? new Date(ad.expiresAt).getTime() : now,
        now
      );
      const parsedDays = Number(days ?? 30);
      if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
        throw new HttpsError("invalid-argument", "Le nombre de jours doit être strictement positif.");
      }
      const requestedDays = Math.min(Math.floor(parsedDays), 365);
      const maxExpiry = now + 365 * 86400000;
      const computedExpiry = Math.min(base + requestedDays * 86400000, maxExpiry);
      const newExpiresAt = new Date(computedExpiry).toISOString();
      const effectiveAddedDays = Math.max(
        1,
        Math.round((computedExpiry - base) / 86400000)
      );

      const adUpdates: Record<string, unknown> = {
        expiresAt: newExpiresAt,
        durationDays: Math.min(
          365,
          (Number(ad.durationDays) || 0) + effectiveAddedDays
        ),
        lastExtendedAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      };
      if (adStatus === "EXPIRED") {
        adUpdates.status = "ACTIVE";
      }

      await adRef.update(adUpdates);
      return {success: true, expiresAt: newExpiresAt};
    }

    // 6.2 Pour les autres utilisateurs : exige un paiement SUCCESS AD_EXTEND
    if (!paymentReference || typeof paymentReference !== "string") {
      throw new HttpsError(
        "failed-precondition",
        "Un paiement validé est requis pour prolonger cette annonce."
      );
    }

    // Consommation transactionnelle stricte pour éviter tout double usage ou replay (Correction 1)
    const payDocRef = db.collection("payments").doc(paymentReference);
    return await db.runTransaction(async (transaction) => {
      const paySnap = await transaction.get(payDocRef);
      if (!paySnap.exists) {
        throw new HttpsError("not-found", "Paiement de prolongation introuvable.");
      }
      const payData = paySnap.data() || {};
      if (
        payData.status !== "SUCCESS" ||
        payData.userId !== request.auth!.uid ||
        payData.productId !== "AD_EXTEND"
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Paiement non vérifié ou non conforme pour la prolongation."
        );
      }

      const payMeta = (payData.metadata as Record<string, unknown>) || {};
      if (payMeta.adId && payMeta.adId !== adId) {
        throw new HttpsError(
          "failed-precondition",
          "Ce paiement cible une autre annonce."
        );
      }

      if (payData.consumedByAdId) {
        throw new HttpsError(
          "failed-precondition",
          "Ce paiement a déjà été consommé pour prolonger une annonce."
        );
      }

      const extendDays = Number(payMeta.days || days || 30);
      const now = Date.now();
      const base = Math.max(
        ad.expiresAt ? new Date(ad.expiresAt).getTime() : now,
        now
      );
      const maxExpiry = now + 365 * 86400000;
      const computedExpiry = Math.min(base + extendDays * 86400000, maxExpiry);
      const newExpiresAt = new Date(computedExpiry).toISOString();
      const effectiveAddedDays = Math.max(
        1,
        Math.round((computedExpiry - base) / 86400000)
      );

      const adUpdates: Record<string, unknown> = {
        expiresAt: newExpiresAt,
        durationDays: Math.min(
          365,
          (Number(ad.durationDays) || 0) + effectiveAddedDays
        ),
        lastExtendedAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      };
      if (adStatus === "EXPIRED") {
        adUpdates.status = "ACTIVE";
      }

      transaction.update(adRef, adUpdates);
      transaction.update(payDocRef, {
        consumedByAdId: adId,
        updatedAt: new Date(now).toISOString(),
      });

      return {success: true, expiresAt: newExpiresAt};
    });
  }
);

/**
 * Phase 2 - 9. activateExemptSubscription : Activation d'abonnement
 * ou booster VIP.
 */
export const activateExemptSubscription = onCall(
  {cors: true},
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    const db = getFirestore();
    const userRef = db.collection("users").doc(request.auth.uid);
    const userSnap = await userRef.get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};

    const isExempt = Boolean(
      userData.isExempt || userData.exemptFromPaymentAndKyc
    );
    if (!isExempt) {
      throw new HttpsError(
        "permission-denied",
        "Action réservée aux comptes partenaires exemptés."
      );
    }

    const {type, tier, packCount} = request.data || {};
    const now = new Date();

    if (type === "SUBSCRIPTION") {
      const allowedTiers = ["PRO", "ELITE", "BUSINESS", "VIP"];
      const subTier = tier && allowedTiers.includes(tier) ? tier : "VIP";
      if (tier && !allowedTiers.includes(tier)) {
        throw new HttpsError("invalid-argument", `Tier invalide. Valeurs acceptées: ${allowedTiers.join(", ")}`);
      }

      await userRef.update({
        subscriptionTier: subTier,
        subscriptionStartedAt: now.toISOString(),
        subscriptionExpiresAt: new Date(
          now.getTime() + 365 * 86400000
        ).toISOString(),
        consumedFreeAdsCount: 0,
        updatedAt: now.toISOString(),
      });

      // Mettre à jour les annonces actives de l'utilisateur par lots <= 450 (B26)
      const adsSnap = await db
        .collection("ads")
        .where("userId", "==", request.auth.uid)
        .where("status", "in", ["ACTIVE", "PENDING_REVIEW"])
        .get();
      const CHUNK_SIZE = 450;
      for (let i = 0; i < adsSnap.docs.length; i += CHUNK_SIZE) {
        const chunk = adsSnap.docs.slice(i, i + CHUNK_SIZE);
        const batch = db.batch();
        chunk.forEach((d) => {
          batch.update(d.ref, {
            ownerTier: subTier,
            isOwnerVip: subTier === "VIP",
            isOwnerVerified: true,
            updatedAt: now.toISOString(),
          });
        });
        await batch.commit();
      }
    } else if (type === "BOOSTER_PACK") {
      const current = Number(userData.freeBoostsRemaining || 0);
      const requestedCount = Number(packCount);
      // B26 & D7: Validation stricte de packCount (refuser packCount <= 0 ou non numérique)
      if (isNaN(requestedCount) || requestedCount <= 0) {
        throw new HttpsError("invalid-argument", "Nombre de packs de boost invalide (doit être supérieur à 0).");
      }
      const count = Math.min(Math.min(requestedCount, 10), Math.max(0, 20 - current));
      await userRef.update({
        freeBoostsRemaining: Math.min(20, current + count),
        activeBoosterPack: "BOOST_EXEMPT",
        updatedAt: now.toISOString(),
      });
    } else {
      throw new HttpsError(
        "invalid-argument",
        "Type invalide (SUBSCRIPTION ou BOOSTER_PACK requis)."
      );
    }

    return {success: true};
  }
);

/**
 * S9 : Nettoyage automatique Storage lorsqu'une annonce est supprimée (par propriétaire ou admin).
 */
export const onAdDeleted = onDocumentDeleted("ads/{adId}", async (event) => {
  const ad = event.data?.data();
  if (!ad) return;
  const ownerUid = typeof ad.userId === "string" ? ad.userId : undefined;
  const files: unknown[] = [];
  if (Array.isArray(ad.images)) files.push(...ad.images);
  if (ad.videoUrl) files.push(ad.videoUrl);
  if (ad.cvUrl) files.push(ad.cvUrl);
  if (ad.jobDocUrl) files.push(ad.jobDocUrl);
  const autres = ad.autresEmploisData as Record<string, unknown> | undefined;
  if (autres?.cvUrl) files.push(autres.cvUrl);
  if (autres?.jobDocUrl) files.push(autres.jobDocUrl);
  await deleteOwnedStorageFiles(files, ownerUid, ["ads", "cvs", "videos"]);
});

/**
 * S13 : Liaison serveur du numéro de téléphone vérifié depuis Firebase Auth à la création du profil.
 */
export const onUserCreated = onDocumentCreated("users/{uid}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const uid = event.params.uid;
  try {
    const authUser = await getAuth().getUser(uid);
    const data = snap.data() || {};
    const updates: Record<string, unknown> = {};
    if (authUser.phoneNumber && data.phoneNumber !== authUser.phoneNumber) {
      updates.phoneNumber = authUser.phoneNumber;
      if (!data.contactPhone) {
        updates.contactPhone = authUser.phoneNumber;
      }
    }
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = new Date().toISOString();
      await snap.ref.update(updates);
    }
  } catch (err) {
    console.warn(`[onUserCreated] Liaison téléphone impossible pour ${uid}:`, err);
  }
});

/**
 * P3 & P10 : Permet de rattacher un paiement AD_PUBLISH validé à une annonce en PENDING_PAYMENT
 * (régularisation ou reprise après coupure post-paiement).
 */
export const attachAdPayment = onCall({cors: true}, async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentification requise.");
  }
  const {adId, paymentReference} = (request.data || {}) as {
    adId?: unknown;
    paymentReference?: unknown;
  };
  if (!adId || typeof adId !== "string" || !paymentReference || typeof paymentReference !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce et référence de paiement requis.");
  }

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);
  const adSnap = await adRef.get();
  if (!adSnap.exists) {
    throw new HttpsError("not-found", "Annonce introuvable.");
  }
  const adData = adSnap.data() || {};
  if (adData.userId !== request.auth.uid) {
    throw new HttpsError("permission-denied", "Vous n'êtes pas le propriétaire de cette annonce.");
  }
  if (adData.status !== "PENDING_PAYMENT") {
    throw new HttpsError("failed-precondition", "Seule une annonce en attente de paiement peut être régularisée.");
  }

  const resolved = await resolveAdPayment(adId, request.auth.uid, paymentReference);
  if (!resolved.verified) {
    throw new HttpsError("failed-precondition", resolved.failureReason || "Paiement non vérifié.");
  }

  const nowIso = new Date().toISOString();
  const updates: Record<string, unknown> = {
    status: "PENDING_REVIEW",
    paymentReference,
    paymentVerified: true,
    durationDays: resolved.durationDays,
    expiresAt: resolved.expiresAt,
    paidAmount: resolved.paidAmount,
    paymentMethod: resolved.paymentMethod,
    transactionRef: resolved.transactionRef,
    moderationReason: FieldValue.delete(),
    updatedAt: nowIso,
  };
  if (resolved.boostRequested) {
    updates.boostRequested = true;
  }
  if (resolved.maxPhotos && Array.isArray(adData.images) && adData.images.length > resolved.maxPhotos) {
    updates.images = adData.images.slice(0, resolved.maxPhotos);
  }
  if (!resolved.withVideo && adData.videoUrl) {
    updates.videoUrl = FieldValue.delete();
  }

  await adRef.update(updates);
  return {success: true, adId, status: "PENDING_REVIEW"};
});

export { setRole } from "./setRole";
export {
  rejectAd,
  suspendAd,
  deleteAd,
  approveKyc,
  rejectKyc,
  setSubscription,
  adjustBoosters,
  resolveReport,
  dismissReport,
  setExemption,
  rejectExtension,
  logKycView,
  banUser,
  getSignedDocumentUrl,
} from "./moderation";
export { registerView } from "./registerView";
export { isExplicitTestAd } from "./testAds";
export { syncAdViewCounters } from "./syncViewCounters";
export { reportAd } from "./reports";
export { resubmitAd } from "./resubmitAd";

/**
 * Synchronise chaque heure les compteurs de vues (`ad_counters/{adId}.views`)
 * vers `ads/{adId}.viewsCount` sans écrire dans `ads` à chaque vue.
 */
export const syncAdCounters = onSchedule("every 60 minutes", async () => {
  const db = getFirestore();
  await syncAdViewCounters(db);
});

// Phase Infobip 2FA : Authentification OTP SMS (Gabon +241 et pays autorisés)
export {
  getInfobipAdminConfig,
  saveInfobipAdminConfig,
  setupInfobip2faResources,
  testInfobipOtpSend,
  sendInfobipOtp,
  resendInfobipOtp,
  verifyInfobipOtp,
  getInfobipConfig,
} from "./infobip";


