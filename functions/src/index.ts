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
  SUBSCRIPTION_BOOSTS,
  MAX_BOOSTS,
  MAX_VALIDITY_DAYS,
} from "./pricing";
import {assertSuperAdmin, assertAnyAdmin, assertNotBanned, MOOV_PREFIXES, AIRTEL_PREFIXES} from "./adminAuth";
import {txWriteActivityLog, safeWriteActivityLog} from "./activityJournal";
import {
  enrollNewUserInWelcomePromo,
  loadPromotionsForPricing,
} from "./promotions";
import {
  ALLOWED_CORS_ORIGINS,
  getPublicSecurityConfig,
  invalidatePublicSecurityConfigCache,
  sanitizeHttpsPortalUrl,
  sanitizeContactPhones,
  sanitizeCvVisibility,
  SUPPORTED_AUTH_COUNTRY_CODES,
  sanitizeAllowedAuthCountries,
  verifyDynamicAppCheckIfEnabled,
} from "./securityHelpers";
import {
  txWriteUserNotification,
  safeWriteUserNotification,
  safeWriteAdminNotification,
  sendFcmPushToUser,
  resolvePushCategory,
  runHourlyAlertDigests,
} from "./notifications";
import {
  checkEmployerProofExpiry,
  isActiveVerifiedEmployer,
} from "./companies";
import {
  PaymentGatewayId,
  DEFAULT_PAYMENT_GATEWAY,
  MYPVIT_SECRETS,
  MyPvitConfigData,
  MyPvitOperatorCode,
  MyPvitWebhookPayload,
  getActivePaymentGateway,
  clearGatewaySelectionCache,
  getMyPvitConfig,
  clearMyPvitConfigCache,
  clearMyPvitDynamicSecretCache,
  isMyPvitConfigured,
  getMyPvitOperatorAvailability,
  resolveMyPvitOperatorCredentials,
  formatMyPvitCustomerNumber,
  generateMyPvitReference,
  buildMyPvitPaymentPayload,
  buildMyPvitLinkPayload,
  executeMyPvitPaymentPost,
  executeMyPvitLinkPost,
  mypvitFetch,
  resolveMyPvitEndpointUrl,
  resolveMyPvitSecret,
  mapMyPvitResult,
  verifyMyPvitWebhookSignature,
  queryMyPvitTransactionStatus,
} from "./mypvit";

export {
  PaymentGatewayId,
  DEFAULT_PAYMENT_GATEWAY,
  MyPvitConfigData,
  MyPvitOperatorCode,
  getActivePaymentGateway,
  clearGatewaySelectionCache,
  getMyPvitConfig,
  clearMyPvitConfigCache,
  clearMyPvitDynamicSecretCache,
  isMyPvitConfigured,
  getMyPvitOperatorAvailability,
  resolveMyPvitOperatorCredentials,
  formatMyPvitCustomerNumber,
  generateMyPvitReference,
  buildMyPvitPaymentPayload,
  buildMyPvitLinkPayload,
  mypvitFetch,
  resolveMyPvitEndpointUrl,
  resolveMyPvitSecret,
  mapMyPvitResult,
  verifyMyPvitWebhookSignature,
  queryMyPvitTransactionStatus,
};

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
    const countryPrefix = e164.startsWith("+237")
      ? "237"
      : e164.startsWith("+221")
        ? "221"
        : e164.startsWith("+223")
          ? "223"
          : e164.startsWith("+228")
            ? "228"
            : e164.startsWith("+233")
              ? "233"
              : e164.startsWith("+91")
                ? "91"
                : "";
    try {
      return await authAdmin.getUserByEmail(`${countryPrefix}${rawDigits}@bizbooster.ga`);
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
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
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
      chunk.forEach((doc) => {
        const d = doc.data() || {};
        const updates: Record<string, unknown> = {status: "EXPIRED", updatedAt: now};
        if (d.isFeatured && d.featuredUntil && new Date(d.featuredUntil).getTime() > nowMs) {
          updates.featuredPausedAt = now;
          updates.isFeatured = false;
        }
        batch.update(doc.ref, updates);
      });
      await batch.commit();
    }
    // ANOM-12 : Notification déterministe pour tous les propriétaires d'annonces expirées (sans troncature à 100)
    for (const docSnap of expiredDocs) {
      const d = docSnap.data() || {};
      const expKey = String(d.expiresAt || now).slice(0, 10);
      if (d.userId) {
        await safeWriteUserNotification(db, {
          userId: String(d.userId),
          notifId: `exp_${docSnap.id}_${expKey}`,
          type: "AD_EXPIRED",
          severity: "WARNING",
          title: "Annonce expirée",
          message: `Votre annonce « ${d.title || "Sans titre"} » est arrivée à échéance. Vous pouvez la prolonger depuis votre tableau de bord.`,
          targetType: "AD",
          targetId: docSnap.id,
          adId: docSnap.id,
          timestampMs: nowMs,
        });
      }
    }
    if (expiredDocs.length > 0) {
      await safeWriteActivityLog(db, {
        action: "ADS_EXPIRED_BATCH",
        category: "ADS",
        source: "SITE",
        severity: "INFO",
        sensitive: false,
        summary: `${expiredDocs.length} annonce(s) arrivée(s) à échéance expirée(s) automatiquement`,
        actorId: "SYSTEM_CRON",
        actorName: "Planificateur Automatique",
        actorRole: "SYSTEM",
        targetType: "SYSTEM",
        metadata: {
          count: expiredDocs.length,
          adIds: expiredDocs.slice(0, 20).map((d) => d.id),
        },
      });
    }
  } catch (errA) {
    console.error("[expireAds] Erreur étape A (expiration annonces):", errA);
  }

  // Étape A1: Avertissement proactif 24h avant expiration d'annonce
  try {
    const in24h = new Date(nowMs + 24 * 3600 * 1000).toISOString();
    const soonAdsSnap = await db
      .collection("ads")
      .where("status", "==", "ACTIVE")
      .where("expiresAt", ">", now)
      .where("expiresAt", "<=", in24h)
      .limit(200)
      .get();
    for (const dSnap of soonAdsSnap.docs) {
      const d = dSnap.data() || {};
      const expKey = String(d.expiresAt || "").slice(0, 10);
      if (d.userId && d.expiryWarningSentFor !== expKey) {
        await dSnap.ref.update({expiryWarningSentFor: expKey});
        await safeWriteUserNotification(db, {
          userId: String(d.userId),
          notifId: `exp_soon_${dSnap.id}_${expKey}`,
          type: "AD_EXPIRING_SOON",
          severity: "WARNING",
          title: "Expiration proche (< 24h)",
          message: `Votre annonce « ${d.title || "Sans titre"} » expire dans moins de 24 heures.`,
          targetType: "AD",
          targetId: dSnap.id,
          adId: dSnap.id,
          timestampMs: nowMs,
        });
      }
    }
  } catch (errWarnAd) {
    console.warn("[expireAds] Avertissement 24h annonces:", errWarnAd);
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
    for (const bDoc of expiredBoostsSnap.docs) {
      const d = bDoc.data() || {};
      if (d.userId) {
        await safeWriteUserNotification(db, {
          userId: String(d.userId),
          notifId: `boost_exp_${bDoc.id}_${String(d.featuredUntil || "").slice(0, 10)}`,
          type: "AD_BOOST_EXPIRED",
          severity: "INFO",
          title: "Mise en avant terminée",
          message: `Le boost de votre annonce « ${d.title || "Sans titre"} » est arrivé à son terme.`,
          targetType: "AD",
          targetId: bDoc.id,
          adId: bDoc.id,
          timestampMs: nowMs,
        });
      }
    }
  } catch (errA2) {
    console.error("[expireAds] Erreur étape A2 (expiration boosts):", errA2);
  }

  // Étape B0: Avertissement 3 jours avant échéance d'abonnement
  try {
    const in3Days = new Date(nowMs + 3 * 86400000).toISOString();
    const soonSubsSnap = await db
      .collection("users")
      .where("subscriptionTier", "in", ["PRO", "ELITE", "BUSINESS", "VIP"])
      .where("subscriptionExpiresAt", ">", now)
      .where("subscriptionExpiresAt", "<=", in3Days)
      .limit(200)
      .get();
    for (const uDoc of soonSubsSnap.docs) {
      const uData = uDoc.data() || {};
      if (uData.isExempt || uData.exemptFromPaymentAndKyc) continue;
      const expKey = String(uData.subscriptionExpiresAt || "").slice(0, 10);
      if (uData.subWarningSentFor !== expKey) {
        await uDoc.ref.update({subWarningSentFor: expKey});
        await safeWriteUserNotification(db, {
          userId: uDoc.id,
          notifId: `sub_soon_${uDoc.id}_${expKey}`,
          type: "SUBSCRIPTION_EXPIRING_SOON",
          severity: "WARNING",
          title: `Votre forfait ${uData.subscriptionTier} expire bientôt`,
          message: `Votre abonnement ${uData.subscriptionTier} arrive à échéance dans moins de 3 jours. Renouvelez-le pour préserver vos annonces et avantages.`,
          targetType: "SUBSCRIPTION",
          targetId: uDoc.id,
          timestampMs: nowMs,
        });
      }
    }
  } catch (errWarnSub) {
    console.warn("[expireAds] Avertissement 3j abonnements:", errWarnSub);
  }

  // Étape B: Détecter les utilisateurs dont l'abonnement mensuel a expiré (B9: isolée en try/catch)
  try {
    const expiredUsersSnap = await db
      .collection("users")
      .where("subscriptionTier", "in", ["PRO", "ELITE", "BUSINESS", "VIP"])
      .where("subscriptionExpiresAt", "<=", now)
      .get();

    for (const userDoc of expiredUsersSnap.docs) {
      const userData = userDoc.data() || {};

      // Ignore les partenaires exemptés lors des rétrogradations et suspensions (Phase 7)
      if (userData.isExempt || userData.exemptFromPaymentAndKyc) {
        continue;
      }

      const userId = userDoc.id;
      const prevTier = String(userData.subscriptionTier || "STANDARD");
      const scheduledTier =
        typeof userData.scheduledDowngradeTier === "string" &&
        ["PRO", "ELITE"].includes(userData.scheduledDowngradeTier)
          ? userData.scheduledDowngradeTier
          : null;
      const subExpKey = String(userData.subscriptionExpiresAt || now).slice(0, 10);

      // Quota Standard partagé (0 annonce gratuite pour Standard)
      const standardQuota = SUBSCRIPTION_QUOTAS.STANDARD ?? 0;
      const activeAdsSnap = await db
        .collection("ads")
        .where("userId", "==", userId)
        .where("status", "==", "ACTIVE")
        .get();

      // B23 & PUB-09: Ne suspendre QUE les annonces issues du quota gratuit
      // (flag explicite usedFreeQuota, ou repli legacy paidAmount === 0 si absent)
      const quotaEligibleAds = activeAdsSnap.docs.filter((d) => {
        const data = d.data();
        if (typeof data.usedFreeQuota === "boolean") {
          return data.usedFreeQuota === true;
        }
        return Number(data.paidAmount || 0) === 0;
      });

      let refundedBoosts = 0;
      let frozenBoosts = 0;
      const currentBoosts = Math.max(
        0,
        Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0)
      );
      let refundCapacity = Math.max(0, MAX_BOOSTS - currentBoosts);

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
            const ad = doc.data() || {};
            const upd: Record<string, unknown> = {
              status: "SUSPENDED",
              suspensionReason: "FORFAIT_EXPIRE_QUOTA",
              suspendedAt: now,
              updatedAt: now,
            };
            // Q7 : Lorsque l'abonnement expire, les boosters actifs sur les annonces du quota gratuit
            // sont redonnés à l'utilisateur (jusqu'au plafond de 20). En cas de plafond déjà atteint,
            // le boost est gelé pour éviter toute perte silencieuse.
            if (ad.isFeatured && ad.featuredUntil && new Date(ad.featuredUntil).getTime() > nowMs) {
              if (refundCapacity > 0) {
                refundCapacity--;
                refundedBoosts++;
                upd.isFeatured = false;
                upd.featuredUntil = FieldValue.delete();
                upd.featuredAt = FieldValue.delete();
                upd.featuredPausedAt = FieldValue.delete();
              } else {
                frozenBoosts++;
                upd.featuredPausedAt = now;
                upd.isFeatured = false;
              }
            }
            quotaBatch.update(doc.ref, upd);
          });
          await quotaBatch.commit();
        }
        const boostSummary =
          refundedBoosts > 0
            ? ` ${refundedBoosts} booster${refundedBoosts > 1 ? "s" : ""} actif${refundedBoosts > 1 ? "s" : ""} vous ${refundedBoosts > 1 ? "ont été recrédités" : "a été recrédité"}.`
            : "";
        const frozenSummary =
          frozenBoosts > 0
            ? ` ${frozenBoosts} boost${frozenBoosts > 1 ? "s" : ""} ${frozenBoosts > 1 ? "ont été gelés" : "a été gelé"} (plafond de 20 boosters atteint).`
            : "";
        await safeWriteUserNotification(db, {
          userId,
          notifId: `quota_susp_${userId}_${subExpKey}`,
          type: "AD_SUSPENDED",
          severity: "WARNING",
          title: `${excessDocs.length} annonce(s) mise(s) en pause`,
          message: `Suite à l'expiration de votre forfait ${prevTier}, ${excessDocs.length} annonce(s) issue(s) du quota ont été suspendues.${boostSummary}${frozenSummary}`,
          targetType: "SUBSCRIPTION",
          targetId: userId,
          timestampMs: nowMs,
        });
      }

      // B9 & Q4 (A) : Rétrograder en STANDARD APRÈS la suspension des annonces en excès,
      // nettoyer scheduledDowngradeTier et recréditer les boosters restitués (Q7).
      const userExpireUpdate: Record<string, unknown> = {
        subscriptionTier: "STANDARD",
        subscriptionExpiredAt: now,
        scheduledDowngradeTier: FieldValue.delete(),
        updatedAt: now,
      };
      if (refundedBoosts > 0) {
        const nextBoosts = Math.min(MAX_BOOSTS, currentBoosts + refundedBoosts);
        userExpireUpdate.freeBoostsRemaining = nextBoosts;
        userExpireUpdate.freeBoosts = nextBoosts;
      }
      await userDoc.ref.update(userExpireUpdate);

      // Q4 (A) : Inviter à souscrire au forfait souhaité si une rétrogradation avait été programmée
      const expiredMessage = scheduledTier
        ? `Votre abonnement ${prevTier} est arrivé à expiration. Votre compte est repassé au forfait Standard. Rendez-vous dans l'onglet Abonnements pour activer le forfait ${scheduledTier} que vous aviez sélectionné.`
        : `Votre abonnement ${prevTier} est arrivé à expiration. Votre compte est repassé au forfait Standard.`;

      await safeWriteUserNotification(db, {
        userId,
        notifId: `sub_exp_${userId}_${subExpKey}`,
        type: "SUBSCRIPTION_EXPIRED",
        severity: "WARNING",
        title: `Forfait ${prevTier} expiré`,
        message: expiredMessage,
        targetType: "SUBSCRIPTION",
        targetId: userId,
        timestampMs: nowMs,
      });

      // Mettre à jour ownerTier sur TOUTES les annonces de l'utilisateur rétrogradé
      const userRemainingAdsSnap = await db
        .collection("ads")
        .where("userId", "==", userId)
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

  // Étape C: Digest horaire des alertes catégories/recherches
  try {
    await runHourlyAlertDigests(db, nowMs);
  } catch (errC) {
    console.error("[expireAds] Erreur étape C (alert digest):", errC);
  }

  // Étape D: Expiration et délai de grâce (14j) des justificatifs Employeur / Entreprise
  try {
    await checkEmployerProofExpiry(db, nowMs);
  } catch (errD) {
    console.error("[expireAds] Erreur étape D (proof expiry):", errD);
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
 * Renvoie les capacités publiques de la passerelle active (sans exposer aucun secret).
 */
export const getPaymentGatewayCapabilities = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [
      ...MYPVIT_SECRETS,
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayDisbursementId,
    ],
  },
  async () => {
    const defaultGateway = await getActivePaymentGateway();
    if (defaultGateway === "mypvit") {
      const cfg = await getMyPvitConfig();
      return {
        defaultGateway: "mypvit" as PaymentGatewayId,
        isLive: cfg.isLive,
        operators: getMyPvitOperatorAvailability(cfg),
      };
    }

    const singpayCfg = await getSingPayConfig();
    return {
      defaultGateway: "singpay" as PaymentGatewayId,
      isLive: singpayCfg.isLive,
      operators: {
        AIRTEL_MONEY: true,
        MOOV_MONEY: MOOV_PAYMENT_ENABLED,
        VISA_MASTERCARD: false,
      },
    };
  }
);

/**
 * Renvoie la configuration de la passerelle au Super Admin (masquage strict des secrets).
 */
