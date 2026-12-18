import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { Step6Payment } from '../src/features/publish/components/Step6Payment';
import { formatFCFA } from '../src/utils/formatters';
import {
  DEFAULT_PAYMENT_GATEWAY,
  formatMyPvitCustomerNumber,
  generateMyPvitReference,
  buildMyPvitPaymentPayload,
  mapMyPvitResult,
  verifyMyPvitWebhookSignature,
  isMyPvitConfigured,
  resolveMyPvitSecret,
  clearMyPvitDynamicSecretCache,
  clearMyPvitConfigCache,
  clearGatewaySelectionCache,
} from '../functions/src/mypvit';

describe('Migration SingPay -> myPvit (Passerelle par défaut)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearMyPvitDynamicSecretCache();
    clearMyPvitConfigCache();
    clearGatewaySelectionCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('utilise myPvit comme passerelle par défaut et valide le format des requêtes REST', () => {
    expect(DEFAULT_PAYMENT_GATEWAY).toBe('mypvit');

    const ref = generateMyPvitReference('uid_sample_123', 'idempotency-key');
    expect(ref.length).toBeLessThanOrEqual(20);
    expect(ref).toMatch(/^[A-Za-z0-9]{1,20}$/);

    const payload = buildMyPvitPaymentPayload({
      amount: 29000,
      reference: ref,
      operator: 'MOOV_MONEY',
      rawDigits: '62112233',
      operationAccountCode: 'ACC_BIZBOOSTER',
      callbackUrlCode: 'CB_BIZBOOSTER',
    });

    expect(payload.service).toBe('RESTFUL');
    expect(payload.transaction_type).toBe('PAYMENT');
    expect(payload.operator_code).toBe('MOOV_MONEY');
    expect(payload.customer_account_number).toBe('062112233');
    expect(payload.owner_charge).toBe('CUSTOMER');
  });

  it('renouvelle X-Secret via /renew-secret et valide la signature webhook', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          operation_account_code: 'ACC_BIZBOOSTER',
          secret: 'sk_live_renewed_xyz',
          expires_in: 3600,
        }),
        { status: 200 }
      )) as any;

    const cfg = {
      operationAccountCode: 'ACC_BIZBOOSTER',
      codeUrlPayment: 'PAYCODE',
      codeUrlStatus: 'STATCODE',
      codeUrlSecret: 'SECCODE',
      secretPassword: 'secret-password',
      secretKey: '',
      callbackUrlCode: 'CBCODE',
      webhookSecret: '',
      isLive: true,
    };

    expect(isMyPvitConfigured(cfg)).toBe(true);
    const token = await resolveMyPvitSecret(cfg);
    expect(token).toBe('sk_live_renewed_xyz');

    expect(mapMyPvitResult({ status: 'AMBIGUOUS' }).status).toBe('PENDING');
    expect(mapMyPvitResult({ status: 'SUCCESS' }).status).toBe('SUCCESS');
    expect(
      verifyMyPvitWebhookSignature({
        rawBody: '{}',
        signatureHeader: 'invalid',
        timestampHeader: '123',
        secret: token,
      })
    ).toBe(false);
  });

  it('expose les fonctions myPvit et la rétrocompatibilité SingPay côté client', () => {
    const paymentSrc = fs.readFileSync(path.resolve('src/services/payment.ts'), 'utf-8');
    const singpayCompatSrc = fs.readFileSync(path.resolve('src/services/singpay.ts'), 'utf-8');
    const modalSrc = fs.readFileSync(path.resolve('src/components/MobilePaymentSimulator.tsx'), 'utf-8');
    const adminSrc = fs.readFileSync(path.resolve('src/components/AdminPanel.tsx'), 'utf-8');

    expect(paymentSrc).toContain("'initiatePayment'");
    expect(paymentSrc).toContain("'checkPaymentStatus'");
    expect(paymentSrc).toContain("'getPaymentGatewayCapabilities'");
    expect(paymentSrc).toContain('VISA_MASTERCARD: boolean');
    expect(paymentSrc).toContain('checkoutUrl?: string');
    expect(singpayCompatSrc).toContain("export * from './payment'");

    // MobilePaymentSimulator supporte Airtel Money + Moov Money + Visa/Mastercard avec myPvit par défaut et champ téléphone vide
    expect(modalSrc).toContain('getPaymentGatewayCapabilities');
    expect(modalSrc).toContain('MOOV_MONEY');
    expect(modalSrc).toContain('AIRTEL_MONEY');
    expect(modalSrc).toContain('VISA_MASTERCARD');
    expect(modalSrc).toContain('checkoutUrl');
    expect(modalSrc).toContain('disabled={!moovEnabled}');
    expect(modalSrc).toContain('disabled={!isGatewayLive}');
    expect(modalSrc).toContain('Les paiements ne sont pas encore effectuables pour le moment.');
    expect(modalSrc).toContain("useState('')");

    // AdminPanel gère myPvit multi-opérateurs, affiche correctement le curseur des toggles (relative) et permet de basculer
    expect(adminSrc).toContain('https://docs.mypvit.pro/fr');
    expect(adminSrc).toContain('operationAccountCode');
    expect(adminSrc).toContain('operationAccountCodeAirtel');
    expect(adminSrc).toContain('operationAccountCodeMoov');
    expect(adminSrc).toContain('operationAccountCodeVisa');
    expect(adminSrc).toContain('codeUrlLink');
    expect(adminSrc).toContain('successRedirectionUrlCode');
    expect(adminSrc).toContain('failedRedirectionUrlCode');
    expect(adminSrc).toContain('callbackUrlCode');
    expect(adminSrc).toContain('codeUrlPayment');
    expect(adminSrc).toContain('codeUrlStatus');
    expect(adminSrc).toContain('codeUrlSecret');
    expect(adminSrc).toContain('secretPassword');
    expect(adminSrc).toContain('defaultGateway');
    expect(adminSrc).toContain('testMyPvitSandboxPayment');
    expect(adminSrc.match(/relative shrink-0 w-11 h-6/g)?.length).toBe(2);

    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
    expect(appSrc).not.toContain('Libreville • Port-Gentil • Franceville • Oyem');

    const step6Html = renderToString(
      React.createElement(Step6Payment, {
        isExempt: false,
        totalBillCalculated: 5000,
        itemDescription: 'Publication Villa (7 jours)',
        preGeneratedAdId: 'ad_test_1',
        durationDays: 7,
        photoCount: 3,
        hasVideo: false,
        isBoostFeatured: false,
        requiresSubscription: false,
        selectedTierToBuy: 'PRO',
        onPaymentSuccess: () => {},
        onCancel: () => {},
        onPaymentPendingChange: () => {},
        isSubmitting: false,
      })
    );
    expect(step6Html).toContain('Airtel Money');
    expect(step6Html).toContain('Moov Money');
    expect(step6Html).toContain('Visa / Mastercard');
    expect(step6Html).toContain('Régler votre commande');
    expect(step6Html).toContain(formatFCFA(5000));
    expect(step6Html).not.toMatch(/mypvit/i);
    expect(step6Html).not.toMatch(/singpay/i);
    expect(step6Html).not.toMatch(/panneau admin/i);
  });
});
