import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../services/firebase';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import {
  TrendingUp,
  Activity,
  Building2,
  DollarSign,
  Users,
  Layers,
  RefreshCw,
  Calendar,
  Tag,
} from 'lucide-react';
import { Ad, UserProfile, MainCategory, isUserAdmin } from '../types';
import { formatFCFA } from '../utils/formatters';
import { GABON_PROVINCES } from '../data/gabonLocations';
import { isTestAd } from '../utils/ads';

interface AdminBiMetricsResponse {
  grossRevenueFcfa: number;
  refundedAmountFcfa: number;
  netRevenueFcfa: number;
  refundedCount: number;
  totalDiscountsFcfa: number;
  confirmedCount: number;
  needsReviewCount: number;
  failedCount: number;
  pendingCount: number;
  sandboxExcludedCount: number;
  byProduct: Record<string, { count: number; amountFcfa: number }>;
  advertisersCount: number;
  bannedUsersCount: number;
  activeVerifiedEmployersCount: number;
  promotions: {
    totalPromos: number;
    activePromos: number;
    totalCoupons: number;
    activeCoupons: number;
    expiredPromos: number;
    unusedCoupons: number;
    items: Array<{
      id: string;
      kind: string;
      name: string;
      code: string | null;
      uses: number;
      discountFcfa: number;
      revenueFcfa: number;
      refunds: number;
    }>;
  };
  computedAt: string;
}

interface RealTimeAnalyticsProps {
  ads: Ad[];
  users?: UserProfile[];
  payments?: any[];
}

export const OFFICIAL_CATEGORIES: { key: MainCategory; label: string; color: string }[] = [
  { key: 'IMMOBILIER', label: 'Immobilier', color: '#059669' },
  { key: 'MATERIEL_ROULANT', label: 'Matériel Roulant', color: '#0284c7' },
  { key: 'BRIC_A_BRAC', label: 'Bric-à-Brac', color: '#f59e0b' },
  { key: 'EMPLOI', label: 'Emploi Maison & Bâtiment', color: '#9333ea' },
  { key: 'COURS_A_DOMICILE', label: 'Cours à Domicile', color: '#10b981' },
  { key: 'NECROLOGIE', label: 'Nécrologie', color: '#64748b' },
  { key: 'AVIS_DE_RECHERCHE', label: 'Avis de Recherche', color: '#dc2626' },
  { key: 'AUTRES_EMPLOIS', label: 'Autres Emplois', color: '#0d9488' },
  { key: 'EVENEMENTS', label: 'Événements', color: '#c026d3' },
];

function isTestOrSandboxPayment(p: any, testAdIds: Set<string>): boolean {
  if (!p) return true;
  if (p.isTest === true || p.isSandbox === true || p.isSandboxTest === true) return true;
  if (p.productId === 'SANDBOX_TEST') return true;
  const env = String(p.environment || p.mode || '').toUpperCase();
  if (env === 'SANDBOX' || env === 'TEST') return true;
  const ref = String(p.reference || p.id || '').toUpperCase();
  if (ref.startsWith('TEST-') || ref.startsWith('SBX') || ref.startsWith('DEMO-')) return true;
  if (p.adId && testAdIds.has(String(p.adId))) return true;
  if (p.metadata?.adId && testAdIds.has(String(p.metadata.adId))) return true;
  return false;
}

