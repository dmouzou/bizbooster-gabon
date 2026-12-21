import { httpsCallable } from 'firebase/functions';
import { functions } from '../services/firebase';

export type AdContactClickType = 'WHATSAPP' | 'PHONE' | 'PORTAL';

/**
 * Enregistre un clic de contact (WhatsApp, Téléphone ou Portail externe) côté serveur
 * sans jamais bloquer l'UX utilisateur.
 */
export function trackAdContactClick(adId: string | undefined, clickType: AdContactClickType): void {
  if (!adId) return;
  try {
    const fn = httpsCallable<{ adId: string; clickType: AdContactClickType }, { recorded: boolean }>(
      functions,
      'trackAdContactClick'
    );
    fn({ adId, clickType }).catch(() => {});
  } catch {
    // ignore tracking failures
  }
}

export function getTierBadgeConfig(ad: {
  isOwnerVip?: boolean;
  ownerTier?: string;
}): {
  label: string;
  detailLabel: string;
  className: string;
  ribbonClassName: string;
} | null {
  if (ad.ownerTier === 'BUSINESS') {
    return {
      label: 'BUSINESS',
      detailLabel: 'UTILISATEUR BUSINESS',
      className: 'bg-amber-100 text-amber-950 border border-amber-400',
      ribbonClassName:
        'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 text-slate-950 border-b border-r border-amber-600/40',
    };
  }
  if (ad.isOwnerVip || ad.ownerTier === 'VIP') {
    return {
      label: 'VIP',
      detailLabel: 'UTILISATEUR BUSINESS',
      className: 'bg-amber-100 text-amber-950 border border-amber-400',
      ribbonClassName:
        'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 text-slate-950 border-b border-r border-amber-600/40',
    };
  }
  if (ad.ownerTier === 'ELITE') {
    return {
      label: 'ELITE',
      detailLabel: 'UTILISATEUR ELITE',
      className: 'bg-violet-100 text-violet-900 border border-violet-300',
      ribbonClassName:
        'bg-gradient-to-r from-violet-600 to-purple-500 text-white border-b border-r border-violet-700/40',
    };
  }
  if (ad.ownerTier === 'PRO') {
    return {
      label: 'PRO',
      detailLabel: 'UTILISATEUR PRO',
      className: 'bg-blue-100 text-blue-900 border border-blue-300',
      ribbonClassName:
        'bg-gradient-to-r from-blue-600 to-sky-500 text-white border-b border-r border-blue-700/40',
    };
  }
  return null;
}