export const getGatewayConfig = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [
      ...MYPVIT_SECRETS,
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayWebhookSecret,
      singpayDisbursementId,
    ],
  },
  async (request) => {
    await assertSuperAdmin(request);
    const [defaultGateway, cfg, mypvitCfg] = await Promise.all([
      getActivePaymentGateway(),
      getSingPayConfig(),
      getMyPvitConfig(),
    ]);

    const maskedClientId = cfg.clientId
      ? (cfg.clientId.length > 4 ? `••••••••••••${cfg.clientId.slice(-4)}` : "••••")
      : "";
    const maskedDisbursementId = maskIdentifier(cfg.disbursementId);

    const projectId = process.env.GCLOUD_PROJECT || "bizbooster-gabon";
    const webhookUrl = `https://us-central1-${projectId}.cloudfunctions.net/singpayWebhook`;
    const mypvitWebhookUrl = `https://us-central1-${projectId}.cloudfunctions.net/mypvitWebhook`;

    return {
      defaultGateway,
      mypvit: {
        operationAccountCode: mypvitCfg.operationAccountCode,
        operationAccountCodeAirtel: mypvitCfg.operationAccountCodeAirtel,
        operationAccountCodeMoov: mypvitCfg.operationAccountCodeMoov,
        operationAccountCodeVisa: mypvitCfg.operationAccountCodeVisa,
        codeUrlPayment: mypvitCfg.codeUrlPayment,
        codeUrlStatus: mypvitCfg.codeUrlStatus,
        codeUrlSecret: mypvitCfg.codeUrlSecret,
        codeUrlLink: mypvitCfg.codeUrlLink,
        callbackUrlCode: mypvitCfg.callbackUrlCode,
        successRedirectionUrlCode: mypvitCfg.successRedirectionUrlCode,
        failedRedirectionUrlCode: mypvitCfg.failedRedirectionUrlCode,
        hasSecretPassword: Boolean(mypvitCfg.secretPassword),
        hasSecretPasswordAirtel: Boolean(mypvitCfg.secretPasswordAirtel),
        hasSecretPasswordMoov: Boolean(mypvitCfg.secretPasswordMoov),
        hasSecretPasswordVisa: Boolean(mypvitCfg.secretPasswordVisa),
        hasSecretKey: Boolean(mypvitCfg.secretKey),
        hasWebhookSecret: Boolean(mypvitCfg.webhookSecret),
        isConfigured: isMyPvitConfigured(mypvitCfg),
        operatorAvailability: getMyPvitOperatorAvailability(mypvitCfg),
        isLive: mypvitCfg.isLive,
        updatedAt: mypvitCfg.updatedAt || null,
        updatedBy: mypvitCfg.updatedBy || null,
        version: mypvitCfg.version || 1,
        webhookUrl: mypvitWebhookUrl,
      },
      // Compatibilité ascendante SingPay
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
 * Enregistre la configuration passerelle (myPvit par défaut + SingPay en repli) par le Super Admin.
 */
export const saveGatewayConfig = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [
      ...MYPVIT_SECRETS,
      singpayClientId,
      singpayClientSecret,
      singpayWalletId,
      singpayWebhookSecret,
      singpayDisbursementId,
    ],
  },
  async (request) => {
    const uid = await assertSuperAdmin(request);

    // Reconnexion récente exigée (max 10 minutes — fail-closed si auth_time absent)
    const authTime = Number(request.auth?.token?.auth_time || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!authTime || (nowSec - authTime > 600)) {
      throw new HttpsError(
        "failed-precondition",
        "reauth-required"
      );
    }

    const data = (request.data || {}) as {
      defaultGateway?: PaymentGatewayId;
      mypvit?: {
        operationAccountCode?: string;
        operationAccountCodeAirtel?: string;
        operationAccountCodeMoov?: string;
        operationAccountCodeVisa?: string;
        codeUrlPayment?: string;
        codeUrlStatus?: string;
        codeUrlSecret?: string;
        codeUrlLink?: string;
        callbackUrlCode?: string;
        successRedirectionUrlCode?: string;
        failedRedirectionUrlCode?: string;
        secretPassword?: string;
        secretPasswordAirtel?: string;
        secretPasswordMoov?: string;
        secretPasswordVisa?: string;
        secretKey?: string;
        isLive?: boolean;
        rotateWebhookSecret?: boolean;
      };
      clientId?: string;
      clientSecret?: string;
      walletId?: string;
      disbursementId?: string;
      isLive?: boolean;
      rotateWebhookSecret?: boolean;
    };

    const db = getFirestore();

    // Limite de débit : 10 enregistrements par heure (P11 : toujours autoriser l'arrêt d'urgence seul isLive=false)
    const isKillSwitchOnly =
      (data.isLive === false || data.mypvit?.isLive === false) &&
      !data.clientId &&
      !data.clientSecret &&
      !data.walletId &&
      !data.disbursementId &&
      !data.rotateWebhookSecret &&
      !data.mypvit?.operationAccountCode &&
      !data.mypvit?.operationAccountCodeAirtel &&
      !data.mypvit?.operationAccountCodeMoov &&
      !data.mypvit?.operationAccountCodeVisa &&
      !data.mypvit?.codeUrlPayment &&
      !data.mypvit?.codeUrlStatus &&
      !data.mypvit?.codeUrlSecret &&
      !data.mypvit?.codeUrlLink &&
      !data.mypvit?.callbackUrlCode &&
      !data.mypvit?.successRedirectionUrlCode &&
      !data.mypvit?.failedRedirectionUrlCode &&
      !data.mypvit?.secretPassword &&
      !data.mypvit?.secretPasswordAirtel &&
      !data.mypvit?.secretPasswordMoov &&
      !data.mypvit?.secretPasswordVisa &&
      !data.mypvit?.secretKey &&
      !data.mypvit?.rotateWebhookSecret &&
      data.defaultGateway === undefined;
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

    if (
      data.defaultGateway !== undefined &&
      data.defaultGateway !== "mypvit" &&
      data.defaultGateway !== "singpay"
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Passerelle par défaut invalide (mypvit ou singpay)."
      );
    }

    const projectId = process.env.GCLOUD_PROJECT || "bizbooster-gabon";
    const singpayWebhookBaseUrl = `https://us-central1-${projectId}.cloudfunctions.net/singpayWebhook`;
    const mypvitWebhookBaseUrl = `https://us-central1-${projectId}.cloudfunctions.net/mypvitWebhook`;

    let generatedWebhookUrl: string | null = null;
    let newSingPayWebhookSecret: string | null = null;
    if (data.rotateWebhookSecret === true) {
      newSingPayWebhookSecret = crypto.randomBytes(32).toString("hex");
      generatedWebhookUrl = `${singpayWebhookBaseUrl}?secret=${newSingPayWebhookSecret}`;
    }

    let generatedMypvitWebhookUrl: string | null = null;
    let newMypvitWebhookSecret: string | null = null;
    if (data.mypvit?.rotateWebhookSecret === true) {
      newMypvitWebhookSecret = crypto.randomBytes(32).toString("hex");
      generatedMypvitWebhookUrl = `${mypvitWebhookBaseUrl}?secret=${newMypvitWebhookSecret}`;
    }

    const validateOptField = (val: string | undefined, label: string, maxLen = 256) => {
      if (val !== undefined && val !== "") {
        validateNoControlOrWhitespace(val, label);
        if (val.length > maxLen) {
          throw new HttpsError("invalid-argument", `${label} trop long (max ${maxLen}).`);
        }
      }
    };

    // Validation SingPay
    validateOptField(data.clientId, "Client ID", 256);
    validateOptField(data.clientSecret, "Client Secret", 256);
    validateOptField(data.walletId, "Wallet ID", 128);

    let normalizedDisbursementId: string | undefined;
    if (data.disbursementId !== undefined && data.disbursementId !== "") {
      normalizedDisbursementId = validateDisbursementId(data.disbursementId);
    }

    // Validation myPvit
    if (data.mypvit) {
      validateOptField(data.mypvit.operationAccountCode, "Code Compte Opération myPvit", 128);
      validateOptField(data.mypvit.operationAccountCodeAirtel, "Code Compte Opération Airtel myPvit", 128);
      validateOptField(data.mypvit.operationAccountCodeMoov, "Code Compte Opération Moov myPvit", 128);
      validateOptField(data.mypvit.operationAccountCodeVisa, "Code Compte Opération Visa myPvit", 128);
      validateOptField(data.mypvit.codeUrlPayment, "Code URL Paiement myPvit", 128);
      validateOptField(data.mypvit.codeUrlStatus, "Code URL Statut myPvit", 128);
      validateOptField(data.mypvit.codeUrlSecret, "Code URL Secret myPvit", 128);
      validateOptField(data.mypvit.codeUrlLink, "Code URL Link myPvit", 128);
      validateOptField(data.mypvit.callbackUrlCode, "Code Callback URL myPvit", 128);
      validateOptField(data.mypvit.successRedirectionUrlCode, "Code URL Redirection Succès myPvit", 128);
      validateOptField(data.mypvit.failedRedirectionUrlCode, "Code URL Redirection Échec myPvit", 128);
      validateOptField(data.mypvit.secretPassword, "Mot de passe API myPvit", 256);
      validateOptField(data.mypvit.secretPasswordAirtel, "Mot de passe API Airtel myPvit", 256);
      validateOptField(data.mypvit.secretPasswordMoov, "Mot de passe API Moov myPvit", 256);
      validateOptField(data.mypvit.secretPasswordVisa, "Mot de passe API Visa myPvit", 256);
      validateOptField(data.mypvit.secretKey, "Clé secrète myPvit", 256);
    }

    const singpayConfigRef = db.collection("private_config").doc("singpay");
    const mypvitConfigRef = db.collection("private_config").doc("mypvit");
    const gatewaySelectRef = db.collection("private_config").doc("gateway");
    const nowIso = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const [singpaySnap, mypvitSnap, gatewaySnap] = await Promise.all([
        tx.get(singpayConfigRef),
        tx.get(mypvitConfigRef),
        tx.get(gatewaySelectRef),
      ]);

      const currentSingpay = singpaySnap.exists
        ? (singpaySnap.data() as SingPayConfigData)
        : ({} as Partial<SingPayConfigData>);
      const currentMypvit = mypvitSnap.exists
        ? (mypvitSnap.data() as MyPvitConfigData)
        : ({} as Partial<MyPvitConfigData>);

      const changedFields: string[] = [];

      // 1. Passerelle par défaut
      if (data.defaultGateway !== undefined) {
        const gwVersion = ((gatewaySnap.data()?.version as number) || 0) + 1;
        tx.set(
          gatewaySelectRef,
          {
            defaultGateway: data.defaultGateway,
            version: gwVersion,
            updatedAt: nowIso,
            updatedBy: uid,
          },
          {merge: true}
        );
        changedFields.push(`defaultGateway:${data.defaultGateway}`);
      }

      // 2. Configuration myPvit
      if (data.mypvit) {
        const mpUpdates: Record<string, unknown> = {
          version: ((currentMypvit.version as number) || 0) + 1,
          updatedAt: nowIso,
          updatedBy: uid,
        };
        const mp = data.mypvit;
        if (mp.operationAccountCode !== undefined) {
          mpUpdates.operationAccountCode = mp.operationAccountCode.trim();
          changedFields.push("mypvit.operationAccountCode");
        }
        if (mp.operationAccountCodeAirtel !== undefined) {
          mpUpdates.operationAccountCodeAirtel = mp.operationAccountCodeAirtel.trim();
          changedFields.push("mypvit.operationAccountCodeAirtel");
        }
        if (mp.operationAccountCodeMoov !== undefined) {
          mpUpdates.operationAccountCodeMoov = mp.operationAccountCodeMoov.trim();
          changedFields.push("mypvit.operationAccountCodeMoov");
        }
        if (mp.operationAccountCodeVisa !== undefined) {
          mpUpdates.operationAccountCodeVisa = mp.operationAccountCodeVisa.trim();
          changedFields.push("mypvit.operationAccountCodeVisa");
        }
        if (mp.codeUrlPayment !== undefined && mp.codeUrlPayment.trim() !== "") {
          mpUpdates.codeUrlPayment = mp.codeUrlPayment.trim();
          changedFields.push("mypvit.codeUrlPayment");
        }
        if (mp.codeUrlStatus !== undefined && mp.codeUrlStatus.trim() !== "") {
          mpUpdates.codeUrlStatus = mp.codeUrlStatus.trim();
          changedFields.push("mypvit.codeUrlStatus");
        }
        if (mp.codeUrlSecret !== undefined) {
          mpUpdates.codeUrlSecret = mp.codeUrlSecret.trim();
          changedFields.push("mypvit.codeUrlSecret");
        }
        if (mp.codeUrlLink !== undefined) {
          mpUpdates.codeUrlLink = mp.codeUrlLink.trim();
          changedFields.push("mypvit.codeUrlLink");
        }
        if (mp.callbackUrlCode !== undefined && mp.callbackUrlCode.trim() !== "") {
          mpUpdates.callbackUrlCode = mp.callbackUrlCode.trim();
          changedFields.push("mypvit.callbackUrlCode");
        }
        if (mp.successRedirectionUrlCode !== undefined) {
          mpUpdates.successRedirectionUrlCode = mp.successRedirectionUrlCode.trim();
          changedFields.push("mypvit.successRedirectionUrlCode");
        }
        if (mp.failedRedirectionUrlCode !== undefined) {
          mpUpdates.failedRedirectionUrlCode = mp.failedRedirectionUrlCode.trim();
          changedFields.push("mypvit.failedRedirectionUrlCode");
        }
        if (mp.secretPassword !== undefined && mp.secretPassword.trim() !== "") {
          mpUpdates.secretPassword = mp.secretPassword.trim();
          changedFields.push("mypvit.secretPassword");
        }
        if (mp.secretPasswordAirtel !== undefined && mp.secretPasswordAirtel.trim() !== "") {
          mpUpdates.secretPasswordAirtel = mp.secretPasswordAirtel.trim();
          changedFields.push("mypvit.secretPasswordAirtel");
        }
        if (mp.secretPasswordMoov !== undefined && mp.secretPasswordMoov.trim() !== "") {
          mpUpdates.secretPasswordMoov = mp.secretPasswordMoov.trim();
          changedFields.push("mypvit.secretPasswordMoov");
        }
        if (mp.secretPasswordVisa !== undefined && mp.secretPasswordVisa.trim() !== "") {
          mpUpdates.secretPasswordVisa = mp.secretPasswordVisa.trim();
          changedFields.push("mypvit.secretPasswordVisa");
        }
        if (mp.secretKey !== undefined && mp.secretKey.trim() !== "") {
          mpUpdates.secretKey = mp.secretKey.trim();
          changedFields.push("mypvit.secretKey");
        }
        if (mp.isLive !== undefined) {
          mpUpdates.isLive = Boolean(mp.isLive);
          changedFields.push("mypvit.isLive");
        }
        if (newMypvitWebhookSecret) {
          mpUpdates.webhookSecret = newMypvitWebhookSecret;
          changedFields.push("mypvit.webhookSecret");
        }
        tx.set(mypvitConfigRef, mpUpdates, {merge: true});
      }

      // 3. Configuration SingPay (maintenue pour compatibilité/repli)
      const hasSingPayChanges =
        (data.clientId !== undefined && data.clientId !== "") ||
        (data.clientSecret !== undefined && data.clientSecret !== "") ||
        (data.walletId !== undefined && data.walletId !== "") ||
        data.isLive !== undefined ||
        Boolean(newSingPayWebhookSecret) ||
        normalizedDisbursementId !== undefined;

      const singpayVersion = ((currentSingpay.version as number) || 0) + (hasSingPayChanges ? 1 : 0);
      let disbursementChanged = false;
      const oldDisbursementMasked = maskIdentifier(currentSingpay.disbursementId);
      let newDisbursementMasked = oldDisbursementMasked;

      if (hasSingPayChanges) {
        const spUpdates: Record<string, unknown> = {
          version: singpayVersion,
          updatedAt: nowIso,
          updatedBy: uid,
        };
        if (data.clientId !== undefined && data.clientId !== "") {
          spUpdates.clientId = data.clientId;
          changedFields.push("clientId");
        }
        if (data.clientSecret !== undefined && data.clientSecret !== "") {
          spUpdates.clientSecret = data.clientSecret;
          changedFields.push("clientSecret");
        }
        if (data.walletId !== undefined && data.walletId !== "") {
          spUpdates.walletId = data.walletId;
          changedFields.push("walletId");
        }
        if (data.isLive !== undefined) {
          spUpdates.isLive = Boolean(data.isLive);
          changedFields.push("isLive");
        }
        if (newSingPayWebhookSecret) {
          spUpdates.webhookSecret = newSingPayWebhookSecret;
          changedFields.push("webhookSecret");
        }
        if (normalizedDisbursementId !== undefined) {
          spUpdates.disbursementId = normalizedDisbursementId;
          changedFields.push("disbursementId");
          disbursementChanged = true;
          newDisbursementMasked = maskIdentifier(normalizedDisbursementId);
        }
        tx.set(singpayConfigRef, spUpdates, {merge: true});
      }

      // Ligne d'audit (sans aucune valeur secrète)
      const auditRef = db.collection("gateway_audit").doc();
      tx.set(auditRef, {
        at: nowIso,
        uid,
        changedFields,
        disbursementChanged,
        oldDisbursementMasked,
        newDisbursementMasked,
        version: singpayVersion || ((currentMypvit.version as number) || 0) + 1,
      });

      txWriteActivityLog(tx, db, {
        action: "GATEWAY_CONFIG_UPDATED",
        category: "SYSTEM",
        source: "ADMIN_PANEL",
        severity: "CRITICAL",
        sensitive: true,
        summary: `Configuration passerelle de paiement mise à jour (${changedFields.join(", ") || "paramètres"})`,
        actorId: uid,
        actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
        actorRole: "SUPER_ADMIN",
        targetType: "CONFIG",
        targetId: "payment_gateway",
        targetLabel: data.defaultGateway || "Passerelle Paiement",
        metadata: {
          changedFields,
          disbursementChanged,
          oldDisbursementMasked,
          newDisbursementMasked,
          version: singpayVersion || ((currentMypvit.version as number) || 0) + 1,
        },
      });

      return {
        success: true,
        version: singpayVersion || ((currentMypvit.version as number) || 0) + 1,
        changedFields,
        webhookUrl: generatedWebhookUrl,
        mypvitWebhookUrl: generatedMypvitWebhookUrl,
      };
    });

    clearSingPayConfigCache();
    clearMyPvitConfigCache();
    clearMyPvitDynamicSecretCache();
    clearGatewaySelectionCache();
    return result;
  }
);

/**
 * Migration ponctuelle depuis settings/payment_gateway vers private_config/singpay.
 */
