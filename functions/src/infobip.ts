import {randomBytes, randomUUID} from "node:crypto";
import {onCall, HttpsError} from "firebase-functions/v2/https";
import {defineSecret} from "firebase-functions/params";
import {getFirestore, FieldValue} from "firebase-admin/firestore";
import {getAuth} from "firebase-admin/auth";
import {assertSuperAdmin, normalizeBlocklistPhoneDigits, AIRTEL_PREFIXES, MOOV_PREFIXES} from "./adminAuth";
import {safeWriteActivityLog} from "./activityJournal";
import {
  ALLOWED_CORS_ORIGINS,
  verifyDynamicAppCheckIfEnabled,
  extractClientIp,
  enforceIpAndGlobalRateLimit,
  getPublicSecurityConfig,
  sanitizeAllowedAuthCountries,
} from "./securityHelpers";

// Secrets Infobip pour Google Secret Manager (server-only, jamais exposés au client)
export const infobipBaseUrl = defineSecret("INFOBIP_BASE_URL");
export const infobipApiKey = defineSecret("INFOBIP_API_KEY");
export const infobipApplicationId = defineSecret("INFOBIP_2FA_APPLICATION_ID");
export const infobipMessageId = defineSecret("INFOBIP_2FA_MESSAGE_ID");

export type SupportedCountry = "GA" | "IN" | "CM" | "ML" | "TG" | "SN" | "GH";

export interface CountryConfig {
  code: SupportedCountry;
  name: string;
  dialCode: string;
  digitsLength: number;
}

export const SUPPORTED_COUNTRIES: Record<SupportedCountry, CountryConfig> = {
  GA: {code: "GA", name: "Gabon", dialCode: "+241", digitsLength: 8},
  CM: {code: "CM", name: "Cameroun", dialCode: "+237", digitsLength: 9},
  SN: {code: "SN", name: "Sénégal", dialCode: "+221", digitsLength: 9},
  ML: {code: "ML", name: "Mali", dialCode: "+223", digitsLength: 8},
  TG: {code: "TG", name: "Togo", dialCode: "+228", digitsLength: 8},
  GH: {code: "GH", name: "Ghana", dialCode: "+233", digitsLength: 9},
  IN: {code: "IN", name: "Inde", dialCode: "+91", digitsLength: 10},
};

export interface InfobipConfigData {
  baseUrl: string;
  apiKey: string;
  applicationId: string;
  messageId: string;
  senderId?: string;
  ncNeeded: boolean;
  pinLength: number;
  isLive: boolean;
  updatedAt?: string;
  updatedBy?: string;
  version?: number;
}

const CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RESEND_COOLDOWN_MS = 30 * 1000; // 30 secondes
const RATE_WINDOW_MS = 5 * 60 * 60 * 1000; // 5 heures
const MAX_SENDS_PER_WINDOW = 5;
const MAX_SENDS_PER_DAY = 10;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_RESENDS_PER_CHALLENGE = 3;
const INFOBIP_REQUEST_TIMEOUT_MS = 12000;

let cachedInfobipConfig: InfobipConfigData | null = null;
let cachedInfobipExpiry = 0;
let cachedTemplatePinLength: { key: string; pinLength: number; expiresAt: number } | null = null;

const TEMPLATE_PIN_LENGTH_TTL_MS = 60 * 1000; // 60 secondes (changements 4 <-> 6 chiffres pris en compte rapidement)
const TEMPLATE_FETCH_TIMEOUT_MS = 3000;
const MAX_GLOBAL_SMS_PER_WINDOW = 2000;
const NEUTRAL_ACCOUNT_BLOCKED_MSG =
  "Impossible de traiter cette demande pour ce numéro. Veuillez contacter le support.";

export function normalizePinLength(raw: unknown, fallback = 6): number {
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 4 && num <= 8) {
    return num;
  }
  return fallback;
}

export function invalidateInfobipConfigCache(): void {
  cachedInfobipConfig = null;
  cachedInfobipExpiry = 0;
  cachedTemplatePinLength = null;
}

/**
 * Met à jour la longueur du PIN (`pinLength`) directement sur le modèle Infobip 2FA
 * (`PUT /2fa/2/applications/{appId}/messages/{messageId}`) en préservant le texte et le sender.
 */
async function updateInfobipTemplatePinLength(
  cfg: InfobipConfigData,
  targetPinLength: number
): Promise<{ updated: boolean; reason?: string }> {
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.applicationId || !cfg.messageId) {
    return { updated: false, reason: "Identifiants Infobip 2FA incomplets." };
  }
  const url =
    `${cfg.baseUrl}/2fa/2/applications/${encodeURIComponent(cfg.applicationId)}` +
    `/messages/${encodeURIComponent(cfg.messageId)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), INFOBIP_REQUEST_TIMEOUT_MS);
  try {
    let existing: Record<string, unknown> = {};
    const getResp = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": `App ${cfg.apiKey}`,
        "Accept": "application/json",
      },
      signal: controller.signal,
    });
    if (getResp.ok) {
      existing = (await getResp.json()) as Record<string, unknown>;
    }

    if (Number(existing.pinLength) === targetPinLength) {
      return { updated: true };
    }

    const body: Record<string, unknown> = {
      pinType: typeof existing.pinType === "string" && existing.pinType ? existing.pinType : "NUMERIC",
      pinLength: targetPinLength,
      messageText:
        typeof existing.messageText === "string" && existing.messageText.includes("{{pin}}")
          ? existing.messageText
          : "Votre code de verification BIZBOOSTER est {{pin}}. Valable 10 minutes.",
    };
    const resolvedSender =
      (typeof existing.senderId === "string" && existing.senderId.trim()) ||
      (cfg.senderId || "").trim();
    if (resolvedSender) {
      body.senderId = resolvedSender;
    }

    const putResp = await fetch(url, {
      method: "PUT",
      headers: {
        "Authorization": `App ${cfg.apiKey}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!putResp.ok) {
      console.warn("updateInfobipTemplatePinLength HTTP error:", { status: putResp.status });
      return { updated: false, reason: `HTTP ${putResp.status}` };
    }
    return { updated: true };
  } catch (err) {
    console.warn("updateInfobipTemplatePinLength error:", (err as Error)?.name || "error");
    return { updated: false, reason: "Erreur réseau vers Infobip." };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Interroge le modèle Infobip 2FA (`GET /2fa/2/applications/{appId}/messages/{msgId}`)
 * pour récupérer la vraie longueur de code PIN générée par Infobip et éviter tout
 * décalage entre Firestore `private_config/infobip.pinLength` et le SMS réellement envoyé.
 * En cas d'échec (timeout, droit API manquant), retombe silencieusement sur `cfg.pinLength`.
 */
export async function resolveInfobipTemplatePinLength(
  cfg: InfobipConfigData
): Promise<number> {
  const fallback = normalizePinLength(cfg.pinLength, 6);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.applicationId || !cfg.messageId) {
    return fallback;
  }

  const cacheKey = `${cfg.baseUrl}|${cfg.applicationId}|${cfg.messageId}`;
  const now = Date.now();
  if (cachedTemplatePinLength && cachedTemplatePinLength.key === cacheKey && now < cachedTemplatePinLength.expiresAt) {
    return cachedTemplatePinLength.pinLength;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TEMPLATE_FETCH_TIMEOUT_MS);
  try {
    const url =
      `${cfg.baseUrl}/2fa/2/applications/${encodeURIComponent(cfg.applicationId)}` +
      `/messages/${encodeURIComponent(cfg.messageId)}`;
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": `App ${cfg.apiKey}`,
        "Accept": "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return fallback;
    }
    const data = (await response.json()) as { pinLength?: unknown };
    const remoteNum = Number(data?.pinLength);
    if (Number.isInteger(remoteNum) && remoteNum >= 4 && remoteNum <= 8) {
      if (remoteNum !== fallback) {
        console.warn("Infobip pinLength mismatch detected; using remote template length:", {
          configuredPinLength: fallback,
          remotePinLength: remoteNum,
        });
      }
      cachedTemplatePinLength = {
        key: cacheKey,
        pinLength: remoteNum,
        expiresAt: now + TEMPLATE_PIN_LENGTH_TTL_MS,
      };
      return remoteNum;
    }
    return fallback;
  } catch (err) {
    console.warn("resolveInfobipTemplatePinLength fallback:", (err as Error)?.name || "error");
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Normalise la Base URL Infobip en HTTPS sans slash final.
 */
export function normalizeInfobipBaseUrl(raw?: string | null): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:") {
    return "";
  }
  const host = parsed.hostname.toLowerCase();
  const isOfficialInfobipHost =
    host === "api.infobip.com" || host.endsWith(".api.infobip.com");
  if (!isOfficialInfobipHost) {
    return "";
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
}

/**
 * Masque un numéro de téléphone pour les journaux serveur et les retours de diagnostic.
 */
export function maskPhoneNumber(e164?: string | null): string {
  const clean = (e164 || "").trim();
  if (clean.length <= 6) return "****";
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}

/**
 * Récupère la configuration Infobip 2FA :
 * 1. Priorité au document Firestore `private_config/infobip` (modifiable par le Super Admin)
 * 2. Repli sur Google Secret Manager / variables d'environnement (process.env)
 * 3. Cache mémoire de 60 secondes
 */
