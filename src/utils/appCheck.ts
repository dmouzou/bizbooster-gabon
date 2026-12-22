import { FirebaseApp } from 'firebase/app';
import {
  AppCheck,
  getToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  setTokenAutoRefreshEnabled,
} from 'firebase/app-check';
import { Firestore, doc, getDoc, getDocFromServer } from 'firebase/firestore';

let initializedInstance: AppCheck | null = null;
let initializedSiteKey = '';
let currentEnabled = false;
let currentSiteKey = '';
let hasConfigBeenSynced = false;
let pendingInitError: string | null = null;

function resolveSiteKey(siteKeyFromConfig?: string): string {
  const envKey = (import.meta as any)?.env?.VITE_FIREBASE_APP_CHECK_SITE_KEY;
  return (siteKeyFromConfig || (typeof envKey === 'string' ? envKey : '') || '').trim();
}

/**
 * Traduit une erreur Firebase App Check / reCAPTCHA Enterprise en diagnostic français clair.
 */
export function formatAppCheckError(err: unknown): { code: string; message: string } {
  const rawCode = String((err as any)?.code || '');
  const rawMessage = String((err as any)?.message || err || '');
  const lower = `${rawCode} ${rawMessage}`.toLowerCase();

  if (lower.includes('recaptcha-error') || lower.includes('no recaptcha')) {
    return {
      code: rawCode || 'appCheck/recaptcha-error',
      message:
        "reCAPTCHA Enterprise n'a pas pu s'exécuter sur ce navigateur/domaine. Vérifiez que la clé est bien une clé reCAPTCHA Enterprise (site web), que le domaine actuel est autorisé dans Google Cloud et qu'aucun bloqueur ne filtre google.com/recaptcha.",
    };
  }

  if (lower.includes('fetch-status-error') || lower.includes('403') || lower.includes('400')) {
    const statusMatch = rawMessage.match(/HTTP status:\s*(\d{3})/i);
    const statusLabel = statusMatch ? ` (HTTP ${statusMatch[1]})` : '';
    return {
      code: rawCode || 'appCheck/fetch-status-error',
      message:
        `Firebase App Check a refusé l'échange du jeton${statusLabel}. Vérifiez dans Firebase Console → App Check que l'application Web est bien enregistrée avec reCAPTCHA Enterprise et exactement la même Site Key, et que les API reCAPTCHA Enterprise / Firebase App Check sont activées.`,
    };
  }

  if (lower.includes('initial-throttle') || lower.includes('throttled')) {
    return {
      code: rawCode || 'appCheck/throttled',
      message:
        "App Check est temporairement bloqué après une erreur de configuration précédente (mise en pause par Firebase). Vérifiez la clé dans Firebase Console → App Check puis réessayez dans un nouvel onglet privé ou après le délai indiqué.",
    };
  }

  if (lower.includes('fetch-network-error') || lower.includes('network')) {
    return {
      code: rawCode || 'appCheck/fetch-network-error',
      message:
        "Connexion instable ou bloquée vers le service anti-robot Firebase App Check. Vérifiez votre connexion internet et réessayez.",
    };
  }

  if (lower.includes('already-initialized')) {
    return {
      code: rawCode || 'appCheck/already-initialized',
      message:
        "Une autre clé App Check est déjà chargée dans cet onglet. Rechargez la page pour appliquer la nouvelle clé.",
    };
  }

  return {
    code: rawCode || 'appCheck/unknown',
    message: rawMessage
      ? `Échec de la vérification anti-robot App Check (${rawMessage}).`
      : "Échec de la vérification anti-robot App Check. Rechargez la page puis réessayez.",
  };
}

/**
 * Initialise ou met à jour Firebase App Check (reCAPTCHA Enterprise) à la volée
 * depuis settings/public_config sans jamais bloquer si la fonctionnalité est désactivée
 * ou si la clé publique n'a pas encore été renseignée par le Super Admin.
 */
export function syncAppCheckRuntime(
  app: FirebaseApp,
  enabled: boolean,
  siteKeyFromConfig?: string
): void {
  if (typeof window === 'undefined') return;

  const resolvedKey = resolveSiteKey(siteKeyFromConfig);
  currentEnabled = enabled;
  currentSiteKey = resolvedKey;
  hasConfigBeenSynced = true;

  if (!enabled || !resolvedKey) {
    pendingInitError = null;
    if (initializedInstance) {
      try {
        setTokenAutoRefreshEnabled(initializedInstance, false);
      } catch {
        // ignore cleanup errors
      }
    }
    return;
  }

  try {
    if (!initializedInstance) {
      initializedInstance = initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(resolvedKey),
        isTokenAutoRefreshEnabled: true,
      });
      initializedSiteKey = resolvedKey;
      pendingInitError = null;
    } else {
      if (initializedSiteKey !== resolvedKey) {
        console.info(
          '[AppCheck] Clé reCAPTCHA Enterprise mise à jour — un rechargement appliquera la nouvelle clé.'
        );
      }
      setTokenAutoRefreshEnabled(initializedInstance, true);
      pendingInitError = null;
    }
  } catch (err) {
    const formatted = formatAppCheckError(err);
    pendingInitError = formatted.message;
    console.warn('[AppCheck] Initialisation impossible:', err);
  }
}

