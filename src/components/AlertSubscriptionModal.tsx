import React, { useState } from 'react';
import { BellPlus, X, Loader2, BellRing, CheckCircle2 } from 'lucide-react';
import { MAIN_CATEGORY_LABELS } from '../data/categoriesData';
import { GABON_PROVINCES } from '../data/gabonLocations';
import { AlertSubscriptionFilters, MainCategory } from '../types';
import { upsertAlertSubscriptionApi } from '../services/notificationService';
import { auth } from '../services/firebase';
import { enableFcmWebPush } from '../utils/webPush';

interface AlertSubscriptionModalProps {
  initialFilters?: AlertSubscriptionFilters;
  initialLabel?: string;
  fcmVapidKey?: string;
  onClose: () => void;
  onSaved?: (message: string) => void;
}

export const AlertSubscriptionModal: React.FC<AlertSubscriptionModalProps> = ({
  initialFilters,
  initialLabel,
  fcmVapidKey,
  onClose,
  onSaved,
}) => {
  const [label, setLabel] = useState(
    initialLabel ||
      initialFilters?.keyword ||
      (initialFilters?.mainCategory && initialFilters.mainCategory !== 'ALL'
        ? MAIN_CATEGORY_LABELS[initialFilters.mainCategory] || ''
        : '')
  );
  const [mainCategory, setMainCategory] = useState<MainCategory | 'ALL'>(
    initialFilters?.mainCategory || 'ALL'
  );
  const [subCategory, setSubCategory] = useState(initialFilters?.subCategory || '');
  const [vehicleBrand, setVehicleBrand] = useState(initialFilters?.vehicleBrand || '');
  const [vehicleModel, setVehicleModel] = useState(initialFilters?.vehicleModel || '');
  const [province, setProvince] = useState(initialFilters?.province || '');
  const [city, setCity] = useState(initialFilters?.city || '');
  const [priceMin, setPriceMin] = useState(
    initialFilters?.priceMin != null ? String(initialFilters.priceMin) : ''
  );
  const [priceMax, setPriceMax] = useState(
    initialFilters?.priceMax != null ? String(initialFilters.priceMax) : ''
  );
  const [keyword, setKeyword] = useState(initialFilters?.keyword || '');
  const [verifiedEmployerOnly, setVerifiedEmployerOnly] = useState(
    initialFilters?.verifiedEmployerOnly === true
  );
  const [pushEnabled, setPushEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushNote, setPushNote] = useState<string | null>(null);

  const selectedProvObj = GABON_PROVINCES.find((p) => p.name === province);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPushNote(null);
    if (!label.trim() || label.trim().length < 2) {
      setError('Veuillez donner un nom clair à votre alerte.');
      return;
    }

    setSaving(true);
    try {
      let finalPush = pushEnabled;
      // Demande la permission navigateur UNIQUEMENT quand l'utilisateur active l'alerte push ici
      if (pushEnabled) {
        const pushRes = await enableFcmWebPush(auth.app, fcmVapidKey);
        if (!pushRes.enabled) {
          finalPush = false;
          setPushNote(pushRes.reason || null);
        }
      }

      const filters: AlertSubscriptionFilters = {
        mainCategory,
        ...(subCategory.trim() ? { subCategory: subCategory.trim() } : {}),
        ...(vehicleBrand.trim() ? { vehicleBrand: vehicleBrand.trim() } : {}),
        ...(vehicleModel.trim() ? { vehicleModel: vehicleModel.trim() } : {}),
        ...(province ? { province } : {}),
        ...(city ? { city } : {}),
        priceMin: priceMin.trim() !== '' && Number(priceMin) >= 0 ? Number(priceMin) : null,
        priceMax: priceMax.trim() !== '' && Number(priceMax) >= 0 ? Number(priceMax) : null,
        ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
        verifiedEmployerOnly,
      };

      await upsertAlertSubscriptionApi({
        label: label.trim(),
        filters,
        isActive: true,
        pushEnabled: finalPush,
      });

      onSaved?.(
        finalPush
          ? 'Alerte créée avec notifications navigateur et résumé horaire.'
          : 'Alerte créée ! Vous recevrez un résumé horaire regroupé dans votre cloche.'
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || "Impossible d'enregistrer cette alerte.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-60 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-emerald-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BellPlus className="w-5 h-5 text-amber-300" />
            <div>
              <h3 className="text-base font-black">Créer une alerte personnalisée</h3>
              <p className="text-[11px] text-emerald-200">
                Digest horaire regroupé (zéro spam)
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-emerald-200 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 max-h-[80vh] overflow-y-auto">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Nom de l&apos;alerte *</label>
            <input
              type="text"
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ex: Toyota Prado Libreville"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Catégorie</label>
              <select
                value={mainCategory}
                onChange={(e) => setMainCategory(e.target.value as MainCategory | 'ALL')}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
              >
                <option value="ALL">Toutes catégories</option>
                {(Object.keys(MAIN_CATEGORY_LABELS) as MainCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {MAIN_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Sous-catégorie / Métier</label>
              <input
                type="text"
                value={subCategory}
                onChange={(e) => setSubCategory(e.target.value)}
                placeholder="Ex: Villa, SUV, Chauffeur..."
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          {(mainCategory === 'MATERIEL_ROULANT' || mainCategory === 'ALL') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Marque auto</label>
                <input
                  type="text"
                  value={vehicleBrand}
                  onChange={(e) => setVehicleBrand(e.target.value)}
                  placeholder="Ex: Toyota, Mercedes..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Modèle auto</label>
                <input
                  type="text"
                  value={vehicleModel}
                  onChange={(e) => setVehicleModel(e.target.value)}
                  placeholder="Ex: Prado, Hilux..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Province</label>
              <select
                value={province}
                onChange={(e) => {
                  setProvince(e.target.value);
                  setCity('');
                }}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
              >
                <option value="">Tout le Gabon</option>
                {GABON_PROVINCES.map((p) => (
                  <option key={p.code} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Ville</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                disabled={!selectedProvObj}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl disabled:opacity-50"
              >
                <option value="">Toutes villes</option>
                {(selectedProvObj?.cities || []).map((ct) => (
                  <option key={ct.name} value={ct.name}>
                    {ct.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Prix min (FCFA)</label>
              <input
                type="number"
                min={0}
                value={priceMin}
                onChange={(e) => setPriceMin(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Prix max (FCFA)</label>
              <input
                type="number"
                min={0}
                value={priceMax}
                onChange={(e) => setPriceMax(e.target.value)}
                placeholder="Illimité"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Mot-clé précis</label>
            <input
              type="text"
              maxLength={100}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Ex: diesel, piscine, CDI, Akanda..."
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={verifiedEmployerOnly}
              onChange={(e) => setVerifiedEmployerOnly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-700"
            />
            <span>Entreprises / Employeurs vérifiés uniquement</span>
          </label>

          <div className="bg-sky-50 border border-sky-200 rounded-2xl p-3 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <BellRing className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-extrabold text-sky-950">Notifications navigateur</p>
                <p className="text-[11px] text-sky-800">
                  Désactivé par défaut. Nous demanderons la permission uniquement si vous activez cette option.
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={pushEnabled}
              onChange={(e) => setPushEnabled(e.target.checked)}
              aria-label="Activer les notifications navigateur"
              className="mt-1 h-4 w-4 rounded border-sky-300 text-sky-700 cursor-pointer"
            />
          </div>

          {pushNote && (
            <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
              {pushNote}
            </p>
          )}
          {error && (
            <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-black rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>Créer l&apos;alerte</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