export async function getInfobipConfig(): Promise<InfobipConfigData> {
  const now = Date.now();
  if (cachedInfobipConfig && cachedInfobipExpiry > now) {
    return cachedInfobipConfig;
  }

  let firestoreDoc: Record<string, unknown> | null = null;
  try {
    const db = getFirestore();
    const snap = await db.collection("private_config").doc("infobip").get();
    if (snap.exists) {
      firestoreDoc = snap.data() || null;
    }
  } catch (err) {
    console.warn("getInfobipConfig: Erreur lecture private_config/infobip:", err);
  }

  const readSecretOrEnv = (
    secret: ReturnType<typeof defineSecret>,
    envName: string
  ): string => {
    try {
      return secret.value() || process.env[envName] || "";
    } catch {
      return process.env[envName] || "";
    }
  };

  const secBaseUrl = readSecretOrEnv(infobipBaseUrl, "INFOBIP_BASE_URL");
  const secApiKey = readSecretOrEnv(infobipApiKey, "INFOBIP_API_KEY");
  const secAppId = readSecretOrEnv(infobipApplicationId, "INFOBIP_2FA_APPLICATION_ID");
  const secMsgId = readSecretOrEnv(infobipMessageId, "INFOBIP_2FA_MESSAGE_ID");

  const baseUrl = normalizeInfobipBaseUrl(
    (firestoreDoc?.baseUrl as string) || secBaseUrl
  );
  const apiKey = ((firestoreDoc?.apiKey as string) || secApiKey).trim();
  const applicationId = ((firestoreDoc?.applicationId as string) || secAppId).trim();
  const messageId = ((firestoreDoc?.messageId as string) || secMsgId).trim();
  const senderId = ((firestoreDoc?.senderId as string) || process.env.INFOBIP_SENDER_ID || "").trim();
  const ncNeeded = firestoreDoc?.ncNeeded !== undefined ? Boolean(firestoreDoc.ncNeeded) : false;
  const pinLength = normalizePinLength(firestoreDoc?.pinLength ?? process.env.INFOBIP_PIN_LENGTH, 6);
  const isLive = firestoreDoc?.isLive !== undefined ? Boolean(firestoreDoc.isLive) : true;
  const updatedAt = (firestoreDoc?.updatedAt as string) || undefined;
  const updatedBy = (firestoreDoc?.updatedBy as string) || undefined;
  const version = typeof firestoreDoc?.version === "number" ? firestoreDoc.version : 1;

  cachedInfobipConfig = {
    baseUrl,
    apiKey,
    applicationId,
    messageId,
    senderId: senderId || undefined,
    ncNeeded,
    pinLength,
    isLive,
    updatedAt,
    updatedBy,
    version,
  };
  cachedInfobipExpiry = now + 60000;

  return cachedInfobipConfig;
}

/**
 * Détecte le pays à partir de la chaîne de téléphone saisie.
 */
export function detectCountryFromPhoneBackend(raw?: string | null): SupportedCountry | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  if (trimmed.startsWith("+241") || trimmed.startsWith("00241")) return "GA";
  if (trimmed.startsWith("+237") || trimmed.startsWith("00237")) return "CM";
  if (trimmed.startsWith("+221") || trimmed.startsWith("00221")) return "SN";
  if (trimmed.startsWith("+223") || trimmed.startsWith("00223")) return "ML";
  if (trimmed.startsWith("+228") || trimmed.startsWith("00228")) return "TG";
  if (trimmed.startsWith("+233") || trimmed.startsWith("00233")) return "GH";
  if (trimmed.startsWith("+91") || trimmed.startsWith("0091")) return "IN";

  const digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("237") && digits.length === 12) return "CM";
  if (digits.startsWith("221") && digits.length === 12) return "SN";
  if (digits.startsWith("223") && digits.length === 11) return "ML";
  if (digits.startsWith("228") && digits.length === 11) return "TG";
  if (digits.startsWith("233") && digits.length === 12) return "GH";
  if (digits.startsWith("91") && digits.length === 12) return "IN";
  if (digits.startsWith("241") && (digits.length === 11 || digits.length === 12)) return "GA";

  return null;
}

/**
 * Normalise et valide un numéro pour l'un des pays autorisés (Gabon par défaut).
 */
export function normalizePhoneForInfobip(
  input: string,
  countryHint: string = "GA"
): {
  e164: string;
  rawDigits: string;
  country: SupportedCountry;
  operator?: string;
  isValid: boolean;
} {
  const detected = detectCountryFromPhoneBackend(input);
  const requested = (countryHint || "GA").toUpperCase();
  const targetCountry = (detected ||
    (SUPPORTED_COUNTRIES[requested as SupportedCountry] ? requested : "GA")) as SupportedCountry;
  const digits = (input || "").replace(/\D/g, "");

  switch (targetCountry) {
    case "IN": {
      let clean = digits;
      if (clean.startsWith("0091")) clean = clean.slice(4);
      else if (clean.startsWith("91") && clean.length > 10) clean = clean.slice(2);
      if (clean.length === 11 && clean.startsWith("0")) clean = clean.slice(1);
      const isValid = /^[6-9]\d{9}$/.test(clean);
      return {
        e164: `+91${clean}`,
        rawDigits: clean,
        country: "IN",
        operator: "INDIA_MOBILE",
        isValid,
      };
    }

    case "CM": {
      let clean = digits;
      if (clean.startsWith("00237")) clean = clean.slice(5);
      else if (clean.startsWith("237") && clean.length > 9) clean = clean.slice(3);
      if (clean.length === 10 && clean.startsWith("0")) clean = clean.slice(1);
      const isValid = /^6\d{8}$/.test(clean);
      return {
        e164: `+237${clean}`,
        rawDigits: clean,
        country: "CM",
        operator: "CAMEROON_MOBILE",
        isValid,
      };
    }

    case "SN": {
      let clean = digits;
      if (clean.startsWith("00221")) clean = clean.slice(5);
      else if (clean.startsWith("221") && clean.length > 9) clean = clean.slice(3);
      if (clean.length === 10 && clean.startsWith("0")) clean = clean.slice(1);
      const isValid = /^7[05-8]\d{7}$/.test(clean);
      return {
        e164: `+221${clean}`,
        rawDigits: clean,
        country: "SN",
        operator: "SENEGAL_MOBILE",
        isValid,
      };
    }

    case "ML": {
      let clean = digits;
      if (clean.startsWith("00223")) clean = clean.slice(5);
      else if (clean.startsWith("223") && clean.length > 8) clean = clean.slice(3);
      if (clean.length === 9 && clean.startsWith("0")) clean = clean.slice(1);
      const isValid = /^[5-9]\d{7}$/.test(clean);
      return {
        e164: `+223${clean}`,
        rawDigits: clean,
        country: "ML",
        operator: "MALI_MOBILE",
        isValid,
      };
    }

    case "TG": {
      let clean = digits;
      if (clean.startsWith("00228")) clean = clean.slice(5);
      else if (clean.startsWith("228") && clean.length > 8) clean = clean.slice(3);
      if (clean.length === 9 && clean.startsWith("0")) clean = clean.slice(1);
      const isValid = /^[79]\d{7}$/.test(clean);
      return {
        e164: `+228${clean}`,
        rawDigits: clean,
        country: "TG",
        operator: "TOGO_MOBILE",
        isValid,
      };
    }

    case "GH": {
      let clean = digits;
      if (clean.startsWith("00233")) clean = clean.slice(5);
      else if (clean.startsWith("233") && clean.length > 9) clean = clean.slice(3);
      if (clean.length === 10 && clean.startsWith("0")) clean = clean.slice(1);
      const isValid = /^(2[03-9]|5[0-9])\d{7}$/.test(clean);
      return {
        e164: `+233${clean}`,
        rawDigits: clean,
        country: "GH",
        operator: "GHANA_MOBILE",
        isValid,
      };
    }

    case "GA":
    default: {
      let clean = digits;
      if (clean.startsWith("00241")) clean = clean.slice(5);
      else if (clean.startsWith("241")) clean = clean.slice(3);
      if (clean.length === 9 && clean.startsWith("0")) clean = clean.slice(1);

      const prefix = clean.slice(0, 2);
      let op = "UNKNOWN";
      if ((AIRTEL_PREFIXES as readonly string[]).includes(prefix)) op = "AIRTEL";
      else if ((MOOV_PREFIXES as readonly string[]).includes(prefix)) op = "MOOV";

      const isValid = clean.length === 8 && op !== "UNKNOWN";
      return {
        e164: `+241${clean}`,
        rawDigits: clean,
        country: "GA",
        operator: op,
        isValid,
      };
    }
  }
}

export function normalizeGabonPhoneForInfobip(input: string) {
  return normalizePhoneForInfobip(input, "GA");
}

/**
 * Génère l'e-mail synthétique pour le compte Firebase Auth.
 */
