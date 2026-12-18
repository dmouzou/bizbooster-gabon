import React, { useEffect } from 'react';
import { Clock, Sparkles } from 'lucide-react';
import { BizboosterLogo } from './BizboosterLogo';

/**
 * Page affichée sur le site public lorsque le mode « Bientôt en ligne »
 * est activé depuis le panneau Super Admin.
 */
export const ComingSoonPage: React.FC = () => {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'BIZBOOSTER Gabon — Bientôt en ligne';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  const currentYear = new Date().getFullYear();

  return (
    <main className="min-h-dvh w-full bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 text-white flex flex-col items-center justify-center px-4 py-10 relative overflow-hidden select-none">
      {/* Halos décoratifs aux couleurs du Gabon */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 -left-24 w-96 h-96 rounded-full bg-emerald-500/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -right-24 w-96 h-96 rounded-full bg-amber-400/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[32rem] h-[32rem] rounded-full bg-blue-600/10 blur-3xl"
      />

      <section className="relative z-10 w-full max-w-xl bg-slate-900/75 backdrop-blur-xl border border-white/10 rounded-3xl p-7 sm:p-11 shadow-2xl text-center space-y-7">
        {/* Badge statut */}
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-extrabold tracking-wide uppercase">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>Ouverture prochaine</span>
        </div>

        {/* Logo officiel BIZBOOSTER + tagline BUY · SELL · GROW */}
        <div className="flex justify-center pt-1">
          <BizboosterLogo variant="stacked" iconSize={64} theme="dark" showTagline />
        </div>

        {/* Message principal */}
        <div className="space-y-3">
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white leading-tight">
            Notre plateforme arrive bientôt en ligne
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-md mx-auto">
            Nous finalisons actuellement les derniers préparatifs de{' '}
            <span className="font-bold text-white">BIZBOOSTER Gabon</span>. L’accès au
            public sera ouvert très prochainement.
          </p>
        </div>

        {/* Indicateur d'état */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3 text-xs text-slate-300">
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-950/70 border border-slate-800">
            <Clock className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="font-semibold">Mise en ligne imminente</span>
          </div>
        </div>

        {/* Pied de carte */}
        <div className="pt-4 border-t border-white/10 text-[11px] text-slate-400 font-medium">
          © {currentYear} BIZBOOSTER Gabon — Tous droits réservés
        </div>
      </section>
    </main>
  );
};

export default ComingSoonPage;
