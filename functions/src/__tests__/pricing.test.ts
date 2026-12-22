import { describe, it, expect } from "vitest";
import {
  quoteOrder,
  findReactivationTier,
  PricingError,
  PriceContext,
  PromotionRule,
} from "../pricing";

describe("Tarification serveur durcie (pricing.ts)", () => {
  const baseStandardCtx: PriceContext = {
    isExempt: false,
    effectiveTier: "STANDARD",
    subscriptionAgeDays: 0,
    hasFreeAdQuota: false,
    freeBoosts: 0,
  };

  // 1. Prolongation de 100000 jours : Rejetée (« Durée de prolongation non proposée. »)
  it("rejette une prolongation de 100000 jours", () => {
    expect(() =>
      quoteOrder(
        "AD_EXTEND",
        { adId: "ad_123", days: 100000 },
        baseStandardCtx
      )
    ).toThrowError(PricingError);
  });

  // 2. Prolongation 30 jours, Standard / Pro : 9500 / 7125 (remise Pro de 25 %)
  it("calcule la prolongation 30 jours pour Standard (9500) et Pro (7125)", () => {
    const qStandard = quoteOrder(
      "AD_EXTEND",
      { adId: "ad_123", days: 30 },
      baseStandardCtx
    );
    expect(qStandard.amount).toBe(9500);

    const proCtx: PriceContext = {
      ...baseStandardCtx,
      effectiveTier: "PRO",
    };
    const qPro = quoteOrder(
      "AD_EXTEND",
      { adId: "ad_123", days: 30 },
      proCtx
    );
    expect(qPro.amount).toBe(7125);
  });

  // 3. Prolongation 365 jours sur une annonce avec 10 jours restants : Rejetée (plafond de 365 jours de validité)
  it("rejette une prolongation de 365 jours sur une annonce avec 10 jours restants", () => {
    const ctxWith10Days: PriceContext = {
      ...baseStandardCtx,
      adRemainingDays: 10,
    };
    expect(() =>
      quoteOrder(
        "AD_EXTEND",
        { adId: "ad_123", days: 365 },
        ctxWith10Days
      )
    ).toThrowError("Une annonce ne peut pas dépasser 365 jours de validité.");
  });

  // 4. Publication 3 jours, 3 photos, sans quota : 1500
  it("calcule la publication 3 jours, 3 photos sans quota à 1500 FCFA", () => {
    const q = quoteOrder(
      "AD_PUBLISH",
      { adId: "ad_123", durationDays: 3, photoCount: 3 },
      baseStandardCtx
    );
    expect(q.amount).toBe(1500);
  });

  // 5. Publication avec durée 3650 : Rejetée
  it("rejette une publication avec une durée inconnue (3650)", () => {
    expect(() =>
      quoteOrder(
        "AD_PUBLISH",
        { adId: "ad_123", durationDays: 3650 },
        baseStandardCtx
      )
    ).toThrowError("Durée de publication non proposée.");
  });

  // 6. Publication sur quota gratuit, 5 photos, vidéo, boost, durée 30 jours :
  // 8000 (2 photos en plus 1000, vidéo 2000, boost 5000)
  it("calcule publication sur quota avec 5 photos, vidéo, boost à 8000 FCFA", () => {
    const ctxQuota: PriceContext = {
      ...baseStandardCtx,
      hasFreeAdQuota: true,
    };
    const q = quoteOrder(
      "AD_PUBLISH",
      {
        adId: "ad_123",
        durationDays: 30,
        photoCount: 5,
        hasVideo: true,
        withBoost: true,
      },
      ctxQuota
    );
    expect(q.amount).toBe(8000);
  });

  // 7. Publication sur quota gratuit avec un boost gratuit en solde :
  // 0, source de boost FREE_BALANCE
  it("calcule publication sur quota avec boost en solde à 0 FCFA et source FREE_BALANCE", () => {
    const ctxFreeBoost: PriceContext = {
      ...baseStandardCtx,
      hasFreeAdQuota: true,
      freeBoosts: 1,
    };
    const q = quoteOrder(
      "AD_PUBLISH",
      {
        adId: "ad_123",
        durationDays: 30,
        photoCount: 3,
        hasVideo: false,
        withBoost: true,
      },
      ctxFreeBoost
    );
    expect(q.amount).toBe(0);
    expect(q.metadata.boostSource).toBe("FREE_BALANCE");
  });

  // 8. Pro vers Elite dans les 7 jours (3e jour) / après 20 jours : 30000 / 59000
  it("calcule la mise à niveau Pro vers Elite à 30000 sous 7 jours et 59000 après", () => {
    const ctxUnder7Days: PriceContext = {
      ...baseStandardCtx,
      effectiveTier: "PRO",
      subscriptionAgeDays: 3,
    };
    const qUnder7 = quoteOrder("SUB_ELITE", {}, ctxUnder7Days);
    expect(qUnder7.amount).toBe(30000);

    const ctxAfter20Days: PriceContext = {
      ...baseStandardCtx,
      effectiveTier: "PRO",
      subscriptionAgeDays: 20,
    };
    const qAfter20 = quoteOrder("SUB_ELITE", {}, ctxAfter20Days);
    expect(qAfter20.amount).toBe(59000);
  });

  // 9. Business vers Pro : Rejeté (forfait identique ou inférieur)
  it("rejette le changement Business vers Pro", () => {
    const ctxBusiness: PriceContext = {
      ...baseStandardCtx,
      effectiveTier: "BUSINESS",
      subscriptionAgeDays: 5,
    };
    expect(() =>
      quoteOrder("SUB_PRO", {}, ctxBusiness)
    ).toThrowError("Ce forfait est inférieur à votre forfait actif. Utilisez la rétrogradation en fin de période.");
  });

  // 10. Pack 10 boosters avec 18 déjà en solde : Rejeté (plafond de 20)
  it("rejette l'achat d'un Pack 10 boosters si 18 déjà en solde", () => {
    const ctx18Boosts: PriceContext = {
      ...baseStandardCtx,
      freeBoosts: 18,
    };
    expect(() =>
      quoteOrder("BOOST_10", {}, ctx18Boosts)
    ).toThrowError(/Plafond de 20 boosters/);
  });

  // 11. Boost unitaire sans annonce : Rejeté
  it("rejette un boost unitaire sans annonce", () => {
    expect(() =>
      quoteOrder("BOOST_SINGLE", {}, baseStandardCtx)
    ).toThrowError("Annonce requise pour un boost unitaire.");
  });

  // 12. Utilisateur exempté : 0 (plafond unifié à 5 photos)
  it("accorde la gratuité totale (0 FCFA) à un utilisateur exempté", () => {
    const ctxExempt: PriceContext = {
      ...baseStandardCtx,
      isExempt: true,
    };
    const q = quoteOrder(
      "AD_PUBLISH",
      {
        adId: "ad_123",
        durationDays: 30,
        photoCount: 5,
        hasVideo: true,
        withBoost: true,
      },
      ctxExempt
    );
    expect(q.amount).toBe(0);
  });

  it("rejette plus de 5 photos pour une publication", () => {
    expect(() =>
      quoteOrder(
        "AD_PUBLISH",
        {
          adId: "ad_123",
          durationDays: 30,
          photoCount: 6,
        },
        baseStandardCtx
      )
    ).toThrowError(/Entre 0 et 5 photos autorisées/);
  });

  // 13. Produit inconnu : Rejeté
  it("rejette un produit inconnu", () => {
    expect(() =>
      quoteOrder("UNKNOWN_PRODUCT", {}, baseStandardCtx)
    ).toThrowError("Produit inconnu.");
  });

  // 14. Réactivation d'une annonce en pause (AD_REACTIVATE)
  describe("AD_REACTIVATE (palier immédiatement supérieur + médias Standard)", () => {
    it("sélectionne le palier standard immédiatement supérieur selon les jours restants", () => {
      expect(findReactivationTier(0)).toEqual({ days: 3, price: 1500 });
      expect(findReactivationTier(2)).toEqual({ days: 3, price: 1500 });
      expect(findReactivationTier(3)).toEqual({ days: 3, price: 1500 });
      expect(findReactivationTier(5)).toEqual({ days: 7, price: 3000 });
      expect(findReactivationTier(12)).toEqual({ days: 15, price: 5500 });
      expect(findReactivationTier(22)).toEqual({ days: 30, price: 9500 });
      expect(findReactivationTier(45)).toEqual({ days: 60, price: 16000 });
    });

    it("ajoute les suppléments Standard (>3 photos à 500 FCFA + vidéo à 2000 FCFA)", () => {
      const ctxPaused: PriceContext = {
        ...baseStandardCtx,
        adFrozenRemainingDays: 10,
        adPhotoCount: 5,
        adHasVideo: true,
      };
      // 10j -> palier 15j (5500) + 2 photos en plus (1000) + vidéo (2000) = 8500
      const q = quoteOrder("AD_REACTIVATE", { adId: "ad_paused_1" }, ctxPaused);
      expect(q.amount).toBe(8500);
      expect(q.metadata.remainingDays).toBe(10);
      expect(q.metadata.billedTierDays).toBe(15);
      expect(q.lines).toHaveLength(3);
    });

    it("facture uniquement le palier si <= 3 photos et sans vidéo", () => {
      const ctxPaused: PriceContext = {
        ...baseStandardCtx,
        adFrozenRemainingDays: 6,
        adPhotoCount: 3,
        adHasVideo: false,
      };
      // 6j -> palier 7j (3000)
      const q = quoteOrder("AD_REACTIVATE", { adId: "ad_paused_2" }, ctxPaused);
      expect(q.amount).toBe(3000);
      expect(q.lines).toHaveLength(1);
    });
  });

  // 15. Promotions automatiques (100 premiers comptes -60% frais de base) & Coupons
  describe("Promotions automatiques et Codes Coupons", () => {
    const welcomePromoRule: PromotionRule = {
      id: "welcome_first_100",
      kind: "PROMOTION",
      name: "Offre de Bienvenue — 100 Premiers Comptes",
      discountType: "PERCENT",
      discountValue: 60,
      scopes: ["AD_PUBLISH"],
      applyToBaseOnly: true,
      isActive: true,
      isWelcomeFirst100: true,
      maxUsesPerUser: 3,
    };

    it("applique -60% uniquement sur les frais de publication de base (hors photos, vidéo et boost)", () => {
      const ctxWelcome: PriceContext = {
        ...baseStandardCtx,
        welcomePromoEligible: true,
        welcomePromoRemainingAds: 3,
        activePromotions: [welcomePromoRule],
      };

      // 30j base = 9500 ; +2 photos = 1000 ; vidéo = 2000 ; boost = 5000 -> total brut = 17500
      // -60% sur 9500 = 5700 -> net = 11800
      const q = quoteOrder(
        "AD_PUBLISH",
        {
          adId: "ad_promo_1",
          durationDays: 30,
          photoCount: 5,
          hasVideo: true,
          withBoost: true,
        },
        ctxWelcome
      );
      expect(q.amount).toBe(11800);
      expect(q.appliedPromo?.discountFcfa).toBe(5700);
      expect(q.appliedPromo?.isWelcomeFirst100).toBe(true);
      expect(q.metadata.appliedPromoId).toBe("welcome_first_100");
    });

    it("n'applique pas l'offre bienvenue si le quota de 3 annonces est épuisé ou si la promo est en pause", () => {
      const ctxExhausted: PriceContext = {
        ...baseStandardCtx,
        welcomePromoEligible: true,
        welcomePromoRemainingAds: 0,
        activePromotions: [welcomePromoRule],
      };
      const q1 = quoteOrder(
        "AD_PUBLISH",
        { adId: "ad_promo_2", durationDays: 30, photoCount: 3 },
        ctxExhausted
      );
      expect(q1.amount).toBe(9500);
      expect(q1.appliedPromo).toBeUndefined();

      const ctxPaused: PriceContext = {
        ...baseStandardCtx,
        welcomePromoEligible: true,
        welcomePromoRemainingAds: 2,
        activePromotions: [{ ...welcomePromoRule, isActive: false }],
      };
      const q2 = quoteOrder(
        "AD_PUBLISH",
        { adId: "ad_promo_3", durationDays: 30, photoCount: 3 },
        ctxPaused
      );
      expect(q2.amount).toBe(9500);
    });

    it("applique un code coupon valide (fixe ou %) et choisit la meilleure remise sans cumuler", () => {
      const couponFixe: PromotionRule = {
        id: "coupon_gabon2000",
        kind: "COUPON",
        name: "Coupon Lancement",
        code: "GABON2000",
        discountType: "FIXED_FCFA",
        discountValue: 2000,
        scopes: ["AD_PUBLISH", "AD_EXTEND"],
        applyToBaseOnly: false,
        isActive: true,
        maxUsesPerUser: 1,
      };

      const ctxCoupon: PriceContext = {
        ...baseStandardCtx,
        welcomePromoEligible: true,
        welcomePromoRemainingAds: 2,
        activePromotions: [welcomePromoRule],
        requestedCoupon: couponFixe,
      };

      // Sur 30j (9500 base): -60% bienvenue = 5700 > 2000 coupon -> choisit 5700 sans cumuler
      const qBestAuto = quoteOrder(
        "AD_PUBLISH",
        { adId: "ad_c_1", durationDays: 30, couponCode: "GABON2000" },
        ctxCoupon
      );
      expect(qBestAuto.amount).toBe(3800);
      expect(qBestAuto.appliedPromo?.id).toBe("welcome_first_100");

      // Sur 3j (1500 base): -60% bienvenue = 900 < 1500 (plafonné du coupon 2000) -> choisit le coupon
      const qBestCoupon = quoteOrder(
        "AD_PUBLISH",
        { adId: "ad_c_2", durationDays: 3, couponCode: "GABON2000" },
        ctxCoupon
      );
      expect(qBestCoupon.amount).toBe(0);
      expect(qBestCoupon.appliedPromo?.id).toBe("coupon_gabon2000");
    });

    it("rejette un coupon expiré, hors portée, ou ayant dépassé son plafond par utilisateur", () => {
      const nowMs = Date.UTC(2026, 11, 20);
      const expiredCoupon: PromotionRule = {
        id: "coupon_exp",
        kind: "COUPON",
        name: "Expiré",
        code: "OLD10",
        discountType: "PERCENT",
        discountValue: 10,
        scopes: ["ALL"],
        isActive: true,
        endsAt: new Date(nowMs - 3600_000).toISOString(),
      };

      expect(() =>
        quoteOrder(
          "AD_PUBLISH",
          { adId: "ad_x", durationDays: 30, couponCode: "OLD10" },
          { ...baseStandardCtx, requestedCoupon: expiredCoupon, nowMs }
        )
      ).toThrowError("Ce code promo a expiré.");

      const usedUpCoupon: PromotionRule = {
        id: "coupon_used",
        kind: "COUPON",
        name: "Déjà utilisé",
        code: "ONCE50",
        discountType: "PERCENT",
        discountValue: 50,
        scopes: ["AD_PUBLISH"],
        isActive: true,
        maxUsesPerUser: 1,
      };

      expect(() =>
        quoteOrder(
          "AD_PUBLISH",
          { adId: "ad_y", durationDays: 30, couponCode: "ONCE50" },
          {
            ...baseStandardCtx,
            requestedCoupon: usedUpCoupon,
            promoUsageCounts: { coupon_used: 1 },
          }
        )
      ).toThrowError(/nombre maximum de fois/);
    });
  });
});