export function toSyntheticEmailBackend(rawDigits: string, country: string = "GA"): string {
  const c = country.toUpperCase();
  switch (c) {
    case "CM":
      return `237${rawDigits}@bizbooster.ga`;
    case "SN":
      return `221${rawDigits}@bizbooster.ga`;
    case "ML":
      return `223${rawDigits}@bizbooster.ga`;
    case "TG":
      return `228${rawDigits}@bizbooster.ga`;
    case "GH":
      return `233${rawDigits}@bizbooster.ga`;
    case "IN":
      return `91${rawDigits}@bizbooster.ga`;
    case "GA":
    default:
      return `${rawDigits}@bizbooster.ga`;
  }
}

/**
 * Client HTTP serveur centralisé pour l'API Infobip 2FA.
 * - Timeout strict
 * - Validation JSON
 * - Logs sanitizés (jamais d'API key, jamais d'OTP, jamais de numéro complet)
 * - Erreurs sanitizées côté navigateur
 */
export async function callInfobipApi<T = Record<string, unknown>>(
  path: string,
  payload: Record<string, unknown> | undefined,
  config: InfobipConfigData,
  category: "2fa_send" | "2fa_verify" | "2fa_resend" | "2fa_setup",
  method: "POST" | "GET" = "POST"
): Promise<T> {
  if (!config.baseUrl || !config.apiKey) {
    throw new HttpsError(
      "failed-precondition",
      "L'API SMS Infobip n'est pas encore configurée. Définissez INFOBIP_BASE_URL et INFOBIP_API_KEY côté serveur ou depuis le panneau Super Admin."
    );
  }

  const correlationId = randomUUID();
  const url = `${config.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), INFOBIP_REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        "Authorization": `App ${config.apiKey}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: method === "POST" ? JSON.stringify(payload || {}) : undefined,
      signal: controller.signal,
    });
  } catch (err: any) {
    clearTimeout(timeout);
    const isTimeout = err?.name === "AbortError";
    console.error("Infobip network/timeout error:", {
      correlationId,
      category,
      isTimeout,
    });
    throw new HttpsError(
      "unavailable",
      "Le service d'envoi SMS est temporairement indisponible. Veuillez réessayer dans quelques instants."
    );
  } finally {
    clearTimeout(timeout);
  }

  let data: any = null;
  try {
    const rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    console.error("Infobip malformed JSON response:", {
      correlationId,
      category,
      status: response.status,
    });
    throw new HttpsError(
      "unavailable",
      "Réponse invalide du fournisseur SMS. Veuillez réessayer plus tard."
    );
  }

  if (!response.ok) {
    const serviceEx = data?.requestError?.serviceException;
    const providerMessageId = String(serviceEx?.messageId || "");
    const providerText = String(serviceEx?.text || data?.pinError || "");

    console.error("Infobip API error:", {
      correlationId,
      category,
      status: response.status,
      providerMessageId: providerMessageId || "UNKNOWN",
    });

    if (response.status === 429) {
      throw new HttpsError(
        "resource-exhausted",
        "Trop de demandes de vérification SMS. Veuillez patienter quelques instants avant de réessayer."
      );
    }

    if (response.status === 400 || response.status === 404) {
      if (providerText.toLowerCase().includes("expired") || providerMessageId.includes("EXPIRED")) {
        throw new HttpsError(
          "deadline-exceeded",
          "Ce code de vérification a expiré. Veuillez demander un nouveau code."
        );
      }
      if (providerText.toLowerCase().includes("attempts")) {
        throw new HttpsError(
          "resource-exhausted",
          "Nombre maximal de tentatives atteint pour ce code. Veuillez demander un nouveau code."
        );
      }
      if (category === "2fa_send" || category === "2fa_resend") {
        throw new HttpsError(
          "invalid-argument",
          "Impossible d'envoyer le SMS vers ce numéro. Vérifiez l'indicatif et le numéro saisi."
        );
      }
      throw new HttpsError(
        "invalid-argument",
        "Code de vérification invalide ou expiré."
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new HttpsError(
        "failed-precondition",
        "Le service SMS est momentanément indisponible (configuration fournisseur)."
      );
    }

    throw new HttpsError(
      "unavailable",
      "Le service d'authentification par SMS est temporairement indisponible. Veuillez réessayer plus tard."
    );
  }

  return data as T;
}

/**
 * Vérifie si un numéro est présent dans `blocklist` au format canonique E.164 (ex: phone_24174432188)
 * ou au format historique sans indicatif (ex: phone_74432188).
 */
async function isPhoneBlocklisted(
  db: FirebaseFirestore.Firestore,
  e164: string,
  rawDigits: string
): Promise<boolean> {
  const canonicalDigits = normalizeBlocklistPhoneDigits(e164);
  const e164Digits = (e164 || "").replace(/\D/g, "");
  const cleanRaw = (rawDigits || "").replace(/\D/g, "");
  const refs = new Set<string>();
  if (canonicalDigits) refs.add(`phone_${canonicalDigits}`);
  if (e164Digits) refs.add(`phone_${e164Digits}`);
  if (cleanRaw) refs.add(`phone_${cleanRaw}`);
  if (canonicalDigits.startsWith("241") && canonicalDigits.length === 11) {
    refs.add(`phone_2410${canonicalDigits.slice(3)}`);
  }
  if (refs.size === 0) return false;
  const snaps = await Promise.all(
    Array.from(refs).map((docId) => db.collection("blocklist").doc(docId).get())
  );
  return snaps.some((s) => s.exists);
}

/**
 * Applique le contrôle de blocage administratif et la limitation de débit en base de données.
 * Retourne le timestamp `reservedAt` afin de permettre un remboursement transactionnel sûr en cas d'échec fournisseur.
 */
async function enforceRateLimitAndBlocklist(
  db: FirebaseFirestore.Firestore,
  country: SupportedCountry,
  rawDigits: string,
  e164: string
): Promise<number> {
  const cleanDigits = rawDigits.replace(/\D/g, "");
  if (await isPhoneBlocklisted(db, e164, cleanDigits)) {
    throw new HttpsError(
      "permission-denied",
      NEUTRAL_ACCOUNT_BLOCKED_MSG
    );
  }

  const rateLimitRef = db.collection("otp_rate_limits").doc(`${country}_${cleanDigits}`);
  const now = Date.now();
  const todayUtc = new Date(now).toISOString().split("T")[0];

  await db.runTransaction(async (tx) => {
    const rateSnap = await tx.get(rateLimitRef);
    const data = rateSnap.exists ? rateSnap.data() || {} : {};
    const lastSentAt = typeof data.lastSentAt === "number" ? data.lastSentAt : 0;
    let windowStart = typeof data.windowStart === "number" ? data.windowStart : 0;
    let attemptsCount = typeof data.attemptsCount === "number" ? data.attemptsCount : 0;
    const dailyDate = typeof data.dailyDate === "string" ? data.dailyDate : "";
    const dailyCount = dailyDate === todayUtc && typeof data.dailyCount === "number" ? data.dailyCount : 0;

    if (now - windowStart > RATE_WINDOW_MS || windowStart === 0) {
      windowStart = now;
      attemptsCount = 0;
    }

    if (now - lastSentAt < RESEND_COOLDOWN_MS) {
      throw new HttpsError(
        "resource-exhausted",
        "Veuillez réessayer plus tard."
      );
    }

    if (attemptsCount >= MAX_SENDS_PER_WINDOW) {
      throw new HttpsError(
        "resource-exhausted",
        "Veuillez réessayer plus tard."
      );
    }

    if (dailyCount >= MAX_SENDS_PER_DAY) {
      throw new HttpsError(
        "resource-exhausted",
        "Veuillez réessayer plus tard."
      );
    }

    tx.set(
      rateLimitRef,
      {
        lastSentAt: now,
        windowStart,
        attemptsCount: attemptsCount + 1,
        dailyDate: todayUtc,
        dailyCount: dailyCount + 1,
        channel: "sms",
        country,
        expireAt: new Date(now + 24 * 3600 * 1000),
      },
      {merge: true}
    );
  });

  return now;
}

/**
 * Rembourse transactionnellement un créneau OTP en cas d'échec fournisseur / MESSAGE_NOT_SENT.
 * Ne passe jamais les compteurs sous zéro et ne réinitialise `lastSentAt` que s'il correspond au créneau remboursé.
 */
export async function refundOtpRateLimit(
  db: FirebaseFirestore.Firestore,
  country: SupportedCountry,
  rawDigits: string,
  reservedAtMs: number
): Promise<void> {
  const cleanDigits = rawDigits.replace(/\D/g, "");
  if (!cleanDigits) return;
  const rateLimitRef = db.collection("otp_rate_limits").doc(`${country}_${cleanDigits}`);
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateLimitRef);
      if (!snap.exists) return;
      const data = snap.data() || {};
      const nextAttempts = Math.max(0, Number(data.attemptsCount || 0) - 1);
      const nextDaily = Math.max(0, Number(data.dailyCount || 0) - 1);
      const updatePayload: Record<string, unknown> = {
        attemptsCount: nextAttempts,
        dailyCount: nextDaily,
      };
      if (Number(data.lastSentAt || 0) === reservedAtMs) {
        updatePayload.lastSentAt = 0;
      }
      tx.update(rateLimitRef, updatePayload);
    });
  } catch (err) {
    console.warn("refundOtpRateLimit non bloquant:", err);
  }
}

