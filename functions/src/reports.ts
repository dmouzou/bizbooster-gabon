import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { txWriteActivityLog } from "./activityJournal";
import { ALLOWED_CORS_ORIGINS } from "./securityHelpers";
import { safeWriteAdminNotification } from "./notifications";

const CALLABLE_OPTIONS = {
  region: process.env.FUNCTION_REGION || "us-central1",
  maxInstances: 10,
  memory: "256MiB" as const,
  timeoutSeconds: 15,
  cors: ALLOWED_CORS_ORIGINS,
};

/**
 * reportAd : Signalement d'annonce sécurisé côté serveur (S-04, Étape 3.2).
 * - Authentification obligatoire
 * - Dédoublonnage strict par adId_uid
 * - Validation des longueurs
 * - Incrémentation atomique du compteur de signalements PENDING
 */
export const reportAd = onCall(CALLABLE_OPTIONS, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Vous devez être connecté pour signaler une annonce.");
  }

  const { adId, reason, details } = request.data || {};
  if (
    !adId ||
    typeof adId !== "string" ||
    adId.includes("/") ||
    adId.length > 128
  ) {
    throw new HttpsError("invalid-argument", "Identifiant d'annonce manquant ou invalide.");
  }

  const cleanReason = String(reason || "").trim();
  if (!cleanReason || cleanReason.length > 200) {
    throw new HttpsError("invalid-argument", "Motif de signalement invalide (max 200 caractères).");
  }

  const cleanDetails = String(details || "").trim();
  if (cleanDetails.length > 2000) {
    throw new HttpsError("invalid-argument", "Détails du signalement trop longs (max 2000 caractères).");
  }

  const reporterUid = request.auth.uid;
  const reportDocId = `${adId}_${reporterUid}`;
  const db = getFirestore();

  // S15 : Limite de débit par utilisateur (max 10 signalements par heure)
  const oneHourAgoIso = new Date(Date.now() - 3600 * 1000).toISOString();
  const recentReports = await db
    .collection("reports")
    .where("reporterId", "==", reporterUid)
    .where("createdAt", ">=", oneHourAgoIso)
    .limit(11)
    .get();
  if (recentReports.size >= 10) {
    throw new HttpsError(
      "resource-exhausted",
      "Trop de signalements envoyés récemment. Veuillez patienter avant d'en soumettre un nouveau."
    );
  }

  const reportRef = db.collection("reports").doc(reportDocId);
  const adRef = db.collection("ads").doc(adId);
  const reporterUserRef = db.collection("users").doc(reporterUid);
  let notifiedAdTitle = "Annonce";

  await db.runTransaction(async (tx) => {
    const [adDoc, reportDoc, reporterDoc] = await Promise.all([
      tx.get(adRef),
      tx.get(reportRef),
      tx.get(reporterUserRef),
    ]);

    if (!adDoc.exists) {
      throw new HttpsError("not-found", "Annonce introuvable.");
    }

    if (reportDoc.exists) {
      throw new HttpsError("already-exists", "Vous avez déjà signalé cette annonce.");
    }

    const adData = adDoc.data() || {};
    const reporterData = reporterDoc.exists ? reporterDoc.data() || {} : {};
    const serverReporterPhone = String(
      request.auth!.token?.phone_number ||
        reporterData.phoneNumber ||
        reporterData.contactPhone ||
        ""
    ).trim();
    const nowIso = new Date().toISOString();
    const adTitle = adData.title || "Sans titre";
    notifiedAdTitle = adTitle;
    const adOwnerPhone = adData.contactPhone || adData.phoneNumber || null;

    // 1. Création du rapport PENDING (F4 & S15 : téléphone issu du serveur)
    tx.set(reportRef, {
      adId,
      adTitle,
      adOwnerPhone,
      reporterId: reporterUid,
      reporterPhone: serverReporterPhone,
      reason: cleanReason,
      details: cleanDetails,
      status: "PENDING",
      createdAt: nowIso,
      timestamp: FieldValue.serverTimestamp(),
    });

    // 2. Incrémentation sécurisée côté serveur du nombre de signalements sur l'annonce
    tx.update(adRef, {
      reportsCount: FieldValue.increment(1),
      updatedAt: new Date().toISOString(),
    });

    txWriteActivityLog(tx, db, {
      action: "REPORT_SUBMITTED",
      category: "REPORTS",
      source: "SITE",
      severity: "WARNING",
      sensitive: false,
      summary: `Signalement déposé sur l'annonce « ${adTitle} » (${cleanReason})`,
      actorId: reporterUid,
      actorName: (reporterData.name as string) || null,
      actorRole: (reporterData.role as string) || "USER",
      targetType: "AD",
      targetId: adId,
      targetLabel: adTitle,
      reason: cleanReason,
      metadata: {
        reportId: reportDocId,
        details: cleanDetails.slice(0, 300),
      },
    });
  });

  await safeWriteAdminNotification(db, {
    notifId: `report_${reportDocId}`,
    audience: "ADMIN",
    type: "NEW_REPORT",
    severity: "WARNING",
    title: `Nouveau signalement : ${notifiedAdTitle.slice(0, 60)}`,
    message: `Motif : ${cleanReason}. Consultez l'onglet Signalements & Fraude.`,
    targetType: "REPORT",
    targetId: reportDocId,
  });

  return { success: true, reportId: reportDocId };
});
