import React, { useMemo, useState, useEffect } from 'react';
import {
  Tag,
  Sparkles,
  Plus,
  Edit3,
  Trash2,
  Copy,
  Check,
  X,
  Calendar,
  Users,
  Percent,
  Coins,
  Loader2,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../services/firebase';
import { DiscountType, PromotionItem, PromotionScope } from '../types';
import { formatFCFA } from '../utils/formatters';
import { AppAlertModal, AlertModalConfig } from './AppAlertModal';

interface PromotionsAdminPanelProps {
  promotions: PromotionItem[];
}

const SCOPE_OPTIONS: { id: PromotionScope; label: string }[] = [
  { id: 'AD_PUBLISH', label: "Publication d'annonce" },
  { id: 'AD_EXTEND', label: 'Prolongation' },
  { id: 'AD_REACTIVATE', label: 'Réactivation' },
  { id: 'SUBSCRIPTION', label: 'Abonnements' },
  { id: 'BOOST', label: 'Boosters' },
  { id: 'ALL', label: 'Toutes les opérations' },
];

function toInputDateTime(iso?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const PromotionsAdminPanel: React.FC<PromotionsAdminPanelProps> = ({ promotions }) => {
  const [filterMode, setFilterMode] = useState<'ALL' | 'PROMOTION' | 'COUPON' | 'ACTIVE' | 'PAUSED'>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [alertModalConfig, setAlertModalConfig] = useState<AlertModalConfig | null>(null);

  // Modal state for creating / editing a promotion or coupon
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editId, setEditId] = useState<string>('');
  const [kind, setKind] = useState<'PROMOTION' | 'COUPON'>('COUPON');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('PERCENT');
  const [discountValue, setDiscountValue] = useState<string>('20');
  const [scopes, setScopes] = useState<PromotionScope[]>(['AD_PUBLISH']);
  const [applyToBaseOnly, setApplyToBaseOnly] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [maxTotalUses, setMaxTotalUses] = useState('');
  const [maxUsesPerUser, setMaxUsesPerUser] = useState('1');
  const [maxAccountsCount, setMaxAccountsCount] = useState('100');
  const [minAmountFcfa, setMinAmountFcfa] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');

  // Ensure default welcome_first_100 promotion exists when opening Promotions tab
  useEffect(() => {
    const ensureFn = httpsCallable(functions, 'ensureWelcomePromotion');
    ensureFn().catch(() => {});
  }, []);

  const welcomePromo = useMemo(
    () => promotions.find((p) => p.id === 'welcome_first_100' || p.isWelcomeFirst100),
    [promotions]
  );

  const otherPromotions = useMemo(() => {
    const list = promotions.filter((p) => p.id !== 'welcome_first_100' && !p.isWelcomeFirst100);
    return list.filter((p) => {
      if (filterMode === 'PROMOTION') return p.kind === 'PROMOTION';
      if (filterMode === 'COUPON') return p.kind === 'COUPON';
      if (filterMode === 'ACTIVE') return p.isActive;
      if (filterMode === 'PAUSED') return !p.isActive;
      return true;
    });
  }, [promotions, filterMode]);

  const openCreateModal = (defaultKind: 'PROMOTION' | 'COUPON' = 'COUPON') => {
    setEditId('');
    setKind(defaultKind);
    setName('');
    setDescription('');
    setCode('');
    setDiscountType('PERCENT');
    setDiscountValue('25');
    setScopes(['AD_PUBLISH']);
    setApplyToBaseOnly(true);
    setIsActive(true);
    setMaxTotalUses('');
    setMaxUsesPerUser('1');
    setMaxAccountsCount('100');
    setMinAmountFcfa('');
    setStartsAt('');
    setEndsAt('');
    setFormError(null);
    setEditorOpen(true);
  };

  const openEditModal = (promo: PromotionItem) => {
    setEditId(promo.id);
    setKind(promo.kind);
    setName(promo.name || '');
    setDescription(promo.description || '');
    setCode(promo.code || '');
    setDiscountType(promo.discountType || 'PERCENT');
    setDiscountValue(String(promo.discountValue ?? 0));
    setScopes(Array.isArray(promo.scopes) && promo.scopes.length > 0 ? promo.scopes : ['ALL']);
    setApplyToBaseOnly(Boolean(promo.applyToBaseOnly));
    setIsActive(Boolean(promo.isActive));
    setMaxTotalUses(promo.maxTotalUses != null ? String(promo.maxTotalUses) : '');
    setMaxUsesPerUser(promo.maxUsesPerUser != null ? String(promo.maxUsesPerUser) : '');
    setMaxAccountsCount(promo.maxAccountsCount != null ? String(promo.maxAccountsCount) : '100');
    setMinAmountFcfa(promo.minAmountFcfa != null ? String(promo.minAmountFcfa) : '');
    setStartsAt(toInputDateTime(promo.startsAt));
    setEndsAt(toInputDateTime(promo.endsAt));
    setFormError(null);
    setEditorOpen(true);
  };

  const toggleScope = (scopeId: PromotionScope) => {
    if (scopeId === 'ALL') {
      setScopes(['ALL']);
      return;
    }
    setScopes((prev) => {
      const withoutAll = prev.filter((s) => s !== 'ALL');
      if (withoutAll.includes(scopeId)) {
        const next = withoutAll.filter((s) => s !== scopeId);
        return next.length > 0 ? next : ['AD_PUBLISH'];
      }
      return [...withoutAll, scopeId];
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const saveFn = httpsCallable<Record<string, unknown>, { success: boolean; id: string }>(
        functions,
        'savePromotion'
      );
      await saveFn({
        ...(editId ? { id: editId } : {}),
        kind,
        name: name.trim(),
        description: description.trim(),
        ...(kind === 'COUPON' ? { code: code.trim().toUpperCase() } : {}),
        discountType,
        discountValue: Number(discountValue),
        scopes,
        applyToBaseOnly,
        isActive,
        maxTotalUses: maxTotalUses.trim() ? Number(maxTotalUses) : null,
        maxUsesPerUser: maxUsesPerUser.trim() ? Number(maxUsesPerUser) : null,
        ...(editId === 'welcome_first_100'
          ? { maxAccountsCount: maxAccountsCount.trim() ? Number(maxAccountsCount) : 100 }
          : {}),
        minAmountFcfa: minAmountFcfa.trim() ? Number(minAmountFcfa) : null,
        startsAt: startsAt ? new Date(startsAt).toISOString() : null,
        endsAt: endsAt ? new Date(endsAt).toISOString() : null,
      });
      setEditorOpen(false);
    } catch (err: any) {
      setFormError(err?.message || "Erreur lors de l'enregistrement de la promotion.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (promo: PromotionItem) => {
    setBusyId(promo.id);
    try {
      const toggleFn = httpsCallable<{ promoId: string; isActive: boolean }, { success: boolean }>(
        functions,
        'togglePromotionStatus'
      );
      await toggleFn({ promoId: promo.id, isActive: !promo.isActive });
    } catch (err: any) {
      setAlertModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: err?.message || 'Impossible de modifier le statut de cette offre.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = (promo: PromotionItem) => {
    setAlertModalConfig({
      isOpen: true,
      type: 'confirm',
      title: 'Supprimer cette offre ?',
      message: `Voulez-vous supprimer définitivement ${
        promo.kind === 'COUPON' ? `le coupon « ${promo.code} »` : `la promotion « ${promo.name} »`
      } ?`,
      confirmLabel: 'Supprimer',
      cancelLabel: 'Annuler',
      onConfirm: async () => {
        setBusyId(promo.id);
        try {
          const delFn = httpsCallable<{ promoId: string }, { success: boolean }>(
            functions,
            'deletePromotion'
          );
          await delFn({ promoId: promo.id });
        } catch (err: any) {
          setAlertModalConfig({
            isOpen: true,
            type: 'error',
            title: 'Erreur',
            message: err?.message || 'Suppression impossible.',
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const handleCopyCode = (c: string) => {
    navigator.clipboard?.writeText(c).catch(() => {});
    setCopiedCode(c);
    setTimeout(() => setCopiedCode(null), 1800);
  };

  const enrolledCount = welcomePromo?.enrolledAccountsCount ?? 0;
  const maxWelcomeAccounts = welcomePromo?.maxAccountsCount ?? 100;
  const welcomeProgress = Math.min(100, Math.round((enrolledCount / Math.max(1, maxWelcomeAccounts)) * 100));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-amber-100 text-amber-700">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-lg text-slate-900">
                Promotions & Codes Coupons (Super Admin)
              </h3>
              <p className="text-xs text-slate-500">
                Lancez, configurez et activez/désactivez (ON/OFF) les promotions automatiques et codes promo saisis au paiement.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openCreateModal('PROMOTION')}
            className="px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Nouvelle Promotion Auto</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('COUPON')}
            className="px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nouveau Code Coupon</span>
          </button>
        </div>
      </div>

      {/* Featured System Card: First 100 New Accounts (-60% on first 3 ads) */}
      {welcomePromo && (
        <div
          className={`rounded-3xl p-6 border-2 shadow-sm transition-all ${
            welcomePromo.isActive
              ? 'bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950 border-emerald-500/60 text-white'
              : 'bg-slate-100 border-slate-300 text-slate-700'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="bg-amber-400 text-slate-950 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  <span>Promotion Système • Lancement</span>
                </span>
                <span
                  className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                    welcomePromo.isActive
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-slate-300 text-slate-700'
                  }`}
                >
                  {welcomePromo.isActive ? 'ACTIVE (ON)' : 'EN PAUSE (OFF)'}
                </span>
              </div>
              <h4 className="text-lg font-black">{welcomePromo.name}</h4>
              <p className={`text-xs leading-relaxed ${welcomePromo.isActive ? 'text-slate-300' : 'text-slate-600'}`}>
                {welcomePromo.description} (Application automatique sur les frais de publication de base uniquement, pour les {maxWelcomeAccounts} premiers nouveaux comptes inscrits).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => openEditModal(welcomePromo)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                  welcomePromo.isActive
                    ? 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
                    : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Configurer</span>
              </button>

              <button
                type="button"
                disabled={busyId === welcomePromo.id}
                onClick={() => handleToggle(welcomePromo)}
                className={`px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 ${
                  welcomePromo.isActive
                    ? 'bg-emerald-500 hover:bg-emerald-600 text-slate-950'
                    : 'bg-slate-700 hover:bg-slate-800 text-white'
                }`}
              >
                {busyId === welcomePromo.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      welcomePromo.isActive ? 'bg-slate-950' : 'bg-slate-400'
                    }`}
                  />
                )}
                <span>{welcomePromo.isActive ? 'ON • Désactiver' : 'OFF • Activer'}</span>
              </button>

              <button
                type="button"
                disabled={busyId === welcomePromo.id}
                onClick={() => handleDelete(welcomePromo)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  welcomePromo.isActive
                    ? 'bg-red-950/60 hover:bg-red-900 text-red-200 border-red-500/40'
                    : 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Supprimer</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-5 pt-5 border-t border-white/10">
            <div>
              <span className={`text-[11px] font-bold block ${welcomePromo.isActive ? 'text-slate-400' : 'text-slate-500'}`}>
                Nouveaux comptes inscrits
              </span>
              <div className="text-xl font-black mt-0.5">
                {enrolledCount} / {maxWelcomeAccounts}
              </div>
              <div className="w-full h-2 bg-slate-800/40 rounded-full overflow-hidden mt-1.5">
                <div className="h-full bg-amber-400 rounded-full transition-all" style={{ width: `${welcomeProgress}%` }} />
              </div>
            </div>

            <div>
              <span className={`text-[11px] font-bold block ${welcomePromo.isActive ? 'text-slate-400' : 'text-slate-500'}`}>
                Avantage par compte
              </span>
              <div className="text-xl font-black text-amber-400 mt-0.5">
                -{welcomePromo.discountValue}% sur {welcomePromo.maxUsesPerUser || 3} annonces
              </div>
              <span className="text-[10px] opacity-75">Frais de publication de base uniquement</span>
            </div>

            <div>
              <span className={`text-[11px] font-bold block ${welcomePromo.isActive ? 'text-slate-400' : 'text-slate-500'}`}>
                Utilisations consommées
              </span>
              <div className="text-xl font-black mt-0.5">{welcomePromo.currentUsesCount || 0}</div>
              <span className="text-[10px] opacity-75">Annonces payées avec remise bienvenue</span>
            </div>
          </div>
        </div>
      )}

      {/* Custom Promotions & Coupons List */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h4 className="font-black text-sm text-slate-900">
            Campagnes & Codes Coupons Personnalisés ({otherPromotions.length})
          </h4>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL', label: 'Tous' },
              { id: 'PROMOTION', label: 'Promotions auto' },
              { id: 'COUPON', label: 'Codes coupons' },
              { id: 'ACTIVE', label: 'Actifs (ON)' },
              { id: 'PAUSED', label: 'En pause (OFF)' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id as any)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  filterMode === f.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {otherPromotions.length === 0 ? (
          <div className="bg-slate-50 border border-dashed border-slate-300 rounded-2xl p-8 text-center">
            <Tag className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-xs font-bold text-slate-700">
              Aucune promotion ou coupon personnalisé dans cette vue.
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Créez un code coupon (ex: <code className="font-mono font-bold">PROMO50</code>) ou une campagne automatique ci-dessus.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {otherPromotions.map((promo) => (
              <div
                key={promo.id}
                className={`rounded-2xl p-4 border transition-all flex flex-col justify-between gap-4 ${
                  promo.isActive
                    ? 'bg-white border-slate-200 shadow-xs'
                    : 'bg-slate-50/70 border-slate-200 opacity-80'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                          promo.kind === 'COUPON'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-indigo-100 text-indigo-900 border border-indigo-300'
                        }`}
                      >
                        {promo.kind === 'COUPON' ? 'Code Coupon' : 'Promo Auto'}
                      </span>
                      <span className="bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-black px-2 py-0.5 rounded-full">
                        {promo.discountType === 'PERCENT'
                          ? `-${promo.discountValue}%`
                          : `-${formatFCFA(promo.discountValue)}`}
                      </span>
                      {promo.applyToBaseOnly && (
                        <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full">
                          Frais de base
                        </span>
                      )}
                    </div>

                    {/* Toggle ON/OFF */}
                    <button
                      type="button"
                      disabled={busyId === promo.id}
                      onClick={() => handleToggle(promo)}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-black transition-colors cursor-pointer disabled:opacity-50 ${
                        promo.isActive
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-slate-300 text-slate-800 hover:bg-slate-400'
                      }`}
                    >
                      {busyId === promo.id ? '...' : promo.isActive ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div>
                    <h5 className="font-extrabold text-sm text-slate-900">{promo.name}</h5>
                    {promo.description && (
                      <p className="text-xs text-slate-500 mt-0.5">{promo.description}</p>
                    )}
                  </div>

                  {promo.kind === 'COUPON' && promo.code && (
                    <div className="inline-flex items-center gap-2 bg-slate-900 text-amber-300 font-mono text-xs font-black px-3 py-1.5 rounded-xl">
                      <span>{promo.code}</span>
                      <button
                        type="button"
                        onClick={() => handleCopyCode(promo.code!)}
                        className="text-slate-300 hover:text-white cursor-pointer"
                        title="Copier le code"
                      >
                        {copiedCode === promo.code ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 pt-1">
                    <span>
                      <strong>Portée :</strong> {(promo.scopes || ['ALL']).join(', ')}
                    </span>
                    <span>
                      <strong>Utilisations :</strong> {promo.currentUsesCount || 0}
                      {promo.maxTotalUses ? ` / ${promo.maxTotalUses}` : ' (illimité)'}
                    </span>
                    {promo.maxUsesPerUser && (
                      <span>
                        <strong>Max/compte :</strong> {promo.maxUsesPerUser}
                      </span>
                    )}
                    {promo.minAmountFcfa && (
                      <span>
                        <strong>Min :</strong> {formatFCFA(promo.minAmountFcfa)}
                      </span>
                    )}
                  </div>

                  {(promo.startsAt || promo.endsAt) && (
                    <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>
                        {promo.startsAt ? `Du ${new Date(promo.startsAt).toLocaleDateString('fr-FR')}` : 'Dès maintenant'}
                        {promo.endsAt ? ` au ${new Date(promo.endsAt).toLocaleDateString('fr-FR')}` : ''}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => openEditModal(promo)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Modifier</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === promo.id}
                    onClick={() => handleDelete(promo)}
                    className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Supprimer</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-3xl max-w-xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200 p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="font-black text-base text-slate-900">
                  {editId ? "Modifier l'offre" : 'Lancer une promotion ou un coupon'}
                </h4>
                <p className="text-[11px] text-slate-500">
                  Les promotions s&apos;appliquent automatiquement ; les coupons sont saisis au paiement (non cumulables).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-semibold rounded-xl p-3 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{formError}</span>
              </div>
            )}

            {editId !== 'welcome_first_100' && (
              <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl">
                {(['COUPON', 'PROMOTION'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    className={`py-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
                      kind === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                    }`}
                  >
                    {k === 'COUPON' ? 'Code Coupon (Saisi)' : 'Promotion Auto'}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={kind === 'COUPON' ? '' : 'sm:col-span-2'}>
                <label className="block text-xs font-bold text-slate-700 mb-1">Nom de l&apos;offre *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Promo Rentrée Gabon"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold"
                />
              </div>

              {kind === 'COUPON' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Code Coupon *</label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                    placeholder="Ex: GABON50"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-black uppercase"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Détails visibles dans le tableau de gestion..."
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Type de remise</label>
                <select
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value as DiscountType)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold bg-white"
                >
                  <option value="PERCENT">Pourcentage (%)</option>
                  <option value="FIXED_FCFA">Montant fixe (FCFA)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Valeur ({discountType === 'PERCENT' ? '%' : 'FCFA'}) *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={discountType === 'PERCENT' ? 100 : 1000000}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-black"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Opérations éligibles</label>
              <div className="flex flex-wrap gap-1.5">
                {SCOPE_OPTIONS.map((sc) => {
                  const selected = scopes.includes(sc.id);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => toggleScope(sc.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {sc.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Plafond global</label>
                <input
                  type="number"
                  min={1}
                  value={maxTotalUses}
                  onChange={(e) => setMaxTotalUses(e.target.value)}
                  placeholder="Illimité"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Max / utilisateur</label>
                <input
                  type="number"
                  min={1}
                  value={maxUsesPerUser}
                  onChange={(e) => setMaxUsesPerUser(e.target.value)}
                  placeholder="Illimité"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Montant min (FCFA)</label>
                <input
                  type="number"
                  min={1}
                  value={minAmountFcfa}
                  onChange={(e) => setMinAmountFcfa(e.target.value)}
                  placeholder="Aucun"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            {editId === 'welcome_first_100' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nombre max de nouveaux comptes éligibles
                </label>
                <input
                  type="number"
                  min={1}
                  value={maxAccountsCount}
                  onChange={(e) => setMaxAccountsCount(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Date de début (optionnel)</label>
                <input
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Date de fin (optionnel)</label>
                <input
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyToBaseOnly}
                  disabled={editId === 'welcome_first_100'}
                  onChange={(e) => setApplyToBaseOnly(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Appliquer uniquement aux frais de publication de base (hors photos/vidéo/boost)</span>
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Activer immédiatement (ON)</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                <span>Enregistrer</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <AppAlertModal config={alertModalConfig} onClose={() => setAlertModalConfig(null)} />
    </div>
  );
};