async function incrementScalabilitySmsCounter(db: FirebaseFirestore.Firestore): Promise<void> {
  try {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Libreville",
    }).format(new Date());
    const metricRef = db.doc("system_counters/scalability_metrics");
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(metricRef);
      const data = snap.data() || {};
      const isNewDay = data.todayDate !== today;
      tx.set(
        metricRef,
        {
          todayDate: today,
          smsSentToday: isNewDay ? 1 : FieldValue.increment(1),
          smsSentAllTime: FieldValue.increment(1),
          lastSmsSentAt: new Date().toISOString(),
        },
        {merge: true}
      );
    });
  } catch (metricErr) {
    console.warn("Échec incrément compteur scalabilité (non bloquant):", metricErr);
  }
}

/**
 * Construit le chemin et le corps de requête officiels pour `POST /2fa/2/pin`.
 */
export function buildInfobipSendPinRequest(
  cfg: Pick<InfobipConfigData, "applicationId" | "messageId" | "senderId" | "ncNeeded">,
  e164: string
): {path: string; body: Record<string, unknown>} {
  const body: Record<string, unknown> = {
    applicationId: cfg.applicationId,
    messageId: cfg.messageId,
    to: e164.replace(/^\+/, ""),
  };
  if (cfg.senderId && cfg.senderId.trim().length > 0) {
    body.from = cfg.senderId.trim();
  }
  const ncFlag = cfg.ncNeeded ? "true" : "false";
  return {
    path: `/2fa/2/pin?ncNeeded=${ncFlag}`,
    body,
  };
}

function buildNotSentDiagnosticMessage(
  country: SupportedCountry,
  ncStatus?: string | null
): string {
  const ncInfo = ncStatus ? ` (ncStatus: ${ncStatus})` : "";
  if (country === "IN") {
    return `Infobip a refusé l'envoi du SMS (MESSAGE_NOT_SENT${ncInfo}). Pour l'Inde (+91), l'enregistrement DLT (Principal Entity ID, Content Template ID et Sender ID approuvé) et un compte hors restriction d'essai sont obligatoires. Testez également sur un numéro Gabon (+241) vérifié.`;
  }
  return `Infobip a renvoyé MESSAGE_NOT_SENT${ncInfo} : le SMS n'a pas été expédié. Causes fréquentes : compte en mode essai vers un numéro non pré-vérifié dans Infobip, Sender ID requis/non approuvé, ou solde/route SMS non activé pour ce pays.`;
}

/**
 * ----------------------------------------------------------------------------------
 * FONCTIONS D'ADMINISTRATION POUR LE SUPER ADMIN (Cockpit Back-Office)
 * ----------------------------------------------------------------------------------
 */

export const getInfobipAdminConfig = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    await assertSuperAdmin(request);
    const cfg = await getInfobipConfig();
    const effectivePinLength = await resolveInfobipTemplatePinLength(cfg);

    const maskedApiKey = cfg.apiKey
      ? cfg.apiKey.length > 8
        ? `${cfg.apiKey.slice(0, 4)}••••••••••••${cfg.apiKey.slice(-4)}`
        : "••••"
      : "";

    return {
      baseUrl: cfg.baseUrl,
      maskedApiKey,
      hasApiKey: Boolean(cfg.apiKey),
      applicationId: cfg.applicationId,
      messageId: cfg.messageId,
      senderId: cfg.senderId || "",
      ncNeeded: cfg.ncNeeded,
      pinLength: effectivePinLength,
      isLive: cfg.isLive,
      updatedAt: cfg.updatedAt || null,
      updatedBy: cfg.updatedBy || null,
      version: cfg.version || 1,
    };
  }
);

export const saveInfobipAdminConfig = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    const uid = await assertSuperAdmin(request);

    const authTime = Number(request.auth?.token?.auth_time || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!authTime || nowSec - authTime > 600) {
      throw new HttpsError("failed-precondition", "reauth-required");
    }

    const data = (request.data || {}) as {
      baseUrl?: string;
      apiKey?: string;
      applicationId?: string;
      messageId?: string;
      senderId?: string;
      ncNeeded?: boolean;
      pinLength?: number;
      isLive?: boolean;
    };

    const currentCfg = await getInfobipConfig();
    const db = getFirestore();

    const updates: Record<string, unknown> = {
      isLive: data.isLive !== undefined ? Boolean(data.isLive) : currentCfg.isLive,
      ncNeeded: data.ncNeeded !== undefined ? Boolean(data.ncNeeded) : currentCfg.ncNeeded,
      pinLength: data.pinLength !== undefined ? normalizePinLength(data.pinLength, currentCfg.pinLength) : currentCfg.pinLength,
      updatedAt: new Date().toISOString(),
      updatedBy: uid,
      version: (currentCfg.version || 1) + 1,
    };

    if (data.senderId !== undefined) {
      updates.senderId = data.senderId.trim();
    }

    if (data.baseUrl !== undefined && data.baseUrl.trim().length > 0) {
      const normalized = normalizeInfobipBaseUrl(data.baseUrl);
      if (!normalized) {
        throw new HttpsError(
          "invalid-argument",
          "La Base URL Infobip doit être une URL HTTPS valide (ex: https://xxxx.api.infobip.com)."
        );
      }
      updates.baseUrl = normalized;
    }

    if (data.apiKey && data.apiKey.trim().length > 0 && !data.apiKey.includes("••")) {
      const trimmedKey = data.apiKey.trim();
      if (trimmedKey.length < 16) {
        throw new HttpsError(
          "invalid-argument",
          "La clé API Infobip semble trop courte (minimum 16 caractères)."
        );
      }
      updates.apiKey = trimmedKey;
    }

    if (data.applicationId !== undefined && data.applicationId.trim().length > 0) {
      updates.applicationId = data.applicationId.trim();
    }

    if (data.messageId !== undefined && data.messageId.trim().length > 0) {
      updates.messageId = data.messageId.trim();
    }

    await db.collection("private_config").doc("infobip").set(updates, {merge: true});
    invalidateInfobipConfigCache();

    let remotePinSyncMessage = "";
    if (data.pinLength !== undefined) {
      const targetPinLen = normalizePinLength(data.pinLength, currentCfg.pinLength);
      const effectiveCfg: InfobipConfigData = {
        ...currentCfg,
        baseUrl: (updates.baseUrl as string) || currentCfg.baseUrl,
        apiKey: (updates.apiKey as string) || currentCfg.apiKey,
        applicationId: (updates.applicationId as string) || currentCfg.applicationId,
        messageId: (updates.messageId as string) || currentCfg.messageId,
        senderId: (updates.senderId as string) || currentCfg.senderId,
        pinLength: targetPinLen,
      };
      const syncRes = await updateInfobipTemplatePinLength(effectiveCfg, targetPinLen);
      invalidateInfobipConfigCache();
      remotePinSyncMessage = syncRes.updated
        ? ` Modèle SMS Infobip synchronisé sur ${targetPinLen} chiffres.`
        : ` (Attention : le modèle distant Infobip n'a pas pu être mis à jour${syncRes.reason ? ` — ${syncRes.reason}` : ""} ; la longueur réelle du modèle sera utilisée automatiquement.)`;
    }

    await db.collection("gateway_audit").add({
      at: new Date().toISOString(),
      by: uid,
      service: "INFOBIP_2FA",
      action: "UPDATE_CONFIG",
      hasBaseUrl: Boolean(updates.baseUrl || currentCfg.baseUrl),
      hasApiKey: Boolean(updates.apiKey || currentCfg.apiKey),
      hasApplicationId: Boolean(updates.applicationId || currentCfg.applicationId),
      hasMessageId: Boolean(updates.messageId || currentCfg.messageId),
      isLive: updates.isLive,
    });

    await safeWriteActivityLog(db, {
      action: "INFOBIP_CONFIG_UPDATED",
      category: "SYSTEM",
      source: "ADMIN_PANEL",
      severity: "CRITICAL",
      sensitive: true,
      summary: `Configuration SMS OTP Infobip mise à jour (isLive=${String(updates.isLive)})`,
      actorId: uid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "CONFIG",
      targetId: "infobip",
      targetLabel: "Infobip SMS 2FA",
      metadata: {
        isLive: updates.isLive,
        hasBaseUrl: Boolean(updates.baseUrl || currentCfg.baseUrl),
        hasApiKey: Boolean(updates.apiKey || currentCfg.apiKey),
        hasApplicationId: Boolean(updates.applicationId || currentCfg.applicationId),
        hasMessageId: Boolean(updates.messageId || currentCfg.messageId),
      },
    });

    return {
      success: true,
      message: `Configuration Infobip 2FA enregistrée avec succès.${remotePinSyncMessage}`,
    };
  }
);

/**
 * Permet au Super Admin de créer automatiquement l'application 2FA et le modèle SMS sur Infobip
 * (POST /2fa/2/applications puis POST /2fa/2/applications/{appId}/messages) si non encore créés.
 */
