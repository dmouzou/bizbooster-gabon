import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  MapPin,
  Phone,
  Globe,
  ShieldCheck,
  Loader2,
  ExternalLink,
  AlertTriangle,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../services/firebase';
import { Ad, CompanyProfile } from '../types';
import { AdCard } from './AdCard';
import { sanitizeHttpsUrl } from '../utils/privateDocs';
import { trackAdContactClick } from '../utils/clickTracking';

interface CompanyShowcasePageProps {
  slugOrId: string;
  allAds: Ad[];
  favoriteIds: string[];
  onToggleFavorite: (adId: string) => void;
  onSelectAd: (ad: Ad) => void;
  onBack: () => void;
}

export const CompanyShowcasePage: React.FC<CompanyShowcasePageProps> = ({
  slugOrId,
  allAds,
  favoriteIds,
  onToggleFavorite,
  onSelectAd,
  onBack,
}) => {
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        // Recherche par slug puis repli par companyId (ownerUid)
        const slugQuery = query(
          collection(db, 'companies'),
          where('slug', '==', slugOrId),
          limit(1)
        );
        const slugSnap = await getDocs(slugQuery);
        if (!cancelled && !slugSnap.empty) {
          const d = slugSnap.docs[0];
          setCompany({ ...(d.data() as Omit<CompanyProfile, 'id'>), id: d.id });
          setLoading(false);
          return;
        }
        const byIdSnap = await getDoc(doc(db, 'companies', slugOrId));
        if (!cancelled && byIdSnap.exists()) {
          setCompany({ ...(byIdSnap.data() as Omit<CompanyProfile, 'id'>), id: byIdSnap.id });
        } else if (!cancelled) {
          setCompany(null);
        }
      } catch (err) {
        console.warn('[CompanyShowcasePage] Erreur chargement:', err);
        if (!cancelled) setCompany(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [slugOrId]);

  const companyAds = company
    ? allAds.filter(
        (ad) =>
          ad.status === 'ACTIVE' &&
          (ad.companyId === company.id ||
            ad.userId === company.ownerUid ||
            (Array.isArray(company.memberUids) && ad.userId && company.memberUids.includes(ad.userId)))
      )
    : [];

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-16 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-8 h-8 animate-spin text-emerald-700" />
        <p className="text-sm font-bold">Chargement de la page entreprise...</p>
      </div>
    );
  }

  if (!company) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h2 className="text-lg font-black text-slate-900">Page entreprise introuvable</h2>
        <p className="text-xs text-slate-600">
          Cette entreprise n&apos;a pas encore publié sa vitrine ou le lien n&apos;est plus valide.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-black cursor-pointer"
        >
          ← Retour au catalogue
        </button>
      </div>
    );
  }

  const websiteHref = sanitizeHttpsUrl(company.websiteUrl);
  const badgeActive = company.isVerifiedEmployer && !company.isBadgePaused;

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-6 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Retour au catalogue</span>
      </button>

      {/* En-tête Vitrine Entreprise */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="h-24 bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900" />
        <div className="px-5 sm:px-8 pb-6 -mt-10 flex flex-col sm:flex-row gap-5 items-start">
          <div className="w-20 h-20 rounded-2xl bg-white border-4 border-white shadow-lg overflow-hidden flex items-center justify-center shrink-0">
            {company.logoUrl ? (
              <img
                src={company.logoUrl}
                alt={company.name}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <Building2 className="w-9 h-9 text-emerald-700" />
            )}
          </div>

          <div className="flex-1 min-w-0 pt-2 sm:pt-11 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-slate-900">{company.name}</h1>
              {badgeActive ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-black bg-teal-100 text-teal-900 border border-teal-300 px-2.5 py-0.5 rounded-full">
                  <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                  Entreprise Vérifiée
                </span>
              ) : (
                <span className="text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2.5 py-0.5 rounded-full">
                  Vérification en renouvellement
                </span>
              )}
            </div>

            {company.sector && (
              <p className="text-xs font-bold text-emerald-800 uppercase tracking-wider">
                {company.sector}
              </p>
            )}

            {company.bio && (
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line max-w-3xl">
                {company.bio}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-slate-700">
              {company.businessAddress && (
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    {company.businessAddress}
                    {company.city ? `, ${company.city}` : ''}
                    {company.province ? ` (${company.province})` : ''}
                  </span>
                </span>
              )}
              {company.companyPhone && (
                <a
                  href={`tel:${company.companyPhone}`}
                  onClick={() => companyAds[0] && trackAdContactClick(companyAds[0].id, 'PHONE')}
                  className="inline-flex items-center gap-1.5 font-bold text-emerald-800 hover:underline"
                >
                  <Phone className="w-4 h-4" />
                  <span>{company.companyPhone}</span>
                </a>
              )}
              {websiteHref && (
                <a
                  href={websiteHref}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  onClick={() => companyAds[0] && trackAdContactClick(companyAds[0].id, 'PORTAL')}
                  className="inline-flex items-center gap-1.5 font-bold text-blue-700 hover:underline"
                >
                  <Globe className="w-4 h-4" />
                  <span>Site web / Portail RH</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Annonces actives de l'entreprise */}
      <div className="space-y-4">
        <h2 className="text-base font-black text-slate-900">
          Annonces & offres publiées ({companyAds.length})
        </h2>
        {companyAds.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            Cette entreprise n&apos;a aucune annonce active pour le moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {companyAds.map((ad) => (
              <AdCard
                key={ad.id}
                ad={ad}
                onSelectAd={onSelectAd}
                isFavorite={favoriteIds.includes(ad.id)}
                onToggleFavorite={onToggleFavorite}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
