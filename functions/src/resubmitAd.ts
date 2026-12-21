import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { extractOwnedStoragePath, deleteOwnedStorageFiles } from "./storageHelpers";
import { txWriteActivityLog } from "./activityJournal";
import { safeWriteAdminNotification } from "./notifications";
import { isAdVipCornerEligible } from "./vipCorner";
import {
  ALLOWED_CORS_ORIGINS,
  sanitizeHttpsPortalUrl,
  sanitizeContactPhones,
  sanitizeCvVisibility,
} from "./securityHelpers";

const CALLABLE_OPTIONS = {
  region: process.env.FUNCTION_REGION || "us-central1",
  maxInstances: 10,
  memory: "256MiB" as const,
  timeoutSeconds: 20,
  cors: ALLOWED_CORS_ORIGINS,
};

// Liste blanche stricte des champs modifiables par l'annonceur lors d'une correction / réémission
const ALLOWED_RESUBMIT_FIELDS = [
  "title",
  "description",
  "price",
  "priceMax",
  "priceUnit",
  "location",
  "contactName",
  "contactPhone",
  "contactPhones",
  "applicationPortalUrl",
  "hasWhatsapp",
  "images",
  "mainCategory",
  "transactionType",
  "propertyType",
  "vehicleData",
  "bricCategory",
  "domesticJobType",
  "jobKind",
  "tutoringData",
  "necrologieData",
  "avisRechercheData",
  "autresEmploisData",
  "eventData",
  "cvUrl",
  "cvFileName",
  "cvFileType",
  "cvFileSize",
  "cvVisibility",
  "jobDocUrl",
  "jobDocFileName",
  "jobDocFileType",
  "jobDocFileSize",
  "videoUrl",
];

const CATEGORY_SPECIFIC_KEYS = [
  "propertyType",
  "vehicleData",
  "tutoringData",
  "necrologieData",
  "avisRechercheData",
  "autresEmploisData",
  "eventData",
  "domesticJobType",
  "bricCategory",
  "jobKind",
  "cvUrl",
  "cvFileName",
  "cvFileType",
  "cvFileSize",
  "jobDocUrl",
  "jobDocFileName",
  "jobDocFileType",
  "jobDocFileSize",
];

/**
 * resubmitAd : Réémission / correction d'une annonce par son propriétaire (B-02, Étape 3.4).
 * Permet la transition ACTIVE | REJECTED -> PENDING_REVIEW sans faille de privilèges.
 */
