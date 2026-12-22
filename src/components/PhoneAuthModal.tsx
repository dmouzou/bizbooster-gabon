import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  signInWithCustomToken,
  signInWithEmailAndPassword,
  EmailAuthProvider,
  linkWithCredential,
  updatePassword,
  signOut,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../services/firebase';
import { sendInfobipOtp, resendInfobipOtp, verifyInfobipOtp } from '../services/infobipAuth';
import {
  X,
  Phone,
  CheckCircle2,
  AlertCircle,
  FileText,
  Lock,
  ArrowRight,
  Loader2,
  User,
  Eye,
  EyeOff,
  ChevronDown,
  Building2,
  MapPin,
  Upload,
  ShieldCheck,
} from 'lucide-react';
import { EmployerProofType, UserProfile } from '../types';
import { compressImageForUpload } from '../utils/imageCompressor';
import { uploadPrivateDocument } from '../utils/privateDocs';
import { COUNTRY_LOCATIONS } from '../data/countryLocations';
import { CGU_METADATA } from '../data/cguData';
import { CguModal } from './CguModal';
import {
  normalizePhone,
  toE164,
  toSyntheticEmail,
  formatDisplayPhone,
  detectOperator,
  isValidPhone,
  getAuthErrorMessage,
  detectCountryFromPhone,
  GabonOperator,
  SupportedCountry,
  COUNTRIES,
  DEFAULT_ALLOWED_AUTH_COUNTRIES,
  sanitizeAllowedAuthCountries,
} from '../utils/phone';
import {
  setPasswordResetInProgress,
  setRegistrationInProgress,
} from '../utils/authSession';

interface PhoneAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccessLogin?: (user: UserProfile) => void;
  initialMode?: 'LOGIN' | 'PUBLISH_TRIGGER' | 'REGISTER';
  allowedAuthCountries?: SupportedCountry[];
}

const OTP_SESSION_STORAGE_KEY = 'bizbooster_otp_challenge_v1';

const normalizeOtpPinLength = (raw: unknown): number => {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 4 && num <= 8 ? num : 6;
};

interface StoredOtpChallenge {
  challengeId: string;
  mode: 'REGISTER' | 'FORGOT_PASSWORD';
  country: SupportedCountry;
  accountType?: 'INDIVIDUAL' | 'EMPLOYER';
  maskedPhone: string;
  pinLength: number;
  cooldownEndsAt?: number;
  expiresAt: number;
}

