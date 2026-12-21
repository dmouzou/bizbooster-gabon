import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { getAuth } from "firebase-admin/auth";
import { extractOwnedStoragePath, deleteOwnedStorageFiles } from "../storageHelpers";
import { txWriteActivityLog, safeWriteActivityLog } from "../activityJournal";
import { ALLOWED_CORS_ORIGINS, sanitizeCvVisibility } from "../securityHelpers";
import { txWriteUserNotification, cleanText } from "../notifications";
import { syncCompanyOnEmployerApproval } from "../companies";

/**
 * Garde d'authentification et de rôle pour la modération côté serveur (Phase 3 - Étape 3.1)
 */
export async function assertAdmin(auth: any): Promise<{ uid: string; email?: string; isSuperAdmin: boolean }> {
  if (!auth) {
    throw new HttpsError("unauthenticated", "Authentification requise.");
  }
  const role = auth.token?.role;
  if (role === "SUPER_ADMIN" || role === "SUPER ADMIN") {
    return { uid: auth.uid, email: auth.token?.email, isSuperAdmin: true };
  }
  if (role === "ADMIN") {
    return { uid: auth.uid, email: auth.token?.email, isSuperAdmin: false };
  }

  // Repli sécurisé sur le document Firestore si le claim n'est pas encore rechargé
  const db = getFirestore();
  const userSnap = await db.collection("users").doc(auth.uid).get();
  if (userSnap.exists) {
    const data = userSnap.data() || {};
    const docRole = String(data.role || "").toUpperCase().replace(/[\s_-]+/g, "");
    if (docRole === "SUPERADMIN") {
      return { uid: auth.uid, email: auth.token?.email || data.email, isSuperAdmin: true };
    }
    if (docRole === "ADMIN") {
      return { uid: auth.uid, email: auth.token?.email || data.email, isSuperAdmin: false };
    }
  }

  throw new HttpsError("permission-denied", "Action réservée aux administrateurs.");
}

export async function assertSuperAdmin(auth: any): Promise<{ uid: string; email?: string }> {
  const admin = await assertAdmin(auth);
  if (!admin.isSuperAdmin) {
    throw new HttpsError("permission-denied", "Action strictement réservée au Super Administrateur.");
  }
  return admin;
}

const CALLABLE_OPTIONS = {
  region: process.env.FUNCTION_REGION || "us-central1",
  maxInstances: 5,
  memory: "256MiB" as const,
  timeoutSeconds: 30,
  cors: ALLOWED_CORS_ORIGINS,
};

/**
 * 1. rejectAd : Rejet d'annonce côté serveur en transaction atomique avec journal et notification
 */
export const rejectAd = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { adId, reason } = request.data || {};
  if (!adId || typeof adId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
  }
  const cleanReason = cleanText(reason || "Critères de conformité non respectés.", 500);

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await db.runTransaction(async (tx) => {
    const adDoc = await tx.get(adRef);
    if (!adDoc.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const ad = adDoc.data() || {};

    // Idempotence : si déjà rejetée avec le même motif, rien à réécrire
    if (ad.status === "REJECTED" && ad.moderationReason === cleanReason) {
      return;
    }

    const rejectUpdates: Record<string, unknown> = {
      status: "REJECTED",
      moderationReason: cleanReason,
      moderatedAt: nowIso,
      moderatedBy: admin.uid,
      updatedAt: nowIso,
    };
    if (ad.isFeatured && ad.featuredUntil && new Date(ad.featuredUntil).getTime() > nowMs) {
      rejectUpdates.featuredPausedAt = nowIso;
      rejectUpdates.isFeatured = false;
    }
    tx.update(adRef, rejectUpdates);

    // Journal d'audit atomique
    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "REJECT_AD",
      targetId: adId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      adTitle: ad.title || "Sans titre",
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "REJECT_AD",
      category: "MODERATION",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: false,
      summary: `Annonce « ${ad.title || "Sans titre"} » rejetée par la modération`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "AD",
      targetId: adId,
      targetLabel: ad.title || "Sans titre",
      reason: cleanReason,
      metadata: {
        previousStatus: ad.status || null,
        newStatus: "REJECTED",
        ownerUserId: ad.userId || null,
        category: ad.mainCategory || null,
      },
    });

    // Notification utilisateur dans user_notifications
    if (ad.userId) {
      txWriteUserNotification(tx, db, {
        userId: String(ad.userId),
        notifId: `rej_${adId}_${nowMs}`,
        type: "AD_REJECTED",
        severity: "ERROR",
        title: "Annonce non validée par la modération",
        message: `Votre annonce « ${ad.title || ""} » n'a pas été validée. Motif : ${cleanReason}`,
        targetType: "AD",
        targetId: adId,
        adId,
        timestampMs: nowMs,
      });
    }
  });

  return { success: true, adId };
});

/**
 * 1b. rejectExtension (B-11) : Rejet d'une extension payée sans affecter le statut ACTIVE de l'annonce
 */
export const rejectExtension = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { adId, reason } = request.data || {};
  if (!adId || typeof adId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
  }
  const cleanReason = String(reason || "Extension refusée par la modération").trim();

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);
  const nowIso = new Date().toISOString();

  await db.runTransaction(async (tx) => {
    const adDoc = await tx.get(adRef);
    if (!adDoc.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const ad = adDoc.data() || {};
    if (!ad.pendingExtension) {
      return; // Déjà traitée
    }

    tx.update(adRef, {
      pendingExtension: FieldValue.delete(),
      updatedAt: nowIso,
    });

    // Journal d'audit
    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "REJECT_EXTENSION",
      targetId: adId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      adTitle: ad.title || "Sans titre",
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "REJECT_EXTENSION",
      category: "MODERATION",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: false,
      summary: `Prolongation refusée pour l'annonce « ${ad.title || "Sans titre"} »`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "AD",
      targetId: adId,
      targetLabel: ad.title || "Sans titre",
      reason: cleanReason,
      metadata: {
        ownerUserId: ad.userId || null,
        requestedDays: ad.pendingExtension?.days || null,
      },
    });

    // Notification utilisateur
    if (ad.userId) {
      const extMs = Date.parse(nowIso) || Date.now();
      txWriteUserNotification(tx, db, {
        userId: String(ad.userId),
        notifId: `ext_rej_${adId}_${extMs}`,
        type: "EXTENSION_REJECTED",
        severity: "WARNING",
        title: "Prolongation non accordée",
        message: `Votre demande d'extension pour l'annonce « ${ad.title || ""} » n'a pas été validée. Motif : ${cleanReason.slice(0, 450)}. Votre annonce reste active jusqu'à son échéance initiale.`,
        targetType: "AD",
        targetId: adId,
        adId,
        timestampMs: extMs,
      });
    }
  });

  return { success: true, adId };
});

/**
 * 1c. suspendAd (F3) : Suspension administrative d'une annonce en ligne (sans l'assimiler à un rejet).
 * Gèle le boost actif et la durée restante, journalise SUSPEND_AD et notifie l'utilisateur.
 */