export interface AppCheckReadyResult {
  enabled: boolean;
  ready: boolean;
  token: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * Garantit que la configuration `settings/public_config` est synchronisée, qu'App Check est
 * initialisé si activé, et qu'un jeton valide est réellement disponible avant un appel
 * Cloud Function protégé (évite la race condition et l'omission silencieuse du header
 * `X-Firebase-AppCheck` par le SDK `firebase/functions`).
 */
export async function ensureAppCheckReady(
  app: FirebaseApp,
  db: Firestore,
  options?: { forceRefreshConfig?: boolean; forceRefreshToken?: boolean }
): Promise<AppCheckReadyResult> {
  if (typeof window === 'undefined') {
    return { enabled: false, ready: true, token: null, errorCode: null, errorMessage: null };
  }

  const shouldFetchConfig = !hasConfigBeenSynced || options?.forceRefreshConfig === true;
  if (shouldFetchConfig) {
    try {
      const ref = doc(db, 'settings', 'public_config');
      const snap = await getDocFromServer(ref).catch(() => getDoc(ref));
      const data = snap.exists() ? snap.data() : undefined;
      syncAppCheckRuntime(
        app,
        data?.appCheckEnabled === true,
        typeof data?.appCheckSiteKey === 'string' ? data.appCheckSiteKey : ''
      );
    } catch (err) {
      console.warn('[AppCheck] Lecture settings/public_config impossible:', err);
      // MED-06 : Si App Check n'est pas connu comme actif côté client, ne pas bloquer l'utilisateur
      // hors-cache (le serveur tranchera via verifyDynamicAppCheckIfEnabled).
      if (!hasConfigBeenSynced && !currentEnabled) {
        return {
          enabled: false,
          ready: true,
          token: null,
          errorCode: null,
          errorMessage: null,
        };
      }
    }
  }

  if (!currentEnabled || !currentSiteKey) {
    return { enabled: false, ready: true, token: null, errorCode: null, errorMessage: null };
  }

  if (!initializedInstance) {
    syncAppCheckRuntime(app, currentEnabled, currentSiteKey);
  }

  if (!initializedInstance) {
    return {
      enabled: true,
      ready: false,
      token: null,
      errorCode: 'appCheck/init-failed',
      errorMessage:
        pendingInitError ||
        "Impossible d'initialiser la vérification anti-robot App Check. Rechargez la page puis réessayez.",
    };
  }

  if (initializedSiteKey && initializedSiteKey !== currentSiteKey) {
    return {
      enabled: true,
      ready: false,
      token: null,
      errorCode: 'appCheck/key-changed',
      errorMessage:
        "La clé anti-robot App Check a été mise à jour. Veuillez recharger la page puis réessayer.",
    };
  }

  try {
    const tokenResult = await getToken(initializedInstance, options?.forceRefreshToken === true);
    // Laisse une micro-tâche à ContextProvider de firebase/functions pour récupérer l'instance appCheck
    await Promise.resolve();
    if (!tokenResult?.token) {
      return {
        enabled: true,
        ready: false,
        token: null,
        errorCode: 'appCheck/empty-token',
        errorMessage:
          "Jeton anti-robot App Check vide. Vérifiez votre configuration Firebase App Check et rechargez la page.",
      };
    }
    return {
      enabled: true,
      ready: true,
      token: tokenResult.token,
      errorCode: null,
      errorMessage: null,
    };
  } catch (err) {
    const formatted = formatAppCheckError(err);
    console.error('[AppCheck] Échec obtention jeton:', formatted.code, err);
    return {
      enabled: true,
      ready: false,
      token: null,
      errorCode: formatted.code,
      errorMessage: formatted.message,
    };
  }
}

/**
 * Teste depuis le navigateur (panneau Super Admin) qu'une Site Key reCAPTCHA Enterprise
 * permet bien d'obtenir un jeton Firebase App Check valide avant d'activer la contrainte.
 */
export async function verifyAppCheckKey(
  app: FirebaseApp,
  siteKey: string
): Promise<{ ok: boolean; message: string; code?: string }> {
  const cleanKey = (siteKey || '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      code: 'appCheck/missing-key',
      message: 'Renseignez d’abord votre Site Key reCAPTCHA Enterprise.',
    };
  }

  if (typeof window === 'undefined') {
    return { ok: false, message: 'Test disponible uniquement dans le navigateur.' };
  }

  if (initializedInstance && initializedSiteKey && initializedSiteKey !== cleanKey) {
    return {
      ok: false,
      code: 'appCheck/reload-required',
      message:
        'Une autre clé est déjà chargée dans cet onglet. Enregistrez la nouvelle clé (laissez App Check OFF), rechargez la page, puis relancez le test.',
    };
  }

  try {
    if (!initializedInstance) {
      initializedInstance = initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(cleanKey),
        isTokenAutoRefreshEnabled: currentEnabled,
      });
      initializedSiteKey = cleanKey;
    }

    const res = await getToken(initializedInstance, true);
    if (!currentEnabled) {
      try {
        setTokenAutoRefreshEnabled(initializedInstance, false);
      } catch {
        // ignore cleanup errors
      }
    }
    if (!res?.token) {
      return {
        ok: false,
        code: 'appCheck/empty-token',
        message: "Aucun jeton n'a été retourné par Firebase App Check.",
      };
    }

    return {
      ok: true,
      message:
        `Jeton Firebase App Check obtenu avec succès sur ${window.location.hostname} ! ` +
        "Pensez aussi à vérifier que le domaine public bizboosterstore.com est autorisé sur la clé reCAPTCHA Enterprise.",
    };
  } catch (err) {
    const formatted = formatAppCheckError(err);
    return {
      ok: false,
      code: formatted.code,
      message: `${formatted.message} [code: ${formatted.code}]`,
    };
  }
}