export const setupInfobip2faResources = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    const uid = await assertSuperAdmin(request);

    const authTime = Number(request.auth?.token?.auth_time || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!authTime || nowSec - authTime > 600) {
      throw new HttpsError("failed-precondition", "reauth-required");
    }

    const {pinLength = 6, appName = "BizBooster Gabon 2FA"} = (request.data || {}) as {
      pinLength?: number;
      appName?: string;
    };

    const resolvedPinLength = normalizePinLength(pinLength, 6);
    const cfg = await getInfobipConfig();
    if (!cfg.baseUrl || !cfg.apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Enregistrez d'abord la Base URL et la clé API Infobip avant de créer l'application 2FA."
      );
    }

    const appRes = await callInfobipApi<{applicationId?: string}>(
      "/2fa/2/applications",
      {
        name: String(appName).slice(0, 60) || "BizBooster Gabon 2FA",
        enabled: true,
        configuration: {
          pinAttempts: 5,
          allowMultiplePinVerifications: false,
          pinTimeToLive: "10m",
          verifyPinLimit: "3/5s",
          sendPinPerPhoneNumberLimit: "10/1d",
        },
      },
      cfg,
      "2fa_setup"
    );

    const applicationId = String(appRes?.applicationId || "").trim();
    if (!applicationId) {
      throw new HttpsError(
        "unavailable",
        "Infobip n'a pas renvoyé d'applicationId lors de la création de l'application 2FA."
      );
    }

    const msgRes = await callInfobipApi<{messageId?: string}>(
      `/2fa/2/applications/${encodeURIComponent(applicationId)}/messages`,
      {
        messageText: "Votre code de verification BIZBOOSTER est {{pin}}. Valable 10 minutes.",
        pinLength: resolvedPinLength,
        pinType: "NUMERIC",
      },
      cfg,
      "2fa_setup"
    );

    const messageId = String(msgRes?.messageId || "").trim();
    if (!messageId) {
      throw new HttpsError(
        "unavailable",
        "Infobip n'a pas renvoyé de messageId lors de la création du modèle SMS."
      );
    }

    const db = getFirestore();
    await db.collection("private_config").doc("infobip").set(
      {
        applicationId,
        messageId,
        pinLength: resolvedPinLength,
        updatedAt: new Date().toISOString(),
        updatedBy: uid,
        version: (cfg.version || 1) + 1,
      },
      {merge: true}
    );
    invalidateInfobipConfigCache();

    await db.collection("gateway_audit").add({
      at: new Date().toISOString(),
      by: uid,
      service: "INFOBIP_2FA",
      action: "CREATE_2FA_RESOURCES",
      hasApplicationId: true,
      hasMessageId: true,
      pinLength: resolvedPinLength,
    });

    await safeWriteActivityLog(db, {
      action: "INFOBIP_2FA_RESOURCES_CREATED",
      category: "SYSTEM",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: true,
      summary: `Application 2FA et modèle SMS Infobip créés (code à ${resolvedPinLength} chiffres)`,
      actorId: uid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "CONFIG",
      targetId: "infobip_2fa",
      targetLabel: "Infobip 2FA",
      metadata: {pinLength: resolvedPinLength},
    });

    return {
      success: true,
      applicationId,
      messageId,
      pinLength: resolvedPinLength,
      message: "Application 2FA et modèle SMS Infobip créés et enregistrés avec succès.",
    };
  }
);

/**
 * Permet au Super Admin de tester l'envoi d'un OTP SMS Infobip (Airtel Gabon, Moov Africa Gabon, etc.).
 */
export const testInfobipOtpSend = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    const adminUid = await assertSuperAdmin(request);

    const {testPhone, country = "GA"} = (request.data || {}) as {
      testPhone?: string;
      country?: string;
    };

    if (!testPhone) {
      throw new HttpsError("invalid-argument", "Numéro de test requis.");
    }

    const dbRate = getFirestore();
    const rateRef = dbRate.collection("sms_rate_limits").doc(`admtest_${adminUid}`);
    const nowRateMs = Date.now();
    await dbRate.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      const rData = snap.data() || {};
      const winStart = Number(rData.windowStart || 0);
      const inWin = nowRateMs - winStart < 10 * 60 * 1000;
      const count = inWin ? Number(rData.count || 0) : 0;
      if (count >= 5) {
        throw new HttpsError(
          "resource-exhausted",
          "Limite de 5 SMS de test par 10 minutes atteinte."
        );
      }
      tx.set(rateRef, {
        windowStart: inWin ? winStart : nowRateMs,
        count: count + 1,
        updatedAt: new Date(nowRateMs).toISOString(),
        expireAt: new Date(nowRateMs + 24 * 3600 * 1000),
      });
    });

    const targetCountryCode = (country || "GA").toUpperCase() as SupportedCountry;
    if (!SUPPORTED_COUNTRIES[targetCountryCode]) {
      throw new HttpsError(
        "invalid-argument",
        `Le pays sélectionné (${country}) n'est pas pris en charge.`
      );
    }

    const {e164, isValid, operator, country: resolvedCountry} = normalizePhoneForInfobip(
      testPhone,
      targetCountryCode
    );
    if (!isValid) {
      const info = SUPPORTED_COUNTRIES[resolvedCountry] || SUPPORTED_COUNTRIES.GA;
      throw new HttpsError(
        "invalid-argument",
        `Numéro ${info.name} invalide (${info.digitsLength} chiffres requis pour ${info.dialCode}).`
      );
    }

    const cfg = await getInfobipConfig();
    if (!cfg.applicationId || !cfg.messageId) {
      throw new HttpsError(
        "failed-precondition",
        "applicationId et messageId Infobip sont requis avant de lancer un test SMS."
      );
    }

    const sendReq = buildInfobipSendPinRequest(cfg, e164);
    const result = await callInfobipApi<{pinId?: string; smsStatus?: string; ncStatus?: string}>(
      sendReq.path,
      sendReq.body,
      cfg,
      "2fa_send"
    );

    const maskedTo = maskPhoneNumber(e164);
    const smsStatus = String(result?.smsStatus || "").trim() || "UNKNOWN";
    const ncStatus = result?.ncStatus ? String(result.ncStatus).trim() : null;

    await safeWriteActivityLog(dbRate, {
      action: "INFOBIP_TEST_SMS_SENT",
      category: "SYSTEM",
      source: "ADMIN_PANEL",
      severity: "INFO",
      sensitive: true,
      summary: `Test SMS Infobip vers ${maskedTo} (${smsStatus})`,
      actorId: adminUid,
      actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
      actorRole: "SUPER_ADMIN",
      targetType: "CONFIG",
      targetId: "infobip",
      targetLabel: "Infobip SMS Test",
      metadata: {
        maskedTo,
        country: resolvedCountry,
        operator: operator || resolvedCountry,
        smsStatus,
        ncStatus,
      },
    });

    if (!result?.pinId || smsStatus === "MESSAGE_NOT_SENT") {
      console.warn("Infobip test OTP non envoyé:", {
        country: resolvedCountry,
        operator: operator || resolvedCountry,
        smsStatus,
        ncStatus,
      });
      return {
        success: false,
        maskedTo,
        country: resolvedCountry,
        operator: operator || resolvedCountry,
        channel: "sms" as const,
        status: smsStatus,
        ncStatus,
        message: buildNotSentDiagnosticMessage(resolvedCountry, ncStatus),
      };
    }

    return {
      success: true,
      maskedTo,
      country: resolvedCountry,
      operator: operator || resolvedCountry,
      channel: "sms" as const,
      status: smsStatus,
      ncStatus,
      message: `SMS de test envoyé via Infobip vers ${maskedTo} (${resolvedCountry} · ${operator || resolvedCountry}).`,
    };
  }
);

/**
 * ----------------------------------------------------------------------------------
 * FONCTIONS PUBLIQUES D'AUTHENTIFICATION UTILISATEUR (SMS uniquement via Infobip 2FA)
 * ----------------------------------------------------------------------------------
 */

