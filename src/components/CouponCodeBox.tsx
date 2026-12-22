import React, { useState } from 'react';
import { Tag, CheckCircle2, X, Loader2, AlertCircle } from 'lucide-react';
import { AppliedPromoSummary } from '../services/payment';
import { formatFCFA } from '../utils/formatters';

interface CouponCodeBoxProps {
  appliedCode: string;
  onApplyCode: (code: string) => void;
  onClearCode: () => void;
  appliedPromo?: AppliedPromoSummary | null;
  loading?: boolean;
  error?: string | null;
  dark?: boolean;
}

export const CouponCodeBox: React.FC<CouponCodeBoxProps> = ({
  appliedCode,
  onApplyCode,
  onClearCode,
  appliedPromo,
  loading = false,
  error = null,
  dark = false,
}) => {
  const [draftCode, setDraftCode] = useState(appliedCode);

  React.useEffect(() => {
    setDraftCode(appliedCode);
  }, [appliedCode]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = draftCode.trim().toUpperCase();
    if (!cleaned) return;
    onApplyCode(cleaned);
  };

  const handleRemove = () => {
    setDraftCode('');
    onClearCode();
  };

  return (
    <div
      className={`rounded-2xl p-3.5 border space-y-2.5 ${
        dark
          ? 'bg-slate-900/80 border-slate-700 text-white'
          : 'bg-slate-50 border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${
            dark ? 'text-slate-200' : 'text-slate-700'
          }`}
        >
          <Tag className="w-3.5 h-3.5 text-amber-500" />
          <span>Code promo / Coupon</span>
        </span>
        {appliedCode && (
          <button
            type="button"
            onClick={handleRemove}
            className="text-[11px] font-bold text-red-500 hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Retirer</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={draftCode}
          onChange={(e) => setDraftCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="Saisissez votre code"
          maxLength={40}
          className={`flex-1 rounded-xl px-3 py-2 text-xs font-mono font-bold uppercase border focus:ring-2 focus:ring-emerald-500 focus:outline-hidden min-h-[40px] ${
            dark
              ? 'bg-slate-950 border-slate-700 text-white placeholder:text-slate-500'
              : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
          }`}
        />
        <button
          type="button"
          disabled={loading || !draftCode.trim()}
          onClick={() => handleSubmit()}
          className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-extrabold transition-colors cursor-pointer min-h-[40px] inline-flex items-center gap-1.5 shrink-0"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          <span>Appliquer</span>
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-1.5 text-[11px] font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl px-2.5 py-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {!error && appliedPromo && appliedPromo.discountFcfa > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">
                {appliedPromo.kind === 'COUPON' && appliedPromo.code
                  ? `Coupon ${appliedPromo.code}`
                  : appliedPromo.name}
              </span>
            </div>
            <span className="font-black text-emerald-700 shrink-0">
              -{formatFCFA(appliedPromo.discountFcfa)}
            </span>
          </div>
          {appliedPromo.overrideNotice && (
            <div className="text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-2 leading-snug">
              {appliedPromo.overrideNotice}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
