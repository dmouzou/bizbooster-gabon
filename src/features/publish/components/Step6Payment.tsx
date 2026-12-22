import React, { useState } from 'react';
import {
  ShieldCheck,
  CreditCard,
  CheckCircle2,
  Lock,
  Sparkles,
  Camera,
  Video,
  Clock,
  Tag,
  Loader2,
} from 'lucide-react';
import { MobilePaymentSimulator } from '../../../components/MobilePaymentSimulator';
import { PaymentOperator } from '../../../types';
import { formatFCFA } from '../../../utils/formatters';
import { AppliedPromoSummary, initiatePayment } from '../../../services/payment';

interface Step6PaymentProps {
  isExempt: boolean;
  totalBillCalculated: number;
  itemDescription: string;
  preGeneratedAdId: string;
  durationDays: number;
  photoCount: number;
  hasVideo: boolean;
  isBoostFeatured: boolean;
  requiresSubscription: boolean;
  selectedTierToBuy: 'PRO' | 'ELITE' | 'BUSINESS';
  couponCode?: string;
  appliedPromo?: AppliedPromoSummary | null;
  onPaymentSuccess: (paymentInfo: {
    operator: PaymentOperator;
    contactPhone: string;
    transactionRef: string;
    amount?: number;
  }) => void;
  onCancel: () => void;
  onPaymentPendingChange: (isPending: boolean) => void;
  initialPhone?: string;
  isSubmitting: boolean;
}