export const suspendAd = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { adId, reason } = request.data || {};
  if (!adId || typeof adId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
  }
  const cleanReason = String(reason || "Annonce suspendue par la modération.").trim().slice(0, 500);

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  await db.runTransaction(async (tx) => {
    const adDoc = await tx.get(adRef);
    if (!adDoc.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }
    const ad = adDoc.data() || {};
    if (ad.status === "SUSPENDED" && ad.suspensionReason === cleanReason) {
      return;
    }

    const adUpdates: Record<string, unknown> = {
      status: "SUSPENDED",
      suspensionReason: cleanReason,
      suspendedAt: nowIso,
      moderatedAt: nowIso,
      moderatedBy: admin.uid,
      updatedAt: nowIso,
    };

    if (ad.isFeatured && ad.featuredUntil && new Date(ad.featuredUntil).getTime() > now) {
      adUpdates.featuredPausedAt = nowIso;
      adUpdates.isFeatured = false;
    }

    tx.update(adRef, adUpdates);

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "SUSPEND_AD",
      targetId: adId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      adTitle: ad.title || "Sans titre",
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "SUSPEND_AD",
      category: "MODERATION",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: false,
      summary: `Annonce « ${ad.title || "Sans titre"} » suspendue par la modération`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "AD",
      targetId: adId,
      targetLabel: ad.title || "Sans titre",
      reason: cleanReason,
      metadata: {
        previousStatus: ad.status || null,
        newStatus: "SUSPENDED",
        ownerUserId: ad.userId || null,
        boostPaused: Boolean(adUpdates.featuredPausedAt),
      },
    });

    if (ad.userId) {
      txWriteUserNotification(tx, db, {
        userId: String(ad.userId),
        notifId: `susp_${adId}_${now}`,
        type: "AD_SUSPENDED",
        severity: "WARNING",
        title: "Annonce suspendue par la modération",
        message: `Votre annonce « ${ad.title || ""} » a été suspendue. Motif : ${cleanReason}`,
        targetType: "AD",
        targetId: adId,
        adId,
        timestampMs: now,
      });
    }
  });

  return { success: true, adId };
});

/**
 * 2. deleteAd : Suppression d'annonce côté serveur avec résolution des signalements,
 * nettoyage Storage (B22) et audit (B28)
 */
export const deleteAd = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { adId, reason } = request.data || {};
  if (!adId || typeof adId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce requis.");
  }
  const cleanReason = String(reason || "Suppression administrative").trim();

  const db = getFirestore();
  const adRef = db.collection("ads").doc(adId);

  let deletedAdData: Record<string, unknown> | null = null;

  await db.runTransaction(async (tx) => {
    const adDoc = await tx.get(adRef);
    if (!adDoc.exists) {
      return; // Idempotent
    }
    const ad = adDoc.data() || {};
    deletedAdData = ad;
    tx.delete(adRef);

    // Journal d'audit atomique
    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "DELETE_AD",
      targetId: adId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      adTitle: ad.title || "Sans titre",
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "DELETE_AD",
      category: "MODERATION",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: false,
      summary: `Annonce « ${ad.title || "Sans titre"} » supprimée par l'administration`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "AD",
      targetId: adId,
      targetLabel: ad.title || "Sans titre",
      reason: cleanReason,
      metadata: {
        previousStatus: ad.status || null,
        ownerUserId: ad.userId || null,
        category: ad.mainCategory || null,
      },
    });
  });

  // B28: Résoudre les signalements associés en tâche de fond par lots <= 450 (uniquement PENDING pour ne pas écraser DISMISSED)
  try {
    const reportsSnap = await db
      .collection("reports")
      .where("adId", "==", adId)
      .where("status", "==", "PENDING")
      .get();
    const docs = reportsSnap.docs;
    const CHUNK_SIZE = 450;
    for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
      const chunk = docs.slice(i, i + CHUNK_SIZE);
      const batch = db.batch();
      chunk.forEach((rep) => {
        batch.update(rep.ref, {
          status: "RESOLVED",
          resolutionNote: "Annonce supprimée par la modération.",
          resolutionNotes: "Annonce supprimée par la modération.",
          resolvedAt: FieldValue.serverTimestamp(),
          resolvedBy: admin.uid,
        });
      });
      await batch.commit();
    }
  } catch (err) {
    console.warn("[deleteAd] Résolution des rapports associée:", err);
  }

  // B22 & S9: Nettoyage Storage strict (bucket projet + préfixe du propriétaire uniquement)
  if (deletedAdData) {
    try {
      const ad = deletedAdData as Record<string, unknown>;
      const ownerUid = typeof ad.userId === "string" ? ad.userId : undefined;
      const filesToDelete: unknown[] = [];
      if (Array.isArray(ad.images)) {
        filesToDelete.push(...ad.images);
      }
      if (ad.videoUrl) filesToDelete.push(ad.videoUrl);
      if (ad.cvUrl) filesToDelete.push(ad.cvUrl);
      if (ad.jobDocUrl) filesToDelete.push(ad.jobDocUrl);
      const autresEmplois = ad.autresEmploisData as Record<string, unknown> | undefined;
      if (autresEmplois?.cvUrl) filesToDelete.push(autresEmplois.cvUrl);
      if (autresEmplois?.jobDocUrl) filesToDelete.push(autresEmplois.jobDocUrl);

      await deleteOwnedStorageFiles(filesToDelete, ownerUid, ["ads", "cvs", "videos"]);
    } catch (storageErr) {
      console.warn("[deleteAd] Erreur nettoyage storage:", storageErr);
    }

    // Nettoyage des notifications orphelines liées à cette annonce + notification de suppression
    try {
      const orphanSnap = await db.collection("user_notifications").where("adId", "==", adId).limit(400).get();
      if (!orphanSnap.empty) {
        await commitDeletesInChunks(
          db,
          orphanSnap.docs.map((d) => d.ref)
        );
      }
      const deletedAdOwnerUid = typeof (deletedAdData as Record<string, unknown>).userId === "string"
        ? String((deletedAdData as Record<string, unknown>).userId)
        : "";
      if (deletedAdOwnerUid) {
        const nowDel = Date.now();
        await db.collection("user_notifications").doc(`${deletedAdOwnerUid}_del_${adId}_${nowDel}`).set({
          id: `${deletedAdOwnerUid}_del_${adId}_${nowDel}`,
          notifId: `del_${adId}_${nowDel}`,
          userId: deletedAdOwnerUid,
          type: "AD_DELETED",
          severity: "ERROR",
          title: "Annonce supprimée par la modération",
          message: `Votre annonce « ${cleanText((deletedAdData as Record<string, unknown>).title, 80) || adId} » a été retirée. Motif : ${cleanText(reason || "Non-conformité aux règles.", 300)}`,
          targetType: "SYSTEM",
          targetId: null,
          adId: null,
          isRead: false,
          readAt: null,
          status: "DISPATCHED",
          dispatchedAt: new Date(nowDel).toISOString(),
          createdAt: FieldValue.serverTimestamp(),
          timestamp: nowDel,
          expireAt: new Date(nowDel + 90 * 86400000),
        });
      }
    } catch (notifErr) {
      console.warn("[deleteAd] Erreur nettoyage notifications:", notifErr);
    }
  }

  return { success: true, adId };
});

/**
 * 3. approveKyc : Approbation KYC côté serveur avec contrôle d'intégrité de l'image (S-06, B20)
 */
