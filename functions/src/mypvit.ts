import * as crypto from "node:crypto";
import { defineSecret } from "firebase-functions/params";
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

export type PaymentGatewayId = "mypvit" | "singpay";
export const DEFAULT_PAYMENT_GATEWAY: PaymentGatewayId = "mypvit";
export const MYPVIT_API_BASE_URL = "https://api.mypvit.pro";

// Secrets myPvit (repli optionnel Google Secret Manager / env; source principale = private_config/mypvit)
export const mypvitOperationAccountCode = defineSecret("MYPVIT_OPERATION_ACCOUNT_CODE");
export const mypvitSecretPassword = defineSecret("MYPVIT_SECRET_PASSWORD");
export const mypvitSecretKey = defineSecret("MYPVIT_SECRET_KEY");
export const mypvitCodeUrlPayment = defineSecret("MYPVIT_CODE_URL_PAYMENT");
export const mypvitCodeUrlStatus = defineSecret("MYPVIT_CODE_URL_STATUS");
export const mypvitCodeUrlSecret = defineSecret("MYPVIT_CODE_URL_SECRET");
export const mypvitCallbackUrlCode = defineSecret("MYPVIT_CALLBACK_URL_CODE");
export const mypvitWebhookSecret = defineSecret("MYPVIT_WEBHOOK_SECRET");

export const MYPVIT_SECRETS = [
  mypvitOperationAccountCode,
  mypvitSecretPassword,
  mypvitSecretKey,
  mypvitCodeUrlPayment,
  mypvitCodeUrlStatus,
  mypvitCodeUrlSecret,
  mypvitCallbackUrlCode,
  mypvitWebhookSecret,
];

export type MyPvitOperatorCode = "AIRTEL_MONEY" | "MOOV_MONEY" | "VISA_MASTERCARD";

