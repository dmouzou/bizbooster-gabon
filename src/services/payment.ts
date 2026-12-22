import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './firebase';
import { PaymentOperator } from '../types';
import { withGlobalLoading } from '../utils/loadingManager';
import { ensureAppCheckReady } from '../utils/appCheck';

export type PaymentGatewayId = 'mypvit' | 'singpay';

export interface QuoteLine {
  label: string;
  amount: number;
}

export interface AppliedPromoSummary {
  id: string;
  kind: 'PROMOTION' | 'COUPON';
  name: string;
  code?: string;
  discountType: 'PERCENT' | 'FIXED_FCFA';
  discountValue: number;
  discountFcfa: number;
  originalAmount: number;
  finalAmount: number;
  applyToBaseOnly: boolean;
  isWelcomeFirst100?: boolean;
  overriddenCouponCode?: string;
  overrideNotice?: string;
}

export interface PreviewQuoteParams {
  productId: string;
  metadata?: Record<string, unknown>;
}

export interface PreviewQuoteResult {
  productId: string;
  amount: number;
  lines: QuoteLine[];
  metadata: Record<string, unknown>;
  appliedPromo?: AppliedPromoSummary | null;
}

export interface PaymentGatewayCapabilities {
  defaultGateway: PaymentGatewayId;
  isLive: boolean;
  operators: {
    AIRTEL_MONEY: boolean;
    MOOV_MONEY: boolean;
    VISA_MASTERCARD: boolean;
  };
}

export interface PaymentInitiateParams {
  productId: string;
  metadata?: Record<string, unknown>;
  phoneNumber?: string;
  operator?: PaymentOperator;
  idempotencyKey?: string;
  // Options de compatibilité rétroactive
  amount?: number;
  itemDescription?: string;
}

export interface PaymentInitiateResult {
  reference: string;
  amount: number;
  expiresAt: string;
  lines: QuoteLine[];
  operator: PaymentOperator;
  gateway?: PaymentGatewayId;
  status?: string;
  checkoutUrl?: string;
}

export interface PaymentStatusResult {
  status: 'INITIATING' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED' | 'NEEDS_REVIEW';
  result?: string;
  providerStatus?: string;
  singpayStatus?: string;
  failureReason?: string;
  transactionId?: string;
  reference?: string;
  gateway?: PaymentGatewayId;
  message?: string;
  amount?: number;
  attributed?: boolean;
}

/**
 * Récupère les capacités publiques de la passerelle de paiement active (myPvit par défaut).
 */
export async function getPaymentGatewayCapabilities(): Promise<PaymentGatewayCapabilities> {
  const callable = httpsCallable<void, PaymentGatewayCapabilities>(
    functions,
    'getPaymentGatewayCapabilities'
  );
  const response = await callable();
  return response.data;
}

/**
 * Prévisualisation officielle du devis calculé par le serveur (Phase 8.1).
 */
export async function previewQuote(params: PreviewQuoteParams): Promise<PreviewQuoteResult> {
  const preCheck = await ensureAppCheckReady(auth.app, db);
  if (preCheck.enabled && !preCheck.ready) {
    throw new Error(preCheck.errorMessage || 'Vérification anti-robot App Check requise.');
  }
  const callable = httpsCallable<PreviewQuoteParams, PreviewQuoteResult>(
    functions,
    'previewQuote'
  );
  const response = await withGlobalLoading(callable(params), 'Calcul du tarif...');
  return response.data;
}

/**
 * Déclenche un prélèvement USSD Push officiel via la passerelle active (myPvit par défaut, Airtel Money & Moov Money).
 */
export async function initiatePayment(params: PaymentInitiateParams): Promise<PaymentInitiateResult> {
  const preCheck = await ensureAppCheckReady(auth.app, db);
  if (preCheck.enabled && !preCheck.ready) {
    throw new Error(preCheck.errorMessage || 'Vérification anti-robot App Check requise.');
  }
  const callable = httpsCallable<PaymentInitiateParams, PaymentInitiateResult>(
    functions,
    'initiatePayment'
  );
  const response = await withGlobalLoading(callable(params), 'Initialisation du paiement...');
  return response.data;
}

/**
 * Interroge le statut réel de la transaction auprès du serveur et de la passerelle active.
 */
export async function pollPaymentStatus(params: {
  reference: string;
  transactionId?: string;
}): Promise<PaymentStatusResult> {
  const callable = httpsCallable<{ reference: string }, PaymentStatusResult>(
    functions,
    'checkPaymentStatus'
  );
  const response = await callable(params);
  return response.data;
}

/**
 * Rattache un paiement AD_PUBLISH validé à une annonce en attente de paiement (P3 / P10).
 */
export async function attachAdPayment(params: {
  adId: string;
  paymentReference: string;
}): Promise<{ success: boolean; adId: string; status: string }> {
  const callable = httpsCallable<
    { adId: string; paymentReference: string },
    { success: boolean; adId: string; status: string }
  >(functions, 'attachAdPayment');
  const response = await withGlobalLoading(callable(params), 'Validation du paiement...');
  return response.data;
}
