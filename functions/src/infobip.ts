import {randomBytes, randomUUID} from "node:crypto";
import {onCall, HttpsError} from "firebase-functions/v2/https";
import {defineSecret} from "firebase-functions/params";
import {getFirestore, FieldValue} from "firebase-admin/firestore";
import {getAuth} from "firebase-admin/auth";
import {assertSuperAdmin, AIRTEL_PREFIXES, MOOV_PREFIXES} from "./adminAuth";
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
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_SENDS_PER_WINDOW = 5;
const MAX_SENDS_PER_DAY = 10;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_RESENDS_PER_CHALLENGE = 3;
const INFOBIP_REQUEST_TIMEOUT_MS = 12000;

let cachedInfobipConfig: InfobipConfigData | null = null;
let cachedInfobipExpiry = 0;

export function invalidateInfobipConfigCache(): void {
  cachedInfobipConfig = null;
  cachedInfobipExpiry = 0;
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
  const pinLengthRaw = Number(firestoreDoc?.pinLength || process.env.INFOBIP_PIN_LENGTH || 6);
  const pinLength = pinLengthRaw === 4 ? 4 : 6;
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
 * Applique le contrôle de blocage administratif et la limitation de débit en base de données.
 */
async function enforceRateLimitAndBlocklist(
  db: FirebaseFirestore.Firestore,
  country: SupportedCountry,
  rawDigits: string
): Promise<void> {
  const cleanDigits = rawDigits.replace(/\D/g, "");
  const blockSnap = await db.collection("blocklist").doc(`phone_${cleanDigits}`).get();
  if (blockSnap.exists) {
    throw new HttpsError(
      "permission-denied",
      "Ce numéro de téléphone fait l'objet d'un blocage administratif."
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
      const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (now - lastSentAt)) / 1000);
      throw new HttpsError(
        "resource-exhausted",
        `Veuillez patienter ${waitSec} secondes avant de demander un nouveau code.`
      );
    }

    if (attemptsCount >= MAX_SENDS_PER_WINDOW) {
      const remainingSec = Math.ceil((RATE_WINDOW_MS - (now - windowStart)) / 1000);
      const remainingMin = Math.max(1, Math.ceil(remainingSec / 60));
      throw new HttpsError(
        "resource-exhausted",
        `Trop de demandes de vérification pour ce numéro. Réessayez dans ${remainingMin} minute(s).`
      );
    }

    if (dailyCount >= MAX_SENDS_PER_DAY) {
      throw new HttpsError(
        "resource-exhausted",
        "Plafond quotidien d'envoi de SMS atteint pour ce numéro. Réessayez demain."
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
      pinLength: cfg.pinLength,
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
    if (authTime > 0 && nowSec - authTime > 600) {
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
      pinLength: data.pinLength === 4 ? 4 : data.pinLength === 6 ? 6 : currentCfg.pinLength,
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
      message: "Configuration Infobip 2FA enregistrée avec succès.",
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

    const {pinLength = 6, appName = "BizBooster Gabon 2FA"} = (request.data || {}) as {
      pinLength?: number;
      appName?: string;
    };

    const resolvedPinLength = pinLength === 4 ? 4 : 6;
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
          verifyPinLimit: "1/3s",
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
    await assertSuperAdmin(request);

    const {testPhone, country = "GA"} = (request.data || {}) as {
      testPhone?: string;
      country?: string;
    };

    if (!testPhone) {
      throw new HttpsError("invalid-argument", "Numéro de test requis.");
    }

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

    await enforceIpAndGlobalRateLimit({
      db,
      bucket: "infobip_send",
      rawIp: extractClientIp(request.rawRequest),
      windowMs: RATE_WINDOW_MS,
      maxPerIp: 8,
      maxGlobal: 120,
      errorMessage: "Trop de demandes de code SMS depuis votre connexion. Patientez 15 minutes.",
    });
    await enforceRateLimitAndBlocklist(db, resolvedCountry, rawDigits);

    const sendReq = buildInfobipSendPinRequest(cfg, e164);
    const infobipRes = await callInfobipApi<{
      pinId?: string;
      smsStatus?: string;
      ncStatus?: string;
    }>(
      sendReq.path,
      sendReq.body,
      cfg,
      "2fa_send"
    );

    const providerPinId = String(infobipRes?.pinId || "").trim();
    const smsStatus = String(infobipRes?.smsStatus || "").trim();
    const ncStatus = infobipRes?.ncStatus ? String(infobipRes.ncStatus).trim() : null;

    if (!providerPinId || smsStatus === "MESSAGE_NOT_SENT") {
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
    const resolvedMode = mode === "FORGOT_PASSWORD" ? "FORGOT_PASSWORD" : "REGISTER";

    await db.collection("phone_otp_challenges").doc(challengeId).set({
      id: challengeId,
      mode: resolvedMode,
      country: resolvedCountry,
      phoneE164: e164,
      rawDigits,
      operator: operator || resolvedCountry,
      provider: "infobip",
      providerPinId,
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
      pinLength: cfg.pinLength,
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
    const snap = await challengeRef.get();

    if (!snap.exists) {
      throw new HttpsError(
        "not-found",
        "Session de vérification introuvable. Veuillez redemander un code."
      );
    }

    const challenge = snap.data() || {};
    const now = Date.now();

    if (challenge.status !== "pending") {
      throw new HttpsError(
        "failed-precondition",
        "Ce défi de vérification n'est plus actif. Veuillez recommencer."
      );
    }

    if (typeof challenge.expiresAt === "number" && now > challenge.expiresAt) {
      await challengeRef.update({status: "expired"});
      throw new HttpsError(
        "deadline-exceeded",
        "Ce code de vérification a expiré. Veuillez saisir à nouveau votre numéro."
      );
    }

    if (Number(challenge.resendCount || 0) >= MAX_RESENDS_PER_CHALLENGE) {
      throw new HttpsError(
        "resource-exhausted",
        "Nombre maximal de renvois atteint pour cette session. Recommencez la vérification."
      );
    }

    const country = (challenge.country || "GA") as SupportedCountry;
    const rawDigits = String(challenge.rawDigits || "");
    await enforceIpAndGlobalRateLimit({
      db,
      bucket: "infobip_resend",
      rawIp: extractClientIp(request.rawRequest),
      windowMs: RATE_WINDOW_MS,
      maxPerIp: 12,
      maxGlobal: 120,
      errorMessage: "Trop de renvois SMS depuis votre connexion. Patientez quelques minutes.",
    });
    await enforceRateLimitAndBlocklist(db, country, rawDigits);

    const providerPinId = String(challenge.providerPinId || "").trim();
    if (!providerPinId) {
      throw new HttpsError("failed-precondition", "Référence fournisseur manquante.");
    }

    const resendRes = await callInfobipApi<{pinId?: string; smsStatus?: string; ncStatus?: string}>(
      `/2fa/2/pin/${encodeURIComponent(providerPinId)}/resend`,
      {},
      cfg,
      "2fa_resend"
    );

    if (String(resendRes?.smsStatus || "").trim() === "MESSAGE_NOT_SENT") {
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
    await challengeRef.update({
      providerPinId: updatedPinId,
      resendCount: FieldValue.increment(1),
      lastSentAt: now,
      expiresAt: now + CHALLENGE_TTL_MS,
    });

    await incrementScalabilitySmsCounter(db);

    return {
      success: true,
      challengeId: cleanChallengeId,
      channel: "sms" as const,
      status: resendRes?.smsStatus || "sent",
      cooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
    };
  }
);

export const verifyInfobipOtp = onCall(
  {
    cors: ALLOWED_CORS_ORIGINS,
    secrets: [infobipBaseUrl, infobipApiKey, infobipApplicationId, infobipMessageId],
  },
  async (request) => {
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

    const db = getFirestore();
    const challengeRef = db.collection("phone_otp_challenges").doc(cleanChallengeId);
    const now = Date.now();

    // Contrôle atomique pré-vérification + incrément de tentatives locales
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

      tx.update(challengeRef, {attempts: attempts + 1});
      return data;
    });

    const providerPinId = String(challengeSnapshot.providerPinId || "").trim();
    if (!providerPinId) {
      throw new HttpsError("failed-precondition", "Référence fournisseur introuvable.");
    }

    const verifyRes = await callInfobipApi<{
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

    // Marquer le défi vérifié de manière atomique et idempotente (anti-replay)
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

    const e164 = String(challengeSnapshot.phoneE164 || "");
    const rawDigits = String(challengeSnapshot.rawDigits || "");
    const resolvedCountry = (challengeSnapshot.country || "GA") as SupportedCountry;
    const resolvedMode = (mode || challengeSnapshot.mode || "REGISTER") as
      | "REGISTER"
      | "FORGOT_PASSWORD";

    const cleanDigits = rawDigits.replace(/\D/g, "");
    const blockSnap = await db.collection("blocklist").doc(`phone_${cleanDigits}`).get();
    if (blockSnap.exists) {
      throw new HttpsError(
        "permission-denied",
        "Ce numéro de téléphone fait l'objet d'un blocage administratif."
      );
    }

    const authAdmin = getAuth();
    const syntheticEmail = toSyntheticEmailBackend(rawDigits, resolvedCountry);

    let existingAuthUser: any = null;
    try {
      existingAuthUser = await authAdmin.getUserByEmail(syntheticEmail);
    } catch (e: any) {
      if (e.code !== "auth/user-not-found") {
        console.warn("Erreur recherche getUserByEmail:", e);
      }
    }

    const phoneCandidates = [e164, rawDigits, `0${rawDigits}`];
    if (resolvedCountry === "GA") {
      phoneCandidates.push(`+2410${rawDigits}`);
    }

    const [userDocByContactPhone, userDocByPhoneNumber] = await Promise.all([
      db.collection("users").where("contactPhone", "in", phoneCandidates).limit(1).get(),
      db.collection("users").where("phoneNumber", "in", phoneCandidates).limit(1).get(),
    ]);

    let existingDocSnap: FirebaseFirestore.DocumentSnapshot | null = !userDocByContactPhone.empty
      ? userDocByContactPhone.docs[0]
      : !userDocByPhoneNumber.empty
        ? userDocByPhoneNumber.docs[0]
        : null;

    if (!existingDocSnap && existingAuthUser) {
      const byAuthUid = await db.collection("users").doc(existingAuthUser.uid).get();
      if (byAuthUid.exists) {
        existingDocSnap = byAuthUid;
      }
    }

    const hasFirestoreProfile = Boolean(existingDocSnap && existingDocSnap.exists);
    const existingDocUid = existingDocSnap ? existingDocSnap.id : null;

    if (resolvedMode === "REGISTER") {
      if (hasFirestoreProfile) {
        throw new HttpsError(
          "already-exists",
          "Ce numéro possède déjà un compte BizBooster. Veuillez vous connecter avec votre mot de passe."
        );
      }

      if (existingAuthUser) {
        const claimRole = String((existingAuthUser.customClaims as any)?.role || "")
          .toUpperCase()
          .replace(/[\s_-]+/g, "");
        if (claimRole === "ADMIN" || claimRole === "SUPERADMIN") {
          throw new HttpsError(
            "already-exists",
            "Ce numéro possède déjà un compte privilégié BizBooster."
          );
        }
      }

      let uidToUse: string;
      if (existingAuthUser) {
        uidToUse = existingAuthUser.uid;
      } else {
        uidToUse = db.collection("users").doc().id;
        try {
          await authAdmin.createUser({
            uid: uidToUse,
            email: syntheticEmail,
            phoneNumber: e164,
          });
        } catch (createErr: unknown) {
          const code = String((createErr as {code?: string})?.code || "");
          if (code === "auth/email-already-exists" || code === "auth/phone-number-already-exists") {
            throw new HttpsError(
              "already-exists",
              "Ce numéro possède déjà un compte BizBooster. Veuillez vous connecter avec votre mot de passe."
            );
          }
          console.error("Échec critique création user Auth côté serveur:", createErr);
          throw new HttpsError(
            "internal",
            "Impossible de finaliser la création du compte pour le moment. Veuillez réessayer."
          );
        }
      }

      try {
        await authAdmin.updateUser(uidToUse, {
          phoneNumber: e164,
        });
      } catch (phoneLinkErr) {
        console.warn("Association phoneNumber Auth non bloquante:", phoneLinkErr);
      }

      const customToken = await authAdmin.createCustomToken(uidToUse, {
        role: "USER",
        phoneVerified: true,
        country: resolvedCountry,
      });

      return {
        success: true,
        verified: true,
        customToken,
        isNewUser: true,
        e164,
        country: resolvedCountry,
        syntheticEmail,
      };
    }

    if (resolvedMode === "FORGOT_PASSWORD") {
      const targetUid = existingDocUid || existingAuthUser?.uid;

      if (!targetUid) {
        throw new HttpsError(
          "not-found",
          "Aucun compte associé à ce numéro de téléphone. Veuillez créer un compte."
        );
      }

      const targetUserDoc = await db.collection("users").doc(targetUid).get();
      const targetUserData = targetUserDoc.exists ? targetUserDoc.data() || {} : {};
      let targetAuthUser = existingAuthUser;
      if (!targetAuthUser) {
        try {
          targetAuthUser = await authAdmin.getUser(targetUid);
        } catch (err) {
          console.warn("Recherche compte Auth secondaire non bloquante:", err);
        }
      }

      const roleInDoc = String(targetUserData.role || "").toUpperCase();
      const roleInClaim = String(targetAuthUser?.customClaims?.role || "").toUpperCase();
      const isSuperInDoc = targetUserData.isSuperAdmin === true;
      const isSuperInClaim = targetAuthUser?.customClaims?.isSuperAdmin === true;

      const isAdminAccount =
        roleInDoc === "ADMIN" ||
        roleInDoc === "SUPER_ADMIN" ||
        roleInDoc === "SUPER ADMIN" ||
        roleInClaim === "ADMIN" ||
        roleInClaim === "SUPER_ADMIN" ||
        roleInClaim === "SUPER ADMIN" ||
        isSuperInDoc ||
        isSuperInClaim;

      if (isAdminAccount) {
        throw new HttpsError(
          "permission-denied",
          "Les comptes administrateurs ne peuvent pas réinitialiser leur mot de passe par SMS. Connectez-vous avec vos identifiants administrateur."
        );
      }

      try {
        await authAdmin.updateUser(targetUid, {
          phoneNumber: e164,
        });
      } catch (updPhoneErr) {
        console.warn("Mise à jour phoneNumber Auth (non bloquante):", updPhoneErr);
      }

      const customToken = await authAdmin.createCustomToken(targetUid, {
        role: "USER",
        phoneVerified: true,
        country: resolvedCountry,
      });

      return {
        success: true,
        verified: true,
        customToken,
        isNewUser: false,
        e164,
        country: resolvedCountry,
      };
    }

    throw new HttpsError("invalid-argument", `Mode inconnu: ${resolvedMode}`);
  }
);