export interface MyPvitConfigData {
  operationAccountCode: string;
  operationAccountCodeAirtel: string;
  operationAccountCodeMoov: string;
  operationAccountCodeVisa: string;
  codeUrlPayment: string;
  codeUrlStatus: string;
  codeUrlSecret: string;
  codeUrlLink: string;
  successRedirectionUrlCode: string;
  failedRedirectionUrlCode: string;
  secretPassword: string;
  secretPasswordAirtel: string;
  secretPasswordMoov: string;
  secretPasswordVisa: string;
  secretKey: string;
  callbackUrlCode: string;
  webhookSecret: string;
  isLive: boolean;
  version?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface MyPvitOperatorCredentials {
  operator: MyPvitOperatorCode;
  operationAccountCode: string;
  secretPassword: string;
}

export interface MyPvitOperatorAvailability {
  AIRTEL_MONEY: boolean;
  MOOV_MONEY: boolean;
  VISA_MASTERCARD: boolean;
}

export interface MyPvitRestPayload {
  amount: number;
  reference: string;
  service: "RESTFUL";
  transaction_type: "PAYMENT";
  operator_code: "AIRTEL_MONEY" | "MOOV_MONEY";
  customer_account_number: string;
  merchant_operation_account_code: string;
  callback_url_code: string;
  owner_charge: "CUSTOMER" | "MERCHANT";
  free_info?: string;
}

export interface MyPvitLinkPayload {
  amount: number;
  reference: string;
  service: "VISA_MASTERCARD";
  transaction_type: "PAYMENT";
  customer_account_number: string;
  merchant_operation_account_code: string;
  callback_url_code: string;
  success_redirection_url_code: string;
  failed_redirection_url_code: string;
  owner_charge: "CUSTOMER" | "MERCHANT";
  free_info?: string;
}

export interface MyPvitLinkResponse {
  status?: string;
  status_code?: string | number;
  message?: string;
  error?: string;
  reference?: string;
  reference_id?: string;
  transactionId?: string;
  transaction_id?: string;
  merchantReferenceId?: string;
  url?: string;
  payment_url?: string;
  link?: string;
  data?: {
    url?: string;
    payment_url?: string;
    link?: string;
    reference_id?: string;
    transactionId?: string;
  };
}

export interface MyPvitRestResponse {
  status?: string;
  status_code?: string | number;
  code?: string | number;
  operator?: string;
  reference_id?: string;
  transactionId?: string;
  transaction_id?: string;
  merchant_reference_id?: string;
  message?: string;
  error?: string;
}

export interface MyPvitStatusResponse {
  date?: string;
  status?: string;
  amount?: number | string;
  fees?: number | string;
  totalAmount?: number | string;
  total_amount?: number | string;
  operator?: string;
  merchant_reference_id?: string;
  merchantReferenceId?: string;
  reference_id?: string;
  transactionId?: string;
  customer_account_number?: string;
  merchant_operation_account_code?: string;
  message?: string;
  error?: string;
  code?: number | string;
}

export interface MyPvitWebhookPayload {
  transactionId?: string;
  reference_id?: string;
  merchantReferenceId?: string;
  merchant_reference_id?: string;
  reference?: string;
  status?: string;
  amount?: number | string;
  customerID?: string;
  customer_account_number?: string;
  fees?: number | string;
  totalAmount?: number | string;
  chargeOwner?: string;
  freeInfo?: string;
  transactionOperation?: string;
  code?: number | string;
  operator?: string;
  accountOperationCode?: string;
  operatorOwnerCharge?: string;
  operatorFees?: number | string;
  amountCredited?: number | string;
  message?: string;
}

export interface MappedMyPvitResult {
  status: "SUCCESS" | "FAILED" | "PENDING";
  result: string;
  providerStatus: string;
  failureReason?: string;
}

let cachedActiveGateway: PaymentGatewayId | null = null;
let cachedActiveGatewayExpiry = 0;

let cachedMyPvitConfig: MyPvitConfigData | null = null;
let cachedMyPvitConfigExpiry = 0;

const cachedDynamicSecrets = new Map<
  string,
  { secret: string; expiresAt: number; version: number }
>();

export function clearGatewaySelectionCache(): void {
  cachedActiveGateway = null;
  cachedActiveGatewayExpiry = 0;
}

export function clearMyPvitConfigCache(): void {
  cachedMyPvitConfig = null;
  cachedMyPvitConfigExpiry = 0;
}

export function clearMyPvitDynamicSecretCache(): void {
  cachedDynamicSecrets.clear();
}

function readSecretOrEnv(
  secret: ReturnType<typeof defineSecret>,
  envName: string
): string {
  try {
    return secret.value() || process.env[envName] || "";
  } catch {
    return process.env[envName] || "";
  }
}

/**
 * Récupère la passerelle de paiement active par défaut.
 * Source de vérité : private_config/gateway (defaultGateway: 'mypvit' | 'singpay'),
 * repli sur process.env.DEFAULT_PAYMENT_GATEWAY ou 'mypvit'.
 */
export async function getActivePaymentGateway(): Promise<PaymentGatewayId> {
  const now = Date.now();
  if (cachedActiveGateway && cachedActiveGatewayExpiry > now) {
    return cachedActiveGateway;
  }

  let gateway: PaymentGatewayId =
    process.env.DEFAULT_PAYMENT_GATEWAY === "singpay" ? "singpay" : DEFAULT_PAYMENT_GATEWAY;

  try {
    const db = getFirestore();
    const snap = await db.collection("private_config").doc("gateway").get();
    if (snap.exists) {
      const raw = String(snap.data()?.defaultGateway || "").toLowerCase();
      if (raw === "singpay" || raw === "mypvit") {
        gateway = raw;
      }
    }
  } catch (err) {
    console.warn("getActivePaymentGateway: Erreur lecture private_config/gateway:", err);
  }

  cachedActiveGateway = gateway;
  cachedActiveGatewayExpiry = now + 15_000;
  return gateway;
}

/**
 * Récupère la configuration myPvit :
 * 1. Document Firestore private_config/mypvit (géré depuis le panneau Super Admin)
 * 2. Repli sur Secret Manager / process.env
 * 3. Cache mémoire de 15 secondes
 */
export async function getMyPvitConfig(): Promise<MyPvitConfigData> {
  const now = Date.now();
  if (cachedMyPvitConfig && cachedMyPvitConfigExpiry > now) {
    return cachedMyPvitConfig;
  }

  let firestoreDoc: Record<string, unknown> | null = null;
  try {
    const db = getFirestore();
    const snap = await db.collection("private_config").doc("mypvit").get();
    if (snap.exists) {
      firestoreDoc = snap.data() || null;
    }
  } catch (err) {
    console.warn("getMyPvitConfig: Erreur lecture private_config/mypvit:", err);
  }

  const operationAccountCode =
    (firestoreDoc?.operationAccountCode as string) ||
    readSecretOrEnv(mypvitOperationAccountCode, "MYPVIT_OPERATION_ACCOUNT_CODE");
  const operationAccountCodeAirtel =
    (firestoreDoc?.operationAccountCodeAirtel as string) ||
    process.env.MYPVIT_OPERATION_ACCOUNT_CODE_AIRTEL ||
    "";
  const operationAccountCodeMoov =
    (firestoreDoc?.operationAccountCodeMoov as string) ||
    process.env.MYPVIT_OPERATION_ACCOUNT_CODE_MOOV ||
    "";
  const operationAccountCodeVisa =
    (firestoreDoc?.operationAccountCodeVisa as string) ||
    process.env.MYPVIT_OPERATION_ACCOUNT_CODE_VISA ||
    "";
  const codeUrlPayment =
    (firestoreDoc?.codeUrlPayment as string) ||
    readSecretOrEnv(mypvitCodeUrlPayment, "MYPVIT_CODE_URL_PAYMENT");
  const codeUrlStatus =
    (firestoreDoc?.codeUrlStatus as string) ||
    readSecretOrEnv(mypvitCodeUrlStatus, "MYPVIT_CODE_URL_STATUS");
  const codeUrlSecret =
    (firestoreDoc?.codeUrlSecret as string) ||
    readSecretOrEnv(mypvitCodeUrlSecret, "MYPVIT_CODE_URL_SECRET");
  const codeUrlLink =
    (firestoreDoc?.codeUrlLink as string) ||
    process.env.MYPVIT_CODE_URL_LINK ||
    "";
  const successRedirectionUrlCode =
    (firestoreDoc?.successRedirectionUrlCode as string) ||
    process.env.MYPVIT_SUCCESS_REDIRECTION_URL_CODE ||
    "";
  const failedRedirectionUrlCode =
    (firestoreDoc?.failedRedirectionUrlCode as string) ||
    process.env.MYPVIT_FAILED_REDIRECTION_URL_CODE ||
    "";
  const secretPassword =
    (firestoreDoc?.secretPassword as string) ||
    readSecretOrEnv(mypvitSecretPassword, "MYPVIT_SECRET_PASSWORD");
  const secretPasswordAirtel =
    (firestoreDoc?.secretPasswordAirtel as string) || "";
  const secretPasswordMoov =
    (firestoreDoc?.secretPasswordMoov as string) || "";
  const secretPasswordVisa =
    (firestoreDoc?.secretPasswordVisa as string) || "";
  const secretKey =
    (firestoreDoc?.secretKey as string) ||
    readSecretOrEnv(mypvitSecretKey, "MYPVIT_SECRET_KEY");
  const callbackUrlCode =
    (firestoreDoc?.callbackUrlCode as string) ||
    readSecretOrEnv(mypvitCallbackUrlCode, "MYPVIT_CALLBACK_URL_CODE");
  const webhookSecret =
    (firestoreDoc?.webhookSecret as string) ||
    readSecretOrEnv(mypvitWebhookSecret, "MYPVIT_WEBHOOK_SECRET");

  const isLive = firestoreDoc?.isLive !== undefined ? Boolean(firestoreDoc.isLive) : false;
  const version = typeof firestoreDoc?.version === "number" ? firestoreDoc.version : 1;
  const updatedAt = (firestoreDoc?.updatedAt as string) || undefined;
  const updatedBy = (firestoreDoc?.updatedBy as string) || undefined;

  cachedMyPvitConfig = {
    operationAccountCode: operationAccountCode.trim(),
    operationAccountCodeAirtel: operationAccountCodeAirtel.trim(),
    operationAccountCodeMoov: operationAccountCodeMoov.trim(),
    operationAccountCodeVisa: operationAccountCodeVisa.trim(),
    codeUrlPayment: codeUrlPayment.trim(),
    codeUrlStatus: codeUrlStatus.trim(),
    codeUrlSecret: codeUrlSecret.trim(),
    codeUrlLink: codeUrlLink.trim(),
    successRedirectionUrlCode: successRedirectionUrlCode.trim(),
    failedRedirectionUrlCode: failedRedirectionUrlCode.trim(),
    secretPassword: secretPassword.trim(),
    secretPasswordAirtel: secretPasswordAirtel.trim(),
    secretPasswordMoov: secretPasswordMoov.trim(),
    secretPasswordVisa: secretPasswordVisa.trim(),
    secretKey: secretKey.trim(),
    callbackUrlCode: callbackUrlCode.trim(),
    webhookSecret: webhookSecret.trim(),
    isLive,
    version,
    updatedAt,
    updatedBy,
  };
  cachedMyPvitConfigExpiry = now + 15_000;
  return cachedMyPvitConfig;
}

/**
 * Résout le compte d'opération (ACC_...) et le mot de passe API effectifs pour un opérateur.
 * - Si des comptes dédiés par opérateur sont définis (Production), chaque opérateur utilise son propre ACC_...
 *   (Airtel conserve le repli sur `operationAccountCode` pour migration transparente).
 * - Si aucun compte dédié par opérateur n'est défini (Sandbox ACC_TEST unique), Airtel et Moov partagent `operationAccountCode`.
 */
export function resolveMyPvitOperatorCredentials(
  cfg: MyPvitConfigData,
  operator: MyPvitOperatorCode | string
): MyPvitOperatorCredentials {
  const op: MyPvitOperatorCode =
    operator === "VISA_MASTERCARD"
      ? "VISA_MASTERCARD"
      : operator === "MOOV_MONEY"
        ? "MOOV_MONEY"
        : "AIRTEL_MONEY";

  const hasPerOperatorAccount = Boolean(
    cfg.operationAccountCodeAirtel ||
      cfg.operationAccountCodeMoov ||
      cfg.operationAccountCodeVisa
  );

  let operationAccountCode = "";
  let secretPassword = cfg.secretPassword || "";

  if (op === "AIRTEL_MONEY") {
    operationAccountCode =
      cfg.operationAccountCodeAirtel || cfg.operationAccountCode || "";
    secretPassword = cfg.secretPasswordAirtel || cfg.secretPassword || "";
  } else if (op === "MOOV_MONEY") {
    operationAccountCode = hasPerOperatorAccount
      ? cfg.operationAccountCodeMoov || ""
      : cfg.operationAccountCode || "";
    secretPassword = cfg.secretPasswordMoov || cfg.secretPassword || "";
  } else {
    operationAccountCode = cfg.operationAccountCodeVisa || "";
    secretPassword = cfg.secretPasswordVisa || cfg.secretPassword || "";
  }

  return {
    operator: op,
    operationAccountCode: operationAccountCode.trim(),
    secretPassword: secretPassword.trim(),
  };
}

/**
 * Indique quels canaux de paiement sont prêts et activables pour myPvit.
 */
export function getMyPvitOperatorAvailability(
  cfg: MyPvitConfigData
): MyPvitOperatorAvailability {
  const hasOpAuth = (creds: MyPvitOperatorCredentials) =>
    Boolean(
      creds.operationAccountCode &&
        (cfg.secretKey || (cfg.codeUrlSecret && creds.secretPassword))
    );

  const airtelCreds = resolveMyPvitOperatorCredentials(cfg, "AIRTEL_MONEY");
  const moovCreds = resolveMyPvitOperatorCredentials(cfg, "MOOV_MONEY");
  const visaCreds = resolveMyPvitOperatorCredentials(cfg, "VISA_MASTERCARD");

  const hasCommonRest = Boolean(
    cfg.codeUrlPayment && cfg.codeUrlStatus && cfg.callbackUrlCode
  );
  const hasVisaLinks = Boolean(
    cfg.codeUrlLink &&
      cfg.codeUrlStatus &&
      cfg.callbackUrlCode &&
      cfg.successRedirectionUrlCode &&
      cfg.failedRedirectionUrlCode
  );

  return {
    AIRTEL_MONEY: hasCommonRest && hasOpAuth(airtelCreds),
    MOOV_MONEY: hasCommonRest && hasOpAuth(moovCreds),
    VISA_MASTERCARD: hasVisaLinks && hasOpAuth(visaCreds),
  };
}

export function isMyPvitConfigured(cfg: MyPvitConfigData): boolean {
  const avail = getMyPvitOperatorAvailability(cfg);
  return avail.AIRTEL_MONEY || avail.MOOV_MONEY || avail.VISA_MASTERCARD;
}

/**
 * Formate le numéro client gabonais sur 9 chiffres avec 0 initial (ex: 074000000, 062000000).
 */
export function formatMyPvitCustomerNumber(rawDigits: string): string {
  const clean = String(rawDigits || "").replace(/\D/g, "");
  return clean.startsWith("0") && clean.length === 9 ? clean : `0${clean}`;
}

/**
 * Génère une référence alphanumérique déterministe <= 20 caractères (exigence PVit).
 */
export function generateMyPvitReference(callerUid: string, rawKey: string): string {
  const uidAlpha = callerUid.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).padEnd(4, "0");
  const hash13 = crypto
    .createHash("sha256")
    .update(`${callerUid}:${rawKey}`)
    .digest("hex")
    .slice(0, 13)
    .toUpperCase();
  return `BZB${uidAlpha}${hash13}`;
}