export const approveKyc = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { uid, idDocumentUrl } = request.data || {};
  if (!uid || typeof uid !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }
  // B20: idDocumentUrl obligatoire
  if (!idDocumentUrl || typeof idDocumentUrl !== "string") {
    throw new HttpsError("invalid-argument", "idDocumentUrl est obligatoire pour approuver un KYC.");
  }

  // B20 & S7: Valider que le chemin cible appartient au bucket du projet sous kyc/{uid}/ et existe réellement
  const objectPath = extractOwnedStoragePath(idDocumentUrl, uid, ["kyc"]);
  if (!objectPath) {
    throw new HttpsError(
      "invalid-argument",
      "Le document KYC doit être un fichier stocké sur le bucket du projet sous kyc/{uid}/."
    );
  }

  try {
    const [exists] = await getStorage().bucket().file(objectPath).exists();
    if (!exists) {
      throw new HttpsError(
        "failed-precondition",
        "Le fichier KYC est introuvable dans Firebase Storage."
      );
    }
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    console.warn("[approveKyc] Erreur vérification existence fichier Storage:", err);
  }

  const db = getFirestore();
  const userRef = db.collection("users").doc(uid);
  const nowIso = new Date().toISOString();

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }
    const data = userDoc.data() || {};

    // Idempotence : si déjà validé, aucun effet redondant
    if (data.idVerificationStatus === "VERIFIED") {
      return;
    }

    // Vérifier que le statut était PENDING et que idDocumentUrl correspond
    if (data.idVerificationStatus !== "PENDING") {
      throw new HttpsError("failed-precondition", "Le KYC de cet utilisateur n'est pas en attente (PENDING).");
    }
    if (data.idDocumentUrl !== idDocumentUrl) {
      throw new HttpsError("invalid-argument", "Le document affiché ne correspond plus à la soumission en cours.");
    }

    tx.update(userRef, {
      idVerificationStatus: "VERIFIED",
      isKycVerified: true,
      isVerified: true,
      idVerifiedAt: nowIso,
      verifiedName: data.name || data.contactName || null,
      idRejectionReason: FieldValue.delete(),
      updatedAt: nowIso,
    });

    // Journal d'audit
    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "APPROVE_KYC",
      targetId: uid,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "APPROVE_KYC",
      category: "KYC",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: false,
      summary: `Vérification d'identité KYC validée pour ${data.name || uid}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "USER",
      targetId: uid,
      targetLabel: (data.name as string) || uid,
      metadata: {
        documentType: data.idDocumentType || "CNI",
        previousStatus: data.idVerificationStatus || "PENDING",
        newStatus: "VERIFIED",
      },
    });

    // Notification utilisateur
    const kycMs = Date.parse(nowIso) || Date.now();
    txWriteUserNotification(tx, db, {
      userId: uid,
      notifId: `kyc_verified_${uid}_${kycMs}`,
      type: "IDENTITY_VERIFIED",
      severity: "SUCCESS",
      title: "Identité validée avec succès !",
      message: "Félicitations, votre pièce d'identité a été validée. Le badge de confiance « Annonceur Vérifié » et les candidatures en 1 clic sont actifs.",
      targetType: "USER",
      targetId: uid,
      timestampMs: kycMs,
    });
  });

  return { success: true, uid };
});

/**
 * 4. rejectKyc : Rejet KYC côté serveur avec motif propre (S-06)
 */
export const rejectKyc = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { uid, reason } = request.data || {};
  if (!uid || typeof uid !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }
  const cleanReason = cleanText(reason || "Document illisible ou non conforme.", 500);

  const db = getFirestore();
  const userRef = db.collection("users").doc(uid);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }

    const targetUserData = userDoc.data() || {};

    tx.update(userRef, {
      idVerificationStatus: "REJECTED",
      isKycVerified: false,
      isVerified: false,
      idRejectionReason: cleanReason,
      idRejectedAt: nowIso,
      updatedAt: nowIso,
    });

    // Journal d'audit
    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "REJECT_KYC",
      targetId: uid,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "REJECT_KYC",
      category: "KYC",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: false,
      summary: `Pièce d'identité KYC rejetée pour ${targetUserData.name || uid}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "USER",
      targetId: uid,
      targetLabel: (targetUserData.name as string) || uid,
      reason: cleanReason,
      metadata: {
        documentType: targetUserData.idDocumentType || "CNI",
        previousStatus: targetUserData.idVerificationStatus || "PENDING",
        newStatus: "REJECTED",
      },
    });

    // Notification utilisateur
    txWriteUserNotification(tx, db, {
      userId: uid,
      notifId: `kyc_rej_${uid}_${nowMs}`,
      type: "KYC_REJECTED",
      severity: "ERROR",
      title: "Vérification d'identité non validée",
      message: `Votre document d'identité n'a pas pu être validé. Motif : ${cleanReason}`,
      targetType: "USER",
      targetId: uid,
      timestampMs: nowMs,
    });
  });

  return { success: true, uid };
});

/**
 * 5. setSubscription : Gestion des abonnements côté serveur en transaction (S-17)
 */
export const setSubscription = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertSuperAdmin(request.auth);
  const { userId, subscriptionTier, durationDays } = request.data || {};
  if (!userId || typeof userId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }
  const validTiers = ["STANDARD", "PRO", "ELITE", "BUSINESS"];
  if (!validTiers.includes(subscriptionTier)) {
    throw new HttpsError("invalid-argument", "Forfait invalide.");
  }

  const db = getFirestore();
  const userRef = db.collection("users").doc(userId);
  const now = Date.now();
  const days = Math.max(1, Math.min(365, Number(durationDays) || 30));
  const newExpiresAt = new Date(now + days * 86400000).toISOString();
  const nowIso = new Date(now).toISOString();

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }
    const data = userDoc.data() || {};
    const oldTier = data.subscriptionTier || "STANDARD";

    tx.update(userRef, {
      subscriptionTier,
      subscriptionExpiresAt: subscriptionTier === "STANDARD" ? FieldValue.delete() : newExpiresAt,
      subscriptionStartedAt: nowIso,
      updatedAt: nowIso,
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "SET_SUBSCRIPTION",
      targetId: userId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      oldTier,
      newTier: subscriptionTier,
      expiresAt: newExpiresAt,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "SET_SUBSCRIPTION",
      category: "ACCOUNTS",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: true,
      summary: `Forfait modifié (${oldTier} → ${subscriptionTier}) pour ${data.name || userId}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: "SUPER_ADMIN",
      targetType: "USER",
      targetId: userId,
      targetLabel: (data.name as string) || userId,
      metadata: {
        before: {subscriptionTier: oldTier},
        after: {subscriptionTier, expiresAt: subscriptionTier === "STANDARD" ? null : newExpiresAt},
        durationDays: days,
      },
    });
  });

  return { success: true, userId, subscriptionTier };
});

/**
 * 6. adjustBoosters : Ajustement sécurisé des boosters avec plafond (S-17)
 */
export const adjustBoosters = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertSuperAdmin(request.auth);
  const { userId, delta } = request.data || {};
  if (!userId || typeof userId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }
  const numericDelta = Number(delta);
  if (isNaN(numericDelta) || numericDelta === 0) {
    throw new HttpsError("invalid-argument", "Variation de boosters invalide.");
  }

  const db = getFirestore();
  const userRef = db.collection("users").doc(userId);
  let newTotal = 0;

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }
    const data = userDoc.data() || {};
    const current = Number(data.freeBoostsRemaining) || 0;
    newTotal = Math.max(0, Math.min(20, current + numericDelta));

    tx.update(userRef, {
      freeBoostsRemaining: newTotal,
      updatedAt: new Date().toISOString(),
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "ADJUST_BOOSTERS",
      targetId: userId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      delta: numericDelta,
      previous: current,
      newTotal,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "ADJUST_BOOSTERS",
      category: "ACCOUNTS",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: true,
      summary: `Solde de boosters ajusté (${current} → ${newTotal}) pour ${data.name || userId}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: "SUPER_ADMIN",
      targetType: "USER",
      targetId: userId,
      targetLabel: (data.name as string) || userId,
      metadata: {
        delta: numericDelta,
        before: {freeBoostsRemaining: current},
        after: {freeBoostsRemaining: newTotal},
      },
    });
  });

  return { success: true, userId, freeBoostsRemaining: newTotal };
});

/**
 * 7. resolveReport : Résolution de signalement côté serveur (F4)
 */
export const resolveReport = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { reportId, note } = request.data || {};
  if (!reportId || typeof reportId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant de signalement requis.");
  }

  const cleanNote = String(note || "").trim();
  const db = getFirestore();
  const reportRef = db.collection("reports").doc(reportId);

  await db.runTransaction(async (tx) => {
    const repDoc = await tx.get(reportRef);
    if (!repDoc.exists) {
      throw new HttpsError("not-found", "Signalement introuvable.");
    }
    const reportData = repDoc.data() || {};

    tx.update(reportRef, {
      status: "RESOLVED",
      resolutionNote: cleanNote,
      resolutionNotes: cleanNote,
      resolvedAt: FieldValue.serverTimestamp(),
      resolvedBy: admin.uid,
    });

    // F4: Décrémenter le compteur de signalements de l'annonce si le rapport était PENDING
    if (reportData.status === "PENDING" && reportData.adId) {
      const adRef = db.collection("ads").doc(reportData.adId);
      const adDoc = await tx.get(adRef);
      if (adDoc.exists) {
        const currentCount = Number(adDoc.data()?.reportsCount || 0);
        tx.update(adRef, {
          reportsCount: Math.max(0, currentCount - 1),
        });
      }
    }

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "RESOLVE_REPORT",
      targetId: reportId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      note: cleanNote,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "RESOLVE_REPORT",
      category: "REPORTS",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: false,
      summary: `Signalement résolu pour « ${reportData.adTitle || reportData.adId || reportId} »`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "REPORT",
      targetId: reportId,
      targetLabel: (reportData.adTitle as string) || reportId,
      reason: cleanNote || null,
      metadata: {
        adId: reportData.adId || null,
        reportReason: reportData.reason || null,
        previousStatus: reportData.status || "PENDING",
        newStatus: "RESOLVED",
      },
    });
  });

  return { success: true, reportId };
});

