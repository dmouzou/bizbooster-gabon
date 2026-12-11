import React from 'react';
import { Loader2 } from 'lucide-react';
import { useGlobalLoading } from '../../utils/loadingManager';

/**
 * Barre de progression globale discrète + pastille d'état affichées dès qu'une tâche asynchrone est en cours.
 */
export const GlobalLoadingBar: React.FC = () => {
  const { isLoading, label } = useGlobalLoading();

  if (!isLoading) return null;

  return (
    <>
      <div
        role="progressbar"
        aria-valuetext={label || 'Chargement en cours...'}
        aria-busy="true"
        className="fixed top-0 left-0 right-0 z-[100] h-1 bg-emerald-100/80 overflow-hidden pointer-events-none"
      >
        <div className="h-full w-1/3 bg-gradient-to-r from-emerald-500 via-amber-400 to-emerald-600 animate-loading-bar rounded-full" />
      </div>

      <div
        aria-live="polite"
        className="fixed bottom-20 lg:bottom-5 left-4 z-[95] bg-slate-900/95 text-white text-xs font-bold px-3.5 py-2 rounded-full shadow-xl border border-emerald-500/40 flex items-center gap-2 pointer-events-none animate-in fade-in duration-150"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
        <span>{label || 'Traitement en cours...'}</span>
      </div>
    </>
  );
};

export const ModalLoadingOverlay: React.FC<{ label?: string }> = ({
  label = 'Chargement...',
}) => (
  <div className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4">
    <div className="bg-white rounded-2xl px-5 py-4 shadow-2xl border border-slate-200 flex items-center gap-3 text-xs font-extrabold text-slate-800">
      <Loader2 className="w-5 h-5 animate-spin text-emerald-600 shrink-0" />
      <span>{label}</span>
    </div>
  </div>
);