/**
 * Construit le payload officiel myPvit REST Mobile Money (owner_charge = CUSTOMER).
 */
export function buildMyPvitPaymentPayload(params: {
  amount: number;
  reference: string;
  operator: "AIRTEL_MONEY" | "MOOV_MONEY";
  rawDigits: string;
  operationAccountCode: string;
  callbackUrlCode: string;
  freeInfo?: string;
}): MyPvitRestPayload {
  const payload: MyPvitRestPayload = {
    amount: params.amount,
    reference: params.reference,
    service: "RESTFUL",
    transaction_type: "PAYMENT",
    operator_code: params.operator,
    customer_account_number: formatMyPvitCustomerNumber(params.rawDigits),
    merchant_operation_account_code: params.operationAccountCode,
    callback_url_code: params.callbackUrlCode,
    owner_charge: "CUSTOMER",
  };
  if (params.freeInfo) {
    payload.free_info = params.freeInfo.slice(0, 120);
  }
  return payload;
}

/**
 * Construit le payload officiel myPvit LINK pour carte bancaire Visa / Mastercard.
 */
export function buildMyPvitLinkPayload(params: {
  amount: number;
  reference: string;
  rawDigits?: string;
  operationAccountCode: string;
  callbackUrlCode: string;
  successRedirectionUrlCode: string;
  failedRedirectionUrlCode: string;
  freeInfo?: string;
}): MyPvitLinkPayload {
  const fallbackDigits = params.rawDigits && /^\d{8,9}$/.test(params.rawDigits)
    ? params.rawDigits
    : "74000000";
  const payload: MyPvitLinkPayload = {
    amount: params.amount,
    reference: params.reference,
    service: "VISA_MASTERCARD",
    transaction_type: "PAYMENT",
    customer_account_number: formatMyPvitCustomerNumber(fallbackDigits),
    merchant_operation_account_code: params.operationAccountCode,
    callback_url_code: params.callbackUrlCode,
    success_redirection_url_code: params.successRedirectionUrlCode,
    failed_redirection_url_code: params.failedRedirectionUrlCode,
    owner_charge: "CUSTOMER",
  };
  if (params.freeInfo) {
    payload.free_info = params.freeInfo.slice(0, 120);
  }
  return payload;
}

