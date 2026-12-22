/**
 * Tarification officielle côté serveur (BizBooster Gabon).
 *
 * Principe : le client ne fournit que des INTENTIONS (produit, durée, nombre
 * de photos...). Chaque valeur est validée contre une liste blanche, et le
 * serveur renvoie une version assainie des métadonnées. Seule cette version
 * assainie est ensuite stockée dans le document payments et utilisée pour
 * l'attribution des avantages. Rien de ce que le client envoie n'est recopié
 * tel quel.
 */

export class PricingError extends Error {
  /**
   * @param {string} message Message affichable à l'utilisateur.
   */
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

export const SUBSCRIPTION_PRICES: Record<string, number> = {
  PRO: 29000,
  ELITE: 59000,
  BUSINESS: 99000,
};

export const TIER_RANK: Record<string, number> = {
  STANDARD: 0,
  PRO: 1,
  ELITE: 2,
  BUSINESS: 3,
};

export const SUBSCRIPTION_BOOSTS: Record<string, number> = {
  PRO: 1,
  ELITE: 3,
  BUSINESS: 6,
};

// Table des quotas d'annonces gratuites (Phase 7 - Décision D3: Standard = 0)
export const SUBSCRIPTION_QUOTAS: Record<string, number> = {
  STANDARD: 0,
  PRO: 4,
  ELITE: 7,
  BUSINESS: 10,
  VIP: 10,
  VIP_EXEMPT: 10,
};

export const BOOST_PRICE = 5000;

export const BOOST_PRODUCTS: Record<string, {price: number; boosts: number}> = {
  BOOST_SINGLE: {price: 5000, boosts: 1},
  BOOST_5: {price: 15000, boosts: 5},
  BOOST_10: {price: 25000, boosts: 10},
};

export const PRICING_DURATIONS: Record<number, number> = {
  3: 1500,
  7: 3000,
  15: 5500,
  30: 9500,
  60: 16000,
};

export const EXTENSION_PRICES: Record<number, number> = {
  7: 3000,
  15: 5500,
  30: 9500,
  60: 16000,
  90: 22000,
  180: 40000,
  365: 75000,
};

export const REACTIVATION_TIERS: Array<{days: number; price: number}> = [
  {days: 3, price: 1500},
  {days: 7, price: 3000},
  {days: 15, price: 5500},
  {days: 30, price: 9500},
  {days: 60, price: 16000},
  {days: 90, price: 22000},
  {days: 180, price: 40000},
  {days: 365, price: 75000},
];

export const MAX_PHOTOS = 5;
export const MAX_BOOSTS = 20;
export const MAX_VALIDITY_DAYS = 365;
export const UPGRADE_SURPLUS_WINDOW_DAYS = 7;
export const EXTRA_PHOTO_PRICE = 500;

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const PRODUCT_ALIASES: Record<string, string> = {
  PRO: "SUB_PRO",
  ELITE: "SUB_ELITE",
  BUSINESS: "SUB_BUSINESS",
  SINGLE: "BOOST_SINGLE",
};

export type PromotionScope =
  | "AD_PUBLISH"
  | "AD_EXTEND"
  | "AD_REACTIVATE"
  | "SUBSCRIPTION"
  | "BOOST"
  | "ALL";

export type DiscountType = "PERCENT" | "FIXED_FCFA";

export interface PromotionRule {
  id: string;
  kind: "PROMOTION" | "COUPON";
  name: string;
  code?: string;
  discountType: DiscountType;
  discountValue: number;
  scopes: PromotionScope[];
  applyToBaseOnly?: boolean;
  isActive: boolean;
  isWelcomeFirst100?: boolean;
  maxTotalUses?: number | null;
  maxUsesPerUser?: number | null;
  currentUsesCount?: number;
  minAmountFcfa?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface AppliedPromoSummary {
  id: string;
  kind: "PROMOTION" | "COUPON";
  name: string;
  code?: string;
  discountType: DiscountType;
  discountValue: number;
  discountFcfa: number;
  originalAmount: number;
  finalAmount: number;
  applyToBaseOnly: boolean;
  isWelcomeFirst100?: boolean;
  /** Q-02 (A) : Message explicite si une promo auto a dépassé un coupon saisi. */
  overriddenCouponCode?: string;
  overrideNotice?: string;
}

export interface PriceContext {
  /** Partenaire VIP exonéré : montant forcé à 0. */
  isExempt: boolean;
  /** Palier réellement actif (expiration déjà appliquée). */
  effectiveTier: string;
  /** Ancienneté de l'abonnement actif en jours (0 si aucun). */
  subscriptionAgeDays: number;
  /** Vrai si consumedFreeAdsCount < quota du palier effectif. */
  hasFreeAdQuota: boolean;
  /** Solde actuel de boosters offerts. */
  freeBoosts: number;
  /** AD_EXTEND : jours restants de l'annonce ciblée. */
  adRemainingDays?: number;
  /** AD_REACTIVATE : jours restants gelés entre suspendedAt et expiresAt. */
  adFrozenRemainingDays?: number;
  /** AD_REACTIVATE : nombre de photos enregistrées sur l'annonce. */
  adPhotoCount?: number;
  /** AD_REACTIVATE : présence d'une vidéo sur l'annonce. */
  adHasVideo?: boolean;
  /** Offre de bienvenue 100 premiers comptes verrouillée à l'inscription. */
  welcomePromoEligible?: boolean;
  /** Nombre d'annonces restantes avec -60% (0..3). */
  welcomePromoRemainingAds?: number;
  /** Q-03 (B) : Pourcentage initial verrouillé lors de l'inscription du compte. */
  welcomePromoDiscountPercent?: number;
  /** Nombre d'utilisations par ID de promotion/coupon pour cet utilisateur. */
  promoUsageCounts?: Record<string, number>;
  /** Promotions automatiques actives chargées côté serveur. */
  activePromotions?: PromotionRule[];
  /** Coupon demandé par l'utilisateur (résolu côté serveur). */
  requestedCoupon?: PromotionRule | null;
  /** Erreur de recherche si un code coupon inexistant a été fourni. */
  couponLookupError?: string | null;
  /** Horodatage courant optionnel pour tests déterministes. */
  nowMs?: number;
}

export interface QuoteLine {
  label: string;
  amount: number;
}

export interface Quote {
  productId: string;
  amount: number;
  /** Métadonnées assainies : seule source autorisée pour l'attribution. */
  metadata: Record<string, unknown>;
  lines: QuoteLine[];
  /** Résumé de promotion/coupon appliqué (si applicable). */
  appliedPromo?: AppliedPromoSummary;
}

/**
 * Nombre de photos incluses par palier.
 * @param {string} [tier] Le palier de souscription.
 * @return {number} Nombre de photos gratuites incluses.
 */
export function getTierFreePhotosCount(tier?: string): number {
  switch (tier) {
  case "BUSINESS":
    return 5;
  case "ELITE":
    return 4;
  default:
    return 3;
  }
}

/**
 * @param {unknown} v Valeur brute.
 * @param {string} label Libellé pour le message d'erreur.
 * @return {string} Identifiant validé.
 */
function cleanId(v: unknown, label: string): string {
  const s = typeof v === "string" ? v : "";
  if (!ID_RE.test(s)) throw new PricingError(`${label} invalide.`);
  return s;
}

/**
 * @param {unknown} raw Identifiant produit brut.
 * @return {string} Identifiant canonique.
 */
function canonicalProductId(raw: unknown): string {
  if (typeof raw !== "string" || !raw) {
    throw new PricingError("Produit requis.");
  }
  return PRODUCT_ALIASES[raw] || raw;
}

/**
 * @param {string} tier Palier visé.
 * @param {PriceContext} ctx Contexte utilisateur.
 * @param {string} productId Identifiant du produit.
 * @return {Quote} Devis de l'abonnement (surplus si surclassement < 7 jours).
 */
function quoteSubscription(
  tier: string,
  ctx: PriceContext,
  productId: string
): Quote {
  const price = SUBSCRIPTION_PRICES[tier];
  if (!price) throw new PricingError("Forfait inconnu.");
  const target = TIER_RANK[tier];
  const current = TIER_RANK[ctx.effectiveTier] ?? 0;

  // Rétrogradation : uniquement via programmation de fin de cycle (Q4)
  if (current > 0 && target < current) {
    throw new PricingError(
      "Ce forfait est inférieur à votre forfait actif. Utilisez la rétrogradation en fin de période."
    );
  }

  const isRenewal = current > 0 && target === current;
  const inSurplusWindow =
    current > 0 &&
    target > current &&
    ctx.subscriptionAgeDays <= UPGRADE_SURPLUS_WINDOW_DAYS;

  const amount = inSurplusWindow ?
    price - SUBSCRIPTION_PRICES[ctx.effectiveTier] :
    price;

  // Q5 : Surclassement < 7 jours => proratisation (on crédite uniquement le différentiel de boosters
  // et on conserve la date de fin initiale).
  const subscriptionAction = isRenewal ?
    "RENEWAL" :
    inSurplusWindow ?
      "UPGRADE_SURPLUS" :
      current > 0 ?
        "UPGRADE_FULL" :
        "NEW";

  const targetBoosts = SUBSCRIPTION_BOOSTS[tier] ?? 1;
  const currentBoosts = SUBSCRIPTION_BOOSTS[ctx.effectiveTier] ?? 0;
  const boostsToCredit = inSurplusWindow ?
    Math.max(0, targetBoosts - currentBoosts) :
    targetBoosts;

  // Q6 (A) : Signalement clair avant paiement si le plafond de 20 boosters sera dépassé
  const boostsTotal = ctx.freeBoosts + boostsToCredit;
  const boosterCapWarning = boostsTotal > MAX_BOOSTS;
  const boostsDropped = Math.max(0, boostsTotal - MAX_BOOSTS);
  const boostsActuallyCredited = Math.max(0, MAX_BOOSTS - ctx.freeBoosts);

  const label = isRenewal ?
    `Renouvellement ${tier} (+30 jours)` :
    inSurplusWindow ?
      `Surclassement vers ${tier} (surplus 1re semaine, proratisé)` :
      `Abonnement ${tier} (30 jours)`;

  return {
    productId,
    amount,
    metadata: {
      tier,
      subscriptionAction,
      boostsToCredit,
      ...(inSurplusWindow ? {keepExpiry: true} : {}),
      ...(boosterCapWarning ? {
        boosterCapWarning: true,
        boostsDropped,
        boostsActuallyCredited,
      } : {}),
    },
    lines: [{label, amount}],
  };
}

/**
 * @param {string} productId Produit boost canonique.
 * @param {Record<string, unknown>} meta Métadonnées brutes.
 * @param {PriceContext} ctx Contexte utilisateur.
 * @return {Quote} Devis du boost ou du pack.
 */
function quoteBoost(
  productId: string,
  meta: Record<string, unknown>,
  ctx: PriceContext
): Quote {
  const def = BOOST_PRODUCTS[productId];
  const hasAd = meta.adId !== undefined && meta.adId !== null &&
    meta.adId !== "";
  const adId = hasAd ? cleanId(meta.adId, "Annonce") : undefined;
  if (productId === "BOOST_SINGLE" && !adId) {
    throw new PricingError("Annonce requise pour un boost unitaire.");
  }
  // Un boost est consommé immédiatement sur l'annonce, le reste est crédité.
  const credited = adId ? def.boosts - 1 : def.boosts;
  if (ctx.freeBoosts + credited > MAX_BOOSTS) {
    throw new PricingError(
      `Plafond de ${MAX_BOOSTS} boosters : vous en avez déjà ` +
      `${ctx.freeBoosts}. Utilisez-les avant d'en acheter.`
    );
  }
  return {
    productId,
    amount: def.price,
    metadata: adId ? {adId, boosts: def.boosts} : {boosts: def.boosts},
    lines: [{label: `Boost "En Tête de Liste" (${def.boosts})`,
      amount: def.price}],
  };
}

/**
 * @param {Record<string, unknown>} meta Métadonnées brutes.
 * @param {PriceContext} ctx Contexte utilisateur.
 * @return {Quote} Devis de prolongation.
 */
function quoteExtension(
  meta: Record<string, unknown>,
  ctx: PriceContext
): Quote {
  const adId = cleanId(meta.adId, "Annonce");
  const days = Number(meta.days);
  const basePrice = EXTENSION_PRICES[days];
  if (basePrice === undefined) {
    throw new PricingError("Durée de prolongation non proposée.");
  }
  if (
    ctx.adRemainingDays !== undefined &&
    ctx.adRemainingDays + days > MAX_VALIDITY_DAYS
  ) {
    throw new PricingError(
      `Une annonce ne peut pas dépasser ${MAX_VALIDITY_DAYS} jours de validité.`
    );
  }
  const rate = ctx.effectiveTier === "BUSINESS" ? 0 :
    ctx.effectiveTier === "ELITE" ? 0.5 :
      ctx.effectiveTier === "PRO" ? 0.75 : 1;
  const amount = Math.round(basePrice * rate);
  return {
    productId: "AD_EXTEND",
    amount,
    metadata: {adId, days},
    lines: [{label: `Prolongation +${days} jours`, amount}],
  };
}

/**
 * Calcule le palier standard immédiatement supérieur couvrant les jours restants.
 * @param {number} remainingDays Nombre de jours restants gelés.
 * @return {{days: number, price: number}} Palier tarifaire applicable.
 */
export function findReactivationTier(
  remainingDays: number
): {days: number; price: number} {
  const effectiveDays = Math.max(1, Math.ceil(Number(remainingDays) || 0));
  return (
    REACTIVATION_TIERS.find((t) => t.days >= effectiveDays) ||
    REACTIVATION_TIERS[REACTIVATION_TIERS.length - 1]
  );
}

/**
 * Calcule les suppléments médias (photos supplémentaires et vidéo) selon le palier.
 * @param {number} photoCount Nombre de photos.
 * @param {boolean} hasVideo Présence d'une vidéo.
 * @param {string} benefitTier Palier applicable.
 * @return {{amount: number, lines: QuoteLine[]}} Montant et lignes de devis.
 */
function computeMediaSurcharges(
  photoCount: number,
  hasVideo: boolean,
  benefitTier: string
): {amount: number; lines: QuoteLine[]} {
  const lines: QuoteLine[] = [];
  let amount = 0;

  const extraPhotos = Math.max(
    0, photoCount - getTierFreePhotosCount(benefitTier)
  );
  if (extraPhotos > 0) {
    const cost = extraPhotos * EXTRA_PHOTO_PRICE;
    amount += cost;
    lines.push({label: `${extraPhotos} photo(s) supplémentaire(s)`, amount: cost});
  }

  if (hasVideo) {
    const cost = benefitTier === "BUSINESS" ? 0 :
      benefitTier === "ELITE" ? 1000 : 2000;
    amount += cost;
    lines.push({label: "Vidéo descriptive", amount: cost});
  }

  return {amount, lines};
}

/**
 * @param {Record<string, unknown>} meta Métadonnées brutes.
 * @param {PriceContext} ctx Contexte utilisateur et annonce.
 * @return {Quote} Devis de réactivation d'une annonce en pause.
 */
function quoteReactivation(
  meta: Record<string, unknown>,
  ctx: PriceContext
): Quote {
  const adId = cleanId(meta.adId, "Annonce");
  const remainingDays = Math.max(
    0,
    Math.ceil(ctx.adFrozenRemainingDays ?? ctx.adRemainingDays ?? 0)
  );
  const tier = findReactivationTier(remainingDays);
  const photoCount = Math.max(0, Math.floor(ctx.adPhotoCount ?? 0));
  const hasVideo = ctx.adHasVideo === true;

  const lines: QuoteLine[] = [
    {
      label: remainingDays > 0 ?
        `Réactivation (${remainingDays}j restants — palier ${tier.days}j)` :
        `Réactivation (palier minimum ${tier.days}j)`,
      amount: tier.price,
    },
  ];
  let amount = tier.price;

  const media = computeMediaSurcharges(photoCount, hasVideo, ctx.effectiveTier);
  amount += media.amount;
  lines.push(...media.lines);

  return {
    productId: "AD_REACTIVATE",
    amount,
    metadata: {
      adId,
      remainingDays,
      billedTierDays: tier.days,
      photoCount,
      hasVideo,
    },
    lines,
  };
}

/**
 * @param {Record<string, unknown>} meta Métadonnées brutes.
 * @param {PriceContext} ctx Contexte utilisateur.
 * @return {Quote} Devis de publication.
 */
function quoteAdPublish(
  meta: Record<string, unknown>,
  ctx: PriceContext
): Quote {
  const adId = cleanId(meta.adId, "Annonce");
  const durationDays = Number(meta.durationDays);
  if (PRICING_DURATIONS[durationDays] === undefined) {
    throw new PricingError("Durée de publication non proposée.");
  }
  const photoCount = Number(meta.photoCount ?? 0);
  if (!Number.isInteger(photoCount) || photoCount < 0 ||
    photoCount > MAX_PHOTOS) {
    throw new PricingError(`Entre 0 et ${MAX_PHOTOS} photos autorisées.`);
  }
  const hasVideo = meta.hasVideo === true;
  const withBoost = meta.withBoost === true;
  const requiresSubscription = meta.requiresSubscription === true;

  const lines: QuoteLine[] = [];
  let amount = 0;
  let basePublicationAmount = 0;
  let benefitTier = ctx.effectiveTier;
  let usesFreeQuota = false;
  let selectedTier: string | undefined;
  let subMetadataFromQuote: Record<string, unknown> | null = null;

  if (requiresSubscription) {
    selectedTier = String(meta.selectedTierToBuy || "");
    const sub = quoteSubscription(selectedTier, ctx, `SUB_${selectedTier}`);
    amount += sub.amount;
    lines.push(...sub.lines);
    benefitTier = selectedTier;
    subMetadataFromQuote = sub.metadata;
  } else if (ctx.hasFreeAdQuota) {
    usesFreeQuota = !ctx.isExempt;
    lines.push({label: "Publication incluse dans votre quota", amount: 0});
  } else {
    const base = PRICING_DURATIONS[durationDays];
    basePublicationAmount = base;
    amount += base;
    lines.push({label: `Publication ${durationDays} jours`, amount: base});
  }

  const media = computeMediaSurcharges(photoCount, hasVideo, benefitTier);
  amount += media.amount;
  lines.push(...media.lines);

  let boostSource: string | null = null;
  if (withBoost) {
    if (requiresSubscription) {
      boostSource = "SUBSCRIPTION";
    } else if (ctx.isExempt) {
      boostSource = "EXEMPT";
    } else if (ctx.freeBoosts > 0) {
      boostSource = "FREE_BALANCE";
    } else {
      boostSource = "PAID";
      amount += BOOST_PRICE;
      lines.push({label: "Boost 7 jours", amount: BOOST_PRICE});
    }
  }

  const metadata: Record<string, unknown> = {
    adId,
    durationDays,
    photoCount,
    hasVideo,
    withBoost,
    requiresSubscription,
    boostSource,
    usesFreeQuota,
    basePublicationAmount,
  };
  if (selectedTier) {
    metadata.selectedTierToBuy = selectedTier;
    if (subMetadataFromQuote) {
      metadata.subscriptionAction = subMetadataFromQuote.subscriptionAction;
      metadata.boostsToCredit = subMetadataFromQuote.boostsToCredit;
      if (subMetadataFromQuote.keepExpiry) metadata.keepExpiry = true;
      if (subMetadataFromQuote.boosterCapWarning) {
        metadata.boosterCapWarning = true;
        metadata.boostsDropped = subMetadataFromQuote.boostsDropped;
        metadata.boostsActuallyCredited = subMetadataFromQuote.boostsActuallyCredited;
      }
    }
  }

  return {productId: "AD_PUBLISH", amount, metadata, lines};
}

/**
 * Détermine la portée promotionnelle correspondant à un devis.
 */
export function resolvePromotionScope(
  productId: string,
  metadata: Record<string, unknown>
): PromotionScope {
  if (productId.startsWith("SUB_")) return "SUBSCRIPTION";
  if (BOOST_PRODUCTS[productId]) return "BOOST";
  if (productId === "AD_EXTEND") return "AD_EXTEND";
  if (productId === "AD_REACTIVATE") return "AD_REACTIVATE";
  if (productId === "AD_PUBLISH") {
    return metadata.requiresSubscription ? "SUBSCRIPTION" : "AD_PUBLISH";
  }
  return "ALL";
}

function checkPromoEligibility(
  rule: PromotionRule,
  scope: PromotionScope,
  subtotal: number,
  baseAmount: number,
  ctx: PriceContext,
  nowMs: number,
  strictThrow: boolean
): number {
  const fail = (msg: string): number => {
    if (strictThrow) throw new PricingError(msg);
    return 0;
  };

  if (!rule.isActive) {
    return fail("Cette promotion ou ce code promo n'est plus actif.");
  }

  if (rule.startsAt) {
    const startMs = Date.parse(rule.startsAt);
    if (!Number.isNaN(startMs) && nowMs < startMs) {
      return fail("Ce code promo n'est pas encore actif.");
    }
  }

  if (rule.endsAt) {
    const endMs = Date.parse(rule.endsAt);
    if (!Number.isNaN(endMs) && nowMs > endMs) {
      return fail("Ce code promo a expiré.");
    }
  }

  const scopes = Array.isArray(rule.scopes) && rule.scopes.length > 0 ?
    rule.scopes :
    ["ALL"];
  if (!scopes.includes("ALL") && !scopes.includes(scope)) {
    return fail("Ce code promo ne s'applique pas à ce type d'opération.");
  }

  if (
    rule.maxTotalUses !== undefined &&
    rule.maxTotalUses !== null &&
    (rule.currentUsesCount || 0) >= rule.maxTotalUses
  ) {
    return fail("Ce code promo a atteint sa limite maximale d'utilisations.");
  }

  if (rule.isWelcomeFirst100) {
    if (!ctx.welcomePromoEligible || (ctx.welcomePromoRemainingAds || 0) <= 0) {
      return fail("Votre compte n'est plus éligible à l'offre de bienvenue.");
    }
  } else if (rule.maxUsesPerUser !== undefined && rule.maxUsesPerUser !== null) {
    const usedByUser = Number(ctx.promoUsageCounts?.[rule.id] || 0);
    if (usedByUser >= rule.maxUsesPerUser) {
      return fail("Vous avez déjà utilisé ce code promo le nombre maximum de fois.");
    }
  }

  if (
    rule.minAmountFcfa !== undefined &&
    rule.minAmountFcfa !== null &&
    subtotal < rule.minAmountFcfa
  ) {
    return fail(
      `Montant minimum requis de ${rule.minAmountFcfa} FCFA pour utiliser ce code promo.`
    );
  }

  const applyToBaseOnly = rule.isWelcomeFirst100 ?
    true :
    Boolean(rule.applyToBaseOnly);
  const eligibleAmount =
    scope === "AD_PUBLISH" && applyToBaseOnly ? baseAmount : subtotal;

  if (eligibleAmount <= 0) {
    return fail("Aucune réduction applicable sur ce tarif.");
  }

  if (rule.discountType === "PERCENT") {
    // Q-03 (B) : les comptes déjà inscrits à welcome_first_100 conservent leur taux initial figé.
    const rawPct =
      rule.isWelcomeFirst100 &&
      typeof ctx.welcomePromoDiscountPercent === "number" &&
      ctx.welcomePromoDiscountPercent > 0
        ? ctx.welcomePromoDiscountPercent
        : Number(rule.discountValue) || 0;
    const pct = Math.max(0, Math.min(100, rawPct));
    return Math.min(eligibleAmount, Math.round((eligibleAmount * pct) / 100));
  }

  const fixed = Math.max(0, Math.round(Number(rule.discountValue) || 0));
  return Math.min(eligibleAmount, fixed);
}

/**
 * Point d'entrée unique de tarification. Lève PricingError si la demande
 * est incohérente (message affichable tel quel à l'utilisateur).
 *
 * @param {unknown} rawProductId Identifiant produit envoyé par le client.
 * @param {unknown} rawMetadata Métadonnées envoyées par le client.
 * @param {PriceContext} ctx Contexte calculé côté serveur.
 * @return {Quote} Montant, métadonnées assainies et détail des lignes.
 */
export function quoteOrder(
  rawProductId: unknown,
  rawMetadata: unknown,
  ctx: PriceContext
): Quote {
  const productId = canonicalProductId(rawProductId);
  const meta = (rawMetadata && typeof rawMetadata === "object" ?
    rawMetadata : {}) as Record<string, unknown>;

  let quote: Quote;
  if (productId.startsWith("SUB_")) {
    quote = quoteSubscription(productId.slice(4), ctx, productId);
  } else if (BOOST_PRODUCTS[productId]) {
    quote = quoteBoost(productId, meta, ctx);
  } else if (productId === "AD_EXTEND") {
    quote = quoteExtension(meta, ctx);
  } else if (productId === "AD_REACTIVATE") {
    quote = quoteReactivation(meta, ctx);
  } else if (productId === "AD_PUBLISH") {
    quote = quoteAdPublish(meta, ctx);
  } else {
    throw new PricingError("Produit inconnu.");
  }

  if (ctx.isExempt) {
    quote.amount = 0;
    delete quote.metadata.basePublicationAmount;
    return quote;
  }

  const subtotal = quote.amount;
  const baseAmount =
    productId === "AD_PUBLISH" ?
      Number(quote.metadata.basePublicationAmount || 0) :
      subtotal;
  delete quote.metadata.basePublicationAmount;

  const scope = resolvePromotionScope(productId, quote.metadata);
  const nowMs = ctx.nowMs ?? Date.now();
  const rawCouponCode =
    typeof meta.couponCode === "string" ? meta.couponCode.trim().toUpperCase() : "";

  let bestRule: PromotionRule | null = null;
  let bestDiscount = 0;
  let submittedCouponCode: string | null = null;
  let submittedCouponDiscount = 0;

  if (rawCouponCode) {
    if (ctx.couponLookupError) {
      throw new PricingError(ctx.couponLookupError);
    }
    if (!ctx.requestedCoupon) {
      throw new PricingError(`Code promo « ${rawCouponCode} » introuvable.`);
    }
    const couponDiscount = checkPromoEligibility(
      ctx.requestedCoupon,
      scope,
      subtotal,
      baseAmount,
      ctx,
      nowMs,
      true
    );
    if (couponDiscount > 0) {
      bestRule = ctx.requestedCoupon;
      bestDiscount = couponDiscount;
      submittedCouponCode = ctx.requestedCoupon.code || rawCouponCode;
      submittedCouponDiscount = couponDiscount;
    }
  }

  if (Array.isArray(ctx.activePromotions)) {
    for (const promo of ctx.activePromotions) {
      if (promo.kind !== "PROMOTION") continue;
      const d = checkPromoEligibility(
        promo,
        scope,
        subtotal,
        baseAmount,
        ctx,
        nowMs,
        false
      );
      if (d > bestDiscount) {
        bestDiscount = d;
        bestRule = promo;
      }
    }
  }

  if (bestRule && bestDiscount > 0) {
    const finalAmount = Math.max(0, subtotal - bestDiscount);
    const applyToBaseOnly = bestRule.isWelcomeFirst100 ?
      true :
      Boolean(bestRule.applyToBaseOnly);
    const effectiveDiscountValue =
      bestRule.isWelcomeFirst100 &&
      bestRule.discountType === "PERCENT" &&
      typeof ctx.welcomePromoDiscountPercent === "number" &&
      ctx.welcomePromoDiscountPercent > 0
        ? ctx.welcomePromoDiscountPercent
        : bestRule.discountValue;
    const discountLabel =
      bestRule.kind === "COUPON" && bestRule.code ?
        `Code promo ${bestRule.code}` :
        bestRule.name;
    const pctNote =
      bestRule.discountType === "PERCENT" ?
        ` (-${effectiveDiscountValue}%${
          scope === "AD_PUBLISH" && applyToBaseOnly ? " frais de base" : ""
        })` :
        "";

    // Q-02 (A) : Expliquer explicitement si une promotion auto a supplanté le coupon saisi
    const wasCouponOverridden =
      bestRule.kind === "PROMOTION" &&
      submittedCouponCode !== null &&
      submittedCouponDiscount > 0;
    const overrideNotice = wasCouponOverridden
      ? `La promotion automatique « ${bestRule.name} » (-${bestDiscount} FCFA) est plus avantageuse que le code « ${submittedCouponCode} » (-${submittedCouponDiscount} FCFA). La meilleure remise unique a été appliquée (sans cumul).`
      : undefined;

    quote.amount = finalAmount;
    quote.lines.push({
      label: `${discountLabel}${pctNote}`,
      amount: -bestDiscount,
    });
    quote.appliedPromo = {
      id: bestRule.id,
      kind: bestRule.kind,
      name: bestRule.name,
      ...(bestRule.code ? {code: bestRule.code} : {}),
      discountType: bestRule.discountType,
      discountValue: effectiveDiscountValue,
      discountFcfa: bestDiscount,
      originalAmount: subtotal,
      finalAmount,
      applyToBaseOnly,
      ...(bestRule.isWelcomeFirst100 ? {isWelcomeFirst100: true} : {}),
      ...(wasCouponOverridden && submittedCouponCode
        ? {overriddenCouponCode: submittedCouponCode, overrideNotice}
        : {}),
    };
    quote.metadata.appliedPromoId = bestRule.id;
    quote.metadata.appliedPromoKind = bestRule.kind;
    quote.metadata.appliedPromoName = bestRule.name;
    if (bestRule.code) quote.metadata.appliedPromoCode = bestRule.code;
    quote.metadata.discountFcfa = bestDiscount;
    quote.metadata.originalAmount = subtotal;
    if (bestRule.isWelcomeFirst100) {
      quote.metadata.isWelcomeFirst100 = true;
    }
  }

  return quote;
}

/**
 * Enveloppe de compatibilité temporaire pour calculateServerPrice.
 */
export function calculateServerPrice(
  productId?: string,
  metadata?: Record<string, unknown>,
  userTier?: string,
  isExempt?: boolean,
  isCoveredByQuota?: boolean
): number {
  if (isExempt) return 0;
  const effectiveTier = userTier || "STANDARD";
  const meta: Record<string, unknown> = {
    adId: "ad_compat",
    durationDays: 30,
    ...metadata,
  };
  const ctx: PriceContext = {
    isExempt: Boolean(isExempt),
    effectiveTier,
    subscriptionAgeDays: 0,
    hasFreeAdQuota: Boolean(isCoveredByQuota),
    freeBoosts: 0,
  };
  if (productId === "BOOST_SINGLE" && !meta.adId) {
    meta.adId = "ad_compat";
  }
  return quoteOrder(productId, meta, ctx).amount;
}
