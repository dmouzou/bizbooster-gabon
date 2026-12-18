import { MAIN_CATEGORY_LABELS } from '../data/categoriesData';
import {
  Ad,
  JobAdKind,
  MainCategory,
  NecrologieMinistry,
  PropertyType,
  RollingStockCategory,
  TransactionType,
  TutoringAdKind,
  TutoringLevel,
  TutoringSubject,
} from '../types';
import { isPublicCatalogAd } from './ads';
import { isBuildingSectorJobAd } from './formatters';
import { isAdVipCornerEligible } from './vipCorner';

/**
 * Normalise un texte pour la recherche et la comparaison de filtres :
 * - minuscules, suppression des accents (NFD)
 * - suppression des élisions françaises courantes (d', l', qu', etc.)
 * - conversion de la ponctuation / tirets (ex: bric-à-brac) en espaces
 */
export function normalizeSearchText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(?:^|\s)(?:qu|[cdjlmnst])['’`]/gi, ' ')
    .replace(/['’`\-_/.,;:!?()[\]{}"«»]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const CATEGORY_NAMES_MAP: Record<string, string> = {
  IMMOBILIER:
    'immobilier logement habitat villa maison appartement studio chambre terrain parcelle bureau entrepot vente location',
  MATERIEL_ROULANT:
    'materiel roulant vehicule voiture moto scooter velo camion benne citerne engin chantier btp pelleteuse bulldozer automobile vente location',
  BRIC_A_BRAC:
    'bric a brac equipement occasion electronique smartphone electromenager informatique bureautique meubles decoration mode vetement bricolage materiaux',
  EMPLOI:
    'emploi emplois domestiques metiers de maison batiment macon plombier carreleur peintre electricien menuisier soudeur charpentier couvreur platrier manoeuvre chantier nounou garde bebe cuisinier gardien jardinier femme de menage repassage chauffeur particulier travail',
  COURS_A_DOMICILE:
    'cours a domicile soutien scolaire repetiteur tuteur enseignant mathematiques physique chimie svt francais anglais philosophie histoire geographie informatique primaire college lycee universite',
  NECROLOGIE:
    'necrologie avis obseques deces hommage disparition veillee mortuaire enterrement inhumation funerailles eglise cimetiere ministere armee sante police education',
  AVIS_DE_RECHERCHE:
    'avis de recherche alerte disparition personne disparue objet egare animal perdu document officiel titre foncier temoin recherche recompense signalement urgence',
  AUTRES_EMPLOIS:
    'autres emplois metiers offre emploi demandeur emploi stage alternance freelance prestations interim travail recrutement cv curriculum vitae cdi cdd',
  EVENEMENTS:
    'evenements evenement mariage soiree anniversaire gala ceremonie concert spectacle bapteme communion conference seminaire fete reception salle billet entree',
};

const VEHICLE_SUBTYPE_KEYWORDS: Record<string, string[]> = {
  // Citernes (TANKER_TRUCK_TYPES)
  'citerne carburant (hydrocarbures)': ['carburant', 'hydrocarbure', 'essence', 'gasoil', 'diesel'],
  'citerne eau potable': ['eau', 'potable'],
  'citerne vidange / assainissement': ['vidange', 'assainissement', 'fosse'],
  'citerne huile / alimentaire': ['huile', 'alimentaire'],
  'citerne bitume / goudron': ['bitume', 'goudron'],
  // Engins de chantiers (HEAVY_MACHINERY_TYPES)
  'pelleteuses (excavatrices)': ['pelleteuse', 'excavatrice', 'pelle'],
  'compacteurs (rouleaux compresseurs)': ['compacteur', 'rouleau compresseur', 'rouleau'],
  'nivelleuses (graders)': ['nivelleuse', 'grader'],
  'chargeurs sur pneus (loaders)': ['chargeur', 'chargeuse', 'loader', 'trax'],
  bulldozers: ['bulldozer', 'bouteur'],
  'tractopelles (backhoe loaders)': ['tractopelle', 'backhoe'],
  'grues mobiles': ['grue'],
  foreuses: ['foreuse', 'forage'],
  'chariots élévateurs (fenwicks)': ['chariot', 'elevateur', 'fenwick', 'manitou'],
  // Motos (MOTORBIKE_TYPES)
  'scooters (125cc / 150cc)': ['scooter', '125cc', '150cc'],
  'taxis-motos (bajaj boxer, tvs king)': ['taxi moto', 'bajaj', 'boxer', 'tvs'],
  'motos routières': ['routiere', 'moto'],
  'motos cross / tout-terrain': ['cross', 'tout terrain', 'trail'],
  'quads / buggys': ['quad', 'buggy'],
  // Vélos (BICYCLE_TYPES)
  'vtt (vélo tout-terrain)': ['vtt', 'tout terrain'],
  'vtc (vélo tout-chemin)': ['vtc', 'tout chemin'],
  'vélo de route / course': ['route', 'course'],
  'vélo électrique (vae)': ['electrique', 'vae'],
  'vélo pour enfants': ['enfant', 'bmx'],
};

function matchesTokenWithLightPlural(text: string, token: string): boolean {
  if (!token) return true;
  if (text.includes(token)) return true;
  if (token.length >= 4 && token.endsWith('s')) {
    return text.includes(token.slice(0, -1));
  }
  if (token.length >= 4 && !token.endsWith('s')) {
    return text.includes(`${token}s`);
  }
  return false;
}

export function getAdSearchableFields(ad: Ad): string[] {
  const anyAd = ad as Ad & Record<string, unknown>;
  return [
    ad.title || '',
    ad.description || '',
    ad.mainCategory || '',
    MAIN_CATEGORY_LABELS[ad.mainCategory] || '',
    CATEGORY_NAMES_MAP[ad.mainCategory] || '',
    ad.contactName || '',
    ad.location?.province || '',
    ad.location?.city || '',
    ad.location?.neighborhood || '',
    ad.transactionType || '',
    ad.propertyType || '',
    ad.vehicleData?.category || '',
    ad.vehicleData?.brand || '',
    ad.vehicleData?.model || '',
    ad.bricCategory || '',
    ad.domesticJobType || String(anyAd.jobType || ''),
    ad.tutoringData?.subject || String(anyAd.tutoringSubject || ''),
    String(((ad.tutoringData as unknown) as Record<string, unknown> | undefined)?.customSubject || ''),
    ad.tutoringData?.level || String(anyAd.tutoringLevel || ''),
    ad.tutoringData?.kind || String(anyAd.tutoringKind || ''),
    ad.necrologieData?.ministry || String(anyAd.necroMinistry || ''),
    ad.necrologieData?.deceasedName || '',
    ad.necrologieData?.ceremonyLocation || '',
    ad.necrologieData?.ceremonyDate || '',
    ad.necrologieData?.funeralProgram || '',
    ad.necrologieData?.familyContact || '',
    ad.avisRechercheData?.category || '',
    ad.avisRechercheData?.targetName || '',
    ad.avisRechercheData?.lastSeenLocation || '',
    ad.avisRechercheData?.lastSeenDate || '',
    ad.avisRechercheData?.contactEmergency || '',
    ad.autresEmploisData?.subCategory || '',
    ad.autresEmploisData?.profession || '',
    ad.autresEmploisData?.contractType || '',
    ad.autresEmploisData?.experienceYears || '',
    ad.autresEmploisData?.jobDocFileName || '',
    ad.eventData?.eventType || '',
    ad.eventData?.venue || '',
    ad.eventData?.organizer || '',
    ad.eventData?.eventDate || '',
    ad.eventData?.dressCode || '',
    ad.cvFileName || '',
    ad.cvFileType || '',
  ];
}

export function doesAdMatchSearchQuery(ad: Ad, rawQuery: string): boolean {
  const query = normalizeSearchText(rawQuery);
  if (!query) return true;

  const tokens = query.split(' ').filter(Boolean);
  if (tokens.length === 0) return true;

  const fullText = normalizeSearchText(getAdSearchableFields(ad).join(' '));
  return tokens.every((token) => matchesTokenWithLightPlural(fullText, token));
}

export function scoreAdSearchRelevance(ad: Ad, rawQuery: string): number {
  const q = normalizeSearchText(rawQuery);
  if (!q) return 0;

  const title = normalizeSearchText(ad.title || '');
  const desc = normalizeSearchText(ad.description || '');
  const structured = normalizeSearchText(
    [
      ad.location?.province || '',
      ad.location?.city || '',
      ad.location?.neighborhood || '',
      ad.propertyType || '',
      ad.vehicleData?.category || '',
      ad.vehicleData?.brand || '',
      ad.vehicleData?.model || '',
      ad.bricCategory || '',
      ad.domesticJobType || '',
      ad.tutoringData?.subject || '',
      String(((ad.tutoringData as unknown) as Record<string, unknown> | undefined)?.customSubject || ''),
      ad.tutoringData?.level || '',
      ad.necrologieData?.ministry || '',
      ad.necrologieData?.deceasedName || '',
      ad.avisRechercheData?.category || '',
      ad.avisRechercheData?.targetName || '',
      ad.autresEmploisData?.subCategory || '',
      ad.autresEmploisData?.profession || '',
      ad.eventData?.eventType || '',
      ad.eventData?.venue || '',
    ].join(' ')
  );

  let score = 0;
  if (title === q) {
    score += 1000;
  } else if (title.startsWith(q)) {
    score += 650;
  } else if (title.includes(q)) {
    score += 420;
  }

  const tokens = q.split(' ').filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => matchesTokenWithLightPlural(title, t))) {
    score += 240;
  }

  if (structured.includes(q)) {
    score += 200;
  } else if (tokens.length > 0 && tokens.some((t) => matchesTokenWithLightPlural(structured, t))) {
    score += 110;
  }

  if (desc.includes(q)) {
    score += 90;
  } else if (tokens.length > 0 && tokens.every((t) => matchesTokenWithLightPlural(desc, t))) {
    score += 50;
  }

  return score;
}