export const Step6Payment: React.FC<Step6PaymentProps> = ({
  isExempt,
  totalBillCalculated,
  itemDescription,
  preGeneratedAdId,
  durationDays,
  photoCount,
  hasVideo,
  isBoostFeatured,
  requiresSubscription,
  selectedTierToBuy,
  couponCode,
  appliedPromo,
  onPaymentSuccess,
  onCancel,
  onPaymentPendingChange,
  initialPhone,
  isSubmitting,
}) => {
  const [settlingZeroOrder, setSettlingZeroOrder] = useState(false);
  const [zeroError, setZeroError] = useState<string | null>(null);

  // Cas 1: Exonération VIP ou Montant nul (Gratuit / Coupon 100%)
  if (isExempt || totalBillCalculated === 0) {
    const handleValidateZero = async () => {
      // PUB-05 : Passer par initiatePayment (flux serveur 0 FCFA) si promo OU boost demandé
      // afin que le boost gratuit soit réellement décompté et attaché à l'annonce via resolveAdPayment.
      if (isBoostFeatured || (!isExempt && appliedPromo)) {
        setSettlingZeroOrder(true);
        setZeroError(null);
        try {
          const res = await initiatePayment({
            productId: 'AD_PUBLISH',
            metadata: {
              adId: preGeneratedAdId,
              durationDays,
              photoCount,
              hasVideo,
              withBoost: isBoostFeatured,
              requiresSubscription,
              selectedTierToBuy,
              ...(couponCode ? { couponCode } : {}),
            },
            phoneNumber: initialPhone || '+24174000000',
            operator: 'AIRTEL_MONEY',
          });
          onPaymentSuccess({
            operator: 'AIRTEL_MONEY',
            contactPhone: initialPhone || '+24100000000',
            transactionRef: res.reference,
            amount: 0,
          });
        } catch (err: any) {
          setZeroError(err?.message || 'Impossible de valider la réduction pour le moment.');
        } finally {
          setSettlingZeroOrder(false);
        }
        return;
      }

      onPaymentSuccess({
        operator: 'AIRTEL_MONEY',
        contactPhone: initialPhone || '+24100000000',
        transactionRef: `BZB-EXEMPT-${Date.now()}`,
        amount: 0,
      });
    };

    return (
      <div className="space-y-5 py-4 animate-in fade-in text-center">
        <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto border-2 border-emerald-300 shadow-md">
          <ShieldCheck className="w-8 h-8" />
        </div>

        <div>
          <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-emerald-300">
            {isExempt
              ? 'Partenaire VIP Exonéré'
              : appliedPromo
              ? `Offre appliquée : ${appliedPromo.code || appliedPromo.name}`
              : 'Publication Gratuite'}
          </span>
          <h3 className="text-lg font-black text-slate-900 mt-2">
            Validation immédiate de votre publication
          </h3>
          <p className="text-xs text-slate-600 max-w-sm mx-auto mt-1 leading-relaxed">
            {isExempt
              ? "Votre compte dispose d'une exemption intégrale sur les frais de publication et les options de mise en avant."
              : appliedPromo
              ? "Votre remise couvre 100 % du montant de cette commande. Aucun paiement mobile n'est requis."
              : "Cette publication est gratuite. Aucun paiement mobile n'est requis."}
          </p>
        </div>

        {zeroError && (
          <div className="max-w-xs mx-auto bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl p-2.5">
            {zeroError}
          </div>
        )}

        <div className="pt-2">
          <button
            type="button"
            disabled={isSubmitting || settlingZeroOrder}
            onClick={handleValidateZero}
            className="w-full max-w-xs mx-auto flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-black text-sm px-6 py-3.5 rounded-xl shadow-md transition-all cursor-pointer min-h-[48px] disabled:opacity-40"
          >
            {settlingZeroOrder ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>Valider et transmettre à la modération</span>
          </button>
        </div>
      </div>
    );
  }

  // Cas 2: Paiement unifié (Airtel Money / Moov Money / Carte Visa & Mastercard)
  return (
    <div className="space-y-4 animate-in fade-in">
      {/* Récapitulatif de la commande intégré pleine largeur */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full">
              <CreditCard className="w-3 h-3" />
              Étape finale • Règlement
            </span>
            {requiresSubscription && (
              <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-900 text-[10px] font-black uppercase px-2 py-0.5 rounded-full">
                <Sparkles className="w-3 h-3" />
                Forfait {selectedTierToBuy}
              </span>
            )}
          </div>
          <p className="text-xs font-extrabold text-slate-900 truncate">
            {itemDescription}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1 bg-white border border-slate-200 px-2 py-0.5 rounded-lg font-semibold">
              <Clock className="w-3 h-3 text-slate-400" />
              {durationDays} jours
            </span>
            <span className="inline-flex items-center gap-1 bg-white border border-slate-200 px-2 py-0.5 rounded-lg font-semibold">
              <Camera className="w-3 h-3 text-slate-400" />
              {photoCount} photo{photoCount > 1 ? 's' : ''}
            </span>
            {hasVideo && (
              <span className="inline-flex items-center gap-1 bg-white border border-slate-200 px-2 py-0.5 rounded-lg font-semibold">
                <Video className="w-3 h-3 text-slate-400" />
                Vidéo incluse
              </span>
            )}
            {isBoostFeatured && (
              <span className="inline-flex items-center gap-1 bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5 rounded-lg font-bold">
                <Sparkles className="w-3 h-3 text-amber-600" />
                Boost en tête de liste
              </span>
            )}
            {appliedPromo && appliedPromo.discountFcfa > 0 && (
              <span className="inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-0.5 rounded-lg font-bold">
                <Tag className="w-3 h-3 text-emerald-600" />
                {appliedPromo.code || appliedPromo.name} (-{formatFCFA(appliedPromo.discountFcfa)})
              </span>
            )}
          </div>
        </div>

        <div className="sm:text-right shrink-0 border-t sm:border-t-0 pt-2.5 sm:pt-0 border-slate-200">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Montant total
          </span>
          {appliedPromo && appliedPromo.discountFcfa > 0 && (
            <span className="block text-xs line-through text-slate-400 font-mono">
              {formatFCFA(appliedPromo.originalAmount)}
            </span>
          )}
          <span className="text-lg sm:text-xl font-black text-emerald-700">
            {formatFCFA(totalBillCalculated)}
          </span>
        </div>
      </div>

      {/* Conteneur de paiement pleine largeur sans double-bordure */}
      <MobilePaymentSimulator
        embedded
        productId="AD_PUBLISH"
        metadata={{
          adId: preGeneratedAdId,
          durationDays,
          photoCount,
          hasVideo,
          withBoost: isBoostFeatured,
          requiresSubscription,
          selectedTierToBuy,
          ...(couponCode ? { couponCode } : {}),
        }}
        amount={totalBillCalculated}
        itemDescription={itemDescription}
        onSuccess={onPaymentSuccess}
        onCancel={onCancel}
        onPaymentPendingChange={onPaymentPendingChange}
        initialPhone={initialPhone || ''}
      />

      {/* Note de sécurité multi-opérateurs */}
      <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500 px-2 text-center">
        <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>
          Paiement chiffré : Airtel Money, Moov Money (Push USSD) et Carte Visa / Mastercard (3D-Secure).
        </span>
      </div>
    </div>
  );
};

