import { Ad, MainCategory, SubscriptionTier } from '../types';
import { normalizeSearchText, scoreAdSearchRelevance } from './catalogSearchAndFilters';

/**
 * =================================================================================================
 * ALGORITHME OFFICIEL DE ROTATION EN TÊTE D'AFFICHE ET CLASSEMENT (BIZBOOSTER GABON)
 * Refonte Phase 4 : Équitable, borné, déterministe, testable et ultra-performant.
 * =================================================================================================
 */

export type EffectiveAdTier = 'VIP' | SubscriptionTier;

export interface RankingConfig {
  windowDurationMs: number; // 120 min = 7 200 000 ms
  slotDurationMs: number; // 12 min = 720 000 ms
  totalSlots: number; // 10 créneaux
  headBlockRatio: number; // 35% des 20 premières positions (7 places)
  headBlockSizeMax: number; // Jamais plus de 7 (2 boosts max = 28.6% <= 30% CGU Art. 3.3)
  maxAdsPerAdvertiserInHead: number; // Au plus 2 par userId
  boostDurationDays: number; // 7 jours
  discoveryWindowHours?: number; // Fenêtre de découverte des nouvelles annonces (défaut 48h)
  discoverySlotsInHead?: number; // Places de découverte réservées en tête (défaut 1)
  discoveryMaxExposure?: number; // Seuil d'impressions/vues considéré comme sous-exposé (défaut 30)
  tierFrequencies: Record<string, number>;
}

export const DEFAULT_RANKING_CONFIG: RankingConfig = {
  windowDurationMs: 120 * 60 * 1000,
  slotDurationMs: 12 * 60 * 1000,
  totalSlots: 10,
  headBlockRatio: 0.35,
  headBlockSizeMax: 7,
  maxAdsPerAdvertiserInHead: 2,
  boostDurationDays: 7,
  discoveryWindowHours: 48,
  discoverySlotsInHead: 1,
  discoveryMaxExposure: 30,
  tierFrequencies: {
    STANDARD: 1,
    PRO: 2,
    ELITE: 6,
    BUSINESS: 10,
    VIP: 10,
  },
};

export interface UserSignals {
  categoryAffinities: Record<string, number>;
  locationAffinities: Record<string, number>;
  preferredCategories: string[];
  preferredProvinces: string[];
  viewedAdIds: string[];
}

export interface RankingContext {
  now: number; // Heure serveur corrigée (ou fallback local)
  signals: UserSignals; // Préférences et affinités déjà lues (1 seul parse)
  favoriteIds: string[];
  searchQuery?: string;
  config: RankingConfig;
}

export interface SpotlightInfo {
  tier: EffectiveAdTier;
  frequencyPer2Hours: number;
  dutyCyclePercent: number;
  totalSlots: number;
  currentSlot: number;
  slotDurationMinutes: number;
  isSpotlightActive: boolean;
  activeSlots: number[];
}

export type TierRotationDetails = SpotlightInfo;

interface MemoryPersonalizationState {
  categories: Record<string, number>;
  locations: Record<string, number>;
  viewedAdIds: string[];
  preferredCategories: string[];
  preferredProvinces: string[];
  interactionsToday: Record<string, boolean>;
  categoryClicksToday: Record<string, boolean>;
  lastLocalMutationAt: number;
  lastDecayedAt: number;
  userId: string | null;
}

const memoryState: MemoryPersonalizationState = {
  categories: {},
  locations: {},
  viewedAdIds: [],
  preferredCategories: [],
  preferredProvinces: [],
  interactionsToday: {},
  categoryClicksToday: {},
  lastLocalMutationAt: 0,
  lastDecayedAt: 0,
  userId: null,
};

const LOCAL_BROWSING_PREFS_KEY = 'bizbooster_browsing_prefs_v1';

type BrowsingPrefsSnapshot = {
  categories: Record<string, number>;
  locations: Record<string, number>;
  viewedAdIds: string[];
  preferredCategories: string[];
  preferredProvinces: string[];
  updatedAtMs: number;
};

function readLocalBrowsingPrefs(): BrowsingPrefsSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_BROWSING_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BrowsingPrefsSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      categories: parsed.categories && typeof parsed.categories === 'object' ? { ...parsed.categories } : {},
      locations: parsed.locations && typeof parsed.locations === 'object' ? { ...parsed.locations } : {},
      viewedAdIds: Array.isArray(parsed.viewedAdIds) ? parsed.viewedAdIds.filter((x) => typeof x === 'string') : [],
      preferredCategories: Array.isArray(parsed.preferredCategories)
        ? parsed.preferredCategories.filter((x) => typeof x === 'string')
        : [],
      preferredProvinces: Array.isArray(parsed.preferredProvinces)
        ? parsed.preferredProvinces.filter((x) => typeof x === 'string')
        : [],
      updatedAtMs: Number(parsed.updatedAtMs) || 0,
    };
  } catch {
    return null;
  }
}