export interface SearchCategorySuggestion {
  category: MainCategory;
  label: string;
  count: number;
}

export interface SearchSuggestionResult {
  totalMatches: number;
  matchingCategories: SearchCategorySuggestion[];
  topAds: Ad[];
}

export function getSearchSuggestions(
  ads: Ad[],
  rawQuery: string,
  options: { showTestAds: boolean; now?: number; maxAds?: number; maxCategories?: number }
): SearchSuggestionResult {
  const query = normalizeSearchText(rawQuery);
  if (!query) {
    return { totalMatches: 0, matchingCategories: [], topAds: [] };
  }

  const now = options.now ?? Date.now();
  const maxAds = options.maxAds ?? 5;
  const maxCategories = options.maxCategories ?? 4;

  const matched = ads.filter(
    (ad) => isPublicCatalogAd(ad, options.showTestAds, now) && doesAdMatchSearchQuery(ad, rawQuery)
  );

  const counts = new Map<MainCategory, number>();
  const scored: { ad: Ad; score: number }[] = [];

  for (const ad of matched) {
    counts.set(ad.mainCategory, (counts.get(ad.mainCategory) || 0) + 1);
    scored.push({ ad, score: scoreAdSearchRelevance(ad, rawQuery) });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.ad.viewsCount || 0) - (a.ad.viewsCount || 0);
  });

  const matchingCategories: SearchCategorySuggestion[] = Array.from(counts.entries())
    .map(([category, count]) => ({
      category,
      label: MAIN_CATEGORY_LABELS[category] || category,
      count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, maxCategories);

  return {
    totalMatches: matched.length,
    matchingCategories,
    topAds: scored.slice(0, maxAds).map((s) => s.ad),
  };
}

export interface CatalogFilterState {
  activeCategory: MainCategory | 'ALL';
  searchQuery: string;
  isVipCornerActive: boolean;
  isFavoritesOnly: boolean;

  // Global ('ALL') & cross-category
  globalTransaction: TransactionType | 'ALL';
  globalProvince: string;
  globalCity: string;
  priceMin: string;
  priceMax: string;

  // Immobilier
  immoTransaction: TransactionType | 'ALL';
  immoPropertyType: PropertyType | 'ALL';
  immoProvince: string;
  immoCity: string;
  immoNeighborhood: string;

  // Matériel roulant
  vehicleSubcategory: RollingStockCategory | 'ALL';
  vehicleBrand: string;
  vehicleModel: string;
  vehicleTransaction: TransactionType | 'ALL';
  vehicleProvince: string;
  vehicleCity: string;

  // Bric-à-Brac
  bricCategory: string;

  // Localisation générique (Bric-à-Brac / Avis / Autres emplois / Événements)
  extraProvince: string;
  extraCity: string;

  // Emploi
  emploiJobKind: JobAdKind | 'ALL';
  emploiJobType: string;
  emploiProvince: string;
  emploiCity: string;

  // Cours à domicile
  tutoringKind: TutoringAdKind | 'ALL';
  tutoringSubject: TutoringSubject | 'ALL';
  tutoringLevel: TutoringLevel | 'ALL';
  tutoringProvince: string;
  tutoringCity: string;

  // Nécrologie
  necroMinistry: NecrologieMinistry | 'ALL';

  // Avis de recherche
  avisFilterCategory: string;

  // Autres emplois
  autresEmploisFilterSub: string;

  // Événements
  eventFilterType: string;
}

function normalizedEqualsOrContains(adVal: unknown, filterVal: string): boolean {
  if (!adVal) return false;
  const normAd = normalizeSearchText(String(adVal));
  const normFilter = normalizeSearchText(filterVal);
  if (!normAd || !normFilter) return false;
  return normAd === normFilter || normAd.includes(normFilter) || normFilter.includes(normAd);
}

function normalizedExact(adVal: unknown, filterVal: string): boolean {
  if (!filterVal) return true;
  if (!adVal) return false;
  return normalizeSearchText(String(adVal)) === normalizeSearchText(filterVal);
}

export function isAdWithoutApplicablePrice(ad: Ad): boolean {
  if (ad.mainCategory === 'NECROLOGIE' || ad.mainCategory === 'AVIS_DE_RECHERCHE') {
    return true;
  }
  if (isBuildingSectorJobAd(ad)) {
    return true;
  }
  return false;
}

function matchesGlobalTransaction(ad: Ad, globalTransaction: TransactionType | 'ALL'): boolean {
  if (globalTransaction === 'ALL') return true;
  if (globalTransaction === 'EMPLOYER') {
    return (
      ad.mainCategory === 'EMPLOI' ||
      ad.mainCategory === 'AUTRES_EMPLOIS' ||
      ad.transactionType === 'EMPLOYER' ||
      ad.transactionType === 'A_EMPLOYER'
    );
  }
  return ad.transactionType === globalTransaction;
}

function matchesVehicleBrand(ad: Ad, brand: string): boolean {
  if (!brand) return true;
  const normBrand = normalizeSearchText(brand);
  if (ad.vehicleData?.brand && normalizeSearchText(ad.vehicleData.brand) === normBrand) {
    return true;
  }
  const fallbackText = normalizeSearchText(`${ad.title || ''} ${ad.description || ''}`);
  return fallbackText.includes(normBrand);
}

function matchesVehicleModelOrSubtype(ad: Ad, modelOrSubtype: string): boolean {
  if (!modelOrSubtype) return true;
  const normTarget = normalizeSearchText(modelOrSubtype);
  if (ad.vehicleData?.model) {
    const normModel = normalizeSearchText(ad.vehicleData.model);
    if (normModel === normTarget || normModel.includes(normTarget)) {
      return true;
    }
  }
  const fallbackText = normalizeSearchText(`${ad.title || ''} ${ad.description || ''}`);
  if (fallbackText.includes(normTarget)) {
    return true;
  }
  const mappedKeywords = VEHICLE_SUBTYPE_KEYWORDS[modelOrSubtype.toLowerCase()];
  if (mappedKeywords) {
    return mappedKeywords.some((kw) => fallbackText.includes(normalizeSearchText(kw)));
  }
  return false;
}

/**
 * Filtre unifié du catalogue public pour toutes les rubriques (Desktop & Mobile).
 */
export function filterCatalogAds(
  ads: Ad[],
  state: CatalogFilterState,
  opts: { showTestAds: boolean; favoriteIds: string[]; now?: number }
): Ad[] {
  const now = opts.now ?? Date.now();
  const minPriceParsed = state.priceMin.trim() !== '' ? Number(state.priceMin) : NaN;
  const maxPriceParsed = state.priceMax.trim() !== '' ? Number(state.priceMax) : NaN;
  const hasMinPrice = Number.isFinite(minPriceParsed) && minPriceParsed >= 0;
  const hasMaxPrice = Number.isFinite(maxPriceParsed) && maxPriceParsed >= 0;

  return ads.filter((ad) => {
    const anyAd = ad as Ad & Record<string, unknown>;

    if (!isPublicCatalogAd(ad, opts.showTestAds, now)) {
      return false;
    }

    // Coin VIP (Immobilier & Matériel roulant uniquement)
    if (state.isVipCornerActive) {
      const isEligible =
        isAdVipCornerEligible(ad) &&
        (ad.mainCategory === 'IMMOBILIER' || ad.mainCategory === 'MATERIEL_ROULANT');
      if (!isEligible) {
        return false;
      }
    }

    // Annonces favorites
    if (state.isFavoritesOnly && !opts.favoriteIds.includes(ad.id)) {
      return false;
    }

    // 1. Catégorie principale
    if (state.activeCategory !== 'ALL' && ad.mainCategory !== state.activeCategory) {
      return false;
    }

    // 2. Recherche textuelle globale
    if (state.searchQuery.trim() && !doesAdMatchSearchQuery(ad, state.searchQuery)) {
      return false;
    }

    // 3. Fourchette de prix Min / Max (FCFA)
    if (hasMinPrice || hasMaxPrice) {
      if (isAdWithoutApplicablePrice(ad)) {
        return false;
      }
      const adPrice = Number(ad.price) || 0;
      const adCeiling = Number(ad.priceMax) > adPrice ? Number(ad.priceMax) : adPrice;
      if (hasMinPrice && adCeiling < minPriceParsed) {
        return false;
      }
      if (hasMaxPrice && adPrice > maxPriceParsed) {
        return false;
      }
    }

    // 4. Filtres globaux en vue "Tout"
    if (state.activeCategory === 'ALL') {
      if (!matchesGlobalTransaction(ad, state.globalTransaction)) {
        return false;
      }
      if (state.globalProvince && !normalizedExact(ad.location?.province, state.globalProvince)) {
        return false;
      }
      if (state.globalCity && !normalizedExact(ad.location?.city, state.globalCity)) {
        return false;
      }
    }

    // 5. Immobilier
    if (state.activeCategory === 'IMMOBILIER') {
      const effectiveImmoTrans =
        state.immoTransaction !== 'ALL'
          ? state.immoTransaction
          : state.globalTransaction === 'VENTE' || state.globalTransaction === 'LOCATION'
          ? state.globalTransaction
          : 'ALL';
      if (effectiveImmoTrans !== 'ALL' && ad.transactionType !== effectiveImmoTrans) {
        return false;
      }
      if (state.immoProvince && !normalizedExact(ad.location?.province, state.immoProvince)) {
        return false;
      }
      if (state.immoCity && !normalizedExact(ad.location?.city, state.immoCity)) {
        return false;
      }
      if (
        state.immoNeighborhood &&
        !normalizedExact(ad.location?.neighborhood, state.immoNeighborhood)
      ) {
        return false;
      }
      if (
        state.immoPropertyType !== 'ALL' &&
        !normalizedExact(ad.propertyType, state.immoPropertyType)
      ) {
        return false;
      }
    }

    // 6. Matériel roulant
    if (state.activeCategory === 'MATERIEL_ROULANT') {
      const effectiveVehTrans =
        state.vehicleTransaction !== 'ALL'
          ? state.vehicleTransaction
          : state.globalTransaction === 'VENTE' || state.globalTransaction === 'LOCATION'
          ? state.globalTransaction
          : 'ALL';
      if (effectiveVehTrans !== 'ALL' && ad.transactionType !== effectiveVehTrans) {
        return false;
      }
      if (
        state.vehicleSubcategory !== 'ALL' &&
        !normalizedExact(ad.vehicleData?.category, state.vehicleSubcategory)
      ) {
        return false;
      }
      if (state.vehicleBrand && !matchesVehicleBrand(ad, state.vehicleBrand)) {
        return false;
      }
      if (state.vehicleModel && !matchesVehicleModelOrSubtype(ad, state.vehicleModel)) {
        return false;
      }
      if (state.vehicleProvince && !normalizedExact(ad.location?.province, state.vehicleProvince)) {
        return false;
      }
      if (state.vehicleCity && !normalizedExact(ad.location?.city, state.vehicleCity)) {
        return false;
      }
    }

    // 7. Bric-à-Brac
    if (state.activeCategory === 'BRIC_A_BRAC') {
      if (state.bricCategory && state.bricCategory !== 'ALL') {
        if (!normalizedEqualsOrContains(ad.bricCategory, state.bricCategory)) {
          return false;
        }
      }
    }

    // 8. Cours à domicile
    if (state.activeCategory === 'COURS_A_DOMICILE') {
      const adKind = ad.tutoringData?.kind || (anyAd.tutoringKind as string | undefined);
      if (state.tutoringKind !== 'ALL' && (!adKind || adKind !== state.tutoringKind)) {
        return false;
      }
      const adSubject = ad.tutoringData?.subject || (anyAd.tutoringSubject as string | undefined);
      if (
        state.tutoringSubject !== 'ALL' &&
        !normalizedEqualsOrContains(adSubject, state.tutoringSubject)
      ) {
        return false;
      }
      const adLevel = ad.tutoringData?.level || (anyAd.tutoringLevel as string | undefined);
      if (
        state.tutoringLevel !== 'ALL' &&
        !normalizedEqualsOrContains(adLevel, state.tutoringLevel)
      ) {
        return false;
      }
      if (state.tutoringProvince && !normalizedExact(ad.location?.province, state.tutoringProvince)) {
        return false;
      }
      if (state.tutoringCity && !normalizedExact(ad.location?.city, state.tutoringCity)) {
        return false;
      }
    }

    // 9. Nécrologie (diffusion nationale, corps professionnel / ministère)
    if (state.activeCategory === 'NECROLOGIE') {
      const adMinistry = ad.necrologieData?.ministry || (anyAd.necroMinistry as string | undefined);
      if (
        state.necroMinistry !== 'ALL' &&
        !normalizedEqualsOrContains(adMinistry, state.necroMinistry)
      ) {
        return false;
      }
    }

    // 10. Emploi Maison & Bâtiment
    if (state.activeCategory === 'EMPLOI') {
      const isDemand =
        ad.jobKind === 'DEMANDE_EMPLOI' || ad.transactionType === 'CHERCHE_EMPLOI';
      const effectiveKind =
        state.emploiJobKind !== 'ALL'
          ? state.emploiJobKind
          : state.globalTransaction === 'EMPLOYER'
          ? 'OFFRE_EMPLOI'
          : 'ALL';
      if (effectiveKind === 'OFFRE_EMPLOI' && isDemand) {
        return false;
      }
      if (effectiveKind === 'DEMANDE_EMPLOI' && !isDemand) {
        return false;
      }
      const adJobType = ad.domesticJobType || (anyAd.jobType as string | undefined);
      if (
        state.emploiJobType !== 'ALL' &&
        !normalizedEqualsOrContains(adJobType, state.emploiJobType)
      ) {
        return false;
      }
      if (state.emploiProvince && !normalizedExact(ad.location?.province, state.emploiProvince)) {
        return false;
      }
      if (state.emploiCity && !normalizedExact(ad.location?.city, state.emploiCity)) {
        return false;
      }
    }

    // 11. Localisation générique (Bric-à-Brac / Avis / Autres Emplois / Événements)
    if (
      state.activeCategory === 'BRIC_A_BRAC' ||
      state.activeCategory === 'AVIS_DE_RECHERCHE' ||
      state.activeCategory === 'AUTRES_EMPLOIS' ||
      state.activeCategory === 'EVENEMENTS'
    ) {
      if (state.extraProvince && !normalizedExact(ad.location?.province, state.extraProvince)) {
        return false;
      }
      if (state.extraCity && !normalizedExact(ad.location?.city, state.extraCity)) {
        return false;
      }
    }

    // 12. Avis de recherche
    if (state.activeCategory === 'AVIS_DE_RECHERCHE' && state.avisFilterCategory !== 'ALL') {
      if (!normalizedExact(ad.avisRechercheData?.category, state.avisFilterCategory)) {
        return false;
      }
    }

    // 13. Autres Emplois
    if (state.activeCategory === 'AUTRES_EMPLOIS') {
      if (state.autresEmploisFilterSub !== 'ALL') {
        const sub: string = ad.autresEmploisData?.subCategory || '';
        const isDemandSub =
          normalizeSearchText(state.autresEmploisFilterSub) ===
          normalizeSearchText("Demandeur d'emploi");
        const adIsDemandAlias =
          normalizeSearchText(sub) === normalizeSearchText("Demandeur d'emploi") ||
          sub === 'DEMANDE_EMPLOI';
        if (isDemandSub) {
          if (!adIsDemandAlias) return false;
        } else if (!normalizedExact(sub, state.autresEmploisFilterSub)) {
          return false;
        }
      }
      if (
        state.globalTransaction === 'EMPLOYER' &&
        (ad.autresEmploisData?.subCategory === "Demandeur d'emploi" ||
          ad.transactionType === 'CHERCHE_EMPLOI')
      ) {
        return false;
      }
    }

    // 14. Événements
    if (state.activeCategory === 'EVENEMENTS' && state.eventFilterType !== 'ALL') {
      if (!normalizedExact(ad.eventData?.eventType, state.eventFilterType)) {
        return false;
      }
    }

    return true;
  });
}

function hasActivePaidBoost(ad: Ad, now: number): boolean {
  if (!ad.isFeatured || !ad.featuredUntil) return false;
  const exp = new Date(ad.featuredUntil).getTime();
  return !Number.isNaN(exp) && exp > now;
}

/**
 * Suggestions « Voir plutôt » lorsque la recherche ou les filtres ne renvoient aucun résultat.
 * Les annonces de comptes VIP (exonérés) et les annonces boostées y figurent au même niveau.
 */
export function getZeroResultsFallbackSuggestions(
  ads: Ad[],
  options: {
    activeCategory: MainCategory | 'ALL';
    showTestAds: boolean;
    now?: number;
    limit?: number;
  }
): Ad[] {
  const now = options.now ?? Date.now();
  const limit = options.limit ?? 8;

  const promoted = ads.filter((ad) => {
    if (!isPublicCatalogAd(ad, options.showTestAds, now)) return false;
    const isVipAccountAd = Boolean(ad.isOwnerVip) || (ad.ownerTier as unknown) === 'VIP';
    const isBoosted = hasActivePaidBoost(ad, now);
    return isBoosted || isVipAccountAd;
  });

  if (promoted.length === 0) return [];

  return [...promoted]
    .sort((a, b) => {
      const aSameCat =
        options.activeCategory !== 'ALL' && a.mainCategory === options.activeCategory ? 1 : 0;
      const bSameCat =
        options.activeCategory !== 'ALL' && b.mainCategory === options.activeCategory ? 1 : 0;
      if (bSameCat !== aSameCat) return bSameCat - aSameCat;

      const timeA = new Date(a.featuredAt || a.publishedAt || a.createdAt || 0).getTime();
      const timeB = new Date(b.featuredAt || b.publishedAt || b.createdAt || 0).getTime();
      if (timeB !== timeA) return timeB - timeA;
      return (b.viewsCount || 0) - (a.viewsCount || 0);
    })
    .slice(0, limit);
}
