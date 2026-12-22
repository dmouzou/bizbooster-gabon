import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Lock,
  Save,
  FlaskConical,
  Send,
  Eye,
  EyeOff,
  Wand2,
  Loader2,
  X,
  Globe,
} from 'lucide-react';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { auth } from '../services/firebase';
import {
  getInfobipAdminConfig,
  saveInfobipAdminConfig,
  setupInfobip2faResources,
  testInfobipOtpSend,
  getSecurityAdminConfig,
  saveSecurityAdminConfig,
  InfobipAdminConfig,
  SaveInfobipAdminConfigParams,
  TestInfobipOtpResponse,
  SecurityAdminConfig,
} from '../services/infobipAuth';
import { syncAppCheckRuntime, verifyAppCheckKey } from '../utils/appCheck';
import {
  COUNTRIES,
  DEFAULT_ALLOWED_AUTH_COUNTRIES,
  SupportedCountry,
  detectCountryFromPhone,
  sanitizeAllowedAuthCountries,
  toSyntheticEmail,
} from '../utils/phone';
import { showToast } from './ui/Toast';

interface InfobipAdminPanelProps {
  isSuper: boolean;
  onShowAlert?: (message: string, type?: 'success' | 'error' | 'info', title?: string) => void;
}

export const InfobipAdminPanel: React.FC<InfobipAdminPanelProps> = ({ isSuper, onShowAlert }) => {
  const [config, setConfig] = useState<InfobipAdminConfig>({
    baseUrl: '',
    maskedApiKey: '',
    hasApiKey: false,
    applicationId: '',
    messageId: '',
    senderId: '',
    ncNeeded: false,
    pinLength: 6,
    isLive: true,
    updatedAt: null,
    updatedBy: null,
    version: 1,
  });

  const [inputBaseUrl, setInputBaseUrl] = useState('');
  const [inputApiKey, setInputApiKey] = useState('');
  const [inputApplicationId, setInputApplicationId] = useState('');
  const [inputMessageId, setInputMessageId] = useState('');
  const [inputSenderId, setInputSenderId] = useState('');
  const [ncNeeded, setNcNeeded] = useState(false);
  const [pinLength, setPinLength] = useState<number>(6);
  const [isLive, setIsLive] = useState(true);

  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSettingUp, setIsSettingUp] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);

  // Tests en direct (SMS uniquement)
  const [testCountry, setTestCountry] = useState<SupportedCountry>('GA');
  const [testPhone, setTestPhone] = useState('');
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    details?: TestInfobipOtpResponse;
  } | null>(null);

  // App Check (Fraud Defense / reCAPTCHA Enterprise), Web Push VAPID & Pays d'authentification
  const [appCheckEnabled, setAppCheckEnabled] = useState(false);
  const [appCheckSiteKey, setAppCheckSiteKey] = useState('');
  const [fcmVapidKey, setFcmVapidKey] = useState('');
  const [allowedAuthCountries, setAllowedAuthCountries] = useState<SupportedCountry[]>([
    ...DEFAULT_ALLOWED_AUTH_COUNTRIES,
  ]);
  const [secConfigLoadFailed, setSecConfigLoadFailed] = useState(false);
  const [isSavingAppCheck, setIsSavingAppCheck] = useState(false);
  const [appCheckSuccess, setAppCheckSuccess] = useState<string | null>(null);
  const [isTestingAppCheck, setIsTestingAppCheck] = useState(false);
  const [appCheckTestResult, setAppCheckTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [reauthModal, setReauthModal] = useState<{
    isOpen: boolean;
    password: string;
    error: string | null;
    loading: boolean;
    pendingAction:
      | { type: 'infobip'; payload: SaveInfobipAdminConfigParams }
      | { type: 'appcheck'; payload: SecurityAdminConfig }
      | { type: 'setup2fa' }
      | null;
  }>({
    isOpen: false,
    password: '',
    error: null,
    loading: false,
    pendingAction: null,
  });

  const loadConfig = useCallback(async () => {
    if (!isSuper) return;
    setIsLoading(true);
    setSecConfigLoadFailed(false);
    try {
      const [data, secRes] = await Promise.all([
        getInfobipAdminConfig(),
        getSecurityAdminConfig()
          .then((sec) => ({ ok: true as const, sec }))
          .catch((err) => {
            console.error('Erreur chargement configuration sécurité App Check:', err);
            return { ok: false as const, sec: null };
          }),
      ]);
      setConfig(data);
      setInputBaseUrl(data.baseUrl || '');
      setInputApplicationId(data.applicationId || '');
      setInputMessageId(data.messageId || '');
      setInputSenderId(data.senderId || '');
      setNcNeeded(Boolean(data.ncNeeded));
      const normalizedPinLen =
        Number.isInteger(data.pinLength) && data.pinLength >= 4 && data.pinLength <= 8
          ? data.pinLength
          : 6;
      setPinLength(normalizedPinLen);
      setIsLive(data.isLive ?? true);
      setInputApiKey('');
      if (secRes.ok && secRes.sec) {
        setAppCheckEnabled(secRes.sec.appCheckEnabled === true);
        setAppCheckSiteKey(secRes.sec.appCheckSiteKey || '');
        setFcmVapidKey(secRes.sec.fcmVapidKey || '');
        setAllowedAuthCountries(sanitizeAllowedAuthCountries(secRes.sec.allowedAuthCountries));
      } else {
        setSecConfigLoadFailed(true);
      }
    } catch (err: any) {
      console.warn('Erreur chargement configuration Infobip:', err);
      setSecConfigLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, [isSuper]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const executeSaveConfig = async (payload: SaveInfobipAdminConfigParams) => {
    setIsSaving(true);
    setSaveSuccess(null);

    try {
      await saveInfobipAdminConfig(payload);
      setSaveSuccess('Configuration Infobip 2FA enregistrée avec succès.');
      setTimeout(() => setSaveSuccess(null), 5000);
      await loadConfig();
    } catch (err: any) {
      const msg = err?.message || "Erreur inconnue lors de l'enregistrement.";
      if (msg.includes('reauth-required')) {
        setReauthModal({
          isOpen: true,
          password: '',
          error: null,
          loading: false,
          pendingAction: { type: 'infobip', payload },
        });
        return;
      }
      if (onShowAlert) {
        onShowAlert(`Erreur: ${msg}`, 'error', 'Configuration Infobip');
      } else {
        showToast(`Erreur: ${msg}`, 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const executeSaveAppCheck = async (payload: SecurityAdminConfig) => {
    setIsSavingAppCheck(true);
    setAppCheckSuccess(null);
    try {
      const res = await saveSecurityAdminConfig(payload);
      setAppCheckEnabled(res.appCheckEnabled);
      setAppCheckSiteKey(res.appCheckSiteKey);
      if (typeof res.fcmVapidKey === 'string') {
        setFcmVapidKey(res.fcmVapidKey);
      }
      if (Array.isArray(res.allowedAuthCountries)) {
        setAllowedAuthCountries(sanitizeAllowedAuthCountries(res.allowedAuthCountries));
      }
      syncAppCheckRuntime(auth.app, res.appCheckEnabled, res.appCheckSiteKey);
      setAppCheckSuccess(
        res.appCheckEnabled
          ? 'App Check, Web Push et pays d\'authentification enregistrés (App Check actif).'
          : 'Configuration App Check, Web Push et pays d\'authentification enregistrée (App Check désactivé).'
      );
      setTimeout(() => setAppCheckSuccess(null), 5000);
    } catch (err: any) {
      const msg = err?.message || "Impossible d'enregistrer App Check.";
      if (msg.includes('reauth-required')) {
        setReauthModal({
          isOpen: true,
          password: '',
          error: null,
          loading: false,
          pendingAction: { type: 'appcheck', payload },
        });
        return;
      }
      if (onShowAlert) {
        onShowAlert(msg, 'error', 'Configuration App Check');
      } else {
        showToast(msg, 'error');
      }
    } finally {
      setIsSavingAppCheck(false);
    }
  };

  const handleToggleAuthCountry = (code: SupportedCountry) => {
    setAllowedAuthCountries((prev) => {
      if (prev.includes(code)) {
        if (prev.length <= 1) {
          showToast("Au moins un pays d'authentification doit rester activé.", 'info');
          return prev;
        }
        return prev.filter((c) => c !== code);
      }
      return [...prev, code];
    });
  };

  const handleTestAppCheckKey = async () => {
    if (isTestingAppCheck) return;
    setIsTestingAppCheck(true);
    setAppCheckTestResult(null);
    try {
      const res = await verifyAppCheckKey(auth.app, appCheckSiteKey.trim());
      setAppCheckTestResult({ ok: res.ok, message: res.message });
    } finally {
      setIsTestingAppCheck(false);
    }
  };

  const handleSaveAppCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuper || secConfigLoadFailed) return;
    await executeSaveAppCheck({
      appCheckEnabled,
      appCheckSiteKey: appCheckSiteKey.trim(),
      fcmVapidKey: fcmVapidKey.trim(),
      allowedAuthCountries,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuper) {
      if (onShowAlert) {
        onShowAlert('Accès réservé exclusivement au Super Administrateur.', 'error', 'Accès Refusé');
      }
      return;
    }

    const payload: SaveInfobipAdminConfigParams = {
      senderId: inputSenderId.trim(),
      ncNeeded,
      pinLength,
      isLive,
    };

    if (inputBaseUrl.trim()) payload.baseUrl = inputBaseUrl.trim();
    if (inputApiKey.trim() && !inputApiKey.includes('••')) payload.apiKey = inputApiKey.trim();
    if (inputApplicationId.trim()) payload.applicationId = inputApplicationId.trim();
    if (inputMessageId.trim()) payload.messageId = inputMessageId.trim();

    await executeSaveConfig(payload);
  };

  const handleReauthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) {
      setReauthModal((prev) => ({
        ...prev,
        error: 'Session expirée. Veuillez vous reconnecter.',
      }));
      return;
    }
    const rawPhone = auth.currentUser.phoneNumber || '';
    const email =
      auth.currentUser.email ||
      (rawPhone ? toSyntheticEmail(rawPhone, detectCountryFromPhone(rawPhone) || 'GA') : '');
    if (!email) {
      setReauthModal((prev) => ({
        ...prev,
        error: 'Compte email introuvable pour la ré-authentification.',
      }));
      return;
    }
    setReauthModal((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const cred = EmailAuthProvider.credential(email, reauthModal.password);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await auth.currentUser.getIdToken(true);
      const pending = reauthModal.pendingAction;
      setReauthModal({
        isOpen: false,
        password: '',
        error: null,
        loading: false,
        pendingAction: null,
      });
      if (pending?.type === 'infobip') {
        await executeSaveConfig(pending.payload);
      } else if (pending?.type === 'appcheck') {
        await executeSaveAppCheck(pending.payload);
      } else if (pending?.type === 'setup2fa') {
        await handleAutoSetup2fa();
      }
    } catch (err: any) {
      setReauthModal((prev) => ({
        ...prev,
        loading: false,
        error: err?.message?.includes('wrong-password') || err?.code === 'auth/invalid-credential'
          ? 'Mot de passe incorrect.'
          : err?.message || 'Échec de la ré-authentification.',
      }));
    }
  };

  const handleAutoSetup2fa = async () => {
    if (!isSuper) return;
    setIsSettingUp(true);
    setSaveSuccess(null);

    try {
      const res = await setupInfobip2faResources({ pinLength });
      setInputApplicationId(res.applicationId);
      setInputMessageId(res.messageId);
      setSaveSuccess(res.message);
      await loadConfig();
    } catch (err: any) {
      const msg = err?.message || "Impossible d'initialiser l'application 2FA Infobip.";
      if (msg.includes('reauth-required')) {
        setReauthModal({
          isOpen: true,
          password: '',
          error: null,
          loading: false,
          pendingAction: { type: 'setup2fa' },
        });
        return;
      }
      if (onShowAlert) {
        onShowAlert(msg, 'error', 'Initialisation Infobip 2FA');
      } else {
        showToast(msg, 'error');
      }
    } finally {
      setIsSettingUp(false);
    }
  };

  const handleTestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testPhone.trim()) return;

    setIsTesting(true);
    setTestResult(null);

    try {
      const res = await testInfobipOtpSend({
        testPhone: testPhone.trim(),
        country: testCountry,
      });
      setTestResult({
        success: Boolean(res.success),
        message: res.message || (res.success ? 'SMS OTP de test envoyé !' : 'Échec de l’envoi du SMS.'),
        details: res,
      });
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || "Échec de l'envoi du SMS de test.",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const isConfigured = Boolean(
    config.baseUrl && (config.hasApiKey || inputApiKey) && config.applicationId && config.messageId
  );

  return (
    <div className="space-y-6">
      {/* 1. Header & Statut Général */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-sm">
                Vérification OTP SMS ({allowedAuthCountries.length}{' '}
                {allowedAuthCountries.length > 1 ? 'pays actifs' : 'pays actif'})
              </span>
              {isConfigured && isLive ? (
                <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block" />
                  Infobip 2FA Actif (SMS uniquement)
                </span>
              ) : isConfigured && !isLive ? (
                <span className="bg-slate-200 text-slate-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-slate-300 flex items-center gap-1">
                  En pause (Maintenance OFF)
                </span>
              ) : (
                <span className="bg-amber-100 text-amber-800 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-amber-300 flex items-center gap-1">
                  À configurer
                </span>
              )}
              <span className="bg-slate-100 text-slate-700 text-[10px] font-black px-2 py-0.5 rounded-full">
                {isLive ? 'Mode Production' : 'Mode Maintenance'}
              </span>
              <span className="bg-indigo-50 text-indigo-700 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-indigo-200">
                Super Admin Uniquement
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-2">
              Passerelle SMS Infobip 2FA
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Authentification par SMS uniquement (WhatsApp désactivé). Par défaut seul le Gabon (+241 : Airtel Gabon & Moov Africa Gabon) est visible à la connexion ; le Super Admin peut activer d'autres pays ci-dessous.
            </p>
          </div>

          <div className="flex items-center gap-2 self-stretch sm:self-auto">
            <button
              type="button"
              onClick={loadConfig}
              disabled={isLoading}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{isLoading ? 'Chargement...' : 'Actualiser'}</span>
            </button>
          </div>
        </div>

        {/* Alerte Livraison Opérateurs Gabon */}
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 text-xs text-amber-900 space-y-1.5">
          <div className="flex items-center gap-2 font-black text-amber-950">
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Vérification Opérateurs Gabon (Airtel Gabon & Moov Africa Gabon)</span>
          </div>
          <p className="text-[11px] text-amber-800 leading-relaxed">
            La couverture générale ou un test en mode essai (numéro pré-validé) ne garantit pas la livraison en production. Testez impérativement la réception réelle d'un SMS sur une ligne <strong>Airtel Gabon (+241 74/76/77)</strong> ET une ligne <strong>Moov Africa Gabon (+241 60/62/65/66)</strong> avant validation finale.
          </p>
        </div>
      </div>

      {/* 2. Formulaire des clés secrètes Infobip */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-indigo-600" />
            <h3 className="font-extrabold text-slate-900 text-base">Identifiants API Infobip 2FA (Serveur uniquement)</h3>
          </div>
          {config.updatedAt && (
            <span className="text-[10px] text-slate-400 font-medium">
              Dernière mise à jour : {new Date(config.updatedAt).toLocaleString('fr-FR')} (v{config.version})
            </span>
          )}
        </div>

        {saveSuccess && (
          <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs p-3.5 rounded-xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Base URL */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Infobip Base URL (assignée au compte)
              </label>
              <input
                type="url"
                value={inputBaseUrl}
                onChange={(e) => setInputBaseUrl(e.target.value)}
                placeholder="https://xxxx.api.infobip.com"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <span className="text-[10px] text-slate-400">
                Copiez exactement la Base URL affichée dans votre portail Infobip (HTTPS, sans slash final).
              </span>
            </div>

            {/* API Key */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Infobip API Key (Privée)
                </label>
                {config.hasApiKey && (
                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    Clé enregistrée ({config.maskedApiKey})
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={inputApiKey}
                  onChange={(e) => setInputApiKey(e.target.value)}
                  placeholder={
                    config.hasApiKey
                      ? '•••••••••••••••••••••••••••••••• (Laisser vide pour conserver)'
                      : 'Entrez votre clé API Infobip'
                  }
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey(!showApiKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <span className="text-[10px] text-slate-400">
                Jamais renvoyée en clair au navigateur ni exposée dans le bundle client.
              </span>
            </div>

            {/* 2FA Application ID */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                2FA Application ID
              </label>
              <input
                type="text"
                value={inputApplicationId}
                onChange={(e) => setInputApplicationId(e.target.value)}
                placeholder="Ex: 0933F3BC087D2A617AC6DCB2EF5B8A61"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <span className="text-[10px] text-slate-400">
                Créée une seule fois via le portail Infobip ou le bouton ci-dessous.
              </span>
            </div>

            {/* 2FA Message ID */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                2FA Message Template ID
              </label>
              <input
                type="text"
                value={inputMessageId}
                onChange={(e) => setInputMessageId(e.target.value)}
                placeholder="Ex: 16A8B5FE2BCD6CA716A2D780CB3F3390"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <span className="text-[10px] text-slate-400">
                Modèle SMS contenant le placeholder <code>{'{{pin}}'}</code>.
              </span>
            </div>
          </div>

          {/* Sender ID optionnel, Longueur PIN, Number Lookup & Mode Live */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Sender ID / Expéditeur (Optionnel)
              </label>
              <input
                type="text"
                value={inputSenderId}
                onChange={(e) => setInputSenderId(e.target.value)}
                placeholder="Laisser vide sauf exigence opérateur (ex: ServiceSMS)"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <span className="text-[10px] text-slate-400">
                Envoyé comme champ <code>from</code> uniquement si renseigné et approuvé dans Infobip.
              </span>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Longueur du code PIN configuré dans le modèle
              </label>
              <select
                value={pinLength}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setPinLength(Number.isInteger(n) && n >= 4 && n <= 8 ? n : 6);
                }}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              >
                <option value={4}>4 chiffres</option>
                <option value={5}>5 chiffres</option>
                <option value={6}>6 chiffres (Recommandé)</option>
                <option value={7}>7 chiffres</option>
                <option value={8}>8 chiffres</option>
              </select>
              <span className="text-[10px] text-slate-400">
                Doit correspondre au modèle Infobip. La longueur réelle du modèle est aussi détectée automatiquement à l'envoi.
              </span>
            </div>

            <div className="flex items-center justify-between p-3.5 bg-slate-50 rounded-xl border border-slate-200">
              <div className="space-y-0.5 pr-3">
                <span className="text-xs font-bold text-slate-800">Number Lookup préalable (ncNeeded)</span>
                <p className="text-[11px] text-slate-500">
                  Laisser désactivé si le produit Number Lookup n'est pas actif sur votre compte Infobip (évite <code>MESSAGE_NOT_SENT</code>).
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={ncNeeded}
                  onChange={(e) => setNcNeeded(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
              </label>
            </div>

            <div className="flex items-center justify-between p-3.5 bg-slate-50 rounded-xl border border-slate-200">
              <div className="space-y-0.5 pr-3">
                <span className="text-xs font-bold text-slate-800">Service SMS actif (Production)</span>
                <p className="text-[11px] text-slate-500">
                  Désactiver pour suspendre temporairement l'envoi de codes OTP SMS.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={isLive}
                  onChange={(e) => setIsLive(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-300 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
              </label>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleAutoSetup2fa}
              disabled={isSettingUp || isSaving || (!config.baseUrl && !inputBaseUrl) || (!config.hasApiKey && !inputApiKey)}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 font-bold text-xs rounded-xl border border-slate-300 transition-all flex items-center gap-2 cursor-pointer"
            >
              {isSettingUp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4 text-indigo-600" />}
              <span>{isSettingUp ? 'Création en cours...' : 'Générer Application & Modèle SMS via API'}</span>
            </button>

            <button
              type="submit"
              disabled={isSaving || isSettingUp}
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-extrabold text-xs rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{isSaving ? 'Enregistrement...' : 'Enregistrer la configuration Infobip'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* 3. Section Test en direct (SMS uniquement) */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
          <FlaskConical className="w-5 h-5 text-indigo-600" />
          <div>
            <h3 className="font-extrabold text-slate-900 text-base">Test en Direct de l'Acheminement SMS Infobip</h3>
            <p className="text-xs text-slate-500">
              Testez l'envoi d'un SMS OTP réel vers Airtel Gabon, Moov Africa Gabon ou l'un des pays autorisés.
            </p>
          </div>
        </div>

        <form onSubmit={handleTestOtp} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Pays cible
              </label>
              <select
                value={testCountry}
                onChange={(e) => {
                  setTestCountry(e.target.value as SupportedCountry);
                  setTestPhone('');
                }}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              >
                {(Object.keys(COUNTRIES) as SupportedCountry[]).map((c) => (
                  <option key={c} value={c}>
                    {COUNTRIES[c].flag} {COUNTRIES[c].name} ({COUNTRIES[c].dialCode})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Numéro {COUNTRIES[testCountry].name} de test (SMS uniquement)
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <span className="text-[11px] font-bold text-slate-500">
                    {COUNTRIES[testCountry].dialCode}
                  </span>
                </div>
                <input
                  type="tel"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder={COUNTRIES[testCountry].placeholder}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-16 pr-3.5 py-2.5 text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isTesting || !testPhone.trim()}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer"
            >
              {isTesting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{isTesting ? 'Envoi SMS en cours...' : 'Envoyer un SMS OTP de test'}</span>
            </button>
          </div>

          {testResult && (
            <div
              className={`p-4 rounded-xl border text-xs space-y-1 ${
                testResult.success
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-red-50 border-red-300 text-red-900'
              }`}
            >
              <div className="flex items-center gap-2 font-black">
                {testResult.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <span>{testResult.message}</span>
              </div>
              {testResult.details && (
                <div className="text-[11px] text-slate-700 pt-1 font-mono flex flex-wrap gap-x-2">
                  <span>Destinataire masqué : {testResult.details.maskedTo}</span> |
                  <span>Opérateur : {testResult.details.operator}</span> |
                  <span>Statut SMS : {testResult.details.status}</span>
                  {testResult.details.ncStatus && (
                    <>| <span>ncStatus : {testResult.details.ncStatus}</span></>
                  )}
                </div>
              )}
            </div>
          )}
        </form>
      </div>

      {/* 4. Protection anti-robot App Check / Fraud Defense (reCAPTCHA Enterprise) */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">
                Firebase App Check · Fraud Defense (reCAPTCHA Enterprise)
              </h3>
              <p className="text-[11px] text-slate-500">
                Protège l'envoi des SMS OTP contre les bots (désactivé par défaut tant que vous n'activez pas l'interrupteur avec votre Site Key).
              </p>
            </div>
          </div>
          <span
            className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border self-start sm:self-auto ${
              appCheckEnabled && appCheckSiteKey
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            {appCheckEnabled && appCheckSiteKey ? 'Actif (Enforced)' : 'Désactivé (OFF)'}
          </span>
        </div>

        {secConfigLoadFailed && (
          <div className="bg-red-50 border border-red-300 text-red-900 text-xs p-3.5 rounded-xl flex items-center gap-2 font-semibold">
            <XCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>Impossible de charger la configuration sécurité actuelle. Par sécurité, la sauvegarde est désactivée : cliquez sur « Actualiser » avant toute modification.</span>
          </div>
        )}

        {appCheckSuccess && (
          <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs p-3.5 rounded-xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{appCheckSuccess}</span>
          </div>
        )}

        <form onSubmit={handleSaveAppCheck} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Site Key reCAPTCHA Enterprise (Clé publique)
              </label>
              <input
                type="text"
                value={appCheckSiteKey}
                onChange={(e) => {
                  setAppCheckSiteKey(e.target.value);
                  setAppCheckTestResult(null);
                }}
                placeholder="Ex: 6LcXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-slate-400">
                  Clé publique fournie par Google Cloud reCAPTCHA Enterprise / Firebase App Check.
                </span>
                <button
                  type="button"
                  onClick={handleTestAppCheckKey}
                  disabled={isTestingAppCheck || !appCheckSiteKey.trim()}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 border border-slate-300 rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1.5"
                >
                  {isTestingAppCheck ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FlaskConical className="w-3.5 h-3.5" />
                  )}
                  <span>{isTestingAppCheck ? 'Test...' : 'Tester la clé App Check'}</span>
                </button>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-extrabold text-slate-900">
                  Exiger App Check sur les envois OTP SMS
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Laissez désactivé (OFF) jusqu'à ce que votre Site Key soit enregistrée ci-contre.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={appCheckEnabled}
                onClick={() => setAppCheckEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                  appCheckEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ${
                    appCheckEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {appCheckTestResult && (
            <div
              className={`text-xs p-3.5 rounded-xl flex items-start gap-2 border ${
                appCheckTestResult.ok
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-red-50 border-red-300 text-red-900'
              }`}
            >
              {appCheckTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{appCheckTestResult.message}</span>
            </div>
          )}

          <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-3.5 text-[11px] text-amber-950 space-y-1 leading-relaxed">
            <p className="font-extrabold">Prérequis obligatoires avant d'activer App Check (ON) :</p>
            <ol className="list-decimal list-inside space-y-0.5 text-amber-900">
              <li>
                <strong>Google Cloud → reCAPTCHA Enterprise</strong> : créer/utiliser une clé de type <strong>Enterprise (site web)</strong> (pas v2/v3) et autoriser les domaines <code>bizboosterstore.com</code>, <code>www.bizboosterstore.com</code> et <code>admin.bizboosterstore.com</code>.
              </li>
              <li>
                <strong>Firebase Console → App Check → Apps</strong> : enregistrer l'application Web avec le fournisseur <strong>reCAPTCHA Enterprise</strong> et la <strong>même Site Key</strong>.
              </li>
              <li>
                <strong>API Google Cloud</strong> : activer <code>reCAPTCHA Enterprise API</code> et <code>Firebase App Check API</code> sur le projet.
              </li>
            </ol>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Clé publique Web Push VAPID (FCM)
              </label>
              <span
                className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border ${
                  fcmVapidKey.trim()
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-500 border-slate-200'
                }`}
              >
                {fcmVapidKey.trim() ? 'Push navigateur actif' : 'Push inactif (optionnel)'}
              </span>
            </div>
            <input
              type="text"
              value={fcmVapidKey}
              onChange={(e) => setFcmVapidKey(e.target.value)}
              placeholder="Collez la clé publique VAPID (Firebase Console → Project Settings → Cloud Messaging → Web Push certificates)"
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
            />
            <span className="text-[10px] text-slate-500 block">
              Où la trouver : <strong>Console Firebase → Paramètres du projet (roue crantée) → Cloud Messaging → Certificats Web Push → Générer une paire de clés</strong>. Tant que ce champ est vide, seules les notifications in-app sont délivrées.
            </span>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-600 shrink-0" />
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Pays d'authentification visibles (Connexion Espace Annonceur)
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Par défaut, seul le Gabon (+241) est visible et autorisé côté serveur. Cochez les pays à afficher dans la fenêtre de connexion/inscription.
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                {allowedAuthCountries.length} {allowedAuthCountries.length > 1 ? 'pays actifs' : 'pays actif'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
              {(Object.keys(COUNTRIES) as SupportedCountry[]).map((code) => {
                const info = COUNTRIES[code];
                const isChecked = allowedAuthCountries.includes(code);
                return (
                  <label
                    key={code}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-xs font-bold transition-all cursor-pointer select-none ${
                      isChecked
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950 shadow-2xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => handleToggleAuthCountry(code)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    <span className="text-base leading-none">{info.flag}</span>
                    <span className="min-w-0 truncate">
                      {info.name}{' '}
                      <span className="text-[10px] font-semibold text-slate-500">({info.dialCode})</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSavingAppCheck || secConfigLoadFailed}
              className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer flex items-center gap-2"
            >
              {isSavingAppCheck ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{isSavingAppCheck ? 'Enregistrement...' : 'Enregistrer sécurité, push & pays'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* 5. Rappel d'architecture & Sécurité */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
          <h3 className="font-extrabold text-sm uppercase tracking-wider text-slate-200">
            Architecture de Sécurité Infobip 2FA
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-300 leading-relaxed">
          <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/80 space-y-1.5">
            <span className="font-black text-white text-xs block">1. Secret Manager</span>
            <p className="text-[11px] text-slate-400">
              Les secrets <code>INFOBIP_BASE_URL</code>, <code>INFOBIP_API_KEY</code>, <code>INFOBIP_2FA_APPLICATION_ID</code> et <code>INFOBIP_2FA_MESSAGE_ID</code> restent strictement côté serveur.
            </p>
          </div>
          <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/80 space-y-1.5">
            <span className="font-black text-white text-xs block">2. Challenge Opaque</span>
            <p className="text-[11px] text-slate-400">
              Le navigateur ne reçoit qu'un <code>challengeId</code> aléatoire stocké dans <code>phone_otp_challenges</code>, jamais le <code>pinId</code> fournisseur ni le code OTP.
            </p>
          </div>
          <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/80 space-y-1.5">
            <span className="font-black text-white text-xs block">3. Firebase Custom Token</span>
            <p className="text-[11px] text-slate-400">
              Après vérification atomique côté serveur via Infobip, Firebase Admin génère un Custom Token garantissant l'accès sécurisé à Firestore.
            </p>
          </div>
        </div>
      </div>

      {/* Modal de ré-authentification Super Admin (session > 10 min) */}
      {reauthModal.isOpen && (
        <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-indigo-700 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5" />
                <h3 className="font-extrabold text-base">Confirmation de sécurité requise</h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  setReauthModal({
                    isOpen: false,
                    password: '',
                    error: null,
                    loading: false,
                    pendingAction: null,
                  })
                }
                className="p-1 rounded-lg hover:bg-white/10 text-white cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleReauthSubmit} className="p-5 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Votre connexion Super Administrateur date de plus de 10 minutes. Saisissez votre mot de passe pour confirmer cette modification de sécurité.
              </p>
              {reauthModal.error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-semibold">
                  {reauthModal.error}
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Mot de passe Super Admin
                </label>
                <input
                  type="password"
                  value={reauthModal.password}
                  onChange={(e) =>
                    setReauthModal((prev) => ({ ...prev, password: e.target.value }))
                  }
                  placeholder="••••••••"
                  required
                  autoFocus
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    setReauthModal({
                      isOpen: false,
                      password: '',
                      error: null,
                      loading: false,
                      pendingAction: null,
                    })
                  }
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={reauthModal.loading || !reauthModal.password}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold shadow-md cursor-pointer flex items-center gap-1.5"
                >
                  {reauthModal.loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{reauthModal.loading ? 'Vérification...' : 'Valider et enregistrer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
