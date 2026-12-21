import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';
import { withGlobalLoading } from '../utils/loadingManager';

export interface SendInfobipOtpParams {
  phoneNumber: string;
  country?: string;
  mode?: 'REGISTER' | 'FORGOT_PASSWORD';
}

export interface SendInfobipOtpResponse {
  success: boolean;
  challengeId: string;
  channel: 'sms';
  status: string;
  country: string;
  operator?: string;
  maskedPhone: string;
  pinLength: number;
  cooldownSeconds: number;
}

export interface ResendInfobipOtpParams {
  challengeId: string;
}

export interface ResendInfobipOtpResponse {
  success: boolean;
  challengeId: string;
  channel: 'sms';
  status: string;
  cooldownSeconds: number;
}

export interface VerifyInfobipOtpParams {
  challengeId: string;
  code: string;
  mode: 'REGISTER' | 'FORGOT_PASSWORD';
}

export interface VerifyInfobipOtpResponse {
  success: boolean;
  verified: boolean;
  customToken: string;
  isNewUser: boolean;
  e164: string;
  country?: string;
}

export interface InfobipAdminConfig {
  baseUrl: string;
  maskedApiKey: string;
  hasApiKey: boolean;
  applicationId: string;
  messageId: string;
  senderId?: string;
  ncNeeded: boolean;
  pinLength: number;
  isLive: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  version: number;
}

export interface SaveInfobipAdminConfigParams {
  baseUrl?: string;
  apiKey?: string;
  applicationId?: string;
  messageId?: string;
  senderId?: string;
  ncNeeded?: boolean;
  pinLength?: number;
  isLive?: boolean;
}

export interface SetupInfobip2faParams {
  pinLength?: number;
  appName?: string;
}

export interface SetupInfobip2faResponse {
  success: boolean;
  applicationId: string;
  messageId: string;
  pinLength: number;
  message: string;
}

export interface TestInfobipOtpParams {
  testPhone: string;
  country?: string;
}

export interface TestInfobipOtpResponse {
  success: boolean;
  maskedTo: string;
  country: string;
  operator: string;
  channel: 'sms';
  status: string;
  ncStatus?: string | null;
  message: string;
}

/**
 * Envoie un code OTP par SMS via Infobip 2FA (retourne un challengeId opaque, jamais le pinId).
 */
export async function sendInfobipOtp(params: SendInfobipOtpParams): Promise<SendInfobipOtpResponse> {
  const fn = httpsCallable<SendInfobipOtpParams, SendInfobipOtpResponse>(functions, 'sendInfobipOtp');
  const res = await withGlobalLoading(fn(params), 'Envoi du code SMS...');
  return res.data;
}

/**
 * Renvoie le code OTP par SMS pour un challengeId actif (après expiration du délai).
 */
export async function resendInfobipOtp(params: ResendInfobipOtpParams): Promise<ResendInfobipOtpResponse> {
  const fn = httpsCallable<ResendInfobipOtpParams, ResendInfobipOtpResponse>(functions, 'resendInfobipOtp');
  const res = await withGlobalLoading(fn(params), 'Renvoi du code SMS...');
  return res.data;
}

/**
 * Valide le code OTP SMS via Infobip 2FA et récupère le Firebase Custom Token.
 */
export async function verifyInfobipOtp(params: VerifyInfobipOtpParams): Promise<VerifyInfobipOtpResponse> {
  const fn = httpsCallable<VerifyInfobipOtpParams, VerifyInfobipOtpResponse>(functions, 'verifyInfobipOtp');
  const res = await withGlobalLoading(fn(params), 'Vérification du code SMS...');
  return res.data;
}

/**
 * Récupère la configuration Infobip 2FA masquée (Super Admin uniquement).
 */
export async function getInfobipAdminConfig(): Promise<InfobipAdminConfig> {
  const fn = httpsCallable<void, InfobipAdminConfig>(functions, 'getInfobipAdminConfig');
  const res = await withGlobalLoading(fn(), 'Chargement configuration Infobip...');
  return res.data;
}

/**
 * Enregistre la configuration Infobip 2FA dans Firestore private_config/infobip (Super Admin uniquement).
 */
export async function saveInfobipAdminConfig(
  params: SaveInfobipAdminConfigParams
): Promise<{ success: boolean; message: string }> {
  const fn = httpsCallable<SaveInfobipAdminConfigParams, { success: boolean; message: string }>(
    functions,
    'saveInfobipAdminConfig'
  );
  const res = await withGlobalLoading(fn(params), 'Enregistrement Infobip...');
  return res.data;
}

/**
 * Crée automatiquement l'application 2FA et le modèle SMS sur Infobip via l'API officielle.
 */
export async function setupInfobip2faResources(
  params: SetupInfobip2faParams = {}
): Promise<SetupInfobip2faResponse> {
  const fn = httpsCallable<SetupInfobip2faParams, SetupInfobip2faResponse>(
    functions,
    'setupInfobip2faResources'
  );
  const res = await withGlobalLoading(fn(params), 'Initialisation 2FA Infobip...');
  return res.data;
}

/**
 * Déclenche un envoi SMS OTP de test vers un numéro autorisé (ex. Airtel Gabon / Moov Africa Gabon).
 */
export async function testInfobipOtpSend(params: TestInfobipOtpParams): Promise<TestInfobipOtpResponse> {
  const fn = httpsCallable<TestInfobipOtpParams, TestInfobipOtpResponse>(functions, 'testInfobipOtpSend');
  const res = await withGlobalLoading(fn(params), 'Envoi du SMS de test...');
  return res.data;
}

export interface SecurityAdminConfig {
  appCheckEnabled: boolean;
  appCheckSiteKey: string;
  fcmVapidKey?: string;
  allowedAuthCountries?: string[];
}

/**
 * Récupère la configuration Firebase App Check, la clé Web Push VAPID et les pays d'authentification autorisés (Super Admin uniquement).
 */
export async function getSecurityAdminConfig(): Promise<SecurityAdminConfig> {
  const fn = httpsCallable<void, SecurityAdminConfig>(functions, 'getSecurityAdminConfig');
  const res = await fn();
  return res.data;
}

/**
 * Met à jour App Check, la clé publique Web Push VAPID et les pays d'authentification autorisés (Super Admin uniquement).
 */
export async function saveSecurityAdminConfig(
  params: SecurityAdminConfig
): Promise<{
  success: boolean;
  appCheckEnabled: boolean;
  appCheckSiteKey: string;
  fcmVapidKey?: string;
  allowedAuthCountries?: string[];
}> {
  const fn = httpsCallable<
    SecurityAdminConfig,
    {
      success: boolean;
      appCheckEnabled: boolean;
      appCheckSiteKey: string;
      fcmVapidKey?: string;
      allowedAuthCountries?: string[];
    }
  >(functions, 'saveSecurityAdminConfig');
  const res = await withGlobalLoading(fn(params), 'Enregistrement sécurité & pays...');
  return res.data;
}
