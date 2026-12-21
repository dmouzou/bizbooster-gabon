import { FirebaseApp } from 'firebase/app';
import {
  AppCheck,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  setTokenAutoRefreshEnabled,
} from 'firebase/app-check';

let initializedInstance: AppCheck | null = null;
let initializedSiteKey = '';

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

  const envKey = (import.meta as any)?.env?.VITE_FIREBASE_APP_CHECK_SITE_KEY;
  const resolvedKey = (siteKeyFromConfig || (typeof envKey === 'string' ? envKey : '') || '').trim();

  if (!enabled || !resolvedKey) {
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
    } else {
      if (initializedSiteKey !== resolvedKey) {
        console.info(
          '[AppCheck] Clé reCAPTCHA Enterprise mise à jour — un rechargement appliquera la nouvelle clé.'
        );
      }
      setTokenAutoRefreshEnabled(initializedInstance, true);
    }
  } catch (err) {
    console.warn('[AppCheck] Initialisation impossible:', err);
  }
}
