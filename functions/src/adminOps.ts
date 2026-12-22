import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { assertAnyAdmin, assertSuperAdmin, normalizeRoleValue } from "./adminAuth";
import { txWriteActivityLog, safeWriteActivityLog } from "./activityJournal";
import { txWriteUserNotification, cleanText } from "./notifications";
import { ALLOWED_CORS_ORIGINS } from "./securityHelpers";

const CALLABLE_OPTIONS = {
  region: process.env.FUNCTION_REGION || "us-central1",
  maxInstances: 5,
  memory: "256MiB" as const,
  timeoutSeconds: 60,
  cors: ALLOWED_CORS_ORIGINS,
};

function requireRecentAuth(request: { auth?: { token?: Record<string, unknown> } }): void {
  const authTime = Number(request.auth?.token?.auth_time || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authTime || nowSec - authTime > 600) {
    throw new HttpsError("failed-precondition", "reauth-required");
  }
}

function isSandboxOrTestPaymentDoc(id: string, p: Record<string, unknown>): boolean {
  if (p.isTest === true || p.isSandbox === true || p.isSandboxTest === true) return true;
  if (p.productId === "SANDBOX_TEST") return true;
  const env = String(p.environment || p.mode || "").toUpperCase();
  if (env === "SANDBOX" || env === "TEST") return true;
  const ref = String(p.reference || id || "").toUpperCase();
  if (ref.startsWith("TEST-") || ref.startsWith("SBX") || ref.startsWith("DEMO-")) return true;
  return false;
}

/**
 * Q-04 (B) : Remboursement manuel tracé avec choix explicite de restauration du coupon/promo.
 * N'effectue aucun virement automatique : enregistre la décision comptable validée par le Super Admin.
 */