/**
 * 8. dismissReport : Rejet de signalement infondé côté serveur (F4)
 */
export const dismissReport = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { reportId, note } = request.data || {};
  if (!reportId || typeof reportId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant de signalement requis.");
  }

  const cleanNote = String(note || "").trim();
  const db = getFirestore();
  const reportRef = db.collection("reports").doc(reportId);

  await db.runTransaction(async (tx) => {
    const repDoc = await tx.get(reportRef);
    if (!repDoc.exists) {
      throw new HttpsError("not-found", "Signalement introuvable.");
    }
    const reportData = repDoc.data() || {};

    tx.update(reportRef, {
      status: "DISMISSED",
      dismissalNote: cleanNote,
      resolutionNote: cleanNote,
      resolutionNotes: cleanNote,
      dismissedAt: FieldValue.serverTimestamp(),
      dismissedBy: admin.uid,
    });

    // F4: Décrémenter le compteur de signalements de l'annonce si le rapport était PENDING
    if (reportData.status === "PENDING" && reportData.adId) {
      const adRef = db.collection("ads").doc(reportData.adId);
      const adDoc = await tx.get(adRef);
      if (adDoc.exists) {
        const currentCount = Number(adDoc.data()?.reportsCount || 0);
        tx.update(adRef, {
          reportsCount: Math.max(0, currentCount - 1),
        });
      }
    }

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "DISMISS_REPORT",
      targetId: reportId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      note: cleanNote,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "DISMISS_REPORT",
      category: "REPORTS",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: false,
      summary: `Signalement classé sans suite pour « ${reportData.adTitle || reportData.adId || reportId} »`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "REPORT",
      targetId: reportId,
      targetLabel: (reportData.adTitle as string) || reportId,
      reason: cleanNote || null,
      metadata: {
        adId: reportData.adId || null,
        reportReason: reportData.reason || null,
        previousStatus: reportData.status || "PENDING",
        newStatus: "DISMISSED",
      },
    });
  });

  return { success: true, reportId };
});

/**
 * 9. setExemption : Exonération VIP / paiement côté serveur (Super Admin only)
 */
export const setExemption = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertSuperAdmin(request.auth);
  const { userId, isExempt } = request.data || {};
  if (!userId || typeof userId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }

  const db = getFirestore();
  const userRef = db.collection("users").doc(userId);
  const boolExempt = Boolean(isExempt);

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }

    const targetData = userDoc.data() || {};

    tx.update(userRef, {
      exemptFromPaymentAndKyc: boolExempt,
      isExempt: boolExempt,
      ...(!boolExempt ? { freeBoostsRemaining: 0 } : {}),
      updatedAt: new Date().toISOString(),
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: boolExempt ? "EXEMPTION_GRANTED" : "EXEMPTION_REVOKED",
      targetId: userId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: boolExempt ? "EXEMPTION_GRANTED" : "EXEMPTION_REVOKED",
      category: "ACCOUNTS",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: true,
      summary: `${boolExempt ? "Exonération VIP accordée" : "Exonération VIP révoquée"} pour ${targetData.name || userId}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: "SUPER_ADMIN",
      targetType: "USER",
      targetId: userId,
      targetLabel: (targetData.name as string) || userId,
      metadata: {
        before: {isExempt: Boolean(targetData.isExempt || targetData.exemptFromPaymentAndKyc)},
        after: {isExempt: boolExempt},
      },
    });
  });

  return { success: true, userId, isExempt: boolExempt };
});

/**
 * 10. logKycView (S-14) : Journalise la consultation d'un document KYC par un administrateur
 */
export const logKycView = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { targetUserId } = request.data || {};
  if (!targetUserId || typeof targetUserId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }

  const db = getFirestore();

  // R2: Déduplication côté serveur (ignorer si déjà consulté par le même admin il y a moins de 15 minutes)
  const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);
  try {
    const recentSnap = await db
      .collection("moderation_logs")
      .where("action", "==", "KYC_VIEWED")
      .where("targetId", "==", targetUserId)
      .where("adminId", "==", admin.uid)
      .where("timestamp", ">=", fifteenMinutesAgo)
      .limit(1)
      .get();

    if (!recentSnap.empty) {
      return { success: true, deduplicated: true };
    }
  } catch (dedupErr) {
    // Si l'index composite manque pour la requête de dédup, continuer sans bloquer
    console.warn("[logKycView] Déduplication ignorée:", dedupErr);
  }

  const logRef = db.collection("moderation_logs").doc();
  await logRef.set({
    action: "KYC_VIEWED",
    targetId: targetUserId,
    adminId: admin.uid,
    adminEmail: admin.email || null,
    timestamp: FieldValue.serverTimestamp(),
  });

  await safeWriteActivityLog(db, {
    action: "KYC_VIEWED",
    category: "KYC",
    source: "ADMIN_PANEL",
    severity: "INFO",
    sensitive: false,
    summary: `Consultation du justificatif d'identité KYC (utilisateur ${targetUserId})`,
    actorId: admin.uid,
    actorEmail: admin.email || null,
    actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
    targetType: "USER",
    targetId: targetUserId,
  });

  return { success: true };
});

/**
 * 11. banUser (F9) : Fonction de blocage permanent d'un utilisateur par un administrateur.
 * - Désactive le compte Firebase Auth et révoque ses jetons.
 * - Marque le document utilisateur comme isBanned: true.
 * - Suspend immédiatement toutes ses annonces (ACTIVE / PENDING_REVIEW -> SUSPENDED).
 * - Enregistre ses numéros et email dans la collection 'blocklist'.
 * - Journalise l'action dans 'moderation_logs'.
 */
