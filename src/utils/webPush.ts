import { FirebaseApp } from 'firebase/app';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../services/firebase';

const FCM_TOKEN_STORAGE_KEY = 'bizbooster_fcm_token_v1';

export function getStoredFcmToken(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const val = window.localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
    return val && val.length >= 20 ? val : undefined;
  } catch {
    return undefined;
  }
}

export function setStoredFcmToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserPushSupported()) return 'unsupported';
  return Notification.permission;
}

export function isBrowserPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator
  );
}

async function waitForActiveServiceWorker(reg: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (reg.active && reg.active.state === 'activated') {
    return reg;
  }
  const worker = reg.installing || reg.waiting || reg.active;
  if (!worker) return reg;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve(); // ne pas bloquer indéfiniment
    }, 8000);
    const onStateChange = () => {
      if (worker.state === 'activated') {
        clearTimeout(timer);
        worker.removeEventListener('statechange', onStateChange);
        resolve();
      } else if (worker.state === 'redundant') {
        clearTimeout(timer);
        worker.removeEventListener('statechange', onStateChange);
        reject(new Error('Le Service Worker de notifications a été interrompu.'));
      }
    };
    worker.addEventListener('statechange', onStateChange);
  });
  return reg;
}

async function requestBrowserNotificationPermission(): Promise<NotificationPermission> {
  try {
    const result = Notification.requestPermission();
    if (result && typeof (result as Promise<NotificationPermission>).then === 'function') {
      return await result;
    }
    return await new Promise<NotificationPermission>((resolve) => {
      Notification.requestPermission((perm) => resolve(perm));
    });
  } catch {
    return Notification.permission;
  }
}

/**
 * Demande la permission de notifications uniquement sur action explicite de l'utilisateur
 * (abonnement à une alerte ou interrupteur dans le profil), enregistre le service de fond,
 * attend son activation complète, et transmet l'autorisation au serveur.
 */
export async function enableFcmWebPush(
  app: FirebaseApp,
  vapidKey?: string
): Promise<{ enabled: boolean; reason?: string; token?: string }> {
  if (!isBrowserPushSupported()) {
    return {
      enabled: false,
      reason: 'Les notifications ne sont pas disponibles sur cet appareil. Vous recevrez vos alertes dans l’application.',
    };
  }

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      enabled: false,
      reason: 'Les notifications ne sont pas disponibles sur cette connexion. Vous recevrez vos alertes dans l’application.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await requestBrowserNotificationPermission();
  }
  // Relire l'état réel au cas où l'utilisateur vient de l'autoriser dans les réglages du navigateur
  if (permission !== 'granted') {
    permission = Notification.permission;
  }
  if (permission !== 'granted') {
    return {
      enabled: false,
      reason:
        permission === 'denied'
          ? 'Les notifications sont bloquées par votre navigateur. Autorisez-les dans les paramètres du site puis réessayez. En attendant, vous recevrez vos alertes dans l’application.'
          : 'Autorisez les notifications dans votre navigateur pour les recevoir ici. En attendant, vous recevrez vos alertes dans l’application.',
    };
  }

  const resolvedVapidKey = (
    vapidKey ||
    (import.meta as any)?.env?.VITE_FIREBASE_VAPID_KEY ||
    ''
  ).trim();

  if (!resolvedVapidKey) {
    return {
      enabled: false,
      reason:
        "Les notifications sur cet appareil sont momentanément indisponibles. Vous continuerez à recevoir toutes vos alertes dans l’application.",
    };
  }

  try {
    const opts = app.options;
    const swParams = new URLSearchParams({
      apiKey: String(opts.apiKey || ''),
      projectId: String(opts.projectId || ''),
      messagingSenderId: String(opts.messagingSenderId || ''),
      appId: String(opts.appId || ''),
    });

    const swReg = await navigator.serviceWorker.register(
      `/firebase-messaging-sw.js?${swParams.toString()}`,
      { scope: '/firebase-cloud-messaging-push-scope' }
    );
    await waitForActiveServiceWorker(swReg);

    const { getMessaging, getToken } = await import('firebase/messaging');
    const messaging = getMessaging(app);

    let token: string | null = null;
    try {
      token = await getToken(messaging, {
        vapidKey: resolvedVapidKey,
        serviceWorkerRegistration: swReg,
      });
    } catch (firstErr: any) {
      const msg = String(firstErr?.message || '');
      // En cas d'abonnement push obsolète ou modifié : purge puis 1 nouvelle tentative propre
      if (
        msg.toLowerCase().includes('push service error') ||
        firstErr?.name === 'AbortError' ||
        firstErr?.name === 'InvalidStateError'
      ) {
        try {
          const existingSub = await swReg.pushManager.getSubscription();
          if (existingSub) {
            await existingSub.unsubscribe();
          }
        } catch {
          // ignore unsubscribe failure
        }
        await new Promise((r) => setTimeout(r, 350));
        token = await getToken(messaging, {
          vapidKey: resolvedVapidKey,
          serviceWorkerRegistration: swReg,
        });
      } else {
        throw firstErr;
      }
    }

    if (!token) {
      return {
        enabled: false,
        reason:
          "Impossible d’activer les notifications sur cet appareil pour le moment. Vous recevrez vos alertes dans l’application.",
      };
    }

    const registerFn = httpsCallable<{ token: string }, { success: boolean }>(
      functions,
      'registerFcmToken'
    );
    await registerFn({ token });
    setStoredFcmToken(token);
    return { enabled: true, token };
  } catch (err: any) {
    console.warn('[WebPush] Activation impossible:', err);
    return {
      enabled: false,
      reason:
        "Impossible d’activer les notifications sur cet appareil pour le moment. Vous recevrez vos alertes dans l’application.",
    };
  }
}