function writeLocalBrowsingPrefs(): void {
  if (typeof window === 'undefined') return;
  try {
    const snapshot: BrowsingPrefsSnapshot = {
      categories: { ...memoryState.categories },
      locations: { ...memoryState.locations },
      viewedAdIds: memoryState.viewedAdIds.slice(0, 50),
      preferredCategories: [...memoryState.preferredCategories],
      preferredProvinces: [...memoryState.preferredProvinces],
      updatedAtMs: Date.now(),
    };
    window.localStorage.setItem(LOCAL_BROWSING_PREFS_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLocalBrowsingPrefs(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LOCAL_BROWSING_PREFS_KEY);
  } catch {
    // ignore
  }
}

export function getLocalBrowsingPrefsSummary(): {
  preferredCategories: string[];
  preferredProvinces: string[];
  categories: Record<string, number>;
  locations: Record<string, number>;
  viewedAdIds: string[];
} | null {
  const local = readLocalBrowsingPrefs();
  if (!local) return null;
  return {
    preferredCategories: local.preferredCategories,
    preferredProvinces: local.preferredProvinces,
    categories: local.categories,
    locations: local.locations,
    viewedAdIds: local.viewedAdIds,
  };
}

type PersonalizationSyncCallback = (signals: {
  categories: Record<string, number>;
  locations: Record<string, number>;
  viewedAdIds: string[];
}) => void;

type PreferencesSyncCallback = (prefs: {
  preferredCategories: string[];
  preferredProvinces: string[];
  configuredAt: string;
}) => void;

let onPersonalizationSync: PersonalizationSyncCallback | null = null;
let onPreferencesSync: PreferencesSyncCallback | null = null;

export function setPersonalizationSyncCallback(cb: PersonalizationSyncCallback | null): void {
  onPersonalizationSync = cb;
}

export function setPreferencesSyncCallback(cb: PreferencesSyncCallback | null): void {
  onPreferencesSync = cb;
}

export function hydratePersonalizationFromUser(user?: {
  id?: string;
  preferences?: { preferredCategories?: string[]; preferredProvinces?: string[] };
  personalizationSignals?: {
    categories?: Record<string, number>;
    locations?: Record<string, number>;
    viewedAdIds?: string[];
  };
} | null): void {
  if (!user || !user.id) {
    const local = readLocalBrowsingPrefs();
    memoryState.userId = null;
    memoryState.categories = local?.categories || {};
    memoryState.locations = local?.locations || {};
    memoryState.viewedAdIds = local?.viewedAdIds || [];
    memoryState.preferredCategories = local?.preferredCategories || [];
    memoryState.preferredProvinces = local?.preferredProvinces || [];
    memoryState.interactionsToday = {};
    memoryState.categoryClicksToday = {};
    memoryState.lastLocalMutationAt = 0;
    memoryState.lastDecayedAt = 0;
    return;
  }

  // Éviter d'écraser des clics locaux récents pendant la fenêtre de debounce Firestore (1200ms)
  if (memoryState.userId === user.id && Date.now() - memoryState.lastLocalMutationAt < 2500) {
    return;
  }

  const isFreshLogin = memoryState.userId !== user.id;
  if (isFreshLogin) {
    memoryState.interactionsToday = {};
    memoryState.categoryClicksToday = {};
  }

  const nowMs = Date.now();
  const rawCats = { ...(user.personalizationSignals?.categories || {}) };
  const rawLocs = { ...(user.personalizationSignals?.locations || {}) };
  // Décroissance sur 14 jours si horodatage présent
  const prevUpdated = Number((user.personalizationSignals as any)?.updatedAtMs || 0);
  if (prevUpdated > 0 && nowMs > prevUpdated) {
    const daysElapsed = (nowMs - prevUpdated) / 86400000;
    const decay = Math.pow(0.5, daysElapsed / 14);
    if (decay < 0.99) {
      for (const k of Object.keys(rawCats)) {
        const next = Math.round(rawCats[k] * decay * 100) / 100;
        if (next < 0.1) delete rawCats[k];
        else rawCats[k] = next;
      }
      for (const k of Object.keys(rawLocs)) {
        const next = Math.round(rawLocs[k] * decay * 100) / 100;
        if (next < 0.1) delete rawLocs[k];
        else rawLocs[k] = next;
      }
    }
  }

  const local = isFreshLogin ? readLocalBrowsingPrefs() : null;
  let mergedAny = false;

  if (local) {
    for (const [k, v] of Object.entries(local.categories)) {
      const val = Number(v) || 0;
      if (val > 0 && (rawCats[k] || 0) < val) {
        rawCats[k] = Math.round(((rawCats[k] || 0) + val) * 100) / 100;
        mergedAny = true;
      }
    }
    for (const [k, v] of Object.entries(local.locations)) {
      const val = Number(v) || 0;
      if (val > 0 && (rawLocs[k] || 0) < val) {
        rawLocs[k] = Math.round(((rawLocs[k] || 0) + val) * 100) / 100;
        mergedAny = true;
      }
    }
  }

  const serverViewed = Array.isArray(user.personalizationSignals?.viewedAdIds)
    ? [...user.personalizationSignals!.viewedAdIds]
    : [];
  const mergedViewed = Array.from(
    new Set([...(local?.viewedAdIds || []), ...serverViewed])
  ).slice(0, 50);
  if (local && mergedViewed.length > serverViewed.length) mergedAny = true;

  const serverPrefCats = Array.isArray(user.preferences?.preferredCategories)
    ? [...user.preferences!.preferredCategories]
    : [];
  const serverPrefProvs = Array.isArray(user.preferences?.preferredProvinces)
    ? [...user.preferences!.preferredProvinces]
    : [];
  const mergedPrefCats = Array.from(
    new Set([...serverPrefCats, ...(local?.preferredCategories || [])])
  );
  const mergedPrefProvs = Array.from(
    new Set([...serverPrefProvs, ...(local?.preferredProvinces || [])])
  );

  memoryState.userId = user.id;
  memoryState.categories = rawCats;
  memoryState.locations = rawLocs;
  memoryState.lastDecayedAt = nowMs;
  memoryState.viewedAdIds = mergedViewed;
  memoryState.preferredCategories = mergedPrefCats;
  memoryState.preferredProvinces = mergedPrefProvs;

  if (local) {
    // Sauvegarder les signaux fusionnés côté serveur
    if (mergedAny && onPersonalizationSync) {
      memoryState.lastLocalMutationAt = nowMs;
      onPersonalizationSync({
        categories: { ...rawCats },
        locations: { ...rawLocs },
        viewedAdIds: [...mergedViewed],
        updatedAtMs: nowMs,
      } as any);
    }
    // Fusionner et persister les préférences choisies en mode invité vers Firestore
    const hasNewGuestPrefs =
      mergedPrefCats.length > serverPrefCats.length ||
      mergedPrefProvs.length > serverPrefProvs.length;
    if (hasNewGuestPrefs && onPreferencesSync && (mergedPrefCats.length > 0 || mergedPrefProvs.length > 0)) {
      onPreferencesSync({
        preferredCategories: [...mergedPrefCats],
        preferredProvinces: [...mergedPrefProvs],
        configuredAt: new Date(nowMs).toISOString(),
      });
    }
    writeLocalBrowsingPrefs();
  }
}

export function setInMemorySelectedPreferences(prefs: {
  preferredCategories?: string[];
  preferredProvinces?: string[];
}): void {
  const nextCats = Array.isArray(prefs.preferredCategories)
    ? [...prefs.preferredCategories]
    : [];
  const nextProvs = Array.isArray(prefs.preferredProvinces)
    ? [...prefs.preferredProvinces]
    : [];
  memoryState.preferredCategories = nextCats;
  memoryState.preferredProvinces = nextProvs;
  writeLocalBrowsingPrefs();
}

/**
 * Fonction de hachage 32-bit rapide, déterministe et uniforme (FNV-1a variant).
 * Fonction pure.
 */
export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
  }
  return h;
}

