import React from 'react';
import { Crown } from 'lucide-react';

interface CatalogVipSwitchProps {
  isVipActive: boolean;
  vipCount: number;
  onChange: (active: boolean) => void;
}

/** Bascule « Toutes les annonces | Coin VIP » affichée sur la page d'accueil. */
export const CatalogVipSwitch: React.FC<CatalogVipSwitchProps> = ({ isVipActive, vipCount, onChange }) => (
  <div
    role="group"
    aria-label="Choisir les annonces affichées"
    className="grid grid-cols-2 gap-1 bg-white p-1 rounded-2xl border-2 border-amber-300 shadow-sm w-full max-w-md mx-auto"
    id="catalog-vip-switch"
  >
    <button
      type="button"
      aria-pressed={!isVipActive}
      onClick={() => onChange(false)}
      className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-black transition-colors cursor-pointer ${
        !isVipActive ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
      }`}
    >
      Toutes les annonces
    </button>
    <button
      type="button"
      aria-pressed={isVipActive}
      onClick={() => onChange(true)}
      className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-black transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
        isVipActive
          ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 shadow-xs'
          : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
      }`}
    >
      <Crown className="w-4 h-4 shrink-0" />
      <span>Coin VIP</span>
      <span
        className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
          isVipActive ? 'bg-slate-950 text-amber-400' : 'bg-amber-200 text-amber-950'
        }`}
      >
        {vipCount}
      </span>
    </button>
  </div>
);
