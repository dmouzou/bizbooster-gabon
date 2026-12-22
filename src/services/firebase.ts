import { initializeApp } from 'firebase/app';
import {
  clearIndexedDbPersistence,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';

const REQUIRED_FIREBASE_ENV_VARS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

for (const envKey of REQUIRED_FIREBASE_ENV_VARS) {
  if (!import.meta.env[envKey]) {
    throw new Error(
      `[CRITICAL CONFIG ERROR] Variable d'environnement Firebase manquante : ${envKey}. ` +
      `Vérifiez votre fichier .env.local ou les variables d'environnement de déploiement.`
    );
  }
}

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});
export const auth = getAuth(app);
// Point 3: Force Firebase Auth and reCAPTCHA to French
auth.languageCode = 'fr';
export const storage = getStorage(app);
export const functions = getFunctions(app, 'us-central1');

/**
 * Purge le cache persistant IndexedDB Firestore lors d'une déconnexion explicite
 * ou d'une suppression de compte (appareil partagé / cybercafé).
 * À appeler juste avant un rechargement complet de la page.
 */
export async function clearLocalFirestoreCache(): Promise<void> {
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    // Non bloquant si un autre onglet détient le verrou IndexedDB ou si déjà fermé
  }
}