/**
 * Détermine le palier effectif de l'annonce pour le classement.
 * Fonction pure.
 */
export function getAdEffectiveTier(ad: Ad): EffectiveAdTier {
  if (ad.isOwnerVip || (ad.ownerTier as any) === 'VIP') return 'VIP';
  if (ad.ownerTier === 'BUSINESS') return 'BUSINESS';
  if (ad.ownerTier === 'ELITE') return 'ELITE';
  if (ad.ownerTier === 'PRO') return 'PRO';
  return 'STANDARD';
}

/**
 * Vérifie si le boost payant est actuellement actif.
 * Règle Phase 4 : Absence de featuredUntil donne NON actif. Expire dès now >= featuredUntil.
 * Fonction pure.
 */
export function isAdBoostFeatured(ad: Ad, now: number = Date.now()): boolean {
  if (!ad.isFeatured || !ad.featuredUntil) return false;
  const exp = new Date(ad.featuredUntil).getTime();
  if (isNaN(exp)) return false;
  return exp > now;
}

/**
 * Calcule les créneaux d'apparition en tête d'affiche selon le palier.
 * Sélection des créneaux sans corrélation (Phase 4.2) :
 * Standard : h % 10 (1 créneau)
 * Pro : p = h % 5, p et p + 5 (2 créneaux espacés de 60 min)
 * Élite : 6 créneaux régulièrement répartis par la grille round(i * 10 / 6) pour i = 0..5, décalés de h % 10 modulo 10
 * Business & VIP : 10 créneaux (100% du temps)
 * Fonction pure.
 */
export function getSpotlightSlots(
  ad: Ad,
  now: number = Date.now(),
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): SpotlightInfo {
  const tier = getAdEffectiveTier(ad);
  const TWO_HOURS_MS = config.windowDurationMs || 2 * 60 * 60 * 1000;
  const SLOT_DURATION_MS = config.slotDurationMs || 12 * 60 * 1000;
  const TOTAL_SLOTS = Math.max(1, config.totalSlots || 10);

  const epoch = Math.floor(now / TWO_HOURS_MS);
  const currentSlot = Math.floor((now % TWO_HOURS_MS) / SLOT_DURATION_MS);
  const h = hashString(`${ad.id || 'ad'}:${epoch}`);

  const configuredFreq = Math.max(
    1,
    Math.min(TOTAL_SLOTS, config.tierFrequencies?.[tier] ?? DEFAULT_RANKING_CONFIG.tierFrequencies[tier] ?? 1)
  );

  let activeSlots: number[] = [];
  if (configuredFreq >= TOTAL_SLOTS) {
    activeSlots = Array.from({ length: TOTAL_SLOTS }, (_, i) => i);
  } else {
    const offset = h % TOTAL_SLOTS;
    const rawSet = new Set<number>();
    for (let i = 0; i < configuredFreq; i++) {
      rawSet.add((Math.round((i * TOTAL_SLOTS) / configuredFreq) + offset) % TOTAL_SLOTS);
    }
    activeSlots = Array.from(rawSet).sort((a, b) => a - b);
  }

  const isSpotlightActive = activeSlots.includes(currentSlot);

  return {
    tier,
    frequencyPer2Hours: activeSlots.length,
    dutyCyclePercent: (activeSlots.length / TOTAL_SLOTS) * 100,
    totalSlots: TOTAL_SLOTS,
    currentSlot,
    slotDurationMinutes: Math.round(SLOT_DURATION_MS / 60000),
    isSpotlightActive,
    activeSlots,
  };
}

export const getTierRotationDetails = getSpotlightSlots;

export function isAdSpotlightActive(ad: Ad, now: number = Date.now()): boolean {
  if (isAdBoostFeatured(ad, now)) return true;
  return getSpotlightSlots(ad, now).isSpotlightActive;
}

/**
 * Calcul du score organique (Niveau 3) sans somme de constantes géantes.
 * Fraîcheur exponentielle + affinités + préférences explicites + favoris - pénalité vue + pertinence recherche.
 * Fonction pure.
 */
