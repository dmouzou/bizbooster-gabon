import {HttpsError} from "firebase-functions/v2/https";
import {getFirestore} from "firebase-admin/firestore";

export const MOOV_PREFIXES = ["60", "62", "65", "66"];
export const AIRTEL_PREFIXES = ["74", "76", "77"];

export function normalizeRoleValue(raw: unknown): "USER" | "ADMIN" | "SUPER_ADMIN" {
  const cleaned = String(raw || "").trim().toUpperCase().replace(/[\s_-]+/g, "");
  if (cleaned === "SUPERADMIN") return "SUPER_ADMIN";
  if (cleaned === "ADMIN") return "ADMIN";
  return "USER";
}

/**
 * Normalise un numéro de téléphone vers sa suite de chiffres E.164 canonique
 * (notamment retrait du 0 local gabonais +2410... -> 241...).
 */
export function normalizeBlocklistPhoneDigits(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00241") && digits.length >= 13) {
    const rest = digits.slice(5);
    return `241${rest.length === 9 && rest.startsWith("0") ? rest.slice(1) : rest}`;
  }
  if (digits.startsWith("241") && digits.length === 12 && digits[3] === "0") {
    return `241${digits.slice(4)}`;
  }
  if (digits.startsWith("00") && digits.length > 10) {
    return digits.slice(2);
  }
  return digits;
}

/**
 * Refuse toute opération mutante à un compte banni (vérifie le token JWT ET Firestore).
 */
export async function assertNotBanned(
  auth?: {
    uid?: string;
    token?: Record<string, unknown>;
  }
): Promise<string> {
  if (!auth || !auth.uid) {
    throw new HttpsError(
      "unauthenticated",
      "Authentification requise pour cette opération."
    );
  }
  if (auth.token?.isBanned === true) {
    throw new HttpsError(
      "permission-denied",
      "Ce compte est suspendu."
    );
  }
  const db = getFirestore();
  const userDoc = await db.collection("users").doc(auth.uid).get();
  if (userDoc.exists && userDoc.data()?.isBanned === true) {
    throw new HttpsError(
      "permission-denied",
      "Ce compte est suspendu."
    );
  }
  return auth.uid;
}

/**
 * Vérifie les privilèges Admin (ADMIN ou SUPER_ADMIN) de manière unifiée.
 */
export async function assertAnyAdmin(request: {
  auth?: {
    uid: string;
    token: Record<string, unknown>;
  };
}): Promise<{ uid: string; email?: string; isSuperAdmin: boolean }> {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError(
      "unauthenticated",
      "Authentification requise pour cette opération."
    );
  }

  if (request.auth.token?.isBanned === true) {
    throw new HttpsError(
      "permission-denied",
      "Ce compte administrateur est suspendu."
    );
  }

  const hasRoleClaim =
    Object.prototype.hasOwnProperty.call(request.auth.token, "role") &&
    request.auth.token.role !== undefined;
  if (hasRoleClaim) {
    const role = normalizeRoleValue(request.auth.token.role);
    if (role === "SUPER_ADMIN") {
      return {
        uid: request.auth.uid,
        email: typeof request.auth.token.email === "string" ? request.auth.token.email : undefined,
        isSuperAdmin: true,
      };
    }
    if (role === "ADMIN") {
      return {
        uid: request.auth.uid,
        email: typeof request.auth.token.email === "string" ? request.auth.token.email : undefined,
        isSuperAdmin: false,
      };
    }
    throw new HttpsError(
      "permission-denied",
      "Action réservée aux administrateurs."
    );
  }

  const db = getFirestore();
  const userDoc = await db.collection("users").doc(request.auth.uid).get();
  if (userDoc.exists) {
    const userData = userDoc.data() || {};
    if (userData.isBanned === true) {
      throw new HttpsError(
        "permission-denied",
        "Ce compte administrateur est suspendu."
      );
    }
    const role = normalizeRoleValue(userData.role);
    if (role === "SUPER_ADMIN") {
      return {
        uid: request.auth.uid,
        email: (request.auth.token.email as string) || (userData.email as string) || undefined,
        isSuperAdmin: true,
      };
    }
    if (role === "ADMIN") {
      return {
        uid: request.auth.uid,
        email: (request.auth.token.email as string) || (userData.email as string) || undefined,
        isSuperAdmin: false,
      };
    }
  }

  throw new HttpsError(
    "permission-denied",
    "Action réservée aux administrateurs."
  );
}

/**
 * Vérifie les privilèges Super Admin.
 * Exige request.auth, puis vérifie le rôle SUPER_ADMIN ou SUPER ADMIN
 * dans le jeton ou dans users/{uid}.role.
 */
export async function assertSuperAdmin(request: {
  auth?: {
    uid: string;
    token: Record<string, unknown>;
  };
}): Promise<string> {
  const admin = await assertAnyAdmin(request);
  if (!admin.isSuperAdmin) {
    throw new HttpsError(
      "permission-denied",
      "Accès réservé exclusivement au Super Administrateur."
    );
  }
  return admin.uid;
}