export const RealTimeAnalytics: React.FC<RealTimeAnalyticsProps> = ({ ads, users = [], payments }) => {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [biMetrics, setBiMetrics] = useState<AdminBiMetricsResponse | null>(null);
  const [biLoading, setBiLoading] = useState(false);

  const loadBiMetrics = useCallback(async () => {
    setBiLoading(true);
    try {
      const fn = httpsCallable<
        { dateFrom?: string; dateTo?: string },
        AdminBiMetricsResponse
      >(functions, 'getAdminBiMetrics');
      const res = await fn({
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
      });
      setBiMetrics(res.data);
    } catch (err) {
      console.warn('getAdminBiMetrics fallback local:', err);
    } finally {
      setBiLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    loadBiMetrics();
  }, [loadBiMetrics]);

  // Filtrer les annonces de test partout (I-01)
  const testAdIds = useMemo(() => new Set(ads.filter((ad) => isTestAd(ad)).map((ad) => ad.id)), [ads]);
  const realAds = useMemo(() => ads.filter((ad) => !isTestAd(ad)), [ads]);

  // 1. KPI réels sans annonces de test (priorité à l'agrégation serveur Q-09)
  const kpis = useMemo(() => {
    let active = 0;
    let pending = 0;
    let rejected = 0;
    let adPaidRevenue = 0;
    let totalViews = 0;
    let totalCatalogValue = 0;
    let totalVente = 0;
    let totalLocation = 0;

    realAds.forEach((ad) => {
      if (ad.status === 'ACTIVE') {
        active++;
        totalCatalogValue += Number(ad.price) || 0;
      } else if (ad.status === 'PENDING_REVIEW' || !!ad.pendingExtension) {
        pending++;
      } else if (ad.status === 'REJECTED') {
        rejected++;
      }

      if (ad.transactionType === 'VENTE') totalVente++;
      else if (ad.transactionType === 'LOCATION') totalLocation++;

      adPaidRevenue += Number(ad.paidAmount) || 0;
      totalViews += Number(ad.viewsCount) || 0;
    });

    const hasPaymentsFeed = Array.isArray(payments) && payments.length > 0;
    const localRevenue = hasPaymentsFeed
      ? payments
          .filter((p) => p?.status === 'SUCCESS' && !isTestOrSandboxPayment(p, testAdIds))
          .reduce((acc, p) => acc + (Number(p?.amount) || 0), 0)
      : adPaidRevenue;

    const totalRevenue = biMetrics ? biMetrics.netRevenueFcfa : localRevenue;

    const localAdvertisersCount = users.length > 0
      ? users.filter((u) => !isUserAdmin(u) && u.isBanned !== true).length
      : new Set(realAds.map((a) => a.contactPhone || a.contactName)).size;

    const advertisersCount = biMetrics ? biMetrics.advertisersCount : localAdvertisersCount;
    const activeVerifiedEmployers = biMetrics
      ? biMetrics.activeVerifiedEmployersCount
      : users.filter(
          (u) =>
            !u.isBanned &&
            !u.isEmployerBadgePaused &&
            (u.isVerifiedEmployer === true || u.businessVerificationStatus === 'VERIFIED')
        ).length;

    return {
      totalAds: realAds.length,
      active,
      pending,
      rejected,
      totalRevenue,
      grossRevenue: biMetrics?.grossRevenueFcfa ?? localRevenue,
      refundedAmount: biMetrics?.refundedAmountFcfa ?? 0,
      totalDiscounts: biMetrics?.totalDiscountsFcfa ?? 0,
      hasServerBi: Boolean(biMetrics),
      hasPaymentsFeed,
      totalViews,
      totalCatalogValue,
      totalVente,
      totalLocation,
      advertisersCount,
      activeVerifiedEmployers,
      testAdsCount: ads.length - realAds.length,
    };
  }, [ads, realAds, testAdIds, users, payments, biMetrics]);

  // 2. Répartition par Province (9 Provinces) sans repli forcé sur Estuaire (I-01)
  const provinceChartData = useMemo(() => {
    const counts: Record<string, number> = {};
    GABON_PROVINCES.forEach((p) => {
      counts[p.name] = 0;
    });

    realAds.forEach((ad) => {
      const p = ad.location?.province;
      if (p && counts[p] !== undefined) {
        counts[p] += 1;
      }
    });

    return GABON_PROVINCES.map((p) => ({
      name: p.name,
      code: p.code,
      annonces: counts[p.name] || 0,
    }));
  }, [realAds]);

  // 3. Répartition par type de transaction
  const transactionChartData = useMemo(() => {
    let vente = 0;
    let location = 0;
    let autres = 0;

    realAds.forEach((ad) => {
      if (ad.transactionType === 'VENTE') vente++;
      else if (ad.transactionType === 'LOCATION') location++;
      else autres++;
    });

    return [
      { name: 'Vente (Achat définitif)', value: vente, color: '#f59e0b' },
      { name: 'Location (Mensuelle/Journalière)', value: location, color: '#059669' },
      { name: 'Autres catégories', value: autres, color: '#8b5cf6' },
    ];
  }, [realAds]);

  // 4. Répartition complète sur les catégories officielles (I-01)
  const categoryChartData = useMemo(() => {
    const counts: Record<MainCategory, number> = {
      IMMOBILIER: 0,
      MATERIEL_ROULANT: 0,
      BRIC_A_BRAC: 0,
      EMPLOI: 0,
      COURS_A_DOMICILE: 0,
      NECROLOGIE: 0,
      AVIS_DE_RECHERCHE: 0,
      AUTRES_EMPLOIS: 0,
      EVENEMENTS: 0,
    };

    realAds.forEach((ad) => {
      if (counts[ad.mainCategory] !== undefined) {
        counts[ad.mainCategory]++;
      }
    });

    return OFFICIAL_CATEGORIES.map((c) => ({
      name: c.label,
      category: c.key,
      count: counts[c.key] || 0,
      color: c.color,
    }));
  }, [realAds]);

  // 5. Moyenne des loyers & prix de vente par ville (Immobilier actif uniquement) (I-01)
  const cityPriceTrends = useMemo(() => {
    const cityMap: Record<string, { loyerTotal: number; loyerCount: number; venteTotal: number; venteCount: number }> = {};
    const defaultCities = ['Libreville', 'Port-Gentil', 'Franceville', 'Oyem', 'Moanda', 'Lambaréné'];
    defaultCities.forEach((c) => {
      cityMap[c] = { loyerTotal: 0, loyerCount: 0, venteTotal: 0, venteCount: 0 };
    });

    realAds
      .filter((ad) => ad.status === 'ACTIVE' && ad.mainCategory === 'IMMOBILIER')
      .forEach((ad) => {
        const city = ad.location?.city;
        if (!city) return;
        if (!cityMap[city]) {
          cityMap[city] = { loyerTotal: 0, loyerCount: 0, venteTotal: 0, venteCount: 0 };
        }
        if (ad.transactionType === 'LOCATION' && (!ad.priceUnit || ad.priceUnit === 'mois')) {
          cityMap[city].loyerTotal += Number(ad.price) || 0;
          cityMap[city].loyerCount += 1;
        } else if (ad.transactionType === 'VENTE') {
          cityMap[city].venteTotal += Number(ad.price) || 0;
          cityMap[city].venteCount += 1;
        }
      });

    const entries = Object.entries(cityMap);
    const withData = entries.filter(([_, d]) => d.loyerCount > 0 || d.venteCount > 0);
    const selected = withData.length > 0 ? withData.slice(0, 6) : entries.slice(0, 6);

    return selected.map(([city, data]) => ({
      city,
      loyerMoyen: data.loyerCount > 0 ? Math.round(data.loyerTotal / data.loyerCount) : 0,
      prixVenteMoyen: data.venteCount > 0 ? Math.round(data.venteTotal / data.venteCount) : 0,
      totalAnnonces: data.loyerCount + data.venteCount,
    }));
  }, [realAds]);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Top Banner: Indicateurs réels */}
      <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-teal-950 text-white rounded-3xl p-5 sm:p-7 border border-emerald-800 shadow-xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400"></span>
              </span>
              <span className="text-xs font-black uppercase tracking-wider text-emerald-400">
                Observatoire BIZBOOSTER · Indicateurs Temps Réel
              </span>
              <span className="bg-emerald-800/80 text-emerald-200 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-600/40">
                Annonces réelles (hors tests)
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-1">
              Baromètre des Annonces & Indicateurs du Marché Gabonais
            </h2>
            <p className="text-xs text-slate-300 mt-1 max-w-2xl">
              Calcul instantané et intègre de l'offre, de la valeur marchande du catalogue, des encaissements Mobile Money et des annonces actives.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5 bg-white/10 backdrop-blur-md px-3 py-2 rounded-2xl border border-white/10 text-[11px]">
              <Calendar className="w-3.5 h-3.5 text-emerald-300" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Date de début"
                className="bg-transparent text-white outline-hidden text-[11px]"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Date de fin"
                className="bg-transparent text-white outline-hidden text-[11px]"
              />
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={() => { setDateFrom(''); setDateTo(''); }}
                  className="text-amber-300 font-bold hover:underline ml-1 cursor-pointer"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={loadBiMetrics}
                disabled={biLoading}
                className="ml-1 p-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer disabled:opacity-50"
                title="Actualiser l'agrégation serveur"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${biLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md px-4 py-3 rounded-2xl border border-white/10 shrink-0">
              <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                  Annonceurs actifs (hors admins/bannis)
                </div>
                <div className="text-xl font-black text-white font-mono">
                  {kpis.advertisersCount} • <span className="text-sm text-emerald-300">{kpis.activeVerifiedEmployers} empl.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* KPI Cards Row (Exact Database Counts) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Annonces Actives (En Ligne)</span>
            <Building2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-slate-900 font-mono">{kpis.active}</div>
          <p className="text-[11px] text-emerald-600 font-bold mt-1">
            Sur un total de {kpis.totalAds} annonce{kpis.totalAds > 1 ? 's' : ''}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Valeur Catalogue Actif</span>
            <DollarSign className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-amber-700 font-mono">
            {formatFCFA(kpis.totalCatalogValue)}
          </div>
          <p className="text-[11px] text-slate-500 font-medium mt-1">
            {kpis.totalVente} en vente • {kpis.totalLocation} en location
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Recettes Nettes Encaissées</span>
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-emerald-700 font-mono">
            {formatFCFA(kpis.totalRevenue)}
          </div>
          <p className="text-[11px] text-slate-500 font-medium mt-1">
            {kpis.hasServerBi
              ? `Brut ${formatFCFA(kpis.grossRevenue)} · Remb. ${formatFCFA(kpis.refundedAmount)} · Remises ${formatFCFA(kpis.totalDiscounts)}`
              : kpis.hasPaymentsFeed
                ? 'Transactions validées (hors tests/Sandbox)'
                : 'Airtel Money & Moov Money'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Total Consultations</span>
            <Activity className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-black text-blue-700 font-mono">{kpis.totalViews}</div>
          <p className="text-[11px] text-blue-600 font-bold mt-1">
            Vues cumulées réelles
          </p>
        </div>
      </div>

      {/* Main Charts Grid : Provinces & 8 Catégories */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Chart 1: Volume d'annonces réelles par Province (9 Provinces) */}
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="mb-2">
            <h3 className="font-extrabold text-sm sm:text-base text-slate-900 tracking-tight flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600" />
              <span>Volume d'Annonces par Province (9 Provinces)</span>
            </h3>
            <p className="text-xs text-slate-500">
              Répartition territoriale réelle sur l'ensemble du Gabon
            </p>
          </div>

          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={provinceChartData} margin={{ top: 10, right: 10, left: -15, bottom: 25 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis
                  dataKey="name"
                  interval={0}
                  tick={({ x, y, payload }) => (
                    <g transform={`translate(${x},${y})`}>
                      <text x={0} y={0} dy={12} textAnchor="end" fill="#64748b" fontSize={10} transform="rotate(-30)">
                        {payload.value}
                      </text>
                    </g>
                  )}
                />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                <Tooltip
                  formatter={(val: number | undefined) => [
                    `${val || 0} annonce(s)`,
                    'Volume',
                  ]}
                  contentStyle={{ borderRadius: '12px', fontSize: '12px' }}
                />
                <Bar dataKey="annonces" name="Annonces" radius={[4, 4, 0, 0]}>
                  {provinceChartData.map((_, index) => (
                    <Cell key={`prov-cell-${index}`} fill={index % 2 === 0 ? '#059669' : '#0284c7'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Répartition complète par Catégorie (9 Catégories officielles) */}
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="mb-2">
            <h3 className="font-extrabold text-sm sm:text-base text-slate-900 tracking-tight flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span>Répartition par Catégorie (9 Catégories Officielles)</span>
            </h3>
            <p className="text-xs text-slate-500">
              Distribution de l'offre entre les 9 pôles thématiques de BIZBOOSTER
            </p>
          </div>

          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryChartData} layout="vertical" margin={{ top: 5, right: 20, left: 35, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                <XAxis type="number" tick={{ fontSize: 10, fill: '#64748b' }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: '#334155' }} width={95} />
                <Tooltip
                  formatter={(val: number | undefined) => [
                    `${val || 0} annonce(s)`,
                    'Total',
                  ]}
                  contentStyle={{ borderRadius: '12px', fontSize: '12px' }}
                />
                <Bar dataKey="count" name="Annonces" radius={[0, 4, 4, 0]}>
                  {categoryChartData.map((entry, index) => (
                    <Cell key={`cat-cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Second Row: Transaction Types & Prix Moyens Réels par Ville */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Chart 3: Répartition exacte Vente vs Location */}
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="mb-2">
            <h3 className="font-extrabold text-sm sm:text-base text-slate-900 tracking-tight flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-500" />
              <span>Types de Transaction</span>
            </h3>
            <p className="text-xs text-slate-500">
              Vente vs Location vs Services
            </p>
          </div>

          <div className="h-60 sm:h-64 w-full flex items-center justify-center">
            {realAds.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={transactionChartData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={5}
                    dataKey="value"
                    label={({ value, percent }) =>
                      value > 0 ? `${value} (${((percent || 0) * 100).toFixed(0)}%)` : ''
                    }
                  >
                    {transactionChartData.map((entry, index) => (
                      <Cell key={`slice-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: number | undefined) => [
                      `${val || 0} annonce(s)`,
                      'Total exact',
                    ]}
                    contentStyle={{ borderRadius: '12px', fontSize: '12px' }}
                  />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-xs text-slate-400">Aucune annonce enregistrée</div>
            )}
          </div>
        </div>

        {/* Prix Moyens par Ville calculés sur les annonces réelles d'Immobilier */}
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-extrabold text-sm sm:text-base text-slate-900 tracking-tight">
                Moyenne des Loyers Mensuels & Prix de Vente par Ville (Immobilier Actif)
              </h3>
              <p className="text-xs text-slate-500">
                Calculée en temps réel d'après les annonces actives réelles de chaque ville (hors tarifs journaliers/horaires)
              </p>
            </div>
            <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
              Moyennes en FCFA
            </span>
          </div>

          <div className="h-60 sm:h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cityPriceTrends} margin={{ top: 10, right: 10, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="city" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  tickFormatter={(val) => (val >= 1000000 ? `${(val / 1000000).toFixed(1)}M` : `${Math.round(val / 1000)}k`)}
                />
                <Tooltip
                  formatter={(val: number | undefined) => [
                    formatFCFA(val || 0),
                    'Moyenne',
                  ]}
                  contentStyle={{ borderRadius: '12px', fontSize: '12px' }}
                />
                <Legend iconType="circle" wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="loyerMoyen" name="Loyer Moyen (Location)" fill="#059669" radius={[4, 4, 0, 0]} />
                <Bar dataKey="prixVenteMoyen" name="Prix Moyen (Vente)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Promotions & Coupons BI Summary (Q-09 / serveur) */}
      {biMetrics && (
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-extrabold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                <Tag className="w-4 h-4 text-amber-600" />
                <span>Synthèse Financière, Promotions & Coupons (Serveur)</span>
              </h3>
              <p className="text-xs text-slate-500">
                Agrégation complète hors plafond 150 paiements — {biMetrics.sandboxExcludedCount} test(s) Sandbox exclu(s).
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] font-bold">
              <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-full">
                Confirmés : {biMetrics.confirmedCount}
              </span>
              <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-full">
                À vérifier : {biMetrics.needsReviewCount}
              </span>
              <span className="bg-rose-50 text-rose-800 border border-rose-200 px-2.5 py-1 rounded-full">
                Remboursés : {biMetrics.refundedCount}
              </span>
              <span className="bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full">
                Échoués : {biMetrics.failedCount} · Attente : {biMetrics.pendingCount}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="text-slate-500 font-bold block">Promotions actives</span>
              <span className="text-lg font-black text-slate-900">{biMetrics.promotions.activePromos} / {biMetrics.promotions.totalPromos}</span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="text-slate-500 font-bold block">Coupons actifs</span>
              <span className="text-lg font-black text-slate-900">{biMetrics.promotions.activeCoupons} / {biMetrics.promotions.totalCoupons}</span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="text-slate-500 font-bold block">Expirés</span>
              <span className="text-lg font-black text-amber-700">{biMetrics.promotions.expiredPromos}</span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="text-slate-500 font-bold block">Coupons inutilisés</span>
              <span className="text-lg font-black text-slate-700">{biMetrics.promotions.unusedCoupons}</span>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
              <span className="text-amber-800 font-bold block">Remises accordées</span>
              <span className="text-base font-black text-amber-900">{formatFCFA(biMetrics.totalDiscountsFcfa)}</span>
            </div>
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
              <span className="text-rose-800 font-bold block">Remboursements</span>
              <span className="text-base font-black text-rose-900">{formatFCFA(biMetrics.refundedAmountFcfa)}</span>
            </div>
          </div>

          {biMetrics.promotions.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-black">
                  <tr>
                    <th className="px-3 py-2">Offre / Code</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Utilisations</th>
                    <th className="px-3 py-2">Remises accordées</th>
                    <th className="px-3 py-2">CA associé</th>
                    <th className="px-3 py-2">Rembours.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {biMetrics.promotions.items.slice(0, 10).map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-bold text-slate-900">
                        {item.name} {item.code ? <code className="ml-1 font-mono bg-slate-100 px-1.5 py-0.5 rounded">{item.code}</code> : null}
                      </td>
                      <td className="px-3 py-2">{item.kind === 'COUPON' ? 'Coupon' : 'Promo auto'}</td>
                      <td className="px-3 py-2 font-mono">{item.uses}</td>
                      <td className="px-3 py-2 font-mono text-amber-700">{formatFCFA(item.discountFcfa)}</td>
                      <td className="px-3 py-2 font-mono text-emerald-700">{formatFCFA(item.revenueFcfa)}</td>
                      <td className="px-3 py-2 font-mono text-rose-700">{item.refunds}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