export function computeOrganicScore(
  ad: Ad,
  ctx: RankingContext,
  favCatSet: Set<string>,
  favIdSet?: Set<string>,
  viewedIdSet?: Set<string>
): number {
  let score = 0;

  // 1. Fraîcheur : vraie demi-vie de 7 jours (168h / ln(2) ≈ 242.37h)
  const pubTime = new Date(ad.publishedAt || ad.createdAt || 0).getTime() || 0;
  const ageHours = Math.max(0, (ctx.now - pubTime) / 3600000);
  const recencyScore = 100 * Math.exp((-ageHours * Math.LN2) / 168);
  score += recencyScore;

  // 2. Personnalisation non-recherche strictement plafonnée à +40 pts (résistance aux bulles)
  let personalBonus = 0;
  const catViews = ctx.signals.categoryAffinities[ad.mainCategory] || 0;
  personalBonus += Math.min(catViews * 2, 10);

  if (ad.location?.province) {
    const provViews = ctx.signals.locationAffinities[ad.location.province] || 0;
    personalBonus += Math.min(provViews * 1, 5);
  }
  if (ad.location?.city) {
    const cityViews = ctx.signals.locationAffinities[ad.location.city] || 0;
    personalBonus += Math.min(cityViews * 1.5, 6);
  }
  if (ctx.signals.preferredCategories.includes(ad.mainCategory)) {
    personalBonus += 10;
  }
  if (ad.location?.province && ctx.signals.preferredProvinces.includes(ad.location.province)) {
    personalBonus += 5;
  }
  if (favCatSet.has(ad.mainCategory)) {
    personalBonus += 4;
  }
  score += Math.min(personalBonus, 40);

  // 3. Annonce déjà mise en favori (léger rappel)
  const isFav = favIdSet ? favIdSet.has(ad.id) : ctx.favoriteIds.includes(ad.id);
  if (isFav) {
    score += 10;
  }

  // 4. Pénalité pour annonces déjà consultées
  const isViewed = viewedIdSet ? viewedIdSet.has(ad.id) : ctx.signals.viewedAdIds.includes(ad.id);
  if (isViewed) {
    score -= 25;
  }

  // 5. Pertinence de recherche si active
  if (ctx.searchQuery && ctx.searchQuery.trim()) {
    score += scoreAdSearchRelevance(ad, ctx.searchQuery);
  }

  return score;
}

/**
 * Applique une contrainte de diversité vendeur par fenêtre glissante sur tout le flux :
 * max 1 annonce par vendeur dans toute fenêtre de 5 positions consécutives,
 * et max 2 dans le top 12 (relâché proprement s'il ne reste aucun autre vendeur).
 */
function applySlidingWindowSellerDiversity(orderedAds: Ad[]): Ad[] {
  if (orderedAds.length <= 2) return orderedAds;
  const remaining = [...orderedAds];
  const result: Ad[] = [];
  const top12SellerCount = new Map<string, number>();

  while (remaining.length > 0) {
    const pos = result.length;
    const recentWindow = new Set<string>();
    for (let i = Math.max(0, pos - 4); i < pos; i++) {
      const uid = result[i].userId;
      if (uid) recentWindow.add(uid);
    }

    let pickedIdx = -1;
    // Passage 1 : respecter fenêtre glissante de 5 + plafond de 2 dans top 12
    for (let i = 0; i < remaining.length; i++) {
      const seller = remaining[i].userId;
      if (!seller) {
        pickedIdx = i;
        break;
      }
      const inRecent = recentWindow.has(seller);
      const hitsTop12Cap = pos < 12 && (top12SellerCount.get(seller) || 0) >= 2;
      if (!inRecent && !hitsTop12Cap) {
        pickedIdx = i;
        break;
      }
    }

    // Passage 2 : si seul le plafond top12 bloque, respecter la fenêtre de 5
    if (pickedIdx === -1) {
      for (let i = 0; i < remaining.length; i++) {
        const seller = remaining[i].userId;
        if (!seller || !recentWindow.has(seller)) {
          pickedIdx = i;
          break;
        }
      }
    }

    // Passage 3 : repli ordonné s'il ne reste qu'un seul vendeur
    if (pickedIdx === -1) pickedIdx = 0;

    const [chosen] = remaining.splice(pickedIdx, 1);
    result.push(chosen);
    if (pos < 12 && chosen.userId) {
      top12SellerCount.set(chosen.userId, (top12SellerCount.get(chosen.userId) || 0) + 1);
    }
  }

  return result;
}

/**
 * Algorithme équitable de classement (rankAds) :
 * - VIP et BUSINESS partagent exactement le même rang (piscine unifiée à tirage uniforme)
 * - Boosts payants plafonnés à max 30% du bloc de tête (rotations sur 12 min si excédent)
 * - Rotation stratifiée sans inversion de palier : Top (VIP=BUSINESS) -> ELITE -> PRO -> STANDARD
 * - Recherche : pertinence stricte d'abord (boost/tier/perso départagent à pertinence égale)
 * - Diversité vendeur sur tout le flux (max 1 / 5 positions, max 2 / top 12)
 */