export async function disableFcmWebPush(
  token?: string,
  options?: { disablePreference?: boolean; allDevices?: boolean }
): Promise<void> {
  // ANOM-06 : Utiliser par défaut le token de l'appareil courant pour ne jamais
  // désinscrire les autres appareils de l'utilisateur lors d'une déconnexion.
  const deviceToken = token || getStoredFcmToken();
  try {
    const fn = httpsCallable<
      { token?: string; disablePreference?: boolean; allDevices?: boolean },
      { success: boolean }
    >(functions, 'unregisterFcmToken');
    await fn({
      token: deviceToken,
      disablePreference: options?.disablePreference ?? true,
      allDevices: options?.allDevices === true,
    });
    if (deviceToken && !options?.allDevices) {
      setStoredFcmToken(null);
    }
  } catch (err) {
    console.warn('[WebPush] Désactivation:', err);
  }
}

/**
 * Écoute les notifications reçues lorsque l'application est ouverte au premier plan
 * et les transmet à l'interface sans exposer de détails techniques.
 */
export async function subscribeForegroundPush(
  app: FirebaseApp,
  onPayload: (payload: {
    title: string;
    body: string;
    notifId?: string;
    data?: Record<string, string>;
  }) => void
): Promise<() => void> {
  if (!isBrowserPushSupported() || Notification.permission !== 'granted') {
    return () => {};
  }
  try {
    const { getMessaging, onMessage, isSupported } = await import('firebase/messaging');
    const supported = await isSupported();
    if (!supported) return () => {};
    const messaging = getMessaging(app);
    return onMessage(messaging, (payload) => {
      const data = payload?.data || {};
      const title = data.title || payload?.notification?.title || 'BIZBOOSTER Gabon';
      const body = data.body || payload?.notification?.body || 'Vous avez une nouvelle notification.';
      onPayload({ title, body, notifId: data.notifId, data });
    });
  } catch (err) {
    console.warn('[WebPush] Écoute premier plan indisponible:', err);
    return () => {};
  }
}
