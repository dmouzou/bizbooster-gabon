import React, { useMemo, useState } from 'react';
import {
  Activity,
  Search,
  Filter,
  Download,
  ChevronDown,
  ChevronRight,
  Shield,
  Globe,
  AlertTriangle,
  Info,
  ShieldAlert,
  User,
  Calendar,
  FileJson,
  Lock,
  RotateCcw,
} from 'lucide-react';
import { ActivityCategory, ActivityJournalEntry, ActivitySeverity, ActivitySource } from '../types';

interface ActivityJournalPanelProps {
  entries: ActivityJournalEntry[];
  isSuper: boolean;
}

const CATEGORY_LABELS: Record<ActivityCategory, string> = {
  MODERATION: 'Modération',
  ADS: 'Annonces',
  ACCOUNTS: 'Comptes',
  KYC: 'Identité KYC',
  REPORTS: 'Signalements',
  PAYMENTS: 'Paiements',
  PROMOTIONS: 'Promotions & Coupons',
  SECURITY: 'Sécurité & Auth',
  SYSTEM: 'Système & Config',
};

const CATEGORY_BADGE_CLASS: Record<ActivityCategory, string> = {
  MODERATION: 'bg-amber-100 text-amber-900 border-amber-200',
  ADS: 'bg-emerald-100 text-emerald-900 border-emerald-200',
  ACCOUNTS: 'bg-indigo-100 text-indigo-900 border-indigo-200',
  KYC: 'bg-blue-100 text-blue-900 border-blue-200',
  REPORTS: 'bg-rose-100 text-rose-900 border-rose-200',
  PAYMENTS: 'bg-teal-100 text-teal-900 border-teal-200',
  PROMOTIONS: 'bg-purple-100 text-purple-900 border-purple-200',
  SECURITY: 'bg-red-100 text-red-900 border-red-200',
  SYSTEM: 'bg-slate-200 text-slate-800 border-slate-300',
};