export function rankAds(ads: Ad[], ctx: RankingContext): Ad[] {
  if (!ads || ads.length === 0) return [];

  const config = ctx.config || DEFAULT_RANKING_CONFIG;
  const TWO_HOURS_MS = config.windowDurationMs || 2 * 60 * 60 * 1000;
  const SLOT_DURATION_MS = config.slotDurationMs || 12 * 60 * 1000;
  const epoch = Math.floor(ctx.now / TWO_HOURS_MS);
  const slot = Math.floor((ctx.now % TWO_HOURS_MS) / SLOT_DURATION_MS);
  // DIST-01 : Compteur de créneau global monotonic (ne se bloque plus sur 0..9)
  const globalSlot = Math.floor(ctx.now / SLOT_DURATION_MS);

  const favIdSet = new Set(ctx.favoriteIds || []);
  const viewedIdSet = new Set(ctx.signals.viewedAdIds || []);
  const adById = new Map<string, Ad>();
  for (const ad of ads) adById.set(ad.id, ad);

  const favCatSet = new Set<string>();
  for (const id of favIdSet) {
    const found = adById.get(id);
    if (found?.mainCategory) favCatSet.add(found.mainCategory);
  }

  const scoreMap = new Map<string, number>();
  const relevanceMap = new Map<string, number>();
  const q = ctx.searchQuery ? normalizeSearchText(ctx.searchQuery) : '';
  const organicCtx = q ? { ...ctx, searchQuery: '' } : ctx;

  for (const ad of ads) {
    const rel = q ? scoreAdSearchRelevance(ad, ctx.searchQuery!) : 0;
    if (q) relevanceMap.set(ad.id, rel);
    scoreMap.set(ad.id, computeOrganicScore(ad, organicCtx, favCatSet, favIdSet, viewedIdSet) + rel);
  }

  // Mode Recherche : la pertinence prime STRICTEMENT (boost/palier départagent à tranche égale)
  if (q) {
    const bucketOf = (ad: Ad): number => {
      if (normalizeSearchText(ad.title || '') === q) return 5;
      const rel = relevanceMap.get(ad.id) || 0;
      if (rel >= 650) return 4; // exact / stem dans le titre
      if (rel >= 460) return 3; // préfixe 4-5 dans le titre ou phrase structurée
      if (rel >= 240) return 2; // fuzzy titre ou structuré
      if (rel >= 45) return 1; // description exact / stem / préfixe
      return 0; // repli fuzzy faible
    };
    const sortedSearch = [...ads].sort((a, b) => {
      const bDiff = bucketOf(b) - bucketOf(a);
      if (bDiff !== 0) return bDiff;
      const rDiff = (relevanceMap.get(b.id) || 0) - (relevanceMap.get(a.id) || 0);
      // DIST-05 : le boost ne départage que les quasi-égalités de pertinence (< 25 pts)
      if (Math.abs(rDiff) >= 25) return rDiff;
      const boostDiff = (isAdBoostFeatured(b, ctx.now) ? 1 : 0) - (isAdBoostFeatured(a, ctx.now) ? 1 : 0);
      if (boostDiff !== 0) return boostDiff;
      const sDiff = (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0);
      if (sDiff !== 0) return sDiff;
      const tA = new Date(a.publishedAt || a.createdAt || 0).getTime() || 0;
      const tB = new Date(b.publishedAt || b.createdAt || 0).getTime() || 0;
      return tB - tA;
    });
    return applySlidingWindowSellerDiversity(sortedSearch);
  }

  // Séparation en niveaux (sans recherche)
  const level1Boosted: Ad[] = [];
  const level2Spotlight: Ad[] = [];

  for (const ad of ads) {
    if (isAdBoostFeatured(ad, ctx.now)) {
      level1Boosted.push(ad);
    } else if (getSpotlightSlots(ad, ctx.now, config).isSpotlightActive) {
      level2Spotlight.push(ad);
    }
  }

  // Niveau 1 : boosts avec décroissance de fraîcheur (demi-vie 72h), sans bruit qui inverse l'ancienneté
  const getBoostWeight = (ad: Ad) => {
    const startMs = new Date(ad.featuredAt || ad.publishedAt || ad.createdAt || 0).getTime() || 0;
    const ageHours = Math.max(0, (ctx.now - startMs) / 3600000);
    return Math.exp((-ageHours * Math.LN2) / 72);
  };
  level1Boosted.sort((a, b) => {
    const wDiff = getBoostWeight(b) - getBoostWeight(a);
    if (Math.abs(wDiff) > 1e-9) return wDiff;
    const sDiff = (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0);
    if (sDiff !== 0) return sDiff;
    return hashString(`${b.id}:${epoch}:${slot}`) - hashString(`${a.id}:${epoch}:${slot}`);
  });

  // Niveau 2 : VIP et BUSINESS fusionnés à égalité parfaite (zero inversion)
  const getLottery = (ad: Ad) => hashString(`${ad.id}:${epoch}:${slot}`);
  const sortBand = (list: Ad[]) =>
    list.sort((a, b) => {
      const lDiff = getLottery(b) - getLottery(a);
      if (lDiff !== 0) return lDiff;
      return (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0);
    });

  const topTierSpotlight: Ad[] = []; // VIP + BUSINESS à égalité
  const eliteSpotlight: Ad[] = [];
  const proSpotlight: Ad[] = [];
  const standardSpotlight: Ad[] = [];

  for (const ad of level2Spotlight) {
    const t = getAdEffectiveTier(ad);
    if (t === 'VIP' || t === 'BUSINESS') topTierSpotlight.push(ad);
    else if (t === 'ELITE') eliteSpotlight.push(ad);
    else if (t === 'PRO') proSpotlight.push(ad);
    else standardSpotlight.push(ad);
  }
  sortBand(topTierSpotlight);
  sortBand(eliteSpotlight);
  sortBand(proSpotlight);
  sortBand(standardSpotlight);

  // Bloc de tête borné : ≤ 35% des 20 premiers (max 7 places - décision métier #3)
  // Boosts payants plafonnés à strictement ≤ 30% du bloc de tête (2/7 = 28.6% <= 30% CGU Art. 3.3)
  const topPageSize = Math.min(20, ads.length);
  const maxHeadSize = Math.min(
    config.headBlockSizeMax,
    Math.max(1, Math.floor(topPageSize * config.headBlockRatio))
  );
  const maxBoostsInHead = Math.max(1, Math.floor(maxHeadSize * 0.3));

  const headBlock: Ad[] = [];
  const headAdIds = new Set<string>();
  const userHeadCount = new Map<string, number>();

  const tryAddToHead = (ad: Ad): boolean => {
    if (headBlock.length >= maxHeadSize) return false;
    const sellerKey = ad.userId || ad.id;
    if ((userHeadCount.get(sellerKey) || 0) >= config.maxAdsPerAdvertiserInHead) {
      return false;
    }
    headBlock.push(ad);
    headAdIds.add(ad.id);
    userHeadCount.set(sellerKey, (userHeadCount.get(sellerKey) || 0) + 1);
    return true;
  };

  // DIST-01 : Rotation globale des boosts excédentaires (100% des boosts tournent en tête)
  let boostAdded = 0;
  if (level1Boosted.length > 0) {
    const offset =
      level1Boosted.length > maxBoostsInHead
        ? (globalSlot * maxBoostsInHead) % level1Boosted.length
        : 0;
    for (let i = 0; i < level1Boosted.length && boostAdded < maxBoostsInHead; i++) {
      const candidate = level1Boosted[(i + offset) % level1Boosted.length];
      if (tryAddToHead(candidate)) boostAdded++;
    }
  }

  // DIST-03 (décision métier #6) : Fenêtre de découverte pour les nouvelles annonces (< 48h, sous-exposées)
  const discoveryWindowMs = (config.discoveryWindowHours ?? 48) * 3600000;
  const discoveryMaxExp = config.discoveryMaxExposure ?? 30;
  const discoverySlotsInHead = maxHeadSize >= 5 ? (config.discoverySlotsInHead ?? 1) : 0;
  const isDiscoveryCandidate = (ad: Ad): boolean => {
    const pubMs = new Date(ad.publishedAt || ad.createdAt || 0).getTime() || 0;
    if (pubMs <= 0 || ctx.now - pubMs > discoveryWindowMs) return false;
    const exposure = ad.impressionsCount ?? ad.viewsCount ?? 0;
    return exposure < discoveryMaxExp;
  };
  const discoveryPool = ads
    .filter((ad) => !headAdIds.has(ad.id) && !isAdBoostFeatured(ad, ctx.now) && isDiscoveryCandidate(ad))
    .sort((a, b) => {
      // Favoriser les annonces STANDARD/PRO sous-exposées puis les plus récentes
      const expA = a.impressionsCount ?? a.viewsCount ?? 0;
      const expB = b.impressionsCount ?? b.viewsCount ?? 0;
      if (expA !== expB) return expA - expB;
      const tA = new Date(a.publishedAt || a.createdAt || 0).getTime() || 0;
      const tB = new Date(b.publishedAt || b.createdAt || 0).getTime() || 0;
      return tB - tA;
    });
  let discoveryAddedInHead = 0;
  if (discoveryPool.length > 0 && discoverySlotsInHead > 0) {
    const dOffset = globalSlot % discoveryPool.length;
    for (let i = 0; i < discoveryPool.length && discoveryAddedInHead < discoverySlotsInHead; i++) {
      const candidate = discoveryPool[(i + dOffset) % discoveryPool.length];
      if (!headAdIds.has(candidate.id) && tryAddToHead(candidate)) {
        discoveryAddedInHead++;
      }
    }
  }

  // Rotation stratifiée équitable sans inversion : Top (VIP=BUSINESS) -> ELITE -> PRO -> STANDARD
  const lanes = [topTierSpotlight, eliteSpotlight, proSpotlight, standardSpotlight];
  const laneIdx = [0, 0, 0, 0];
  let progress = true;
  while (headBlock.length < maxHeadSize && progress) {
    progress = false;
    for (let l = 0; l < lanes.length && headBlock.length < maxHeadSize; l++) {
      while (laneIdx[l] < lanes[l].length) {
        const candidate = lanes[l][laneIdx[l]++];
        if (!headAdIds.has(candidate.id) && tryAddToHead(candidate)) {
          progress = true;
          break;
        }
      }
    }
  }

  // DIST-02 : Bonus de palier modéré hors bloc de tête pour préserver la valeur VIP=BUSINESS > ELITE > PRO > STANDARD
  const getTierTailBonus = (ad: Ad): number => {
    const t = getAdEffectiveTier(ad);
    if (t === 'VIP' || t === 'BUSINESS') return 25;
    if (t === 'ELITE') return 15;
    if (t === 'PRO') return 8;
    return 0;
  };

  // Reste du flux : boosts excédentaires tournant par globalSlot + flux organique stratifié
  const rawRemainingBoosts = level1Boosted.filter((ad) => !headAdIds.has(ad.id));
  const remainingBoosts =
    rawRemainingBoosts.length > 1
      ? (() => {
          const rot = (globalSlot * 3) % rawRemainingBoosts.length;
          return [...rawRemainingBoosts.slice(rot), ...rawRemainingBoosts.slice(0, rot)];
        })()
      : rawRemainingBoosts;

  const remainingOrganic = ads
    .filter((ad) => !headAdIds.has(ad.id) && !isAdBoostFeatured(ad, ctx.now))
    .sort((a, b) => {
      const sDiff =
        (scoreMap.get(b.id) || 0) +
        getTierTailBonus(b) -
        ((scoreMap.get(a.id) || 0) + getTierTailBonus(a));
      if (sDiff !== 0) return sDiff;
      const tA = new Date(a.publishedAt || a.createdAt || 0).getTime() || 0;
      const tB = new Date(b.publishedAt || b.createdAt || 0).getTime() || 0;
      return tB - tA;
    });

  // Réserver 1 place de découverte supplémentaire juste après le bloc de tête (top 12) si disponible
  const tail: Ad[] = [];
  const usedInTail = new Set<string>();
  const extraDiscovery =
    ads.length >= 20 && discoverySlotsInHead > 0
      ? discoveryPool.find((ad) => !headAdIds.has(ad.id))
      : undefined;

  let bIdx = 0;
  let oIdx = 0;
  let extraDiscoveryInserted = false;
  while (oIdx < remainingOrganic.length || bIdx < remainingBoosts.length) {
    if (!extraDiscoveryInserted && extraDiscovery && tail.length === 1) {
      extraDiscoveryInserted = true;
      if (!usedInTail.has(extraDiscovery.id)) {
        tail.push(extraDiscovery);
        usedInTail.add(extraDiscovery.id);
        continue;
      }
    }
    if (bIdx < remainingBoosts.length && (tail.length % 3 === 1 || oIdx >= remainingOrganic.length)) {
      const bAd = remainingBoosts[bIdx++];
      if (!usedInTail.has(bAd.id)) {
        tail.push(bAd);
        usedInTail.add(bAd.id);
      }
    } else if (oIdx < remainingOrganic.length) {
      const oAd = remainingOrganic[oIdx++];
      if (!usedInTail.has(oAd.id)) {
        tail.push(oAd);
        usedInTail.add(oAd.id);
      }
    }
  }

  return applySlidingWindowSellerDiversity([...headBlock, ...tail]);
}

