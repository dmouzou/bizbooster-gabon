import { normalizeRole, type UserRole } from './utils/roles';
export type { UserRole };
export { normalizeRole };

export type MainCategory = 
  | 'IMMOBILIER' 
  | 'MATERIEL_ROULANT' 
  | 'BRIC_A_BRAC' 
  | 'EMPLOI' 
  | 'COURS_A_DOMICILE' 
  | 'NECROLOGIE'
  | 'AVIS_DE_RECHERCHE'
  | 'AUTRES_EMPLOIS'
  | 'EVENEMENTS';

export type TransactionType = 'VENTE' | 'LOCATION' | 'EMPLOYER' | 'A_EMPLOYER' | 'CHERCHE_EMPLOI';
export type JobAdKind = 'OFFRE_EMPLOI' | 'DEMANDE_EMPLOI'; // Point 8: Offre (Recruteur cherche un employé) vs Demande (Candidat cherche à travailler)

export type PropertyType = 
  | 'Villa'
  | 'Maison'
  | 'Appartement'
  | 'Studio (1 chambre + 1 salon)'
  | 'Chambre américaine (chambre + coin cuisine)'
  | 'Chambre simple'
  | 'Studio / Chambre'
  | 'Terrain / Parcelle'
  | 'Bureau / Local commercial'
  | 'Entrepôt';

export type RollingStockCategory = 
  | 'Voitures'
  | 'Camions Bennes'
  | 'Camions Citernes'
  | 'Engins de chantiers'
  | 'Motos'
  | 'Vélos';

export type BricABracCategory = 
  | 'Électronique & Smartphones'
  | 'Électroménager'
  | 'Informatique & Bureautique'
  | 'Meubles & Décoration'
  | 'Mode & Vêtements'
  | 'Bricolage & Matériaux'
  | 'Autres objets';

export type DomesticJobType = 
  | 'Nounous (garde-bébé)'
  | 'Cuisiniers'
  | 'Gardiens de nuit / de jour'
  | 'Jardiniers'
  | 'Assistants aux personnes âgées'
  | 'Femmes de ménage / Repassage'
  | 'Chauffeurs particuliers'
  | 'Maçons'
  | 'Plombiers'
  | 'Carreleurs'
  | 'Peintres'
  | 'Électriciens'
  | 'Menuisiers'
  | 'Plâtriers / Plafonniers'
  | 'Soudeurs / Ferrailleurs'
  | 'Charpentiers / Couvreurs'
  | 'Manœuvres de chantier'
  | 'Autres métiers du bâtiment';

export type NecrologieMinistry = 
  | 'Éducation nationale'
  | 'Police nationale'
  | 'Armée'
  | 'Santé'
  | 'Autre';

export interface NecrologieData {
  ministry: NecrologieMinistry;
  deceasedName?: string;
  ceremonyDate?: string;
  ceremonyLocation?: string;
  familyContact?: string;
  funeralProgram?: string;
}

export type TutoringSubject = 
  | 'Mathématiques'
  | 'Physique-Chimie'
  | 'SVT (Sciences de la Vie et de la Terre)'
  | 'Français'
  | 'Anglais'
  | 'Philosophie'
  | 'Histoire-Géographie'
  | 'Informatique'
  | 'Autre matière';

export type TutoringAdKind = 'OFFRE' | 'DEMANDE'; // Offre de cours ou Demande de cours
export type TutoringLevel = 'Tous niveaux' | 'Primaire' | 'Collège' | 'Lycée' | 'Supérieur / Université';

export interface TutoringData {
  kind: TutoringAdKind;
  subject: TutoringSubject;
  level?: TutoringLevel;
}

// Point 2: Avis de Recherche
export type AvisRechercheCategory = 
  | 'Personne disparue'
  | 'Objet ou bien égaré'
  | 'Animal perdu'
  | 'Document ou Titre officiel perdu'
  | 'Témoin recherché'
  | 'Autre avis';

export interface AvisRechercheData {
  category: AvisRechercheCategory;
  targetName?: string;
  lastSeenDate?: string;
  lastSeenLocation?: string;
  hasReward?: boolean;
  rewardAmount?: number;
  contactEmergency?: string;
  emergencyContact?: string;
}

// Point 2: Autres Emplois
export type AutresEmploisSubCategory = 
  | "Demandeur d'emploi"
  | "Offre d'emploi"
  | 'Stage / Alternance'
  | 'Freelance & Prestations'
  | 'Intérim & Saisonnier';

export interface AutresEmploisData {
  subCategory: AutresEmploisSubCategory;
  profession?: string;
  contractType?: 'CDI' | 'CDD' | 'Stage' | 'Freelance' | 'Temps partiel' | 'Autre';
  experienceYears?: string;
  cvUrl?: string;
  cvFileName?: string;
  cvFileType?: 'pdf' | 'docx' | 'md' | string;
  cvFileSize?: number;
  jobDocUrl?: string;
  jobDocFileName?: string;
  jobDocFileType?: 'pdf' | 'docx' | 'md' | string;
  jobDocFileSize?: number;
}

