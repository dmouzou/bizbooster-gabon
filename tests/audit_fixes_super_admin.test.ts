import { describe, it, expect } from 'vitest';
import { quoteOrder, type PriceContext, type PromotionRule } from '../functions/src/pricing';

const baseCtx: PriceContext = {
  isExempt: false,
  effectiveTier: 'STANDARD',
  subscriptionAgeDays: 0,
  hasFreeAdQuota: false,
  freeBoosts: 0,
  nowMs: Date.parse('2026-12-22T10:00:00.000Z'),
};

describe('Audit Super Admin — Correctifs Promotions & Coupons (Q-02 A, Q-03 B)', () => {
  it('Q-02 (A) : conserve la meilleure remise unique et renvoie overrideNotice quand une promo auto dépasse un coupon valide', () => {
    const autoPromo: PromotionRule = {
      id: 'auto_60',
      kind: 'PROMOTION',
      name: 'Promo Lancement -60%',
      discountType: 'PERCENT',
      discountValue: 60,
      scopes: ['AD_PUBLISH'],
      applyToBaseOnly: true,
      isActive: true,
    };
    const coupon: PromotionRule = {
      id: 'coup_10',
      kind: 'COUPON',
      name: 'Coupon -10%',
      code: 'PROMO10',
      discountType: 'PERCENT',
      discountValue: 10,
      scopes: ['AD_PUBLISH'],
      applyToBaseOnly: false,
      isActive: true,
    };

    const q = quoteOrder(
      'AD_PUBLISH',
      { adId: 'ad_test_1', durationDays: 30, photoCount: 3, couponCode: 'PROMO10' },
      { ...baseCtx, activePromotions: [autoPromo], requestedCoupon: coupon }
    );

    expect(q.appliedPromo?.id).toBe('auto_60');
    expect(q.appliedPromo?.overriddenCouponCode).toBe('PROMO10');
    expect(q.appliedPromo?.overrideNotice).toContain('PROMO10');
    expect(q.appliedPromo?.overrideNotice).toContain('Promo Lancement -60%');
    // 9500 - 60% = 3800
    expect(q.amount).toBe(3800);
  });

  it('Q-03 (B) : les comptes déjà inscrits à welcome_first_100 conservent leur taux initial figé (welcomePromoDiscountPercent)', () => {
    const welcomePromoModified: PromotionRule = {
      id: 'welcome_first_100',
      kind: 'PROMOTION',
      name: 'Offre de Bienvenue',
      discountType: 'PERCENT',
      discountValue: 20, // Taux modifié ultérieurement par le Super Admin
      scopes: ['AD_PUBLISH'],
      applyToBaseOnly: true,
      isActive: true,
      isWelcomeFirst100: true,
    };

    const q = quoteOrder(
      'AD_PUBLISH',
      { adId: 'ad_test_2', durationDays: 30, photoCount: 3 },
      {
        ...baseCtx,
        welcomePromoEligible: true,
        welcomePromoRemainingAds: 2,
        welcomePromoDiscountPercent: 60, // Taux figé lors de l'inscription
        activePromotions: [welcomePromoModified],
      }
    );

    expect(q.appliedPromo?.discountValue).toBe(60);
    expect(q.appliedPromo?.discountFcfa).toBe(5700);
    expect(q.amount).toBe(3800);
  });
});