/**
 * Mode "Plus récentes" (rankAdsRecent) : 100% strictement chronologique.
 * En cas d'égalité exacte d'horodatage de lancement, l'annonce boostée passe devant.
 */
export function rankAdsRecent(ads: Ad[], ctx: RankingContext): Ad[] {
  if (!ads || ads.length === 0) return [];
  return [...ads].sort((a, b) => {
    const tA = new Date(a.publishedAt || a.createdAt || 0).getTime() || 0;
    const tB = new Date(b.publishedAt || b.createdAt || 0).getTime() || 0;
    if (tB !== tA) return tB - tA;
    const boostA = isAdBoostFeatured(a, ctx.now) ? 1 : 0;
    const boostB = isAdBoostFeatured(b, ctx.now) ? 1 : 0;
    if (boostB !== boostA) return boostB - boostA;
    return (a.id || '').localeCompare(b.id || '');
  });
}

/**
 * =================================================================================================
 * ADAPTATEURS ET EXPORTS DE COMPATIBILITÉ (App.tsx, AdCard.tsx, UserDashboard.tsx)
 * =================================================================================================
 */

export function getUserPreferences(): {
  categories: Record<string, number>;
  locations: Record<string, number>;
  viewedAdIds: string[];
} {
  return {
    categories: { ...memoryState.categories },
    locations: { ...memoryState.locations },
    viewedAdIds: [...memoryState.viewedAdIds],
  };
}