export const banUser = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { targetUserId, reason } = request.data || {};
  if (!targetUserId || typeof targetUserId !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur cible requis.");
  }

  if (targetUserId === admin.uid) {
    throw new HttpsError("failed-precondition", "Impossible de vous bannir vous-même.");
  }

  const cleanReason = String(reason || "Non-respect grave des conditions d'utilisation").trim();
  const db = getFirestore();
  const authAdmin = getAuth();
  const userRef = db.collection("users").doc(targetUserId);

  // 1. Interdire le ban d'un administrateur
  const targetDoc = await userRef.get();
  if (targetDoc.exists) {
    const targetData = targetDoc.data() || {};
    const targetRole = String(targetData.role || "").toUpperCase().replace(/[\s_-]+/g, "");
    if (targetRole === "ADMIN" || targetRole === "SUPERADMIN" || targetData.isSuperAdmin) {
      throw new HttpsError("permission-denied", "Impossible de bannir un compte administrateur.");
    }
  }

  // 2. Désactiver le compte Auth et révoquer les tokens
  try {
    await authAdmin.updateUser(targetUserId, { disabled: true });
    await authAdmin.revokeRefreshTokens(targetUserId);
  } catch (err: any) {
    console.warn(`[banUser] Avertissement désactivation Auth (${targetUserId}):`, err?.message);
  }

  const nowIso = new Date().toISOString();
  const userData = targetDoc.exists ? targetDoc.data() || {} : {};
  const phoneNumbersToBlock: string[] = [];
  if (userData.phoneNumber) phoneNumbersToBlock.push(String(userData.phoneNumber).trim());
  if (userData.contactPhone) phoneNumbersToBlock.push(String(userData.contactPhone).trim());
  const emailToBlock = userData.email ? String(userData.email).trim().toLowerCase() : null;

  await db.runTransaction(async (tx) => {
    tx.set(
      userRef,
      {
        isBanned: true,
        bannedAt: nowIso,
        banReason: cleanReason,
        bannedBy: admin.uid,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    for (const phone of phoneNumbersToBlock) {
      const cleanDigits = phone.replace(/\D/g, "");
      if (cleanDigits) {
        const blockRef = db.collection("blocklist").doc(`phone_${cleanDigits}`);
        tx.set(blockRef, {
          type: "PHONE",
          value: phone,
          userId: targetUserId,
          reason: cleanReason,
          bannedBy: admin.uid,
          createdAt: nowIso,
        });
      }
    }
    if (emailToBlock) {
      const blockRef = db.collection("blocklist").doc(`email_${emailToBlock.replace(/[^a-z0-9]/g, "_")}`);
      tx.set(blockRef, {
        type: "EMAIL",
        value: emailToBlock,
        userId: targetUserId,
        reason: cleanReason,
        bannedBy: admin.uid,
        createdAt: nowIso,
      });
    }

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "BAN_USER",
      targetId: targetUserId,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "BAN_USER",
      category: "ACCOUNTS",
      source: "ADMIN_PANEL",
      severity: "CRITICAL",
      sensitive: false,
      summary: `Compte banni définitivement : ${userData.name || targetUserId}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "USER",
      targetId: targetUserId,
      targetLabel: (userData.name as string) || targetUserId,
      reason: cleanReason,
      metadata: {
        blockedPhonesCount: phoneNumbersToBlock.length,
        blockedEmail: Boolean(emailToBlock),
      },
    });
  });

  try {
    const userAdsSnap = await db.collection("ads").where("userId", "==", targetUserId).get();
    const toSuspend = userAdsSnap.docs.filter((adDocSnap) => {
      const ad = adDocSnap.data();
      return ad.status === "ACTIVE" || ad.status === "PENDING_REVIEW";
    });
    for (let i = 0; i < toSuspend.length; i += 400) {
      const batch = db.batch();
      const slice = toSuspend.slice(i, i + 400);
      slice.forEach((adDocSnap) => {
        const ad = adDocSnap.data();
        const updates: Record<string, unknown> = {
          status: "SUSPENDED",
          suspensionReason: "COMPTE_BLOQUE",
          suspendedAt: nowIso,
          updatedAt: nowIso,
        };
        if (ad.isFeatured && ad.featuredUntil && new Date(ad.featuredUntil).getTime() > Date.now()) {
          updates.featuredPausedAt = nowIso;
          updates.isFeatured = false;
        }
        batch.update(adDocSnap.ref, updates);
      });
      await batch.commit();
    }
  } catch (err) {
    console.warn(`[banUser] Erreur lors de la suspension des annonces de ${targetUserId}:`, err);
  }

  return { success: true, targetUserId };
});

/**
 * 12. getSignedDocumentUrl (S6 & S7) : Délivre une URL signée de courte durée (15 min)
 * pour consulter de manière sécurisée KYC, justificatifs Employeurs et CVs / fiches de poste.
 */
export const getSignedDocumentUrl = onCall(CALLABLE_OPTIONS, async (request) => {
  const { pathOrUrl, folder, adId, applicationId } = (request.data || {}) as {
    pathOrUrl?: unknown;
    folder?: "kyc" | "cvs" | "business_verifications";
    adId?: unknown;
    applicationId?: unknown;
  };
  const allowedFolders =
    folder === "kyc"
      ? ["kyc"]
      : folder === "cvs"
        ? ["cvs"]
        : folder === "business_verifications"
          ? ["business_verifications"]
          : ["kyc", "cvs", "business_verifications"];
  const objectPath = extractOwnedStoragePath(pathOrUrl, undefined, allowedFolders);
  if (!objectPath) {
    throw new HttpsError("invalid-argument", "Chemin de document invalide.");
  }

  const segments = objectPath.split("/");
  const docFolder = segments[0];
  const docOwnerUid = segments[1];
  const callerUid = request.auth?.uid || null;
  const isOwner = Boolean(callerUid && callerUid === docOwnerUid);

  const db = getFirestore();

  if (docFolder === "kyc" || docFolder === "business_verifications") {
    if (!callerUid) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    if (!isOwner) {
      await assertAdmin(request.auth);
    }
  } else if (docFolder === "cvs") {
    let isAdminCaller = false;
    if (callerUid && !isOwner) {
      try {
        await assertAdmin(request.auth);
        isAdminCaller = true;
      } catch {
        isAdminCaller = false;
      }
    }

    if (!isOwner && !isAdminCaller) {
      // Vérifier si le demandeur est l'employeur / recruteur d'une candidature en 1 clic associée
      let isAuthorizedRecruiter = false;
      const cleanAppId = typeof applicationId === "string" ? applicationId.trim() : "";
      if (cleanAppId && callerUid) {
        const appSnap = await db.collection("job_applications").doc(cleanAppId).get();
        if (appSnap.exists) {
          const appData = appSnap.data() || {};
          const appCvPath = extractOwnedStoragePath(appData.cvPath, docOwnerUid, ["cvs"]);
          if (appCvPath === objectPath) {
            if (appData.employerOwnerUid === callerUid) {
              isAuthorizedRecruiter = true;
            } else if (appData.companyId) {
              const callerSnap = await db.collection("users").doc(callerUid).get();
              const callerData = callerSnap.exists ? callerSnap.data() || {} : {};
              if (
                !callerData.isBanned &&
                callerData.companyId === appData.companyId &&
                ["OWNER", "RECRUITER"].includes(String(callerData.companyRole || ""))
              ) {
                isAuthorizedRecruiter = true;
              }
            }
          }
        }
      }

      if (!isAuthorizedRecruiter) {
      // Vérifier l'annonce ACTIVE associée et la règle d'accès du document
      const matchesDocPath = (candidate: unknown): boolean =>
        typeof candidate === "string" &&
        extractOwnedStoragePath(candidate, docOwnerUid, ["cvs"]) === objectPath;

      let matchedAd: Record<string, any> | null = null;
      const cleanAdId = typeof adId === "string" ? adId.trim() : "";
      if (cleanAdId) {
        const adSnap = await db.collection("ads").doc(cleanAdId).get();
        if (adSnap.exists) {
          const adData = adSnap.data() || {};
          if (
            adData.status === "ACTIVE" &&
            (matchesDocPath(adData.cvUrl) ||
              matchesDocPath(adData.jobDocUrl) ||
              matchesDocPath((adData.autresEmploisData as any)?.cvUrl) ||
              matchesDocPath((adData.autresEmploisData as any)?.jobDocUrl))
          ) {
            matchedAd = adData;
          }
        }
      } else {
        const adsSnap = await db
          .collection("ads")
          .where("userId", "==", docOwnerUid)
          .where("status", "==", "ACTIVE")
          .limit(50)
          .get();
        for (const docSnap of adsSnap.docs) {
          const adData = docSnap.data() || {};
          if (
            matchesDocPath(adData.cvUrl) ||
            matchesDocPath(adData.jobDocUrl) ||
            matchesDocPath((adData.autresEmploisData as any)?.cvUrl) ||
            matchesDocPath((adData.autresEmploisData as any)?.jobDocUrl)
          ) {
            matchedAd = adData;
            break;
          }
        }
      }

      if (!matchedAd) {
        throw new HttpsError("permission-denied", "Ce document n'est pas accessible publiquement.");
      }

      const isJobSeekerAd =
        matchedAd.transactionType === "CHERCHE_EMPLOI" ||
        (matchedAd.autresEmploisData as any)?.subCategory === "Demandeur d'emploi";
      const isEmployerJobDoc =
        !isJobSeekerAd &&
        (matchesDocPath(matchedAd.jobDocUrl) || matchesDocPath((matchedAd.autresEmploisData as any)?.jobDocUrl));

      if (!isEmployerJobDoc) {
        // Document CV candidat : appliquer la règle de visibilité choisie par l'annonceur
        const visibility = sanitizeCvVisibility(matchedAd.cvVisibility);
        if (visibility !== "PUBLIC") {
          if (!callerUid) {
            throw new HttpsError(
              "unauthenticated",
              visibility === "EMPLOYERS_ONLY"
                ? "Connectez-vous avec un compte Employeur / Entreprise vérifié pour consulter ce CV."
                : "Connectez-vous pour consulter ou télécharger ce CV."
            );
          }

          const callerSnap = await db.collection("users").doc(callerUid).get();
          const callerData = callerSnap.exists ? callerSnap.data() || {} : {};
          if (callerData.isBanned) {
            throw new HttpsError("permission-denied", "Votre compte est suspendu.");
          }
          if (
            visibility === "EMPLOYERS_ONLY" &&
            !(!callerData.isEmployerBadgePaused &&
              (callerData.isVerifiedEmployer === true || callerData.businessVerificationStatus === "VERIFIED"))
          ) {
            throw new HttpsError(
              "permission-denied",
              "Ce CV est réservé exclusivement aux comptes Employeurs / Entreprises vérifiés."
            );
          }
        }
      }
      }
    }
  }

  const file = getStorage().bucket().file(objectPath);
  const [exists] = await file.exists();
  if (!exists) {
    throw new HttpsError("not-found", "Document introuvable dans Storage.");
  }

  const [signedUrl] = await (async () => {
    try {
      return await file.getSignedUrl({
        action: "read",
        expires: Date.now() + 15 * 60 * 1000,
      });
    } catch (signErr) {
      console.warn("[getSignedDocumentUrl] getSignedUrl failed, falling back to inline download:", signErr);
      return [null as string | null];
    }
  })();

  if (signedUrl) {
    return { signedUrl, objectPath, expiresInSeconds: 900 };
  }

  // Repli serveur sécurisé si le compte de service n'a pas le droit IAM signBlob
  const [metadata] = await file.getMetadata();
  const contentType =
    (typeof metadata?.contentType === "string" && metadata.contentType) ||
    (objectPath.toLowerCase().endsWith(".pdf")
      ? "application/pdf"
      : objectPath.toLowerCase().endsWith(".webp")
        ? "image/webp"
        : objectPath.toLowerCase().endsWith(".png")
          ? "image/png"
          : "image/jpeg");
  const sizeBytes = Number(metadata?.size || 0);
  if (sizeBytes > 15 * 1024 * 1024) {
    throw new HttpsError(
      "resource-exhausted",
      "Le document est trop volumineux pour un affichage direct sécurisé."
    );
  }
  const [buffer] = await file.download();
  const dataUrl = `data:${contentType};base64,${buffer.toString("base64")}`;
  return { dataUrl, contentType, objectPath, expiresInSeconds: 900, inline: true };
});

/**
 * 12b. approveEmployerVerification : Validation serveur d'un compte Employeur / Entreprise vérifié.
 */
export const approveEmployerVerification = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { uid, businessProofUrl, proofExpiresAt } = request.data || {};
  if (!uid || typeof uid !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }
  if (!businessProofUrl || typeof businessProofUrl !== "string") {
    throw new HttpsError("invalid-argument", "Justificatif d'entreprise requis pour l'approbation.");
  }
  const cleanProofExpiresAt =
    typeof proofExpiresAt === "string" && proofExpiresAt.trim()
      ? (() => {
          const parsed = new Date(proofExpiresAt.trim());
          if (isNaN(parsed.getTime())) {
            throw new HttpsError("invalid-argument", "Date d'expiration du justificatif invalide.");
          }
          return parsed.toISOString();
        })()
      : null;

  const objectPath = extractOwnedStoragePath(businessProofUrl, uid, ["business_verifications"]);
  if (!objectPath) {
    throw new HttpsError(
      "invalid-argument",
      "Le justificatif doit être stocké dans business_verifications/{uid}/."
    );
  }

  try {
    const [exists] = await getStorage().bucket().file(objectPath).exists();
    if (!exists) {
      throw new HttpsError("failed-precondition", "Le justificatif d'entreprise est introuvable dans Storage.");
    }
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    console.warn("[approveEmployerVerification] Vérification existence Storage:", err);
  }

  const db = getFirestore();
  const userRef = db.collection("users").doc(uid);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let approvedUserData: Record<string, any> | null = null;

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }
    const data = userDoc.data() || {};
    approvedUserData = data;

    if (
      data.businessVerificationStatus === "VERIFIED" &&
      data.isVerifiedEmployer === true &&
      !data.isEmployerBadgePaused &&
      (data.proofExpiresAt || null) === cleanProofExpiresAt
    ) {
      return;
    }
    if (!["PENDING", "EXPIRED"].includes(String(data.businessVerificationStatus || ""))) {
      throw new HttpsError(
        "failed-precondition",
        "Cette demande Employeur / Entreprise n'est pas en attente (PENDING)."
      );
    }
    if (data.businessProofUrl !== businessProofUrl) {
      throw new HttpsError(
        "invalid-argument",
        "Le justificatif affiché ne correspond plus au document transmis."
      );
    }
    if (!data.companyPhone || !data.businessAddress) {
      throw new HttpsError(
        "failed-precondition",
        "Numéro de société et adresse professionnelle requis."
      );
    }

    tx.update(userRef, {
      accountType: "EMPLOYER",
      isEmployerAccount: true,
      businessVerificationStatus: "VERIFIED",
      isVerifiedEmployer: true,
      isEmployerBadgePaused: false,
      companyId: uid,
      companyRole: "OWNER",
      proofExpiresAt: cleanProofExpiresAt,
      proofGraceUntil: FieldValue.delete(),
      proofReminderSentFor: FieldValue.delete(),
      employerVerifiedAt: nowIso,
      employerVerifiedBy: admin.uid,
      businessRejectionReason: FieldValue.delete(),
      businessRejectedAt: FieldValue.delete(),
      updatedAt: nowIso,
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "APPROVE_EMPLOYER",
      targetId: uid,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "APPROVE_EMPLOYER",
      category: "KYC",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: false,
      summary: `Profil Employeur / Entreprise approuvé pour ${data.name || uid}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "USER",
      targetId: uid,
      targetLabel: (data.name as string) || uid,
      metadata: {
        companyPhone: data.companyPhone || null,
        businessProofType: data.businessProofType || null,
        newStatus: "VERIFIED",
      },
    });

    txWriteUserNotification(tx, db, {
      userId: uid,
      notifId: `employer_verified_${uid}_${nowMs}`,
      type: "EMPLOYER_VERIFIED",
      severity: "SUCCESS",
      title: "Compte Employeur / Entreprise vérifié !",
      message: cleanProofExpiresAt
        ? `Votre dossier professionnel a été validé jusqu'au ${new Date(cleanProofExpiresAt).toLocaleDateString("fr-FR")}.`
        : "Votre dossier professionnel a été validé (sans date d'expiration). Votre page vitrine entreprise et les outils recruteurs sont actifs.",
      targetType: "COMPANY",
      targetId: uid,
      companyId: uid,
      timestampMs: nowMs,
    });
  });

  if (approvedUserData) {
    const { slug } = await syncCompanyOnEmployerApproval(
      db,
      uid,
      approvedUserData,
      cleanProofExpiresAt,
      nowIso
    );
    await db.collection("users").doc(uid).set({ companySlug: slug }, { merge: true });
  }

  return { success: true, uid };
});

