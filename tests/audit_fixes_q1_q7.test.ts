import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  quoteOrder,
  PricingError,
  PriceContext,
  SUBSCRIPTION_QUOTAS,
  SUBSCRIPTION_BOOSTS,
} from '../functions/src/pricing';
import {
  resolvePushCategory,
  buildPushTargetUrl,
} from '../functions/src/notifications';

describe('Corrections Audit — Abonnements, Boosters & Notifications (Q1–Q7)', () => {
  const proActiveCtx: PriceContext = {
    isExempt: false,
    effectiveTier: 'PRO',
    subscriptionAgeDays: 3,
    hasFreeAdQuota: true,
    freeBoosts: 2,
  };

  it('Q3 (A) : autorise le renouvellement anticipé du même forfait (+30j, plein tarif)', () => {
    const q = quoteOrder('SUB_PRO', {}, proActiveCtx);
    expect(q.amount).toBe(29000);
    expect(q.metadata.subscriptionAction).toBe('RENEWAL');
    expect(q.metadata.boostsToCredit).toBe(SUBSCRIPTION_BOOSTS.PRO);
  });

  it('Q5 : proratise le surclassement < 7 jours (surplus prix, différentiel boosters, conserve échéance)', () => {
    const qElite = quoteOrder('SUB_ELITE', {}, proActiveCtx);
    expect(qElite.amount).toBe(59000 - 29000);
    expect(qElite.metadata.subscriptionAction).toBe('UPGRADE_SURPLUS');
    expect(qElite.metadata.keepExpiry).toBe(true);
    expect(qElite.metadata.boostsToCredit).toBe(
      SUBSCRIPTION_BOOSTS.ELITE - SUBSCRIPTION_BOOSTS.PRO
    );

    const qBiz = quoteOrder('SUB_BUSINESS', {}, proActiveCtx);
    expect(qBiz.amount).toBe(99000 - 29000);
    expect(qBiz.metadata.boostsToCredit).toBe(
      SUBSCRIPTION_BOOSTS.BUSINESS - SUBSCRIPTION_BOOSTS.PRO
    );
  });

  it('Q5 : surclassement > 7 jours facture plein tarif et crédite les boosters complets', () => {
    const q = quoteOrder('SUB_ELITE', {}, { ...proActiveCtx, subscriptionAgeDays: 10 });
    expect(q.amount).toBe(59000);
    expect(q.metadata.subscriptionAction).toBe('UPGRADE_FULL');
    expect(q.metadata.boostsToCredit).toBe(SUBSCRIPTION_BOOSTS.ELITE);
    expect(q.metadata.keepExpiry).toBeUndefined();
  });

  it('Q4 (A) : refuse le paiement direct d une rétrogradation de forfait', () => {
    expect(() =>
      quoteOrder('SUB_PRO', {}, { ...proActiveCtx, effectiveTier: 'BUSINESS' })
    ).toThrowError(PricingError);
  });

  it('Q6 (A) : signale le dépassement du plafond 20 boosters sur souscription et bloque le pack', () => {
    const nearCapCtx: PriceContext = {
      isExempt: false,
      effectiveTier: 'STANDARD',
      subscriptionAgeDays: 0,
      hasFreeAdQuota: false,
      freeBoosts: 17,
    };
    const qSub = quoteOrder('SUB_BUSINESS', {}, nearCapCtx);
    expect(qSub.metadata.boosterCapWarning).toBe(true);
    expect(qSub.metadata.boostsDropped).toBe(3);
    expect(qSub.metadata.boostsActuallyCredited).toBe(3);

    expect(() => quoteOrder('BOOST_5', {}, nearCapCtx)).toThrowError(PricingError);
  });

  it('ANOM-21 : SUBSCRIPTION_QUOTAS aligne VIP et VIP_EXEMPT à 10', () => {
    expect(SUBSCRIPTION_QUOTAS.VIP).toBe(10);
    expect(SUBSCRIPTION_QUOTAS.VIP_EXEMPT).toBe(10);
  });

  it('Q1 (C) : resolvePushCategory classe correctement chaque type de notification', () => {
    expect(resolvePushCategory('PAYMENT_SUCCESS')).toBe('payments');
    expect(resolvePushCategory('PAYMENT_FAILED')).toBe('payments');
    expect(resolvePushCategory('AD_VALIDATED')).toBe('ads');
    expect(resolvePushCategory('AD_REJECTED')).toBe('ads');
    expect(resolvePushCategory('EXTENSION_APPROVED')).toBe('ads');
    expect(resolvePushCategory('SUBSCRIPTION_EXPIRING_SOON')).toBe('subscriptions');
    expect(resolvePushCategory('AD_BOOST_EXPIRED')).toBe('subscriptions');
    expect(resolvePushCategory('ALERT_DIGEST')).toBe('alerts');
    expect(resolvePushCategory('JOB_APPLICATION_RECEIVED')).toBe('applications');
    expect(resolvePushCategory('COMPANY_INVITE')).toBe('applications');
    expect(resolvePushCategory('IDENTITY_VERIFIED')).toBe('account');
  });

  it('ANOM-07 : buildPushTargetUrl route correctement annonces, entreprises et abonnements', () => {
    expect(buildPushTargetUrl({ adId: 'ad_123' })).toBe('/?ad=ad_123');
    expect(buildPushTargetUrl({ companyId: 'comp_1', type: 'EMPLOYER_VERIFIED' })).toBe('/entreprise/comp_1');
    expect(buildPushTargetUrl({ type: 'SUBSCRIPTION_EXPIRED' })).toBe('/?tab=subscriptions');
    expect(buildPushTargetUrl({ type: 'ALERT_DIGEST' })).toBe('/?tab=notifications');
  });

  it('Q2 & ANOM-04 : InAppNotificationModal ne marque plus automatiquement lu au pop-in', () => {
    const content = fs.readFileSync(
      path.resolve(__dirname, '../src/components/InAppNotificationModal.tsx'),
      'utf-8'
    );
    const showNextSection = content.slice(content.indexOf('const showNext'), content.indexOf('const advanceAfterDelay'));
    expect(showNextSection).not.toContain('markUserNotificationRead');
  });

  it('ANOM-05 : App.tsx gère EMPLOYER_VERIFIED, COMPANY_INVITE et APPLICATION_STATUS_UPDATED', () => {
    const content = fs.readFileSync(path.resolve(__dirname, '../src/App.tsx'), 'utf-8');
    expect(content).toContain("notif.type === 'EMPLOYER_VERIFIED'");
    expect(content).toContain("notif.type === 'COMPANY_INVITE'");
    expect(content).toContain("notif.type === 'APPLICATION_STATUS_UPDATED'");
  });

  it('ANOM-06 & ANOM-13 : webPush mémorise le token local et MobilePaymentSimulator gère NEEDS_REVIEW', () => {
    const webPush = fs.readFileSync(path.resolve(__dirname, '../src/utils/webPush.ts'), 'utf-8');
    expect(webPush).toContain('getStoredFcmToken');
    expect(webPush).toContain('setStoredFcmToken');

    const paySim = fs.readFileSync(path.resolve(__dirname, '../src/components/MobilePaymentSimulator.tsx'), 'utf-8');
    expect(paySim).toContain("data.status === 'NEEDS_REVIEW'");
    expect(paySim).toContain("step === 'NEEDS_REVIEW'");
  });

  it('Q7 : expireAds recrédite les boosters actifs sur annonces quota gratuit suspendues', () => {
    const idx = fs.readFileSync(path.resolve(__dirname, '../functions/src/index.ts'), 'utf-8');
    expect(idx).toContain('refundedBoosts++');
    expect(idx).toContain('userExpireUpdate.freeBoostsRemaining = nextBoosts');
    expect(idx).toContain('userExpireUpdate.freeBoosts = nextBoosts');
  });
});
