import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { extractOwnedStoragePath, deleteOwnedStorageFiles } from "./storageHelpers";

const CALLABLE_OPTIONS = {
  region: process.env.FUNCTION_REGION || "us-central1",
  maxInstances: 10,
  memory: "256MiB" as const,
  timeoutSeconds: 20,
  cors: true,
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

  // Cap photos à 5 max (quota maximum de la plateforme) et validation bucket/propriétaire (P5, E1, S8)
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

  // Validation des champs édités (F2)
  if (filteredUpdates.contactPhone !== undefined && filteredUpdates.contactPhone !== null) {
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

    // Sécurité vidéo (E1, S8) : interdire l'ajout d'une vidéo payante lors de l'édition si non payée à l'origine
    if (filteredUpdates.videoUrl) {
      const validVideo = extractOwnedStoragePath(filteredUpdates.videoUrl, request.auth!.uid, ["videos"]) !== null;
      if (!validVideo || (!ad.videoUrl && !ad.hasVideo)) {
        delete filteredUpdates.videoUrl;
      }
    }

    // S8 : Valider également les documents CV / jobDoc éventuels
    if (typeof filteredUpdates.cvUrl === "string" && extractOwnedStoragePath(filteredUpdates.cvUrl, request.auth!.uid, ["cvs"]) === null) {
      delete filteredUpdates.cvUrl;
    }
    if (typeof filteredUpdates.jobDocUrl === "string" && extractOwnedStoragePath(filteredUpdates.jobDocUrl, request.auth!.uid, ["cvs"]) === null) {
      delete filteredUpdates.jobDocUrl;
    }

    // S16 : Verrouiller contactName après validation KYC
    const userDoc = await tx.get(db.collection("users").doc(request.auth!.uid));
    const userData = userDoc.exists ? userDoc.data() || {} : {};
    if (userData.isKycVerified || userData.idVerificationStatus === "VERIFIED") {
      filteredUpdates.contactName = userData.verifiedName || userData.name || ad.contactName;
    }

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
  });

  if (filesToCleanup.length > 0) {
    await deleteOwnedStorageFiles(filesToCleanup, request.auth.uid, ["ads", "cvs", "videos"]);
  }

  return { success: true, adId };
});