export const refundPayment = onCall(CALLABLE_OPTIONS, async (request) => {
  const adminUid = await assertSuperAdmin(request);
  requireRecentAuth(request);

  const { paymentId, reason, restoreCoupon } = (request.data || {}) as {
    paymentId?: unknown;
    reason?: unknown;
    restoreCoupon?: unknown;
  };
  if (!paymentId || typeof paymentId !== "string" || paymentId.includes("/")) {
    throw new HttpsError("invalid-argument", "Référence de paiement requise.");
  }
  const cleanReason = cleanText(typeof reason === "string" ? reason : "", 500);
  if (cleanReason.length < 5) {
    throw new HttpsError("invalid-argument", "Un motif de remboursement (min. 5 caractères) est obligatoire.");
  }
  const shouldRestoreCoupon = restoreCoupon === true;

  const db = getFirestore();
  const payRef = db.collection("payments").doc(paymentId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await db.runTransaction(async (tx) => {
    const paySnap = await tx.get(payRef);
    if (!paySnap.exists) {
      throw new HttpsError("not-found", "Paiement introuvable.");
    }
    const pay = paySnap.data() || {};
    const prevStatus = String(pay.status || "").toUpperCase();
    if (prevStatus === "REFUNDED") {
      throw new HttpsError("failed-precondition", "Ce paiement a déjà été remboursé.");
    }
    if (prevStatus !== "SUCCESS" && prevStatus !== "NEEDS_REVIEW") {
      throw new HttpsError(
        "failed-precondition",
        `Seul un paiement SUCCESS ou NEEDS_REVIEW peut être remboursé (statut actuel : ${prevStatus}).`
      );
    }

    const meta = (pay.metadata as Record<string, unknown>) || {};
    const userId = typeof pay.userId === "string" && pay.userId !== "DELETED_USER" ? pay.userId : null;
    const appliedPromoId =
      typeof meta.appliedPromoId === "string" && meta.appliedPromoId.trim()
        ? meta.appliedPromoId.trim()
        : null;

    let promoRestored = false;
    if (shouldRestoreCoupon && appliedPromoId && prevStatus === "SUCCESS") {
      const promoRef = db.collection("promotions").doc(appliedPromoId);
      const promoSnap = await tx.get(promoRef);
      if (promoSnap.exists) {
        const curUses = Math.max(0, Number(promoSnap.data()?.currentUsesCount || 0));
        tx.update(promoRef, {
          currentUsesCount: Math.max(0, curUses - 1),
          updatedAt: nowIso,
        });
      }
      if (userId) {
        const userRef = db.collection("users").doc(userId);
        const userSnap = await tx.get(userRef);
        if (userSnap.exists) {
          const uData = userSnap.data() || {};
          const prevMap = { ...((uData.promoUsageCounts as Record<string, number>) || {}) };
          if (Number(prevMap[appliedPromoId] || 0) > 0) {
            prevMap[appliedPromoId] = Math.max(0, Number(prevMap[appliedPromoId]) - 1);
          }
          const userPatch: Record<string, unknown> = {
            promoUsageCounts: prevMap,
            updatedAt: nowIso,
          };
          if (meta.isWelcomeFirst100 === true) {
            const maxAds = Math.max(1, Number(uData.welcomePromoMaxAds || 3));
            const curRem = Math.max(0, Number(uData.welcomePromoRemainingAds || 0));
            userPatch.welcomePromoRemainingAds = Math.min(maxAds, curRem + 1);
          }
          tx.update(userRef, userPatch);
        }
      }
      promoRestored = true;
    }

    tx.update(payRef, {
      status: "REFUNDED",
      previousStatusBeforeRefund: prevStatus,
      refundReason: cleanReason,
      refundedAt: nowIso,
      refundedBy: adminUid,
      refundCouponRestored: promoRestored,
      refundAmount: Number(pay.amount || 0),
      updatedAt: nowIso,
    });

    txWriteActivityLog(tx, db, {
      action: "PAYMENT_REFUNDED",
      category: "PAYMENTS",
      source: "ADMIN_PANEL",
      severity: "CRITICAL",
      sensitive: true,
      summary: `Paiement remboursé (${paymentId}, ${Number(pay.amount || 0)} FCFA${promoRestored ? ", coupon restauré" : ""})`,
      actorId: adminUid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "PAYMENT",
      targetId: paymentId,
      targetLabel: paymentId,
      reason: cleanReason,
      metadata: {
        previousStatus: prevStatus,
        amount: Number(pay.amount || 0),
        appliedPromoId,
        couponRestored: promoRestored,
        userId,
      },
    });

    if (userId) {
      txWriteUserNotification(tx, db, {
        userId,
        notifId: `pay_ref_${paymentId}`,
        type: "PAYMENT_REFUNDED",
        severity: "INFO",
        title: "Remboursement enregistré",
        message: `Votre paiement de ${Number(pay.amount || 0)} FCFA (${paymentId}) a été remboursé.${promoRestored ? " Votre coupon a été restauré." : ""}`,
        targetType: "PAYMENT",
        targetId: paymentId,
        timestampMs: nowMs,
      });
    }
  });

  return { success: true, paymentId, restoredCoupon: shouldRestoreCoupon };
});

/**
 * Q-04 (B) : Clôture tracée d'un paiement en NEEDS_REVIEW (note d'arbitrage comptable).
 */
export const resolveNeedsReviewPayment = onCall(CALLABLE_OPTIONS, async (request) => {
  const adminUid = await assertSuperAdmin(request);
  requireRecentAuth(request);

  const { paymentId, resolution, note } = (request.data || {}) as {
    paymentId?: unknown;
    resolution?: unknown;
    note?: unknown;
  };
  if (!paymentId || typeof paymentId !== "string" || paymentId.includes("/")) {
    throw new HttpsError("invalid-argument", "Référence de paiement requise.");
  }
  const cleanNote = cleanText(typeof note === "string" ? note : "", 500);
  if (cleanNote.length < 5) {
    throw new HttpsError("invalid-argument", "Veuillez saisir un motif de résolution (min. 5 caractères).");
  }
  const targetStatus = resolution === "FAILED" ? "FAILED" : "SUCCESS";

  const db = getFirestore();
  const payRef = db.collection("payments").doc(paymentId);
  const nowIso = new Date().toISOString();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(payRef);
    if (!snap.exists) throw new HttpsError("not-found", "Paiement introuvable.");
    const pay = snap.data() || {};
    if (String(pay.status || "").toUpperCase() !== "NEEDS_REVIEW") {
      throw new HttpsError("failed-precondition", "Seul un paiement NEEDS_REVIEW peut être arbitré ici.");
    }
    tx.update(payRef, {
      status: targetStatus,
      reviewResolutionNote: cleanNote,
      reviewResolvedAt: nowIso,
      reviewResolvedBy: adminUid,
      updatedAt: nowIso,
    });
    txWriteActivityLog(tx, db, {
      action: "PAYMENT_REVIEW_RESOLVED",
      category: "PAYMENTS",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: true,
      summary: `Arbitrage paiement ${paymentId} : NEEDS_REVIEW → ${targetStatus}`,
      actorId: adminUid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "PAYMENT",
      targetId: paymentId,
      targetLabel: paymentId,
      reason: cleanNote,
      metadata: {
        previousStatus: "NEEDS_REVIEW",
        newStatus: targetStatus,
        amount: Number(pay.amount || 0),
      },
    });
  });

  return { success: true, paymentId, status: targetStatus };
});