export function getUserSelectedPreferences(): {
  preferredCategories: string[];
  preferredProvinces: string[];
} {
  return {
    preferredCategories: [...memoryState.preferredCategories],
    preferredProvinces: [...memoryState.preferredProvinces],
  };
}

/**
 * Construit un objet UserSignals complet en un seul passage (performance).
 */
export function buildUserSignals(): UserSignals {
  const prefs = getUserPreferences();
  const selected = getUserSelectedPreferences();
  return {
    categoryAffinities: prefs.categories,
    locationAffinities: prefs.locations,
    preferredCategories: selected.preferredCategories,
    preferredProvinces: selected.preferredProvinces,
    viewedAdIds: prefs.viewedAdIds,
  };
}

/**
 * Enregistrement avec plafond quotidien par annonce (Phase 5.5).
 * Stocké en mémoire et synchronisé vers Firestore uniquement pour les utilisateurs connectés.
 */
export function recordAdInteraction(ad: Ad): void {
  try {
    if (!ad?.id) return;
    const today = new Date().toISOString().split('T')[0];
    const interactionKey = `${ad.id}_${today}`;

    for (const key of Object.keys(memoryState.interactionsToday)) {
      if (!key.endsWith(`_${today}`)) {
        delete memoryState.interactionsToday[key];
      }
    }

    if (memoryState.interactionsToday[interactionKey]) {
      return;
    }
    memoryState.interactionsToday[interactionKey] = true;

    if (ad.mainCategory) {
      memoryState.categories[ad.mainCategory] = (memoryState.categories[ad.mainCategory] || 0) + 1;
    }
    if (ad.location?.province) {
      memoryState.locations[ad.location.province] = (memoryState.locations[ad.location.province] || 0) + 1;
    }
    if (ad.location?.city) {
      memoryState.locations[ad.location.city] = (memoryState.locations[ad.location.city] || 0) + 1;
    }
    if (!memoryState.viewedAdIds.includes(ad.id)) {
      memoryState.viewedAdIds = [ad.id, ...memoryState.viewedAdIds].slice(0, 50);
    }
    writeLocalBrowsingPrefs();

    if (memoryState.userId && onPersonalizationSync) {
      memoryState.lastLocalMutationAt = Date.now();
      onPersonalizationSync({
        categories: { ...memoryState.categories },
        locations: { ...memoryState.locations },
        viewedAdIds: [...memoryState.viewedAdIds],
        updatedAtMs: memoryState.lastLocalMutationAt,
      } as any);
    }
  } catch (e) {
    console.warn('Could not record user interaction:', e);
  }
}