/**
 * 12c. rejectEmployerVerification : Rejet d'un dossier Employeur / Entreprise côté serveur.
 */
export const rejectEmployerVerification = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = await assertAdmin(request.auth);
  const { uid, reason } = request.data || {};
  if (!uid || typeof uid !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur requis.");
  }
  const cleanReason = cleanText(reason || "Justificatif ou coordonnées entreprise non conformes.", 500);

  const db = getFirestore();
  const userRef = db.collection("users").doc(uid);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur introuvable.");
    }
    const targetData = userDoc.data() || {};

    tx.update(userRef, {
      businessVerificationStatus: "REJECTED",
      isVerifiedEmployer: false,
      businessRejectionReason: cleanReason,
      businessRejectedAt: nowIso,
      updatedAt: nowIso,
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "REJECT_EMPLOYER",
      targetId: uid,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "REJECT_EMPLOYER",
      category: "KYC",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: false,
      summary: `Vérification Employeur / Entreprise refusée pour ${targetData.name || uid}`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: admin.isSuperAdmin ? "SUPER_ADMIN" : "ADMIN",
      targetType: "USER",
      targetId: uid,
      targetLabel: (targetData.name as string) || uid,
      reason: cleanReason,
      metadata: {
        previousStatus: targetData.businessVerificationStatus || "PENDING",
        newStatus: "REJECTED",
      },
    });

    txWriteUserNotification(tx, db, {
      userId: uid,
      notifId: `employer_rejected_${uid}_${nowMs}`,
      type: "EMPLOYER_REJECTED",
      severity: "ERROR",
      title: "Dossier Employeur / Entreprise refusé",
      message: `Votre demande de certification Employeur / Entreprise n'a pas été retenue. Motif : ${cleanReason}. Vous pouvez transmettre un nouveau justificatif depuis votre espace.`,
      targetType: "USER",
      targetId: uid,
      timestampMs: nowMs,
    });
  });

  return { success: true, uid };
});

