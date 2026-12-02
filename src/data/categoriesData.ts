import { 
  AvisRechercheCategory,
  AutresEmploisSubCategory,
  BricABracCategory, 
  DomesticJobType, 
  EventType,
  MainCategory,
  NecrologieMinistry, 
  PropertyType, 
  RollingStockCategory, 
  TutoringLevel, 
  TutoringSubject 
} from '../types';

export const PROPERTY_TYPES: PropertyType[] = [
  'Villa',
  'Maison',
  'Appartement',
  'Studio (1 chambre + 1 salon)',
  'Chambre américaine (chambre + coin cuisine)',
  'Chambre simple',
  'Studio / Chambre',
  'Terrain / Parcelle',
  'Bureau / Local commercial',
  'Entrepôt'
];

export const BRIC_A_BRAC_CATEGORIES: BricABracCategory[] = [
  'Électronique & Smartphones',
  'Électroménager',
  'Informatique & Bureautique',
  'Meubles & Décoration',
  'Mode & Vêtements',
  'Bricolage & Matériaux',
  'Autres objets'
];

export const HOME_JOB_TYPES: DomesticJobType[] = [
  'Nounous (garde-bébé)',
  'Cuisiniers',
  'Gardiens de nuit / de jour',
  'Jardiniers',
  'Assistants aux personnes âgées',
  'Femmes de ménage / Repassage',
  'Chauffeurs particuliers'
];

export const BUILDING_JOB_TYPES: DomesticJobType[] = [
  'Maçons',
  'Plombiers',
  'Carreleurs',
  'Peintres',
  'Électriciens',
  'Menuisiers',
  'Plâtriers / Plafonniers',
  'Soudeurs / Ferrailleurs',
  'Charpentiers / Couvreurs',
  'Manœuvres de chantier',
  'Autres métiers du bâtiment'
];

export const DOMESTIC_JOB_TYPES: DomesticJobType[] = [...HOME_JOB_TYPES, ...BUILDING_JOB_TYPES];

export const NECROLOGIE_MINISTRIES: NecrologieMinistry[] = [
  'Éducation nationale',
  'Police nationale',
  'Armée',
  'Santé',
  'Autre'
];

export const TUTORING_SUBJECTS: TutoringSubject[] = [
  'Mathématiques',
  'Physique-Chimie',
  'SVT (Sciences de la Vie et de la Terre)',
  'Français',
  'Anglais',
  'Philosophie',
  'Histoire-Géographie',
  'Informatique',
  'Autre matière'
];

export const TUTORING_LEVELS: TutoringLevel[] = [
  'Tous niveaux',
  'Primaire',
  'Collège',
  'Lycée',
  'Supérieur / Université'
];

export const AVIS_RECHERCHE_CATEGORIES: AvisRechercheCategory[] = [
  'Personne disparue',
  'Objet ou bien égaré',
  'Animal perdu',
  'Document ou Titre officiel perdu',
  'Témoin recherché',
  'Autre avis'
];

export const AUTRES_EMPLOIS_SUBCATEGORIES: AutresEmploisSubCategory[] = [
  "Demandeur d'emploi",
  "Offre d'emploi",
  'Stage / Alternance',
  'Freelance & Prestations',
  'Intérim & Saisonnier'
];

export const EVENT_TYPES: EventType[] = [
  'Mariage',
  'Soirée',
  'Anniversaire',
  'Gala & Cérémonie',
  'Concert & Spectacle',
  'Baptême & Communion',
  'Conférence & Séminaire',
  'Autre événement'
];

export const PRICING_CONFIG = {
  durations: [
    { days: 3, label: '3 Jours (Express)', price: 1500 },
    { days: 7, label: '7 Jours (1 Semaine)', price: 3000 },
    { days: 15, label: '15 Jours (2 Semaines)', price: 5500 },
    { days: 30, label: '30 Jours (1 Mois - Populaire)', price: 9500 },
    { days: 60, label: '60 Jours (2 Mois)', price: 16000 }
  ],
  includedImages: 3, // 3 premières photos incluses sans supplément en Standard/Pro (4 en Élite, 5 en Business)
  pricePerExtraImage: 500, // 500 FCFA par photo supplémentaire
  maxImages: 5, // Plafond maximal de photos par annonce (3 Standard/Pro, 4 Élite, 5 Business)
  videoPrice: 2000, // FCFA pour courte vidéo descriptive (30s max)
  maxCharLength: 4000 // Limite de caractères du descriptif (4000 caractères max aligné sur firestore.rules)
};

export const MAIN_CATEGORY_LABELS: Record<MainCategory, string> = {
  IMMOBILIER: 'Immobilier',
  MATERIEL_ROULANT: 'Matériel roulant',
  BRIC_A_BRAC: 'Bric-à-Brac',
  EMPLOI: 'Emploi maison & bâtiment',
  COURS_A_DOMICILE: 'Cours à domicile',
  NECROLOGIE: 'Nécrologie',
  AVIS_DE_RECHERCHE: 'Avis de recherche',
  AUTRES_EMPLOIS: 'Autres emplois',
  EVENEMENTS: 'Événements',
};

export function getCategoryLabel(category?: MainCategory | string): string {
  if (!category) return 'Annonce';
  return MAIN_CATEGORY_LABELS[category as MainCategory] || String(category);
}