/**
 * Q-09 : Agrégation BI serveur complète (hors limit(150), exclut Sandbox/tests, sépare remises/remboursements).
 */
export const getAdminBiMetrics = onCall(
  { ...CALLABLE_OPTIONS, memory: "512MiB" as const },
  async (request) => {
    await assertAnyAdmin(request);
    const { dateFrom, dateTo } = (request.data || {}) as {
      dateFrom?: unknown;
      dateTo?: unknown;
    };
    const fromMs = typeof dateFrom === "string" && dateFrom ? Date.parse(`${dateFrom}T00:00:00Z`) : null;
    const toMs = typeof dateTo === "string" && dateTo ? Date.parse(`${dateTo}T23:59:59.999Z`) : null;

    const db = getFirestore();
    const [paymentsSnap, usersSnap, promosSnap] = await Promise.all([
      db.collection("payments").get(),
      db.collection("users").get(),
      db.collection("promotions").get(),
    ]);

    let grossRevenueFcfa = 0;
    let refundedAmountFcfa = 0;
    let refundedCount = 0;
    let totalDiscountsFcfa = 0;
    let confirmedCount = 0;
    let needsReviewCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    let sandboxExcludedCount = 0;
    const byProduct: Record<string, { count: number; amountFcfa: number }> = {};
    const couponStats: Record<string, { uses: number; discountFcfa: number; revenueFcfa: number; refunds: number }> = {};

    for (const docSnap of paymentsSnap.docs) {
      const p = docSnap.data() || {};
      if (isSandboxOrTestPaymentDoc(docSnap.id, p)) {
        sandboxExcludedCount++;
        continue;
      }
      const createdMs = p.createdAt ? Date.parse(String(p.createdAt)) : 0;
      if (fromMs !== null && !Number.isNaN(fromMs) && createdMs > 0 && createdMs < fromMs) continue;
      if (toMs !== null && !Number.isNaN(toMs) && createdMs > 0 && createdMs > toMs) continue;

      const status = String(p.status || "").toUpperCase();
      const amount = Number(p.amount || 0);
      const meta = (p.metadata as Record<string, unknown>) || {};
      const productId = String(p.productId || "AUTRE");
      const discount = Number(meta.discountFcfa || 0);
      const promoId = typeof meta.appliedPromoId === "string" ? meta.appliedPromoId : "";

      if (status === "SUCCESS") {
        confirmedCount++;
        grossRevenueFcfa += amount;
        totalDiscountsFcfa += discount;
        if (!byProduct[productId]) byProduct[productId] = { count: 0, amountFcfa: 0 };
        byProduct[productId].count++;
        byProduct[productId].amountFcfa += amount;
        if (promoId) {
          if (!couponStats[promoId]) couponStats[promoId] = { uses: 0, discountFcfa: 0, revenueFcfa: 0, refunds: 0 };
          couponStats[promoId].uses++;
          couponStats[promoId].discountFcfa += discount;
          couponStats[promoId].revenueFcfa += amount;
        }
      } else if (status === "REFUNDED") {
        refundedCount++;
        refundedAmountFcfa += Number(p.refundAmount ?? amount);
        if (promoId) {
          if (!couponStats[promoId]) couponStats[promoId] = { uses: 0, discountFcfa: 0, revenueFcfa: 0, refunds: 0 };
          couponStats[promoId].refunds++;
        }
      } else if (status === "NEEDS_REVIEW") {
        needsReviewCount++;
      } else if (status === "FAILED") {
        failedCount++;
      } else if (status === "PENDING" || status === "INITIATING") {
        pendingCount++;
      }
    }

    // Q-09 : Définitions strictes Annonceurs (hors admins/bannis) et Employeurs vérifiés actifs (hors en pause)
    let advertisersCount = 0;
    let bannedUsersCount = 0;
    let activeVerifiedEmployersCount = 0;
    for (const uDoc of usersSnap.docs) {
      const u = uDoc.data() || {};
      const role = normalizeRoleValue(u.role);
      if (u.isBanned === true) {
        bannedUsersCount++;
        continue;
      }
      if (role === "USER") {
        advertisersCount++;
      }
      if (
        !u.isEmployerBadgePaused &&
        (u.isVerifiedEmployer === true || u.businessVerificationStatus === "VERIFIED")
      ) {
        activeVerifiedEmployersCount++;
      }
    }

    const nowMs = Date.now();
    let totalPromos = 0;
    let activePromos = 0;
    let expiredPromos = 0;
    let totalCoupons = 0;
    let activeCoupons = 0;
    let unusedCoupons = 0;
    const promoItemsSummary: Array<{
      id: string;
      kind: string;
      name: string;
      code: string | null;
      uses: number;
      discountFcfa: number;
      revenueFcfa: number;
      refunds: number;
    }> = [];

    for (const pDoc of promosSnap.docs) {
      const d = pDoc.data() || {};
      const isCoupon = d.kind === "COUPON";
      const endsMs = d.endsAt ? Date.parse(String(d.endsAt)) : 0;
      const isExpired = endsMs > 0 && endsMs < nowMs;
      const uses = Number(d.currentUsesCount || 0);
      if (isCoupon) {
        totalCoupons++;
        if (d.isActive === true && !isExpired) activeCoupons++;
        if (uses === 0) unusedCoupons++;
      } else {
        totalPromos++;
        if (d.isActive === true && !isExpired) activePromos++;
      }
      if (isExpired) expiredPromos++;
      const st = couponStats[pDoc.id] || { uses: 0, discountFcfa: 0, revenueFcfa: 0, refunds: 0 };
      promoItemsSummary.push({
        id: pDoc.id,
        kind: isCoupon ? "COUPON" : "PROMOTION",
        name: String(d.name || pDoc.id),
        code: typeof d.code === "string" ? d.code : null,
        uses: st.uses || uses,
        discountFcfa: st.discountFcfa,
        revenueFcfa: st.revenueFcfa,
        refunds: st.refunds,
      });
    }

    return {
      grossRevenueFcfa,
      refundedAmountFcfa,
      netRevenueFcfa: Math.max(0, grossRevenueFcfa - refundedAmountFcfa),
      refundedCount,
      totalDiscountsFcfa,
      confirmedCount,
      needsReviewCount,
      failedCount,
      pendingCount,
      sandboxExcludedCount,
      byProduct,
      advertisersCount,
      bannedUsersCount,
      activeVerifiedEmployersCount,
      promotions: {
        totalPromos,
        activePromos,
        totalCoupons,
        activeCoupons,
        expiredPromos,
        unusedCoupons,
        items: promoItemsSummary.sort((a, b) => b.uses - a.uses).slice(0, 20),
      },
      computedAt: new Date().toISOString(),
    };
  }
);