// Événements : mariages, soirées, anniversaires, galas, etc.
export type EventType =
  | 'Mariage'
  | 'Soirée'
  | 'Anniversaire'
  | 'Gala & Cérémonie'
  | 'Concert & Spectacle'
  | 'Baptême & Communion'
  | 'Conférence & Séminaire'
  | 'Autre événement';

export interface EventData {
  eventType: EventType;
  eventDate: string; // YYYY-MM-DD
  eventTime?: string; // HH:mm
  venue?: string; // Salle, établissement ou lieu de l'événement
  organizer?: string; // Organisateur ou famille
  dressCode?: string;
}

export type PaymentOperator = 'AIRTEL_MONEY' | 'MOOV_MONEY' | 'VISA_MASTERCARD';

export interface LocationHierarchy {
  province: string;
  city: string;
  neighborhood: string;
}

export interface VehicleHierarchy {
  category: RollingStockCategory;
  brand?: string;
  model?: string;
  subType?: string;
}

export const AD_STATUSES = [
  'ACTIVE',
  'EXPIRED',
  'PENDING_PAYMENT',
  'PENDING_REVIEW',
  'REJECTED',
  'SUSPENDED',
] as const;
export type AdStatus = (typeof AD_STATUSES)[number];

export const EXTENDABLE_AD_STATUSES = ['ACTIVE', 'EXPIRED'] as const;
export type ExtendableAdStatus = (typeof EXTENDABLE_AD_STATUSES)[number];

export type PriceUnit = 'total' | 'mois' | 'jour' | 'heure' | 'trimestre' | 'an';

export interface Ad {
  id: string;
  title: string;
  mainCategory: MainCategory;
  // Detail explicitly required: L'annonceur doit pouvoir préciser s'il vend ou s'il loue son bien ou recherche un employé
  transactionType?: TransactionType; // For Immobilier, Matériel Roulant (Vente or Location) & Emploi
  
  // Specific Category Data
  propertyType?: PropertyType;
  location?: LocationHierarchy; // For Immobilier and general
  
  vehicleData?: VehicleHierarchy; // For Matériel Roulant
  bricCategory?: BricABracCategory; // For Bric-à-Brac
  domesticJobType?: DomesticJobType; // For Emploi
  jobKind?: JobAdKind; // Point 8: Offre (Recruteur cherche un employé) ou Demande (Candidat cherche du travail)
  tutoringData?: TutoringData; // For Cours à Domicile
  necrologieData?: NecrologieData; // For Nécrologie
  avisRechercheData?: AvisRechercheData; // Point 2: Avis de Recherche
  autresEmploisData?: AutresEmploisData; // Point 2: Autres Emplois
  eventData?: EventData; // Événements
  
  // Point 2: Document joint (.pdf, .docx, .md) : CV pour demandeur d'emploi OU Fiche de poste pour donneur d'emploi (optionnel)
  cvUrl?: string;
  cvFileName?: string;
  cvFileType?: 'pdf' | 'docx' | 'md' | string;
  cvFileSize?: number;
  jobDocUrl?: string;
  jobDocFileName?: string;
  jobDocFileType?: 'pdf' | 'docx' | 'md' | string;
  jobDocFileSize?: number;

  // Point 4: Coin VIP
  isVipCorner?: boolean; // Éligible et affiché dans le Coin VIP sans frais

  price: number; // in FCFA (XAF)
  priceMax?: number; // Point 1: Tranche de salaire / prix (ex: 150 000 - 250 000 FCFA)
  priceUnit?: 'total' | 'mois' | 'jour' | 'heure' | 'trimestre' | 'an'; // ex: FCFA/mois, FCFA/trimestre, FCFA/an
  
  // Featured / Top-of-feed boost
  isFeatured?: boolean;
  featuredUntil?: string; // ISO string
  featuredAt?: string; // ISO string when boosted
  ownerTier?: SubscriptionTier;
  isOwnerVip?: boolean;
  isOwnerVerified?: boolean; // Trust badge signal, does not discriminate against unverified listings

  description: string; // limited character text (<= 1000 chars)
  images?: string[];
  thumbUrl?: string;
  mediumUrl?: string;
  dominantColor?: string;
  videoUrl?: string;
  
  contactPhone: string; // Gabon telephone (+241 ...)
  hasWhatsapp?: boolean;
  contactName: string;
  
  // Expiration & Duration management
  durationDays: number;
  createdAt?: string; // ISO string
  publishedAt?: string; // ISO string (assigné par le serveur lors de la modération/publication)
  updatedAt?: string; // ISO string
  expiresAt?: string; // ISO string
  status: AdStatus;
  moderationReason?: string;
  rejectionReason?: string; // Alias de moderationReason
  moderatedAt?: string;
  suspensionReason?: string; // Ex: 'FORFAIT_EXPIRE_QUOTA'
  suspendedAt?: string;
  userId?: string; // Links ad to the authenticated phone user
  isTest?: boolean; // Flag to identify test or demo ads
  boostRequested?: boolean; // Intention de boost lors de la publication
  featuredPausedAt?: string; // Pause du temps de boost pendant modération

