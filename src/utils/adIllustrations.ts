import type { Ad, MainCategory } from '../types';

/**
 * Illustrations vitrines affichées quand une annonce n'a aucune photo.
 * Les fichiers SVG sont générés par `npm run illustrations` dans public/ et admin/public/.
 * Aucune URL n'est enregistrée dans l'annonce : la vignette est choisie à l'affichage.
 */
export interface IllustrationCategory {
  slug: string;
  /** Couleur de fond (reprise pour les marges quand l'image est affichée en « contain »). */
  background: string;
  /** Couleur du pictogramme. */
  accent: string;
  /** Pictogramme (nom lucide) utilisé si le type est inconnu. */
  icon: string;
  /** Type d'annonce -> pictogramme (nom lucide). */
  types: Record<string, string>;
}

export const ILLUSTRATIONS: Record<MainCategory, IllustrationCategory> = {
  IMMOBILIER: {
    slug: 'immobilier', background: '#D1FAE5', accent: '#047857', icon: 'house',
    types: {
      'Villa': 'house',
      'Maison': 'house',
      'Appartement': 'building-2',
      'Studio (1 chambre + 1 salon)': 'sofa',
      'Chambre américaine (chambre + coin cuisine)': 'chef-hat',
      'Chambre simple': 'bed-single',
      'Studio / Chambre': 'bed-double',
      'Terrain / Parcelle': 'land-plot',
      'Bureau / Local commercial': 'store',
      'Entrepôt': 'warehouse',
    },
  },
  MATERIEL_ROULANT: {
    slug: 'materiel-roulant', background: '#DBEAFE', accent: '#1D4ED8', icon: 'car-front',
    types: {
      'Voitures': 'car-front',
      'Camions Bennes': 'truck',
      'Camions Citernes': 'container',
      'Engins de chantiers': 'tractor',
      'Motos': 'motorbike',
      'Vélos': 'bike',
    },
  },
  BRIC_A_BRAC: {
    slug: 'bric-a-brac', background: '#FFEDD5', accent: '#C2410C', icon: 'package',
    types: {
      'Électronique & Smartphones': 'smartphone',
      'Électroménager': 'washing-machine',
      'Informatique & Bureautique': 'laptop',
      'Meubles & Décoration': 'sofa',
      'Mode & Vêtements': 'shirt',
      'Bricolage & Matériaux': 'hammer',
      'Autres objets': 'package',
    },
  },
  EMPLOI: {
    slug: 'emploi', background: '#EDE9FE', accent: '#6D28D9', icon: 'briefcase',
    types: {
      'Nounous (garde-bébé)': 'baby',
      'Cuisiniers': 'chef-hat',
      'Gardiens de nuit / de jour': 'shield-check',
      'Jardiniers': 'sprout',
      'Assistants aux personnes âgées': 'hand-heart',
      'Femmes de ménage / Repassage': 'brush-cleaning',
      'Chauffeurs particuliers': 'car-front',
    },
  },
  COURS_A_DOMICILE: {
    slug: 'cours', background: '#E0F2FE', accent: '#0369A1', icon: 'graduation-cap',
    types: {
      'Mathématiques': 'calculator',
      'Physique-Chimie': 'atom',
      'SVT (Sciences de la Vie et de la Terre)': 'leaf',
      'Français': 'book-open',
      'Anglais': 'languages',
      'Philosophie': 'brain',
      'Histoire-Géographie': 'globe',
      'Informatique': 'monitor',
      'Autre matière': 'graduation-cap',
    },
  },
  NECROLOGIE: {
    slug: 'necrologie', background: '#E2E8F0', accent: '#334155', icon: 'flower-2',
    types: {
      'Éducation nationale': 'book-open',
      'Police nationale': 'shield',
      'Armée': 'medal',
      'Santé': 'heart-pulse',
      'Autre': 'flower-2',
    },
  },
  AVIS_DE_RECHERCHE: {
    slug: 'avis-recherche', background: '#FEE2E2', accent: '#B91C1C', icon: 'search',
    types: {
      'Personne disparue': 'user-search',
      'Objet ou bien égaré': 'package',
      'Animal perdu': 'paw-print',
      'Document ou Titre officiel perdu': 'file-search',
      'Témoin recherché': 'eye',
      'Autre avis': 'megaphone',
    },
  },
  AUTRES_EMPLOIS: {
    slug: 'autres-emplois', background: '#CCFBF1', accent: '#0F766E', icon: 'briefcase',
    types: {
      "Demandeur d'emploi": 'user-round',
      "Offre d'emploi": 'briefcase',
      'Stage / Alternance': 'graduation-cap',
      'Freelance & Prestations': 'laptop',
      'Intérim & Saisonnier': 'calendar-clock',
    },
  },
  EVENEMENTS: {
    slug: 'evenements', background: '#FAE8FF', accent: '#A21CAF', icon: 'party-popper',
    types: {
      'Mariage': 'gem',
      'Soirée': 'music',
      'Anniversaire': 'cake',
      'Gala & Cérémonie': 'award',
      'Concert & Spectacle': 'ticket',
      'Baptême & Communion': 'church',
      'Conférence & Séminaire': 'presentation',
      'Autre événement': 'party-popper',
    },
  },
};

const DEFAULT_ILLUSTRATION = '/illustrations/annonce.svg';

export function slugifyAdType(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

type IllustratedAd = Partial<
  Pick<
    Ad,
    | 'mainCategory'
    | 'propertyType'
    | 'vehicleData'
    | 'bricCategory'
    | 'domesticJobType'
    | 'tutoringData'
    | 'necrologieData'
    | 'avisRechercheData'
    | 'autresEmploisData'
    | 'eventData'
    | 'images'
  >
>;

function getAdType(ad: IllustratedAd): string | undefined {
  switch (ad.mainCategory) {
    case 'IMMOBILIER': return ad.propertyType;
    case 'MATERIEL_ROULANT': return ad.vehicleData?.category;
    case 'BRIC_A_BRAC': return ad.bricCategory;
    case 'EMPLOI': return ad.domesticJobType;
    case 'COURS_A_DOMICILE': return ad.tutoringData?.subject;
    case 'NECROLOGIE': return ad.necrologieData?.ministry;
    case 'AVIS_DE_RECHERCHE': return ad.avisRechercheData?.category;
    case 'AUTRES_EMPLOIS': return ad.autresEmploisData?.subCategory;
    case 'EVENEMENTS': return ad.eventData?.eventType;
    default: return undefined;
  }
}

/** Illustration correspondant à la catégorie et au type de l'annonce. */
export function getAdIllustration(ad?: IllustratedAd | null): string {
  const category = ad?.mainCategory ? ILLUSTRATIONS[ad.mainCategory] : undefined;
  if (!ad || !category) return DEFAULT_ILLUSTRATION;
  const type = getAdType(ad);
  return type && Object.prototype.hasOwnProperty.call(category.types, type)
    ? `/illustrations/${category.slug}-${slugifyAdType(type)}.svg`
    : `/illustrations/${category.slug}.svg`;
}

/** Image principale : première photo de l'annonce, sinon son illustration. */
export function getAdCoverImage(ad: IllustratedAd): string {
  return ad.images?.[0] || getAdIllustration(ad);
}

/** Couleur de fond de l'illustration, pour les cadres en « object-contain ». */
export function getAdIllustrationBackground(ad: IllustratedAd): string {
  return (ad.mainCategory && ILLUSTRATIONS[ad.mainCategory]?.background) || '#DCE3EA';
}