function readStoredChallenge(): StoredOtpChallenge | null {
  try {
    const raw = sessionStorage.getItem(OTP_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredOtpChallenge;
    if (!parsed?.challengeId || typeof parsed.expiresAt !== 'number' || Date.now() > parsed.expiresAt) {
      sessionStorage.removeItem(OTP_SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredChallenge(data: StoredOtpChallenge | null): void {
  try {
    if (!data) {
      sessionStorage.removeItem(OTP_SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(OTP_SESSION_STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // Ignorer si sessionStorage indisponible
  }
}

export const PhoneAuthModal: React.FC<PhoneAuthModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'LOGIN',
  allowedAuthCountries = DEFAULT_ALLOWED_AUTH_COUNTRIES,
}) => {
  const enabledCountries = useMemo(
    () => sanitizeAllowedAuthCountries(allowedAuthCountries),
    [allowedAuthCountries]
  );

  const [authMode, setAuthMode] = useState<'LOGIN' | 'REGISTER' | 'FORGOT_PASSWORD'>(
    initialMode === 'REGISTER' ? 'REGISTER' : 'LOGIN'
  );
  const [accountSection, setAccountSection] = useState<'INDIVIDUAL' | 'EMPLOYER'>('INDIVIDUAL');

  // Pays sélectionné (Gabon uniquement par défaut, configurable par le Super Admin)
  const [selectedCountry, setSelectedCountry] = useState<SupportedCountry>(
    () => sanitizeAllowedAuthCountries(allowedAuthCountries)[0] || 'GA'
  );

  // Étapes :
  // REGISTER: 1 = Saisie numéro -> 2 = Code SMS OTP -> 3 = Profil & Mot de passe
  // FORGOT_PASSWORD: 1 = Saisie numéro -> 2 = Code SMS OTP -> 4 = Nouveau mot de passe
  // LOGIN: étape unique
  const [stage, setStage] = useState<1 | 2 | 3 | 4>(1);

  // Form states
  const [contactPhone, setContactPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [maskedTargetPhone, setMaskedTargetPhone] = useState<string>('');
  const [verifiedCountry, setVerifiedCountry] = useState<SupportedCountry | null>(null);
  const [verifiedSyntheticEmail, setVerifiedSyntheticEmail] = useState<string | null>(null);
  const [pinLength, setPinLength] = useState<number>(6);
  const [fullName, setFullName] = useState('');

  // Champs Employeur / Entreprise (compulsory lors de l'inscription Entreprise)
  const [companyPhone, setCompanyPhone] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [businessRegNumber, setBusinessRegNumber] = useState('');
  const [businessProofType, setBusinessProofType] = useState<EmployerProofType>('RCCM');
  const [businessProofFile, setBusinessProofFile] = useState<File | null>(null);
  const [businessProofName, setBusinessProofName] = useState('');

  // Initialisation localisation
  const initialRegions = COUNTRY_LOCATIONS.GA || [];
  const [selectedProvince, setSelectedProvince] = useState(initialRegions[0]?.name || 'Estuaire');
  const [selectedCity, setSelectedCity] = useState(initialRegions[0]?.cities[0]?.name || 'Libreville');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showCguModal, setShowCguModal] = useState(false);

  // Verrous & Refs
  const sendLockRef = useRef(false);
  const verifyLockRef = useRef(false);
  const loginLockRef = useRef(false);
  const completeRegLockRef = useRef(false);
  const resetLockRef = useRef(false);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const [resendTimer, setResendTimer] = useState(30);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const availableRegions = COUNTRY_LOCATIONS[selectedCountry] || [];
  const availableCities = availableRegions.find((r) => r.name === selectedProvince)?.cities || [];

  const rawDigits = normalizePhone(contactPhone, selectedCountry);
  const detectedOp: GabonOperator | null = selectedCountry === 'GA' ? detectOperator(rawDigits) : null;
  const isCurrentPhoneValid = isValidPhone(contactPhone, selectedCountry);

  const handleSelectCountry = (country: SupportedCountry) => {
    if (!enabledCountries.includes(country) || country === selectedCountry) return;
    setSelectedCountry(country);
    setContactPhone('');
    setErrorMessage(null);
    setSuccessNotice(null);

    const countryRegions = COUNTRY_LOCATIONS[country] || [];
    setSelectedProvince(countryRegions[0]?.name || '');
    setSelectedCity(countryRegions[0]?.cities[0]?.name || '');
  };

  useEffect(() => {
    if (stage !== 1 || challengeId || verifiedCountry) return;
    if (!enabledCountries.includes(selectedCountry)) {
      const fallback = enabledCountries[0] || 'GA';
      setSelectedCountry(fallback);
      setContactPhone('');
      const countryRegions = COUNTRY_LOCATIONS[fallback] || [];
      setSelectedProvince(countryRegions[0]?.name || '');
      setSelectedCity(countryRegions[0]?.cities[0]?.name || '');
    }
  }, [enabledCountries, selectedCountry, stage, challengeId, verifiedCountry]);

  const handlePhoneChange = (val: string) => {
    const detected = detectCountryFromPhone(val);
    if (detected && enabledCountries.includes(detected) && detected !== selectedCountry) {
      setSelectedCountry(detected);
      const countryRegions = COUNTRY_LOCATIONS[detected] || [];
      setSelectedProvince(countryRegions[0]?.name || '');
      setSelectedCity(countryRegions[0]?.cities[0]?.name || '');
    } else if (detected && !enabledCountries.includes(detected)) {
      const info = COUNTRIES[detected];
      setErrorMessage(
        authMode === 'LOGIN'
          ? `La connexion pour ${info.name} (${info.dialCode}) n'est pas activée actuellement.`
          : `L'authentification par SMS pour ${info.name} (${info.dialCode}) n'est pas activée actuellement.`
      );
      setContactPhone(val);
      return;
    }
    setContactPhone(val);
  };

  // Compte à rebours de renvoi SMS
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (stage === 2 && resendTimer > 0) {
      interval = setInterval(() => {
        setResendTimer((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [stage, resendTimer]);

  // Restaurer un défi SMS opaque si la page a été actualisée pendant l'étape 2
  useEffect(() => {
    if (!isOpen) return;
    const stored = readStoredChallenge();
    if (stored && !challengeId && stage === 1) {
      setAuthMode(stored.mode);
      // Conserver le pays réel du challenge restauré (même avant le chargement complet de public_config)
      const restoredCountry = COUNTRIES[stored.country] ? stored.country : enabledCountries[0] || 'GA';
      setSelectedCountry(restoredCountry);
      if (stored.accountType === 'EMPLOYER' || stored.accountType === 'INDIVIDUAL') {
        setAccountSection(stored.accountType);
      }
      setChallengeId(stored.challengeId);
      setMaskedTargetPhone(stored.maskedPhone);
      setPinLength(normalizeOtpPinLength(stored.pinLength));
      if (typeof stored.cooldownEndsAt === 'number') {
        setResendTimer(Math.max(0, Math.ceil((stored.cooldownEndsAt - Date.now()) / 1000)));
      } else {
        setResendTimer(0);
      }
      setStage(2);
    }
  }, [isOpen, challengeId, stage, enabledCountries]);

  const clearChallengeState = () => {
    setChallengeId(null);
    setMaskedTargetPhone('');
    setOtpCode('');
    writeStoredChallenge(null);
  };

  const handleModalClose = async (options?: { preserveSession?: boolean }) => {
    // LOW-04 : Empêcher la fermeture manuelle (signOut concurrent) pendant une opération critique en cours
    if (isLoading && !options?.preserveSession) {
      return;
    }
    setRegistrationInProgress(false);
    setPasswordResetInProgress(false);
    if (!options?.preserveSession && (stage === 3 || stage === 4) && auth.currentUser) {
      try {
        await signOut(auth);
      } catch (e) {
        console.error('Erreur signOut fermeture modal:', e);
      }
    }

    setContactPhone('');
    setFullName('');
    setCompanyPhone('');
    setBusinessAddress('');
    setBusinessRegNumber('');
    setBusinessProofType('RCCM');
    setBusinessProofFile(null);
    setBusinessProofName('');
    setAccountSection('INDIVIDUAL');
    setTermsAccepted(false);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setVerifiedCountry(null);
    setVerifiedSyntheticEmail(null);
    clearChallengeState();
    setErrorMessage(null);
    setSuccessNotice(null);
    setStage(1);
    setAuthMode(initialMode === 'REGISTER' ? 'REGISTER' : 'LOGIN');
    setIsLoading(false);
    sendLockRef.current = false;
    verifyLockRef.current = false;
    loginLockRef.current = false;
    completeRegLockRef.current = false;
    resetLockRef.current = false;
    const defaultCountry = enabledCountries[0] || 'GA';
    setSelectedCountry(defaultCountry);
    const defaultRegions = COUNTRY_LOCATIONS[defaultCountry] || [];
    setSelectedProvince(defaultRegions[0]?.name || '');
    setSelectedCity(defaultRegions[0]?.cities[0]?.name || '');

    onClose();
  };

  useEffect(() => {
    if (isOpen) {
      const stored = readStoredChallenge();
      if (!stored) {
        setAuthMode(initialMode === 'REGISTER' ? 'REGISTER' : 'LOGIN');
        setStage(1);
      }
      setErrorMessage(null);
      setSuccessNotice(null);
    }
  }, [isOpen, initialMode]);

  /**
   * Envoi initial du code OTP par SMS via Infobip 2FA.
   */
  const sendCode = async (modeOverride?: 'REGISTER' | 'FORGOT_PASSWORD'): Promise<boolean> => {
    if (sendLockRef.current || isLoading) return false;

    const digitsToVerify = normalizePhone(contactPhone, selectedCountry);
    const countryInfo = COUNTRIES[selectedCountry];

    if (!isValidPhone(digitsToVerify, selectedCountry)) {
      setErrorMessage(
        `Numéro ${countryInfo.name.toLowerCase()} invalide (${countryInfo.digitsLength} chiffres requis). Exemple : ${countryInfo.placeholder}.`
      );
      return false;
    }

    sendLockRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);
    setSuccessNotice(null);

    const canonicalE164 = toE164(contactPhone, selectedCountry);
    const targetMode = modeOverride || (authMode === 'FORGOT_PASSWORD' ? 'FORGOT_PASSWORD' : 'REGISTER');

    try {
      const res = await sendInfobipOtp({
        phoneNumber: contactPhone,
        country: selectedCountry,
        mode: targetMode,
      });

      const resolvedPinLen = normalizeOtpPinLength(res.pinLength);
      const cooldownSec = res.cooldownSeconds || 30;
      const displayTarget = formatDisplayPhone(contactPhone, selectedCountry) || res.maskedPhone || canonicalE164;
      setChallengeId(res.challengeId);
      setMaskedTargetPhone(res.maskedPhone || canonicalE164);
      setPinLength(resolvedPinLen);
      setResendTimer(cooldownSec);
      writeStoredChallenge({
        challengeId: res.challengeId,
        mode: targetMode,
        country: selectedCountry,
        accountType: accountSection,
        maskedPhone: res.maskedPhone || canonicalE164,
        pinLength: resolvedPinLen,
        cooldownEndsAt: Date.now() + cooldownSec * 1000,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      setSuccessNotice(`Code de confirmation SMS envoyé au ${displayTarget}.`);
      return true;
    } catch (err: any) {
      console.error('Erreur envoi OTP SMS Infobip:', err);
      setErrorMessage(err?.message || "Erreur lors de l'envoi du code SMS.");
      return false;
    } finally {
      setIsLoading(false);
      sendLockRef.current = false;
    }
  };

  /**
   * Renvoi du code OTP SMS sur le défi actif.
   */
  const handleResendCode = async () => {
    if (sendLockRef.current || isLoading || resendTimer > 0) return;

    if (!challengeId) {
      if (contactPhone) {
        await sendCode();
      } else {
        setStage(1);
      }
      return;
    }

    sendLockRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);
    setSuccessNotice(null);

    try {
      const res = await resendInfobipOtp({ challengeId });
      const resolvedPinLen = res.pinLength !== undefined ? normalizeOtpPinLength(res.pinLength) : pinLength;
      const cooldownSec = res.cooldownSeconds || 30;
      setChallengeId(res.challengeId);
      setPinLength(resolvedPinLen);
      setResendTimer(cooldownSec);
      setOtpCode('');
      writeStoredChallenge({
        challengeId: res.challengeId,
        mode: authMode === 'FORGOT_PASSWORD' ? 'FORGOT_PASSWORD' : 'REGISTER',
        country: selectedCountry,
        accountType: accountSection,
        maskedPhone: maskedTargetPhone || toE164(contactPhone, selectedCountry),
        pinLength: resolvedPinLen,
        cooldownEndsAt: Date.now() + cooldownSec * 1000,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      setSuccessNotice('Un nouveau code de confirmation SMS vient d’être envoyé.');
    } catch (err: any) {
      console.error('Erreur renvoi OTP SMS Infobip:', err);
      const code = String(err?.code || '').toLowerCase();
      if (code.includes('deadline-exceeded') || code.includes('not-found')) {
        clearChallengeState();
        setStage(1);
      }
      setErrorMessage(err?.message || "Impossible de renvoyer le code SMS.");
    } finally {
      setIsLoading(false);
      sendLockRef.current = false;
    }
  };

  /**
   * CONNEXION DIRECTE
   */
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginLockRef.current || isLoading) return;
    setErrorMessage(null);
    setSuccessNotice(null);

    const digitsToLogin = normalizePhone(contactPhone, selectedCountry);
    const countryInfo = COUNTRIES[selectedCountry];

    if (!isValidPhone(digitsToLogin, selectedCountry)) {
      setErrorMessage(
        `Numéro ${countryInfo.name.toLowerCase()} invalide (${countryInfo.digitsLength} chiffres requis).`
      );
      return;
    }

    const detectedLoginCountry = detectCountryFromPhone(contactPhone);
    if (detectedLoginCountry && !enabledCountries.includes(detectedLoginCountry)) {
      const info = COUNTRIES[detectedLoginCountry];
      setErrorMessage(
        `La connexion pour ${info.name} (${info.dialCode}) n'est pas activée actuellement.`
      );
      return;
    }

    if (!password) {
      setErrorMessage('Veuillez saisir votre mot de passe.');
      return;
    }

    loginLockRef.current = true;
    setIsLoading(true);

    try {
      const syntheticEmail = toSyntheticEmail(digitsToLogin, selectedCountry);
      await signInWithEmailAndPassword(auth, syntheticEmail, password);
      httpsCallable(functions, 'logAuthActivity')({ eventType: 'USER_LOGIN' }).catch(() => {});
      await handleModalClose({ preserveSession: true });
    } catch (err: unknown) {
      console.error('Erreur connexion:', err);
      setErrorMessage(getAuthErrorMessage(err, selectedCountry));
    } finally {
      setIsLoading(false);
      loginLockRef.current = false;
    }
  };

  const handleStartRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const success = await sendCode('REGISTER');
    if (success) {
      setStage(2);
    }
  };

  const handleStartForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const success = await sendCode('FORGOT_PASSWORD');
    if (success) {
      setStage(2);
    }
  };

  /**
   * ÉTAPE 2 : VÉRIFICATION DU CODE SMS OTP
   */
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyLockRef.current || isLoading) return;
    setErrorMessage(null);
    setSuccessNotice(null);

    const cleanCode = otpCode.replace(/\D/g, '');
    if (cleanCode.length < pinLength) {
      setErrorMessage(`Veuillez saisir les ${pinLength} chiffres du code reçu par SMS.`);
      return;
    }

    if (!challengeId) {
      setErrorMessage('Session de vérification expirée. Veuillez redemander un code.');
      setStage(1);
      return;
    }

    verifyLockRef.current = true;
    setIsLoading(true);

    try {
      const targetMode = authMode === 'FORGOT_PASSWORD' ? 'FORGOT_PASSWORD' : 'REGISTER';
      const verifyRes = await verifyInfobipOtp({
        challengeId,
        code: cleanCode,
        mode: targetMode,
      });

      if (!verifyRes.success || !verifyRes.verified || !verifyRes.customToken) {
        throw new Error('Code de vérification non validé.');
      }

      if (!contactPhone && verifyRes.e164) {
        setContactPhone(verifyRes.e164);
      }

      // Aligner le pays et l'e-mail synthétique sur la réponse autoritative du serveur
      const serverCountry =
        verifyRes.country && COUNTRIES[verifyRes.country as SupportedCountry]
          ? (verifyRes.country as SupportedCountry)
          : detectCountryFromPhone(verifyRes.e164) || selectedCountry;
      setVerifiedCountry(serverCountry);
      setVerifiedSyntheticEmail(verifyRes.syntheticEmail || null);
      if (serverCountry !== selectedCountry) {
        setSelectedCountry(serverCountry);
        const countryRegions = COUNTRY_LOCATIONS[serverCountry] || [];
        setSelectedProvince(countryRegions[0]?.name || '');
        setSelectedCity(countryRegions[0]?.cities[0]?.name || '');
      }

      if (authMode === 'REGISTER') {
        setRegistrationInProgress(true);
      } else if (authMode === 'FORGOT_PASSWORD') {
        setPasswordResetInProgress(true);
      }
      try {
        await signInWithCustomToken(auth, verifyRes.customToken);
      } catch (signInErr) {
        setRegistrationInProgress(false);
        setPasswordResetInProgress(false);
        clearChallengeState();
        setStage(1);
        throw signInErr;
      }
      clearChallengeState();

      if (authMode === 'REGISTER') {
        const verifiedPhone = contactPhone || verifyRes.e164 || '';
        if (verifiedPhone && !companyPhone) {
          setCompanyPhone(verifiedPhone);
        }
        setSuccessNotice('Numéro vérifié par SMS avec succès.');
        setStage(3);
      } else if (authMode === 'FORGOT_PASSWORD') {
        setPassword('');
        setConfirmPassword('');
        setSuccessNotice('Identité vérifiée par SMS avec succès.');
        setStage(4);
      }
    } catch (err: any) {
      console.error('Erreur confirmation OTP SMS Infobip:', err);
      const code = String(err?.code || '').toLowerCase();
      if (
        code.includes('failed-precondition') ||
        code.includes('deadline-exceeded') ||
        code.includes('resource-exhausted') ||
        code.includes('not-found') ||
        code.includes('already-exists')
      ) {
        clearChallengeState();
      }
      setErrorMessage(err?.message || 'Code de vérification incorrect ou expiré.');
    } finally {
      setIsLoading(false);
      verifyLockRef.current = false;
    }
  };

  /**
   * ÉTAPE 3 INSCRIPTION : Création de profil et liaison e-mail/mot de passe
   */
  const handleCompleteRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (completeRegLockRef.current || isLoading) return;
    setErrorMessage(null);
    setSuccessNotice(null);

    if (!fullName.trim()) {
      setErrorMessage(
        accountSection === 'EMPLOYER'
          ? "Veuillez renseigner le nom ou la raison sociale de l'entreprise."
          : 'Veuillez renseigner votre nom complet ou raison sociale.'
      );
      return;
    }

    if (accountSection === 'EMPLOYER') {
      const effectiveCompanyPhone = (companyPhone.trim() || contactPhone || '').trim();
      const compDigits = effectiveCompanyPhone.replace(/\D/g, '');
      if (!effectiveCompanyPhone || compDigits.length < 8 || compDigits.length > 15) {
        setErrorMessage('Veuillez saisir un numéro de société valide (8 à 15 chiffres).');
        return;
      }
      if (businessAddress.trim().length < 5) {
        setErrorMessage("Veuillez renseigner l'adresse professionnelle complète de l'entreprise (min. 5 caractères).");
        return;
      }
      if (!businessProofFile) {
        setErrorMessage(
          'Veuillez joindre un justificatif professionnel valide (RCCM, contrat, patente ou agrément).'
        );
        return;
      }
    }

    if (!password || password.length < 6) {
      setErrorMessage('Mot de passe trop faible (6 caractères minimum).');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Les mots de passe ne correspondent pas.');
      return;
    }

    if (!termsAccepted) {
      setErrorMessage("Veuillez accepter les Conditions Générales d'Utilisation.");
      return;
    }

    completeRegLockRef.current = true;
    setIsLoading(true);

    try {
      const user = auth.currentUser;
      if (!user) {
        setRegistrationInProgress(false);
        setErrorMessage('Votre session de vérification a expiré. Veuillez recommencer.');
        setStage(1);
        return;
      }

      const phoneFallback = contactPhone || user.phoneNumber || '';
      const effectiveCountry =
        verifiedCountry || detectCountryFromPhone(phoneFallback) || selectedCountry;
      const digitsForReg = normalizePhone(phoneFallback, effectiveCountry);
      const syntheticEmail =
        verifiedSyntheticEmail ||
        user.email ||
        toSyntheticEmail(digitsForReg, effectiveCountry);
      const nowIso = new Date().toISOString();
      const primaryE164 = toE164(digitsForReg, effectiveCountry);

      // 1. Upload du justificatif Employeur AVANT toute modification Auth (évite les états partiels en cas d'échec réseau)
      let employerFields: Record<string, unknown> = {
        accountType: 'INDIVIDUAL',
        isEmployerAccount: false,
      };

      if (accountSection === 'EMPLOYER' && businessProofFile) {
        let uploadBlob: File | Blob = businessProofFile;
        let finalFileName = businessProofFile.name;
        const isImage =
          businessProofFile.type.startsWith('image/') ||
          /\.(jpe?g|png|webp)$/i.test(businessProofFile.name);
        if (isImage) {
          const compressed = await compressImageForUpload(businessProofFile, 1600, 0.88);
          uploadBlob = compressed.blob;
          const ext = compressed.mimeType === 'image/webp' ? 'webp' : 'jpg';
          finalFileName = `business_proof.${ext}`;
        }
        const proofPath = await uploadPrivateDocument(
          uploadBlob,
          'business_verifications',
          user.uid,
          finalFileName
        );
        const rawCompPhone = (companyPhone.trim() || primaryE164).trim();
        const compDetected = detectCountryFromPhone(rawCompPhone) || effectiveCountry;
        const normalizedCompanyE164 = toE164(
          normalizePhone(rawCompPhone, compDetected),
          compDetected
        );

        employerFields = {
          accountType: 'EMPLOYER',
          isEmployerAccount: true,
          companyPhone: normalizedCompanyE164,
          businessAddress: businessAddress.trim(),
          ...(businessRegNumber.trim() ? { businessRegistrationNumber: businessRegNumber.trim() } : {}),
          businessProofType,
          businessProofUrl: proofPath,
          businessVerificationStatus: 'PENDING',
          businessSubmittedAt: nowIso,
        };
      }

      // 2. Lier l'identifiant email/mot de passe (ou mettre à jour si déjà lié lors d'une tentative précédente)
      const emailCred = EmailAuthProvider.credential(syntheticEmail, password);
      try {
        await linkWithCredential(user, emailCred);
      } catch (linkErr: unknown) {
        const code = (linkErr as { code?: string })?.code;
        const isCurrentLinked =
          code === 'auth/provider-already-linked' ||
          user.email === syntheticEmail ||
          user.providerData.some(
            (p) => p.email === syntheticEmail || p.providerId === 'password'
          );

        if (
          code === 'auth/email-already-in-use' ||
          code === 'auth/provider-already-linked' ||
          code === 'auth/credential-already-in-use'
        ) {
          if (!isCurrentLinked) {
            setErrorMessage('Ce numéro possède déjà un compte. Connectez-vous.');
            return;
          }
          await updatePassword(user, password);
        } else if (code === 'auth/weak-password') {
          setErrorMessage('Mot de passe trop faible (6 caractères minimum).');
          return;
        } else {
          throw linkErr;
        }
      }

      await setDoc(doc(db, 'users', user.uid), {
        name: fullName.trim(),
        country: effectiveCountry,
        operator: effectiveCountry === 'GA' ? detectOperator(digitsForReg) : null,
        role: 'USER',
        termsAccepted: true,
        termsVersion: CGU_METADATA.version,
        termsAcceptedAt: nowIso,
        createdAt: nowIso,
        contactPhone: primaryE164,
        phoneNumber: primaryE164,
        phoneVerified: true,
        location: {
          province: selectedProvince,
          city: selectedCity,
        },
        ...employerFields,
      });

      try {
        sessionStorage.setItem('bizbooster_just_signed_up', user.uid);
      } catch {
        // ignore storage errors
      }
      setRegistrationInProgress(false);

      await handleModalClose({ preserveSession: true });
    } catch (err: unknown) {
      console.error('Erreur finalisation inscription:', err);
      setErrorMessage(getAuthErrorMessage(err, selectedCountry));
    } finally {
      setIsLoading(false);
      completeRegLockRef.current = false;
    }
  };

  /**
   * ÉTAPE 4 MOT DE PASSE OUBLIÉ : Mise à jour du mot de passe
   */
  const handleCompleteResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetLockRef.current || isLoading) return;
    setErrorMessage(null);
    setSuccessNotice(null);

    if (!password || password.length < 6) {
      setErrorMessage('Mot de passe trop faible (6 caractères minimum).');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Les mots de passe ne correspondent pas.');
      return;
    }

    resetLockRef.current = true;
    setIsLoading(true);

    try {
      const user = auth.currentUser;
      if (!user) {
        setErrorMessage('Session expirée. Recommencez la vérification.');
        setStage(1);
        return;
      }

      try {
        await updatePassword(user, password);
      } catch (upErr: unknown) {
        const code = (upErr as { code?: string })?.code;
        if (code === 'auth/requires-recent-login') {
          setErrorMessage('Pour votre sécurité, recommencez la vérification.');
          setStage(1);
          return;
        }
        throw upErr;
      }

      // Rafraîchir le jeton pour garantir un auth_time récent côté serveur
      await user.getIdToken(true).catch(() => {});

      // Journalise la modification et révoque toutes les anciennes sessions (refresh tokens)
      let sessionsRevoked = false;
      let revocationWarning = false;
      try {
        const revRes = await httpsCallable<void, { success: boolean; sessionsRevoked?: boolean }>(
          functions,
          'logUserPasswordChanged'
        )();
        sessionsRevoked = Boolean(revRes?.data?.sessionsRevoked);
      } catch (logErr) {
        console.warn('logUserPasswordChanged non bloquant:', logErr);
        revocationWarning = true;
      }

      // Option (B) : déconnecter explicitement et inviter à se reconnecter avec le nouveau mot de passe
      setPasswordResetInProgress(false);
      try {
        await signOut(auth);
      } catch (signOutErr) {
        console.warn('signOut après réinitialisation mot de passe:', signOutErr);
      }

      clearChallengeState();
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setVerifiedCountry(null);
      setVerifiedSyntheticEmail(null);
      setAuthMode('LOGIN');
      setStage(1);
      setSuccessNotice(
        sessionsRevoked
          ? 'Mot de passe mis à jour et anciennes sessions déconnectées. Connectez-vous avec votre nouveau mot de passe.'
          : revocationWarning
            ? "Mot de passe mis à jour. Attention : la déconnexion immédiate des autres appareils n'a pas pu être confirmée ; reconnectez-vous et vérifiez vos appareils."
            : 'Mot de passe mis à jour. Connectez-vous avec votre nouveau mot de passe.'
      );
    } catch (err: unknown) {
      console.error('Erreur mise à jour mot de passe:', err);
      setErrorMessage(getAuthErrorMessage(err, selectedCountry));
    } finally {
      setIsLoading(false);
      resetLockRef.current = false;
    }
  };

  // Gestion des cases OTP à positions fixes (suppression au milieu sans décaler les chiffres suivants)
  const handleOtpDigitChange = (index: number, rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, '');
    if (digitsOnly.length > 1) {
      const pasted = digitsOnly.slice(0, pinLength);
      setOtpCode(pasted);
      const nextFocus = Math.min(pasted.length, pinLength - 1);
      otpInputRefs.current[nextFocus]?.focus();
      return;
    }

    const chars = Array.from({ length: pinLength }, (_, i) => {
      const ch = otpCode[i];
      return ch && /\d/.test(ch) ? ch : ' ';
    });
    chars[index] = digitsOnly || ' ';
    setOtpCode(chars.join(''));

    if (digitsOnly && index < pinLength - 1) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      const currentDigit = otpCode[index] && /\d/.test(otpCode[index]) ? otpCode[index] : '';
      if (!currentDigit && index > 0) {
        e.preventDefault();
        const chars = Array.from({ length: pinLength }, (_, i) => {
          const ch = otpCode[i];
          return ch && /\d/.test(ch) ? ch : ' ';
        });
        chars[index - 1] = ' ';
        setOtpCode(chars.join(''));
        otpInputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < pinLength - 1) {
      e.preventDefault();
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, pinLength);
    if (pasted) {
      e.preventDefault();
      setOtpCode(pasted);
      const nextFocus = Math.min(pasted.length, pinLength - 1);
      otpInputRefs.current[nextFocus]?.focus();
    }
  };

  const renderCountrySelector = () => {
    const activeInfo = COUNTRIES[selectedCountry] || COUNTRIES.GA;
    const isSingleCountry = enabledCountries.length <= 1;

    return (
      <div className="mb-4">
        <div className="flex items-center justify-between mb-1.5">
          <label
            htmlFor="auth-country-select"
            className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider"
          >
            Pays d'authentification
          </label>
          <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
            <span>{activeInfo.flag}</span>
            <span>{activeInfo.name}</span>
            <span className="text-slate-400">({activeInfo.dialCode})</span>
          </span>
        </div>
        {isSingleCountry ? (
          <div
            id="auth-country-select"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 flex items-center"
          >
            <span className="flex items-center gap-2">
              <span className="text-base">{activeInfo.flag}</span>
              <span>
                {activeInfo.name} ({activeInfo.dialCode})
              </span>
            </span>
          </div>
        ) : (
          <div className="relative">
            <select
              id="auth-country-select"
              value={selectedCountry}
              onChange={(e) => handleSelectCountry(e.target.value as SupportedCountry)}
              className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 appearance-none cursor-pointer"
            >
              {enabledCountries.map((code) => {
                const c = COUNTRIES[code];
                return (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.name} ({c.dialCode})
                  </option>
                );
              })}
            </select>
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-base">
              {activeInfo.flag}
            </div>
            <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
              <ChevronDown className="w-4 h-4" />
            </div>
          </div>
        )}
      </div>
    );
  };

  if (!isOpen) return null;

  const displayPhone = contactPhone ? formatDisplayPhone(contactPhone, selectedCountry) : maskedTargetPhone;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col relative max-h-[92dvh] sm:max-h-none sm:my-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 animate-in slide-in-from-bottom-6 sm:zoom-in-95">
        {/* En-tête */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white p-6 relative">
          <button
            type="button"
            onClick={() => handleModalClose()}
            disabled={isLoading}
            aria-label="Fermer la fenêtre d'authentification"
            className="absolute top-5 right-5 text-slate-400 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed p-1 rounded-full hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex flex-wrap items-center gap-2 mb-2 pr-9">
            <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1.5">
              <span>Authentification Annonceur</span>
              <span className="opacity-60">•</span>
              <span>
                {COUNTRIES[selectedCountry].flag} {COUNTRIES[selectedCountry].name} ({COUNTRIES[selectedCountry].dialCode})
              </span>
            </span>
          </div>

          <h2 className="text-xl sm:text-2xl font-black text-white">
            {authMode === 'LOGIN' &&
              (accountSection === 'EMPLOYER'
                ? 'Connexion Employeur / Entreprise'
                : 'Connexion Espace Annonceur')}
            {authMode === 'REGISTER' &&
              stage === 1 &&
              (accountSection === 'EMPLOYER'
                ? 'Compte Employeur / Entreprise (1/3)'
                : 'Inscription Annonceur (Étape 1/3)')}
            {authMode === 'REGISTER' && stage === 2 && 'Vérification du code SMS (Étape 2/3)'}
            {authMode === 'REGISTER' &&
              stage === 3 &&
              (accountSection === 'EMPLOYER'
                ? 'Dossier Entreprise & Vérification (3/3)'
                : 'Informations Annonceur (Étape 3/3)')}
            {authMode === 'FORGOT_PASSWORD' && stage === 1 && 'Mot de Passe Oublié (Étape 1/3)'}
            {authMode === 'FORGOT_PASSWORD' && stage === 2 && 'Vérification du code SMS (Étape 2/3)'}
            {authMode === 'FORGOT_PASSWORD' && stage === 4 && 'Nouveau Mot de Passe (Étape 3/3)'}
          </h2>

          <p className="text-xs text-slate-300 mt-1">
            {authMode === 'LOGIN' &&
              (accountSection === 'EMPLOYER'
                ? 'Connectez-vous à votre espace Employeur / Entreprise avec votre numéro officiel.'
                : `Connectez-vous avec votre numéro (${COUNTRIES[selectedCountry].label}) et mot de passe.`)}
            {authMode === 'REGISTER' &&
              stage === 1 &&
              'Entrez votre numéro de téléphone mobile pour recevoir un code de vérification sécurisé par SMS.'}
            {authMode === 'REGISTER' &&
              stage === 2 &&
              `Saisissez le code SMS à ${pinLength} chiffres envoyé au ${displayPhone}.`}
            {authMode === 'REGISTER' &&
              stage === 3 &&
              (accountSection === 'EMPLOYER'
                ? 'Renseignez les coordonnées officielles et le justificatif de votre entreprise pour vérification.'
                : 'Complétez votre profil pour finaliser la création de votre compte.')}
            {authMode === 'FORGOT_PASSWORD' &&
              stage === 1 &&
              'Entrez votre numéro de téléphone pour recevoir un code de réinitialisation par SMS.'}
            {authMode === 'FORGOT_PASSWORD' &&
              stage === 2 &&
              `Saisissez le code SMS à ${pinLength} chiffres reçu au ${displayPhone}.`}
            {authMode === 'FORGOT_PASSWORD' &&
              stage === 4 &&
              'Définissez votre nouveau mot de passe sécurisé.'}
          </p>

          {authMode !== 'FORGOT_PASSWORD' && stage === 1 && (
            <div className="mt-4 grid grid-cols-2 gap-1.5 bg-slate-950/40 p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => {
                  setAccountSection('INDIVIDUAL');
                  setErrorMessage(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  accountSection === 'INDIVIDUAL'
                    ? 'bg-emerald-500 text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Particulier</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountSection('EMPLOYER');
                  setErrorMessage(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  accountSection === 'EMPLOYER'
                    ? 'bg-blue-500 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Employeur / Entreprise</span>
              </button>
            </div>
          )}

          {authMode !== 'LOGIN' && (
            <div className="flex items-center gap-2 mt-4">
              <div className={`h-1.5 rounded-full transition-all ${stage >= 1 ? 'w-8 bg-emerald-400' : 'w-2 bg-slate-700'}`} />
              <div className={`h-1.5 rounded-full transition-all ${stage >= 2 ? 'w-8 bg-emerald-400' : 'w-2 bg-slate-700'}`} />
              <div className={`h-1.5 rounded-full transition-all ${stage >= 3 ? 'w-8 bg-emerald-400' : 'w-2 bg-slate-700'}`} />
            </div>
          )}
        </div>

        {/* Corps du modal */}
        <div className="p-6 overflow-y-auto">
          {errorMessage && (
            <div role="alert" className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successNotice && (
            <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs p-3 rounded-xl flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{successNotice}</span>
            </div>
          )}

          {/* 1. FLUX DE CONNEXION */}
          {authMode === 'LOGIN' && (
            <form onSubmit={handleLogin} className="space-y-4">
              {accountSection === 'EMPLOYER' && (
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-950 flex items-start gap-2">
                  <Building2 className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-extrabold block">Section Employeur / Entreprise</span>
                    <span className="text-[11px] text-blue-800">
                      Accédez aux candidatures & CV réservés aux entreprises vérifiées, gérez vos offres et ajoutez jusqu'à 3 numéros ou un portail de candidature.
                    </span>
                  </div>
                </div>
              )}
              {renderCountrySelector()}

              <div>
                <label
                  htmlFor="login-phone-input"
                  className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                >
                  Numéro de téléphone ({COUNTRIES[selectedCountry].label})
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <span className="text-xs font-black text-slate-700 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                      {COUNTRIES[selectedCountry].flag} {COUNTRIES[selectedCountry].dialCode}
                    </span>
                  </div>
                  <input
                    id="login-phone-input"
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    placeholder={COUNTRIES[selectedCountry].placeholder}
                    className="w-full pl-24 pr-12 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    autoFocus
                    required
                  />
                  <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none">
                    <Phone className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="login-password-input"
                    className="block text-xs font-bold text-slate-700 uppercase tracking-wider"
                  >
                    Mot de passe
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      clearChallengeState();
                      setAuthMode('FORGOT_PASSWORD');
                      setStage(1);
                      setErrorMessage(null);
                      setSuccessNotice(null);
                    }}
                    className="text-xs font-bold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                  >
                    Mot de passe oublié ?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password-input"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Votre mot de passe"
                    className="w-full pl-10 pr-10 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    required
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Connexion en cours...</span>
                  </>
                ) : (
                  <>
                    <span>Se connecter</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearChallengeState();
                    setAuthMode('REGISTER');
                    setStage(1);
                    setErrorMessage(null);
                    setSuccessNotice(null);
                  }}
                  className="text-xs text-slate-600 hover:text-emerald-700 font-semibold underline cursor-pointer"
                >
                  Nouveau sur BizBooster ? Créer un compte annonceur
                </button>
              </div>
            </form>
          )}

          {/* 2. FLUX D'INSCRIPTION : ÉTAPE 1 (SMS uniquement) */}
          {authMode === 'REGISTER' && stage === 1 && (
            <form onSubmit={handleStartRegister} className="space-y-4">
              {accountSection === 'EMPLOYER' && (
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-950 space-y-1">
                  <div className="flex items-center gap-1.5 font-extrabold">
                    <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>Inscription Compte Employeur / Entreprise</span>
                  </div>
                  <p className="text-[11px] text-blue-800 leading-relaxed">
                    Après validation du numéro par SMS, un <strong>numéro de société valide</strong>, une <strong>adresse complète</strong> et un <strong>justificatif professionnel</strong> (RCCM, contrat, patente) seront requis pour approbation par l'équipe.
                  </p>
                </div>
              )}
              {renderCountrySelector()}

              <div>
                <label
                  htmlFor="register-phone-input"
                  className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                >
                  Numéro de téléphone ({COUNTRIES[selectedCountry].label})
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <span className="text-xs font-black text-slate-700 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                      {COUNTRIES[selectedCountry].flag} {COUNTRIES[selectedCountry].dialCode}
                    </span>
                  </div>
                  <input
                    id="register-phone-input"
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    placeholder={COUNTRIES[selectedCountry].placeholder}
                    className="w-full pl-24 pr-12 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    autoFocus
                    required
                  />
                  <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none">
                    <Phone className="w-4 h-4 text-slate-400" />
                  </div>
                </div>

                {selectedCountry === 'GA' && detectedOp && (
                  <div className="mt-1.5 text-[11px] text-slate-500 flex items-center justify-between">
                    <span>Opérateur détecté :</span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                        detectedOp === 'AIRTEL' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {detectedOp === 'AIRTEL' ? 'Airtel Gabon (74, 76, 77)' : 'Moov Africa Gabon (60, 62, 65, 66)'}
                    </span>
                  </div>
                )}

                {isCurrentPhoneValid && selectedCountry !== 'GA' && (
                  <div className="mt-1.5 text-[11px] text-emerald-700 flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>
                      Numéro mobile {COUNTRIES[selectedCountry].name.toLowerCase()} valide ({COUNTRIES[selectedCountry].digitsLength} chiffres)
                    </span>
                  </div>
                )}

                <p className="mt-2 text-[11px] text-slate-500">
                  Un code de vérification sécurisé vous sera envoyé par <strong>SMS</strong>.
                </p>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Envoi du SMS en cours...</span>
                  </>
                ) : (
                  <>
                    <span>Envoyer le code par SMS</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearChallengeState();
                    setAuthMode('LOGIN');
                    setStage(1);
                    setErrorMessage(null);
                    setSuccessNotice(null);
                  }}
                  className="text-xs text-slate-600 hover:text-emerald-700 font-semibold underline cursor-pointer"
                >
                  Déjà un compte ? Se connecter
                </button>
              </div>
            </form>
          )}

          {/* 3. FLUX MOT DE PASSE OUBLIÉ : ÉTAPE 1 (SMS uniquement) */}
          {authMode === 'FORGOT_PASSWORD' && stage === 1 && (
            <form onSubmit={handleStartForgotPassword} className="space-y-4">
              {renderCountrySelector()}

              <div>
                <label
                  htmlFor="forgot-phone-input"
                  className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5"
                >
                  Numéro de téléphone de votre compte ({COUNTRIES[selectedCountry].label})
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <span className="text-xs font-black text-slate-700 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                      {COUNTRIES[selectedCountry].flag} {COUNTRIES[selectedCountry].dialCode}
                    </span>
                  </div>
                  <input
                    id="forgot-phone-input"
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    placeholder={COUNTRIES[selectedCountry].placeholder}
                    className="w-full pl-24 pr-12 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    autoFocus
                    required
                  />
                  <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none">
                    <Phone className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  Vous recevrez un code de réinitialisation par <strong>SMS</strong>.
                </p>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Envoi du SMS en cours...</span>
                  </>
                ) : (
                  <>
                    <span>Envoyer le code par SMS</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearChallengeState();
                    setAuthMode('LOGIN');
                    setStage(1);
                    setErrorMessage(null);
                    setSuccessNotice(null);
                  }}
                  className="text-xs text-slate-600 hover:text-emerald-700 font-semibold underline cursor-pointer"
                >
                  Retour à la connexion
                </button>
              </div>
            </form>
          )}

          {/* 4. ÉTAPE 2 : VÉRIFICATION CODE SMS OTP */}
          {stage === 2 && (
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              <div className="text-center space-y-1">
                <span className="text-xs text-slate-500">Code SMS envoyé au numéro :</span>
                <p className="font-extrabold text-slate-800 text-base">{displayPhone}</p>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  <span>Vérification SMS sécurisée</span>
                </span>
              </div>

              <div>
                <label className="sr-only" htmlFor="otp-digit-0">
                  Code de vérification SMS à {pinLength} chiffres
                </label>
                <div className="flex items-center justify-center gap-1.5 sm:gap-2.5" onPaste={handleOtpPaste}>
                  {Array.from({ length: pinLength }).map((_, idx) => (
                    <input
                      key={idx}
                      id={`otp-digit-${idx}`}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                      maxLength={idx === 0 ? pinLength : 1}
                      value={otpCode[idx] && /\d/.test(otpCode[idx]) ? otpCode[idx] : ''}
                      onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpDigitKeyDown(idx, e)}
                      aria-label={`Chiffre ${idx + 1} du code SMS`}
                      className="w-10 h-12 sm:w-12 sm:h-14 text-center text-lg sm:text-2xl font-black bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 focus:outline-hidden transition-all"
                      autoFocus={idx === 0}
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between mt-3 text-xs text-slate-500">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => {
                      clearChallengeState();
                      setStage(1);
                    }}
                    className="text-slate-600 hover:text-slate-900 underline font-medium cursor-pointer disabled:opacity-50"
                  >
                    Changer de numéro
                  </button>

                  {resendTimer > 0 ? (
                    <span className="text-slate-400 font-medium">
                      Renvoyer par SMS dans {resendTimer}s
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={handleResendCode}
                      className="text-emerald-700 hover:text-emerald-800 font-bold underline cursor-pointer disabled:opacity-50 flex items-center gap-1"
                    >
                      {isLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>Renvoyer par SMS</span>
                    </button>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || otpCode.replace(/\D/g, '').length < pinLength}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Vérification du code...</span>
                  </>
                ) : (
                  <>
                    <span>Vérifier le code SMS</span>
                    <CheckCircle2 className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* 5. ÉTAPE 3 INSCRIPTION : PROFIL */}
          {authMode === 'REGISTER' && stage === 3 && (
            <form onSubmit={handleCompleteRegistration} className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs p-3 rounded-xl flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Numéro vérifié par SMS avec succès. Complétez vos identifiants pour finaliser votre inscription.</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  {accountSection === 'EMPLOYER'
                    ? "Nom officiel ou Raison sociale de l'entreprise *"
                    : "Nom complet ou Nom de l'Agence"}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={
                      accountSection === 'EMPLOYER'
                        ? 'Ex: Gabon Logistique SARL'
                        : 'Ex: Paul OBAME ou Agence Partenaire'
                    }
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    autoFocus
                    required
                  />
                  {accountSection === 'EMPLOYER' ? (
                    <Building2 className="w-4 h-4 text-blue-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  ) : (
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  )}
                </div>
              </div>

              {accountSection === 'EMPLOYER' && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-black text-blue-950">
                    <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>Vérification Employeur / Entreprise (Obligatoire)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                        Numéro de téléphone entreprise *
                      </label>
                      <input
                        type="tel"
                        value={companyPhone}
                        onChange={(e) => setCompanyPhone(e.target.value)}
                        placeholder={COUNTRIES[selectedCountry].placeholder}
                        className="w-full px-3 py-2 text-xs font-bold bg-white border border-blue-200 rounded-xl focus:ring-2 focus:ring-blue-500"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                        N° RCCM / NIF (facultatif)
                      </label>
                      <input
                        type="text"
                        value={businessRegNumber}
                        onChange={(e) => setBusinessRegNumber(e.target.value)}
                        placeholder="Ex: GA-LBV-2024-B..."
                        maxLength={80}
                        className="w-full px-3 py-2 text-xs font-bold bg-white border border-blue-200 rounded-xl focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                      Adresse professionnelle complète *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={businessAddress}
                        onChange={(e) => setBusinessAddress(e.target.value)}
                        placeholder="Ex: Boulevard Triomphal, Immeuble X, Libreville"
                        maxLength={250}
                        className="w-full pl-8 pr-3 py-2 text-xs font-semibold bg-white border border-blue-200 rounded-xl focus:ring-2 focus:ring-blue-500"
                        required
                      />
                      <MapPin className="w-3.5 h-3.5 text-blue-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                        Type de justificatif *
                      </label>
                      <select
                        value={businessProofType}
                        onChange={(e) => setBusinessProofType(e.target.value as EmployerProofType)}
                        className="w-full text-xs font-bold bg-white border border-blue-200 rounded-xl px-3 py-2 focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="RCCM">Registre du Commerce (RCCM)</option>
                        <option value="CONTRAT">Contrat commercial / Mandat</option>
                        <option value="PATENTE">Patente / Agrément officiel</option>
                        <option value="AUTRE">Autre justificatif d'entreprise</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                        Document justificatif * (JPG, PNG, PDF)
                      </label>
                      <label className="cursor-pointer flex items-center gap-2 px-3 py-2 bg-white border border-dashed border-blue-400 rounded-xl text-[11px] font-bold text-blue-900 hover:bg-blue-50 transition-colors">
                        <Upload className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="truncate">
                          {businessProofName || 'Joindre justificatif (max 10 Mo)'}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            if (f.size > 10 * 1024 * 1024) {
                              setErrorMessage('Le justificatif ne doit pas dépasser 10 Mo.');
                              return;
                            }
                            const validExt = /\.(jpe?g|png|webp|pdf)$/i.test(f.name);
                            const validMime =
                              ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'].includes(
                                f.type
                              ) || validExt;
                            if (!validMime) {
                              setErrorMessage('Format non supporté (JPG, PNG, WEBP ou PDF uniquement).');
                              return;
                            }
                            setErrorMessage(null);
                            setBusinessProofFile(f);
                            setBusinessProofName(f.name);
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                  <p className="text-[10px] text-blue-800 leading-relaxed">
                    Votre compte sera actif immédiatement pour consulter et déposer des annonces ; les privilèges Employeur vérifié seront activés après validation de votre dossier par la modération.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                    {selectedCountry === 'GA' ? 'Province' : selectedCountry === 'IN' ? 'État' : 'Région'}
                  </label>
                  <select
                    value={selectedProvince}
                    onChange={(e) => {
                      const prov = e.target.value;
                      setSelectedProvince(prov);
                      const matchingCities = availableRegions.find((r) => r.name === prov)?.cities || [];
                      if (matchingCities.length > 0) {
                        setSelectedCity(matchingCities[0].name);
                      }
                    }}
                    className="w-full text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  >
                    {availableRegions.map((r) => (
                      <option key={r.code || r.name} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Ville</label>
                  <select
                    value={selectedCity}
                    onChange={(e) => setSelectedCity(e.target.value)}
                    className="w-full text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  >
                    {availableCities.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Mot de passe</label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min. 6 caractères"
                      className="w-full pr-8 pl-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500"
                      required
                      minLength={6}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Confirmer</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirmez"
                    className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500"
                    required
                    minLength={6}
                  />
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-slate-800 flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-emerald-600" />
                    Charte Déontologique Annonceur BizBooster
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCguModal(true)}
                    className="text-[10px] text-emerald-700 font-bold underline hover:text-emerald-800 cursor-pointer"
                  >
                    Lire les CGU complètes
                  </button>
                </div>
                <p className="text-[10px] leading-relaxed text-slate-600">
                  BIZBOOSTER est un hébergeur technique. Vous vous engagez à publier des annonces sincères, vérifiées et conformes aux lois en vigueur.
                </p>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  required
                />
                <span className="text-[11px] text-slate-700 font-semibold leading-tight">
                  J'accepte sans réserve les{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setShowCguModal(true);
                    }}
                    className="text-emerald-700 font-bold underline cursor-pointer"
                  >
                    Conditions Générales d'Utilisation
                  </button>{' '}
                  et la Charte Déontologique BizBooster.
                </span>
              </label>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Finalisation du compte...</span>
                  </>
                ) : (
                  <>
                    <span>Finaliser mon Inscription & Accéder</span>
                    <CheckCircle2 className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* 6. ÉTAPE 4 MOT DE PASSE OUBLIÉ */}
          {authMode === 'FORGOT_PASSWORD' && stage === 4 && (
            <form onSubmit={handleCompleteResetPassword} className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs p-3 rounded-xl flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Votre identité a été vérifiée par SMS. Veuillez définir votre nouveau mot de passe.</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Nouveau mot de passe (min. 6 caractères)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nouveau mot de passe"
                    className="w-full pl-10 pr-10 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    required
                    minLength={6}
                    autoFocus
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Confirmer le nouveau mot de passe
                </label>
                <div className="relative">
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirmez le nouveau mot de passe"
                    className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                    required
                    minLength={6}
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold py-3.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Mise à jour en cours...</span>
                  </>
                ) : (
                  <>
                    <span>Enregistrer mon nouveau mot de passe</span>
                    <CheckCircle2 className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>

      <CguModal
        isOpen={showCguModal}
        onClose={() => setShowCguModal(false)}
        onAccept={() => {
          setTermsAccepted(true);
          setShowCguModal(false);
        }}
        showAcceptButton
      />
    </div>
  );
};