/**
 * Appel HTTP vers myPvit avec délai d'attente strict (20s par défaut) et aucun retry aveugle.
 */
export async function mypvitFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 20000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if (
      (err as Error)?.name === "AbortError" ||
      (err as { cause?: { name?: string } })?.cause?.name === "AbortError"
    ) {
      throw new Error(`Délai d'attente myPvit dépassé (${timeoutMs / 1000}s).`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Normalise un code ou chemin d'endpoint saisi depuis le tableau de bord myPvit
 * (ex: "AZLPKK2PHOMR8R9D", "/v2/AZLPKK2PHOMR8R9D/rest", "/E398AEQ2VJK0KDZQ/renew-secret",
 * "/YNIPGRDR5E600BAS/status" ou URL complète) vers l'URL complète `https://api.mypvit.pro/...`.
 */
export function resolveMyPvitEndpointUrl(
  rawValue: string,
  defaultVersionPrefix: "v2" | "",
  suffix: "rest" | "status" | "renew-secret" | "link"
): string {
  let clean = String(rawValue || "").trim();
  if (clean.startsWith("https://") || clean.startsWith("http://")) {
    try {
      clean = new URL(clean).pathname;
    } catch {
      // ignorer
    }
  }
  clean = clean.replace(/^\/+|\/+$/g, "");
  if (!clean) return "";

  if (clean.includes("/") && clean.endsWith(`/${suffix}`)) {
    return `${MYPVIT_API_BASE_URL}/${clean}`;
  }
  if (clean.startsWith("v1/") || clean.startsWith("v2/")) {
    const segs = clean.split("/").filter(Boolean);
    if (segs.length === 2) {
      return `${MYPVIT_API_BASE_URL}/${segs[0]}/${encodeURIComponent(segs[1])}/${suffix}`;
    }
    return `${MYPVIT_API_BASE_URL}/${clean}`;
  }

  const prefix = defaultVersionPrefix ? `${defaultVersionPrefix}/` : "";
  return `${MYPVIT_API_BASE_URL}/${prefix}${encodeURIComponent(clean)}/${suffix}`;
}

/**
 * Obtient ou renouvelle la clé X-Secret myPvit.
 * - Si codeUrlSecret + secretPassword sont configurés : renouvelle via /v2/{code}/renew-secret
 *   avec repli automatique sur /{code}/renew-secret (v1) si 404/405, ou utilise le chemin exact saisi.
 * - Sinon utilise la clé secretKey enregistrée manuellement dans le panneau admin.
 */
export async function resolveMyPvitSecret(
  cfg: MyPvitConfigData,
  forceRefresh = false,
  accountOverride?: string,
  passwordOverride?: string
): Promise<string> {
  const effectiveAccount = (accountOverride || cfg.operationAccountCode || "").trim();
  const effectivePassword = (passwordOverride || cfg.secretPassword || "").trim();
  const canRenew = Boolean(cfg.codeUrlSecret && effectivePassword && effectiveAccount);
  const cfgVersion = cfg.version ?? 1;
  const now = Date.now();

  const cached = effectiveAccount ? cachedDynamicSecrets.get(effectiveAccount) : undefined;
  if (
    canRenew &&
    !forceRefresh &&
    cached &&
    cached.version === cfgVersion &&
    cached.expiresAt > now + 120_000
  ) {
    return cached.secret;
  }

  if (canRenew) {
    const cleanInput = cfg.codeUrlSecret.trim().replace(/^\/+|\/+$/g, "");
    const hasExplicitPath =
      cleanInput.includes("/") || cleanInput.endsWith("/renew-secret");
    const primaryUrl = resolveMyPvitEndpointUrl(
      cfg.codeUrlSecret,
      "v2",
      "renew-secret"
    );
    const v1FallbackUrl = hasExplicitPath
      ? ""
      : resolveMyPvitEndpointUrl(cfg.codeUrlSecret, "", "renew-secret");

    const formBody = new URLSearchParams({
      operationAccountCode: effectiveAccount,
      password: effectivePassword,
    }).toString();

    const callRenew = (url: string) =>
      mypvitFetch(
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formBody,
        },
        12000
      );

    try {
      let resp = await callRenew(primaryUrl);
      if ((resp.status === 404 || resp.status === 405) && v1FallbackUrl) {
        resp = await callRenew(v1FallbackUrl);
      }

      const text = await resp.text();
      let json: { secret?: string; expires_in?: number; message?: string } | null = null;
      try {
        json = JSON.parse(text);
      } catch {
        // format brut
      }

      if (resp.ok && json?.secret) {
        const expiresInSec = Number(json.expires_in) > 180 ? Number(json.expires_in) : 3600;
        cachedDynamicSecrets.set(effectiveAccount, {
          secret: json.secret,
          version: cfgVersion,
          expiresAt: Date.now() + expiresInSec * 1000,
        });
        return json.secret;
      }

      if (cfg.secretKey && !forceRefresh) {
        console.warn("resolveMyPvitSecret: renew-secret a échoué, repli sur secretKey statique.");
        return cfg.secretKey;
      }

      throw new HttpsError(
        "failed-precondition",
        `myPvit renew-secret refusé (${resp.status}): ${json?.message || text || "Erreur inconnue"}`
      );
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      if (cfg.secretKey && !forceRefresh) {
        return cfg.secretKey;
      }
      throw new HttpsError(
        "unavailable",
        `Impossible de renouveler la clé myPvit: ${(err as Error).message}`
      );
    }
  }

  if (cfg.secretKey) {
    return cfg.secretKey;
  }

  throw new HttpsError(
    "failed-precondition",
    "Clé secrète myPvit non configurée sur le serveur."
  );
}

/**
 * Table de correspondance unique des statuts myPvit (SUCCESS, FAILED, PENDING, AMBIGUOUS).
 */
export function mapMyPvitResult(
  payload: MyPvitStatusResponse | MyPvitWebhookPayload | MyPvitRestResponse | Record<string, unknown>
): MappedMyPvitResult {
  const rawStatus = String((payload as { status?: unknown }).status || "").trim().toUpperCase();
  const rawMsg = String(
    (payload as { message?: unknown; error?: unknown }).message ||
      (payload as { error?: unknown }).error ||
      ""
  ).trim();

  if (rawStatus === "SUCCESS") {
    return {
      status: "SUCCESS",
      result: "SUCCESS",
      providerStatus: rawStatus,
    };
  }

  if (rawStatus === "FAILED") {
    return {
      status: "FAILED",
      result: "FAILED",
      providerStatus: rawStatus,
      failureReason: rawMsg || "Paiement refusé, annulé ou échoué sur le mobile.",
    };
  }

  // PENDING ou AMBIGUOUS -> rester en PENDING jusqu'à confirmation finale
  return {
    status: "PENDING",
    result: rawStatus || "PENDING",
    providerStatus: rawStatus || "PENDING",
  };
}

/**
 * Vérifie la signature HMAC X-PVit-Signature (format `v1=<hex>` sur `${timestamp}.${rawBody}`).
 */
export function verifyMyPvitWebhookSignature(params: {
  rawBody: string;
  signatureHeader?: string;
  timestampHeader?: string;
  secret: string;
  nowSec?: number;
}): boolean {
  const { rawBody, signatureHeader, timestampHeader, secret } = params;
  if (!secret || !signatureHeader || !timestampHeader) {
    return false;
  }

  const tsNum = Number(timestampHeader);
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
    return false;
  }

  const cleanSig = signatureHeader.trim().replace(/^v1=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanSig)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(`${timestampHeader}.${rawBody}`)
    .digest("hex")
    .toLowerCase();

  const bufExpected = Buffer.from(expectedHex, "utf8");
  const bufActual = Buffer.from(cleanSig, "utf8");
  return (
    bufExpected.length === bufActual.length &&
    crypto.timingSafeEqual(bufExpected, bufActual)
  );
}