export const migrateGatewayConfig = onCall(
  {cors: ALLOWED_CORS_ORIGINS},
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
  gateway?: PaymentGatewayId;
  providerStatus?: string;
  providerResult?: string | null;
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

    // 4.3 Contrôle strict du montant reçu :
    // - myPvit (owner_charge = CUSTOMER) : amount peut inclure des frais opérateur en sus, donc >= payment.amount
    // - Autres passerelles : égalité stricte
    if (outcome.status === "SUCCESS") {
      const expectedAmount = Number(payment.amount);
      const receivedRaw = outcome.amountReceived;
      const receivedNum = Number(receivedRaw);
      const isMyPvit = outcome.gateway === "mypvit" || payment.gateway === "mypvit";
      const missingOrInvalid =
        receivedRaw === undefined ||
        receivedRaw === null ||
        !Number.isFinite(receivedNum);
      const mismatch = isMyPvit
        ? receivedNum < expectedAmount
        : receivedNum !== expectedAmount;

      if (missingOrInvalid || mismatch) {
        console.warn(
          `settlePayment: Montant altéré ou absent pour ${paymentRefOrId}: attendu ${payment.amount}, reçu ${outcome.amountReceived}`
        );
        outcome.status = "NEEDS_REVIEW";
        outcome.errorReason = missingOrInvalid
          ? `Montant non retourné par la passerelle (attendu ${payment.amount} FCFA)`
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
      if (outcome.gateway) updates.gateway = outcome.gateway;
      if (outcome.providerStatus) updates.providerStatus = outcome.providerStatus;
      if (outcome.providerResult !== undefined) updates.providerResult = outcome.providerResult;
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
        txWriteActivityLog(tx, db, {
          action: "PAYMENT_FAILED",
          category: "PAYMENTS",
          source: "SITE",
          severity: "WARNING",
          sensitive: true,
          summary: `Paiement échoué (${payment.productId || "commande"}, ${payment.amount || 0} FCFA)`,
          actorId: (payment.userId as string) || null,
          targetType: "PAYMENT",
          targetId: paymentRefOrId,
          targetLabel: paymentRefOrId,
          reason: outcome.errorReason || null,
          metadata: {
            productId: payment.productId || null,
            amount: payment.amount ?? 0,
            gateway: outcome.gateway || payment.gateway || null,
          },
        });
        if (payment.userId) {
          txWriteUserNotification(tx, db, {
            userId: String(payment.userId),
            notifId: `pay_fail_${paymentRefOrId}`,
            type: "PAYMENT_FAILED",
            severity: "ERROR",
            title: "Paiement non abouti",
            message: `Votre paiement (${Number(payment.amount || 0)} FCFA) n'a pas pu être validé.`,
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            timestampMs: now.getTime(),
          });
        }
      } else if (outcome.status === "NEEDS_REVIEW") {
        console.warn(JSON.stringify({
          severity: "WARNING",
          alert: "PAYMENT_NEEDS_REVIEW",
          paymentRef: paymentRefOrId,
          errorReason: outcome.errorReason,
          singpayStatus: outcome.singpayStatus,
        }));
        txWriteActivityLog(tx, db, {
          action: "PAYMENT_NEEDS_REVIEW",
          category: "PAYMENTS",
          source: "SITE",
          severity: "CRITICAL",
          sensitive: true,
          summary: `Paiement en révision manuelle (${paymentRefOrId})`,
          actorId: (payment.userId as string) || null,
          targetType: "PAYMENT",
          targetId: paymentRefOrId,
          targetLabel: paymentRefOrId,
          reason: outcome.errorReason || null,
          metadata: {
            productId: payment.productId || null,
            expectedAmount: payment.amount ?? 0,
            amountReceived: outcome.amountReceived ?? null,
          },
        });
        const admNotifRef = db.collection("admin_notifications").doc(`pay_rev_${paymentRefOrId}`);
        tx.set(admNotifRef, {
          id: `pay_rev_${paymentRefOrId}`,
          audience: "SUPER_ADMIN",
          type: "PAYMENT_NEEDS_REVIEW",
          severity: "CRITICAL",
          title: `Paiement à vérifier (${paymentRefOrId})`,
          message: outcome.errorReason || "Incohérence détectée sur une transaction.",
          targetType: "PAYMENT",
          targetId: paymentRefOrId,
          isRead: false,
          readBy: null,
          readAt: null,
          dispatchedAt: nowIso,
          createdAt: FieldValue.serverTimestamp(),
          timestamp: now.getTime(),
          expireAt: new Date(now.getTime() + 90 * 86400000),
        });
        if (payment.userId) {
          txWriteUserNotification(tx, db, {
            userId: String(payment.userId),
            notifId: `pay_rev_${paymentRefOrId}`,
            type: "PAYMENT_NEEDS_REVIEW",
            severity: "WARNING",
            title: "Paiement en cours de vérification",
            message: "Votre transaction nécessite une vérification rapide par notre équipe support.",
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            timestampMs: now.getTime(),
          });
        }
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

    // Lire la promotion/coupon appliquée si applicable (LECTURE avant écritures)
    const appliedPromoId =
      typeof metadata.appliedPromoId === "string" ? metadata.appliedPromoId.trim() : "";
    let promoRef: FirebaseFirestore.DocumentReference | null = null;
    let promoExists = false;
    let promoData: Record<string, unknown> | null = null;
    if (appliedPromoId) {
      promoRef = db.collection("promotions").doc(appliedPromoId);
      const promoSnap = await tx.get(promoRef);
      promoExists = promoSnap.exists;
      promoData = promoSnap.exists ? (promoSnap.data() || {}) : null;
    }

    // ANOM-01 & Q-05 (A) : Revérification atomique des plafonds promotion / coupon dans la transaction.
    // On n'invalide pas isActive/startsAt/endsAt afin d'honorer la remise promise lors de l'initiation.
    if (appliedPromoId && promoExists && promoData) {
      const maxTotalUses = promoData.maxTotalUses !== undefined && promoData.maxTotalUses !== null
        ? Number(promoData.maxTotalUses)
        : null;
      const curTotalUses = Number(promoData.currentUsesCount || 0);
      const isWelcome = metadata.isWelcomeFirst100 === true || promoData.isWelcomeFirst100 === true;
      const prevUsageMap = (userData.promoUsageCounts as Record<string, number>) || {};
      const curUserUses = Number(prevUsageMap[appliedPromoId] || 0);
      const maxUserUses = promoData.maxUsesPerUser !== undefined && promoData.maxUsesPerUser !== null
        ? Number(promoData.maxUsesPerUser)
        : null;
      const welcomeRem = Math.max(0, Number(userData.welcomePromoRemainingAds ?? 0));

      if (
        (maxTotalUses !== null && curTotalUses >= maxTotalUses) ||
        (isWelcome && welcomeRem <= 0) ||
        (!isWelcome && maxUserUses !== null && curUserUses >= maxUserUses)
      ) {
        const promoErrReason = "Plafond de la promotion ou du code promo atteint au moment de la validation.";
        tx.set(paymentDocRef, {
          status: "NEEDS_REVIEW",
          attributed: false,
          errorReason: promoErrReason,
          updatedAt: nowIso,
        }, {merge: true});
        txWriteActivityLog(tx, db, {
          action: "PAYMENT_NEEDS_REVIEW",
          category: "PAYMENTS",
          source: "SITE",
          severity: "CRITICAL",
          sensitive: true,
          summary: `Paiement en révision : plafond promo dépassé (${paymentRefOrId})`,
          actorId: userId,
          targetType: "PAYMENT",
          targetId: paymentRefOrId,
          targetLabel: paymentRefOrId,
          reason: promoErrReason,
          metadata: {appliedPromoId, productId, amount: payment.amount ?? 0},
        });
        tx.set(db.collection("admin_notifications").doc(`pay_rev_${paymentRefOrId}`), {
          id: `pay_rev_${paymentRefOrId}`,
          audience: "SUPER_ADMIN",
          type: "PAYMENT_NEEDS_REVIEW",
          severity: "CRITICAL",
          title: `Paiement à vérifier (${paymentRefOrId})`,
          message: promoErrReason,
          targetType: "PAYMENT",
          targetId: paymentRefOrId,
          isRead: false,
          readBy: null,
          readAt: null,
          dispatchedAt: nowIso,
          createdAt: FieldValue.serverTimestamp(),
          timestamp: now.getTime(),
          expireAt: new Date(now.getTime() + 90 * 86400000),
        });
        txWriteUserNotification(tx, db, {
          userId,
          notifId: `pay_rev_${paymentRefOrId}`,
          type: "PAYMENT_NEEDS_REVIEW",
          severity: "WARNING",
          title: "Paiement en cours de vérification",
          message: "Le plafond de votre code promo a été atteint simultanément. Notre équipe vérifie votre transaction.",
          targetType: "PAYMENT",
          targetId: paymentRefOrId,
          timestampMs: now.getTime(),
        });
        return {success: false, status: "NEEDS_REVIEW", attributed: false};
      }
    }

    // ANOM-02 : Revérification atomique du quota gratuit et du solde de boosters dans la transaction
    if (productId === "AD_PUBLISH" && !metadata.requiresSubscription) {
      const effCheck = computeEffectiveOwnerTier(userData);
      const isExemptUser = Boolean(userData.isExempt || userData.exemptFromPaymentAndKyc);
      if (metadata.usesFreeQuota === true && !isExemptUser) {
        const tierQuota = SUBSCRIPTION_QUOTAS[effCheck.ownerTier] ?? 0;
        const consumed = Number(userData.consumedFreeAdsCount || 0);
        if (consumed >= tierQuota) {
          const quotaErr = "Quota d'annonces gratuites épuisé au moment de la validation.";
          tx.set(paymentDocRef, {
            status: "NEEDS_REVIEW",
            attributed: false,
            errorReason: quotaErr,
            updatedAt: nowIso,
          }, {merge: true});
          txWriteActivityLog(tx, db, {
            action: "PAYMENT_NEEDS_REVIEW",
            category: "PAYMENTS",
            source: "SITE",
            severity: "CRITICAL",
            sensitive: true,
            summary: `Paiement en révision : quota gratuit épuisé (${paymentRefOrId})`,
            actorId: userId,
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            targetLabel: paymentRefOrId,
            reason: quotaErr,
            metadata: {productId, amount: payment.amount ?? 0},
          });
          tx.set(db.collection("admin_notifications").doc(`pay_rev_${paymentRefOrId}`), {
            id: `pay_rev_${paymentRefOrId}`,
            audience: "SUPER_ADMIN",
            type: "PAYMENT_NEEDS_REVIEW",
            severity: "CRITICAL",
            title: `Paiement à vérifier (${paymentRefOrId})`,
            message: quotaErr,
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            isRead: false,
            readBy: null,
            readAt: null,
            dispatchedAt: nowIso,
            createdAt: FieldValue.serverTimestamp(),
            timestamp: now.getTime(),
            expireAt: new Date(now.getTime() + 90 * 86400000),
          });
          txWriteUserNotification(tx, db, {
            userId,
            notifId: `pay_rev_${paymentRefOrId}`,
            type: "PAYMENT_NEEDS_REVIEW",
            severity: "WARNING",
            title: "Paiement en cours de vérification",
            message: "Votre quota gratuit a été atteint simultanément. Notre équipe vérifie votre transaction.",
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            timestampMs: now.getTime(),
          });
          return {success: false, status: "NEEDS_REVIEW", attributed: false};
        }
      }
      if (metadata.boostSource === "FREE_BALANCE" && !isExemptUser) {
        const availableBoosts = Math.max(
          0,
          Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0)
        );
        if (availableBoosts < 1) {
          const boostErr = "Solde de boosters insuffisant au moment de la validation.";
          tx.set(paymentDocRef, {
            status: "NEEDS_REVIEW",
            attributed: false,
            errorReason: boostErr,
            updatedAt: nowIso,
          }, {merge: true});
          txWriteActivityLog(tx, db, {
            action: "PAYMENT_NEEDS_REVIEW",
            category: "PAYMENTS",
            source: "SITE",
            severity: "CRITICAL",
            sensitive: true,
            summary: `Paiement en révision : solde boosters insuffisant (${paymentRefOrId})`,
            actorId: userId,
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            targetLabel: paymentRefOrId,
            reason: boostErr,
            metadata: {productId, amount: payment.amount ?? 0},
          });
          tx.set(db.collection("admin_notifications").doc(`pay_rev_${paymentRefOrId}`), {
            id: `pay_rev_${paymentRefOrId}`,
            audience: "SUPER_ADMIN",
            type: "PAYMENT_NEEDS_REVIEW",
            severity: "CRITICAL",
            title: `Paiement à vérifier (${paymentRefOrId})`,
            message: boostErr,
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            isRead: false,
            readBy: null,
            readAt: null,
            dispatchedAt: nowIso,
            createdAt: FieldValue.serverTimestamp(),
            timestamp: now.getTime(),
            expireAt: new Date(now.getTime() + 90 * 86400000),
          });
          txWriteUserNotification(tx, db, {
            userId,
            notifId: `pay_rev_${paymentRefOrId}`,
            type: "PAYMENT_NEEDS_REVIEW",
            severity: "WARNING",
            title: "Paiement en cours de vérification",
            message: "Votre solde de boosters est insuffisant. Notre équipe vérifie votre transaction.",
            targetType: "PAYMENT",
            targetId: paymentRefOrId,
            timestampMs: now.getTime(),
          });
          return {success: false, status: "NEEDS_REVIEW", attributed: false};
        }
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
    if (outcome.gateway) paymentUpdates.gateway = outcome.gateway;
    if (outcome.providerStatus) paymentUpdates.providerStatus = outcome.providerStatus;
    if (outcome.providerResult !== undefined) paymentUpdates.providerResult = outcome.providerResult;
    if (outcome.singpayStatus) paymentUpdates.singpayStatus = outcome.singpayStatus;
    if (outcome.singpayResult !== undefined) paymentUpdates.singpayResult = outcome.singpayResult;
    if (outcome.amountReceived !== undefined) {
      paymentUpdates.amountReceived = outcome.amountReceived;
      const diff = Number(outcome.amountReceived) - Number(payment.amount);
      if ((outcome.gateway === "mypvit" || payment.gateway === "mypvit") && Number.isFinite(diff) && diff > 0) {
        paymentUpdates.operatorFeesReceived = diff;
      }
    }

    let hasUserUpdates = false;
    let hasAdUpdates = false;
    let dedicatedSubNotif: {title: string; message: string; type: string} | null = null;

    // Produit : SUB_PRO / SUB_ELITE / SUB_BUSINESS (Q3 renouvellement, Q5 proratisation < 7j, Q6 plafond 20)
    if (
      productId === "SUB_PRO" || productId === "PRO" ||
      productId === "SUB_ELITE" || productId === "ELITE" ||
      productId === "SUB_BUSINESS" || productId === "BUSINESS"
    ) {
      const tier = productId.replace("SUB_", "");
      const subAction = String(metadata.subscriptionAction || "NEW");
      const boostsToAdd =
        typeof metadata.boostsToCredit === "number"
          ? Math.max(0, metadata.boostsToCredit)
          : (SUBSCRIPTION_BOOSTS[tier] ?? 1);
      const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);
      const newBoosts = Math.min(MAX_BOOSTS, currentBoosts + boostsToAdd);
      const actuallyAdded = newBoosts - currentBoosts;
      const existingExpMs = parseTimestampMs(userData.subscriptionExpiresAt);

      userUpdates.subscriptionTier = tier;
      userUpdates.scheduledDowngradeTier = FieldValue.delete();

      if (subAction === "UPGRADE_SURPLUS") {
        // Q5 : Conserver la date de fin initiale et le quota déjà consommé, créditer seulement le différentiel de boosters
        const preservedExpMs = existingExpMs > now.getTime()
          ? existingExpMs
          : now.getTime() + 30 * 24 * 3600 * 1000;
        userUpdates.subscriptionExpiresAt = new Date(preservedExpMs).toISOString();
      } else if (subAction === "RENEWAL") {
        // Q3 (A) : Prolonger de +30 jours à partir de la date d'échéance active
        const baseExpMs = Math.max(existingExpMs, now.getTime());
        userUpdates.subscriptionExpiresAt = new Date(baseExpMs + 30 * 24 * 3600 * 1000).toISOString();
        userUpdates.consumedFreeAdsCount = 0;
      } else {
        userUpdates.subscriptionStartedAt = nowIso;
        userUpdates.subscriptionExpiresAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
        userUpdates.consumedFreeAdsCount = 0;
      }

      userUpdates.freeBoostsRemaining = newBoosts;
      userUpdates.freeBoosts = newBoosts;
      hasUserUpdates = true;

      const capNote = actuallyAdded < boostsToAdd
        ? ` (plafond de ${MAX_BOOSTS} boosters atteint : +${actuallyAdded} crédité)`
        : actuallyAdded > 0
          ? ` (+${actuallyAdded} booster${actuallyAdded > 1 ? "s" : ""})`
          : "";
      const expLabel = new Date(String(userUpdates.subscriptionExpiresAt)).toLocaleDateString("fr-FR");
      dedicatedSubNotif = {
        type: "SUBSCRIPTION_ACTIVATED",
        title: subAction === "RENEWAL"
          ? `Forfait ${tier} renouvelé !`
          : `Forfait ${tier} activé !`,
        message: `Votre forfait ${tier} est actif jusqu'au ${expLabel}${capNote}.`,
      };
      // Les annonces en pause restent en attente d'une réactivation manuelle gratuite
      // par l'utilisateur (via reactivateSuspendedAdFree) tant qu'elles entrent dans son quota.
    } else if (productId === "BOOST_SINGLE" || productId === "SINGLE") {
      // BOOST_SINGLE : Annonce ACTIVE non expirée mise en avant +7 jours (plafond 30j)
      const adStatus = String(adData?.status || "").toUpperCase();
      const adExpMs = adData?.expiresAt ? new Date(adData.expiresAt as string).getTime() : 0;
      const isAdLive = adStatus === "ACTIVE" && (!adExpMs || adExpMs > now.getTime());
      if (adRef && adData && (adData.userId === userId || !adData.userId) && isAdLive) {
        const currentUntil = adData.featuredUntil ? new Date(adData.featuredUntil as string).getTime() : 0;
        const baseUntil = Math.max(currentUntil, now.getTime());
        const maxBoostLimit = Math.min(
          now.getTime() + 30 * 24 * 3600 * 1000,
          adExpMs || (now.getTime() + 30 * 24 * 3600 * 1000)
        );
        const newFeaturedUntil = new Date(
          Math.min(baseUntil + 7 * 24 * 3600 * 1000, maxBoostLimit)
        ).toISOString();

        adUpdates.isFeatured = true;
        adUpdates.featuredAt = (adData.isFeatured && adData.featuredAt) ? adData.featuredAt : nowIso;
        adUpdates.featuredUntil = newFeaturedUntil;
        hasAdUpdates = true;
      } else {
        paymentUpdates.status = "NEEDS_REVIEW";
        paymentUpdates.attributed = false;
        paymentUpdates.errorReason = `Annonce non éligible au boost (statut: ${adStatus || "inconnu"}).`;
      }
    } else if (productId === "BOOST_5" || productId === "BOOST_10") {
      const count = productId === "BOOST_5" ? 5 : 10;
      const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);
      const adStatus = String(adData?.status || "").toUpperCase();
      const adExpMs = adData?.expiresAt ? new Date(adData.expiresAt as string).getTime() : 0;
      const isAdLive = Boolean(adRef && adData && adStatus === "ACTIVE" && (!adExpMs || adExpMs > now.getTime()));

      if (isAdLive && adData && (adData.userId === userId || !adData.userId)) {
        // Avec annonce active : mise en avant +7 jours (plafond 30j) et solde +(count - 1)
        const currentUntil = adData.featuredUntil ? new Date(adData.featuredUntil as string).getTime() : 0;
        const baseUntil = Math.max(currentUntil, now.getTime());
        const maxBoostLimit = Math.min(
          now.getTime() + 30 * 24 * 3600 * 1000,
          adExpMs || (now.getTime() + 30 * 24 * 3600 * 1000)
        );
        const newFeaturedUntil = new Date(
          Math.min(baseUntil + 7 * 24 * 3600 * 1000, maxBoostLimit)
        ).toISOString();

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
        // Sans annonce active : créditer le pack complet +count
        const newBoosts = Math.min(20, currentBoosts + count);
        userUpdates.freeBoostsRemaining = newBoosts;
        userUpdates.freeBoosts = newBoosts;
        userUpdates.activeBoosterPack = productId;
        hasUserUpdates = true;
      }
    } else if (productId === "AD_EXTEND") {
      // AD_EXTEND : jours des métadonnées assainies, max 365 jours (+ ANOM-16 propriété vérifiée)
      const days = Number(metadata.days || 0);
      const adStatus = String(adData?.status || "").toUpperCase();
      if (
        adRef &&
        adData &&
        (!adData.userId || adData.userId === userId) &&
        days > 0 &&
        EXTENDABLE_AD_STATUSES.includes(adStatus as any)
      ) {
        const currentExp = adData.expiresAt ? new Date(adData.expiresAt as string).getTime() : now.getTime();
        const baseTime = Math.max(currentExp, now.getTime());
        const maxAllowed = now.getTime() + 365 * 24 * 3600 * 1000;
        const targetTime = Math.min(maxAllowed, baseTime + days * 24 * 3600 * 1000);
        const effExt = computeEffectiveOwnerTier(userData);

        adUpdates.expiresAt = new Date(targetTime).toISOString();
        adUpdates.ownerTier = effExt.ownerTier;
        adUpdates.isOwnerVip = effExt.isOwnerVip;
        adUpdates.isOwnerVerified = effExt.isOwnerVerified;
        adUpdates.isEmployerVerified = isActiveVerifiedEmployer(userData);
        adUpdates.isVipCorner = isAdVipCornerEligible({
          ...adData,
          isVipCorner: effExt.isOwnerVip ? true : undefined,
        });
        if (adStatus === "EXPIRED") {
          adUpdates.status = "ACTIVE";
          if (adData.featuredPausedAt && adData.featuredUntil) {
            const pausedMs = Math.max(0, now.getTime() - new Date(adData.featuredPausedAt as string).getTime());
            adUpdates.isFeatured = true;
            adUpdates.featuredUntil = new Date(
              new Date(adData.featuredUntil as string).getTime() + pausedMs
            ).toISOString();
            adUpdates.featuredPausedAt = FieldValue.delete();
          }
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
      // AD_REACTIVATE : réactivation d'une annonce en pause suite à expiration d'abonnement (+ ANOM-16 propriété vérifiée)
      const adStatus = String(adData?.status || "").toUpperCase();
      const reason = String(adData?.suspensionReason || "");
      if (
        adRef &&
        adData &&
        (!adData.userId || adData.userId === userId) &&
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
        const effReact = computeEffectiveOwnerTier(userData);

        adUpdates.status = "ACTIVE";
        adUpdates.expiresAt = newExpiresAt;
        adUpdates.ownerTier = effReact.ownerTier;
        adUpdates.isOwnerVip = effReact.isOwnerVip;
        adUpdates.isOwnerVerified = effReact.isOwnerVerified;
        adUpdates.isEmployerVerified = isActiveVerifiedEmployer(userData);
        adUpdates.isVipCorner = isAdVipCornerEligible({
          ...adData,
          isVipCorner: effReact.isOwnerVip ? true : undefined,
        });
        adUpdates.suspensionReason = FieldValue.delete();
        adUpdates.suspendedAt = FieldValue.delete();
        adUpdates.reactivatedAt = nowIso;
        adUpdates.paidAmount = prevPaid + Math.max(paymentAmount, 0);
        adUpdates.paymentMethod = payment.operator || "AIRTEL_MONEY";
        adUpdates.transactionRef = payment.reference || paymentRefOrId;
        adUpdates.maxPhotos = Math.max(Number(adData.maxPhotos || 3), currentImagesCount);
        if (adData.featuredPausedAt && adData.featuredUntil) {
          const pausedMs = Math.max(0, now.getTime() - new Date(adData.featuredPausedAt as string).getTime());
          adUpdates.isFeatured = true;
          adUpdates.featuredUntil = new Date(
            new Date(adData.featuredUntil as string).getTime() + pausedMs
          ).toISOString();
          adUpdates.featuredPausedAt = FieldValue.delete();
        }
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
        const subAction = String(metadata.subscriptionAction || "NEW");
        const boostsToAdd =
          typeof metadata.boostsToCredit === "number"
            ? Math.max(0, metadata.boostsToCredit)
            : (SUBSCRIPTION_BOOSTS[tier] ?? 1);
        const currentBoosts = Number(userData.freeBoostsRemaining ?? userData.freeBoosts ?? 0);
        let finalBoosts = Math.min(MAX_BOOSTS, currentBoosts + boostsToAdd);
        if (metadata.withBoost) {
          finalBoosts = Math.max(0, finalBoosts - 1);
        }
        const existingExpMs = parseTimestampMs(userData.subscriptionExpiresAt);

        userUpdates.subscriptionTier = tier;
        userUpdates.scheduledDowngradeTier = FieldValue.delete();
        if (subAction === "UPGRADE_SURPLUS") {
          const preservedExpMs = existingExpMs > now.getTime()
            ? existingExpMs
            : now.getTime() + 30 * 24 * 3600 * 1000;
          userUpdates.subscriptionExpiresAt = new Date(preservedExpMs).toISOString();
        } else if (subAction === "RENEWAL") {
          const baseExpMs = Math.max(existingExpMs, now.getTime());
          userUpdates.subscriptionExpiresAt = new Date(baseExpMs + 30 * 24 * 3600 * 1000).toISOString();
          userUpdates.consumedFreeAdsCount = 0;
        } else {
          userUpdates.subscriptionStartedAt = nowIso;
          userUpdates.subscriptionExpiresAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
          userUpdates.consumedFreeAdsCount = 0;
        }
        userUpdates.freeBoostsRemaining = finalBoosts;
        userUpdates.freeBoosts = finalBoosts;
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

      // PUB-02 : Si le brouillon PENDING_PAYMENT existe déjà, le promouvoir atomiquement vers PENDING_REVIEW
      if (
        adRef &&
        adData &&
        String(adData.status || "").toUpperCase() === "PENDING_PAYMENT" &&
        (adData.userId === userId || !adData.userId)
      ) {
        const durationDays = Number(metadata.durationDays) || Number(adData.durationDays) || 30;
        const maxPhotos = Math.min(5, Math.max(3, Number(metadata.photoCount) || 3));
        const withVideo = Boolean(metadata.withVideo ?? metadata.hasVideo);
        const expiresAt = new Date(now.getTime() + durationDays * 86400000).toISOString();

        adUpdates.status = "PENDING_REVIEW";
        adUpdates.paymentReference = payment.reference || paymentRefOrId;
        adUpdates.paymentVerified = true;
        adUpdates.durationDays = durationDays;
        adUpdates.expiresAt = expiresAt;
        adUpdates.paidAmount = Number(payment.amount || 0);
        adUpdates.usedFreeQuota = Boolean(metadata.usesFreeQuota && !metadata.requiresSubscription);
        adUpdates.paymentMethod = payment.operator || null;
        adUpdates.transactionRef = payment.mypvitTransactionId || payment.singpayTransactionId || paymentRefOrId;
        adUpdates.maxPhotos = maxPhotos;
        adUpdates.hasVideo = withVideo;
        adUpdates.paidVideo = withVideo;
        adUpdates.moderationReason = FieldValue.delete();
        if (metadata.withBoost) {
          adUpdates.boostRequested = true;
        }
        if (Array.isArray(adData.images) && adData.images.length > maxPhotos) {
          adUpdates.images = adData.images.slice(0, maxPhotos);
        }
        if (!withVideo) {
          if (adData.videoUrl) {
            adUpdates.videoUrl = FieldValue.delete();
          }
          adUpdates.hasVideo = false;
        }
        hasAdUpdates = true;
        if (!adData.isTest) {
          const adAdmNotifRef = db.collection("admin_notifications").doc(`ad_pend_${adId}`);
          tx.set(adAdmNotifRef, {
            id: `ad_pend_${adId}`,
            audience: "ADMIN",
            type: "AD_PENDING_REVIEW",
            severity: "INFO",
            title: `Annonce à modérer : ${String(adData.title || "Sans titre").slice(0, 60)}`,
            message: `Catégorie : ${String(adData.mainCategory || "Autre")}.`,
            targetType: "AD",
            targetId: adId,
            isRead: false,
            readBy: null,
            readAt: null,
            dispatchedAt: nowIso,
            createdAt: FieldValue.serverTimestamp(),
            timestamp: now.getTime(),
            expireAt: new Date(now.getTime() + 90 * 86400000),
          });
        }
      }
    }

    // 2b. Décompte promotion / coupon consommé UNIQUEMENT si l'attribution réussit (ANOM-CRIT-04)
    const finalStatus = String(paymentUpdates.status || "SUCCESS");
    if (appliedPromoId && finalStatus === "SUCCESS") {
      const prevUsageMap = (userData.promoUsageCounts as Record<string, number>) || {};
      const prevPromoUses = Number(prevUsageMap[appliedPromoId] || 0);
      userUpdates.promoUsageCounts = {
        ...prevUsageMap,
        [appliedPromoId]: prevPromoUses + 1,
      };
      if (metadata.isWelcomeFirst100 === true) {
        const prevRem = Math.max(0, Number(userData.welcomePromoRemainingAds ?? 0));
        userUpdates.welcomePromoRemainingAds = Math.max(0, prevRem - 1);
      }
      hasUserUpdates = true;
    }

    // 3. ÉCRITURES ATOMIQUES
    if (hasUserUpdates) {
      tx.set(userRef, userUpdates, { merge: true });
    }
    if (hasAdUpdates && adRef) {
      tx.set(adRef, adUpdates, { merge: true });
    }
    if (promoRef && promoExists && finalStatus === "SUCCESS") {
      tx.update(promoRef, {
        currentUsesCount: FieldValue.increment(1),
        updatedAt: nowIso,
      });
    }
    tx.set(paymentDocRef, paymentUpdates, { merge: true });

    if (finalStatus === "NEEDS_REVIEW") {
      const reviewReason = String(paymentUpdates.errorReason || "Attribution impossible lors de la confirmation.");
      txWriteActivityLog(tx, db, {
        action: "PAYMENT_NEEDS_REVIEW",
        category: "PAYMENTS",
        source: "SITE",
        severity: "CRITICAL",
        sensitive: true,
        summary: `Paiement en révision manuelle (${productId}, ${paymentRefOrId})`,
        actorId: userId,
        actorName: (userData.name as string) || null,
        actorRole: (userData.role as string) || "USER",
        targetType: "PAYMENT",
        targetId: paymentRefOrId,
        targetLabel: paymentRefOrId,
        reason: reviewReason,
        metadata: {
          productId,
          adId: adId || null,
          amount: Number(payment.amount || 0),
          appliedPromoId: appliedPromoId || null,
          gateway: outcome.gateway || payment.gateway || null,
        },
      });
      tx.set(db.collection("admin_notifications").doc(`pay_rev_${paymentRefOrId}`), {
        id: `pay_rev_${paymentRefOrId}`,
        audience: "SUPER_ADMIN",
        type: "PAYMENT_NEEDS_REVIEW",
        severity: "CRITICAL",
        title: `Paiement à vérifier (${paymentRefOrId})`,
        message: reviewReason,
        targetType: "PAYMENT",
        targetId: paymentRefOrId,
        isRead: false,
        readBy: null,
        readAt: null,
        dispatchedAt: nowIso,
        createdAt: FieldValue.serverTimestamp(),
        timestamp: now.getTime(),
        expireAt: new Date(now.getTime() + 90 * 86400000),
      });
      txWriteUserNotification(tx, db, {
        userId,
        notifId: `pay_rev_${paymentRefOrId}`,
        type: "PAYMENT_NEEDS_REVIEW",
        severity: "WARNING",
        title: "Paiement en cours de vérification",
        message: "Votre transaction a bien été reçue mais nécessite une vérification par notre équipe support.",
        targetType: "PAYMENT",
        targetId: paymentRefOrId,
        timestampMs: now.getTime(),
      });
    } else {
      txWriteActivityLog(tx, db, {
        action: "PAYMENT_SUCCESS",
        category: "PAYMENTS",
        source: "SITE",
        severity: "INFO",
        sensitive: true,
        summary: `Paiement validé (${productId}, ${Number(payment.amount || 0)} FCFA${
          appliedPromoId ? `, promo ${metadata.appliedPromoCode || metadata.appliedPromoName || appliedPromoId}` : ""
        })`,
        actorId: userId,
        actorName: (userData.name as string) || null,
        actorRole: (userData.role as string) || "USER",
        targetType: "PAYMENT",
        targetId: paymentRefOrId,
        targetLabel: paymentRefOrId,
        metadata: {
          productId,
          adId: adId || null,
          amount: Number(payment.amount || 0),
          originalAmount: metadata.originalAmount ?? payment.amount ?? 0,
          discountFcfa: metadata.discountFcfa ?? 0,
          appliedPromoId: appliedPromoId || null,
          appliedPromoCode: metadata.appliedPromoCode || null,
          gateway: outcome.gateway || payment.gateway || null,
        },
      });
      if (dedicatedSubNotif) {
        txWriteUserNotification(tx, db, {
          userId,
          notifId: `sub_ok_${paymentRefOrId}`,
          type: dedicatedSubNotif.type,
          severity: "SUCCESS",
          title: dedicatedSubNotif.title,
          message: dedicatedSubNotif.message,
          targetType: "SUBSCRIPTION",
          targetId: userId,
          timestampMs: now.getTime(),
        });
      }
      txWriteUserNotification(tx, db, {
        userId,
        notifId: `pay_ok_${paymentRefOrId}`,
        type: "PAYMENT_SUCCESS",
        severity: "SUCCESS",
        title: "Paiement confirmé !",
        message: `Votre paiement de ${Number(payment.amount || 0)} FCFA (${productId}) a été validé.`,
        targetType: "PAYMENT",
        targetId: paymentRefOrId,
        adId: adId || null,
        timestampMs: now.getTime(),
      });
    }

    return {
      success: finalStatus === "SUCCESS",
      status: finalStatus,
      attributed: Boolean(paymentUpdates.attributed),
    };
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
  adData?: Record<string, unknown> | null,
  promoContext?: {
    activePromotions?: PriceContext["activePromotions"];
    requestedCoupon?: PriceContext["requestedCoupon"];
    couponLookupError?: PriceContext["couponLookupError"];
  }
): PriceContext {
  const isExempt = Boolean(
    userData.isExempt || userData.exemptFromPaymentAndKyc
  );

  const rawTier = String(userData.subscriptionTier || "STANDARD").toUpperCase();
  let effectiveTier = ["PRO", "ELITE", "BUSINESS", "VIP"].includes(rawTier)
    ? (rawTier === "VIP" ? "BUSINESS" : rawTier)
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
    welcomePromoEligible: Boolean(userData.welcomePromoEligible),
    welcomePromoRemainingAds: Math.max(0, Number(userData.welcomePromoRemainingAds || 0)),
    welcomePromoDiscountPercent:
      typeof userData.welcomePromoDiscountPercent === "number" &&
      userData.welcomePromoDiscountPercent > 0
        ? userData.welcomePromoDiscountPercent
        : undefined,
    promoUsageCounts: (userData.promoUsageCounts as Record<string, number>) || {},
    activePromotions: promoContext?.activePromotions,
    requestedCoupon: promoContext?.requestedCoupon,
    couponLookupError: promoContext?.couponLookupError,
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
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
    const db = getFirestore();
    await verifyDynamicAppCheckIfEnabled(request, db);

    const {productId, metadata} = (request.data || {}) as {
      productId?: unknown;
      metadata?: Record<string, unknown>;
    };

    if (!productId || typeof productId !== "string") {
      throw new HttpsError("invalid-argument", "Produit requis.");
    }

    const userDoc = await db.collection("users").doc(uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};
    const isSuperOrAdmin =
      request.auth!.token.role === "SUPER_ADMIN" ||
      request.auth!.token.role === "SUPER ADMIN" ||
      request.auth!.token.role === "ADMIN" ||
      userData.role === "SUPER_ADMIN" ||
      userData.role === "SUPER ADMIN" ||
      userData.role === "ADMIN";

    // Limite anti-énumération des codes promo sur previewQuote (max 20 essais / 10 min par compte)
    if (metadata && typeof metadata.couponCode === "string" && metadata.couponCode.trim().length > 0 && !isSuperOrAdmin) {
      const rateRef = db.collection("quote_rate_limits").doc(uid);
      const nowMs = Date.now();
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(rateRef);
        const rData = snap.exists ? snap.data() || {} : {};
        const windowStart = Number(rData.windowStart || 0);
        const inWindow = nowMs - windowStart < 10 * 60 * 1000;
        const count = inWindow ? Number(rData.count || 0) : 0;
        if (count >= 20) {
          throw new HttpsError(
            "resource-exhausted",
            "Trop de tentatives de codes promo. Patientez quelques minutes avant de réessayer."
          );
        }
        tx.set(rateRef, {
          windowStart: inWindow ? windowStart : nowMs,
          count: count + 1,
          updatedAt: new Date(nowMs).toISOString(),
        });
      });
    }

    let adData: Record<string, unknown> | null = null;
    const cleanAdId =
      metadata && typeof metadata.adId === "string" ? metadata.adId.trim() : "";
    if (cleanAdId) {
      const adDoc = await db.collection("ads").doc(cleanAdId).get();
      if (adDoc.exists) {
        adData = adDoc.data() || null;
        if (adData && adData.userId !== uid && !isSuperOrAdmin) {
          throw new HttpsError("permission-denied", "Cette annonce ne vous appartient pas.");
        }
      }
    }

    if (productId === "AD_REACTIVATE") {
      assertReactivatableAd(adData);
    }

    const promoContext = await loadPromotionsForPricing(db, metadata?.couponCode);
    const priceContext = buildPriceContext(userData, adData, promoContext);
    try {
      const quote = quoteOrder(productId, metadata, priceContext);
      return {
        productId: quote.productId,
        amount: quote.amount,
        lines: quote.lines,
        metadata: quote.metadata,
        appliedPromo: quote.appliedPromo || null,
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
 * 4. Passerelle de Paiement Unifiée (myPvit par défaut + SingPay en repli)
 */
const PAYMENT_CALLABLE_SECRETS = [
  ...MYPVIT_SECRETS,
  singpayClientId,
  singpayClientSecret,
  singpayWalletId,
  singpayDisbursementId,
];

async function handleInitiatePayment(request: {
  auth?: { uid?: string; token?: Record<string, unknown> };
  app?: unknown;
  rawRequest?: { headers?: Record<string, string | string[] | undefined> };
  data?: unknown;
}) {
  // Exiger une session connectée et non bannie (ANOM-ELE-14)
  const callerUid = await assertNotBanned(request.auth);
  const dbPre = getFirestore();
  await verifyDynamicAppCheckIfEnabled(request, dbPre);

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

  const activeGateway = await getActivePaymentGateway();
  const mypvitCfg = activeGateway === "mypvit" ? await getMyPvitConfig() : null;
  const singpayCfg = activeGateway === "singpay" ? await getSingPayConfig() : null;

  // 3.7 Interrupteur isLive : si faux, refuser immédiatement
  const isLive = activeGateway === "mypvit" ? mypvitCfg!.isLive : singpayCfg!.isLive;
  if (isLive === false) {
    throw new HttpsError(
      "unavailable",
      "Les paiements sont temporairement suspendus."
    );
  }

  const requestedOperator: MyPvitOperatorCode =
    operator === "VISA_MASTERCARD"
      ? "VISA_MASTERCARD"
      : operator === "AIRTEL_MONEY"
        ? "AIRTEL_MONEY"
        : "MOOV_MONEY";

  if (activeGateway === "singpay") {
    if (requestedOperator === "VISA_MASTERCARD") {
      throw new HttpsError(
        "failed-precondition",
        "Le paiement par carte Visa / Mastercard nécessite la passerelle myPvit."
      );
    }
    if (requestedOperator === "MOOV_MONEY" && !MOOV_PAYMENT_ENABLED) {
      throw new HttpsError(
        "failed-precondition",
        "Le paiement Moov Money est temporairement en standby. Veuillez utiliser Airtel Money."
      );
    }
  } else if (mypvitCfg) {
    const availability = getMyPvitOperatorAvailability(mypvitCfg);
    if (!availability[requestedOperator]) {
      const label =
        requestedOperator === "VISA_MASTERCARD"
          ? "Visa / Mastercard (compte opération + URLs Link/redirection)"
          : requestedOperator === "AIRTEL_MONEY"
            ? "Airtel Money (compte opération)"
            : "Moov Money (compte opération)";
      throw new HttpsError(
        "failed-precondition",
        `L'opérateur ${label} n'est pas encore configuré sur myPvit.`
      );
    }
  }

  let rawDigits = "";
  if (requestedOperator !== "VISA_MASTERCARD") {
    if (!phoneNumber) {
      throw new HttpsError("invalid-argument", "Numéro de téléphone requis.");
    }
    rawDigits = normalizeGabonPhone(String(phoneNumber)).rawDigits;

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
  } else if (phoneNumber) {
    const candidateDigits = normalizeGabonPhone(String(phoneNumber)).rawDigits;
    if (/^\d{8}$/.test(candidateDigits)) {
      rawDigits = candidateDigits;
    }
  }

  const db = getFirestore();
  const userDoc = await db.collection("users").doc(callerUid).get();
  const userData = userDoc.exists ? userDoc.data() || {} : {};

  // 3.2 Contrôle de l'annonce si metadata.adId est présent (P0)
  let adData: Record<string, unknown> | null = null;
  const cleanAdId =
    metadata && typeof metadata.adId === "string" ? metadata.adId.trim() : "";
  if (cleanAdId) {
    const adDoc = await db.collection("ads").doc(cleanAdId).get();
    const isSuperOrAdmin =
      request.auth?.token?.role === "SUPER_ADMIN" ||
      request.auth?.token?.role === "SUPER ADMIN" ||
      request.auth?.token?.role === "ADMIN" ||
      userData.role === "SUPER_ADMIN" ||
      userData.role === "SUPER ADMIN" ||
      userData.role === "ADMIN";

    const check = validateAdTargetForPayment(
      productId,
      cleanAdId,
      adDoc.exists,
      adDoc.exists ? (adDoc.data() || {}) : null,
      callerUid,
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

  // 3.2 & 3.3 Construire le contexte et devis via quoteOrder (avec promotions et coupons)
  const promoContext = await loadPromotionsForPricing(db, metadata?.couponCode);
  const priceContext = buildPriceContext(userData, adData, promoContext);
  let quote: Quote;
  try {
    quote = quoteOrder(productId, metadata, priceContext);
  } catch (err) {
    if (err instanceof PricingError) {
      throw new HttpsError("invalid-argument", err.message);
    }
    throw err;
  }

  if (
    quote.amount <= 0 &&
    !priceContext.isExempt &&
    !quote.metadata.usesFreeQuota &&
    !quote.metadata.appliedPromoId &&
    quote.productId !== "AD_EXTEND"
  ) {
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

  // 3.4 Idempotence : myPvit exige alphanumérique <= 20 caractères ; SingPay garde BZB_<uid8>_<hash12>
  const rawKey =
    typeof idempotencyKey === "string" && idempotencyKey.trim()
      ? idempotencyKey.trim()
      : crypto.randomUUID();
  const uid8 = callerUid.slice(0, 8);
  const keyHash = crypto
    .createHash("sha256")
    .update(rawKey)
    .digest("hex")
    .slice(0, 12);
  const serverReference =
    activeGateway === "mypvit"
      ? generateMyPvitReference(callerUid, rawKey)
      : `BZB_${uid8}_${keyHash}`;

  const resolvedDigits = /^\d{8}$/.test(rawDigits)
    ? rawDigits
    : (() => {
        const profileDigits = normalizeGabonPhone(String(userData.phoneNumber || "")).rawDigits;
        return /^\d{8}$/.test(profileDigits) ? profileDigits : "74000000";
      })();

  const clientMsisdn =
    activeGateway === "mypvit"
      ? formatMyPvitCustomerNumber(resolvedDigits)
      : formatSingPayClientMsisdn(resolvedDigits);
  const maskedClientPhone =
    requestedOperator === "VISA_MASTERCARD" && !rawDigits
      ? "CARTE"
      : maskNumber(clientMsisdn);
  const configVersion =
    activeGateway === "mypvit"
      ? (mypvitCfg!.version || 1)
      : (singpayCfg!.version || 1);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();

  // P12 : Les commandes à 0 FCFA (exonéré, quota gratuit, prolongation Business, coupon 100%)
  // respectent désormais l'idempotence et payment_locks (ANOM-ELE-09).
  if (quote.amount <= 0) {
    const zeroPayRef = db.collection("payments").doc(serverReference);
    const zeroLockHash = crypto
      .createHash("sha256")
      .update(`${callerUid}:${quote.productId}:${String(quote.metadata.adId || "GLOBAL")}`)
      .digest("hex")
      .slice(0, 32);
    const zeroLockRef = db.collection("payment_locks").doc(zeroLockHash);
    const zeroNowMs = Date.now();
    const zeroState = await db.runTransaction(async (tx) => {
      const [existingSnap, lockSnap] = await Promise.all([
        tx.get(zeroPayRef),
        tx.get(zeroLockRef),
      ]);
      if (existingSnap.exists) {
        const d = existingSnap.data() || {};
        if (d.userId !== callerUid) {
          throw new HttpsError("already-exists", "Référence de paiement déjà utilisée.");
        }
        return {
          alreadyExists: true,
          status: String(d.status || "INITIATING"),
          amount: Number(d.amount || 0),
          lines: d.lines || quote.lines,
          expiresAt: d.expiresAt || expiresAt,
        };
      }
      if (lockSnap.exists) {
        const lockData = lockSnap.data() || {};
        const lockExpMs = Number(lockData.expiresAtMs || 0);
        const lockedRef = String(lockData.reference || "");
        if (lockExpMs > zeroNowMs && lockedRef && lockedRef !== serverReference) {
          const lockedPaySnap = await tx.get(db.collection("payments").doc(lockedRef));
          const lockedSt = lockedPaySnap.exists ? String(lockedPaySnap.data()?.status || "") : "";
          if (lockedSt === "INITIATING" || lockedSt === "PENDING") {
            throw new HttpsError(
              "already-exists",
              "Un paiement est déjà en cours pour cette demande. Veuillez patienter ou vérifier votre téléphone."
            );
          }
        }
      }
      tx.set(zeroLockRef, {
        userId: callerUid,
        reference: serverReference,
        productId: quote.productId,
        adId: quote.metadata.adId || null,
        expiresAtMs: zeroNowMs + 60 * 1000,
        expireAt: new Date(zeroNowMs + 24 * 3600 * 1000),
        updatedAt: nowIso,
      });
      tx.set(zeroPayRef, {
        reference: serverReference,
        gateway: activeGateway,
        userId: callerUid,
        productId: quote.productId,
        metadata: quote.metadata,
        amount: 0,
        lines: quote.lines,
        operator: requestedOperator,
        clientPhoneMasked: maskedClientPhone,
        status: "INITIATING",
        attributed: false,
        configVersion,
        createdAt: nowIso,
        updatedAt: nowIso,
        expiresAt,
      });
      return {alreadyExists: false, status: "INITIATING", amount: 0, lines: quote.lines, expiresAt};
    });
    if (zeroState.alreadyExists && zeroState.status === "SUCCESS") {
      return {
        reference: serverReference,
        amount: zeroState.amount,
        expiresAt: zeroState.expiresAt,
        lines: zeroState.lines,
        operator: requestedOperator,
        gateway: activeGateway,
        status: "SUCCESS",
      };
    }
    const settleZero = await settlePayment(serverReference, {
      status: "SUCCESS",
      gateway: activeGateway,
      providerStatus: "ZeroAmount",
      providerResult: "SUCCESS",
      singpayStatus: "ZeroAmount",
      singpayResult: "SUCCESS",
      amountReceived: 0,
    });
    if (settleZero.status !== "SUCCESS") {
      throw new HttpsError(
        "failed-precondition",
        "Votre commande gratuite n'a pas pu être validée (plafond atteint ou solde insuffisant). Veuillez recharger la page."
      );
    }
    return {
      reference: serverReference,
      amount: 0,
      expiresAt,
      lines: quote.lines,
      operator: requestedOperator,
      gateway: activeGateway,
      status: "SUCCESS",
    };
  }

  // P12 : Limite de débit par numéro cible (ou utilisateur pour carte) (max 5 pushs / 15 min)
  const rateLimitDocId =
    requestedOperator === "VISA_MASTERCARD"
      ? `user_${callerUid}`
      : `msisdn_${resolvedDigits}`;
  const targetRateRef = db.collection("payment_rate_limits").doc(rateLimitDocId);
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
      expireAt: new Date(nowMs + 24 * 3600 * 1000),
    });
  });

  const paymentRef = db.collection("payments").doc(serverReference);
  // ANOM-10 : Verrou atomique par (userId, productId, adId) pour éliminer la fenêtre TOCTOU
  const lockHash = crypto
    .createHash("sha256")
    .update(`${callerUid}:${quote.productId}:${String(quote.metadata.adId || "GLOBAL")}`)
    .digest("hex")
    .slice(0, 32);
  const lockRef = db.collection("payment_locks").doc(lockHash);

  // Vérification d'idempotence, verrou anti-doublon et création INITIATING dans une transaction unique
  const idempotencyCheck = await db.runTransaction(async (tx) => {
    const [snap, lockSnap] = await Promise.all([
      tx.get(paymentRef),
      tx.get(lockRef),
    ]);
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
          gateway: d.gateway || activeGateway,
          status: d.status,
          checkoutUrl: (d.checkoutUrl as string | undefined) || undefined,
        };
      } else {
        throw new HttpsError("already-exists", "Référence de paiement déjà utilisée.");
      }
    }

    if (lockSnap.exists) {
      const lockData = lockSnap.data() || {};
      const lockExpMs = Number(lockData.expiresAtMs || 0);
      const lockedRef = String(lockData.reference || "");
      if (lockExpMs > nowMs && lockedRef && lockedRef !== serverReference) {
        const lockedPaySnap = await tx.get(db.collection("payments").doc(lockedRef));
        const lockedSt = lockedPaySnap.exists ? String(lockedPaySnap.data()?.status || "") : "";
        if (lockedSt === "INITIATING" || lockedSt === "PENDING") {
          throw new HttpsError(
            "already-exists",
            "Un paiement est déjà en cours pour cette demande. Veuillez patienter ou vérifier votre téléphone."
          );
        }
      }
    }

    tx.set(lockRef, {
      userId: callerUid,
      reference: serverReference,
      productId: quote.productId,
      adId: quote.metadata.adId || null,
      expiresAtMs: nowMs + 3 * 60 * 1000,
      expireAt: new Date(nowMs + 24 * 3600 * 1000),
      updatedAt: nowIso,
    });

    // 3.5 Créer payments/{ref} en INITIATING avant l'appel passerelle
    tx.set(paymentRef, {
      reference: serverReference,
      gateway: activeGateway,
      userId: callerUid,
      productId: quote.productId,
      metadata: quote.metadata,
      amount: quote.amount,
      lines: quote.lines,
      operator: requestedOperator,
      clientPhoneMasked: maskedClientPhone,
      status: "INITIATING",
      attributed: false,
      configVersion,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt,
    });

    txWriteActivityLog(tx, db, {
      action: "PAYMENT_INITIATED",
      category: "PAYMENTS",
      source: "SITE",
      severity: "INFO",
      sensitive: true,
      summary: `Paiement initié (${quote.productId}, ${quote.amount} FCFA via ${requestedOperator})`,
      actorId: callerUid,
      actorName: (userData.name as string) || null,
      actorRole: (userData.role as string) || "USER",
      targetType: "PAYMENT",
      targetId: serverReference,
      targetLabel: serverReference,
      metadata: {
        productId: quote.productId,
        amount: quote.amount,
        operator: requestedOperator,
        gateway: activeGateway,
        adId: quote.metadata.adId || null,
        appliedPromoId: quote.metadata.appliedPromoId || null,
        appliedPromoCode: quote.metadata.appliedPromoCode || null,
        discountFcfa: quote.metadata.discountFcfa || 0,
      },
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
      gateway: idempotencyCheck.gateway,
      status: idempotencyCheck.status,
      checkoutUrl: idempotencyCheck.checkoutUrl,
    };
  }

  // -------------------------------------------------------------------------
  // FLUX A : PASSERELLE MYPVIT (PAR DÉFAUT)
  // -------------------------------------------------------------------------
  if (activeGateway === "mypvit" && mypvitCfg) {
    const opCreds = resolveMyPvitOperatorCredentials(mypvitCfg, requestedOperator);
    if (!isMyPvitConfigured(mypvitCfg) || !opCreds.operationAccountCode) {
      await paymentRef.update({
        status: "FAILED",
        errorReason: "Identifiants myPvit non configurés sur le serveur.",
        updatedAt: new Date().toISOString(),
      });
      throw new HttpsError(
        "failed-precondition",
        "Identifiants myPvit non configurés sur le serveur."
      );
    }

    try {
      if (requestedOperator === "VISA_MASTERCARD") {
        const linkPayload = buildMyPvitLinkPayload({
          amount: quote.amount,
          reference: serverReference,
          rawDigits: resolvedDigits,
          operationAccountCode: opCreds.operationAccountCode,
          callbackUrlCode: mypvitCfg.callbackUrlCode,
          successRedirectionUrlCode: mypvitCfg.successRedirectionUrlCode,
          failedRedirectionUrlCode: mypvitCfg.failedRedirectionUrlCode,
          freeInfo: quote.productId,
        });

        const linkRes = await executeMyPvitLinkPost(
          mypvitCfg,
          linkPayload,
          20000,
          opCreds.secretPassword
        );
        const linkJson = linkRes.data;
        const rawRespStatus = String(linkJson?.status || "").trim().toUpperCase();
        if (
          !linkRes.ok ||
          !linkRes.checkoutUrl ||
          rawRespStatus === "FAILED" ||
          rawRespStatus === "ERROR"
        ) {
          const errorMsg =
            linkJson?.message ||
            linkJson?.error ||
            linkRes.rawText ||
            `Erreur lien myPvit Visa/Mastercard code HTTP ${linkRes.statusCode}`;

          await paymentRef.update({
            status: "FAILED",
            errorReason: errorMsg,
            providerStatus: rawRespStatus || String(linkRes.statusCode),
            mypvitOperationAccountCode: opCreds.operationAccountCode,
            updatedAt: new Date().toISOString(),
          });

          throw new HttpsError("internal", `myPvit: ${errorMsg}`);
        }

        const mypvitTxId = String(
          linkJson?.reference ||
            linkJson?.reference_id ||
            linkJson?.transactionId ||
            linkJson?.transaction_id ||
            ""
        ).trim();

        await db.runTransaction(async (transaction) => {
          const pSnap = await transaction.get(paymentRef);
          if (!pSnap.exists) return;
          const currentSt = String(pSnap.data()?.status || "INITIATING").toUpperCase();
          if (currentSt === "INITIATING") {
            transaction.update(paymentRef, {
              status: "PENDING",
              mypvitTransactionId: mypvitTxId,
              mypvitOperationAccountCode: opCreds.operationAccountCode,
              checkoutUrl: linkRes.checkoutUrl,
              providerStatus: rawRespStatus || "PENDING",
              providerResult: linkJson?.status_code ? String(linkJson.status_code) : null,
              updatedAt: new Date().toISOString(),
            });
          }
        });

        return {
          reference: serverReference,
          amount: quote.amount,
          expiresAt,
          lines: quote.lines,
          operator: requestedOperator,
          gateway: "mypvit" as PaymentGatewayId,
          checkoutUrl: linkRes.checkoutUrl,
        };
      }

      const mypvitPayload = buildMyPvitPaymentPayload({
        amount: quote.amount,
        reference: serverReference,
        operator: requestedOperator,
        rawDigits: resolvedDigits,
        operationAccountCode: opCreds.operationAccountCode,
        callbackUrlCode: mypvitCfg.callbackUrlCode,
        freeInfo: quote.productId,
      });

      const postRes = await executeMyPvitPaymentPost(
        mypvitCfg,
        mypvitPayload,
        20000,
        opCreds.secretPassword
      );
      const responseJson = postRes.data;
      const rawRespStatus = String(responseJson?.status || "").trim().toUpperCase();
      if (!postRes.ok || rawRespStatus === "FAILED" || rawRespStatus === "ERROR") {
        const errorMsg =
          responseJson?.message ||
          responseJson?.error ||
          postRes.rawText ||
          `Erreur myPvit code HTTP ${postRes.statusCode}`;

        await paymentRef.update({
          status: "FAILED",
          errorReason: errorMsg,
          providerStatus: rawRespStatus || String(postRes.statusCode),
          mypvitOperationAccountCode: opCreds.operationAccountCode,
          updatedAt: new Date().toISOString(),
        });

        throw new HttpsError("internal", `myPvit: ${errorMsg}`);
      }

      const mypvitTxId = String(
        responseJson?.reference_id ||
          responseJson?.transactionId ||
          responseJson?.transaction_id ||
          ""
      ).trim();

      // Remarque : même si /rest retourne status="SUCCESS" pour l'accusé d'envoi USSD,
      // la transaction passe en PENDING jusqu'à confirmation finale via webhook ou GET /status.
      await db.runTransaction(async (transaction) => {
        const pSnap = await transaction.get(paymentRef);
        if (!pSnap.exists) return;
        const currentSt = String(pSnap.data()?.status || "INITIATING").toUpperCase();
        if (currentSt === "INITIATING") {
          transaction.update(paymentRef, {
            status: "PENDING",
            mypvitTransactionId: mypvitTxId,
            mypvitOperationAccountCode: opCreds.operationAccountCode,
            providerStatus: rawRespStatus || "PENDING",
            providerResult: responseJson?.status_code ? String(responseJson.status_code) : null,
            updatedAt: new Date().toISOString(),
          });
        }
      });

      return {
        reference: serverReference,
        amount: quote.amount,
        expiresAt,
        lines: quote.lines,
        operator: requestedOperator,
        gateway: "mypvit" as PaymentGatewayId,
      };
    } catch (err: unknown) {
      if (err instanceof HttpsError) {
        throw err;
      }
      const e = err as Error;
      // P1 : Conserver en PENDING lors d'un timeout ou erreur réseau vers myPvit pour réconciliation
      await paymentRef.update({
        status: "PENDING",
        errorReason: e.message || "Erreur de communication myPvit (vérification en cours)",
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
      throw new HttpsError("internal", `myPvit: ${e.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // FLUX B : PASSERELLE SINGPAY (REPLI / SECONDAIRE)
  // -------------------------------------------------------------------------
  const cfg = singpayCfg!;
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

    // 3.8 Réponse : { reference, amount, expiresAt, lines, operator, gateway }
    return {
      reference: serverReference,
      amount: quote.amount,
      expiresAt,
      lines: quote.lines,
      operator: requestedOperator,
      gateway: "singpay" as PaymentGatewayId,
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

export const initiatePayment = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: PAYMENT_CALLABLE_SECRETS,
  },
  handleInitiatePayment
);

export const initiateSingPayPayment = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: PAYMENT_CALLABLE_SECRETS,
  },
  handleInitiatePayment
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
 * 5. Vérification unifiée du statut d'une transaction (myPvit et SingPay).
 */
async function handleCheckPaymentStatus(request: {
  auth?: { uid?: string; token?: Record<string, unknown> };
  data?: unknown;
}) {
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

  const payGateway: PaymentGatewayId =
    paymentData.gateway === "mypvit"
      ? "mypvit"
      : paymentData.gateway === "singpay"
        ? "singpay"
        : paymentData.mypvitTransactionId
          ? "mypvit"
          : "singpay";

  const storedTxId =
    (paymentData.mypvitTransactionId as string) ||
    (paymentData.singpayTransactionId as string) ||
    "";

  // 5.1 Si le statut est final, le renvoyer sans appeler la passerelle
  if (paymentData.status === "SUCCESS" || paymentData.status === "FAILED") {
    return {
      status: paymentData.status,
      result:
        paymentData.providerResult ||
        paymentData.singpayResult ||
        (paymentData.status === "SUCCESS" ? "Success" : "Error"),
      reference: paymentData.reference,
      transactionId: storedTxId,
      gateway: payGateway,
      message:
        paymentData.status === "SUCCESS"
          ? "Paiement validé avec succès."
          : paymentData.errorReason || "Paiement non abouti.",
    };
  }

  // 5.1 Limiter à un appel passerelle toutes les 4 secondes par paiement
  const lastCheckedAt = paymentData.lastCheckedAt
    ? new Date(paymentData.lastCheckedAt as string).getTime()
    : 0;
  const now = Date.now();
  if (now - lastCheckedAt < 4000) {
    return {
      status: (paymentData.status as string) || "PENDING",
      result: (paymentData.providerResult as string) || (paymentData.singpayResult as string) || "",
      reference: paymentData.reference,
      transactionId: storedTxId,
      gateway: payGateway,
      throttled: true,
    };
  }

  await paymentDocRef.set(
    { lastCheckedAt: new Date(now).toISOString() },
    { merge: true }
  );

  // -------------------------------------------------------------------------
  // FLUX A : STATUT MYPVIT
  // -------------------------------------------------------------------------
  if (payGateway === "mypvit") {
    const mypvitCfg = await getMyPvitConfig();
    if (!isMyPvitConfigured(mypvitCfg)) {
      return {
        status: (paymentData.status as string) || "PENDING",
        gateway: "mypvit" as PaymentGatewayId,
        message: "Clés myPvit non configurées.",
      };
    }

    try {
      const opCreds = resolveMyPvitOperatorCredentials(
        mypvitCfg,
        String(paymentData.operator || "")
      );
      const opAccountCode =
        String(paymentData.mypvitOperationAccountCode || "") ||
        opCreds.operationAccountCode;
      const statusRes = await queryMyPvitTransactionStatus(
        mypvitCfg,
        reference,
        (paymentData.mypvitTransactionId as string) || "",
        10000,
        opAccountCode,
        opCreds.secretPassword
      );

      if (!statusRes.ok || !statusRes.data) {
        return {
          status: (paymentData.status as string) || "PENDING",
          gateway: "mypvit" as PaymentGatewayId,
          message: "En attente de validation auprès de l'opérateur.",
        };
      }

      const mapped = mapMyPvitResult(statusRes.data);
      const txIdReturned =
        statusRes.data.transactionId ||
        statusRes.data.reference_id ||
        (paymentData.mypvitTransactionId as string) ||
        "";

      if (
        mapped.status !== "PENDING" ||
        mapped.providerStatus !== paymentData.providerStatus
      ) {
        const settleRes = await settlePayment(reference, {
          status: mapped.status,
          gateway: "mypvit",
          providerStatus: mapped.providerStatus,
          providerResult: mapped.result,
          errorReason: mapped.failureReason,
          amountReceived:
            statusRes.data.amount !== undefined
              ? Number(statusRes.data.amount)
              : undefined,
        });

        return {
          status: settleRes.status,
          result: mapped.result,
          providerStatus: mapped.providerStatus,
          failureReason: mapped.failureReason || null,
          transactionId: txIdReturned,
          reference:
            statusRes.data.merchant_reference_id ||
            statusRes.data.merchantReferenceId ||
            reference,
          gateway: "mypvit" as PaymentGatewayId,
        };
      }

      return {
        status: (paymentData.status as string) || "PENDING",
        result: mapped.result,
        providerStatus: mapped.providerStatus,
        transactionId: txIdReturned,
        reference:
          statusRes.data.merchant_reference_id ||
          statusRes.data.merchantReferenceId ||
          reference,
        gateway: "mypvit" as PaymentGatewayId,
      };
    } catch (err: unknown) {
      const e = err as Error;
      return {
        status: (paymentData.status as string) || "PENDING",
        gateway: "mypvit" as PaymentGatewayId,
        message: e.message,
      };
    }
  }

  // -------------------------------------------------------------------------
  // FLUX B : STATUT SINGPAY (REPLI / HISTORIQUE)
  // -------------------------------------------------------------------------
  const cfg = await getSingPayConfig();
  const clientId = cfg.clientId;
  const clientSecret = cfg.clientSecret;
  const walletId = cfg.walletId;

  if (!clientId || !clientSecret) {
    return {
      status: (paymentData.status as string) || "PENDING",
      gateway: "singpay" as PaymentGatewayId,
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
        gateway: "singpay" as PaymentGatewayId,
        message: "En attente de validation auprès de l'opérateur.",
      };
    }

    const tx = responseJson?.transaction || {};
    const mapped = mapSingPayResult(tx);

    // 5.1 Passer par settlePayment
    if (mapped.status !== "PENDING" || mapped.singpayStatus !== paymentData.singpayStatus) {
      const settleRes = await settlePayment(reference, {
        status: mapped.status,
        gateway: "singpay",
        providerStatus: mapped.singpayStatus,
        providerResult: mapped.result,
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
        gateway: "singpay" as PaymentGatewayId,
      };
    }

    return {
      status: (paymentData.status as string) || "PENDING",
      result: mapped.result,
      singpayStatus: mapped.singpayStatus,
      transactionId: tx.id || targetTxId,
      reference: tx.reference || reference,
      gateway: "singpay" as PaymentGatewayId,
    };
  } catch (err: unknown) {
    const e = err as Error;
    return {
      status: (paymentData.status as string) || "PENDING",
      gateway: "singpay" as PaymentGatewayId,
      message: e.message,
    };
  }
}

export const checkPaymentStatus = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: PAYMENT_CALLABLE_SECRETS,
  },
  handleCheckPaymentStatus
);

export const checkSingPayPaymentStatus = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: PAYMENT_CALLABLE_SECRETS,
  },
  handleCheckPaymentStatus
);

/**
 * 6A. Webhook de rappel officiel myPvit (Callback REST v2).
 */
export const mypvitWebhook = onRequest(
  {
    cors: false,
    secrets: [...MYPVIT_SECRETS],
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        res.status(405).json({error: "Method Not Allowed"});
        return;
      }

      const cfg = await getMyPvitConfig();

      const headerSecret = (req.headers["x-webhook-secret"] as string) || "";
      const querySecret = typeof req.query?.secret === "string" ? req.query.secret : "";
      const receivedSecret = headerSecret || querySecret;
      const sigHeader = (req.headers["x-pvit-signature"] as string) || "";
      const tsHeader = (req.headers["x-pvit-signature-timestamp"] as string) || "";

      const rawBodyBuf = (req as { rawBody?: Buffer }).rawBody;
      const rawBodyStr = rawBodyBuf
        ? rawBodyBuf.toString("utf8")
        : JSON.stringify(req.body || {});

      let authorized = false;
      if (cfg.webhookSecret && receivedSecret) {
        const bufExpected = Buffer.from(cfg.webhookSecret);
        const bufReceived = Buffer.from(receivedSecret);
        authorized =
          bufExpected.length === bufReceived.length &&
          crypto.timingSafeEqual(bufExpected, bufReceived);
      }

      if (!authorized && sigHeader && tsHeader) {
        const activeSecret = cfg.secretKey || (await resolveMyPvitSecret(cfg, false).catch(() => ""));
        if (activeSecret) {
          authorized = verifyMyPvitWebhookSignature({
            rawBody: rawBodyStr,
            signatureHeader: sigHeader,
            timestampHeader: tsHeader,
            secret: activeSecret,
          });
        }
      }

      if (!authorized) {
        res.status(401).json({error: "Unauthorized"});
        return;
      }

      const data = (req.body || {}) as MyPvitWebhookPayload;
      const txId = String(data.transactionId || data.reference_id || "").trim();
      const merchantRef = String(
        data.merchantReferenceId || data.merchant_reference_id || data.reference || ""
      ).trim();
      const echoCode = Number(data.code ?? 200) || 200;

      const db = getFirestore();
      let docRef: FirebaseFirestore.DocumentReference | null = null;
      let paySnap: FirebaseFirestore.DocumentSnapshot | null = null;

      if (merchantRef) {
        docRef = db.collection("payments").doc(merchantRef);
        paySnap = await docRef.get();
      }

      if ((!paySnap || !paySnap.exists) && txId) {
        const byTx = await db
          .collection("payments")
          .where("mypvitTransactionId", "==", txId)
          .limit(1)
          .get();
        if (!byTx.empty) {
          paySnap = byTx.docs[0];
          docRef = paySnap.ref;
        }
      }

      if (!paySnap || !paySnap.exists || !docRef) {
        res.status(200).json({transactionId: txId, responseCode: echoCode});
        return;
      }

      const paymentRef = paySnap.id;
      const existingData = paySnap.data() || {};

      const mapped = mapMyPvitResult(data);
      let outcome: PaymentOutcome = {
        status: mapped.status,
        gateway: "mypvit",
        providerStatus: mapped.providerStatus,
        providerResult: mapped.result,
        errorReason: mapped.failureReason,
        amountReceived: data.amount !== undefined ? Number(data.amount) : undefined,
      };

      // Avant tout SUCCESS ou FAILED, confirmer par un GET /status côté serveur auprès de myPvit
      if (mapped.status === "SUCCESS" || mapped.status === "FAILED") {
        let confirmed = false;
        let verifyDiagnostic = "";
        if (isMyPvitConfigured(cfg)) {
          try {
            const opCreds = resolveMyPvitOperatorCredentials(
              cfg,
              String(existingData.operator || "")
            );
            const opAccountCode =
              String(existingData.mypvitOperationAccountCode || "") ||
              opCreds.operationAccountCode;
            const verifyRes = await queryMyPvitTransactionStatus(
              cfg,
              paymentRef,
              txId || (existingData.mypvitTransactionId as string) || "",
              10000,
              opAccountCode,
              opCreds.secretPassword
            );
            if (verifyRes.ok && verifyRes.data) {
              const verifiedMapped = mapMyPvitResult(verifyRes.data);
              if (verifiedMapped.status === "SUCCESS") {
                confirmed = true;
                outcome = {
                  status: "SUCCESS",
                  gateway: "mypvit",
                  providerStatus: verifiedMapped.providerStatus,
                  providerResult: verifiedMapped.result,
                  amountReceived:
                    verifyRes.data.amount !== undefined
                      ? Number(verifyRes.data.amount)
                      : outcome.amountReceived,
                };
              } else if (mapped.status === "FAILED" && verifiedMapped.status === "FAILED") {
                confirmed = true;
                outcome = {
                  status: "FAILED",
                  gateway: "mypvit",
                  providerStatus: verifiedMapped.providerStatus,
                  providerResult: verifiedMapped.result,
                  errorReason: verifiedMapped.failureReason || outcome.errorReason,
                };
              } else if (verifiedMapped.status === "PENDING") {
                // ANOM-11 : Décalage temporaire côté myPvit -> conserver en PENDING pour réconciliation
                res.status(200).json({transactionId: txId, responseCode: echoCode, pendingVerification: true});
                return;
              } else {
                verifyDiagnostic = `statut GET=${verifiedMapped.providerStatus}`;
              }
            } else {
              verifyDiagnostic = `HTTP ${verifyRes.statusCode}: ${verifyRes.rawText.slice(0, 120)}`;
            }
          } catch (fetchErr) {
            console.warn("mypvitWebhook: validation statut côté serveur échouée (erreur réseau):", fetchErr);
            res.status(500).json({error: "Verification unavailable, retry requested"});
            return;
          }
        } else if (mapped.status === "FAILED") {
          confirmed = true;
        }

        if (!confirmed) {
          console.warn(
            `mypvitWebhook: Confirmation GET refusée ou impossible pour ${paymentRef} (${verifyDiagnostic}).`
          );
          outcome = {
            status: "NEEDS_REVIEW",
            gateway: "mypvit",
            errorReason: `Validation GET myPvit non certifiée (${verifyDiagnostic || "statut non confirmé"}).`,
          };
        }
      }

      if (txId && !existingData.mypvitTransactionId && outcome.status !== "NEEDS_REVIEW") {
        await docRef.set({mypvitTransactionId: txId}, {merge: true}).catch(() => {});
      }

      await settlePayment(paymentRef, outcome);
      res.status(200).json({
        transactionId: txId,
        responseCode: echoCode,
      });
    } catch (err: unknown) {
      console.error("mypvitWebhook error:", err);
      res.status(500).json({error: "Internal Server Error"});
    }
  }
);

/**
 * 6B. Exécute une transaction de test Sandbox myPvit (Super Admin uniquement).
 * Règle Sandbox myPvit : montant <= 1000 FCFA => SUCCESS ; montant > 1000 FCFA => FAILED.
 * Nécessite au moins 2 succès et 2 échecs avec acquittement callback pour passer en Production.
 */
export const testMyPvitSandboxPayment = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [...MYPVIT_SECRETS],
  },
  async (request) => {
    const uid = await assertSuperAdmin(request);

    const {scenario, operator, phoneNumber, amount} = (request.data || {}) as {
      scenario?: "SUCCESS" | "FAILED";
      operator?: string;
      phoneNumber?: string;
      amount?: number;
    };

    const expectedScenario = scenario === "FAILED" ? "FAILED" : "SUCCESS";
    const requestedOperator: MyPvitOperatorCode =
      operator === "VISA_MASTERCARD"
        ? "VISA_MASTERCARD"
        : operator === "MOOV_MONEY"
          ? "MOOV_MONEY"
          : "AIRTEL_MONEY";

    let rawDigits = "74000000";
    if (requestedOperator !== "VISA_MASTERCARD") {
      if (!phoneNumber) {
        throw new HttpsError("invalid-argument", "Numéro de téléphone de test requis.");
      }

      rawDigits = normalizeGabonPhone(String(phoneNumber)).rawDigits;
      if (!/^\d{8}$/.test(rawDigits)) {
        throw new HttpsError(
          "invalid-argument",
          "Numéro Mobile Money gabonais invalide (8 chiffres requis)."
        );
      }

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
    } else if (phoneNumber) {
      const candidate = normalizeGabonPhone(String(phoneNumber)).rawDigits;
      if (/^\d{8}$/.test(candidate)) {
        rawDigits = candidate;
      }
    }

    const defaultAmount = expectedScenario === "SUCCESS" ? 500 : 1500;
    const testAmount = Number.isFinite(Number(amount)) && Number(amount) > 0
      ? Math.round(Number(amount))
      : defaultAmount;

    if (testAmount < 100 || testAmount > 50000) {
      throw new HttpsError(
        "invalid-argument",
        "Le montant de test Sandbox doit être compris entre 100 et 50 000 FCFA."
      );
    }

    const cfg = await getMyPvitConfig();
    // ANOM-CRIT-01 : interdire tout test Sandbox lorsque la passerelle est en mode Production (isLive=true)
    if (cfg.isLive === true) {
      throw new HttpsError(
        "failed-precondition",
        "Test Sandbox bloqué : la passerelle myPvit est actuellement en mode Production (isLive=ON). Désactivez d'abord le mode Production ou utilisez un compte Sandbox dédié."
      );
    }
    const opCreds = resolveMyPvitOperatorCredentials(cfg, requestedOperator);
    if (!isMyPvitConfigured(cfg) || !opCreds.operationAccountCode) {
      throw new HttpsError(
        "failed-precondition",
        "Enregistrez d'abord la configuration myPvit (Code compte opération, URLs, Callback et mot de passe/clé secrète)."
      );
    }

    const randHex = crypto.randomBytes(6).toString("hex").toUpperCase();
    const reference = `SBX${randHex}`;
    const customerNumber = formatMyPvitCustomerNumber(rawDigits);

    const db = getFirestore();
    await safeWriteActivityLog(db, {
      action: "MYPVIT_SANDBOX_TEST",
      category: "PAYMENTS",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: true,
      summary: `Test Sandbox myPvit lancé (${expectedScenario}, ${requestedOperator}, ${testAmount} FCFA)`,
      actorId: uid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "PAYMENT",
      targetId: reference,
      targetLabel: reference,
      metadata: {scenario: expectedScenario, operator: requestedOperator, amount: testAmount},
    });
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
    const paymentRef = db.collection("payments").doc(reference);

    await paymentRef.set({
      reference,
      gateway: "mypvit",
      isSandboxTest: true,
      expectedScenario,
      userId: uid,
      productId: "SANDBOX_TEST",
      metadata: {sandbox: true, expectedScenario},
      amount: testAmount,
      lines: [{label: `Test Sandbox myPvit (${expectedScenario})`, amount: testAmount}],
      operator: requestedOperator,
      mypvitOperationAccountCode: opCreds.operationAccountCode,
      clientPhoneMasked: requestedOperator === "VISA_MASTERCARD" ? "CARTE" : maskNumber(customerNumber),
      status: "INITIATING",
      attributed: false,
      configVersion: cfg.version || 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt,
    });

    if (requestedOperator === "VISA_MASTERCARD") {
      if (!cfg.codeUrlLink || !cfg.successRedirectionUrlCode || !cfg.failedRedirectionUrlCode) {
        throw new HttpsError(
          "failed-precondition",
          "Configurez d'abord le Code URL Link et les codes de redirection Succès/Échec myPvit."
        );
      }
      const linkPayload = buildMyPvitLinkPayload({
        amount: testAmount,
        reference,
        rawDigits,
        operationAccountCode: opCreds.operationAccountCode,
        callbackUrlCode: cfg.callbackUrlCode,
        successRedirectionUrlCode: cfg.successRedirectionUrlCode,
        failedRedirectionUrlCode: cfg.failedRedirectionUrlCode,
        freeInfo: `SANDBOX_${expectedScenario}`,
      });
      const linkRes = await executeMyPvitLinkPost(cfg, linkPayload, 20000, opCreds.secretPassword);
      const linkJson = linkRes.data;
      const rawRespStatus = String(linkJson?.status || "").trim().toUpperCase();
      const mypvitTxId = String(
        linkJson?.reference ||
          linkJson?.reference_id ||
          linkJson?.transactionId ||
          linkJson?.transaction_id ||
          ""
      ).trim();

      if (!linkRes.ok || !linkRes.checkoutUrl || rawRespStatus === "FAILED" || rawRespStatus === "ERROR") {
        const errMsg =
          linkJson?.message ||
          linkJson?.error ||
          linkRes.rawText ||
          `Erreur HTTP ${linkRes.statusCode}`;
        await settlePayment(reference, {
          status: "FAILED",
          gateway: "mypvit",
          providerStatus: rawRespStatus || String(linkRes.statusCode),
          providerResult: "FAILED",
          errorReason: errMsg,
        });
        return {
          reference,
          transactionId: mypvitTxId,
          amount: testAmount,
          operator: requestedOperator,
          expectedScenario,
          status: "FAILED",
          providerStatus: rawRespStatus || String(linkRes.statusCode),
          message: errMsg,
        };
      }

      await paymentRef.set(
        {
          status: "PENDING",
          mypvitTransactionId: mypvitTxId,
          checkoutUrl: linkRes.checkoutUrl,
          providerStatus: rawRespStatus || "PENDING",
          providerResult: linkJson?.status_code ? String(linkJson.status_code) : null,
          updatedAt: new Date().toISOString(),
        },
        {merge: true}
      );

      return {
        reference,
        transactionId: mypvitTxId,
        amount: testAmount,
        operator: requestedOperator,
        expectedScenario,
        status: "PENDING",
        providerStatus: rawRespStatus || "PENDING",
        checkoutUrl: linkRes.checkoutUrl,
        message:
          linkJson?.message ||
          "Lien de test Visa / Mastercard généré. Ouvrez le lien pour finaliser le test.",
      };
    }

    const payload = buildMyPvitPaymentPayload({
      amount: testAmount,
      reference,
      operator: requestedOperator,
      rawDigits,
      operationAccountCode: opCreds.operationAccountCode,
      callbackUrlCode: cfg.callbackUrlCode,
      freeInfo: `SANDBOX_${expectedScenario}`,
    });

    const postRes = await executeMyPvitPaymentPost(cfg, payload, 20000, opCreds.secretPassword);
    const responseJson = postRes.data;
    const rawRespStatus = String(responseJson?.status || "").trim().toUpperCase();
    const mypvitTxId = String(
      responseJson?.reference_id ||
        responseJson?.transactionId ||
        responseJson?.transaction_id ||
        ""
    ).trim();

    if (!postRes.ok || rawRespStatus === "FAILED" || rawRespStatus === "ERROR") {
      const errMsg =
        responseJson?.message ||
        responseJson?.error ||
        postRes.rawText ||
        `Erreur HTTP ${postRes.statusCode}`;

      await settlePayment(reference, {
        status: "FAILED",
        gateway: "mypvit",
        providerStatus: rawRespStatus || String(postRes.statusCode),
        providerResult: "FAILED",
        errorReason: errMsg,
      });

      return {
        reference,
        transactionId: mypvitTxId,
        amount: testAmount,
        operator: requestedOperator,
        expectedScenario,
        status: "FAILED",
        providerStatus: rawRespStatus || String(postRes.statusCode),
        message: errMsg,
      };
    }

    await paymentRef.set(
      {
        status: "PENDING",
        mypvitTransactionId: mypvitTxId,
        providerStatus: rawRespStatus || "PENDING",
        providerResult: responseJson?.status_code ? String(responseJson.status_code) : null,
        updatedAt: new Date().toISOString(),
      },
      {merge: true}
    );

    return {
      reference,
      transactionId: mypvitTxId,
      amount: testAmount,
      operator: requestedOperator,
      expectedScenario,
      status: "PENDING",
      providerStatus: rawRespStatus || "PENDING",
      message:
        responseJson?.message ||
        "Transaction Sandbox transmise à myPvit. En attente du callback/statut final.",
    };
  }
);

/**
 * 6. Webhook de rappel officiel SingPay (Phase 5.3 & 5.4).
 */
export const singpayWebhook = onRequest(
  {
    cors: false,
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

      // 5.3 & ANOM-15 : Avant tout SUCCESS ou FAILED, confirmer par un GET de statut auprès de SingPay
      if (mapped.status === "SUCCESS" || mapped.status === "FAILED") {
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
                outcome = {
                  status: "SUCCESS",
                  singpayStatus: verifiedMapped.singpayStatus,
                  singpayResult: verifiedMapped.result,
                  amountReceived: verifyTx.amount !== undefined ? Number(verifyTx.amount) : outcome.amountReceived,
                };
              } else if (mapped.status === "FAILED" && verifiedMapped.status === "FAILED") {
                confirmed = true;
              } else if (verifiedMapped.status === "PENDING") {
                res.status(200).json({received: true, pendingVerification: true});
                return;
              }
            }
          } catch (fetchErr) {
            console.warn("singpayWebhook: validation statut côté serveur échouée (erreur réseau):", fetchErr);
            // Répondre 500 pour que SingPay renvoie le webhook (B7, B21)
            res.status(500).json({error: "Verification unavailable, retry requested"});
            return;
          }
        } else if (mapped.status === "FAILED") {
          confirmed = true;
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
 * Réconciliation planifiée automatique (myPvit & SingPay).
 * Exécutée toutes les 2 minutes pour clore les paiements sans dépendre du webhook ni du client.
 */
async function queryProviderForReconcile(
  docId: string,
  data: Record<string, unknown>,
  singpayCfg: SingPayConfigData,
  mypvitCfg: MyPvitConfigData
): Promise<PaymentOutcome | null> {
  const gateway: PaymentGatewayId =
    data.gateway === "mypvit"
      ? "mypvit"
      : data.gateway === "singpay"
        ? "singpay"
        : data.mypvitTransactionId
          ? "mypvit"
          : "singpay";

  if (gateway === "mypvit") {
    if (!isMyPvitConfigured(mypvitCfg)) return null;
    const opCreds = resolveMyPvitOperatorCredentials(
      mypvitCfg,
      String(data.operator || "")
    );
    const opAccountCode =
      String(data.mypvitOperationAccountCode || "") ||
      opCreds.operationAccountCode;
    const res = await queryMyPvitTransactionStatus(
      mypvitCfg,
      docId,
      String(data.mypvitTransactionId || ""),
      8000,
      opAccountCode,
      opCreds.secretPassword
    );
    if (!res.ok || !res.data) return null;
    const mapped = mapMyPvitResult(res.data);
    return {
      status: mapped.status,
      gateway: "mypvit",
      providerStatus: mapped.providerStatus,
      providerResult: mapped.result,
      errorReason: mapped.failureReason,
      amountReceived:
        res.data.amount !== undefined ? Number(res.data.amount) : undefined,
    };
  }

  if (!singpayCfg.clientId || !singpayCfg.clientSecret) return null;
  const txId = data.singpayTransactionId;
  let queryUrl = "";
  const headers: Record<string, string> = {
    "x-client-id": singpayCfg.clientId,
    "x-client-secret": singpayCfg.clientSecret,
  };
  if (txId) {
    queryUrl = `https://gateway.singpay.ga/v1/transaction/api/status/${encodeURIComponent(String(txId))}`;
  } else {
    queryUrl = `https://gateway.singpay.ga/v1/transaction/api/search/by-reference/${encodeURIComponent(docId)}`;
    headers["x-wallet"] = singpayCfg.walletId;
  }
  const res = await singpayFetch(queryUrl, { method: "GET", headers }, 8000);
  if (!res.ok) return null;
  const json = (await res.json()) as SingPayResponsePayload;
  const mapped = mapSingPayResult(json.transaction || {});
  return {
    status: mapped.status,
    gateway: "singpay",
    providerStatus: mapped.singpayStatus,
    providerResult: mapped.result,
    singpayStatus: mapped.singpayStatus,
    singpayResult: mapped.result,
    errorReason: mapped.failureReason,
    amountReceived:
      json.transaction?.amount !== undefined
        ? Number(json.transaction.amount)
        : undefined,
  };
}

export const reconcilePayments = onSchedule(
  {
    schedule: "every 2 minutes",
    timeoutSeconds: 300,
    secrets: [...MYPVIT_SECRETS, singpayClientId, singpayClientSecret, singpayWalletId],
  },
  async () => {
    const db = getFirestore();
    const [cfg, mypvitCfg] = await Promise.all([
      getSingPayConfig(),
      getMyPvitConfig(),
    ]);
    const now = Date.now();
    const sixtySecAgo = new Date(now - 60000).toISOString();
    const twoMinAgo = new Date(now - 120000).toISOString();

    // 1. INITIATING de plus de 2 minutes -> FAILED
    const stuckInitiating = await db
      .collection("payments")
      .where("status", "==", "INITIATING")
      .where("createdAt", "<=", twoMinAgo)
      .orderBy("createdAt", "desc")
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
      .orderBy("createdAt", "desc")
      .limit(50)
      .get();

    for (const doc of pendingSnap.docs) {
      const data = doc.data() || {};
      const expiresTime = data.expiresAt ? new Date(data.expiresAt as string).getTime() : 0;

      // PENDING dépassant expiresAt sans succès -> EXPIRED
      if (expiresTime > 0 && now > expiresTime) {
        let checkedSuccess = false;
        try {
          const outcome = await queryProviderForReconcile(doc.id, data, cfg, mypvitCfg);
          if (outcome && outcome.status === "SUCCESS") {
            await settlePayment(doc.id, outcome);
            checkedSuccess = true;
          }
        } catch {
          // Ignorer l'erreur réseau
        }
        if (!checkedSuccess) {
          await settlePayment(doc.id, {
            status: "EXPIRED",
            errorReason: "Délai de validation mobile dépassé (3 minutes).",
          });
        }
        continue;
      }

      // Interroger la passerelle pour les PENDING actifs de plus de 60 s
      try {
        const outcome = await queryProviderForReconcile(doc.id, data, cfg, mypvitCfg);
        if (outcome && outcome.status !== "PENDING") {
          await settlePayment(doc.id, outcome);
        }
      } catch (e) {
        console.warn(`reconcilePayments: Erreur vérification passerelle pour ${doc.id}:`, e);
      }
    }

    // 3. Traiter également les paiements en NEEDS_REVIEW suite à incident réseau webhook (B7, P8, ANOM-14)
    // Tri desc pour éviter la starvation par d'anciens dossiers bloqués.
    const needsReviewSnap = await db
      .collection("payments")
      .where("status", "==", "NEEDS_REVIEW")
      .where("createdAt", "<=", sixtySecAgo)
      .orderBy("createdAt", "desc")
      .limit(60)
      .get();

    for (const doc of needsReviewSnap.docs) {
      const data = doc.data() || {};
      const attempts = Number(data.reconcileAttempts || 0);
      if (data.reconcileExhausted === true || attempts >= 12) continue;
      try {
        const outcome = await queryProviderForReconcile(doc.id, data, cfg, mypvitCfg);
        if (outcome && outcome.status === "SUCCESS") {
          await settlePayment(doc.id, outcome);
          continue;
        }
        const nextAttempts = attempts + 1;
        await doc.ref.update({
          reconcileAttempts: nextAttempts,
          ...(nextAttempts >= 12 ? {reconcileExhausted: true} : {}),
          lastReconciledAt: new Date().toISOString(),
        }).catch(() => {});
      } catch (e) {
        console.warn(`reconcilePayments: Erreur vérification NEEDS_REVIEW pour ${doc.id}:`, e);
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
  {cors: ALLOWED_CORS_ORIGINS},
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
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    const isAdmin = await checkIsAdmin(request.auth.uid, request.auth);
    if (!isAdmin) {
      throw new HttpsError("permission-denied", "Accès réservé aux administrateurs.");
    }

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
        expireAt: new Date(nowMs + 24 * 3600 * 1000),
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
  try {
    await assertAnyAdmin({
      auth: {
        uid,
        token: authData?.token || {},
      },
    });
    return true;
  } catch {
    return false;
  }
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
      transactionRef: payData.mypvitTransactionId || payData.singpayTransactionId || paymentReference,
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
    const isVerifiedEmployer = isActiveVerifiedEmployer(userData);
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
      isEmployerVerified: isVerifiedEmployer,
      ...(userData.companyId ? {companyId: userData.companyId} : {}),
      ...(userData.companySlug ? {companySlug: userData.companySlug} : {}),
      isVipCorner: isVip,
      isTest,
      searchKeywords: generateSearchKeywords(adData),
      updatedAt: new Date().toISOString(),
    };

    // Assainissement strict des attributs Employeur vérifié & visibilité CV
    updates.cvVisibility = sanitizeCvVisibility(adData.cvVisibility);
    if (isVerifiedEmployer) {
      const cleanPhones = sanitizeContactPhones(adData.contactPhones);
      if (cleanPhones.length > 0) {
        updates.contactPhones = cleanPhones;
        if (!adData.contactPhone || String(adData.contactPhone).trim() === "") {
          updates.contactPhone = cleanPhones[0];
        }
      } else if (Array.isArray(adData.contactPhones)) {
        updates.contactPhones = FieldValue.delete();
      }
      if (adData.applicationPortalUrl) {
        try {
          const cleanPortal = sanitizeHttpsPortalUrl(adData.applicationPortalUrl);
          if (cleanPortal) {
            updates.applicationPortalUrl = cleanPortal;
          } else {
            updates.applicationPortalUrl = FieldValue.delete();
          }
        } catch {
          updates.applicationPortalUrl = FieldValue.delete();
        }
      }
    } else {
      if (adData.applicationPortalUrl !== undefined) {
        updates.applicationPortalUrl = FieldValue.delete();
      }
      if (adData.contactPhones !== undefined) {
        updates.contactPhones = FieldValue.delete();
      }
    }

    // S8 : Filtrer les URLs médias et documents pour n'accepter que le bucket du projet sous le dossier du propriétaire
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
    if (
      adData.cvUrl &&
      extractOwnedStoragePath(adData.cvUrl, userId, ["cvs"]) === null
    ) {
      updates.cvUrl = FieldValue.delete();
    }
    if (
      adData.jobDocUrl &&
      extractOwnedStoragePath(adData.jobDocUrl, userId, ["cvs"]) === null
    ) {
      updates.jobDocUrl = FieldValue.delete();
    }
    if (adData.autresEmploisData && typeof adData.autresEmploisData === "object") {
      const autres = { ...(adData.autresEmploisData as Record<string, unknown>) };
      let autresChanged = false;
      if (autres.cvUrl && extractOwnedStoragePath(autres.cvUrl, userId, ["cvs"]) === null) {
        delete autres.cvUrl;
        autresChanged = true;
      }
      if (autres.jobDocUrl && extractOwnedStoragePath(autres.jobDocUrl, userId, ["cvs"]) === null) {
        delete autres.jobDocUrl;
        autresChanged = true;
      }
      if (autresChanged) {
        updates.autresEmploisData = autres;
      }
    }

    // S16 : Verrouiller contactName après validation KYC
    if (effective.isOwnerVerified && (userData.verifiedName || userData.name)) {
      updates.contactName = userData.verifiedName || userData.name;
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    // P7 : Vérification transactionnelle et déterministe du plafond d'annonces simultanées (3 / 4 / 7 / 10)
    let simultaneousLimitExceeded = false;
    if (!isExempt && !adData.paymentReference) {
      const maxSimultaneous =
        SIMULTANEOUS_AD_LIMITS[effective.ownerTier || "STANDARD"] ?? 3;
      const activeQuery = db
        .collection("ads")
        .where("userId", "==", userId)
        .where("status", "in", ["ACTIVE", "PENDING_REVIEW"]);
      await db.runTransaction(async (tx) => {
        const activeSnap = await tx.get(activeQuery);
        const sortedDocs = [...activeSnap.docs].sort((a, b) => {
          const aActive = a.data().status === "ACTIVE" ? 0 : 1;
          const bActive = b.data().status === "ACTIVE" ? 0 : 1;
          if (aActive !== bActive) return aActive - bActive;
          const tA = new Date(a.data().createdAt || 0).getTime() || 0;
          const tB = new Date(b.data().createdAt || 0).getTime() || 0;
          if (tA !== tB) return tA - tB;
          return a.id.localeCompare(b.id);
        });
        const idx = sortedDocs.findIndex((d) => d.id === adId);
        if (idx >= maxSimultaneous || (idx === -1 && sortedDocs.length >= maxSimultaneous)) {
          simultaneousLimitExceeded = true;
        }
      });
    }

    // B10: Validation stricte de durationDays contre PRICING_DURATIONS
    const rawDuration = Number(adData.durationDays);
    const durationDays =
      PRICING_DURATIONS[rawDuration] !== undefined && rawDuration > 0 && rawDuration <= 365
        ? rawDuration
        : 30;

    // B11: Si une référence de paiement est fournie, passer par resolveAdPayment
    const isPrePaymentDraft = adData.status === "PENDING_PAYMENT" && !adData.paymentReference;
    if (isPrePaymentDraft) {
      // PUB-02 : Brouillon créé avant le paiement ; ne pas consommer de quota ni notifier tant que le paiement n'est pas réglé
      updates.status = "PENDING_PAYMENT";
      updates.paymentVerified = false;
      updates.moderationReason = "PAIEMENT_REQUIS";
      updates.isFeatured = false;
      updates.featuredAt = null;
      updates.featuredUntil = null;
      updates.hasVideo = false;
    } else if (adData.paymentReference) {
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
        if (adData.videoUrl) updates.videoUrl = FieldValue.delete();
        updates.hasVideo = FieldValue.delete();
      } else {
        updates.paymentVerified = true;
        updates.durationDays = resolved.durationDays;
        updates.expiresAt = resolved.expiresAt;
        updates.paidAmount = resolved.paidAmount;
        updates.usedFreeQuota = false;
        updates.paymentMethod = resolved.paymentMethod;
        updates.transactionRef = resolved.transactionRef;
        updates.maxPhotos = resolved.maxPhotos || 3;
        updates.hasVideo = Boolean(resolved.withVideo);
        updates.paidVideo = Boolean(resolved.withVideo);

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

        // P5 : Retirer la vidéo et hasVideo si non achetés
        if (!resolved.withVideo && !isExempt) {
          if (adData.videoUrl) {
            updates.videoUrl = FieldValue.delete();
          }
          updates.hasVideo = false;
        }
      }
    } else if (isExempt) {
      // Utilisateur exempté : publication sans frais
      updates.paymentVerified = true;
      updates.paidAmount = 0;
      updates.durationDays = durationDays;
      updates.expiresAt = new Date(now + durationDays * 86400000).toISOString();
      updates.maxPhotos = 5;
      updates.hasVideo = Boolean(adData.videoUrl);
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
      if (adData.videoUrl) updates.videoUrl = FieldValue.delete();
      updates.hasVideo = FieldValue.delete();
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
        updates.usedFreeQuota = true;
        updates.durationDays = durationDays;
        updates.expiresAt = new Date(now + durationDays * 86400000).toISOString();

        // P5 : Plafonner les photos selon le forfait (3, 4 ou 5) et retirer la vidéo
        const freePhotosAllowed =
          effective.ownerTier === "BUSINESS" ? 5 : effective.ownerTier === "ELITE" ? 4 : 3;
        updates.maxPhotos = freePhotosAllowed;
        updates.hasVideo = false;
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
        if (adData.videoUrl) updates.videoUrl = FieldValue.delete();
        updates.hasVideo = FieldValue.delete();
      }
    }

    await snap.ref.update(updates);

    await safeWriteActivityLog(db, {
      action: "AD_SUBMITTED",
      category: "ADS",
      source: "SITE",
      severity: "INFO",
      sensitive: false,
      summary: `Nouvelle annonce déposée : « ${adData.title || "Sans titre"} »`,
      actorId: userId,
      actorName: (userData.name as string) || (adData.contactName as string) || null,
      actorRole: (userData.role as string) || "USER",
      targetType: "AD",
      targetId: adId,
      targetLabel: (adData.title as string) || adId,
      metadata: {
        category: adData.mainCategory || null,
        durationDays: updates.durationDays || adData.durationDays || 30,
        status: updates.status || adData.status || "PENDING_REVIEW",
        paidAmount: updates.paidAmount ?? 0,
        paymentVerified: Boolean(updates.paymentVerified),
        isTest,
      },
    });

    if ((updates.status || adData.status) === "PENDING_REVIEW" && !isTest) {
      await safeWriteAdminNotification(db, {
        notifId: `ad_pend_${adId}`,
        audience: "ADMIN",
        type: "AD_PENDING_REVIEW",
        severity: "INFO",
        title: `Annonce à modérer : ${String(adData.title || "Sans titre").slice(0, 60)}`,
        message: `Catégorie : ${String(adData.mainCategory || "Autre")}.`,
        targetType: "AD",
        targetId: adId,
      });
    } else if ((updates.status || adData.status) === "PENDING_PAYMENT" && !isPrePaymentDraft) {
      await safeWriteUserNotification(db, {
        userId,
        notifId: `ad_payreq_${adId}`,
        type: "QUOTA_EXHAUSTED",
        severity: "WARNING",
        title: "Paiement requis pour publier",
        message: `Votre annonce « ${String(adData.title || "Sans titre").slice(0, 70)} » est enregistrée en attente de paiement.`,
        targetType: "AD",
        targetId: adId,
        adId,
      });
    }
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
      updates.isFeatured = false;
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
  {cors: ALLOWED_CORS_ORIGINS},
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

      // B14 & ANOM-ELE-01: Autoriser la validation d'une pendingExtension sur annonce ACTIVE ou PENDING_REVIEW
      const isPendingExtensionApproval = Boolean(ad.pendingExtension);
      if (isPendingExtensionApproval) {
        if (ad.status !== "PENDING_REVIEW" && ad.status !== "ACTIVE") {
          throw new HttpsError(
            "failed-precondition",
            `Impossible de valider la prolongation d'une annonce au statut ${ad.status}.`
          );
        }
      } else {
        if (ad.status !== "PENDING_REVIEW") {
          throw new HttpsError(
            "failed-precondition",
            `Impossible d'approuver une annonce au statut ${ad.status}. Seul PENDING_REVIEW est autorisé.`
          );
        }
        if (ad.paymentVerified !== true) {
          throw new HttpsError(
            "failed-precondition",
            "Impossible d'approuver une annonce dont le paiement n'est pas vérifié."
          );
        }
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

      txWriteActivityLog(transaction, db, {
        action: ad.pendingExtension ? "APPROVE_EXTENSION" : "APPROVE_AD",
        category: "MODERATION",
        source: "ADMIN_PANEL",
        severity: "INFO",
        sensitive: false,
        summary: ad.pendingExtension
          ? `Prolongation approuvée pour « ${ad.title || "Sans titre"} »`
          : `Annonce approuvée et mise en ligne : « ${ad.title || "Sans titre"} »`,
        actorId: request.auth!.uid,
        actorEmail: (request.auth!.token as any)?.email || null,
        actorRole: String((request.auth!.token as any)?.role || "ADMIN"),
        targetType: "AD",
        targetId: adId,
        targetLabel: ad.title || "Sans titre",
        metadata: {
          previousStatus: ad.status,
          newStatus: "ACTIVE",
          ownerUserId: ad.userId || null,
          category: ad.mainCategory || null,
          boostActivated: Boolean(ad.boostRequested || ad.withBoost || ad.featuredPausedAt),
        },
      });

      // Notification utilisateur pour l'annonce ou la prolongation validée (F3)
      if (ad.userId) {
        if (ad.pendingExtension) {
          txWriteUserNotification(transaction, db, {
            userId: String(ad.userId),
            notifId: `ext_ok_${adId}_${now}`,
            type: "EXTENSION_APPROVED",
            severity: "SUCCESS",
            title: "Prolongation validée !",
            message: `La prolongation de votre annonce « ${ad.title || "Sans titre"} » a été approuvée.`,
            targetType: "AD",
            targetId: adId,
            adId,
            timestampMs: now,
          });
        } else {
          txWriteUserNotification(transaction, db, {
            userId: String(ad.userId),
            notifId: `val_${adId}_${now}`,
            type: "AD_VALIDATED",
            severity: "SUCCESS",
            title: ad.resubmittedAt ? "Modifications validées & en ligne !" : "Annonce validée et publiée !",
            message: ad.resubmittedAt
              ? `Les modifications de votre annonce « ${ad.title || "Sans titre"} » ont été approuvées.`
              : `Votre annonce « ${ad.title || "Sans titre"} » est maintenant visible sur le portail public.`,
            targetType: "AD",
            targetId: adId,
            adId,
            timestampMs: now,
          });
        }
      }

      return {success: true, adId};
    });
  }
);

/**
 * Phase 2 - 3. boostAd : Activation d'un boost gratuit côté serveur.
 * Transaction Firestore garantissant l'intégrité du solde et la prolongation.
 */
export const boostAd = onCall(
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
    const {adId} = request.data || {};
    if (!adId) {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
    }

    const db = getFirestore();
    const adRef = db.collection("ads").doc(String(adId));
    const userRef = db.collection("users").doc(uid);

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
        (userData.subscriptionTier === "VIP" &&
          (!userData.subscriptionExpiresAt || new Date(userData.subscriptionExpiresAt).getTime() > now))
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
    const employerChanged =
      before.isVerifiedEmployer !== after.isVerifiedEmployer ||
      before.businessVerificationStatus !== after.businessVerificationStatus ||
      before.isEmployerBadgePaused !== after.isEmployerBadgePaused;

    if (!tierChanged && !expiryChanged && !exemptChanged && !kycChanged && !employerChanged) {
      return;
    }

    const effective = computeEffectiveOwnerTier(after);
    const isVerifiedEmployer = isActiveVerifiedEmployer(after);
    const db = getFirestore();
    const CHUNK_SIZE = 500;

    const adsSnap = await db
      .collection("ads")
      .where("userId", "==", event.params.uid)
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
          isEmployerVerified: isVerifiedEmployer,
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
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
    const {adId, days} = (request.data || {}) as { adId?: unknown; days?: unknown };
    if (!adId || typeof adId !== "string") {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
    }

    const db = getFirestore();
    const userDoc = await db.collection("users").doc(uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};
    const isVipExempt = Boolean(
      userData.isExempt ||
      userData.exemptFromPaymentAndKyc ||
      (userData.subscriptionTier === "VIP" &&
        (!userData.subscriptionExpiresAt || new Date(userData.subscriptionExpiresAt).getTime() > Date.now()))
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
    if (ad.userId !== uid) {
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
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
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
    const userDoc = await db.collection("users").doc(uid).get();
    const userData = userDoc.exists ? userDoc.data() || {} : {};

    const isVipExempt = Boolean(
      userData.isExempt ||
      userData.exemptFromPaymentAndKyc ||
      (userData.subscriptionTier === "VIP" &&
        (!userData.subscriptionExpiresAt || new Date(userData.subscriptionExpiresAt).getTime() > Date.now()))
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
    if (ad.userId !== uid) {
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
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
    const db = getFirestore();
    const userRef = db.collection("users").doc(uid);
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
        .where("userId", "==", uid)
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
      const nextBoosts = Math.min(20, current + count);
      await userRef.update({
        freeBoostsRemaining: nextBoosts,
        freeBoosts: nextBoosts,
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

  const db = getFirestore();
  await safeWriteActivityLog(db, {
    action: "AD_DELETED",
    category: "ADS",
    source: "SITE",
    severity: "INFO",
    sensitive: false,
    summary: `Annonce supprimée : « ${ad.title || event.params.adId} »`,
    actorId: ownerUid || null,
    actorName: (ad.contactName as string) || null,
    targetType: "AD",
    targetId: event.params.adId,
    targetLabel: (ad.title as string) || event.params.adId,
    metadata: {
      previousStatus: ad.status || null,
      category: ad.mainCategory || null,
    },
  });
});

/**
 * S13 : Liaison serveur du numéro de téléphone vérifié depuis Firebase Auth à la création du profil.
 * Inscrit également les 100 premiers nouveaux comptes à l'offre de bienvenue (-60% sur 3 annonces)
 * et journalise la création du compte.
 */
export const onUserCreated = onDocumentCreated("users/{uid}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const uid = event.params.uid;
  const db = getFirestore();
  const data = snap.data() || {};

  try {
    const authUser = await getAuth().getUser(uid);
    const updates: Record<string, unknown> = {};
    // SEC-01 : Aligner systématiquement phoneNumber ET contactPhone sur la source autoritative Firebase Auth
    if (authUser.phoneNumber) {
      if (data.phoneNumber !== authUser.phoneNumber) {
        updates.phoneNumber = authUser.phoneNumber;
      }
      if (data.contactPhone !== authUser.phoneNumber) {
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

  try {
    await enrollNewUserInWelcomePromo(db, uid, data);
  } catch (promoErr) {
    console.warn(`[onUserCreated] Inscription offre bienvenue impossible pour ${uid}:`, promoErr);
  }

  await safeWriteActivityLog(db, {
    action: "USER_REGISTERED",
    category: "ACCOUNTS",
    source: "SITE",
    severity: "INFO",
    sensitive: false,
    summary: `Nouveau compte inscrit : ${data.name || uid}`,
    actorId: uid,
    actorName: (data.name as string) || null,
    actorRole: (data.role as string) || "USER",
    targetType: "USER",
    targetId: uid,
    targetLabel: (data.name as string) || uid,
    metadata: {
      country: data.country || "GA",
      operator: data.operator || null,
    },
  });
});

/**
 * Journalisation automatique des événements sensibles sur users/{uid}
 * (soumission KYC et changement de mot de passe).
 */
export const onUserUpdated = onDocumentUpdated("users/{uid}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  const uid = event.params.uid;
  const db = getFirestore();

  if (before.idVerificationStatus !== "PENDING" && after.idVerificationStatus === "PENDING") {
    await safeWriteActivityLog(db, {
      action: "KYC_SUBMITTED",
      category: "KYC",
      source: "SITE",
      severity: "INFO",
      sensitive: false,
      summary: `Justificatif d'identité KYC transmis par ${after.name || uid}`,
      actorId: uid,
      actorName: (after.name as string) || null,
      actorRole: (after.role as string) || "USER",
      targetType: "USER",
      targetId: uid,
      targetLabel: (after.name as string) || uid,
      metadata: {
        documentType: after.idDocumentType || "CNI",
        previousStatus: before.idVerificationStatus || "NOT_SUBMITTED",
      },
    });
    await safeWriteAdminNotification(db, {
      notifId: `kyc_pend_${uid}_${Date.now()}`,
      audience: "ADMIN",
      type: "KYC_PENDING",
      severity: "INFO",
      title: `Nouveau KYC à vérifier : ${after.name || uid}`,
      message: `Document transmis (${after.idDocumentType || "CNI"}).`,
      targetType: "USER",
      targetId: uid,
    });
  }

  if (before.businessVerificationStatus !== "PENDING" && after.businessVerificationStatus === "PENDING") {
    await safeWriteActivityLog(db, {
      action: "EMPLOYER_VERIFICATION_SUBMITTED",
      category: "KYC",
      source: "SITE",
      severity: "INFO",
      sensitive: false,
      summary: `Dossier Employeur / Entreprise transmis par ${after.name || uid}`,
      actorId: uid,
      actorName: (after.name as string) || null,
      actorRole: (after.role as string) || "USER",
      targetType: "USER",
      targetId: uid,
      targetLabel: (after.name as string) || uid,
      metadata: {
        companyPhone: after.companyPhone || null,
        businessProofType: after.businessProofType || null,
        previousStatus: before.businessVerificationStatus || "NOT_SUBMITTED",
      },
    });
    await safeWriteAdminNotification(db, {
      notifId: `emp_pend_${uid}_${Date.now()}`,
      audience: "ADMIN",
      type: "EMPLOYER_PENDING",
      severity: "INFO",
      title: `Dossier Employeur à valider : ${after.name || uid}`,
      message: `Justificatif ${after.businessProofType || "Entreprise"} soumis.`,
      targetType: "USER",
      targetId: uid,
    });
  }

  if (
    after.lastPasswordChangeDate &&
    before.lastPasswordChangeDate !== after.lastPasswordChangeDate
  ) {
    await safeWriteActivityLog(db, {
      action: "PASSWORD_CHANGED",
      category: "SECURITY",
      source: "SITE",
      severity: "WARNING",
      sensitive: true,
      summary: `Mot de passe modifié par ${after.name || uid}`,
      actorId: uid,
      actorName: (after.name as string) || null,
      actorRole: (after.role as string) || "USER",
      targetType: "USER",
      targetId: uid,
      targetLabel: (after.name as string) || uid,
    });
  }
});

/**
 * Journalise de manière sécurisée un changement de mot de passe côté serveur
 * (updatePassword depuis le tableau de bord ou mot de passe oublié).
 */
export const logUserPasswordChanged = onCall({cors: ALLOWED_CORS_ORIGINS}, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const authTime = Number(request.auth!.token?.auth_time || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authTime || nowSec - authTime > 600) {
    throw new HttpsError("failed-precondition", "Session de ré-authentification expirée.");
  }
  const returnCustomToken = request.data?.returnCustomToken === true;
  const db = getFirestore();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Anti-spam sur le journal PASSWORD_CHANGED et revokeRefreshTokens (1 appel max / 15 s)
  const rateRef = db.collection("sms_rate_limits").doc(`pwdlog_${uid}`);
  const allowed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const lastAt = Number(snap.data()?.lastAt || 0);
    if (nowMs - lastAt < 15_000) return false;
    tx.set(rateRef, {lastAt: nowMs, expireAt: new Date(nowMs + 3600_000)}, {merge: true});
    return true;
  });
  if (!allowed) {
    throw new HttpsError("resource-exhausted", "Veuillez patienter avant de renouveler cette opération.");
  }

  await db.collection("users").doc(uid).set(
    {
      lastPasswordChangeDate: nowIso,
      updatedAt: nowIso,
    },
    {merge: true}
  );
  // Révoque toutes les anciennes sessions (refresh tokens) sur tous les appareils
  const authAdmin = getAuth();
  try {
    await authAdmin.revokeRefreshTokens(uid);
  } catch (revErr) {
    console.warn("[logUserPasswordChanged] Erreur lors de revokeRefreshTokens:", revErr);
    throw new HttpsError("internal", "Mot de passe modifié mais révocation des autres sessions incomplète.");
  }

  // REL-05 : Émettre optionnellement un customToken frais préservant les claims existantes
  // pour éviter toute race condition lors d'un relogin silencieux après révocation.
  let customToken: string | undefined;
  if (returnCustomToken) {
    try {
      const userRecord = await authAdmin.getUser(uid);
      if (!userRecord.disabled && userRecord.customClaims?.isBanned !== true) {
        customToken = await authAdmin.createCustomToken(uid, userRecord.customClaims || undefined);
      }
    } catch (tokErr) {
      console.warn("[logUserPasswordChanged] Émission customToken frais impossible:", tokErr);
    }
  }
  return {success: true, sessionsRevoked: true, ...(customToken ? {customToken} : {})};
});

/**
 * Configuration de sécurité App Check (Fraud Defense / reCAPTCHA Enterprise) - Super Admin uniquement.
 */
export const getSecurityAdminConfig = onCall({cors: ALLOWED_CORS_ORIGINS}, async (request) => {
  await assertSuperAdmin(request);
  const db = getFirestore();
  const secCfg = await getPublicSecurityConfig(db);
  return {
    appCheckEnabled: secCfg.appCheckEnabled,
    appCheckSiteKey: secCfg.appCheckSiteKey,
    fcmVapidKey: secCfg.fcmVapidKey || "",
    allowedAuthCountries: sanitizeAllowedAuthCountries(secCfg.allowedAuthCountries),
  };
});

export const saveSecurityAdminConfig = onCall({cors: ALLOWED_CORS_ORIGINS}, async (request) => {
  const uid = await assertSuperAdmin(request);
  const authTime = Number(request.auth?.token?.auth_time || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authTime || nowSec - authTime > 600) {
    throw new HttpsError("failed-precondition", "reauth-required");
  }

  const {appCheckEnabled, appCheckSiteKey, fcmVapidKey, allowedAuthCountries} = (request.data || {}) as {
    appCheckEnabled?: unknown;
    appCheckSiteKey?: unknown;
    fcmVapidKey?: unknown;
    allowedAuthCountries?: unknown;
  };
  const nextEnabled = appCheckEnabled === true;
  const cleanSiteKey = typeof appCheckSiteKey === "string" ? appCheckSiteKey.trim() : "";
  const cleanVapidKey = typeof fcmVapidKey === "string" ? fcmVapidKey.trim() : "";

  if (cleanSiteKey && !/^[A-Za-z0-9_-]{16,120}$/.test(cleanSiteKey)) {
    throw new HttpsError("invalid-argument", "Format de clé Site Key reCAPTCHA Enterprise invalide.");
  }
  if (cleanVapidKey && !/^[A-Za-z0-9_-]{40,200}$/.test(cleanVapidKey)) {
    throw new HttpsError("invalid-argument", "Format de clé publique Web Push VAPID invalide.");
  }
  if (nextEnabled && !cleanSiteKey) {
    throw new HttpsError(
      "failed-precondition",
      "Renseignez votre Site Key reCAPTCHA Enterprise avant d'activer App Check."
    );
  }

  let validatedCountries: string[] | undefined;
  if (allowedAuthCountries !== undefined) {
    if (!Array.isArray(allowedAuthCountries) || allowedAuthCountries.length === 0) {
      throw new HttpsError(
        "invalid-argument",
        "Sélectionnez au moins un pays d'authentification."
      );
    }
    const validCodes = new Set<string>(SUPPORTED_AUTH_COUNTRY_CODES);
    const cleaned: string[] = [];
    for (const rawCode of allowedAuthCountries) {
      if (typeof rawCode !== "string") {
        throw new HttpsError("invalid-argument", "Code pays invalide.");
      }
      const upper = rawCode.trim().toUpperCase();
      if (!validCodes.has(upper)) {
        throw new HttpsError("invalid-argument", `Code pays non pris en charge : ${upper}.`);
      }
      if (!cleaned.includes(upper)) cleaned.push(upper);
    }
    if (cleaned.length === 0) {
      throw new HttpsError(
        "invalid-argument",
        "Sélectionnez au moins un pays d'authentification."
      );
    }
    validatedCountries = cleaned;
  }

  const db = getFirestore();
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    appCheckEnabled: nextEnabled,
    appCheckSiteKey: cleanSiteKey,
    updatedAt: nowIso,
    updatedBy: uid,
  };
  if (fcmVapidKey !== undefined) {
    patch.fcmVapidKey = cleanVapidKey;
  }
  if (validatedCountries !== undefined) {
    patch.allowedAuthCountries = validatedCountries;
  }
  await db.collection("settings").doc("public_config").set(patch, {merge: true});
  invalidatePublicSecurityConfigCache();
  const updatedCfg = await getPublicSecurityConfig(db);
  const finalCountries = sanitizeAllowedAuthCountries(updatedCfg.allowedAuthCountries);

  await safeWriteActivityLog(db, {
    action: "SECURITY_CONFIG_UPDATED",
    category: "SYSTEM",
    source: "ADMIN_PANEL",
    severity: "CRITICAL",
    sensitive: true,
    summary: `Config sécurité mise à jour (App Check ${nextEnabled ? "ON" : "OFF"}${cleanVapidKey ? ", FCM VAPID configurée" : ""}, Pays auth: ${finalCountries.join(", ")})`,
    actorId: uid,
    actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
    actorRole: "SUPER_ADMIN",
    targetType: "CONFIG",
    targetId: "public_config_appcheck",
    targetLabel: "Sécurité, Push & Pays Auth",
    metadata: {
      appCheckEnabled: nextEnabled,
      hasSiteKey: Boolean(cleanSiteKey),
      hasVapidKey: Boolean(cleanVapidKey),
      allowedAuthCountries: finalCountries,
    },
  });

  return {
    success: true,
    appCheckEnabled: nextEnabled,
    appCheckSiteKey: cleanSiteKey,
    fcmVapidKey: cleanVapidKey,
    allowedAuthCountries: finalCountries,
  };
});

/**
 * P3 & P10 : Permet de rattacher un paiement AD_PUBLISH validé à une annonce en PENDING_PAYMENT
 * (régularisation ou reprise après coupure post-paiement).
 */
export const attachAdPayment = onCall({cors: ALLOWED_CORS_ORIGINS}, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const {adId, paymentReference} = (request.data || {}) as {
    adId?: unknown;
    paymentReference?: unknown;
  };
  if (
    !adId ||
    typeof adId !== "string" ||
    adId.includes("/") ||
    adId.length > 128 ||
    !paymentReference ||
    typeof paymentReference !== "string" ||
    paymentReference.includes("/") ||
    paymentReference.length > 128
  ) {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce et référence de paiement requis.");
  }

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);
  const adSnap = await adRef.get();
  if (!adSnap.exists) {
    throw new HttpsError("not-found", "Annonce introuvable.");
  }
  const adData = adSnap.data() || {};
  if (adData.userId !== uid) {
    throw new HttpsError("permission-denied", "Vous n'êtes pas le propriétaire de cette annonce.");
  }
  if (adData.status !== "PENDING_PAYMENT") {
    throw new HttpsError("failed-precondition", "Seule une annonce en attente de paiement peut être régularisée.");
  }

  const resolved = await resolveAdPayment(adId, uid, paymentReference);
  if (!resolved.verified) {
    throw new HttpsError("failed-precondition", resolved.failureReason || "Paiement non vérifié.");
  }

  await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(adRef);
    if (!freshSnap.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const freshData = freshSnap.data() || {};
    if (freshData.userId !== request.auth!.uid) {
      throw new HttpsError("permission-denied", "Vous n'êtes pas le propriétaire de cette annonce.");
    }
    if (freshData.status !== "PENDING_PAYMENT") {
      throw new HttpsError("failed-precondition", "Seule une annonce en attente de paiement peut être régularisée.");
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
      maxPhotos: resolved.maxPhotos || 3,
      hasVideo: Boolean(resolved.withVideo),
      paidVideo: Boolean(resolved.withVideo),
      usedFreeQuota: false,
      moderationReason: FieldValue.delete(),
      updatedAt: nowIso,
    };
    if (resolved.boostRequested) {
      updates.boostRequested = true;
    }
    if (resolved.maxPhotos && Array.isArray(freshData.images) && freshData.images.length > resolved.maxPhotos) {
      updates.images = freshData.images.slice(0, resolved.maxPhotos);
    }
    if (!resolved.withVideo) {
      if (freshData.videoUrl) {
        updates.videoUrl = FieldValue.delete();
      }
      updates.hasVideo = false;
    }
    tx.update(adRef, updates);

    if (!freshData.isTest) {
      const adAdmNotifRef = db.collection("admin_notifications").doc(`ad_pend_${adId}`);
      tx.set(adAdmNotifRef, {
        id: `ad_pend_${adId}`,
        audience: "ADMIN",
        type: "AD_PENDING_REVIEW",
        severity: "INFO",
        title: `Annonce à modérer : ${String(freshData.title || "Sans titre").slice(0, 60)}`,
        message: `Catégorie : ${String(freshData.mainCategory || "Autre")}.`,
        targetType: "AD",
        targetId: adId,
        isRead: false,
        readBy: null,
        readAt: null,
        dispatchedAt: nowIso,
        createdAt: FieldValue.serverTimestamp(),
        timestamp: Date.now(),
        expireAt: new Date(Date.now() + 90 * 86400000),
      });
    }
  });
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
  unbanUser,
  requestAdChanges,
  hideAd,
  restoreAd,
  assignReport,
  escalateReport,
  reopenReport,
  deleteUserAccount,
  deleteMyAccount,
  getSignedDocumentUrl,
  getBucketStorageMetrics,
  approveEmployerVerification,
  rejectEmployerVerification,
} from "./moderation";
export {
  refundPayment,
  resolveNeedsReviewPayment,
  getAdminBiMetrics,
  resetScalabilityCounters,
  archiveOldActivityLogs,
} from "./adminOps";
export {
  ensureWelcomePromotion,
  savePromotion,
  togglePromotionStatus,
  deletePromotion,
} from "./promotions";
export { registerView } from "./registerView";
export { registerImpressions } from "./registerImpressions";
export { isExplicitTestAd } from "./testAds";
export { syncAdViewCounters } from "./syncViewCounters";
export { reportAd } from "./reports";
export { resubmitAd } from "./resubmitAd";

/**
 * Journalise une connexion utilisateur ou administrateur dans activity_logs.
 */
export const logAuthActivity = onCall({cors: ALLOWED_CORS_ORIGINS}, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const {eventType} = (request.data || {}) as {eventType?: unknown};
  const wantsAdminLogin = eventType === "ADMIN_LOGIN";
  const db = getFirestore();

  if (wantsAdminLogin) {
    const isAdmin = await checkIsAdmin(uid, request.auth);
    if (!isAdmin) {
      throw new HttpsError("permission-denied", "Accès réservé aux administrateurs.");
    }
  }

  // Limite anti-spam simple par utilisateur (max 1 entrée par 30s)
  const rateRef = db.collection("sms_rate_limits").doc(`authlog_${uid}`);
  const nowMs = Date.now();
  const allowed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const lastAt = Number(snap.data()?.lastAt || 0);
    if (nowMs - lastAt < 30_000) return false;
    tx.set(rateRef, {lastAt: nowMs, expireAt: new Date(nowMs + 3600_000)}, {merge: true});
    return true;
  });
  if (!allowed) {
    return {success: true, throttled: true};
  }

  const isAdminLogin = wantsAdminLogin;
  await safeWriteActivityLog(db, {
    action: isAdminLogin ? "ADMIN_LOGIN" : "USER_LOGIN",
    category: "SECURITY",
    source: isAdminLogin ? "ADMIN_PANEL" : "SITE",
    severity: "INFO",
    sensitive: true,
    summary: isAdminLogin
      ? "Connexion au panneau d'administration"
      : "Connexion utilisateur sur le site",
    actorId: uid,
    actorEmail: (request.auth!.token as any)?.email || null,
    actorRole: String((request.auth!.token as any)?.role || "USER"),
    targetType: "USER",
    targetId: uid,
  });

  return {success: true};
});

/**
 * Journalise une action de configuration ou maintenance depuis le panneau Admin.
 */
export const logAdminAction = onCall({cors: ALLOWED_CORS_ORIGINS}, async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentification requise.");
  }
  const isAdmin = await checkIsAdmin(request.auth.uid, request.auth);
  if (!isAdmin) {
    throw new HttpsError("permission-denied", "Accès réservé aux administrateurs.");
  }

  const {action, summary, targetId, targetLabel, metadata, sensitive} = (request.data || {}) as {
    action?: unknown;
    summary?: unknown;
    targetId?: unknown;
    targetLabel?: unknown;
    metadata?: Record<string, unknown>;
    sensitive?: unknown;
  };

  const ALLOWED_LOG_ADMIN_ACTIONS = new Set([
    "PUBLIC_CONFIG_UPDATED",
    "SCALABILITY_SMS_RESET",
    "SCALABILITY_DOWNLOADS_RESET",
    "STORAGE_METRICS_REFRESHED",
    "EXPORT_ACTIVITY_LOGS",
  ]);
  const cleanAction = String(action || "").trim().toUpperCase().slice(0, 64);
  if (!ALLOWED_LOG_ADMIN_ACTIONS.has(cleanAction)) {
    throw new HttpsError(
      "invalid-argument",
      "Action non autorisée dans le journal d'audit client."
    );
  }
  const cleanSummary = String(summary || cleanAction).trim().slice(0, 300);
  const db = getFirestore();

  await safeWriteActivityLog(db, {
    action: cleanAction,
    category: "SYSTEM",
    source: "ADMIN_PANEL",
    severity: "WARNING",
    sensitive: sensitive !== false,
    summary: cleanSummary,
    actorId: request.auth.uid,
    actorEmail: (request.auth.token as any)?.email || null,
    actorRole: String((request.auth.token as any)?.role || "ADMIN"),
    targetType: "CONFIG",
    targetId: typeof targetId === "string" ? targetId : null,
    targetLabel: typeof targetLabel === "string" ? targetLabel : null,
    metadata,
  });

  return {success: true};
});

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

// Notifications, FCM Web Push et Alertes catégories / recherches
export {
  registerFcmToken,
  unregisterFcmToken,
  upsertAlertSubscription,
  deleteAlertSubscription,
  markAllNotificationsRead,
} from "./notifications";

// Profils Employeur / Entreprise, sous-comptes recruteurs, candidatures 1 clic et tracking clics
export {
  upsertCompanyProfile,
  inviteCompanyRecruiter,
  respondCompanyInvite,
  removeCompanyMember,
  submitJobApplication,
  updateApplicationStatus,
  trackAdContactClick,
} from "./companies";

/**
 * Programme ou annule un changement de forfait à la fin du cycle (scheduledDowngradeTier).
 */
export const scheduleDowngradeSubscription = onCall(
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
    const targetTier = request.data?.targetTier;
    const allowed = new Set(["STANDARD", "PRO", "ELITE"]);
    const db = getFirestore();
    const userRef = db.collection("users").doc(uid);

    if (!targetTier || targetTier === "CANCEL") {
      await userRef.set({scheduledDowngradeTier: FieldValue.delete(), updatedAt: new Date().toISOString()}, {merge: true});
      return {success: true, scheduledDowngradeTier: null};
    }
    if (typeof targetTier !== "string" || !allowed.has(targetTier)) {
      throw new HttpsError("invalid-argument", "Forfait cible invalide.");
    }
    await userRef.set({scheduledDowngradeTier: targetTier, updatedAt: new Date().toISOString()}, {merge: true});
    return {success: true, scheduledDowngradeTier: targetTier};
  }
);

