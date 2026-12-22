import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { createHash } from "crypto";
import { ALLOWED_CORS_ORIGINS, extractClientIp } from "./securityHelpers";

const MAX_BATCH_SIZE = 50;
const AD_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * registerImpressions (Décision métier #6) :
 * - Reçoit un lot d'identifiants d'annonces réellement visibles (>=50% >=1s côté client)
 * - Max 50 adIds par appel, dédupliqués
 * - Identité côté serveur (uid ou IP réelle) avec seau 24h pour limiter les abus/replays
 * - Exclut le propriétaire de l'annonce et les annonces non ACTIVE
 * - Incrémente `ad_counters/{adId}.impressions` avec `needsSync: true`
 */
export const registerImpressions = onCall(
  {
    region: process.env.FUNCTION_REGION || "us-central1",
    maxInstances: 20,
    memory: "256MiB" as const,
    timeoutSeconds: 15,
    cors: ALLOWED_CORS_ORIGINS,
  },
  async (req) => {
    const rawIds = req.data?.adIds;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      throw new HttpsError("invalid-argument", "Liste d'identifiants d'annonces requise.");
    }

    const uniqueIds = Array.from(
      new Set(
        rawIds
          .map((id) => String(id ?? "").trim())
          .filter((id) => AD_ID_RE.test(id))
      )
    ).slice(0, MAX_BATCH_SIZE);

    if (uniqueIds.length === 0) {
      return { success: true, counted: 0 };
    }

    const who = req.auth?.uid ?? extractClientIp(req.rawRequest);
    const key = createHash("sha256").update(who).digest("hex").slice(0, 24);
    const bucket24h = Math.floor(Date.now() / 86400000);
    const db = getFirestore();

    // Limiter les abus : max 500 impressions uniques comptabilisées / identité / 24h
    const rateRef = db.doc(`ad_impression_limits/${key}_${bucket24h}`);
    const adRefs = uniqueIds.map((id) => db.doc(`ads/${id}`));
    const expireAt = new Date(Date.now() + 7 * 86400000);

    let counted = 0;
    const [rateSnap, ...adSnaps] = await Promise.all([
      rateRef.get(),
      ...adRefs.map((ref) => ref.get()),
    ]);
    const alreadyCountedToday = Number(rateSnap.data()?.count || 0);
    const remainingBudget = Math.max(0, 500 - alreadyCountedToday);
    if (remainingBudget === 0) {
      return { success: true, counted: 0 };
    }

    const seenSet = new Set<string>(
      Array.isArray(rateSnap.data()?.seenIds) ? (rateSnap.data()!.seenIds as string[]) : []
    );

    const eligibleIds: string[] = [];
    for (let i = 0; i < uniqueIds.length && eligibleIds.length < remainingBudget; i++) {
      const adSnap = adSnaps[i];
      if (!adSnap.exists || adSnap.get("status") !== "ACTIVE") continue;
      if (req.auth?.uid && adSnap.get("userId") === req.auth.uid) continue;
      if (seenSet.has(uniqueIds[i])) continue;
      seenSet.add(uniqueIds[i]);
      eligibleIds.push(uniqueIds[i]);
    }

    if (eligibleIds.length === 0) {
      return { success: true, counted: 0 };
    }

    const batch = db.batch();
    for (const adId of eligibleIds) {
      batch.set(
        db.doc(`ad_counters/${adId}`),
        {
          impressions: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
          needsSync: true,
        },
        { merge: true }
      );
      counted++;
    }
    batch.set(
      rateRef,
      {
        count: FieldValue.increment(counted),
        seenIds: FieldValue.arrayUnion(...eligibleIds),
        updatedAt: FieldValue.serverTimestamp(),
        expireAt,
      },
      { merge: true }
    );
    await batch.commit();

    return { success: true, counted };
  }
);