/**
 * ANOM-MOY-16 : Réinitialisation serveur tracée des compteurs scalabilité (préserve l'historique AllTime par défaut).
 */
export const resetScalabilityCounters = onCall(CALLABLE_OPTIONS, async (request) => {
  const adminUid = await assertSuperAdmin(request);
  const { target, includeAllTime } = (request.data || {}) as {
    target?: unknown;
    includeAllTime?: unknown;
  };
  if (target !== "SMS" && target !== "DOWNLOADS") {
    throw new HttpsError("invalid-argument", "Cible invalide (SMS ou DOWNLOADS).");
  }
  const db = getFirestore();
  const todayLib = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Libreville",
  }).format(new Date());
  const nowIso = new Date().toISOString();
  const metricRef = db.doc("system_counters/scalability_metrics");

  if (target === "SMS") {
    const patch: Record<string, unknown> = {
      todayDate: todayLib,
      smsSentToday: 0,
      lastSmsResetAt: nowIso,
      ...(includeAllTime === true ? { smsSentAllTime: 0 } : {}),
    };
    await metricRef.set(patch, { merge: true });
    await safeWriteActivityLog(db, {
      action: "SCALABILITY_SMS_RESET",
      category: "SYSTEM",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: true,
      summary: `Compteur SMS réinitialisé${includeAllTime === true ? " (avec historique cumulé)" : " (compteur du jour uniquement)"}`,
      actorId: adminUid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "CONFIG",
      targetId: "scalability_metrics",
    });
  } else {
    const patch: Record<string, unknown> = {
      downloadTodayDate: todayLib,
      downloadRequestsToday: 0,
      downloadBandwidthBytesToday: 0,
      lastDownloadResetAt: nowIso,
      ...(includeAllTime === true
        ? { totalDownloadRequests: 0, totalDownloadBandwidthBytes: 0 }
        : {}),
    };
    await metricRef.set(patch, { merge: true });
    await safeWriteActivityLog(db, {
      action: "SCALABILITY_DOWNLOADS_RESET",
      category: "SYSTEM",
      source: "ADMIN_PANEL",
      severity: "WARNING",
      sensitive: true,
      summary: `Compteur téléchargements réinitialisé${includeAllTime === true ? " (avec historique cumulé)" : " (compteur du jour uniquement)"}`,
      actorId: adminUid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "CONFIG",
      targetId: "scalability_metrics",
    });
  }

  return { success: true, target, includeAllTime: includeAllTime === true };
});