export const sendInfobipOtp = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    const db = getFirestore();
    await verifyDynamicAppCheckIfEnabled(request, db);

    const {phoneNumber, country = "GA", mode = "REGISTER", channel} = (request.data || {}) as {
      phoneNumber?: string;
      country?: string;
      mode?: "REGISTER" | "FORGOT_PASSWORD";
      channel?: string;
    };

    if (channel && String(channel).toLowerCase() !== "sms") {
      throw new HttpsError(
        "invalid-argument",
        "Seule l'authentification par SMS est prise en charge."
      );
    }

    const targetCountryCode = (country || "GA").toUpperCase() as SupportedCountry;
    if (!SUPPORTED_COUNTRIES[targetCountryCode]) {
      throw new HttpsError(
        "invalid-argument",
        `Le pays sélectionné (${country}) n'est pas pris en charge.`
      );
    }

    if (!phoneNumber) {
      throw new HttpsError("invalid-argument", "Numéro de téléphone requis.");
    }

    const {e164, rawDigits, operator, isValid, country: resolvedCountry} = normalizePhoneForInfobip(
      phoneNumber,
      targetCountryCode
    );
    const countryInfo = SUPPORTED_COUNTRIES[resolvedCountry];

    if (!isValid) {
      throw new HttpsError(
        "invalid-argument",
        `Numéro ${countryInfo.name} invalide. ${countryInfo.digitsLength} chiffres attendus pour ${countryInfo.dialCode}.`
      );
    }

    const secCfg = await getPublicSecurityConfig(db);
    const allowedCountries = sanitizeAllowedAuthCountries(secCfg.allowedAuthCountries);
    if (!allowedCountries.includes(resolvedCountry)) {
      throw new HttpsError(
        "failed-precondition",
        `L'authentification par SMS pour ${countryInfo.name} (${countryInfo.dialCode}) n'est pas activée actuellement.`
      );
    }

    const cfg = await getInfobipConfig();
    if (cfg.isLive === false) {
      throw new HttpsError(
        "unavailable",
        "Le service d'authentification par SMS est temporairement suspendu."
      );
    }

    if (!cfg.baseUrl || !cfg.apiKey || !cfg.applicationId || !cfg.messageId) {
      throw new HttpsError(
        "failed-precondition",
        "Le service SMS Infobip n'est pas encore configuré par l'administrateur."
      );
    }

    // Limite par IP en amont (le plafond global SMS n'est incrémenté qu'après validation métier)
    await enforceIpAndGlobalRateLimit({
      db,
      bucket: "infobip_send",
      rawIp: extractClientIp(request.rawRequest),
      windowMs: RATE_WINDOW_MS,
      maxPerIp: 15,
      maxGlobal: MAX_GLOBAL_SMS_PER_WINDOW,
      errorMessage: "Veuillez réessayer plus tard.",
      skipGlobal: true,
    });

    // Pré-contrôle du compte AVANT d'envoyer et facturer un SMS Infobip
    const resolvedMode = mode === "FORGOT_PASSWORD" ? "FORGOT_PASSWORD" : "REGISTER";
    const sendLookup = await lookupAccountForVerifiedPhone(
      db,
      getAuth(),
      e164,
      rawDigits,
      resolvedCountry
    );
    if (sendLookup.isBanned) {
      throw new HttpsError(
        "permission-denied",
        NEUTRAL_ACCOUNT_BLOCKED_MSG
      );
    }
    if (resolvedMode === "REGISTER") {
      if (sendLookup.hasFirestoreProfile || sendLookup.isPrivilegedAdmin) {
        throw new HttpsError(
          "already-exists",
          "Ce numéro possède déjà un compte BizBooster. Veuillez vous connecter avec votre mot de passe."
        );
      }
    } else if (resolvedMode === "FORGOT_PASSWORD") {
      if (!sendLookup.hasFirestoreProfile || !sendLookup.targetUid) {
        throw new HttpsError(
          "not-found",
          "Aucun compte associé à ce numéro de téléphone. Veuillez créer un compte."
        );
      }
      if (sendLookup.isPrivilegedAdmin) {
        throw new HttpsError(
          "permission-denied",
          NEUTRAL_ACCOUNT_BLOCKED_MSG
        );
      }
    }

    // Blocklist + rate-limit par numéro + plafond global uniquement pour un vrai envoi SMS
    const reservedAtMs = await enforceRateLimitAndBlocklist(db, resolvedCountry, rawDigits, e164);
    try {
      await enforceIpAndGlobalRateLimit({
        db,
        bucket: "infobip_send",
        rawIp: extractClientIp(request.rawRequest),
        windowMs: RATE_WINDOW_MS,
        maxPerIp: 15,
        maxGlobal: MAX_GLOBAL_SMS_PER_WINDOW,
        errorMessage: "Veuillez réessayer plus tard.",
        skipIp: true,
      });
    } catch (globalErr) {
      await refundOtpRateLimit(db, resolvedCountry, rawDigits, reservedAtMs);
      throw globalErr;
    }

    const sendReq = buildInfobipSendPinRequest(cfg, e164);
    let infobipRes: {
      pinId?: string;
      smsStatus?: string;
      ncStatus?: string;
    };
    try {
      infobipRes = await callInfobipApi<{
        pinId?: string;
        smsStatus?: string;
        ncStatus?: string;
      }>(
        sendReq.path,
        sendReq.body,
        cfg,
        "2fa_send"
      );
    } catch (sendErr: unknown) {
      if ((sendErr as {code?: string})?.code === "unavailable") {
        await refundOtpRateLimit(db, resolvedCountry, rawDigits, reservedAtMs);
      }
      throw sendErr;
    }

    const providerPinId = String(infobipRes?.pinId || "").trim();
    const smsStatus = String(infobipRes?.smsStatus || "").trim();
    const ncStatus = infobipRes?.ncStatus ? String(infobipRes.ncStatus).trim() : null;

    if (!providerPinId || smsStatus === "MESSAGE_NOT_SENT") {
      await refundOtpRateLimit(db, resolvedCountry, rawDigits, reservedAtMs);
      console.error("Infobip 2FA send aborted (MESSAGE_NOT_SENT):", {
        country: resolvedCountry,
        operator: operator || resolvedCountry,
        smsStatus: smsStatus || "MISSING",
        ncStatus,
      });
      throw new HttpsError(
        "unavailable",
        "Le SMS de vérification n'a pas pu être expédié vers ce numéro pour le moment. Vérifiez l'indicatif ou réessayez plus tard."
      );
    }

    const now = Date.now();
    const challengeId = randomBytes(24).toString("base64url");
    const effectivePinLength = await resolveInfobipTemplatePinLength(cfg);

    await db.collection("phone_otp_challenges").doc(challengeId).set({
      id: challengeId,
      mode: resolvedMode,
      country: resolvedCountry,
      phoneE164: e164,
      rawDigits,
      operator: operator || resolvedCountry,
      provider: "infobip",
      providerPinId,
      pinLength: effectivePinLength,
      status: "pending",
      createdAt: now,
      expiresAt: now + CHALLENGE_TTL_MS,
      verifiedAt: null,
      attempts: 0,
      resendCount: 0,
      lastSentAt: now,
      expireAt: new Date(now + 24 * 3600 * 1000),
    });

    await incrementScalabilitySmsCounter(db);

    return {
      success: true,
      challengeId,
      channel: "sms" as const,
      status: infobipRes?.smsStatus || "sent",
      country: resolvedCountry,
      operator: operator || resolvedCountry,
      maskedPhone: maskPhoneNumber(e164),
      pinLength: effectivePinLength,
      cooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
    };
  }
);