/**
 * Exécute l'appel POST /rest myPvit avec renouvellement automatique du secret en cas de 401/403.
 */
export async function executeMyPvitPaymentPost(
  cfg: MyPvitConfigData,
  payload: MyPvitRestPayload,
  timeoutMs = 20000,
  passwordOverride?: string
): Promise<{ ok: boolean; statusCode: number; data: MyPvitRestResponse | null; rawText: string }> {
  const paymentUrl = resolveMyPvitEndpointUrl(cfg.codeUrlPayment, "v2", "rest");
  const accountCode = payload.merchant_operation_account_code;
  const effectivePassword = (passwordOverride || cfg.secretPassword || "").trim();
  let secret = await resolveMyPvitSecret(cfg, false, accountCode, effectivePassword);

  const sendPost = (activeSecret: string) =>
    mypvitFetch(
      paymentUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Secret": activeSecret,
        },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );

  let resp = await sendPost(secret);
  if ((resp.status === 401 || resp.status === 403) && cfg.codeUrlSecret && effectivePassword) {
    secret = await resolveMyPvitSecret(cfg, true, accountCode, effectivePassword);
    resp = await sendPost(secret);
  }

  const rawText = await resp.text();
  let data: MyPvitRestResponse | null = null;
  try {
    data = JSON.parse(rawText) as MyPvitRestResponse;
  } catch {
    // format brut
  }

  return {
    ok: resp.ok,
    statusCode: resp.status,
    data,
    rawText,
  };
}

