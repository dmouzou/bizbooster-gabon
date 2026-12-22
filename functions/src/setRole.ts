import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { txWriteActivityLog } from "./activityJournal";
import { ALLOWED_CORS_ORIGINS } from "./securityHelpers";
import { assertSuperAdmin, normalizeRoleValue } from "./adminAuth";

export const setRole = onCall(
  {
    region: process.env.FUNCTION_REGION || "us-central1",
    maxInstances: 5,
    memory: "256MiB" as const,
    timeoutSeconds: 30,
    cors: ALLOWED_CORS_ORIGINS,
  },
  async (request) => {
  const callerUid = await assertSuperAdmin({ auth: request.auth as any });

  const authTime = Number(request.auth?.token?.auth_time || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authTime || nowSec - authTime > 600) {
    throw new HttpsError("failed-precondition", "reauth-required");
  }

  const { targetUid, role } = (request.data || {}) as { targetUid?: string; role?: string };
  if (!targetUid || typeof targetUid !== "string" || targetUid.includes("/")) {
    throw new HttpsError("invalid-argument", "Identifiant utilisateur cible manquant.");
  }

  if (role !== "USER" && role !== "ADMIN" && role !== "SUPER_ADMIN") {
    throw new HttpsError("invalid-argument", "Rôle invalide. Les rôles acceptés sont 'USER', 'ADMIN' ou 'SUPER_ADMIN'.");
  }

  const db = getFirestore();
  const authAdmin = getAuth();
  const userRef = db.collection("users").doc(targetUid);

  // Vérifier aussi les claims Auth existantes (ne pas écraser phoneVerified/country/isBanned)
  let existingAuthClaims: Record<string, unknown> = {};
  try {
    const targetAuth = await authAdmin.getUser(targetUid);
    existingAuthClaims = { ...(targetAuth.customClaims || {}) };
  } catch (authErr: any) {
    if (authErr?.code !== "auth/user-not-found") {
      throw new HttpsError("internal", "Impossible de vérifier les droits Auth actuels du compte cible.");
    }
  }

  // Gouvernance stricte alignée entre l'UI et le backend :
  // - Un compte standard (USER) ne peut pas être promu ADMIN ou SUPER_ADMIN via l'API.
  // - Un SUPER_ADMIN ne peut pas être rétrogradé via l'API (révocation manuelle en base uniquement).
  // - Un modérateur (ADMIN) ne peut être que promu SUPER_ADMIN via l'API.
  let targetLabel = targetUid;
  let currentRole: "USER" | "ADMIN" | "SUPER_ADMIN" = "USER";

  await db.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef);
    if (!userDoc.exists) {
      throw new HttpsError("not-found", "Utilisateur cible introuvable.");
    }

    const currentData = userDoc.data() || {};
    targetLabel = (currentData.name as string) || targetUid;
    currentRole = normalizeRoleValue(currentData.role);
    const claimRole = existingAuthClaims.role !== undefined ? normalizeRoleValue(existingAuthClaims.role) : currentRole;

    if (currentRole === "SUPER_ADMIN" || claimRole === "SUPER_ADMIN") {
      throw new HttpsError(
        "failed-precondition",
        "Un Super Administrateur ne peut pas être modifié ou rétrogradé depuis l'interface. Toute révocation doit être effectuée manuellement en base."
      );
    }

    if (targetUid === callerUid) {
      throw new HttpsError(
        "failed-precondition",
        "Vous ne pouvez pas modifier votre propre rôle Super Administrateur."
      );
    }

    if (currentRole === "USER" || claimRole === "USER") {
      throw new HttpsError(
        "failed-precondition",
        "Un compte utilisateur standard ne peut pas être promu administrateur depuis l'interface (création réservée manuellement)."
      );
    }

    if (currentRole !== "ADMIN" || role !== "SUPER_ADMIN") {
      throw new HttpsError(
        "failed-precondition",
        "Seule la promotion d'un modérateur (ADMIN) vers Super Administrateur (SUPER_ADMIN) est autorisée via cette interface."
      );
    }

    tx.update(userRef, {
      role,
      updatedAt: new Date().toISOString(),
    });

    const logRef = db.collection("moderation_logs").doc();
    tx.set(logRef, {
      action: "SET_ROLE",
      targetUid,
      role,
      actorUid: callerUid,
      timestamp: FieldValue.serverTimestamp(),
    });

    txWriteActivityLog(tx, db, {
      action: "SET_ROLE",
      category: "SECURITY",
      source: "ADMIN_PANEL",
      severity: "CRITICAL",
      sensitive: true,
      summary: `Rôle système modifié (${currentRole} → ${role}) pour ${targetLabel}`,
      actorId: callerUid,
      actorEmail: (request.auth!.token as any)?.email || null,
      actorRole: "SUPER_ADMIN",
      targetType: "USER",
      targetId: targetUid,
      targetLabel,
      metadata: {
        before: {role: currentRole},
        after: {role},
      },
    });
  });

  // 2. Fusionner les custom claims sur Firebase Auth (rollback Firestore si échec)
  try {
    await authAdmin.setCustomUserClaims(targetUid, {
      ...existingAuthClaims,
      role,
    });
  } catch (claimErr) {
    console.error("[setRole] Échec setCustomUserClaims, rollback Firestore:", claimErr);
    await userRef.update({ role: currentRole, updatedAt: new Date().toISOString() }).catch(() => undefined);
    throw new HttpsError("internal", "Impossible de mettre à jour les droits d'authentification.");
  }

  // B16: Révoquer immédiatement les jetons pour forcer le renouvellement avec la nouvelle claim
  try {
    await authAdmin.revokeRefreshTokens(targetUid);
  } catch (revErr) {
    console.warn("[setRole] Erreur lors de revokeRefreshTokens:", revErr);
  }

  return { success: true, targetUid, role };
});
