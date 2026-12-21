import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { txWriteActivityLog } from "./activityJournal";
import { ALLOWED_CORS_ORIGINS } from "./securityHelpers";

export const setRole = onCall(
  {
    region: process.env.FUNCTION_REGION || "us-central1",
    maxInstances: 5,
    memory: "256MiB" as const,
    timeoutSeconds: 30,
    cors: ALLOWED_CORS_ORIGINS,
  },
  async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentification requise.");
  }

  // Vérifier rôle SUPER_ADMIN (custom claim ou Firestore)
  const tokenRole = request.auth.token?.role;
  let isSuper = tokenRole === "SUPER_ADMIN" || tokenRole === "SUPER ADMIN";
  if (!isSuper) {
    const db = getFirestore();
    const callerDoc = await db.collection("users").doc(request.auth.uid).get();
    const callerData = callerDoc.data() || {};
    const normalized = String(callerData.role || "").trim().toUpperCase().replace(/[\s_-]+/g, "");
    if (normalized === "SUPERADMIN" || callerData.role === "SUPER_ADMIN") {
      isSuper = true;
    }
  }

  if (!isSuper) {
    throw new HttpsError("permission-denied", "Accès réservé exclusivement au Super Administrateur.");
  }

  const { targetUid, role } = (request.data || {}) as { targetUid?: string; role?: string };
  if (!targetUid || typeof targetUid !== "string") {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur cible manquant.");
  }

  if (role !== "USER" && role !== "ADMIN" && role !== "SUPER_ADMIN") {
    throw new HttpsError("invalid-argument", "Rôle invalide. Les rôles acceptés sont 'USER', 'ADMIN' ou 'SUPER_ADMIN'.");
  }

  const db = getFirestore();
  const userRef = db.collection("users").doc(targetUid);
  const userDoc = await userRef.get();
  if (!userDoc.exists) {
    throw new HttpsError("not-found", "Utilisateur cible introuvable.");
  }

  const currentData = userDoc.data() || {};
  const currentNorm = String(currentData.role || "USER").trim().toUpperCase().replace(/[\s_-]+/g, "");
  const currentRole = currentNorm === "SUPERADMIN" ? "SUPER_ADMIN" : currentNorm === "ADMIN" ? "ADMIN" : "USER";

  // S5 : Interdire de se rétrograder soi-même
  if (targetUid === request.auth.uid && role !== "SUPER_ADMIN") {
    throw new HttpsError(
      "failed-precondition",
      "Vous ne pouvez pas rétrograder votre propre compte Super Administrateur."
    );
  }

  // S5 : Interdire le saut direct USER -> SUPER_ADMIN (doit passer par ADMIN ou création manuelle)
  if (currentRole === "USER" && role === "SUPER_ADMIN") {
    throw new HttpsError(
      "failed-precondition",
      "Un compte utilisateur standard doit d'abord être modérateur (ADMIN) avant toute promotion Super Administrateur."
    );
  }

  // S5 : Protéger le dernier Super Administrateur contre toute rétrogradation
  if (currentRole === "SUPER_ADMIN" && role !== "SUPER_ADMIN") {
    const superAdminsSnap = await db
      .collection("users")
      .where("role", "in", ["SUPER_ADMIN", "SUPER ADMIN"])
      .get();
    if (superAdminsSnap.size <= 1) {
      throw new HttpsError(
        "failed-precondition",
        "Impossible de rétrograder le dernier Super Administrateur actif."
      );
    }
  }

  // 1. Poser le custom claim sur Firebase Auth
  await getAuth().setCustomUserClaims(targetUid, { role });

  // B16: Révoquer immédiatement les jetons pour qu'une rétrogradation prenne effet sans attendre 1 heure
  try {
    await getAuth().revokeRefreshTokens(targetUid);
  } catch (revErr) {
    console.warn("[setRole] Erreur lors de revokeRefreshTokens:", revErr);
  }

  // 2. Mettre à jour Firestore et journaliser dans la même transaction
  await db.runTransaction(async (tx) => {
    tx.update(userRef, {
      role,
      updatedAt: new Date().toISOString(),
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "SET_ROLE",
      targetUid,
      role,
      actorUid: request.auth!.uid,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "SET_ROLE",
      category: "SECURITY",
      source: "ADMIN_PANEL",
      severity: "CRITICAL",
      sensitive: true,
      summary: `Rôle système modifié (${currentRole} → ${role}) pour ${currentData.name || targetUid}`,
      actorId: request.auth!.uid,
      actorEmail: (request.auth!.token as any)?.email || null,
      actorRole: "SUPER_ADMIN",
      targetType: "USER",
      targetId: targetUid,
      targetLabel: (currentData.name as string) || targetUid,
      metadata: {
        before: {role: currentRole},
        after: {role},
      },
    });
  });

  return { success: true, targetUid, role };
});
