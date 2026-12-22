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

export type PriceUnit = 'total' | 'mois' | 'jour' | 'heure' | 'semaine' | 'trimestre' | 'an';
export type CvVisibility = 'SIGNED_IN' | 'EMPLOYERS_ONLY' | 'PUBLIC';
export type EmployerProofType = 'RCCM' | 'CONTRAT' | 'PATENTE' | 'AUTRE';
export type CompanyMemberRole = 'OWNER' | 'RECRUITER';
export type JobApplicationStatus = 'NEW' | 'IN_REVIEW' | 'SHORTLISTED' | 'REJECTED';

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
  cvVisibility?: CvVisibility;
  jobDocUrl?: string;
  jobDocFileName?: string;
  jobDocFileType?: 'pdf' | 'docx' | 'md' | string;
  jobDocFileSize?: number;

  // Point 4: Coin VIP
  isVipCorner?: boolean; // Éligible et affiché dans le Coin VIP sans frais

  price: number; // in FCFA (XAF)
  priceMax?: number; // Point 1: Tranche de salaire / prix (ex: 150 000 - 250 000 FCFA)
  priceUnit?: PriceUnit; // ex: FCFA/mois, FCFA/semaine, FCFA/trimestre, FCFA/an
  
  // Featured / Top-of-feed boost
  isFeatured?: boolean;
  featuredUntil?: string; // ISO string
  featuredAt?: string; // ISO string when boosted
  ownerTier?: SubscriptionTier;
  isOwnerVip?: boolean;
  isOwnerVerified?: boolean; // Trust badge signal, does not discriminate against unverified listings
  isEmployerVerified?: boolean; // Certified Employer / Business account badge & privileges
  companyId?: string;
  companySlug?: string;
  companyName?: string;
  companyLogoUrl?: string;
  whatsappClicks?: number;
  phoneClicks?: number;
  portalClicks?: number;

  description: string; // limited character text (<= 1000 chars)
  images?: string[];
  thumbUrl?: string;
  mediumUrl?: string;
  dominantColor?: string;
  videoUrl?: string;
  
  contactPhone: string; // Gabon telephone (+241 ...) — optional when isEmployerVerified
  contactPhones?: string[]; // Up to 3 phone numbers for verified Employer / Business accounts
  applicationPortalUrl?: string; // Optional external HTTPS application portal / website link for verified Employers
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
  impressionsCount?: number;
  reportsCount?: number;
  fraudRiskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  fraudScore?: number;
  changesRequested?: boolean;
  hiddenByAdmin?: boolean;
  reviewPausedAt?: string;
  maxPhotos?: number;
  paidVideo?: boolean;
  hasVideo?: boolean;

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
  freeBoosts?: number; // legacy mirror kept in sync server-side
  consumedFreeAdsCount?: number; // Count of free ads consumed under subscription/plan
  activePack?: AdPackType;
  activeBoosterPack?: BoosterPackType;

  // Exemption from payment & KYC (VIP / Partenaires)
  exemptFromPaymentAndKyc?: boolean;
  isExempt?: boolean;

  // KYC Identity verification (compulsory for standard users)
  isBanned?: boolean;
  bannedAt?: string;
  banReason?: string;
  unbannedAt?: string;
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
  preferences?: {
    preferredCategories: MainCategory[];
    preferredProvinces: string[];
    configuredAt?: string;
    skipped?: boolean;
  };
  personalizationSignals?: {
    categories: Record<string, number>;
    locations: Record<string, number>;
    viewedAdIds: string[];
  };
  publishDraft?: Record<string, unknown> | null;

  // Welcome & promotional eligibility (locked at signup)
  signupOrderNumber?: number;
  welcomePromoEligible?: boolean;
  welcomePromoRemainingAds?: number;
  welcomePromoMaxAds?: number;
  welcomePromoDiscountPercent?: number;

  // Employer / Business account verification
  accountType?: 'INDIVIDUAL' | 'EMPLOYER';
  isEmployerAccount?: boolean;
  companyPhone?: string;
  businessAddress?: string;
  businessRegistrationNumber?: string;
  businessProofType?: EmployerProofType;
  businessProofUrl?: string;
  businessVerificationStatus?: 'NOT_SUBMITTED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED';
  isVerifiedEmployer?: boolean;
  isEmployerBadgePaused?: boolean;
  businessSubmittedAt?: string;
  employerVerifiedAt?: string;
  businessRejectionReason?: string;
  proofExpiresAt?: string | null;
  proofGraceUntil?: string | null;
  companyId?: string;
  companyRole?: CompanyMemberRole;
  companySlug?: string;
  notificationPreferences?: {
    browserPushEnabled: boolean;
    categories?: {
      payments?: boolean;
      ads?: boolean;
      subscriptions?: boolean;
      alerts?: boolean;
      applications?: boolean;
      account?: boolean;
    };
    updatedAt?: string;
  };
}

export interface UserNotificationItem {
  id: string;
  notifId: string;
  userId: string;
  type: string;
  severity?: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
  title: string;
  message: string;
  targetType?: 'AD' | 'USER' | 'PAYMENT' | 'ALERT' | 'APPLICATION' | 'COMPANY' | 'SUBSCRIPTION' | 'SYSTEM';
  targetId?: string | null;
  adId?: string | null;
  companyId?: string | null;
  subscriptionId?: string | null;
  applicationId?: string | null;
  newCount?: number;
  unreadCount?: number;
  isRead: boolean;
  readAt?: string | null;
  dispatchedAt?: string;
  timestamp: number;
}

