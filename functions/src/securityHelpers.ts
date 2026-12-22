import * as crypto from "node:crypto";
import { Firestore } from "firebase-admin/firestore";
import { getAppCheck } from "firebase-admin/app-check";
import { HttpsError } from "firebase-functions/v2/https";

/**
 * Origines web autorisées à appeler les Cloud Functions de la plateforme.
 */
export const ALLOWED_CORS_ORIGINS: Array<string | RegExp> = [
  "https://bizboosterstore.com",
  "https://www.bizboosterstore.com",
  "https://admin.bizboosterstore.com",
  "https://bizbooster.ga",
  "https://www.bizbooster.ga",
  "https://bizbooster-gabon.web.app",
  "https://bizbooster-gabon.firebaseapp.com",
  "https://bizbooster-gabon-e08ff.web.app",
  "https://bizbooster-gabon-e08ff.firebaseapp.com",
  "https://bizbooster-admin.web.app",
  "https://bizbooster-admin.firebaseapp.com",
  /^https:\/\/bizbooster-gabon--[a-z0-9-]+\.web\.app$/,
  /^https:\/\/bizbooster-gabon-e08ff--[a-z0-9-]+\.web\.app$/,
  /^https:\/\/bizbooster-admin--[a-z0-9-]+\.web\.app$/,
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:5000",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:5000",
];

export type CvVisibility = "SIGNED_IN" | "EMPLOYERS_ONLY" | "PUBLIC";

export const SUPPORTED_AUTH_COUNTRY_CODES = ["GA", "CM", "SN", "ML", "TG", "GH", "IN"] as const;
export type SupportedAuthCountryCode = (typeof SUPPORTED_AUTH_COUNTRY_CODES)[number];

/**
 * Normalise la liste des pays autorisés pour l'authentification (défaut strict : Gabon uniquement).
 */
export function sanitizeAllowedAuthCountries(raw: unknown): SupportedAuthCountryCode[] {
  if (!Array.isArray(raw)) return ["GA"];
  const validSet = new Set<string>(SUPPORTED_AUTH_COUNTRY_CODES);
  const result: SupportedAuthCountryCode[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const code = item.trim().toUpperCase();
    if (validSet.has(code) && !result.includes(code as SupportedAuthCountryCode)) {
      result.push(code as SupportedAuthCountryCode);
    }
  }
  return result.length > 0 ? result : ["GA"];
}

export interface PublicSecurityConfig {
  appCheckEnabled: boolean;
  appCheckSiteKey: string;
  fcmVapidKey?: string;
  allowedAuthCountries?: SupportedAuthCountryCode[];
}

const CACHE_TTL_MS = 15_000;
let cachedSecurityConfig: { data: PublicSecurityConfig; expiresAt: number } | null = null;

export function invalidatePublicSecurityConfigCache(): void {
  cachedSecurityConfig = null;
}

/**
 * Lit la configuration App Check depuis settings/public_config avec un cache mémoire de 15 s.
 */
export async function getPublicSecurityConfig(db: Firestore): Promise<PublicSecurityConfig> {
  const now = Date.now();
  if (cachedSecurityConfig && now < cachedSecurityConfig.expiresAt) {
    return cachedSecurityConfig.data;
  }

  try {
    const snap = await db.collection("settings").doc("public_config").get();
    const data = snap.exists ? snap.data() || {} : {};
    const parsed: PublicSecurityConfig = {
      appCheckEnabled: data.appCheckEnabled === true,
      appCheckSiteKey: typeof data.appCheckSiteKey === "string" ? data.appCheckSiteKey.trim() : "",
      fcmVapidKey: typeof data.fcmVapidKey === "string" ? data.fcmVapidKey.trim() : "",
      allowedAuthCountries: sanitizeAllowedAuthCountries(data.allowedAuthCountries),
    };
    cachedSecurityConfig = { data: parsed, expiresAt: now + CACHE_TTL_MS };
    return parsed;
  } catch (err) {
    console.warn("[securityHelpers] Lecture settings/public_config échouée:", err);
    return { appCheckEnabled: false, appCheckSiteKey: "", allowedAuthCountries: ["GA"] };
  }
}

/**
 * Vérifie le jeton Firebase App Check (reCAPTCHA Enterprise) uniquement lorsque le Super Admin
 * a activé l'option `appCheckEnabled` dans `settings/public_config`.
 */
export async function verifyDynamicAppCheckIfEnabled(
  request: { app?: unknown; rawRequest?: { headers?: Record<string, string | string[] | undefined> } },
  db: Firestore
): Promise<void> {
  const cfg = await getPublicSecurityConfig(db);
  if (!cfg.appCheckEnabled) {
    return;
  }

  // En émulateur local ou sans clé configurée côté serveur, ne pas bloquer si désactivé
  if (!cfg.appCheckSiteKey) {
    return;
  }

  if (request.app) {
    return;
  }

  const rawHeader = request.rawRequest?.headers?.["x-firebase-appcheck"];
  const token = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!token || typeof token !== "string" || !token.trim()) {
    throw new HttpsError(
      "unauthenticated",
      "Vérification anti-robot App Check requise. Rechargez la page puis réessayez."
    );
  }

  try {
    await getAppCheck().verifyToken(token.trim());
  } catch (err) {
    console.warn("[securityHelpers] Échec vérification jeton App Check:", err);
    throw new HttpsError(
      "unauthenticated",
      "Jeton App Check invalide ou expiré. Rechargez la page puis réessayez."
    );
  }
}

function isPrivateOrLocalIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  return (
    clean.startsWith("10.") ||
    clean.startsWith("127.") ||
    clean.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean) ||
    clean === "::1" ||
    clean.startsWith("fc") ||
    clean.startsWith("fd") ||
    clean.startsWith("fe80:")
  );
}

