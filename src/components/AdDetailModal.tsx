import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { X, MapPin, Phone, MessageSquare, Clock, Calendar, CheckCircle2, RefreshCw, Shield, Share2, Video, Flag, ShieldAlert, Eye, Edit3, ShieldCheck, Heart, Download, FileText, ChevronLeft, ChevronRight, Maximize2, Building2, ExternalLink, Lock, Loader2 } from 'lucide-react';
import { Ad, UserProfile, isUserAdmin } from '../types';
import { formatFCFA, formatRemainingTime, getWhatsAppUrl, isAdOwner, formatPriceDisplay, formatAdPrice, formatEventDate, getPriceOrSalaryLabel, formatPriceUnit, isJobAd, isBuildingSectorJobAd, getAdTransactionBadge } from '../utils/formatters';
import { isAdVipCornerEligible } from '../utils/vipCorner';
import { isTestAd, isValidStorageUrl, isTrustedMediaUrl } from '../utils/ads';
import {
  getAdContactPhones,
  isValidPrivateDocumentRef,
  resolveSignedDocumentUrl,
  sanitizeHttpsUrl,
} from '../utils/privateDocs';
import { getAdIllustration, getAdIllustrationBackground } from '../utils/adIllustrations';
import { ReportAdModal } from './ReportAdModal';
import { ShareAdModal } from './ShareAdModal';
import { VerifiedAdvertiserModal } from './VerifiedAdvertiserModal';
import { trackDownloadRequest } from '../services/platformMetrics';
import { getTierBadgeConfig, trackAdContactClick } from '../utils/clickTracking';
import { CompanyApplyModal } from './CompanyApplyModal';
import { showToast } from './ui/Toast';

export { isTrustedMediaUrl };

interface AdDetailModalProps {
  ad: Ad | null;
  onClose: () => void;
  onOpenExtendModal: (ad: Ad) => void;
  onEditAd?: (ad: Ad) => void;
  currentUser?: UserProfile | null;
  isFavorite?: boolean;
  onToggleFavorite?: (adId: string) => void;
  onRequireAuth?: () => void;
  onOpenCompanyPage?: (slugOrId: string) => void;
  onOpenKyc?: () => void;
}