export interface AdminNotificationItem {
  id: string;
  audience: 'ADMIN' | 'SUPER_ADMIN';
  type: string;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  targetType?: 'AD' | 'USER' | 'PAYMENT' | 'REPORT' | 'COMPANY' | 'SYSTEM';
  targetId?: string | null;
  isRead: boolean;
  readBy?: string | null;
  readAt?: string | null;
  dispatchedAt?: string;
  timestamp: number;
}

export interface AlertSubscriptionFilters {
  mainCategory?: MainCategory | 'ALL';
  subCategory?: string;
  transactionType?: TransactionType | 'ALL';
  vehicleBrand?: string;
  vehicleModel?: string;
  province?: string;
  city?: string;
  priceMin?: number | null;
  priceMax?: number | null;
  keyword?: string;
  verifiedEmployerOnly?: boolean;
}

export interface AlertSubscription {
  id: string;
  userId: string;
  label: string;
  filters: AlertSubscriptionFilters;
  isActive: boolean;
  pushEnabled: boolean;
  unreadMatchCount?: number;
  totalMatchedCount?: number;
  lastDigestAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface CompanyContactPreset {
  id: string;
  label: string;
  phones: string[];
  portalUrl?: string;
}

export interface CompanyProfile {
  id: string;
  ownerUid: string;
  slug: string;
  name: string;
  logoUrl?: string;
  sector?: string;
  bio?: string;
  websiteUrl?: string;
  companyPhone: string;
  businessAddress: string;
  city?: string;
  province?: string;
  isVerifiedEmployer: boolean;
  isBadgePaused?: boolean;
  badgePausedReason?: string | null;
  proofExpiresAt?: string | null;
  proofGraceUntil?: string | null;
  memberUids: string[];
  contactPresets?: CompanyContactPreset[];
  activeAdsCount?: number;
  isPublic: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CompanyInvite {
  id: string;
  companyId: string;
  companyName: string;
  invitedByUid: string;
  inviteeUid: string;
  inviteePhone: string;
  inviteeName?: string;
  role: 'RECRUITER';
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED';
  createdAt: string;
  respondedAt?: string | null;
}

export interface JobApplication {
  id: string;
  adId: string;
  adTitle: string;
  companyId: string;
  employerOwnerUid: string;
  candidateUid: string;
  candidateName: string;
  candidatePhone: string;
  message?: string;
  cvPath: string;
  cvFileName: string;
  cvFileType?: string;
  cvFileSize?: number;
  status: JobApplicationStatus;
  employerNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const isUserSuperAdmin = (user?: { role?: string } | null): boolean => {
  return normalizeRole(user?.role) === 'SUPER_ADMIN';
};

export const isUserAdmin = (user?: { role?: string } | null): boolean => {
  const r = normalizeRole(user?.role);
  return r === 'SUPER_ADMIN' || r === 'ADMIN';
};

export const getTierPriority = (ad: { isOwnerVip?: boolean; ownerTier?: SubscriptionTier }): number => {
  // Décision métier #1 : VIP et BUSINESS sont à égalité parfaite
  if (ad.isOwnerVip || ad.ownerTier === 'BUSINESS') return 4;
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
  status: 'PENDING' | 'ESCALATED' | 'RESOLVED' | 'DISMISSED';
  priority?: 'LOW' | 'MEDIUM' | 'HIGH';
  fraudScore?: number;
  fraudLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  fraudFlags?: string[];
  assignedToUid?: string;
  assignedToName?: string;
  escalationNote?: string;
  resolvedAt?: string;
  resolutionNotes?: string;
  resolutionNote?: string;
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
  | 'EMPLOYER_APPROVED'
  | 'EMPLOYER_VERIFIED'
  | 'EMPLOYER_REJECTED'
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

export type PromotionScope = 'AD_PUBLISH' | 'AD_EXTEND' | 'AD_REACTIVATE' | 'SUBSCRIPTION' | 'BOOST' | 'ALL';
export type DiscountType = 'PERCENT' | 'FIXED_FCFA';

export interface PromotionItem {
  id: string;
  kind: 'PROMOTION' | 'COUPON';
  name: string;
  description?: string;
  code?: string; // Uniquement pour COUPON (majuscules sans espaces)
  discountType: DiscountType;
  discountValue: number; // % (1-100) ou montant FCFA
  scopes: PromotionScope[];
  applyToBaseOnly?: boolean; // True par défaut pour l'offre de bienvenue (-60% frais de base)
  isActive: boolean;
  isWelcomeFirst100?: boolean; // Promotion système : 100 premiers nouveaux comptes
  maxTotalUses?: number | null;
  maxUsesPerUser?: number | null;
  currentUsesCount?: number;
  enrolledAccountsCount?: number;
  maxAccountsCount?: number | null;
  minAmountFcfa?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}

export type ActivityCategory =
  | 'MODERATION'
  | 'KYC'
  | 'REPORTS'
  | 'ACCOUNTS'
  | 'PAYMENTS'
  | 'PROMOTIONS'
  | 'SYSTEM'
  | 'ADS'
  | 'SECURITY';

export type ActivitySource = 'ADMIN_PANEL' | 'SITE';
export type ActivitySeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface ActivityJournalEntry {
  id: string;
  action: string;
  category: ActivityCategory;
  source: ActivitySource;
  severity: ActivitySeverity;
  sensitive?: boolean;
  summary: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  actorPhone?: string | null;
  actorEmail?: string | null;
  targetType?: 'AD' | 'USER' | 'PAYMENT' | 'REPORT' | 'PROMOTION' | 'CONFIG' | 'SYSTEM' | string;
  targetId?: string | null;
  targetLabel?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  timestamp?: any;
  createdAt?: string;
}