/**
 * Exécute l'appel POST /{code_url_link}/link pour générer un lien de paiement carte Visa / Mastercard.
 */
export async function executeMyPvitLinkPost(
  cfg: MyPvitConfigData,
  payload: MyPvitLinkPayload,
  timeoutMs = 20000,
  passwordOverride?: string
): Promise<{
  ok: boolean;
  statusCode: number;
  data: MyPvitLinkResponse | null;
  checkoutUrl: string;
  rawText: string;
}> {
  const cleanInput = cfg.codeUrlLink.trim().replace(/^\/+|\/+$/g, "");
  const hasExplicitPath = cleanInput.includes("/") || cleanInput.endsWith("/link");
  const primaryLinkUrl = resolveMyPvitEndpointUrl(cfg.codeUrlLink, "", "link");
  const v2FallbackUrl = hasExplicitPath
    ? ""
    : resolveMyPvitEndpointUrl(cfg.codeUrlLink, "v2", "link");

  const accountCode = payload.merchant_operation_account_code;
  const effectivePassword = (passwordOverride || cfg.secretPassword || "").trim();
  let secret = await resolveMyPvitSecret(cfg, false, accountCode, effectivePassword);

  const sendPost = (url: string, activeSecret: string) =>
    mypvitFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Secret": activeSecret,
        },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );

  let resp = await sendPost(primaryLinkUrl, secret);
  if ((resp.status === 404 || resp.status === 405) && v2FallbackUrl) {
    resp = await sendPost(v2FallbackUrl, secret);
  }
  if ((resp.status === 401 || resp.status === 403) && cfg.codeUrlSecret && effectivePassword) {
    secret = await resolveMyPvitSecret(cfg, true, accountCode, effectivePassword);
    resp = await sendPost(primaryLinkUrl, secret);
    if ((resp.status === 404 || resp.status === 405) && v2FallbackUrl) {
      resp = await sendPost(v2FallbackUrl, secret);
    }
  }

  const rawText = await resp.text();
  let data: MyPvitLinkResponse | null = null;
  try {
    data = JSON.parse(rawText) as MyPvitLinkResponse;
  } catch {
    // format brut
  }

  const checkoutUrl = String(
    data?.url ||
      data?.payment_url ||
      data?.link ||
      data?.data?.url ||
      data?.data?.payment_url ||
      data?.data?.link ||
      ""
  ).trim();

  return {
    ok: resp.ok,
    statusCode: resp.status,
    data,
    checkoutUrl,
    rawText,
  };
}