/**
 * Q-10 : Archivage froid quotidien des journaux > 1 an (365 jours) vers Firebase Storage,
 * puis suppression de la base active Firestore UNIQUEMENT après confirmation d'écriture Storage.
 */
async function archiveCollectionOlderThan(
  collectionName: "activity_logs" | "moderation_logs",
  cutoffMs: number,
  dateStamp: string
): Promise<{ archived: number; filePath: string | null }> {
  const db = getFirestore();
  const cutoffTs = Timestamp.fromMillis(cutoffMs);
  const cutoffIso = new Date(cutoffMs).toISOString();
  const snap =
    collectionName === "moderation_logs"
      ? await db
          .collection(collectionName)
          .where("timestamp", "<=", cutoffTs)
          .orderBy("timestamp", "asc")
          .limit(400)
          .get()
      : await db
          .collection(collectionName)
          .where("createdAt", "<=", cutoffIso)
          .orderBy("createdAt", "asc")
          .limit(400)
          .get();

  if (snap.empty) {
    return { archived: 0, filePath: null };
  }

  const lines = snap.docs.map((d) =>
    JSON.stringify({ id: d.id, ...d.data() })
  );
  const content = lines.join("\n") + "\n";
  const filePath = `archives/${collectionName}/${dateStamp}_${Date.now()}.jsonl`;
  const bucket = getStorage().bucket();
  await bucket.file(filePath).save(Buffer.from(content, "utf8"), {
    contentType: "application/x-ndjson",
    resumable: false,
    metadata: {
      cacheControl: "private, max-age=31536000",
    },
  });

  // Vérification avant suppression en base active
  const [exists] = await bucket.file(filePath).exists();
  if (!exists) {
    throw new Error(`Archive Storage introuvable après écriture : ${filePath}`);
  }

  const batch = db.batch();
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();

  return { archived: snap.size, filePath };
}

export const archiveOldActivityLogs = onSchedule(
  {
    schedule: "every 24 hours",
    timeoutSeconds: 180,
    memory: "512MiB" as const,
  },
  async () => {
    const cutoffMs = Date.now() - 365 * 24 * 3600 * 1000;
    const cutoffIso = new Date(cutoffMs).toISOString();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const db = getFirestore();

    const actRes = await archiveCollectionOlderThan("activity_logs", cutoffMs, dateStamp);
    const modRes = await archiveCollectionOlderThan("moderation_logs", cutoffMs, dateStamp);

    if (actRes.archived > 0 || modRes.archived > 0) {
      await safeWriteActivityLog(db, {
        action: "LOGS_ARCHIVED_COLD_STORAGE",
        category: "SYSTEM",
        source: "SITE",
        severity: "INFO",
        sensitive: true,
        summary: `Archivage froid > 1 an : ${actRes.archived} activity_logs, ${modRes.archived} moderation_logs`,
        actorId: "SYSTEM_CRON",
        actorName: "Archiveur Automatique",
        actorRole: "SYSTEM",
        targetType: "SYSTEM",
        metadata: {
          cutoffIso,
          activityLogs: actRes,
          moderationLogs: modRes,
        },
      });
    }
  }
);