export const resubmitAd = onCall(CALLABLE_OPTIONS, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Authentification requise pour modifier une annonce.");
  }

  const { adId, updates, deletedKeys } = request.data || {};
  if (!adId || typeof adId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
  }

  if (!updates || typeof updates !== "object") {
    throw new HttpsError("invalid-argument", "Champs de mise à jour requis.");
  }

  // Filtrage strict par liste blanche
  const filteredUpdates: Record<string, any> = {};
  for (const field of ALLOWED_RESUBMIT_FIELDS) {
    if (updates[field] !== undefined) {
      if (updates[field] === null) {
        filteredUpdates[field] = FieldValue.delete();
      } else {
        filteredUpdates[field] = updates[field];
      }
    }
  }

  // Validation préliminaire des URLs d'images appartenant à l'utilisateur ; le plafond réel ad.maxPhotos est vérifié en transaction
  if (Array.isArray(filteredUpdates.images)) {
    const uid = request.auth.uid;
    filteredUpdates.images = filteredUpdates.images
      .filter(
        (img: unknown) =>
          typeof img === "string" &&
          extractOwnedStoragePath(img, uid, ["ads"]) !== null
      )
      .slice(0, 5);
  }

  if (filteredUpdates.cvVisibility !== undefined && typeof filteredUpdates.cvVisibility === "string") {
    filteredUpdates.cvVisibility = sanitizeCvVisibility(filteredUpdates.cvVisibility);
  }

  // Validation des champs édités (F2) — le téléphone optionnel pour Employeur vérifié est revalidé après lecture userData en transaction
  if (
    filteredUpdates.contactPhone !== undefined &&
    filteredUpdates.contactPhone !== null &&
    String(filteredUpdates.contactPhone).trim() !== ""
  ) {
    const digits = String(filteredUpdates.contactPhone).replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) {
      throw new HttpsError("invalid-argument", "Numéro de téléphone de contact invalide.");
    }
  }
  if (filteredUpdates.title !== undefined) {
    const cleanTitle = String(filteredUpdates.title || "").trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 150) {
      throw new HttpsError("invalid-argument", "Le titre doit comporter entre 3 et 150 caractères.");
    }
    filteredUpdates.title = cleanTitle;
  }
  if (filteredUpdates.description !== undefined) {
    const cleanDesc = String(filteredUpdates.description || "").trim();
    if (cleanDesc.length > 4000) {
      throw new HttpsError("invalid-argument", "La description ne peut dépasser 4000 caractères.");
    }
    filteredUpdates.description = cleanDesc;
  }
  if (filteredUpdates.price !== undefined && filteredUpdates.price !== null) {
    const numPrice = Number(filteredUpdates.price);
    if (isNaN(numPrice) || numPrice < 0) {
      throw new HttpsError("invalid-argument", "Le prix doit être un nombre positif ou nul.");
    }
    filteredUpdates.price = numPrice;
  }

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);
  const nowIso = new Date().toISOString();
  const filesToCleanup: unknown[] = [];

  await db.runTransaction(async (tx) => {
    const adDoc = await tx.get(adRef);
    if (!adDoc.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const ad = adDoc.data() || {};

    // Contrôle d'appartenance strict (F2) : seul le propriétaire authentifié peut réémettre son annonce
    if (!ad.userId || ad.userId !== request.auth!.uid) {
      throw new HttpsError("permission-denied", "Vous n'êtes pas le propriétaire de cette annonce.");
    }

    const currentStatus = ad.status;
    if (currentStatus !== "ACTIVE" && currentStatus !== "REJECTED" && currentStatus !== "PENDING_REVIEW") {
      throw new HttpsError("failed-precondition", `Une annonce au statut ${currentStatus} ne peut pas être réémise.`);
    }

    // Lecture utilisateur pour quotas, KYC et privilèges Employeur/Entreprise vérifié
    const userDoc = await tx.get(db.collection("users").doc(request.auth!.uid));
    const userData = userDoc.exists ? userDoc.data() || {} : {};
    const isExempt = Boolean(userData.isExempt || userData.exemptFromPaymentAndKyc);
    const isVerifiedEmployer = Boolean(
      !userData.isEmployerBadgePaused &&
      (userData.isVerifiedEmployer || userData.businessVerificationStatus === "VERIFIED")
    );

    if (
      filteredUpdates.contactPhone !== undefined &&
      filteredUpdates.contactPhone !== null &&
      String(filteredUpdates.contactPhone).trim() === "" &&
      !isVerifiedEmployer
    ) {
      throw new HttpsError("invalid-argument", "Un numéro de téléphone de contact valide est requis.");
    }

    if (isVerifiedEmployer) {
      if (filteredUpdates.contactPhones !== undefined && Array.isArray(filteredUpdates.contactPhones)) {
        const cleanPhones = sanitizeContactPhones(filteredUpdates.contactPhones);
        filteredUpdates.contactPhones = cleanPhones;
        if (cleanPhones.length > 0 && (!filteredUpdates.contactPhone || String(filteredUpdates.contactPhone).trim() === "")) {
          filteredUpdates.contactPhone = cleanPhones[0];
        }
      }
      if (filteredUpdates.applicationPortalUrl !== undefined && typeof filteredUpdates.applicationPortalUrl === "string") {
        const cleanPortal = sanitizeHttpsPortalUrl(filteredUpdates.applicationPortalUrl);
        filteredUpdates.applicationPortalUrl = cleanPortal ?? FieldValue.delete();
      }
    } else {
      delete filteredUpdates.contactPhones;
      delete filteredUpdates.applicationPortalUrl;
    }

    // Plafond strict de photos autorisées sur l'annonce (sans élévation gratuite vers 5)
    if (Array.isArray(filteredUpdates.images)) {
      const tierCap =
        userData.subscriptionTier === "BUSINESS" || userData.subscriptionTier === "VIP" || isExempt
          ? 5
          : userData.subscriptionTier === "ELITE"
            ? 4
            : 3;
      const existingCount = Array.isArray(ad.images) ? ad.images.length : 0;
      const maxPhotosAllowed = isExempt
        ? 5
        : Math.min(5, Math.max(Number(ad.maxPhotos || tierCap || 3), existingCount));
      filteredUpdates.images = filteredUpdates.images.slice(0, maxPhotosAllowed);
    }

    // Sécurité vidéo (E1, S8) : interdire l'ajout d'une vidéo payante lors de l'édition si non payée à l'origine
    if (filteredUpdates.videoUrl && typeof filteredUpdates.videoUrl === "string") {
      const validVideo = extractOwnedStoragePath(filteredUpdates.videoUrl, request.auth!.uid, ["videos"]) !== null;
      const hasPaidVideoEntitlement = Boolean(ad.videoUrl || (ad.paymentVerified && ad.paidVideo) || isExempt);
      if (!validVideo || !hasPaidVideoEntitlement) {
        delete filteredUpdates.videoUrl;
      }
    }

    // S8 : Valider également les documents CV / jobDoc (racine + autresEmploisData)
    if (typeof filteredUpdates.cvUrl === "string" && extractOwnedStoragePath(filteredUpdates.cvUrl, request.auth!.uid, ["cvs"]) === null) {
      delete filteredUpdates.cvUrl;
    }
    if (typeof filteredUpdates.jobDocUrl === "string" && extractOwnedStoragePath(filteredUpdates.jobDocUrl, request.auth!.uid, ["cvs"]) === null) {
      delete filteredUpdates.jobDocUrl;
    }
    if (filteredUpdates.autresEmploisData && typeof filteredUpdates.autresEmploisData === "object") {
      const nested = { ...filteredUpdates.autresEmploisData };
      if (typeof nested.cvUrl === "string" && extractOwnedStoragePath(nested.cvUrl, request.auth!.uid, ["cvs"]) === null) {
        delete nested.cvUrl;
      }
      if (typeof nested.jobDocUrl === "string" && extractOwnedStoragePath(nested.jobDocUrl, request.auth!.uid, ["cvs"]) === null) {
        delete nested.jobDocUrl;
      }
      filteredUpdates.autresEmploisData = nested;
    }

    // S16 : Verrouiller contactName après validation KYC
    if (userData.isKycVerified || userData.idVerificationStatus === "VERIFIED") {
      filteredUpdates.contactName = userData.verifiedName || userData.name || ad.contactName;
    }
    filteredUpdates.isEmployerVerified = isVerifiedEmployer;
    if (userData.companyId) {
      filteredUpdates.companyId = userData.companyId;
      if (userData.companySlug) filteredUpdates.companySlug = userData.companySlug;
    }

    const mergedForVip = { ...ad, ...filteredUpdates };
    const nextIsVipCorner = isAdVipCornerEligible({
      mainCategory: mergedForVip.mainCategory,
      price: mergedForVip.price,
      priceUnit: mergedForVip.priceUnit,
      transactionType: mergedForVip.transactionType,
      propertyType: mergedForVip.propertyType,
      vehicleData: mergedForVip.vehicleData,
    });
    filteredUpdates.isVipCorner = nextIsVipCorner;

    const nextPayload: Record<string, any> = {
      ...filteredUpdates,
      status: "PENDING_REVIEW",
      moderatedAt: FieldValue.delete(),
      moderationReason: FieldValue.delete(),
      rejectionReason: FieldValue.delete(),
      updatedAt: nowIso,
      resubmittedAt: nowIso,
    };

    // F2 : Geler l'horloge d'expiration pendant la re-modération d'une annonce active
    if (currentStatus === "ACTIVE" && ad.expiresAt && !ad.reviewPausedAt) {
      nextPayload.reviewPausedAt = nowIso;
    }

    // Gestion de la suppression explicite de champs (E2, D10)
    if (Array.isArray(deletedKeys)) {
      for (const k of deletedKeys) {
        if (ALLOWED_RESUBMIT_FIELDS.includes(k)) {
          nextPayload[k] = FieldValue.delete();
        }
      }
    }

    // Si la catégorie a changé, supprimer les anciens champs spécifiques (D9)
    if (filteredUpdates.mainCategory && ad.mainCategory && ad.mainCategory !== filteredUpdates.mainCategory) {
      for (const catKey of CATEGORY_SPECIFIC_KEYS) {
        if (!(catKey in filteredUpdates)) {
          nextPayload[catKey] = FieldValue.delete();
        }
      }
    }

    // S9 : Identifier les fichiers remplacés ou supprimés à nettoyer dans Storage
    if (Array.isArray(ad.images) && Array.isArray(filteredUpdates.images)) {
      const kept = new Set(filteredUpdates.images);
      for (const oldImg of ad.images) {
        if (typeof oldImg === "string" && !kept.has(oldImg)) {
          filesToCleanup.push(oldImg);
        }
      }
    }
    for (const mediaKey of ["videoUrl", "cvUrl", "jobDocUrl"] as const) {
      const oldVal = ad[mediaKey];
      const wasDeleted = Array.isArray(deletedKeys) && deletedKeys.includes(mediaKey);
      const wasReplaced =
        typeof filteredUpdates[mediaKey] === "string" && filteredUpdates[mediaKey] !== oldVal;
      if (oldVal && (wasDeleted || wasReplaced)) {
        filesToCleanup.push(oldVal);
      }
    }

    // Si l'annonce était active avec un boost en cours, geler le boost pendant la modération
    if (currentStatus === "ACTIVE" && ad.isFeatured && ad.featuredUntil) {
      const featUntilMs = new Date(ad.featuredUntil).getTime();
      if (featUntilMs > Date.now()) {
        nextPayload.featuredPausedAt = nowIso;
        nextPayload.isFeatured = false;
      }
    }

    tx.update(adRef, nextPayload);

    txWriteActivityLog(tx, db, {
      action: "AD_RESUBMITTED",
      category: "ADS",
      source: "SITE",
      severity: "INFO",
      sensitive: false,
      summary: `Annonce modifiée et resoumise à la modération : « ${filteredUpdates.title || ad.title || adId} »`,
      actorId: request.auth!.uid,
      actorRole: String((request.auth!.token as any)?.role || "USER"),
      targetType: "AD",
      targetId: adId,
      targetLabel: String(filteredUpdates.title || ad.title || adId),
      metadata: {
        previousStatus: currentStatus,
        newStatus: "PENDING_REVIEW",
        updatedFields: Object.keys(filteredUpdates),
      },
    });
  });

  if (filesToCleanup.length > 0) {
    await deleteOwnedStorageFiles(filesToCleanup, request.auth.uid, ["ads", "cvs", "videos"]);
  }

  await safeWriteAdminNotification(db, {
    notifId: `ad_resubmit_${adId}_${Date.now()}`,
    audience: "ADMIN",
    type: "AD_PENDING_REVIEW",
    severity: "INFO",
    title: "Annonce modifiée en attente de validation",
    message: `Annonce « ${String(request.data?.updates?.title || adId).slice(0, 70)} » resoumise à la modération.`,
    targetType: "AD",
    targetId: adId,
  });

  return { success: true, adId };
});
