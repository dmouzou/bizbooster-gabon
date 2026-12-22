import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { txWriteActivityLog } from "./activityJournal";
import { ALLOWED_CORS_ORIGINS, verifyDynamicAppCheckIfEnabled } from "./securityHelpers";
import { safeWriteAdminNotification } from "./notifications";
import { assertNotBanned } from "./adminAuth";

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
  const reporterUid = await assertNotBanned(request.auth);
  const db = getFirestore();
  // Q-07 : Vérification App Check si activée
  await verifyDynamicAppCheckIfEnabled(request, db);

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

  const reportDocId = `${adId}_${reporterUid}`;

  // S15 : Limite de débit par utilisateur (max 10 signalements par heure)
  const oneHourAgoIso = new Date(Date.now() - 3600 * 1000).toISOString();
  const tenMinAgoIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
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
  const burstCount = recentReports.docs.filter(
    (d) => String(d.data()?.createdAt || "") >= tenMinAgoIso
  ).length;

  // Q-08 : Moteur de règles anti-fraude explicable et non destructif
  const lowerCombined = `${cleanReason} ${cleanDetails}`.toLowerCase();
  const fraudFlags: string[] = [];
  let fraudScore = 15;
  if (/arnaque|transfert|acompte|western|moneygram|mandat/.test(lowerCombined)) {
    fraudScore += 35;
    fraudFlags.push("SCAM_KEYWORD");
  }
  if (/usurpation|faux document|photo.{0,10}vol|fictif|inexistant/.test(lowerCombined)) {
    fraudScore += 25;
    fraudFlags.push("IDENTITY_OR_FAKE_AD");
  }
  if (burstCount >= 4) {
    fraudScore += 15;
    fraudFlags.push("REPORTER_BURST_WARNING");
  }

  const reportRef = db.collection("reports").doc(reportDocId);
  const adRef = db.collection("ads").doc(adId);
  const reporterUserRef = db.collection("users").doc(reporterUid);
  let notifiedAdTitle = "Annonce";
  const fraudResult: { autoPaused: boolean; level: "LOW" | "MEDIUM" | "HIGH" } = {
    autoPaused: false,
    level: "LOW",
  };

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
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const adTitle = adData.title || "Sans titre";
    notifiedAdTitle = adTitle;
    const adOwnerPhone = adData.contactPhone || adData.phoneNumber || null;

    const nextReportsCount = Number(adData.reportsCount || 0) + 1;
    if (nextReportsCount >= 3) {
      fraudScore = Math.max(fraudScore, 80);
      if (!fraudFlags.includes("MULTI_REPORTER_THRESHOLD")) {
        fraudFlags.push("MULTI_REPORTER_THRESHOLD");
      }
    } else if (nextReportsCount === 2) {
      fraudScore += 20;
      if (!fraudFlags.includes("REPEATED_REPORTS")) {
        fraudFlags.push("REPEATED_REPORTS");
      }
    }
    fraudScore = Math.min(100, fraudScore);
    fraudResult.level = fraudScore >= 70 ? "HIGH" : fraudScore >= 40 ? "MEDIUM" : "LOW";

    // 1. Création du rapport PENDING avec enrichissement annonce et score anti-fraude
    tx.set(reportRef, {
      adId,
      adTitle,
      adCategory: adData.mainCategory || null,
      adPrice: typeof adData.price === "number" ? adData.price : null,
      adOwnerName: adData.contactName || null,
      adOwnerPhone,
      reporterId: reporterUid,
      reporterPhone: serverReporterPhone,
      reason: cleanReason,
      details: cleanDetails,
      status: "PENDING",
      priority: fraudResult.level,
      fraudScore,
      fraudLevel: fraudResult.level,
      fraudFlags,
      createdAt: nowIso,
      timestamp: FieldValue.serverTimestamp(),
    });

    // 2. Incrémentation sécurisée + mise en pause temporaire réversible si >= 3 signalements
    const adUpdates: Record<string, unknown> = {
      reportsCount: FieldValue.increment(1),
      fraudRiskLevel: fraudResult.level,
      fraudScore,
      updatedAt: nowIso,
    };
    if (nextReportsCount >= 3 && adData.status === "ACTIVE" && !fraudFlags.includes("REPORTER_BURST_WARNING")) {
      adUpdates.status = "PENDING_REVIEW";
      adUpdates.reviewPausedAt = adData.reviewPausedAt || nowIso;
      adUpdates.moderationReason = "AUTO_PAUSE_MULTI_SIGNALEMENTS";
      if (adData.isFeatured && adData.featuredUntil && new Date(String(adData.featuredUntil)).getTime() > nowMs) {
        adUpdates.featuredPausedAt = adData.featuredPausedAt || nowIso;
        adUpdates.isFeatured = false;
      }
      fraudResult.autoPaused = true;
    }
    tx.update(adRef, adUpdates);

    txWriteActivityLog(tx, db, {
      action: fraudResult.autoPaused ? "FRAUD_AUTO_PAUSE_AD" : "REPORT_SUBMITTED",
      category: "REPORTS",
      source: "SITE",
      severity: fraudResult.level === "HIGH" ? "CRITICAL" : "WARNING",
      sensitive: false,
      summary: fraudResult.autoPaused
        ? `Alerte fraude (${fraudScore}/100) : annonce « ${adTitle} » mise en pause pour réexamen (${nextReportsCount} signalements)`
        : `Signalement déposé sur l'annonce « ${adTitle} » (${cleanReason})`,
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
        fraudScore,
        fraudLevel: fraudResult.level,
        fraudFlags,
        autoPaused: fraudResult.autoPaused,
      },
    });
  });

  await safeWriteAdminNotification(db, {
    notifId: `report_${reportDocId}`,
    audience: "ADMIN",
    type: "NEW_REPORT",
    severity: fraudResult.level === "HIGH" ? "CRITICAL" : "WARNING",
    title: fraudResult.autoPaused
      ? `ALERTE FRAUDE (${fraudScore}/100) : ${notifiedAdTitle.slice(0, 50)}`
      : `Nouveau signalement : ${notifiedAdTitle.slice(0, 60)}`,
    message: fraudResult.autoPaused
      ? `Annonce mise en pause temporaire pour modération (${fraudFlags.join(", ")}).`
      : `Motif : ${cleanReason}. Risque : ${fraudResult.level} (${fraudScore}/100).`,
    targetType: "REPORT",
    targetId: reportDocId,
  });

  return {
    success: true,
    reportId: reportDocId,
    fraudScore,
    fraudLevel: fraudResult.level,
    autoPaused: fraudResult.autoPaused,
  };
});