/**
 * Réactive gratuitement une annonce en pause suite à une expiration d'abonnement
 * lorsque l'utilisateur dispose d'un forfait actif (ou statut exempt) avec du quota disponible.
 */
export const reactivateSuspendedAdFree = onCall(
  {cors: ALLOWED_CORS_ORIGINS},
  async (request) => {
    const uid = await assertNotBanned(request.auth);
    const rawAdId = request.data?.adId;
    const adId = typeof rawAdId === "string" ? rawAdId.trim() : "";
    if (!adId) {
      throw new HttpsError("invalid-argument", "Identifiant d'annonce manquant.");
    }

    const db = getFirestore();
    const userRef = db.collection("users").doc(uid);
    const adRef = db.collection("ads").doc(adId);
    const now = new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();

    return await db.runTransaction(async (tx) => {
      const activeAdsQuery = db
        .collection("ads")
        .where("userId", "==", uid)
        .where("status", "==", "ACTIVE");

      const [userSnap, adSnap, activeAdsSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(adRef),
        tx.get(activeAdsQuery),
      ]);

      if (!userSnap.exists) {
        throw new HttpsError("not-found", "Profil utilisateur introuvable.");
      }
      if (!adSnap.exists) {
        throw new HttpsError("not-found", "Annonce introuvable.");
      }

      const userData = userSnap.data() || {};
      const adData = adSnap.data() || {};

      if (adData.userId !== uid) {
        throw new HttpsError("permission-denied", "Vous n'êtes pas propriétaire de cette annonce.");
      }
      const adStatus = String(adData.status || "").toUpperCase();
      const suspensionReason = String(adData.suspensionReason || "");
      if (
        adStatus !== "SUSPENDED" ||
        (suspensionReason && suspensionReason !== "FORFAIT_EXPIRE_QUOTA")
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Cette annonce n'est pas en pause suite à une expiration d'abonnement."
        );
      }

      const isExempt = Boolean(
        userData.isExempt === true || userData.exemptFromPaymentAndKyc === true
      );
      const rawTier = String(userData.subscriptionTier || "STANDARD").toUpperCase();
      const subExpMs = parseTimestampMs(userData.subscriptionExpiresAt);
      const isSubActive =
        rawTier !== "STANDARD" && (subExpMs === 0 || subExpMs > nowMs);
      const effectiveTier = isExempt
        ? "BUSINESS"
        : isSubActive
          ? rawTier
          : "STANDARD";

      if (!isExempt && effectiveTier === "STANDARD") {
        throw new HttpsError(
          "failed-precondition",
          "Un abonnement actif est requis pour réactiver cette annonce gratuitement."
        );
      }

      const quota = isExempt ? 10 : (SUBSCRIPTION_QUOTAS[effectiveTier] ?? 0);
      const activeCount = activeAdsSnap.size;
      if (activeCount >= quota) {
        throw new HttpsError(
          "failed-precondition",
          `Votre quota d'annonces actives est atteint (${activeCount}/${quota}).`
        );
      }

      const frozenMs = computeFrozenRemainingMs(adData, nowMs);
      const existingExpMs = parseTimestampMs(adData.expiresAt);
      const maxAllowed = nowMs + MAX_VALIDITY_DAYS * 24 * 3600 * 1000;
      const newExpiresAt =
        frozenMs > 0 && existingExpMs < nowMs + frozenMs
          ? new Date(Math.min(maxAllowed, nowMs + frozenMs)).toISOString()
          : adData.expiresAt
            ? String(adData.expiresAt)
            : new Date(Math.min(maxAllowed, nowMs + 7 * 24 * 3600 * 1000)).toISOString();

      const updatePatch: Record<string, unknown> = {
        status: "ACTIVE",
        ownerTier: effectiveTier,
        expiresAt: newExpiresAt,
        suspensionReason: FieldValue.delete(),
        suspendedAt: FieldValue.delete(),
        updatedAt: nowIso,
      };
      if (adData.featuredPausedAt && adData.featuredUntil) {
        const pausedMs = Math.max(0, nowMs - parseTimestampMs(adData.featuredPausedAt));
        updatePatch.isFeatured = true;
        updatePatch.featuredUntil = new Date(
          parseTimestampMs(adData.featuredUntil) + pausedMs
        ).toISOString();
        updatePatch.featuredPausedAt = FieldValue.delete();
      }

      tx.update(adRef, updatePatch);

      txWriteActivityLog(tx, db, {
        action: "AD_REACTIVATED_FREE_QUOTA",
        category: "ADS",
        source: "SITE",
        severity: "INFO",
        sensitive: false,
        summary: `Annonce réactivée gratuitement via le quota ${effectiveTier} : ${String(adData.title || adId)}`,
        actorId: uid,
        actorName: (userData.name as string) || null,
        actorRole: (userData.role as string) || "USER",
        targetType: "AD",
        targetId: adId,
        targetLabel: String(adData.title || adId),
        metadata: {
          effectiveTier,
          activeCountBefore: activeCount,
          quota,
          newExpiresAt,
        },
      });

      return {
        success: true,
        adId,
        expiresAt: newExpiresAt,
        effectiveTier,
        remainingSlots: Math.max(0, quota - activeCount - 1),
      };
    });
  }
);