async function commitDeletesInChunks(
  db: ReturnType<typeof getFirestore>,
  refs: FirebaseFirestore.DocumentReference[]
): Promise<number> {
  const CHUNK_SIZE = 400;
  let deleted = 0;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const chunk = refs.slice(i, i + CHUNK_SIZE);
    const batch = db.batch();
    chunk.forEach((ref) => batch.delete(ref));
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

function maskPhoneValue(val?: unknown): string | null {
  if (typeof val !== "string" || !val.trim()) return null;
  const digits = val.replace(/\D/g, "");
  if (digits.length < 4) return "Compte supprimé";
  return `***${digits.slice(-4)}`;
}

/**
 * 13. deleteUserAccount : Suppression complète d'un compte par le Super Admin.
 * - Réservé strictement au Super Admin avec ré-authentification récente (<= 5 min).
 * - Interdit de supprimer son propre compte ou un autre Super Admin.
 * - Supprime : profil users/{uid} (favoris, préférences, brouillons, historique perso),
 *   toutes ses annonces (actives, expirées, rejetées, suspendues) + médias Storage,
 *   pièce KYC Storage, notifications, entrées blocklist, ad_counters, ad_views, compte Firebase Auth.
 * - Préserve et anonymise : paiements (comptabilité) et signalements.
 * - Journalise de manière immuable dans moderation_logs et activity_logs.
 */
export const deleteUserAccount = onCall(
  {
    ...CALLABLE_OPTIONS,
    timeoutSeconds: 60,
  },
  async (request) => {
    const admin = await assertSuperAdmin(request.auth);

    // Ré-authentification par mot de passe exigée dans les 5 dernières minutes
    const authTime = Number(request.auth?.token?.auth_time || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (authTime <= 0 || nowSec - authTime > 300) {
      throw new HttpsError("failed-precondition", "reauth-required");
    }

    const {targetUserId, reason} = (request.data || {}) as {
      targetUserId?: unknown;
      reason?: unknown;
    };
    if (!targetUserId || typeof targetUserId !== "string" || targetUserId.includes("/")) {
      throw new HttpsError("invalid-argument", "Identifiant utilisateur cible requis.");
    }
    if (targetUserId === admin.uid) {
      throw new HttpsError(
        "failed-precondition",
        "Vous ne pouvez pas supprimer votre propre compte Super Administrateur."
      );
    }

    const cleanReason = String(reason || "Suppression administrative par Super Admin").trim().slice(0, 500);
    const db = getFirestore();
    const authAdmin = getAuth();
    const userRef = db.collection("users").doc(targetUserId);
    const userSnap = await userRef.get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};

    // Vérifier aussi les claims Auth au cas où le rôle serait uniquement dans Auth
    let authUserRecord: Awaited<ReturnType<typeof authAdmin.getUser>> | null = null;
    try {
      authUserRecord = await authAdmin.getUser(targetUserId);
    } catch (err: any) {
      if (err?.code !== "auth/user-not-found") {
        console.warn(`[deleteUserAccount] Lecture Auth (${targetUserId}):`, err?.message);
      }
    }

    if (!userSnap.exists && !authUserRecord) {
      throw new HttpsError("not-found", "Compte utilisateur introuvable.");
    }

    const dbRoleNorm = String(userData.role || "").toUpperCase().replace(/[\s_-]+/g, "");
    const claimRoleNorm = String(authUserRecord?.customClaims?.role || "")
      .toUpperCase()
      .replace(/[\s_-]+/g, "");
    if (
      dbRoleNorm === "SUPERADMIN" ||
      claimRoleNorm === "SUPERADMIN" ||
      userData.isSuperAdmin === true
    ) {
      throw new HttpsError(
        "permission-denied",
        "Impossible de supprimer un autre compte Super Administrateur."
      );
    }

    const nowIso = new Date().toISOString();
    const targetName = String(userData.name || authUserRecord?.displayName || "Utilisateur").trim();
    const targetPhoneMasked = maskPhoneValue(
      userData.contactPhone || userData.phoneNumber || authUserRecord?.phoneNumber
    );
    const targetRole = dbRoleNorm === "ADMIN" || claimRoleNorm === "ADMIN" ? "ADMIN" : "USER";

    // 1. Collecter et supprimer toutes les annonces (passées et en cours) + compteurs + vues + fichiers Storage
    const adsSnap = await db.collection("ads").where("userId", "==", targetUserId).get();
    const adRefs: FirebaseFirestore.DocumentReference[] = [];
    const counterRefs: FirebaseFirestore.DocumentReference[] = [];
    const adViewRefs: FirebaseFirestore.DocumentReference[] = [];
    const storageFilesToDelete: unknown[] = [];

    for (const adDoc of adsSnap.docs) {
      const ad = adDoc.data() || {};
      adRefs.push(adDoc.ref);
      counterRefs.push(db.collection("ad_counters").doc(adDoc.id));

      if (Array.isArray(ad.images)) storageFilesToDelete.push(...ad.images);
      if (ad.videoUrl) storageFilesToDelete.push(ad.videoUrl);
      if (ad.cvUrl) storageFilesToDelete.push(ad.cvUrl);
      if (ad.jobDocUrl) storageFilesToDelete.push(ad.jobDocUrl);
      const autres = ad.autresEmploisData as Record<string, unknown> | undefined;
      if (autres?.cvUrl) storageFilesToDelete.push(autres.cvUrl);
      if (autres?.jobDocUrl) storageFilesToDelete.push(autres.jobDocUrl);

      try {
        const viewsForAdSnap = await db.collection("ad_views").where("adId", "==", adDoc.id).get();
        viewsForAdSnap.docs.forEach((v) => adViewRefs.push(v.ref));
      } catch {
        // Ignorer si absent
      }
    }

    if (userData.idDocumentUrl) {
      storageFilesToDelete.push(userData.idDocumentUrl);
    }
    if (userData.businessProofUrl) {
      storageFilesToDelete.push(userData.businessProofUrl);
    }

    // Vues enregistrées par l'utilisateur
    try {
      const viewerViewsSnap = await db.collection("ad_views").where("viewerId", "==", targetUserId).get();
      viewerViewsSnap.docs.forEach((v) => adViewRefs.push(v.ref));
    } catch {
      // Ignorer
    }

    // Notifications, alertes, jetons push, entreprise et blocklist (paginés par lots de 400)
    const deleteQueryPaginated = async (col: string, field: string, val: string): Promise<number> => {
      let total = 0;
      for (let page = 0; page < 25; page++) {
        const snap = await db.collection(col).where(field, "==", val).limit(400).get();
        if (snap.empty) break;
        total += await commitDeletesInChunks(db, snap.docs.map((d) => d.ref));
        if (snap.size < 400) break;
      }
      return total;
    };

    const deletedAdsCount = await commitDeletesInChunks(db, adRefs);
    await commitDeletesInChunks(db, counterRefs);
    await commitDeletesInChunks(db, adViewRefs);
    const deletedNotifsCount = await deleteQueryPaginated("user_notifications", "userId", targetUserId);
    await deleteQueryPaginated("alert_subscriptions", "userId", targetUserId);
    await deleteQueryPaginated("push_tokens", "userId", targetUserId);
    await deleteQueryPaginated("blocklist", "userId", targetUserId);
    await deleteQueryPaginated("company_invites", "inviteeUid", targetUserId);
    await db.collection("companies").doc(targetUserId).delete().catch(() => {});

    // 2. Nettoyer Storage (fichiers référencés + préfixes du compte)
    try {
      await deleteOwnedStorageFiles(storageFilesToDelete, targetUserId, [
        "ads",
        "cvs",
        "videos",
        "kyc",
        "business_verifications",
      ]);
      const bucket = getStorage().bucket();
      for (const folder of ["ads", "cvs", "videos", "kyc", "business_verifications"]) {
        await bucket.deleteFiles({prefix: `${folder}/${targetUserId}/`}).catch(() => {});
      }
    } catch (storageErr) {
      console.warn(`[deleteUserAccount] Nettoyage Storage partiel (${targetUserId}):`, storageErr);
    }

    // 3. Préserver et anonymiser les paiements et signalements (intégrité comptable & anti-fraude)
    let anonymizedPaymentsCount = 0;
    try {
      const [payByUserId, payByUid] = await Promise.all([
        db.collection("payments").where("userId", "==", targetUserId).get(),
        db.collection("payments").where("uid", "==", targetUserId).get(),
      ]);
      const seenPay = new Set<string>();
      const payDocs = [...payByUserId.docs, ...payByUid.docs].filter((d) => {
        if (seenPay.has(d.id)) return false;
        seenPay.add(d.id);
        return true;
      });
      for (let i = 0; i < payDocs.length; i += 400) {
        const chunk = payDocs.slice(i, i + 400);
        const batch = db.batch();
        chunk.forEach((docSnap) => {
          batch.update(docSnap.ref, {
            userId: "DELETED_USER",
            uid: "DELETED_USER",
            anonymizedFromUid: targetUserId,
            userName: "Compte supprimé",
            customerPhone: targetPhoneMasked || "Compte supprimé",
            phoneNumber: targetPhoneMasked || "Compte supprimé",
            payerPhone: targetPhoneMasked || "Compte supprimé",
            accountDeleted: true,
            accountDeletedAt: nowIso,
          });
        });
        await batch.commit();
        anonymizedPaymentsCount += chunk.length;
      }
    } catch (payErr) {
      console.warn(`[deleteUserAccount] Anonymisation paiements (${targetUserId}):`, payErr);
    }

    try {
      const reportsByUserSnap = await db.collection("reports").where("reporterId", "==", targetUserId).get();
      for (let i = 0; i < reportsByUserSnap.docs.length; i += 400) {
        const chunk = reportsByUserSnap.docs.slice(i, i + 400);
        const batch = db.batch();
        chunk.forEach((repDoc) => {
          batch.update(repDoc.ref, {
            reporterId: "DELETED_USER",
            reporterPhone: "Compte supprimé",
            anonymizedAt: nowIso,
          });
        });
        await batch.commit();
      }
    } catch (repErr) {
      console.warn(`[deleteUserAccount] Anonymisation signalements (${targetUserId}):`, repErr);
    }

    // 4. Supprimer le document users/{uid} (favoris, historique perso, préférences, brouillons, profil)
    if (userSnap.exists) {
      await userRef.delete();
    }

    // 5. Révoquer et supprimer le compte Firebase Auth
    let authDeleted = false;
    if (authUserRecord) {
      try {
        await authAdmin.revokeRefreshTokens(targetUserId);
      } catch {
        // Ignorer
      }
      try {
        await authAdmin.deleteUser(targetUserId);
        authDeleted = true;
      } catch (err: any) {
        if (err?.code !== "auth/user-not-found") {
          throw new HttpsError(
            "internal",
            `Profil nettoyé mais échec suppression Firebase Auth : ${err?.message || "Erreur inconnue"}`
          );
        }
      }
    }

    // 6. Journaliser de façon immuable dans moderation_logs et activity_logs
    await db.collection("moderation_logs").add({
      action: "DELETE_USER_ACCOUNT",
      targetId: targetUserId,
      targetName,
      targetRole,
      adminId: admin.uid,
      adminEmail: admin.email || null,
      reason: cleanReason,
      deletedAdsCount,
      deletedNotifsCount,
      anonymizedPaymentsCount,
      timestamp: FieldValue.serverTimestamp(),
    });

    await safeWriteActivityLog(db, {
      action: "DELETE_USER_ACCOUNT",
      category: "ACCOUNTS",
      source: "ADMIN_PANEL",
      severity: "CRITICAL",
      sensitive: true,
      summary: `Compte supprimé définitivement par Super Admin : ${targetName} (${targetRole})`,
      actorId: admin.uid,
      actorEmail: admin.email || null,
      actorRole: "SUPER_ADMIN",
      targetType: "USER",
      targetId: targetUserId,
      targetLabel: targetName,
      reason: cleanReason,
      metadata: {
        targetRole,
        targetPhoneMasked,
        deletedAdsCount,
        deletedNotifsCount,
        anonymizedPaymentsCount,
        authDeleted,
        favoritesDeleted: Array.isArray(userData.favoriteAdIds) ? userData.favoriteAdIds.length : 0,
      },
    });

    return {
      success: true,
      targetUserId,
      deletedAdsCount,
      deletedNotifsCount,
      anonymizedPaymentsCount,
      authDeleted,
    };
  }
);

/**
 * 16. getBucketStorageMetrics : Calcule côté serveur (Super Admin uniquement)
 * la taille réelle et le nombre exact de fichiers présents dans Firebase Storage, par dossier.
 */
export const getBucketStorageMetrics = onCall(
  {
    ...CALLABLE_OPTIONS,
    timeoutSeconds: 60,
    memory: "512MiB" as const,
  },
  async (request) => {
    await assertSuperAdmin(request.auth);
    const bucket = getStorage().bucket();
    const [files] = await bucket.getFiles({ autoPaginate: true });

    const byFolder: Record<string, { bytes: number; count: number }> = {
      ads: { bytes: 0, count: 0 },
      videos: { bytes: 0, count: 0 },
      cvs: { bytes: 0, count: 0 },
      kyc: { bytes: 0, count: 0 },
      business_verifications: { bytes: 0, count: 0 },
      company_logos: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 },
    };

    let totalBytes = 0;
    let totalFiles = 0;

    for (const file of files) {
      const name = String(file.name || "");
      if (!name || name.endsWith("/")) continue;
      const size = Number(file.metadata?.size || 0);
      totalBytes += Number.isFinite(size) && size > 0 ? size : 0;
      totalFiles += 1;

      const folder = name.split("/")[0];
      if (folder in byFolder) {
        byFolder[folder].bytes += Number.isFinite(size) && size > 0 ? size : 0;
        byFolder[folder].count += 1;
      } else {
        byFolder.other.bytes += Number.isFinite(size) && size > 0 ? size : 0;
        byFolder.other.count += 1;
      }
    }

    return {
      totalBytes,
      totalFiles,
      byFolder,
      measuredAt: new Date().toISOString(),
    };
  }
);