export const AdDetailModal: React.FC<AdDetailModalProps> = ({
  ad,
  onClose,
  onOpenExtendModal,
  onEditAd,
  currentUser,
  isFavorite = false,
  onToggleFavorite,
  onRequireAuth,
  onOpenCompanyPage,
  onOpenKyc,
}) => {
  // B-03 : Règle des hooks React - Tous les hooks doivent impérativement être déclarés au niveau supérieur avant tout retour anticipé.
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [showVerifiedModal, setShowVerifiedModal] = useState(false);
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [isFetchingDoc, setIsFetchingDoc] = useState(false);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchEndX, setTouchEndX] = useState<number | null>(null);

  const isDemoAd = ad ? isTestAd(ad) : false;
  // S-14 : Validation d'origine et nettoyage de la liste des images (web autorisé uniquement pour annonces de démo)
  const images = useMemo(() => {
    if (!ad?.images || !Array.isArray(ad.images) || ad.images.length === 0) {
      return [getAdIllustration(ad)];
    }
    const valid = ad.images.filter((img) => isTrustedMediaUrl(img, isDemoAd));
    return valid.length > 0 ? valid : [getAdIllustration(ad)];
  }, [ad, isDemoAd]);

  const currentImage = images[activeImageIndex] || images[0];
  const hasMultipleImages = images.length > 1;

  // Réinitialiser la première image lors de l'ouverture d'une nouvelle annonce
  useEffect(() => {
    setActiveImageIndex(0);
    setIsLightboxOpen(false);
  }, [ad?.id]);

  const handlePrevImage = useCallback((e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setActiveImageIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1));
  }, [images.length]);

  const handleNextImage = useCallback((e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setActiveImageIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0));
  }, [images.length]);

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.targetTouches[0].clientX);
    setTouchEndX(null);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    setTouchEndX(e.targetTouches[0].clientX);
  };

  const handleTouchEnd = () => {
    if (touchStartX === null || touchEndX === null || !hasMultipleImages) return;
    const diff = touchStartX - touchEndX;
    if (diff > 45) {
      handleNextImage();
    } else if (diff < -45) {
      handlePrevImage();
    }
    setTouchStartX(null);
    setTouchEndX(null);
  };

  // Navigation clavier dans le lightbox plein écran
  useEffect(() => {
    if (!isLightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsLightboxOpen(false);
      } else if (e.key === 'ArrowLeft') {
        handlePrevImage();
      } else if (e.key === 'ArrowRight') {
        handleNextImage();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLightboxOpen, handlePrevImage, handleNextImage]);

  // Retour anticipé sécurisé après tous les hooks
  if (!ad) return null;

  const { isExpired, label: remainingTimeLabel } = formatRemainingTime(ad.expiresAt);
  const isOwner = isAdOwner(ad, currentUser ?? null);
  const isVerified = Boolean(ad.isOwnerVerified || ad.isOwnerVip);
  const isVip = isAdVipCornerEligible(ad) && (ad.mainCategory === 'IMMOBILIER' || ad.mainCategory === 'MATERIEL_ROULANT');

  return (
    <div className="app-modal-overlay">
      <div
        className="app-modal-dialog bg-white max-w-3xl rounded-3xl overflow-hidden shadow-2xl border border-slate-300/80 flex flex-col animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-detail-title"
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-black uppercase tracking-wider text-amber-400 bg-amber-950/70 px-2.5 py-1 rounded-lg border border-amber-500/30 shrink-0">
              REF: {ad.id.toUpperCase()}
            </span>
            <span className="text-xs text-slate-300 font-medium hidden sm:inline truncate">
              BIZBOOSTER Gabon
            </span>
          </div>

          <div className="flex items-center gap-2">
            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(ad.id)}
                className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isFavorite
                    ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                }`}
                title={isFavorite ? 'Retirer des favoris' : 'Sauvegarder dans vos favoris'}
                id="toggle-detail-favorite"
              >
                <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current text-white' : 'text-rose-400'}`} />
                <span className="hidden sm:inline">{isFavorite ? 'Favori' : 'Sauvegarder'}</span>
              </button>
            )}

            <button
              onClick={() => setIsShareModalOpen(true)}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Partager sur WhatsApp, X, Telegram, Instagram..."
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Partager</span>
            </button>

            <button
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              id="close-detail-modal"
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Content */}
        <div className="overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* Main Title & Badges */}
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {(() => {
                const badge = getAdTransactionBadge(ad);
                return (
                  <span className={`text-xs font-black uppercase px-2.5 py-1 rounded-lg ${badge.badgeClass}`}>
                    {badge.label}
                  </span>
                );
              })()}

              {isVip && (
                <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 text-xs font-black px-2.5 py-1 rounded-lg border border-amber-300 shadow-xs">
                  <span>👑 COIN VIP</span>
                </span>
              )}

              {isVerified && (
                <button
                  type="button"
                  onClick={() => setShowVerifiedModal(true)}
                  className="inline-flex items-center gap-1.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-black px-2.5 py-1 rounded-lg border border-emerald-300 shadow-xs transition-colors cursor-pointer group/badge"
                  title="En savoir plus sur la vérification KYC de l'annonceur"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 group-hover/badge:scale-110 transition-transform" />
                  <span>Annonceur Vérifié</span>
                </button>
              )}

              {ad.propertyType && (
                <span className="text-xs font-bold bg-slate-100 text-slate-800 px-2.5 py-1 rounded-lg border border-slate-200">
                  {ad.propertyType}
                </span>
              )}

              {ad.vehicleData?.category && (
                <span className="text-xs font-bold bg-blue-100 text-blue-900 px-2.5 py-1 rounded-lg border border-blue-200">
                  {ad.vehicleData.category}
                </span>
              )}

              <div
                className={`text-xs font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5 ${
                  isExpired
                    ? 'bg-red-100 text-red-800 border border-red-300'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                }`}
              >
                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                <span>{remainingTimeLabel}</span>
              </div>

              <div className="text-xs font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5 bg-blue-50 text-blue-800 border border-blue-200">
                <Eye className="w-3.5 h-3.5 text-blue-600" />
                <span>{ad.viewsCount || 0} vue{(ad.viewsCount || 0) > 1 ? 's' : ''}</span>
              </div>
            </div>

            <h2 id="ad-detail-title" className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-snug">
              {ad.title}
            </h2>

            {/* Spatial details as per Section B-1 */}
            {ad.location && (
              <div className="mt-2.5 flex items-center gap-2 text-sm text-emerald-900 bg-emerald-50/80 border border-emerald-200 p-2.5 rounded-xl font-semibold">
                <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  Province de <strong>{ad.location.province}</strong> • Ville de <strong>{ad.location.city}</strong> • Quartier <strong>{ad.location.neighborhood}</strong>
                </span>
              </div>
            )}
          </div>

          {/* Photo Gallery: Présentation intégrale de chaque photo sans rognage */}
          <div className="space-y-2.5">
            <div
              className="relative aspect-16/10 sm:aspect-16/9 rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center select-none group/gallery cursor-pointer"
              style={{ backgroundColor: ad.images?.length ? ad.dominantColor || undefined : getAdIllustrationBackground(ad) }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onClick={() => setIsLightboxOpen(true)}
              title="Cliquer pour afficher la photo en grand écran"
            >
              {/* Photo intégrale non rognée (object-contain) */}
              <img
                src={
                  activeImageIndex === 0 &&
                  ad.images?.length &&
                  ad.mediumUrl &&
                  isTrustedMediaUrl(ad.mediumUrl, isDemoAd)
                    ? ad.mediumUrl
                    : currentImage
                }
                alt={`${ad.title || 'Annonce'} - Photo ${activeImageIndex + 1}`}
                className="relative z-10 w-full h-full object-contain drop-shadow-md select-none transition-transform duration-300 group-hover/gallery:scale-[1.01]"
                referrerPolicy="no-referrer"
                loading="lazy"
                onError={(e) => { (e.currentTarget as HTMLImageElement).src = getAdIllustration(ad); }}
              />

              {/* Badge compteur de photos */}
              {hasMultipleImages && (
                <div className="absolute bottom-3 right-3 z-20 bg-slate-950/80 backdrop-blur-xs text-white text-[11px] font-bold px-2.5 py-1 rounded-lg border border-white/10 flex items-center gap-1.5 shadow-md">
                  <span>📷</span>
                  <span>{activeImageIndex + 1} / {images.length}</span>
                </div>
              )}

              {/* Bouton Agrandir / Plein écran */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsLightboxOpen(true);
                }}
                className="absolute top-3 right-3 z-20 p-2 rounded-xl bg-slate-950/70 hover:bg-slate-950 text-white backdrop-blur-xs border border-white/10 shadow-md transition-all hover:scale-105 cursor-pointer opacity-90 hover:opacity-100"
                title="Agrandir la photo en plein écran"
              >
                <Maximize2 className="w-4 h-4" />
              </button>

              {/* Flèches de navigation Précédent / Suivant */}
              {hasMultipleImages && (
                <>
                  <button
                    type="button"
                    onClick={handlePrevImage}
                    aria-label="Photo précédente"
                    title="Photo précédente"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-slate-950/70 hover:bg-slate-950 text-white flex items-center justify-center transition-all duration-200 shadow-lg backdrop-blur-xs z-20 hover:scale-110 cursor-pointer opacity-80 hover:opacity-100"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextImage}
                    aria-label="Photo suivante"
                    title="Photo suivante"
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-slate-950/70 hover:bg-slate-950 text-white flex items-center justify-center transition-all duration-200 shadow-lg backdrop-blur-xs z-20 hover:scale-110 cursor-pointer opacity-80 hover:opacity-100"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            {/* Vignettes sous la photo principale */}
            {hasMultipleImages && (
              <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-thin">
                {images.map((img, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActiveImageIndex(idx)}
                    className={`relative w-16 h-14 rounded-xl overflow-hidden border-2 shrink-0 transition-all bg-slate-900 cursor-pointer ${
                      activeImageIndex === idx
                        ? 'border-emerald-500 ring-2 ring-emerald-400/40 opacity-100 scale-102'
                        : 'border-slate-200 opacity-60 hover:opacity-100 hover:border-slate-400'
                    }`}
                    title={`Afficher la photo ${idx + 1}`}
                  >
                    <img
                      src={img}
                      alt=""
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={(e) => { (e.currentTarget as HTMLImageElement).src = getAdIllustration(ad); }}
                    />
                    {activeImageIndex === idx && (
                      <div className="absolute inset-0 bg-emerald-500/10 pointer-events-none" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Video Player if ad has video (S-14: validation stockage Cloud) */}
          {ad.videoUrl && isValidStorageUrl(ad.videoUrl) && (
            <div className="bg-slate-900 rounded-2xl p-4 text-white space-y-2 border border-slate-800">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-400 uppercase tracking-wide">
                <Video className="w-4 h-4 text-purple-400" />
                <span>Vidéo descriptive du bien (Option vérifiée)</span>
              </div>
              <div className="aspect-16/9 rounded-xl overflow-hidden bg-black max-w-lg mx-auto">
                <video
                  src={ad.videoUrl}
                  controls
                  className="w-full h-full object-contain"
                  playsInline
                />
              </div>
            </div>
          )}

          {/* Pricing & Expiration Panel */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {ad.mainCategory === 'NECROLOGIE' ? (
              <div>
                <span className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                  🕊️ Hommage & Obsèques
                </span>
                <div className="text-xl font-black text-slate-900">
                  {ad.necrologieData?.deceasedName || ad.necroDeceasedName || "Avis de Décès National"}
                </div>
                {(ad.necrologieData?.ministry || ad.necroMinistry) && (
                  <span className="text-xs text-slate-600 font-semibold block mt-0.5">
                    Corps / Ministère : <strong>{ad.necrologieData?.ministry || ad.necroMinistry}</strong>
                  </span>
                )}
              </div>
            ) : ad.mainCategory === 'AVIS_DE_RECHERCHE' ? (
              <div>
                <span className="text-xs font-bold uppercase text-red-600 tracking-wider">
                  🚨 Avis de Recherche & Signalement
                </span>
                <div className="text-xl font-black text-slate-900">
                  {ad.avisRechercheData?.targetName || ad.title}
                </div>
                {ad.avisRechercheData?.hasReward && ad.avisRechercheData?.rewardAmount ? (
                  <span className="inline-block mt-1 bg-amber-100 text-amber-900 border border-amber-300 font-black text-xs px-2.5 py-1 rounded-lg">
                    💰 Récompense promise : {ad.avisRechercheData.rewardAmount.toLocaleString('fr-FR')} FCFA
                  </span>
                ) : null}
              </div>
            ) : isBuildingSectorJobAd(ad) ? (
              <div>
                <span className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                  Secteur du bâtiment
                </span>
                <div className="text-lg sm:text-xl font-black text-slate-900">
                  {ad.domesticJobType || 'Métiers du bâtiment'}
                </div>
              </div>
            ) : (
              <div>
                <span className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                  {getPriceOrSalaryLabel(ad)}
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl sm:text-3xl font-black text-emerald-700">
                    {formatAdPrice(ad)}
                  </span>
                  {ad.priceUnit && ad.priceUnit !== 'total' && (
                    <span className="text-sm font-bold text-slate-600">
                      {formatPriceUnit(ad.priceUnit, isJobAd(ad))}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-xs text-slate-500 font-medium">Validité initiale : {ad.durationDays ?? 'N/A'} jours</div>
                <div className="text-xs text-slate-700 font-bold">
                  Publiée le {ad.publishedAt && !isNaN(new Date(ad.publishedAt).getTime())
                    ? new Date(ad.publishedAt).toLocaleDateString('fr-FR')
                    : 'Récemment'}
                </div>
              </div>

              {/* Owner actions: Edit & Prolonger */}
              {isOwner && (
                <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2">
                  <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black px-2 py-0.5 rounded-full border border-emerald-300">
                    Votre annonce
                  </span>
                  {onEditAd && (
                    <button
                      onClick={() => {
                        if (isExpired) {
                          showToast("Cette annonce est expirée. Conformément aux règles, vous devez la prolonger au préalable pour pouvoir la modifier.", "error");
                          onOpenExtendModal(ad);
                          return;
                        }
                        onClose();
                        onEditAd(ad);
                      }}
                      className={`${
                        isExpired
                          ? 'bg-slate-300 text-slate-600 cursor-not-allowed'
                          : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white'
                      } font-extrabold text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 shadow-sm transition-colors`}
                      id="modal-edit-button"
                      title={isExpired ? "Prolongez d'abord l'annonce pour pouvoir la modifier" : "Modifier l'annonce"}
                    >
                      <Edit3 className="w-3.5 h-3.5 text-white" />
                      <span>Modifier l'annonce</span>
                    </button>
                  )}
                  <button
                    onClick={() => {
                      onClose();
                      onOpenExtendModal(ad);
                    }}
                    className="bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-slate-950 font-extrabold text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 shadow-sm transition-colors"
                    id="modal-extend-button"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Prolonger la durée</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Description */}
          <div>
            <h4 className="font-extrabold text-sm text-slate-900 uppercase tracking-wider mb-2">
              Description de l'annonce
            </h4>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 text-sm text-slate-700 leading-relaxed">
              {ad.description}
            </div>
          </div>

          {/* Technical Specifications details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {ad.vehicleData && (
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                <span className="font-bold text-slate-500 block mb-1">Détails Véhicule / Matériel</span>
                <p className="font-semibold text-slate-900">Catégorie : {ad.vehicleData.category}</p>
                {ad.vehicleData.brand && <p className="text-slate-700">Marque : <strong>{ad.vehicleData.brand}</strong></p>}
                {ad.vehicleData.model && <p className="text-slate-700">Modèle : <strong>{ad.vehicleData.model}</strong></p>}
              </div>
            )}

            {ad.domesticJobType && (
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                <span className="font-bold text-slate-500 block mb-1">Catégorie Emploi de maison</span>
                <p className="font-semibold text-slate-900">{ad.domesticJobType}</p>
                <p className="text-slate-600 mt-0.5">Disponibilité : Immédiate au Gabon</p>
              </div>
            )}

            {(ad.mainCategory === 'COURS_A_DOMICILE' || ad.tutoringSubject) && (
              <div className="bg-indigo-50 p-3 rounded-xl border border-indigo-200">
                <span className="font-bold text-indigo-900 block mb-1">Détails Cours à Domicile</span>
                <p className="font-semibold text-slate-900">
                  {ad.tutoringKind === 'DEMANDE' ? 'Demande de tuteur' : 'Offre de répétiteur'}
                </p>
                {ad.tutoringSubject && <p className="text-slate-700">Matière : <strong>{ad.tutoringSubject}</strong></p>}
                {ad.tutoringLevel && <p className="text-slate-700">Niveau : <strong>{ad.tutoringLevel}</strong></p>}
              </div>
            )}

            {(ad.mainCategory === 'NECROLOGIE' || ad.necroMinistry) && (
              <div className="bg-slate-100 p-3 rounded-xl border border-slate-300 space-y-1">
                <span className="font-bold text-slate-800 block mb-1">Avis de Décès & Nécrologie</span>
                {(ad.necrologieData?.ministry || ad.necroMinistry) && (
                  <p className="text-slate-800">Ministère / Corps : <strong>{ad.necrologieData?.ministry || ad.necroMinistry}</strong></p>
                )}
                {(ad.necrologieData?.deceasedName || ad.necroDeceasedName) && (
                  <p className="text-slate-900 font-bold">Défunt(e) : {ad.necrologieData?.deceasedName || ad.necroDeceasedName}</p>
                )}
                {(ad.necrologieData?.ceremonyDate || ad.necroCeremonyDate) && (
                  <p className="text-slate-700">Cérémonie : {ad.necrologieData?.ceremonyDate || ad.necroCeremonyDate}</p>
                )}
                {(ad.necrologieData?.ceremonyLocation || ad.necroCeremonyLocation) && (
                  <p className="text-slate-700">Lieu : {ad.necrologieData?.ceremonyLocation || ad.necroCeremonyLocation}</p>
                )}
                {(ad.necrologieData?.familyContact || ad.necroFamilyContact) && (
                  <p className="text-slate-700">Contact famille : <strong>{ad.necrologieData?.familyContact || ad.necroFamilyContact}</strong></p>
                )}
                {(ad.necrologieData?.funeralProgram || ad.necroFuneralProgram) && (
                  <p className="text-slate-600 text-[11px] pt-1 border-t border-slate-200">
                    {ad.necrologieData?.funeralProgram || ad.necroFuneralProgram}
                  </p>
                )}
              </div>
            )}

            {/* ÉVÉNEMENTS DETAIL CARD */}
            {(ad.mainCategory === 'EVENEMENTS' || ad.eventData) && ad.eventData && (
              <div className="bg-fuchsia-50 p-4 rounded-xl border border-fuchsia-200 space-y-2">
                <span className="font-extrabold text-fuchsia-950 block text-xs uppercase tracking-wide">
                  Détails de l'événement
                </span>
                <p className="text-slate-800 text-xs">Type : <strong>{ad.eventData.eventType}</strong></p>
                <p className="text-slate-800 text-xs">
                  Date : <strong>{formatEventDate(ad.eventData.eventDate)}</strong>
                  {ad.eventData.eventTime ? <> à <strong>{ad.eventData.eventTime}</strong></> : null}
                </p>
                {ad.eventData.venue && <p className="text-slate-700 text-xs">Lieu : <strong>{ad.eventData.venue}</strong></p>}
                {ad.eventData.organizer && <p className="text-slate-700 text-xs">Organisateur : <strong>{ad.eventData.organizer}</strong></p>}
                {ad.eventData.dressCode && <p className="text-slate-700 text-xs">Tenue : <strong>{ad.eventData.dressCode}</strong></p>}
              </div>
            )}

            {/* AVIS DE RECHERCHE DETAIL CARD (Point 2) */}
            {(ad.mainCategory === 'AVIS_DE_RECHERCHE' || ad.avisRechercheData) && (
              <div className="bg-red-50 p-4 rounded-xl border border-red-200 space-y-2">
                <span className="font-extrabold text-red-950 block text-xs uppercase tracking-wide">
                  Détails de l'Avis de Recherche & Signalement
                </span>
                {ad.avisRechercheData?.category && <p className="text-slate-800 text-xs">Catégorie : <strong>{ad.avisRechercheData.category}</strong></p>}
                {ad.avisRechercheData?.targetName && <p className="text-slate-900 font-bold text-xs">Cible / Élément recherché : {ad.avisRechercheData.targetName}</p>}
                {ad.avisRechercheData?.lastSeenLocation && <p className="text-slate-700 text-xs">Dernier lieu vu : {ad.avisRechercheData.lastSeenLocation}</p>}
                {ad.avisRechercheData?.lastSeenDate && <p className="text-slate-700 text-xs">Date de disparition : {ad.avisRechercheData.lastSeenDate}</p>}
                {ad.avisRechercheData?.rewardAmount ? (
                  <p className="text-emerald-700 font-black text-xs bg-emerald-100/70 p-2 rounded-lg border border-emerald-300">
                    💰 Récompense promise : {ad.avisRechercheData.rewardAmount.toLocaleString('fr-FR')} FCFA
                  </p>
                ) : null}
                {ad.avisRechercheData?.contactEmergency && (
                  <p className="text-red-700 font-black text-xs bg-red-100/70 p-2 rounded-lg border border-red-300">
                    🚨 Contact direct d'urgence : {ad.avisRechercheData.contactEmergency}
                  </p>
                )}
              </div>
            )}

            {/* AUTRES EMPLOIS DETAIL CARD WITH CV DOWNLOAD (Point 2) */}
            {(ad.mainCategory === 'AUTRES_EMPLOIS' || ad.autresEmploisData || ad.cvUrl) && (
              <div className="bg-teal-50 p-4 rounded-xl border border-teal-200 space-y-3">
                <span className="font-extrabold text-teal-950 block text-xs uppercase tracking-wide">
                  Informations sur l'Emploi & Candidature
                </span>
                {ad.autresEmploisData?.subCategory && (
                  <p className="text-slate-800 text-xs">Type : <strong>{ad.autresEmploisData.subCategory}</strong></p>
                )}
                {ad.autresEmploisData?.profession && (
                  <p className="text-slate-800 text-xs">Métier / Poste : <strong>{ad.autresEmploisData.profession}</strong></p>
                )}
                {ad.autresEmploisData?.contractType && (
                  <p className="text-slate-700 text-xs">Contrat : <strong>{ad.autresEmploisData.contractType}</strong></p>
                )}
                {ad.autresEmploisData?.experienceYears && (
                  <p className="text-slate-700 text-xs">Expérience : <strong>{ad.autresEmploisData.experienceYears}</strong></p>
                )}

                {(ad.cvUrl || ad.cvFileName || ad.jobDocUrl || ad.autresEmploisData?.jobDocUrl || ad.autresEmploisData?.cvUrl) && (() => {
                  const isSeeker = ad.autresEmploisData?.subCategory === "Demandeur d'emploi" || ad.transactionType === 'CHERCHE_EMPLOI';
                  const docUrl = isSeeker
                    ? (ad.cvUrl || ad.autresEmploisData?.cvUrl)
                    : (ad.jobDocUrl || ad.autresEmploisData?.jobDocUrl || ad.cvUrl);
                  const docFileName = ad.jobDocFileName || ad.autresEmploisData?.jobDocFileName || ad.cvFileName || (isSeeker ? 'Curriculum_Vitae_candidat' : 'Fiche_Poste_Emploi');
                  const docFileType = ad.jobDocFileType || ad.autresEmploisData?.jobDocFileType || ad.cvFileType || 'PDF';
                  const docFileSize = ad.jobDocFileSize || ad.autresEmploisData?.jobDocFileSize || ad.cvFileSize;
                  const visibility = ad.cvVisibility || 'SIGNED_IN';
                  const isOwnerOrStaff = isAdOwner(ad, currentUser) || isUserAdmin(currentUser);
                  const isVerifiedEmp = Boolean(currentUser?.isVerifiedEmployer || currentUser?.businessVerificationStatus === 'VERIFIED');
                  const canDownload = !isSeeker
                    ? true
                    : isOwnerOrStaff
                      ? true
                      : visibility === 'PUBLIC'
                        ? true
                        : visibility === 'EMPLOYERS_ONLY'
                          ? isVerifiedEmp
                          : Boolean(currentUser);
                  const visibilityHint = !isSeeker
                    ? 'Accès public (Fiche de poste)'
                    : visibility === 'PUBLIC'
                      ? 'Accès public'
                      : visibility === 'EMPLOYERS_ONLY'
                        ? 'Réservé Employeurs vérifiés'
                        : 'Membres connectés';

                  const handleOpenPrivateDoc = async () => {
                    if (!docUrl) return;
                    if (!canDownload) {
                      if (!currentUser) {
                        showToast(
                          visibility === 'EMPLOYERS_ONLY'
                            ? 'Connectez-vous avec un compte Employeur / Entreprise vérifié pour consulter ce CV.'
                            : 'Connectez-vous pour consulter ce CV.'
                        );
                        onRequireAuth?.();
                      } else {
                        showToast('Ce CV est réservé uniquement aux comptes Employeurs / Entreprises vérifiés.');
                      }
                      return;
                    }
                    trackDownloadRequest(docFileSize || 250000);
                    setIsFetchingDoc(true);
                    try {
                      const signed = await resolveSignedDocumentUrl({
                        pathOrUrl: docUrl,
                        folder: 'cvs',
                        adId: ad.id,
                      });
                      window.open(signed, '_blank', 'noopener,noreferrer');
                    } catch (err: any) {
                      showToast(err?.message || 'Document inaccessible ou expiré.');
                    } finally {
                      setIsFetchingDoc(false);
                    }
                  };

                  return (
                    <div className="bg-white border border-teal-300 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0 font-bold text-xs uppercase">
                          {docFileType || (isSeeker ? 'CV' : 'DOC')}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {docFileName}
                          </p>
                          <p className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span>{docFileSize ? `${(docFileSize / 1024).toFixed(0)} Ko` : 'Document joint'} • {docFileType.toUpperCase()}</span>
                            <span className="bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.2 rounded font-bold">
                              {visibilityHint}
                            </span>
                          </p>
                        </div>
                      </div>
                      {docUrl && isValidPrivateDocumentRef(docUrl, ['cvs']) && (
                        <button
                          type="button"
                          disabled={isFetchingDoc}
                          onClick={handleOpenPrivateDoc}
                          className={`${
                            canDownload
                              ? 'bg-teal-600 hover:bg-teal-700 text-white'
                              : 'bg-slate-800 hover:bg-slate-900 text-white'
                          } font-bold text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors shrink-0 cursor-pointer disabled:opacity-50`}
                        >
                          {isFetchingDoc ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : canDownload ? (
                            <Download className="w-3.5 h-3.5" />
                          ) : (
                            <Lock className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {!isSeeker
                              ? 'Télécharger la fiche de poste'
                              : canDownload
                                ? 'Télécharger CV'
                                : !currentUser
                                  ? 'Se connecter pour voir le CV'
                                  : 'Réservé Employeurs vérifiés'}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
              <span className="font-bold text-xs uppercase text-slate-500 tracking-wider block">Garantie BIZBOOSTER</span>
              {(() => {
                if (ad.paidAmount && ad.paidAmount > 0) {
                  const operator = ad.paymentMethod === 'AIRTEL_MONEY'
                    ? 'Airtel Money'
                    : ad.paymentMethod === 'MOOV_MONEY'
                    ? 'Moov Money'
                    : ad.paymentMethod === 'VISA_MASTERCARD'
                    ? 'Visa / Mastercard'
                    : 'Mobile Money';
                  return (
                    <p className="text-slate-700 text-xs sm:text-sm flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Paiement certifié {operator}</span>
                    </p>
                  );
                }
                if (isAdVipCornerEligible(ad)) {
                  return (
                    <p className="text-slate-700 text-xs sm:text-sm flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>Publication certifiée BIZBOOSTER (Coin VIP)</span>
                    </p>
                  );
                }
                if (ad.isOwnerVip) {
                  return (
                    <p className="text-slate-700 text-xs sm:text-sm flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Publication certifiée BIZBOOSTER (Partenaire)</span>
                    </p>
                  );
                }
                return (
                  <p className="text-slate-700 text-xs sm:text-sm flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Publication certifiée BIZBOOSTER</span>
                  </p>
                );
              })()}
              {isVerified && (
                <button
                  type="button"
                  onClick={() => setShowVerifiedModal(true)}
                  className="w-full text-left flex items-center justify-between gap-2 p-2 bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200 rounded-lg text-emerald-900 transition-colors group/garantie cursor-pointer"
                  title="En savoir plus sur la certification de l'annonceur"
                >
                  <span className="flex items-center gap-1.5 text-xs font-bold">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 group-hover/garantie:scale-110 transition-transform" />
                    <span>Annonceur Vérifié (Identité & Contact certifiés KYC)</span>
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700 underline shrink-0">Détails</span>
                </button>
              )}
            </div>
          </div>

          {/* Advertiser Contact Info & Actions */}
          {(() => {
            const phones = isDemoAd ? [] : getAdContactPhones(ad);
            const specialPhone = isDemoAd
              ? ''
              : ad.mainCategory === 'NECROLOGIE' && (ad.necrologieData?.familyContact || ad.necroFamilyContact)
                ? (ad.necrologieData?.familyContact || ad.necroFamilyContact)
                : ad.mainCategory === 'AVIS_DE_RECHERCHE' && ad.avisRechercheData?.contactEmergency
                  ? ad.avisRechercheData.contactEmergency
                  : '';
            const displayPhones = specialPhone
              ? [specialPhone, ...phones.filter((p) => p !== specialPhone)].slice(0, 3)
              : phones;
            const portalHref = isDemoAd ? null : sanitizeHttpsUrl(ad.applicationPortalUrl);

            return (
              <div className={`${
                ad.mainCategory === 'NECROLOGIE'
                  ? 'bg-slate-900 border border-slate-700'
                  : ad.mainCategory === 'AVIS_DE_RECHERCHE'
                  ? 'bg-red-950 border border-red-800'
                  : 'bg-emerald-900'
              } text-white rounded-2xl p-4 sm:p-5 flex flex-col gap-3 shadow-md`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-xs font-semibold uppercase tracking-wider ${
                        ad.mainCategory === 'NECROLOGIE'
                          ? 'text-amber-300'
                          : ad.mainCategory === 'AVIS_DE_RECHERCHE'
                          ? 'text-red-300'
                          : 'text-emerald-300'
                      }`}>
                        {ad.mainCategory === 'NECROLOGIE' ? 'Contact Famille / Hommage' : ad.mainCategory === 'AVIS_DE_RECHERCHE' ? 'Contact Urgent / Signalement' : "Contact de l'annonceur"}
                      </span>
                      {ad.isEmployerVerified && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase bg-blue-500/30 border border-blue-300/50 text-blue-100 px-2 py-0.5 rounded-full">
                          <Building2 className="w-3 h-3" />
                          <span>Employeur / Entreprise Vérifié</span>
                        </span>
                      )}
                      {(() => {
                        const tb = getTierBadgeConfig(ad);
                        if (!tb) return null;
                        return (
                          <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${tb.className}`}>
                            {tb.detailLabel}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="text-base sm:text-lg font-bold text-white mt-0.5 flex flex-wrap items-center gap-2">
                      <span>
                        {ad.mainCategory === 'NECROLOGIE' && (ad.necrologieData?.familyContact || ad.necroFamilyContact)
                          ? `Famille ${ad.necrologieData?.deceasedName || ad.necroDeceasedName || ad.contactName}`
                          : ad.companyName || ad.contactName}
                      </span>
                      {ad.isEmployerVerified && (ad.companySlug || ad.companyId || ad.userId) && onOpenCompanyPage && (
                        <button
                          type="button"
                          onClick={() => onOpenCompanyPage(String(ad.companySlug || ad.companyId || ad.userId))}
                          className="text-[11px] font-bold bg-white/15 hover:bg-white/25 text-white px-2.5 py-0.5 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Building2 className="w-3 h-3" />
                          <span>Voir la page entreprise</span>
                        </button>
                      )}
                    </div>
                    {displayPhones.length > 0 ? (
                      <div className={`text-xs font-mono mt-0.5 flex flex-wrap gap-x-3 gap-y-1 ${
                        ad.mainCategory === 'NECROLOGIE'
                          ? 'text-slate-300'
                          : ad.mainCategory === 'AVIS_DE_RECHERCHE'
                          ? 'text-red-200'
                          : 'text-emerald-200'
                      }`}>
                        {displayPhones.map((ph, i) => (
                          <span key={i}>{ph}</span>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-emerald-100/80 mt-0.5">
                        {portalHref
                          ? 'Candidatures / contacts orientés via le portail officiel ci-dessous.'
                          : "Aucun numéro direct requis pour cette entreprise vérifiée."}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    {!isDemoAd &&
                      ad.status === 'ACTIVE' &&
                      (ad.mainCategory === 'EMPLOI' || ad.mainCategory === 'AUTRES_EMPLOIS' || ad.isEmployerVerified) &&
                      ad.autresEmploisData?.subCategory !== "Demandeur d'emploi" &&
                      ad.transactionType !== 'CHERCHE_EMPLOI' &&
                      !isAdOwner(ad, currentUser) && (
                        <button
                          type="button"
                          onClick={() => setShowApplyModal(true)}
                          className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs px-4 py-3 rounded-xl shadow-md transition-colors cursor-pointer"
                        >
                          <FileText className="w-4 h-4" />
                          <span>Postuler en 1 clic</span>
                        </button>
                      )}

                    {portalHref && (
                      <a
                        href={portalHref}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        onClick={() => trackAdContactClick(ad.id, 'PORTAL')}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-blue-500 hover:bg-blue-400 text-white font-extrabold text-xs px-4 py-3 rounded-xl shadow-md transition-colors"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>Portail / Postuler</span>
                      </a>
                    )}

                    {isDemoAd && (
                      <div className="px-4 py-2.5 rounded-xl bg-white/10 border border-white/20 text-white/90 text-xs font-bold">
                        Annonce de démonstration — contact désactivé
                      </div>
                    )}

                    {!isDemoAd && displayPhones[0] && (
                      <>
                        <a
                          href={getWhatsAppUrl(displayPhones[0], ad.title)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => trackAdContactClick(ad.id, 'WHATSAPP')}
                          className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 font-extrabold text-xs px-4 py-3 rounded-xl shadow-md transition-colors ${
                            ad.mainCategory === 'NECROLOGIE'
                              ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                              : ad.mainCategory === 'AVIS_DE_RECHERCHE'
                              ? 'bg-red-600 hover:bg-red-500 text-white'
                              : 'bg-emerald-500 hover:bg-emerald-400 text-emerald-950'
                          }`}
                        >
                          <MessageSquare className="w-4 h-4" />
                          <span>{ad.mainCategory === 'NECROLOGIE' ? 'Condoléances (WhatsApp)' : ad.mainCategory === 'AVIS_DE_RECHERCHE' ? 'Signaler (WhatsApp)' : 'WhatsApp Direct'}</span>
                        </a>

                        <a
                          href={`tel:${displayPhones[0]}`}
                          onClick={() => trackAdContactClick(ad.id, 'PHONE')}
                          className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-white hover:bg-slate-100 text-slate-900 font-extrabold text-xs px-4 py-3 rounded-xl shadow-md transition-colors"
                        >
                          <Phone className="w-4 h-4 text-slate-800" />
                          <span>{ad.mainCategory === 'NECROLOGIE' ? 'Appeler la famille' : ad.mainCategory === 'AVIS_DE_RECHERCHE' ? "Appeler d'urgence" : 'Appeler'}</span>
                        </a>
                      </>
                    )}
                  </div>
                </div>

                {displayPhones.length > 1 && (
                  <div className="pt-2 border-t border-white/15 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-[11px] font-bold text-white/80">Autres lignes :</span>
                    {displayPhones.slice(1).map((extraPh, idx) => (
                      <a
                        key={idx}
                        href={`tel:${extraPh}`}
                        className="inline-flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white font-mono font-bold px-2.5 py-1 rounded-lg transition-colors"
                      >
                        <Phone className="w-3 h-3" />
                        <span>{extraPh}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Fraud reporting link */}
          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-xs text-slate-500">
            <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span>Un doute sur la véracité ou le prix de cette annonce ?</span>
            </span>
            <button
              type="button"
              onClick={() => setIsReportOpen(true)}
              className="text-red-600 hover:text-red-700 font-bold flex items-center gap-1 hover:underline cursor-pointer text-xs"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>Signaler une fraude</span>
            </button>
          </div>
        </div>
      </div>

      {/* Fraud Report Modal */}
      <ReportAdModal
        isOpen={isReportOpen}
        onClose={() => setIsReportOpen(false)}
        ad={ad}
      />

      {/* Social Media & Direct Share Modal */}
      <ShareAdModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        ad={ad}
      />

      {/* Verified Advertiser Info Modal */}
      {showVerifiedModal && (
        <VerifiedAdvertiserModal
          isOpen={showVerifiedModal}
          onClose={() => setShowVerifiedModal(false)}
          advertiserName={ad.contactName}
        />
      )}

      {/* Lightbox / Visualiseur Plein Écran Haute Résolution */}
      {isLightboxOpen && (
        <div
          className="fixed inset-0 z-70 bg-slate-950/95 backdrop-blur-md flex flex-col justify-between p-3 sm:p-5 animate-in fade-in duration-200"
          onClick={() => setIsLightboxOpen(false)}
        >
          {/* Header Lightbox */}
          <div
            className="flex items-center justify-between text-white shrink-0 pb-2 z-80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 min-w-0 pr-4">
              <span className="text-xs font-black uppercase text-amber-400 bg-amber-950/80 px-2.5 py-1 rounded-lg border border-amber-500/30 shrink-0">
                REF: {ad.id.toUpperCase()}
              </span>
              <span className="text-xs font-semibold text-slate-300 truncate">
                {ad.title}
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {hasMultipleImages && (
                <span className="text-xs font-bold text-slate-300 bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-700">
                  📷 {activeImageIndex + 1} / {images.length}
                </span>
              )}
              <button
                type="button"
                onClick={() => setIsLightboxOpen(false)}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white transition-colors cursor-pointer"
                title="Fermer le plein écran (Échap)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Corps Image Plein Écran */}
          <div
            className="relative flex-1 flex items-center justify-center p-2 min-h-0 select-none"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={currentImage}
              alt={`${ad.title || 'Annonce'} - Photo ${activeImageIndex + 1}`}
              className="max-w-full max-h-[80vh] object-contain rounded-xl drop-shadow-2xl select-none"
              referrerPolicy="no-referrer"
              onError={(e) => { (e.currentTarget as HTMLImageElement).src = getAdIllustration(ad); }}
            />

            {/* Flèches de navigation en plein écran */}
            {hasMultipleImages && (
              <>
                <button
                  type="button"
                  onClick={handlePrevImage}
                  aria-label="Photo précédente"
                  title="Photo précédente"
                  className="absolute left-2 sm:left-6 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-slate-900/80 hover:bg-slate-900 text-white flex items-center justify-center transition-all duration-200 shadow-xl backdrop-blur-xs z-30 hover:scale-110 cursor-pointer"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <button
                  type="button"
                  onClick={handleNextImage}
                  aria-label="Photo suivante"
                  title="Photo suivante"
                  className="absolute right-2 sm:right-6 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-slate-900/80 hover:bg-slate-900 text-white flex items-center justify-center transition-all duration-200 shadow-xl backdrop-blur-xs z-30 hover:scale-110 cursor-pointer"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </>
            )}
          </div>

          {/* Vignettes Lightbox */}
          {hasMultipleImages && (
            <div
              className="flex justify-center gap-2 overflow-x-auto py-2 shrink-0 z-80"
              onClick={(e) => e.stopPropagation()}
            >
              {images.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveImageIndex(idx)}
                  className={`w-14 h-12 rounded-xl overflow-hidden border-2 shrink-0 transition-all bg-slate-900 cursor-pointer ${
                    activeImageIndex === idx
                      ? 'border-emerald-500 ring-2 ring-emerald-400 opacity-100 scale-105'
                      : 'border-slate-700 opacity-60 hover:opacity-100 hover:border-slate-500'
                  }`}
                  title={`Photo ${idx + 1}`}
                >
                  <img src={img} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showApplyModal && (
        <CompanyApplyModal
          ad={ad}
          currentUser={currentUser || null}
          onClose={() => setShowApplyModal(false)}
          onRequireAuth={onRequireAuth}
          onOpenKyc={onOpenKyc}
          onSuccess={(msg) => showToast(msg)}
        />
      )}
    </div>
  );
};