/**
 * Extrait l'adresse IP client probable depuis les en-têtes Cloud Run / Cloud Functions.
 * Privilégie la dernière IP publique ajoutée par le proxy (évite l'usurpation du 1er hop x-forwarded-for).
 */
export function extractClientIp(rawRequest?: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string {
  if (!rawRequest) return "unknown";
  const forwarded = rawRequest.headers?.["x-forwarded-for"];
  const rawList = Array.isArray(forwarded)
    ? forwarded.join(",")
    : typeof forwarded === "string"
      ? forwarded
      : "";
  const hops = rawList
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

  if (hops.length > 0) {
    // Parcourir de droite à gauche pour ignorer les proxies internes et le 1er hop spoofable
    for (let i = hops.length - 1; i >= 0; i--) {
      if (!isPrivateOrLocalIp(hops[i])) {
        return hops[i];
      }
    }
    return hops[0];
  }

  const candidate = (rawRequest.ip || "").trim();
  return candidate || "unknown";
}

/**
 * Applique une limite de débit transactionnelle par IP (hachée) et optionnellement
 * un plafond global anti-SMS pumping.
 * - Si `skipGlobal` vaut true, seul le compteur IP est incrémenté (utile avant les validations métier).
 * - Ne fail-open plus lorsque l'IP est indéterminée : utilise un bucket dédié "unknown".
 */
export async function enforceIpAndGlobalRateLimit(params: {
  db: Firestore;
  bucket: string;
  rawIp: string;
  windowMs: number;
  maxPerIp: number;
  maxGlobal: number;
  errorMessage: string;
  skipGlobal?: boolean;
  skipIp?: boolean;
}): Promise<void> {
  const {
    db,
    bucket,
    rawIp,
    windowMs,
    maxPerIp,
    maxGlobal,
    errorMessage,
    skipGlobal = false,
    skipIp = false,
  } = params;
  const effectiveIp = rawIp && rawIp.trim() ? rawIp.trim() : "unknown";
  const effectiveMaxIp = effectiveIp === "unknown" ? Math.max(maxPerIp, 30) : maxPerIp;
  const ipHash = crypto
    .createHash("sha256")
    .update(`${bucket}:${effectiveIp}`)
    .digest("hex")
    .slice(0, 32);

  const ipRef = db.collection("sms_ip_rate_limits").doc(`${bucket}_ip_${ipHash}`);
  const globalRef = db.collection("sms_ip_rate_limits").doc(`${bucket}_global`);
  const now = Date.now();

  await db.runTransaction(async (tx) => {
    const refs: Array<FirebaseFirestore.DocumentReference> = [];
    if (!skipIp) refs.push(ipRef);
    if (!skipGlobal) refs.push(globalRef);
    if (refs.length === 0) return;

    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    let idx = 0;

    if (!skipIp) {
      const ipSnap = snaps[idx++];
      const ipData = ipSnap.exists ? ipSnap.data() || {} : {};
      const ipWindowStart = Number(ipData.windowStart || 0);
      const inIpWindow = now - ipWindowStart < windowMs;
      const ipCount = inIpWindow ? Number(ipData.count || 0) : 0;

      if (ipCount >= effectiveMaxIp) {
        throw new HttpsError("resource-exhausted", errorMessage);
      }

      tx.set(ipRef, {
        windowStart: inIpWindow ? ipWindowStart : now,
        count: ipCount + 1,
        updatedAt: new Date(now).toISOString(),
        expireAt: new Date(now + 24 * 3600 * 1000),
      });
    }

    if (!skipGlobal) {
      const globalSnap = snaps[idx];
      const gData = globalSnap.exists ? globalSnap.data() || {} : {};
      const gWindowStart = Number(gData.windowStart || 0);
      const inGWindow = now - gWindowStart < windowMs;
      const gCount = inGWindow ? Number(gData.count || 0) : 0;

      if (gCount >= maxGlobal) {
        throw new HttpsError(
          "resource-exhausted",
          "Capacité maximale temporaire d'envoi SMS atteinte. Réessayez dans quelques minutes."
        );
      }

      tx.set(globalRef, {
        windowStart: inGWindow ? gWindowStart : now,
        count: gCount + 1,
        updatedAt: new Date(now).toISOString(),
        expireAt: new Date(now + 24 * 3600 * 1000),
      });
    }
  });
}

/**
 * Valide une URL externe facultative de portail de candidature Employeur (https:// uniquement).
 */
export function sanitizeHttpsPortalUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.length > 500) {
    throw new HttpsError("invalid-argument", "Le lien du portail de candidature ne doit pas dépasser 500 caractères.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpsError("invalid-argument", "URL du portail de candidature invalide (https:// requis).");
  }
  if (parsed.protocol !== "https:") {
    throw new HttpsError("invalid-argument", "Le portail de candidature doit utiliser le protocole HTTPS.");
  }
  return parsed.toString();
}

/**
 * Normalise et valide une liste de numéros de contact (jusqu'à 3 pour un employeur vérifié).
 */
export function sanitizeContactPhones(rawPhones: unknown): string[] {
  if (!Array.isArray(rawPhones)) return [];
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const item of rawPhones) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, 30);
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) continue;
    if (seen.has(digits)) continue;
    seen.add(digits);
    clean.push(trimmed);
    if (clean.length >= 3) break;
  }
  return clean;
}

/**
 * Normalise l'option de visibilité d'un CV publié.
 */
export function sanitizeCvVisibility(raw: unknown): CvVisibility {
  if (raw === "PUBLIC" || raw === "EMPLOYERS_ONLY" || raw === "SIGNED_IN") {
    return raw;
  }
  return "SIGNED_IN";
}
