import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { createHash } from "crypto";
import { ALLOWED_CORS_ORIGINS, extractClientIp } from "./securityHelpers";

/**
 * registerView durci (Annexe C, S-05, C-03, Étape 3.2 & 3.3)
 * - Identité d'affichage indépendante du client (req.auth.uid sinon hash de l'IP client réelle)
 * - Dédoublonnage 24h glissantes par clé SHA-256
 * - Exclusion stricte des vues du propriétaire de l'annonce
 * - Incrément dans `ad_counters/{adId}` avec drapeau `needsSync: true`
 */
export const registerView = onCall(
  {
    region: process.env.FUNCTION_REGION || "us-central1",
    maxInstances: 20,
    memory: "256MiB" as const,
    timeoutSeconds: 15,
    cors: ALLOWED_CORS_ORIGINS,
  },
  async (req) => {
    const adId = String(req.data?.adId ?? "");
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(adId)) {
      throw new HttpsError("invalid-argument", "Identifiant d annonce invalide.");
    }

    // Identité que le client ne contrôle pas : uid authentifié sinon IP réelle via proxy
    const who = req.auth?.uid ?? extractClientIp(req.rawRequest);
    const key = createHash("sha256").update(who).digest("hex").slice(0, 24);
    const bucket24h = Math.floor(Date.now() / 86400000);

    const db = getFirestore();
    const viewRef = db.doc(`ad_views/${adId}_${key}_${bucket24h}`);
    const adRef = db.doc(`ads/${adId}`);
    const counterRef = db.doc(`ad_counters/${adId}`);

    let counted = false;

    await db.runTransaction(async (tx) => {
      const [view, ad] = await Promise.all([tx.get(viewRef), tx.get(adRef)]);

      if (!ad.exists || ad.get("status") !== "ACTIVE") {
        return;
      }

      // Vue déjà comptée pour cet utilisateur dans les dernières 24h ou consultation par le propriétaire
      if (view.exists || ad.get("userId") === req.auth?.uid) {
        return;
      }

      // B24: TTL Firestore de 30 jours pour purger automatiquement les documents ad_views
      const expireAt = new Date(Date.now() + 30 * 86400000);
      tx.set(viewRef, { adId, at: FieldValue.serverTimestamp(), expireAt });
      tx.set(
        counterRef,
        { views: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp(), needsSync: true },
        { merge: true }
      );
      counted = true;
    });

    return { success: true, counted };
  }
);
