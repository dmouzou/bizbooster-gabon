import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  Smartphone,
  CheckCircle,
  AlertCircle,
  Loader2,
  ArrowRight,
  RefreshCw,
  PhoneCall,
  Radio,
  Lock,
  Clock,
  ExternalLink,
  CreditCard,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { doc, onSnapshot, getDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { PaymentOperator } from '../types';
import { formatFCFA } from '../utils/formatters';
import {
  initiatePayment,
  pollPaymentStatus,
  getPaymentGatewayCapabilities,
  PaymentGatewayId,
  QuoteLine,
} from '../services/payment';
import { GABON_MOBILE_PREFIXES, detectOperator, normalizeGabonPhone } from '../utils/phone';
import { sanitizeHttpsUrl } from '../utils/privateDocs';

interface MobilePaymentSimulatorProps {
  amount?: number;
  itemDescription: string;
  productId: string;
  metadata?: Record<string, unknown>;
  onSuccess: (paymentInfo: {
    operator: PaymentOperator;
    contactPhone: string;
    transactionRef: string;
    amount?: number;
  }) => void;
  onCancel: () => void;
  initialPhone?: string;
  onPaymentPendingChange?: (isPending: boolean) => void;
  embedded?: boolean;
}

export type PaymentStep =
  | 'FORM'
  | 'SENDING'
  | 'WAITING'
  | 'SUCCESS'
  | 'FAILED'
  | 'EXPIRED'
  | 'NEEDS_REVIEW';

export const MobilePaymentSimulator: React.FC<MobilePaymentSimulatorProps> = ({
  amount: initialAmount = 0,
  itemDescription,
  productId,
  metadata,
  onSuccess,
  onCancel,
  initialPhone,
  onPaymentPendingChange,
  embedded = false,
}) => {
  const [activeGateway, setActiveGateway] = useState<PaymentGatewayId>('mypvit');
  const [enabledOperators, setEnabledOperators] = useState<{
    AIRTEL_MONEY: boolean;
    MOOV_MONEY: boolean;
    VISA_MASTERCARD: boolean;
  }>({
    AIRTEL_MONEY: true,
    MOOV_MONEY: true,
    VISA_MASTERCARD: false,
  });
  const [isGatewayLive, setIsGatewayLive] = useState<boolean>(true);
  const [operator, setOperator] = useState<PaymentOperator>('AIRTEL_MONEY');
  const [mobileNumber, setMobileNumber] = useState(() => (initialPhone || '').replace(/\D/g, '').slice(-8));
  const [phoneError, setPhoneError] = useState('');

  const [step, setStep] = useState<PaymentStep>('FORM');
  const [transactionRef, setTransactionRef] = useState('');
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [serverAmount, setServerAmount] = useState<number>(initialAmount);

  useEffect(() => {
    if (step === 'FORM') {
      setServerAmount(initialAmount);
    }
  }, [initialAmount, step]);
  const [quoteLines, setQuoteLines] = useState<QuoteLine[]>([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [failureReason, setFailureReason] = useState('');
  const [expiresAtIso, setExpiresAtIso] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(180);
  const [isCheckingManual, setIsCheckingManual] = useState(false);

  const airtelEnabled = enabledOperators.AIRTEL_MONEY;
  const moovEnabled = enabledOperators.MOOV_MONEY;
  const visaEnabled = activeGateway === 'mypvit' && enabledOperators.VISA_MASTERCARD;

  const getOperatorDisplayLabel = (op: PaymentOperator) => {
    if (op === 'AIRTEL_MONEY') return 'Airtel Money';
    if (op === 'MOOV_MONEY') return 'Moov Money';
    return 'Visa / Mastercard';
  };

  // Clé d'idempotence unique par tentative
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).substring(2)
  );

  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const unsubscribeSnapshotRef = useRef<(() => void) | null>(null);
  const transactionRefRef = useRef<string>('');
  const stepRef = useRef<PaymentStep>('FORM');
  const isSuccessTriggeredRef = useRef<boolean>(false);
  const mobileNumberRef = useRef(mobileNumber);
  const operatorRef = useRef(operator);
  const serverAmountRef = useRef(serverAmount);

  useEffect(() => {
    mobileNumberRef.current = mobileNumber;
  }, [mobileNumber]);

  useEffect(() => {
    operatorRef.current = operator;
  }, [operator]);

  useEffect(() => {
    serverAmountRef.current = serverAmount;
  }, [serverAmount]);

  useEffect(() => {
    transactionRefRef.current = transactionRef;
  }, [transactionRef]);

  useEffect(() => {
    stepRef.current = step;
    onPaymentPendingChange?.(step === 'WAITING' || step === 'SENDING');
  }, [step, onPaymentPendingChange]);

  // Nettoyage au démontage + chargement des capacités de passerelle
  useEffect(() => {
    let active = true;
    getPaymentGatewayCapabilities()
      .then((caps) => {
        if (!active || !caps) return;
        const gw = caps.defaultGateway === 'singpay' ? 'singpay' : 'mypvit';
        const ops = {
          AIRTEL_MONEY: caps.operators?.AIRTEL_MONEY !== false,
          MOOV_MONEY: caps.operators?.MOOV_MONEY !== false,
          VISA_MASTERCARD: gw === 'mypvit' && caps.operators?.VISA_MASTERCARD === true,
        };
        setActiveGateway(gw);
        setEnabledOperators(ops);
        setIsGatewayLive(caps.isLive !== false);
        if (!ops[operatorRef.current]) {
          if (ops.AIRTEL_MONEY) setOperator('AIRTEL_MONEY');
          else if (ops.MOOV_MONEY) setOperator('MOOV_MONEY');
          else if (ops.VISA_MASTERCARD) setOperator('VISA_MASTERCARD');
        }
      })
      .catch(() => {
        // Repli silencieux sur myPvit (Airtel & Moov actifs)
      });

    return () => {
      active = false;
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();
    };
  }, []);

  // Détection automatique de l'opérateur selon la saisie
  const handlePhoneChange = (val: string) => {
    setMobileNumber(val);
    setPhoneError('');

    const clean = normalizeGabonPhone(val);
    if (clean.length >= 2) {
      const detected = detectOperator(clean);
      if (detected === 'AIRTEL' && airtelEnabled) {
        setOperator('AIRTEL_MONEY');
      } else if (detected === 'MOOV' && moovEnabled) {
        setOperator('MOOV_MONEY');
      }
    }
  };

  const cleanDigits = (raw: string) => normalizeGabonPhone(raw);

  // Relecture du document au retour sur l'onglet (visibilitychange)
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'visible' && stepRef.current === 'WAITING' && transactionRefRef.current) {
        try {
          const res = await pollPaymentStatus({ reference: transactionRefRef.current });
          if (res.status === 'SUCCESS') {
            handleFinalSuccess(transactionRefRef.current, res.amount);
          } else if (res.status === 'NEEDS_REVIEW') {
            handleNeedsReview(res.message || 'Votre transaction est en cours de vérification manuelle par notre équipe.');
          } else if (res.status === 'FAILED') {
            handleFinalFailure(res.failureReason || res.message || 'Paiement échoué.');
          } else if (res.status === 'EXPIRED') {
            handleFinalExpired();
          }
        } catch (e) {
          console.warn('Relecture visibilité:', e);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const handleFinalSuccess = (ref: string, paidAmt?: number) => {
    if (isSuccessTriggeredRef.current) return;
    isSuccessTriggeredRef.current = true;

    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();

    setStep('SUCCESS');
    try {
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });
    } catch { }

    const digits = cleanDigits(mobileNumberRef.current);
    const finalOperator = operatorRef.current;
    const finalAmount = paidAmt ?? serverAmountRef.current;
    setTimeout(() => {
      onSuccess({
        operator: finalOperator,
        contactPhone: digits,
        transactionRef: ref,
        amount: finalAmount,
      });
    }, 1800);
  };

  const handleFinalFailure = (reason: string) => {
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();

    setStep('FAILED');
    setFailureReason(reason);
  };

  const handleNeedsReview = (reason: string) => {
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();

    setStep('NEEDS_REVIEW');
    setFailureReason(reason);
  };

  const handleFinalExpired = async () => {
    // P2 : Interroger le statut final avant d'afficher EXPIRED (le paiement a pu aboutir au dernier moment)
    if (transactionRefRef.current) {
      try {
        const res = await pollPaymentStatus({ reference: transactionRefRef.current });
        if (res.status === 'SUCCESS') {
          handleFinalSuccess(transactionRefRef.current, res.amount);
          return;
        }
      } catch (e) {
        console.warn('Vérification expiration:', e);
      }
    }

    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();

    setStep('EXPIRED');
    setFailureReason("Le délai de validation de 3 minutes est dépassé. Vous pouvez réessayer un nouveau paiement.");
  };

  // Démarrer le compte à rebours basé sur expiresAt
  const startCountdownFromExpiresAt = (expiresIso: string) => {
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);

    const targetTime = new Date(expiresIso).getTime();

    const updateTimer = () => {
      const now = Date.now();
      const remainingSeconds = Math.max(0, Math.round((targetTime - now) / 1000));
      setCountdown(remainingSeconds);

      if (remainingSeconds <= 0) {
        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        handleFinalExpired();
      }
    };

    updateTimer();
    countdownIntervalRef.current = setInterval(updateTimer, 1000);
  };

  // Déclencher le paiement
  const handleInitiatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGatewayLive) return;

    let digits = '';
    if (operator !== 'VISA_MASTERCARD') {
      digits = cleanDigits(mobileNumber);
      if (!digits || digits.length !== 8) {
        setPhoneError('Veuillez entrer un numéro de téléphone gabonais valide à 8 chiffres.');
        return;
      }

      if (operator === 'MOOV_MONEY') {
        if (!moovEnabled) {
          setPhoneError('Le paiement Moov Money est temporairement en standby. Veuillez utiliser Airtel Money.');
          return;
        }
        const isMoov = (GABON_MOBILE_PREFIXES.MOOV as readonly string[]).some((p) => digits.startsWith(p));
        if (!isMoov) {
          setPhoneError('Préfixe Moov Money requis : le numéro doit commencer par 60, 62, 65 ou 66.');
          return;
        }
      } else if (operator === 'AIRTEL_MONEY') {
        if (!airtelEnabled) {
          setPhoneError('Airtel Money n’est pas encore activé sur cette passerelle.');
          return;
        }
        const isMoov = (GABON_MOBILE_PREFIXES.MOOV as readonly string[]).some((p) => digits.startsWith(p));
        if (isMoov && !moovEnabled) {
          setPhoneError('Le paiement Moov Money est temporairement en standby. Veuillez saisir un numéro Airtel Money (74, 76 ou 77).');
          return;
        }
        const isAirtel = (GABON_MOBILE_PREFIXES.AIRTEL as readonly string[]).some((p) => digits.startsWith(p));
        if (!isAirtel) {
          setPhoneError('Préfixe Airtel Money requis : le numéro doit commencer par 74, 76 ou 77.');
          return;
        }
      }
    }

    setPhoneError('');
    setCheckoutUrl(null);
    setStep('SENDING');
    setStatusMessage(
      operator === 'VISA_MASTERCARD'
        ? 'Génération du lien sécurisé Visa / Mastercard...'
        : 'Connexion au service de paiement...'
    );

    try {
      const initResult = await initiatePayment({
        productId,
        metadata,
        phoneNumber: digits || undefined,
        operator,
        idempotencyKey: idempotencyKeyRef.current,
      });
      if (initResult.gateway === 'singpay' || initResult.gateway === 'mypvit') {
        setActiveGateway(initResult.gateway);
      }

      const canonicalRef = initResult.reference;
      setTransactionRef(canonicalRef);
      setServerAmount(initResult.amount);
      if (initResult.lines) setQuoteLines(initResult.lines);

      if (initResult.status === 'SUCCESS') {
        handleFinalSuccess(canonicalRef, initResult.amount);
        return;
      }

      if (initResult.expiresAt) {
        setExpiresAtIso(initResult.expiresAt);
        startCountdownFromExpiresAt(initResult.expiresAt);
      }

      let popupBlocked = false;
      const safeCheckoutUrl = initResult.checkoutUrl
        ? sanitizeHttpsUrl(initResult.checkoutUrl)
        : null;
      if (safeCheckoutUrl) {
        setCheckoutUrl(safeCheckoutUrl);
        try {
          const opened = window.open(safeCheckoutUrl, '_blank', 'noopener,noreferrer');
          if (!opened) popupBlocked = true;
        } catch {
          popupBlocked = true;
        }
      }

      const operatorLabel = getOperatorDisplayLabel(operator);
      setStep('WAITING');
      setStatusMessage(
        operator === 'VISA_MASTERCARD'
          ? popupBlocked
            ? "Votre navigateur a bloqué l'ouverture automatique. Appuyez sur « Ouvrir la page de paiement carte » ci-dessous."
            : 'Page de paiement Visa / Mastercard générée. Finalisez le règlement dans l’onglet sécurisé.'
          : `Demande USSD Push transmise sur votre mobile ${operatorLabel}.`
      );

      // Écoute onSnapshot en temps réel sur payments/{canonicalRef}
      if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();

      const payDocRef = doc(db, 'payments', canonicalRef);
      unsubscribeSnapshotRef.current = onSnapshot(payDocRef, (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();

        if (data.amount !== undefined) setServerAmount(data.amount);
        if (data.lines) setQuoteLines(data.lines);

        if (data.status === 'SUCCESS') {
          handleFinalSuccess(canonicalRef, data.amount);
        } else if (data.status === 'NEEDS_REVIEW') {
          handleNeedsReview(
            data.errorReason ||
              'Votre paiement nécessite une vérification rapide par notre équipe support. Ne payez pas une seconde fois.'
          );
        } else if (data.status === 'FAILED') {
          handleFinalFailure(data.errorReason || data.failureReason || 'Paiement non validé ou rejeté sur le téléphone mobile.');
        } else if (data.status === 'EXPIRED') {
          handleFinalExpired();
        }
      }, (err) => {
        console.warn('Erreur écoute payment snapshot:', err);
      });

    } catch (err: any) {
      console.error('Payment initiation error:', err);
      setStep('FAILED');
      const raw = String(err?.message || '');
      const msg =
        err?.code === 'functions/resource-exhausted' || err?.code === 'functions/failed-precondition' || err?.code === 'functions/invalid-argument' || err?.code === 'functions/unavailable'
          ? raw
          : "Impossible d'initialiser le paiement mobile pour le moment. Veuillez réessayer.";
      setFailureReason(msg);
    }
  };

  // Bouton "Vérifier maintenant" en secours
  const handleCheckNow = async () => {
    if (!transactionRef || isCheckingManual) return;
    setIsCheckingManual(true);
    try {
      const res = await pollPaymentStatus({ reference: transactionRef });
      if (res.status === 'SUCCESS') {
        handleFinalSuccess(transactionRef, res.amount);
      } else if (res.status === 'NEEDS_REVIEW') {
        handleNeedsReview(
          res.message ||
            'Votre paiement est en cours de vérification manuelle par notre équipe. Conservez votre référence.'
        );
      } else if (res.status === 'FAILED') {
        handleFinalFailure(res.failureReason || res.message || 'Paiement rejeté.');
      } else if (res.status === 'EXPIRED') {
        handleFinalExpired();
      } else {
        setStatusMessage(res.message || 'Paiement toujours en attente sur votre téléphone...');
      }
    } catch (err: any) {
      console.warn('Erreur vérification manuelle:', err);
    } finally {
      setIsCheckingManual(false);
    }
  };

  const handleRetry = () => {
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (unsubscribeSnapshotRef.current) unsubscribeSnapshotRef.current();

    // PUB-01 : Après un échec ou une expiration terminale, régénérer une clé d'idempotence
    // pour déclencher une véritable nouvelle tentative auprès de la passerelle.
    if (stepRef.current === 'FAILED' || stepRef.current === 'EXPIRED') {
      idempotencyKeyRef.current =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).substring(2)}`;
    }
    isSuccessTriggeredRef.current = false;
    setStep('FORM');
    setFailureReason('');
    setPhoneError('');
    setCheckoutUrl(null);
    setExpiresAtIso(null);
    setCountdown(180);
  };

  return (
    <div
      className={`bg-slate-900 text-white w-full border border-slate-700/90 ${embedded
          ? 'rounded-2xl p-4 sm:p-6 shadow-lg'
          : 'rounded-3xl p-5 sm:p-6 max-w-lg mx-auto max-h-[85vh] overflow-y-auto shadow-2xl animate-in fade-in zoom-in-95'
        }`}
    >
      {/* En-tête compact et structuré */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-5 border-b border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0 text-left">
            <h3 className="text-base font-black tracking-tight text-white">
              Régler votre commande
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {itemDescription}
            </p>
          </div>
        </div>
        <div className="bg-slate-800/90 border border-slate-700 py-1.5 px-3.5 rounded-xl flex items-center justify-between sm:justify-end gap-2 shrink-0">
          <span className="text-[11px] text-slate-400 font-semibold">Total :</span>
          <span className="text-base sm:text-lg font-black text-amber-400 whitespace-nowrap">
            {formatFCFA(serverAmount)}
          </span>
        </div>
      </div>

      {/* ÉTAPE 1: FORMULAIRE */}
      {step === 'FORM' && (
        <form onSubmit={handleInitiatePayment} className="space-y-4">
          {/* Sélecteur d'opérateur */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-2.5">
              Choisissez votre moyen de paiement
            </label>
            <div
              className={`grid gap-2.5 ${activeGateway === 'mypvit'
                  ? 'grid-cols-1 sm:grid-cols-3'
                  : 'grid-cols-2'
                }`}
            >
              {/* Airtel Money */}
              <button
                type="button"
                disabled={activeGateway === 'mypvit' && !airtelEnabled}
                onClick={() => {
                  if (activeGateway === 'mypvit' && !airtelEnabled) return;
                  setOperator('AIRTEL_MONEY');
                  setPhoneError('');
                }}
                className={`p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all text-center relative ${activeGateway === 'mypvit' && !airtelEnabled
                    ? 'bg-slate-900/50 border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                    : operator === 'AIRTEL_MONEY'
                      ? 'bg-red-950/70 border-red-500 ring-2 ring-red-500/40 text-white cursor-pointer shadow-sm'
                      : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:border-slate-500 cursor-pointer'
                  }`}
              >
                <div className="w-8 h-8 rounded-full bg-red-600 flex items-center justify-center font-black text-xs text-white shadow-sm">
                  AM
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-xs">Airtel Money</span>
                  {airtelEnabled && operator === 'AIRTEL_MONEY' && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping inline-block" />
                  )}
                </div>
                <span className="text-[10px] text-red-300">74 / 76 / 77</span>
                {airtelEnabled || activeGateway === 'singpay' ? (
                  <span className="text-[9px] font-bold text-emerald-300 bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
                    Mobile Money
                  </span>
                ) : (
                  <span className="text-[9px] font-bold text-amber-300 bg-amber-950/70 px-2 py-0.5 rounded-full border border-amber-500/30">
                    Non configuré
                  </span>
                )}
              </button>

              {/* Moov Money */}
              <button
                type="button"
                disabled={!moovEnabled}
                onClick={() => {
                  if (!moovEnabled) return;
                  setOperator('MOOV_MONEY');
                  setPhoneError('');
                }}
                title={!moovEnabled ? 'Moov Money est temporairement en standby. Utilisez Airtel Money ou Visa/Mastercard.' : 'Payer avec Moov Money'}
                className={`p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all text-center relative ${!moovEnabled
                    ? 'bg-slate-900/50 border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                    : operator === 'MOOV_MONEY'
                      ? 'bg-blue-950/70 border-blue-500 ring-2 ring-blue-500/40 text-white cursor-pointer shadow-sm'
                      : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:border-slate-500 cursor-pointer'
                  }`}
              >
                <div className={`w-8 h-8 rounded-full flex items-center justify-center font-black text-xs shadow-sm ${!moovEnabled ? 'bg-slate-700 text-slate-300' : 'bg-blue-600 text-white'
                  }`}>
                  MM
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-xs">Moov Money</span>
                  {moovEnabled && operator === 'MOOV_MONEY' && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping inline-block" />
                  )}
                </div>
                <span className={`text-[10px] ${!moovEnabled ? 'text-slate-500' : 'text-blue-300'}`}>
                  60 / 62 / 65 / 66
                </span>
                {moovEnabled ? (
                  <span className="text-[9px] font-bold text-emerald-300 bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
                    Mobile Money
                  </span>
                ) : (
                  <span className="text-[9px] font-bold text-amber-300 bg-amber-950/70 px-2 py-0.5 rounded-full border border-amber-500/30">
                    En standby
                  </span>
                )}
              </button>

              {/* Visa / Mastercard (myPvit /link) */}
              {activeGateway === 'mypvit' && (
                <button
                  type="button"
                  disabled={!visaEnabled}
                  onClick={() => {
                    if (!visaEnabled) return;
                    setOperator('VISA_MASTERCARD');
                    setPhoneError('');
                  }}
                  title={
                    !visaEnabled
                      ? 'Le paiement par carte Visa / Mastercard sera bientôt disponible.'
                      : 'Payer par carte Visa ou Mastercard'
                  }
                  className={`p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all text-center relative ${!visaEnabled
                      ? 'bg-slate-900/50 border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                      : operator === 'VISA_MASTERCARD'
                        ? 'bg-indigo-950/70 border-indigo-400 ring-2 ring-indigo-500/40 text-white cursor-pointer shadow-sm'
                        : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:border-slate-500 cursor-pointer'
                    }`}
                >
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shadow-sm ${!visaEnabled ? 'bg-slate-700 text-slate-300' : 'bg-indigo-600 text-white'
                    }`}>
                    <CreditCard className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-xs">Visa / Mastercard</span>
                    {visaEnabled && operator === 'VISA_MASTERCARD' && (
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping inline-block" />
                    )}
                  </div>
                  <span className={`text-[10px] ${!visaEnabled ? 'text-slate-500' : 'text-indigo-300'}`}>
                    Carte bancaire
                  </span>
                  {visaEnabled ? (
                    <span className="text-[9px] font-bold text-emerald-300 bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
                      3D-Secure
                    </span>
                  ) : (
                    <span className="text-[9px] font-bold text-amber-300 bg-amber-950/70 px-2 py-0.5 rounded-full border border-amber-500/30">
                      Bientôt disponible
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Bandeau d'information */}
          {!isGatewayLive && (
            <div className="bg-amber-500/15 border border-amber-500/40 rounded-2xl p-3 text-xs text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] leading-relaxed">
                Les paiements ne sont pas encore effectuables pour le moment.
              </p>
            </div>
          )}
          <div
            className={`border rounded-2xl p-3.5 text-xs flex items-start gap-3 ${operator === 'AIRTEL_MONEY'
                ? 'bg-red-500/10 border-red-500/30 text-red-200'
                : operator === 'VISA_MASTERCARD'
                  ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-200'
                  : 'bg-blue-500/10 border-blue-500/30 text-blue-200'
              }`}
          >
            {operator === 'VISA_MASTERCARD' ? (
              <CreditCard className="w-4 h-4 shrink-0 mt-0.5 text-indigo-400" />
            ) : (
              <Radio
                className={`w-4 h-4 shrink-0 mt-0.5 ${operator === 'AIRTEL_MONEY' ? 'text-red-400' : 'text-blue-400'
                  }`}
              />
            )}
            <div className="space-y-1 flex-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p
                  className={`font-bold ${operator === 'AIRTEL_MONEY'
                      ? 'text-red-300'
                      : operator === 'VISA_MASTERCARD'
                        ? 'text-indigo-300'
                        : 'text-blue-300'
                    }`}
                >
                  {operator === 'VISA_MASTERCARD'
                    ? 'Paiement par Carte Bancaire (3D-Secure)'
                    : `Paiement USSD Push (${getOperatorDisplayLabel(operator)})`}
                </p>
                {operator === 'VISA_MASTERCARD' && (
                  <div className="flex items-center gap-1">
                    <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-black tracking-wider text-white">
                      VISA
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-black tracking-wider text-amber-300">
                      MASTERCARD
                    </span>
                  </div>
                )}
              </div>
              <p className="text-slate-300 text-[11px] leading-relaxed">
                {operator === 'VISA_MASTERCARD'
                  ? 'Un onglet de paiement sécurisé va s’ouvrir pour saisir votre carte Visa ou Mastercard. Cette fenêtre reste ouverte pour valider automatiquement votre annonce dès confirmation. Aucune donnée bancaire n’est conservée sur BizBooster.'
                  : `Vous pouvez payer avec n’importe quel numéro ${getOperatorDisplayLabel(operator)} du Gabon. Une demande USSD Push s’affichera sur le téléphone pour validation par code secret PIN.${activeGateway === 'mypvit' ? ' Des frais opérateur peuvent s’appliquer.' : ''}`}
              </p>
            </div>
          </div>

          {/* Champ Téléphone (Mobile Money uniquement) */}
          {operator !== 'VISA_MASTERCARD' && (
            <div className="bg-slate-800/50 border border-slate-700/80 rounded-2xl p-3.5 space-y-2">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-200">
                Numéro {operator === 'AIRTEL_MONEY' ? 'Airtel Money' : 'Moov Money'} payeur
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                  +241
                </span>
                <input
                  type="tel"
                  value={mobileNumber}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder={
                    operator === 'AIRTEL_MONEY'
                      ? 'Ex: 77 00 00 00'
                      : 'Ex: 62 00 00 00'
                  }
                  required
                  className={`w-full bg-slate-900 border border-slate-600 rounded-xl pl-14 pr-3.5 py-2.5 text-sm font-mono font-bold text-white focus:outline-hidden focus:ring-2 min-h-[44px] ${operator === 'AIRTEL_MONEY' ? 'focus:ring-red-500' : 'focus:ring-blue-500'
                    }`}
                />
              </div>
              {phoneError && (
                <p className="text-xs text-red-400 font-medium">{phoneError}</p>
              )}
              <p className="text-[11px] text-slate-400">
                L'opérateur est détecté automatiquement dès les deux premiers chiffres.
              </p>
            </div>
          )}

          {/* Boutons d'action */}
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-3 rounded-xl transition-colors cursor-pointer min-h-[46px]"
            >
              {embedded ? 'Retour' : 'Annuler'}
            </button>
            <button
              type="submit"
              disabled={!isGatewayLive}
              className={`flex-2 flex items-center justify-center gap-2 text-white text-xs sm:text-sm font-black py-3 px-4 rounded-xl shadow-lg transition-all min-h-[46px] disabled:opacity-50 disabled:cursor-not-allowed ${!isGatewayLive ? '' : 'cursor-pointer '
                }${operator === 'AIRTEL_MONEY'
                  ? 'bg-red-600 hover:bg-red-700'
                  : operator === 'VISA_MASTERCARD'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
            >
              <span>
                {operator === 'VISA_MASTERCARD'
                  ? 'Payer par Carte Visa / Mastercard'
                  : `Valider et Payer avec ${operator === 'AIRTEL_MONEY' ? 'Airtel' : 'Moov'}`}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </form>
      )}

      {/* ÉTAPE 2: SENDING */}
      {step === 'SENDING' && (
        <div className="text-center py-8 space-y-3">
          <Loader2
            className={`w-10 h-10 animate-spin mx-auto ${operator === 'AIRTEL_MONEY'
                ? 'text-red-400'
                : operator === 'VISA_MASTERCARD'
                  ? 'text-indigo-400'
                  : 'text-blue-400'
              }`}
          />
          <h4 className="font-bold text-sm text-white">
            Initialisation du paiement sécurisé...
          </h4>
          <p className="text-xs text-slate-400">{statusMessage}</p>
        </div>
      )}

      {/* ÉTAPE 3: WAITING */}
      {step === 'WAITING' && (
        <div className="space-y-4 text-center py-2">
          <div className="relative inline-block mx-auto">
            <div
              className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto border-2 shadow-lg ${operator === 'AIRTEL_MONEY'
                  ? 'bg-red-500/20 text-red-400 border-red-400'
                  : operator === 'VISA_MASTERCARD'
                    ? 'bg-indigo-500/20 text-indigo-400 border-indigo-400'
                    : 'bg-blue-500/20 text-blue-400 border-blue-400'
                }`}
            >
              {operator === 'VISA_MASTERCARD' ? (
                <CreditCard className="w-8 h-8 animate-pulse text-indigo-300" />
              ) : (
                <PhoneCall
                  className={`w-8 h-8 animate-pulse ${operator === 'AIRTEL_MONEY' ? 'text-red-300' : 'text-blue-300'
                    }`}
                />
              )}
            </div>
            <span className="absolute -top-1 -right-1 w-5 h-5 bg-emerald-500 text-white rounded-full text-[10px] font-black flex items-center justify-center animate-ping">
              •
            </span>
          </div>

          <div className="space-y-1">
            <h4 className="font-black text-base text-white">
              {operator === 'VISA_MASTERCARD'
                ? 'Page de paiement par carte prête !'
                : 'Demande USSD Push transmise !'}
            </h4>
            <p
              className={`text-xs font-semibold ${operator === 'AIRTEL_MONEY'
                  ? 'text-red-300'
                  : operator === 'VISA_MASTERCARD'
                    ? 'text-indigo-300'
                    : 'text-blue-300'
                }`}
            >
              {operator === 'VISA_MASTERCARD'
                ? 'Finalisez votre paiement sur la page sécurisée puis revenez ici'
                : "Consultez maintenant l'écran de votre téléphone mobile"}
            </p>
          </div>

          {operator === 'VISA_MASTERCARD' && checkoutUrl && sanitizeHttpsUrl(checkoutUrl) && (
            <a
              href={sanitizeHttpsUrl(checkoutUrl)!}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black py-3 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Ouvrir la page de paiement carte</span>
            </a>
          )}

          <div
            className={`bg-slate-800/90 border rounded-2xl p-4 text-left space-y-2.5 text-xs text-slate-200 ${operator === 'AIRTEL_MONEY'
                ? 'border-red-500/40'
                : operator === 'VISA_MASTERCARD'
                  ? 'border-indigo-500/40'
                  : 'border-blue-500/40'
              }`}
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-700">
              <span className="text-slate-400">Opérateur :</span>
              <span
                className={`font-mono font-bold ${operator === 'AIRTEL_MONEY'
                    ? 'text-red-400'
                    : operator === 'VISA_MASTERCARD'
                      ? 'text-indigo-400'
                      : 'text-blue-400'
                  }`}
              >
                {getOperatorDisplayLabel(operator)}
              </span>
            </div>
            {operator !== 'VISA_MASTERCARD' && (
              <div className="flex items-center justify-between pb-2 border-b border-slate-700">
                <span className="text-slate-400">Numéro à débiter :</span>
                <span className="font-mono font-bold text-white">+241 {cleanDigits(mobileNumber)}</span>
              </div>
            )}
            <div className="flex items-center justify-between pb-2 border-b border-slate-700">
              <span className="text-slate-400">Montant calculé :</span>
              <span className="font-bold text-amber-400">{formatFCFA(serverAmount)}</span>
            </div>

            {quoteLines && quoteLines.length > 0 && (
              <div className="pb-2 border-b border-slate-700 space-y-1">
                <span className="text-slate-400 text-[11px] block font-semibold">Détail du devis :</span>
                {quoteLines.map((line, idx) => (
                  <div key={idx} className="flex justify-between text-[11px] text-slate-300">
                    <span className="truncate pr-2">{line.label}</span>
                    <span className="font-mono shrink-0">{formatFCFA(line.amount)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-slate-400">
                Référence de transaction :
              </span>
              <span className="font-mono text-[10px] text-slate-400 truncate max-w-[170px]">
                {transactionRef}
              </span>
            </div>
          </div>

          <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 text-xs text-amber-200 flex items-start gap-2 text-left">
            <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-[11px] leading-relaxed">
              {operator === 'VISA_MASTERCARD' ? (
                <>
                  Saisissez les informations de votre carte Visa ou Mastercard sur l’onglet sécurisé. Dès validation 3D-Secure, cette fenêtre confirmera automatiquement votre commande.
                </>
              ) : operator === 'AIRTEL_MONEY' ? (
                <>
                  Une invite Airtel Money s'affiche sur votre téléphone. Saisissez votre{' '}
                  <strong>code secret (PIN) Airtel Money</strong> sur votre appareil pour valider le débit.
                </>
              ) : (
                <>
                  Une invite Moov Money s'affiche sur votre téléphone. Saisissez votre{' '}
                  <strong>code secret (PIN) Moov Money à 4 chiffres</strong> sur votre appareil pour valider le débit.
                </>
              )}
            </p>
          </div>

          <div className="flex items-center justify-center gap-2 text-xs text-slate-400 pt-1">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span>Délai de validation : {countdown}s restantes</span>
          </div>

          {/* Bouton Vérifier maintenant (Secours) */}
          <div className="pt-2 flex flex-col gap-2">
            <button
              type="button"
              onClick={handleCheckNow}
              disabled={isCheckingManual}
              className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-bold py-2.5 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              {isCheckingManual ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Vérification en cours...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Vérifier maintenant</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onCancel}
              className="w-full text-xs text-slate-400 hover:text-white py-1.5 rounded-xl transition-colors cursor-pointer"
            >
              Annuler la transaction
            </button>
          </div>
        </div>
      )}

      {/* ÉTAPE 4: SUCCESS */}
      {step === 'SUCCESS' && (
        <div className="text-center py-6 space-y-3">
          <div className="w-14 h-14 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto border-2 border-emerald-500/40">
            <CheckCircle className="w-8 h-8" />
          </div>
          <h4 className="font-black text-lg text-emerald-400">
            Paiement {getOperatorDisplayLabel(operator)} Validé !
          </h4>
          <p className="text-xs text-slate-300">
            Votre transaction a été confirmée avec succès. Vos avantages sont activés en temps réel.
          </p>
          <div className="text-[11px] font-mono text-slate-400 bg-slate-800/80 p-2 rounded-xl border border-slate-700">
            Réf : {transactionRef}
          </div>
        </div>
      )}

      {/* ÉTAPE 5: FAILED */}
      {step === 'FAILED' && (
        <div className="text-center py-6 space-y-4">
          <div className="w-14 h-14 bg-red-500/20 text-red-400 rounded-full flex items-center justify-center mx-auto border-2 border-red-500/40">
            <AlertCircle className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h4 className="font-black text-base text-red-400">Échec du paiement</h4>
            <p className="text-xs text-slate-300 leading-relaxed px-2">
              {failureReason}
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold py-2.5 rounded-xl transition-colors cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handleRetry}
              className="flex-2 flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-black py-2.5 rounded-xl shadow-lg transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Réessayer le paiement</span>
            </button>
          </div>
        </div>
      )}

      {/* ÉTAPE 7: NEEDS_REVIEW (ANOM-13) */}
      {step === 'NEEDS_REVIEW' && (
        <div className="text-center py-6 space-y-4">
          <div className="w-14 h-14 bg-amber-500/20 text-amber-400 rounded-full flex items-center justify-center mx-auto border-2 border-amber-500/40">
            <AlertCircle className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h4 className="font-black text-base text-amber-400">Vérification en cours</h4>
            <p className="text-xs text-slate-300 leading-relaxed px-2">
              {failureReason || 'Votre paiement nécessite une vérification rapide par notre équipe. Merci de ne pas relancer un second paiement.'}
            </p>
          </div>
          <div className="text-[11px] font-mono text-slate-300 bg-slate-800/80 p-2 rounded-xl border border-slate-700">
            Réf : {transactionRef}
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-2.5 rounded-xl transition-colors cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      {/* ÉTAPE 6: EXPIRED */}
      {step === 'EXPIRED' && (
        <div className="text-center py-6 space-y-4">
          <div className="w-14 h-14 bg-amber-500/20 text-amber-400 rounded-full flex items-center justify-center mx-auto border-2 border-amber-500/40">
            <Clock className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h4 className="font-black text-base text-amber-400">Délai d'attente dépassé</h4>
            <p className="text-xs text-slate-300 leading-relaxed px-2">
              {failureReason || "Le délai de 3 minutes pour confirmer le paiement sur votre mobile a expiré."}
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold py-2.5 rounded-xl transition-colors cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handleRetry}
              className="flex-2 flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-black py-2.5 rounded-xl shadow-lg transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Nouvel essai</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const MobilePaymentFlow = MobilePaymentSimulator;