function resolveEntryTimestampMs(entry: ActivityJournalEntry): number {
  if (entry.timestamp && typeof entry.timestamp.toMillis === 'function') {
    return entry.timestamp.toMillis();
  }
  if (entry.timestamp && typeof entry.timestamp.seconds === 'number') {
    return entry.timestamp.seconds * 1000;
  }
  if (typeof entry.timestamp === 'string' || typeof entry.timestamp === 'number') {
    const ms = new Date(entry.timestamp).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  if (entry.createdAt) {
    const ms = Date.parse(entry.createdAt);
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
  return `"${s.replace(/"/g, '""')}"`;
}

export const ActivityJournalPanel: React.FC<ActivityJournalPanelProps> = ({ entries, isSuper }) => {
  const [sourceFilter, setSourceFilter] = useState<'ALL' | ActivitySource>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ActivityCategory>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | ActivitySeverity>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [visibleLimit, setVisibleLimit] = useState(50);

  const visibleEntries = useMemo(() => {
    return entries.filter((e) => (isSuper ? true : !e.sensitive));
  }, [entries, isSuper]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return visibleEntries.filter((entry) => {
      if (sourceFilter !== 'ALL' && entry.source !== sourceFilter) return false;
      if (categoryFilter !== 'ALL' && entry.category !== categoryFilter) return false;
      if (severityFilter !== 'ALL' && entry.severity !== severityFilter) return false;

      const ts = resolveEntryTimestampMs(entry);
      if (fromMs !== null && ts > 0 && ts < fromMs) return false;
      if (toMs !== null && ts > 0 && ts > toMs) return false;

      if (q) {
        const haystack = [
          entry.action,
          entry.summary,
          entry.actorName,
          entry.actorId,
          entry.actorEmail,
          entry.actorPhone,
          entry.targetLabel,
          entry.targetId,
          entry.reason,
          entry.metadata ? JSON.stringify(entry.metadata) : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [visibleEntries, sourceFilter, categoryFilter, severityFilter, searchQuery, dateFrom, dateTo]);

  const stats = useMemo(() => {
    let adminCount = 0;
    let siteCount = 0;
    let criticalCount = 0;
    let warningCount = 0;
    for (const e of visibleEntries) {
      if (e.source === 'ADMIN_PANEL') adminCount++;
      else siteCount++;
      if (e.severity === 'CRITICAL') criticalCount++;
      else if (e.severity === 'WARNING') warningCount++;
    }
    return {
      total: visibleEntries.length,
      adminCount,
      siteCount,
      criticalCount,
      warningCount,
    };
  }, [visibleEntries]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleResetFilters = () => {
    setSourceFilter('ALL');
    setCategoryFilter('ALL');
    setSeverityFilter('ALL');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
  };

  const handleExportCsv = () => {
    const headers = [
      'Date',
      'Source',
      'Catégorie',
      'Sévérité',
      'Sensible',
      'Action',
      'Résumé',
      'Acteur ID',
      'Acteur Nom',
      'Acteur Rôle',
      'Cible Type',
      'Cible ID',
      'Cible Libellé',
      'Motif',
      'Métadonnées',
    ];
    const rows = filteredEntries.map((e) => {
      const ts = resolveEntryTimestampMs(e);
      return [
        escapeCsvCell(ts ? new Date(ts).toISOString() : e.createdAt || ''),
        escapeCsvCell(e.source),
        escapeCsvCell(e.category),
        escapeCsvCell(e.severity),
        escapeCsvCell(Boolean(e.sensitive)),
        escapeCsvCell(e.action),
        escapeCsvCell(e.summary),
        escapeCsvCell(e.actorId),
        escapeCsvCell(e.actorName),
        escapeCsvCell(e.actorRole),
        escapeCsvCell(e.targetType),
        escapeCsvCell(e.targetId),
        escapeCsvCell(e.targetLabel),
        escapeCsvCell(e.reason),
        escapeCsvCell(e.metadata || {}),
      ].join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bizbooster-journal-activite-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const payload = filteredEntries.map((e) => {
      const ts = resolveEntryTimestampMs(e);
      return {
        ...e,
        timestampIso: ts ? new Date(ts).toISOString() : e.createdAt || null,
      };
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bizbooster-journal-activite-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header & Exports */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-2xl bg-slate-900 text-amber-400 shrink-0">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-black text-lg text-slate-900">
                  Journal d&apos;Activité Holistique (Admin & Site)
                </h3>
                <span
                  className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${
                    isSuper
                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                      : 'bg-slate-100 text-slate-700 border border-slate-200'
                  }`}
                >
                  {isSuper ? <Lock className="w-3 h-3" /> : <Shield className="w-3 h-3" />}
                  <span>
                    {isSuper ? 'Accès Complet Super Admin' : 'Vue Modérateur (Hors logs sensibles)'}
                  </span>
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Audit unifié et immuable des actions d&apos;administration et des événements majeurs du portail public.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredEntries.length === 0}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV ({filteredEntries.length})</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              disabled={filteredEntries.length === 0}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
            <span className="text-[11px] font-bold text-slate-500 block">Événements suivis</span>
            <span className="text-xl font-black text-slate-900">{stats.total}</span>
          </div>
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3">
            <span className="text-[11px] font-bold text-indigo-700 block">Actions Admin Panel</span>
            <span className="text-xl font-black text-indigo-950">{stats.adminCount}</span>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3">
            <span className="text-[11px] font-bold text-emerald-700 block">Activités Site Public</span>
            <span className="text-xl font-black text-emerald-950">{stats.siteCount}</span>
          </div>
          <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-3">
            <span className="text-[11px] font-bold text-rose-700 block">Alertes / Critiques</span>
            <span className="text-xl font-black text-rose-900">
              {stats.criticalCount}{' '}
              <span className="text-xs font-bold text-amber-700">({stats.warningCount} avert.)</span>
            </span>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher acteur, cible, action, ID, motif..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as any)}
              className="text-xs font-bold bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-800 cursor-pointer"
            >
              <option value="ALL">Toutes sources (Admin + Site)</option>
              <option value="ADMIN_PANEL">Panneau Admin uniquement</option>
              <option value="SITE">Site Public uniquement</option>
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as any)}
              className="text-xs font-bold bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-800 cursor-pointer"
            >
              <option value="ALL">Toutes catégories</option>
              {(Object.keys(CATEGORY_LABELS) as ActivityCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>

            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as any)}
              className="text-xs font-bold bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-800 cursor-pointer"
            >
              <option value="ALL">Toutes sévérités</option>
              <option value="INFO">Info</option>
              <option value="WARNING">Avertissement</option>
              <option value="CRITICAL">Critique</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-600 inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>Période :</span>
              </span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs"
              />
            </div>

            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Réinitialiser</span>
            </button>
          </div>
        </div>
      </div>

      {/* Activity Timeline Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {filteredEntries.length === 0 ? (
          <div className="p-12 text-center">
            <Filter className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-700">Aucune activité correspondante</p>
            <p className="text-xs text-slate-500 mt-1">
              Ajustez vos filtres ou attendez les prochains événements en temps réel.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEntries.slice(0, visibleLimit).map((entry) => {
              const isExpanded = expandedIds.has(entry.id);
              const ts = resolveEntryTimestampMs(entry);
              const dateLabel = ts ? new Date(ts).toLocaleString('fr-FR') : entry.createdAt || 'Date inconnue';

              return (
                <div key={entry.id} className="hover:bg-slate-50/80 transition-colors">
                  <button
                    type="button"
                    onClick={() => toggleExpand(entry.id)}
                    className="w-full text-left px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 cursor-pointer"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className="mt-0.5 text-slate-400 shrink-0">
                        {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </span>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {/* Severity icon */}
                          {entry.severity === 'CRITICAL' ? (
                            <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          ) : entry.severity === 'WARNING' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          ) : (
                            <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          )}

                          {/* Source badge */}
                          <span
                            className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                              entry.source === 'ADMIN_PANEL'
                                ? 'bg-slate-900 text-amber-300'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {entry.source === 'ADMIN_PANEL' ? <Shield className="w-2.5 h-2.5" /> : <Globe className="w-2.5 h-2.5" />}
                            <span>{entry.source === 'ADMIN_PANEL' ? 'Admin' : 'Site'}</span>
                          </span>

                          {/* Category badge */}
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                              CATEGORY_BADGE_CLASS[entry.category] || 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {CATEGORY_LABELS[entry.category] || entry.category}
                          </span>

                          {/* Action code */}
                          <code className="text-[10px] font-mono font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                            {entry.action}
                          </code>

                          {entry.sensitive && (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-red-100 text-red-800 border border-red-200 inline-flex items-center gap-0.5">
                              <Lock className="w-2.5 h-2.5" />
                              Sensible
                            </span>
                          )}
                        </div>

                        <p className="text-xs font-bold text-slate-900 leading-snug">
                          {entry.summary}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          {(entry.actorName || entry.actorId) && (
                            <span className="inline-flex items-center gap-1">
                              <User className="w-3 h-3" />
                              <span>
                                <strong>Acteur :</strong> {entry.actorName || entry.actorId}
                                {entry.actorRole ? ` (${entry.actorRole})` : ''}
                              </span>
                            </span>
                          )}
                          {(entry.targetLabel || entry.targetId) && (
                            <span>
                              <strong>Cible :</strong> {entry.targetLabel || entry.targetId}
                            </span>
                          )}
                          {entry.reason && (
                            <span className="italic text-slate-600">
                              <strong>Motif :</strong> {entry.reason}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <span className="text-[11px] font-mono text-slate-400 shrink-0 pl-7 lg:pl-0">
                      {dateLabel}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="px-12 pb-4 pt-1 bg-slate-50/90 border-t border-slate-100 text-xs space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                        <div className="bg-white border border-slate-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">ID Journal</span>
                          <span className="font-mono text-[11px] text-slate-800 break-all">{entry.id}</span>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Acteur complet</span>
                          <span className="text-[11px] text-slate-800 block font-semibold">
                            {entry.actorName || 'Système'} {entry.actorRole ? `(${entry.actorRole})` : ''}
                          </span>
                          {entry.actorId && (
                            <span className="font-mono text-[10px] text-slate-500 break-all block">
                              UID: {entry.actorId}
                            </span>
                          )}
                          {isSuper && entry.actorEmail && (
                            <span className="text-[10px] text-slate-500 block">{entry.actorEmail}</span>
                          )}
                        </div>
                        <div className="bg-white border border-slate-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Cible</span>
                          <span className="text-[11px] text-slate-800 block font-semibold">
                            {entry.targetType || 'N/A'} — {entry.targetLabel || 'N/A'}
                          </span>
                          {entry.targetId && (
                            <span className="font-mono text-[10px] text-slate-500 break-all block">
                              ID: {entry.targetId}
                            </span>
                          )}
                        </div>
                        <div className="bg-white border border-slate-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Horodatage</span>
                          <span className="font-mono text-[11px] text-slate-800 block">{dateLabel}</span>
                          {entry.reason && (
                            <span className="text-[10px] text-rose-700 block mt-0.5">Motif: {entry.reason}</span>
                          )}
                        </div>
                      </div>

                      {entry.metadata && Object.keys(entry.metadata).length > 0 && (
                        <div className="bg-slate-900 text-emerald-300 rounded-xl p-3 overflow-x-auto">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                            Détails structurés (Avant / Après & Métadonnées)
                          </span>
                          <pre className="text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words">
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {filteredEntries.length > visibleLimit && (
          <div className="p-4 text-center border-t border-slate-100 bg-slate-50">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + 50)}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              Afficher 50 entrées supplémentaires ({visibleLimit} / {filteredEntries.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