export function recordCategoryInterest(category: MainCategory | string): void {
  try {
    if (!category || category === 'ALL') return;
    const today = new Date().toISOString().split('T')[0];
    const key = `${category}_${today}`;
    for (const k of Object.keys(memoryState.categoryClicksToday)) {
      if (!k.endsWith(`_${today}`)) delete memoryState.categoryClicksToday[k];
    }
    if (memoryState.categoryClicksToday[key]) return;
    memoryState.categoryClicksToday[key] = true;

    memoryState.categories[category] = (memoryState.categories[category] || 0) + 1;
    memoryState.lastLocalMutationAt = Date.now();
    writeLocalBrowsingPrefs();
    if (memoryState.userId && onPersonalizationSync) {
      onPersonalizationSync({
        categories: { ...memoryState.categories },
        locations: { ...memoryState.locations },
        viewedAdIds: [...memoryState.viewedAdIds],
        updatedAtMs: memoryState.lastLocalMutationAt,
      } as any);
    }
  } catch (e) {
    console.warn('Could not record category interest:', e);
  }
}

/**
 * Calcul des catégories favorites sur l'ensemble du catalogue.
 */
export function getUserFavoriteCategories(
  allAds?: Ad[],
  activeFavoriteIds?: string[]
): Set<string> {
  const catSet = new Set<string>();
  if (!allAds) return catSet;

  const favIds = activeFavoriteIds;
  if (favIds && favIds.length > 0) {
    const idSet = new Set(favIds);
    for (const ad of allAds) {
      if (idSet.has(ad.id) && ad.mainCategory) {
        catSet.add(ad.mainCategory);
      }
    }
  }
  return catSet;
}

/**
 * Adaptateur de compatibilité : sortAdsPersonalized
 */
export function sortAdsPersonalized(
  ads: Ad[],
  activeFavoriteIds?: string[],
  now: number = Date.now(),
  searchQuery?: string
): Ad[] {
  const signals = buildUserSignals();
  const ctx: RankingContext = {
    now,
    signals,
    favoriteIds: activeFavoriteIds || [],
    searchQuery,
    config: DEFAULT_RANKING_CONFIG,
  };
  return rankAds(ads, ctx);
}

/**
 * Adaptateur de compatibilité : sortAdsRecent
 */
export function sortAdsRecent(
  ads: Ad[],
  now: number = Date.now(),
  activeFavoriteIds?: string[],
  searchQuery?: string
): Ad[] {
  const signals = buildUserSignals();
  const ctx: RankingContext = {
    now,
    signals,
    favoriteIds: activeFavoriteIds || [],
    searchQuery,
    config: DEFAULT_RANKING_CONFIG,
  };
  return rankAdsRecent(ads, ctx);
}

/**
 * Normalise le prix d'une annonce sur une base mensuelle pour comparer les tarifs équitablement (U13).
 */
export function normalizeAdPriceToMonthly(ad: Ad): number {
  const p = Number(ad.price || 0);
  if (!Number.isFinite(p) || p <= 0) return 0;
  const unit = ad.priceUnit as string | undefined;
  if (unit === 'heure') return p * 8 * 22;
  if (unit === 'jour') return p * 30;
  if (unit === 'semaine') return p * 4;
  if (unit === 'trimestre') return Math.round(p / 3);
  if (unit === 'an') return Math.round(p / 12);
  return p;
}

/**
 * Tri par prix équitable (Phase 4.9 & U13) :
 * Les annonces gratuites / 0 FCFA sont placées en fin de tri croissant ou décroissant.
 * Normalise les durées (heure, jour, semaine, mois, trimestre, an) pour une comparaison équitable.
 */
export function sortAdsByPriceAsc(ads: Ad[]): Ad[] {
  const nonZero: Ad[] = [];
  const zeroPrice: Ad[] = [];

  for (const ad of ads) {
    const p = Number(ad.price || 0);
    if (
      !Number.isFinite(p) ||
      p <= 0 ||
      ad.mainCategory === 'NECROLOGIE' ||
      ad.mainCategory === 'AVIS_DE_RECHERCHE' ||
      ad.autresEmploisData?.subCategory === "Demandeur d'emploi"
    ) {
      zeroPrice.push(ad);
    } else {
      nonZero.push(ad);
    }
  }

  nonZero.sort((a, b) => {
    const pDiff = normalizeAdPriceToMonthly(a) - normalizeAdPriceToMonthly(b);
    if (pDiff !== 0) return pDiff;
    return (new Date(b.publishedAt || b.createdAt || 0).getTime() || 0) - (new Date(a.publishedAt || a.createdAt || 0).getTime() || 0);
  });
  return [...nonZero, ...zeroPrice];
}

export function sortAdsByPriceDesc(ads: Ad[]): Ad[] {
  const nonZero: Ad[] = [];
  const zeroPrice: Ad[] = [];

  for (const ad of ads) {
    const p = Number(ad.price || 0);
    if (
      !Number.isFinite(p) ||
      p <= 0 ||
      ad.mainCategory === 'NECROLOGIE' ||
      ad.mainCategory === 'AVIS_DE_RECHERCHE' ||
      ad.autresEmploisData?.subCategory === "Demandeur d'emploi"
    ) {
      zeroPrice.push(ad);
    } else {
      nonZero.push(ad);
    }
  }

  nonZero.sort((a, b) => {
    const pDiff = normalizeAdPriceToMonthly(b) - normalizeAdPriceToMonthly(a);
    if (pDiff !== 0) return pDiff;
    return (new Date(b.publishedAt || b.createdAt || 0).getTime() || 0) - (new Date(a.publishedAt || a.createdAt || 0).getTime() || 0);
  });
  return [...nonZero, ...zeroPrice];
}