/**
 * Interroge le statut d'une transaction myPvit via GET /{code_url_status}/status.
 * Essaie d'abord avec `primaryId` (généralement la référence marchand `merchantReferenceId`),
 * puis avec `fallbackId` (`transactionId` PVit PAY...) si fourni et différent, ainsi qu'un repli v2 si 404.
 */
export async function queryMyPvitTransactionStatus(
  cfg: MyPvitConfigData,
  primaryId: string,
  fallbackIdOrTimeout?: string | number,
  maybeTimeoutMs = 10000,
  accountOverride?: string,
  passwordOverride?: string
): Promise<{ ok: boolean; statusCode: number; data: MyPvitStatusResponse | null; rawText: string }> {
  const fallbackId =
    typeof fallbackIdOrTimeout === "string" ? fallbackIdOrTimeout.trim() : "";
  const timeoutMs =
    typeof fallbackIdOrTimeout === "number" ? fallbackIdOrTimeout : maybeTimeoutMs;

  const effectiveAccount = (accountOverride || cfg.operationAccountCode || "").trim();
  const effectivePassword = (passwordOverride || cfg.secretPassword || "").trim();

  const cleanInput = cfg.codeUrlStatus.trim().replace(/^\/+|\/+$/g, "");
  const hasExplicitPath = cleanInput.includes("/") || cleanInput.endsWith("/status");
  const primaryStatusBase = resolveMyPvitEndpointUrl(cfg.codeUrlStatus, "", "status");
  const v2StatusBase = hasExplicitPath
    ? ""
    : resolveMyPvitEndpointUrl(cfg.codeUrlStatus, "v2", "status");

  let secret = await resolveMyPvitSecret(cfg, false, effectiveAccount, effectivePassword);

  const runSingleQuery = async (baseUrl: string, lookupId: string) => {
    const query = new URLSearchParams({
      transactionId: lookupId,
      accountOperationCode: effectiveAccount,
      transactionOperation: "PAYMENT",
    }).toString();
    const endpoint = `${baseUrl}?${query}`;

    let resp = await mypvitFetch(
      endpoint,
      {
        method: "GET",
        headers: {
          "X-Secret": secret,
          "Content-Type": "application/json",
        },
      },
      timeoutMs
    );

    if ((resp.status === 401 || resp.status === 403) && cfg.codeUrlSecret && effectivePassword) {
      secret = await resolveMyPvitSecret(cfg, true, effectiveAccount, effectivePassword);
      resp = await mypvitFetch(
        endpoint,
        {
          method: "GET",
          headers: {
            "X-Secret": secret,
            "Content-Type": "application/json",
          },
        },
        timeoutMs
      );
    }

    const rawText = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // format brut
    }

    const unwrapped =
      parsed &&
      !parsed.status &&
      parsed.data &&
      typeof parsed.data === "object"
        ? (parsed.data as MyPvitStatusResponse)
        : (parsed as MyPvitStatusResponse | null);

    return {
      ok: resp.ok,
      statusCode: resp.status,
      data: unwrapped,
      rawText,
    };
  };

  const candidates = [primaryId.trim()];
  if (fallbackId && fallbackId !== primaryId.trim()) {
    candidates.push(fallbackId);
  }

  let lastResult: { ok: boolean; statusCode: number; data: MyPvitStatusResponse | null; rawText: string } = {
    ok: false,
    statusCode: 0,
    data: null,
    rawText: "",
  };

  for (const candidate of candidates) {
    if (!candidate) continue;
    let res = await runSingleQuery(primaryStatusBase, candidate);
    if ((res.statusCode === 404 || res.statusCode === 405) && v2StatusBase) {
      res = await runSingleQuery(v2StatusBase, candidate);
    }
    lastResult = res;
    if (res.ok && res.data?.status) {
      return res;
    }
  }

  return lastResult;
}