export const resendInfobipOtp = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    const db = getFirestore();
    await verifyDynamicAppCheckIfEnabled(request, db);

    const {challengeId} = (request.data || {}) as {challengeId?: string};
    const cleanChallengeId = (challengeId || "").trim();
    if (!cleanChallengeId || cleanChallengeId.length < 16) {
      throw new HttpsError("invalid-argument", "Identifiant de vérification invalide.");
    }

    const cfg = await getInfobipConfig();
    if (cfg.isLive === false) {
      throw new HttpsError(
        "unavailable",
        "Le service d'authentification par SMS est temporairement suspendu."
      );
    }

    const challengeRef = db.collection("phone_otp_challenges").doc(cleanChallengeId);
    const now = Date.now();

    // Réservation atomique du renvoi (empêche le dépassement concurrent de MAX_RESENDS_PER_CHALLENGE)
    const challenge = await db.runTransaction(async (tx) => {
      const snap = await tx.get(challengeRef);
      if (!snap.exists) {
        throw new HttpsError(
          "not-found",
          "Session de vérification introuvable. Veuillez redemander un code."
        );
      }

      const data = snap.data() || {};
      if (data.status !== "pending") {
        throw new HttpsError(
          "failed-precondition",
          "Ce défi de vérification n'est plus actif. Veuillez recommencer."
        );
      }

      if (typeof data.expiresAt === "number" && now > data.expiresAt) {
        tx.update(challengeRef, {status: "expired"});
        throw new HttpsError(
          "deadline-exceeded",
          "Ce code de vérification a expiré. Veuillez saisir à nouveau votre numéro."
        );
      }

      if (Number(data.resendCount || 0) >= MAX_RESENDS_PER_CHALLENGE) {
        throw new HttpsError(
          "resource-exhausted",
          "Veuillez réessayer plus tard."
        );
      }

      tx.update(challengeRef, {resendCount: FieldValue.increment(1)});
      return data;
    });

    const country = (challenge.country || "GA") as SupportedCountry;
    const rawDigits = String(challenge.rawDigits || "");
    const challengeE164 = String(challenge.phoneE164 || "");
    const challengeMode = challenge.mode === "FORGOT_PASSWORD" ? "FORGOT_PASSWORD" : "REGISTER";
    let reservedAtMs = 0;
    try {
      const secCfg = await getPublicSecurityConfig(db);
      const allowedCountries = sanitizeAllowedAuthCountries(secCfg.allowedAuthCountries);
      if (!allowedCountries.includes(country)) {
        const info = SUPPORTED_COUNTRIES[country] || SUPPORTED_COUNTRIES.GA;
        throw new HttpsError(
          "failed-precondition",
          `L'authentification par SMS pour ${info.name} (${info.dialCode}) n'est pas activée actuellement.`
        );
      }

      await enforceIpAndGlobalRateLimit({
        db,
        bucket: "infobip_resend",
        rawIp: extractClientIp(request.rawRequest),
        windowMs: RATE_WINDOW_MS,
        maxPerIp: 20,
        maxGlobal: MAX_GLOBAL_SMS_PER_WINDOW,
        errorMessage: "Veuillez réessayer plus tard.",
        skipGlobal: true,
      });

      const resendLookup = await lookupAccountForVerifiedPhone(
        db,
        getAuth(),
        challengeE164,
        rawDigits,
        country
      );
      if (resendLookup.isBanned) {
        throw new HttpsError("permission-denied", NEUTRAL_ACCOUNT_BLOCKED_MSG);
      }
      if (challengeMode === "REGISTER" && (resendLookup.hasFirestoreProfile || resendLookup.isPrivilegedAdmin)) {
        throw new HttpsError(
          "already-exists",
          "Ce numéro possède déjà un compte BizBooster. Veuillez vous connecter avec votre mot de passe."
        );
      }
      if (challengeMode === "FORGOT_PASSWORD" && resendLookup.isPrivilegedAdmin) {
        throw new HttpsError("permission-denied", NEUTRAL_ACCOUNT_BLOCKED_MSG);
      }

      reservedAtMs = await enforceRateLimitAndBlocklist(db, country, rawDigits, challengeE164);
      await enforceIpAndGlobalRateLimit({
        db,
        bucket: "infobip_resend",
        rawIp: extractClientIp(request.rawRequest),
        windowMs: RATE_WINDOW_MS,
        maxPerIp: 20,
        maxGlobal: MAX_GLOBAL_SMS_PER_WINDOW,
        errorMessage: "Veuillez réessayer plus tard.",
        skipIp: true,
      });
    } catch (preErr) {
      if (reservedAtMs > 0) {
        await refundOtpRateLimit(db, country, rawDigits, reservedAtMs);
      }
      await challengeRef.update({resendCount: FieldValue.increment(-1)}).catch(() => undefined);
      throw preErr;
    }

    const providerPinId = String(challenge.providerPinId || "").trim();
    if (!providerPinId) {
      await refundOtpRateLimit(db, country, rawDigits, reservedAtMs);
      await challengeRef.update({resendCount: FieldValue.increment(-1)}).catch(() => undefined);
      throw new HttpsError("failed-precondition", "Référence fournisseur manquante.");
    }

    let resendRes: {pinId?: string; smsStatus?: string; ncStatus?: string};
    try {
      resendRes = await callInfobipApi<{pinId?: string; smsStatus?: string; ncStatus?: string}>(
        `/2fa/2/pin/${encodeURIComponent(providerPinId)}/resend`,
        {},
        cfg,
        "2fa_resend"
      );
    } catch (infobipErr) {
      if ((infobipErr as {code?: string})?.code === "unavailable") {
        await refundOtpRateLimit(db, country, rawDigits, reservedAtMs);
      }
      await challengeRef.update({resendCount: FieldValue.increment(-1)}).catch(() => undefined);
      throw infobipErr;
    }

    if (String(resendRes?.smsStatus || "").trim() === "MESSAGE_NOT_SENT") {
      await refundOtpRateLimit(db, country, rawDigits, reservedAtMs);
      await challengeRef.update({resendCount: FieldValue.increment(-1)}).catch(() => undefined);
      console.error("Infobip 2FA resend aborted (MESSAGE_NOT_SENT):", {
        country,
        smsStatus: resendRes?.smsStatus,
        ncStatus: resendRes?.ncStatus || null,
      });
      throw new HttpsError(
        "unavailable",
        "Le renvoi du SMS de vérification a échoué temporairement. Veuillez réessayer plus tard."
      );
    }

    const updatedPinId = String(resendRes?.pinId || providerPinId).trim();
    const effectivePinLength = await resolveInfobipTemplatePinLength(cfg);
    // REL-03 : Conserver le compteur cumulé `attempts` (critique lorsque pinLength === 4)
    await challengeRef.update({
      providerPinId: updatedPinId,
      pinLength: effectivePinLength,
      lastSentAt: now,
      expiresAt: now + CHALLENGE_TTL_MS,
    });

    await incrementScalabilitySmsCounter(db);

    return {
      success: true,
      challengeId: cleanChallengeId,
      channel: "sms" as const,
      status: resendRes?.smsStatus || "sent",
      pinLength: effectivePinLength,
      cooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
    };
  }
);

async function lookupAccountForVerifiedPhone(
  db: FirebaseFirestore.Firestore,
  authAdmin: ReturnType<typeof getAuth>,
  e164: string,
  rawDigits: string,
  resolvedCountry: SupportedCountry
): Promise<{
  syntheticEmail: string;
  existingAuthUser: any;
  existingDocSnap: FirebaseFirestore.DocumentSnapshot | null;
  hasFirestoreProfile: boolean;
  existingDocUid: string | null;
  targetUid: string | null;
  isPrivilegedAdmin: boolean;
  isBanned: boolean;
}> {
  const syntheticEmail = toSyntheticEmailBackend(rawDigits, resolvedCountry);
  let existingAuthUser: any = null;
  try {
    existingAuthUser = await authAdmin.getUserByEmail(syntheticEmail);
  } catch (e: any) {
    if (e.code !== "auth/user-not-found") {
      console.warn("Erreur recherche getUserByEmail:", e);
    }
  }

  const phoneCandidates = [e164, e164.replace(/^\+/, ""), rawDigits, `0${rawDigits}`];
  if (resolvedCountry === "GA") {
    phoneCandidates.push(`+2410${rawDigits}`, `2410${rawDigits}`);
  }

  // SEC-01 : Prioriser phoneNumber (champ autoritatif vérifié par règles) avant contactPhone
  const [userDocByPhoneNumber, userDocByContactPhone] = await Promise.all([
    db.collection("users").where("phoneNumber", "in", phoneCandidates).limit(1).get(),
    db.collection("users").where("contactPhone", "in", phoneCandidates).limit(1).get(),
  ]);

  let existingDocSnap: FirebaseFirestore.DocumentSnapshot | null = !userDocByPhoneNumber.empty
    ? userDocByPhoneNumber.docs[0]
    : !userDocByContactPhone.empty
      ? userDocByContactPhone.docs[0]
      : null;

  if (!existingDocSnap && existingAuthUser) {
    const byAuthUid = await db.collection("users").doc(existingAuthUser.uid).get();
    if (byAuthUid.exists) {
      existingDocSnap = byAuthUid;
    }
  }

  const hasFirestoreProfile = Boolean(existingDocSnap && existingDocSnap.exists);
  const existingDocUid = existingDocSnap ? existingDocSnap.id : null;
  const targetUid = existingDocUid || existingAuthUser?.uid || null;

  let targetAuthUser = existingAuthUser;
  if (!targetAuthUser && targetUid) {
    try {
      targetAuthUser = await authAdmin.getUser(targetUid);
    } catch (err) {
      console.warn("Recherche compte Auth secondaire non bloquante:", err);
    }
  }

  const targetUserData = existingDocSnap?.exists ? existingDocSnap.data() || {} : {};
  const roleInDoc = String(targetUserData.role || "").toUpperCase().replace(/[\s_-]+/g, "");
  const roleInClaim = String(targetAuthUser?.customClaims?.role || "").toUpperCase().replace(/[\s_-]+/g, "");
  const isPrivilegedAdmin =
    roleInDoc === "ADMIN" ||
    roleInDoc === "SUPERADMIN" ||
    roleInClaim === "ADMIN" ||
    roleInClaim === "SUPERADMIN" ||
    targetUserData.isSuperAdmin === true ||
    targetAuthUser?.customClaims?.isSuperAdmin === true;

  const isBanned = targetUserData.isBanned === true || targetAuthUser?.disabled === true;

  return {
    syntheticEmail,
    existingAuthUser: targetAuthUser || existingAuthUser,
    existingDocSnap,
    hasFirestoreProfile,
    existingDocUid,
    targetUid,
    isPrivilegedAdmin,
    isBanned,
  };
}