  // Payment information
  paidAmount?: number;
  paymentMethod?: PaymentOperator;
  transactionRef?: string;
  paymentReference?: string;
  paymentVerified?: boolean;
  lastExtendedAt?: string;
  viewsCount?: number;
  reportsCount?: number;

  // Extension request filed by the advertiser, applied by an admin after payment check
  pendingExtension?: {
    days: number;
    operator: PaymentOperator;
    transactionRef: string;
    requestedAt: string;
  };

  // Champs d'aplatissement / compatibilité Nécrologie & Cours à domicile (I-02)
  necroDeceasedName?: string;
  necroMinistry?: NecrologieMinistry | string;
  necroCeremonyDate?: string;
  necroCeremonyLocation?: string;
  necroFamilyContact?: string;
  necroFuneralProgram?: string;

  avisContactEmergency?: string;
  avisEmergencyContact?: string;

  tutoringKind?: TutoringAdKind;
  tutoringSubject?: TutoringSubject | string;
  tutoringLevel?: TutoringLevel | string;
}

export type SubscriptionTier = 'STANDARD' | 'PRO' | 'ELITE' | 'BUSINESS';
export type BoosterPackType = 'BOOST_5' | 'BOOST_10';
export type AdPackType = 'PACK_5' | 'PACK_10';

export interface UserProfile {
  id: string;
  contactPhone?: string; // Format international E.164 (+241..., +237..., etc.)
  phoneNumber?: string;
  name: string;
  country?: 'GA' | 'IN' | 'CM' | 'ML' | 'TG' | 'SN' | 'GH';
  operator?: 'AIRTEL' | 'MOOV' | 'OTHER' | null;
  isVerified: boolean;
  termsAccepted: boolean;
  termsAcceptedAt: string;
  role: UserRole;
  createdAt: string;

  // Subscription & Boosters
  subscriptionTier?: SubscriptionTier;
  subscriptionExpiresAt?: string;
  subscriptionStartedAt?: string;
  scheduledDowngradeTier?: SubscriptionTier;
  freeBoostsRemaining?: number; // max 20 per user
  consumedFreeAdsCount?: number; // Count of free ads consumed under subscription/plan
  activePack?: AdPackType;
  activeBoosterPack?: BoosterPackType;

  // Exemption from payment & KYC (VIP / Partenaires)
  exemptFromPaymentAndKyc?: boolean;
  isExempt?: boolean;

  // KYC Identity verification (compulsory for standard users)
  idDocumentUrl?: string;
  idDocumentType?: 'CNI' | 'CARTE_SEJOUR' | 'PASSPORT';
  idVerificationStatus?: 'NOT_SUBMITTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  idRejectionReason?: string;
  idSubmittedAt?: string;
  idVerifiedAt?: string;
  isKycVerified?: boolean;
  // Security & Location (pas de champ password)
  lastPasswordChangeDate?: string; // ISO string to enforce 1 change per 24h
  location?: {
    province?: string;
    city?: string;
    neighborhood?: string;
  };
  favoriteAdIds?: string[];
  seenNotificationIds?: string[];
}

export const isUserSuperAdmin = (user?: { role?: string } | null): boolean => {
  return normalizeRole(user?.role) === 'SUPER_ADMIN';
};

export const isUserAdmin = (user?: { role?: string } | null): boolean => {
  const r = normalizeRole(user?.role);
  return r === 'SUPER_ADMIN' || r === 'ADMIN';
};

export const getTierPriority = (ad: { isOwnerVip?: boolean; ownerTier?: SubscriptionTier }): number => {
  if (ad.isOwnerVip) return 5;
  if (ad.ownerTier === 'BUSINESS') return 4;
  if (ad.ownerTier === 'ELITE') return 3;
  if (ad.ownerTier === 'PRO') return 2;
  return 1;
};

export interface AdReport {
  id: string;
  adId: string;
  adTitle: string;
  adCategory?: string;
  adPrice?: number;
  adOwnerPhone?: string;
  adOwnerName?: string;
  reason: string;
  details: string;
  reporterPhone?: string;
  createdAt: string;
  status: 'PENDING' | 'RESOLVED' | 'DISMISSED';
  resolvedAt?: string;
  resolutionNotes?: string;
}

export type ModerationAction =
  | 'APPROVED'
  | 'REJECTED'
  | 'EXTENDED'
  | 'EXTENSION_REJECTED'
  | 'DELETED'
  | 'KYC_APPROVED'
  | 'KYC_REJECTED'
  | 'KYC_VIEWED'
  | 'SUSPENDED'
  | 'RESUBMITTED'
  | 'REPORT_RESOLVED'
  | 'REPORT_DISMISSED';

export interface ModerationLog {
  id: string;
  adId?: string;
  adTitle?: string;
  userId?: string;
  userName?: string;
  action: ModerationAction;
  reason?: string;
  timestamp: string;
  moderatorName?: string;
  moderatorId?: string;
  details?: string;
}

export interface GabonProvince {
  name: string;
  code: string;
  capital: string;
  cities: {
    name: string;
    neighborhoods: string[];
  }[];
}

export interface PricingPlan {
  basePerDay: number;
  additionalImagePrice: number;
  videoPrice: number;
}