// Types déjà poussés directement par companies.ts / ALERT_DIGEST (éviter tout doublon push)
const DIRECT_PUSH_TYPES = new Set([
  "ALERT_DIGEST",
  "COMPANY_INVITE",
  "JOB_APPLICATION_RECEIVED",
  "APPLICATION_STATUS_UPDATED",
  "EMPLOYER_PROOF_EXPIRING",
  "EMPLOYER_PROOF_GRACE",
  "EMPLOYER_BADGE_PAUSED",
]);

/**
 * ANOM-03 & Q1 (C) : Déclenche l'envoi Web Push FCM pour toutes les notifications in-app
 * (paiements, annonces, abonnements, boosters, compte/KYC) selon les préférences granulaires
 * de l'utilisateur (`notificationPreferences.categories`).
 */
export const onUserNotificationCreated = onDocumentCreated(
  "user_notifications/{notifDocId}",
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const data = snap.data() || {};
    const userId = typeof data.userId === "string" ? data.userId : "";
    const type = typeof data.type === "string" ? data.type : "";
    if (!userId || !type || DIRECT_PUSH_TYPES.has(type)) return;

    const db = getFirestore();
    await sendFcmPushToUser(db, userId, {
      title: String(data.title || "BIZBOOSTER Gabon"),
      body: String(data.message || "Vous avez une nouvelle notification."),
      tag: String(data.notifId || event.params.notifDocId),
      category: resolvePushCategory(type),
      data: {
        notifId: String(data.id || event.params.notifDocId),
        type,
        targetType: String(data.targetType || ""),
        targetId: String(data.targetId || ""),
        adId: String(data.adId || ""),
        companyId: String(data.companyId || ""),
        subscriptionId: String(data.subscriptionId || ""),
        applicationId: String(data.applicationId || ""),
      },
    });
  }
);