export const verifyInfobipOtp = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
    const db = getFirestore();
    await verifyDynamicAppCheckIfEnabled(request, db);

    const {challengeId, code, mode} = (request.data || {}) as {
      challengeId?: string;
      code?: string;
      mode?: "REGISTER" | "FORGOT_PASSWORD";
    };

    const cleanChallengeId = (challengeId || "").trim();
    if (!cleanChallengeId || cleanChallengeId.length < 16) {
      throw new HttpsError("invalid-argument", "Session de vérification invalide.");
    }

    const cleanCode = (code || "").replace(/\D/g, "");
    if (cleanCode.length < 4 || cleanCode.length > 8) {
      throw new HttpsError("invalid-argument", "Format du code de validation invalide.");
    }

    const cfg = await getInfobipConfig();
    if (cfg.isLive === false) {
      throw new HttpsError(
        "unavailable",
        "Le service d'authentification par SMS est temporairement suspendu."
      );
    }

    // SEC-03 : Protection par IP uniquement sur /verify (pas de plafond global bloquant toute la plateforme)
    await enforceIpAndGlobalRateLimit({
      db,
      bucket: "infobip_verify",
      rawIp: extractClientIp(request.rawRequest),
      windowMs: RATE_WINDOW_MS,
      maxPerIp: 25,
      maxGlobal: MAX_GLOBAL_SMS_PER_WINDOW,
      errorMessage: "Trop de tentatives de vérification depuis votre connexion. Patientez quelques minutes.",
      skipGlobal: true,
    });

    const challengeRef = db.collection("phone_otp_challenges").doc(cleanChallengeId);
    const now = Date.now();

    // Réservation atomique du statut ET d'une tentative (supprime la race condition TOCTOU sur MAX_VERIFY_ATTEMPTS)
    const challengeSnapshot = await db.runTransaction(async (tx) => {
      const snap = await tx.get(challengeRef);
      if (!snap.exists) {
        throw new HttpsError(
          "not-found",
          "Session de vérification introuvable ou expirée. Demandez un nouveau code."
        );
      }

      const data = snap.data() || {};
      if (data.status === "verified") {
        throw new HttpsError(
          "failed-precondition",
          "Ce code a déjà été validé. Veuillez demander un nouveau code si nécessaire."
        );
      }

      if (data.status !== "pending") {
        throw new HttpsError(
          "failed-precondition",
          "Cette demande de vérification n'est plus valide. Veuillez demander un nouveau code."
        );
      }

      if (typeof data.expiresAt === "number" && now > data.expiresAt) {
        tx.update(challengeRef, {status: "expired"});
        throw new HttpsError(
          "deadline-exceeded",
          "Ce code de vérification a expiré. Veuillez demander un nouveau code."
        );
      }

      const attempts = Number(data.attempts || 0);
      if (attempts >= MAX_VERIFY_ATTEMPTS) {
        tx.update(challengeRef, {status: "failed"});
        throw new HttpsError(
          "resource-exhausted",
          "Nombre maximal de tentatives dépassé. Veuillez demander un nouveau code."
        );
      }

      if (mode && data.mode && mode !== data.mode) {
        throw new HttpsError(
          "invalid-argument",
          "Le mode de vérification ne correspond pas à la demande initiale."
        );
      }

      tx.update(challengeRef, {attempts: FieldValue.increment(1)});
      return data;
    });

    const rollbackReservedAttempt = async () => {
      await challengeRef.update({attempts: FieldValue.increment(-1)}).catch(() => undefined);
    };

    const e164 = String(challengeSnapshot.phoneE164 || "");
    const rawDigits = String(challengeSnapshot.rawDigits || "");
    const resolvedCountry = (challengeSnapshot.country || "GA") as SupportedCountry;
    const resolvedMode = (mode || challengeSnapshot.mode || "REGISTER") as
      | "REGISTER"
      | "FORGOT_PASSWORD";

    let accountLookup: Awaited<ReturnType<typeof lookupAccountForVerifiedPhone>>;
    try {
      const cleanDigits = rawDigits.replace(/\D/g, "");
      if (await isPhoneBlocklisted(db, e164, cleanDigits)) {
        throw new HttpsError(
          "permission-denied",
          NEUTRAL_ACCOUNT_BLOCKED_MSG
        );
      }

      const authAdmin = getAuth();
      accountLookup = await lookupAccountForVerifiedPhone(
        db,
        authAdmin,
        e164,
        rawDigits,
        resolvedCountry
      );

      // Contrôles métier AVANT d'appeler Infobip /verify et AVANT de consommer le code
      if (accountLookup.isBanned) {
        throw new HttpsError(
          "permission-denied",
          NEUTRAL_ACCOUNT_BLOCKED_MSG
        );
      }
      if (resolvedMode === "REGISTER") {
        if (accountLookup.hasFirestoreProfile || accountLookup.isPrivilegedAdmin) {
          throw new HttpsError(
            "already-exists",
            "Ce numéro possède déjà un compte BizBooster. Veuillez vous connecter avec votre mot de passe."
          );
        }
      } else if (resolvedMode === "FORGOT_PASSWORD") {
        if (!accountLookup.hasFirestoreProfile || !accountLookup.targetUid) {
          throw new HttpsError(
            "not-found",
            "Aucun compte associé à ce numéro de téléphone. Veuillez créer un compte."
          );
        }
        if (accountLookup.isPrivilegedAdmin) {
          throw new HttpsError(
            "permission-denied",
            NEUTRAL_ACCOUNT_BLOCKED_MSG
          );
        }
      } else {
        throw new HttpsError("invalid-argument", `Mode inconnu: ${resolvedMode}`);
      }
    } catch (preVerifyErr) {
      await rollbackReservedAttempt();
      throw preVerifyErr;
    }

    const authAdmin = getAuth();
    const providerPinId = String(challengeSnapshot.providerPinId || "").trim();
    if (!providerPinId) {
      await rollbackReservedAttempt();
      throw new HttpsError("failed-precondition", "Référence fournisseur introuvable.");
    }

    let verifyRes: {
      pinId?: string;
      verified?: boolean;
      attemptsRemaining?: number;
      pinError?: string;
    };
    try {
      verifyRes = await callInfobipApi<{
        pinId?: string;
        verified?: boolean;
        attemptsRemaining?: number;
        pinError?: string;
      }>(
        `/2fa/2/pin/${encodeURIComponent(providerPinId)}/verify`,
        {pin: cleanCode},
        cfg,
        "2fa_verify"
      );
    } catch (verifyErr: unknown) {
      // Ne pas pénaliser l'utilisateur en cas de panne / timeout fournisseur
      if ((verifyErr as {code?: string})?.code === "unavailable") {
        await rollbackReservedAttempt();
      }
      throw verifyErr;
    }

    if (verifyRes?.verified !== true) {
      const pinErr = String(verifyRes?.pinError || "").toUpperCase();
      if (pinErr.includes("EXPIRED")) {
        await challengeRef.update({status: "expired"}).catch(() => undefined);
        throw new HttpsError(
          "deadline-exceeded",
          "Ce code de vérification a expiré. Veuillez demander un nouveau code."
        );
      }
      if (pinErr.includes("MAX_ATTEMPTS") || verifyRes?.attemptsRemaining === 0) {
        await challengeRef.update({status: "failed"}).catch(() => undefined);
        throw new HttpsError(
          "resource-exhausted",
          "Nombre maximal de tentatives atteint pour ce code. Veuillez demander un nouveau code."
        );
      }
      throw new HttpsError(
        "invalid-argument",
        "Code de vérification incorrect. Veuillez vérifier le SMS reçu."
      );
    }

    // Marquer le défi consommé de manière atomique AVANT la création Auth (évite le replay/challenge coincé `pending`
    // si le code Infobip a déjà été brûlé côté fournisseur).
    await db.runTransaction(async (tx) => {
      const freshSnap = await tx.get(challengeRef);
      const fresh = freshSnap.data() || {};
      if (fresh.status !== "pending") {
        throw new HttpsError(
          "failed-precondition",
          "Ce code a déjà été utilisé."
        );
      }
      tx.update(challengeRef, {
        status: "verified",
        verifiedAt: Date.now(),
      });
    });

    // Préparer/créer le compte Auth après consommation anti-replay du défi
    let uidToUse: string;
    let existingClaims: Record<string, unknown> = {};
    if (resolvedMode === "REGISTER") {
      if (accountLookup.existingAuthUser) {
        uidToUse = accountLookup.existingAuthUser.uid;
        existingClaims = { ...(accountLookup.existingAuthUser.customClaims || {}) };
      } else {
        uidToUse = db.collection("users").doc().id;
        try {
          await authAdmin.createUser({
            uid: uidToUse,
            email: accountLookup.syntheticEmail,
            phoneNumber: e164,
          });
        } catch (createErr: unknown) {
          const errCode = String((createErr as {code?: string})?.code || "");
          if (errCode === "auth/email-already-exists" || errCode === "auth/phone-number-already-exists") {
            throw new HttpsError(
              "already-exists",
              "Ce numéro possède déjà un compte BizBooster. Veuillez vous connecter avec votre mot de passe."
            );
          }
          console.error("Échec critique création user Auth côté serveur:", createErr);
          throw new HttpsError(
            "internal",
            "Impossible de finaliser la création du compte pour le moment. Veuillez demander un nouveau code."
          );
        }
      }
    } else {
      uidToUse = accountLookup.targetUid!;
      existingClaims = { ...(accountLookup.existingAuthUser?.customClaims || {}) };
    }

    try {
      await authAdmin.updateUser(uidToUse, {
        phoneNumber: e164,
      });
    } catch (phoneLinkErr) {
      console.warn("Association phoneNumber Auth non bloquante:", phoneLinkErr);
    }

    const tokenClaims: Record<string, unknown> =
      resolvedMode === "REGISTER"
        ? {
            role: "USER",
            phoneVerified: true,
            country: resolvedCountry,
          }
        : {
            ...existingClaims,
            phoneVerified: true,
            country: resolvedCountry,
          };

    if (resolvedMode === "REGISTER") {
      try {
        await authAdmin.setCustomUserClaims(uidToUse, tokenClaims);
      } catch (claimErr) {
        console.warn("setCustomUserClaims REGISTER non bloquant:", claimErr);
      }
    }

    const customToken = await authAdmin.createCustomToken(uidToUse, tokenClaims);

    if (resolvedMode === "REGISTER") {
      return {
        success: true,
        verified: true,
        customToken,
        isNewUser: true,
        e164,
        country: resolvedCountry,
        syntheticEmail: accountLookup.syntheticEmail,
      };
    }

    return {
      success: true,
      verified: true,
      customToken,
      isNewUser: false,
      e164,
      country: resolvedCountry,
    };
  }
);
