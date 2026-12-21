import { doc, setDoc, increment } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from './firebase';
import { Ad, UserProfile } from '../types';

export interface ExactStorageFolderMetric {
  bytes: number;
  count: number;
}

export interface ExactStorageMetrics {
  totalBytes: number;
  totalFiles: number;
  byFolder: Record<string, ExactStorageFolderMetric>;
  measuredAt: string;
}

export interface FirebaseQuotaComparison {
  // SMS OTP (Infobip — suivi exact)
  smsSentToday: number;
  smsSentAllTime: number;

  // Firebase Storage (volume réel du bucket)
  totalStorageBytes: number;
  totalStorageGB: number;
  totalStorageFiles: number;
  isExactStorageMeasured: boolean;
  storageMeasuredAt: string | null;
  storageByFolder: Record<string, ExactStorageFolderMetric>;
  storageFreeTierGB: number; // 5.0 GB
  storageExcessGB: number;
  storageExtraUnitPriceUSD: number; // $0.026 / GB / mois
  storageAccruedCostUSD: number;
  storageAccruedCostFCFA: number;
  isStorageQuotaExceeded: boolean;

  // Total Download Requests & Bandwidth (suivi quotidien + cumul)
  totalDownloadRequests: number;
  totalDownloadBandwidthGB: number;
  totalDownloadRequestsAllTime: number;
  totalDownloadBandwidthAllTimeGB: number;
  downloadFreeTierOpsPerDay: number; // 50 000 requêtes / jour
  downloadFreeTierBandwidthGB: number; // 1.0 GB / jour
  downloadExcessGB: number;
  downloadExtraUnitPriceUSD: number;
  downloadAccruedCostUSD: number;
  downloadAccruedCostFCFA: number;
  isDownloadQuotaExceeded: boolean;

  // Global Accrued Costs (Firebase Storage & Bande passante)
  totalAccruedCostUSD: number;
  totalAccruedCostFCFA: number;
  isAnyQuotaExceeded: boolean;
  alerts: string[];
}

export const DEFAULT_QUOTA_COMPARISON: FirebaseQuotaComparison = {
  smsSentToday: 0,
  smsSentAllTime: 0,

  totalStorageBytes: 0,
  totalStorageGB: 0,
  totalStorageFiles: 0,
  isExactStorageMeasured: false,
  storageMeasuredAt: null,
  storageByFolder: {},
  storageFreeTierGB: 5.0,
  storageExcessGB: 0,
  storageExtraUnitPriceUSD: 0.026,
  storageAccruedCostUSD: 0,
  storageAccruedCostFCFA: 0,
  isStorageQuotaExceeded: false,

  totalDownloadRequests: 0,
  totalDownloadBandwidthGB: 0,
  totalDownloadRequestsAllTime: 0,
  totalDownloadBandwidthAllTimeGB: 0,
  downloadFreeTierOpsPerDay: 50000,
  downloadFreeTierBandwidthGB: 1.0,
  downloadExcessGB: 0,
  downloadExtraUnitPriceUSD: 0.12,
  downloadAccruedCostUSD: 0,
  downloadAccruedCostFCFA: 0,
  isDownloadQuotaExceeded: false,

  totalAccruedCostUSD: 0,
  totalAccruedCostFCFA: 0,
  isAnyQuotaExceeded: false,
  alerts: [],
};

const FCFA_EXCHANGE_RATE = 615; // 1 USD ≈ 615 FCFA (XAF)

// Local storage keys
const SMS_SENT_TODAY_KEY = 'bizbooster_sms_sent_today';
const SMS_SENT_DATE_KEY = 'bizbooster_sms_sent_date';
const SMS_SENT_ALL_TIME_KEY = 'bizbooster_sms_sent_all_time';
const DOWNLOAD_REQUESTS_KEY = 'bizbooster_download_requests_count';
const DOWNLOAD_BANDWIDTH_BYTES_KEY = 'bizbooster_download_bandwidth_bytes';

/**
 * Calcule la date du jour au fuseau horaire du Gabon (UTC+1, Africa/Libreville).
 * Calculée dynamiquement au rendu et non à l'import de module.
 */
export function getTodayString(d = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Libreville' }).format(d);
  } catch {
    return d.toISOString().split('T')[0];
  }
}

/**
 * Numéros de téléphone de test (fournisseur téléphone Firebase désactivé).
 */
export const FIREBASE_TEST_PHONE_NUMBERS: string[] = [];

export function isFirebaseTestPhoneNumber(phone?: string): boolean {
  if (!phone) return false;
  const clean = phone.replace(/[^0-9+]/g, '');
  const digits = clean.replace(/[^0-9]/g, '');

  return FIREBASE_TEST_PHONE_NUMBERS.some(
    (testNum) => clean === testNum || digits === testNum.replace(/[^0-9]/g, '')
  );
}

/**
 * Enregistre un envoi de SMS OTP.
 */
export async function trackSmsSent(phoneNumber?: string): Promise<{ today: number; allTime: number }> {
  if (isFirebaseTestPhoneNumber(phoneNumber)) {
    const currentToday = Number(localStorage.getItem(SMS_SENT_TODAY_KEY) || '0');
    const currentAllTime = Number(localStorage.getItem(SMS_SENT_ALL_TIME_KEY) || '0');
    return { today: currentToday, allTime: currentAllTime };
  }

  const today = getTodayString();
  const finalToday = Number(localStorage.getItem(SMS_SENT_TODAY_KEY) || '0') + 1;
  const finalAllTime = Number(localStorage.getItem(SMS_SENT_ALL_TIME_KEY) || '0') + 1;

  try {
    const recordFn = httpsCallable<{ phoneNumber?: string }, { success: boolean }>(
      functions,
      'recordSmsSent'
    );
    await recordFn({ phoneNumber });
  } catch (err) {
    console.warn('Could not sync SMS metric to Firestore via server function:', err);
  }

  localStorage.setItem(SMS_SENT_DATE_KEY, today);
  localStorage.setItem(SMS_SENT_TODAY_KEY, String(finalToday));
  localStorage.setItem(SMS_SENT_ALL_TIME_KEY, String(finalAllTime));
  window.dispatchEvent(new Event('bizbooster_metric_updated'));

  return { today: finalToday, allTime: finalAllTime };
}

/**
 * Enregistre une requête de téléchargement (CV, fiche de poste, justificatif, export)
 * avec compteur quotidien (Africa/Libreville) et cumul global.
 */
export async function trackDownloadRequest(estimatedBytes = 0): Promise<number> {
  const safeBytes = Number.isFinite(estimatedBytes) && estimatedBytes > 0 ? Math.round(estimatedBytes) : 0;
  const today = getTodayString();
  const currentRequests = Number(localStorage.getItem(DOWNLOAD_REQUESTS_KEY) || '0');
  const nextRequests = currentRequests + 1;
  localStorage.setItem(DOWNLOAD_REQUESTS_KEY, String(nextRequests));

  const currentBytes = Number(localStorage.getItem(DOWNLOAD_BANDWIDTH_BYTES_KEY) || '0');
  const nextBytes = currentBytes + safeBytes;
  localStorage.setItem(DOWNLOAD_BANDWIDTH_BYTES_KEY, String(nextBytes));

  try {
    const metricsRef = doc(db, 'system_counters', 'scalability_metrics');
    await setDoc(
      metricsRef,
      {
        downloadTodayDate: today,
        totalDownloadRequests: increment(1),
        totalDownloadBandwidthBytes: increment(safeBytes),
        lastDownloadAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Could not sync download metric to Firestore:', err);
  }

  window.dispatchEvent(new Event('bizbooster_metric_updated'));
  return nextRequests;
}

/**
 * Réinitialise le compteur de téléchargements et de bande passante à 0.
 */
export async function resetDownloadCounters(): Promise<{ requests: number; bytes: number }> {
  const today = getTodayString();
  localStorage.setItem(DOWNLOAD_REQUESTS_KEY, '0');
  localStorage.setItem(DOWNLOAD_BANDWIDTH_BYTES_KEY, '0');

  try {
    const metricsRef = doc(db, 'system_counters', 'scalability_metrics');
    await setDoc(
      metricsRef,
      {
        downloadTodayDate: today,
        totalDownloadRequests: 0,
        totalDownloadBandwidthBytes: 0,
        lastDownloadResetAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Could not reset download metrics in Firestore:', err);
  }

  window.dispatchEvent(new Event('bizbooster_metric_updated'));
  return { requests: 0, bytes: 0 };
}

/**
 * Mesure exacte côté serveur (Super Admin) du volume réel occupé dans Firebase Storage.
 */
export async function fetchExactStorageMetrics(): Promise<ExactStorageMetrics> {
  const fn = httpsCallable<Record<string, never>, ExactStorageMetrics>(
    functions,
    'getBucketStorageMetrics'
  );
  const res = await fn({});
  return res.data;
}

/**
 * Retourne 0 tant que la mesure exacte serveur n'est pas disponible (aucune estimation fictive).
 */
export function calculateTotalStorageBytes(_ads: Ad[], _users: UserProfile[] = []): number {
  return 0;
}

/**
 * Réinitialise le compteur de SMS à 0.
 */
export async function resetSmsCounters(): Promise<{ today: number; allTime: number }> {
  const today = getTodayString();
  localStorage.setItem(SMS_SENT_DATE_KEY, today);
  localStorage.setItem(SMS_SENT_TODAY_KEY, '0');
  localStorage.setItem(SMS_SENT_ALL_TIME_KEY, '0');

  try {
    const metricsRef = doc(db, 'system_counters', 'scalability_metrics');
    await setDoc(
      metricsRef,
      {
        lastSmsResetAt: new Date().toISOString(),
        todayDate: today,
        smsSentToday: 0,
        smsSentAllTime: 0,
      },
      { merge: true }
    );
  } catch {
    // ignore
  }

  window.dispatchEvent(new Event('bizbooster_metric_updated'));
  return { today: 0, allTime: 0 };
}

/**
 * Génère le comparatif exact avec les quotas inclus Firebase (Stockage & Bande passante)
 * et les envois réels SMS OTP (Infobip).
 */
export function getFirebaseQuotaComparison(
  _ads: Ad[],
  _users: UserProfile[] = [],
  liveMetrics?: {
    smsSentToday?: number;
    smsSentAllTime?: number;
    totalDownloadRequests?: number;
    totalDownloadBandwidthBytes?: number;
    totalDownloadRequestsAllTime?: number;
    totalDownloadBandwidthBytesAllTime?: number;
  },
  exactStorage?: ExactStorageMetrics | null
): FirebaseQuotaComparison {
  const today = getTodayString();
  const savedDate = localStorage.getItem(SMS_SENT_DATE_KEY);

  // 1. SMS OTP (Infobip — priorité aux compteurs Firestore temps réel)
  let smsSentToday = 0;
  let smsSentAllTime = 0;

  if (liveMetrics?.smsSentToday !== undefined) {
    smsSentToday = liveMetrics.smsSentToday;
    smsSentAllTime = liveMetrics.smsSentAllTime ?? 0;
  } else {
    smsSentToday = savedDate === today ? Number(localStorage.getItem(SMS_SENT_TODAY_KEY) || '0') : 0;
    smsSentAllTime = Number(localStorage.getItem(SMS_SENT_ALL_TIME_KEY) || '0');
  }

  // 2. Firebase Storage (mesure serveur exacte du bucket)
  const isExactStorageMeasured = Boolean(exactStorage);
  const totalStorageBytes = exactStorage?.totalBytes ?? 0;
  const totalStorageFiles = exactStorage?.totalFiles ?? 0;
  const storageMeasuredAt = exactStorage?.measuredAt ?? null;
  const storageByFolder = exactStorage?.byFolder ?? {};
  const totalStorageGB = Number((totalStorageBytes / (1024 * 1024 * 1024)).toFixed(3));
  const storageFreeTierGB = 5.0; // 5 Go inclus
  const storageExcessGB = Number(Math.max(0, totalStorageGB - storageFreeTierGB).toFixed(3));
  const storageExtraUnitPriceUSD = 0.026; // $0.026 / Go / mois
  const storageAccruedCostUSD = Number((storageExcessGB * storageExtraUnitPriceUSD).toFixed(3));
  const storageAccruedCostFCFA = Math.round(storageAccruedCostUSD * FCFA_EXCHANGE_RATE);
  const isStorageQuotaExceeded = isExactStorageMeasured && storageExcessGB > 0;

  // 3. Downloads & Operations (suivi quotidien + cumul)
  const totalDownloadRequests = liveMetrics?.totalDownloadRequests ?? 0;
  const bandwidthBytes = liveMetrics?.totalDownloadBandwidthBytes ?? 0;
  const totalDownloadRequestsAllTime = liveMetrics?.totalDownloadRequestsAllTime ?? totalDownloadRequests;
  const allTimeBandwidthBytes = liveMetrics?.totalDownloadBandwidthBytesAllTime ?? bandwidthBytes;

  const totalDownloadBandwidthGB = Number((bandwidthBytes / (1024 * 1024 * 1024)).toFixed(3));
  const totalDownloadBandwidthAllTimeGB = Number((allTimeBandwidthBytes / (1024 * 1024 * 1024)).toFixed(3));
  const downloadFreeTierOpsPerDay = 50000;
  const downloadFreeTierBandwidthGB = 1.0; // 1 Go/jour inclus
  const downloadExcessGB = Number(Math.max(0, totalDownloadBandwidthGB - downloadFreeTierBandwidthGB).toFixed(3));
  const downloadExtraUnitPriceUSD = 0.12; // $0.12 / Go
  const downloadAccruedCostUSD = Number((downloadExcessGB * downloadExtraUnitPriceUSD).toFixed(3));
  const downloadAccruedCostFCFA = Math.round(downloadAccruedCostUSD * FCFA_EXCHANGE_RATE);
  const isDownloadQuotaExceeded = downloadExcessGB > 0 || totalDownloadRequests > downloadFreeTierOpsPerDay;

  // Total Firebase estimé (hors facturation externe Infobip SMS)
  const totalAccruedCostUSD = Number((storageAccruedCostUSD + downloadAccruedCostUSD).toFixed(2));
  const totalAccruedCostFCFA = Math.round(totalAccruedCostUSD * FCFA_EXCHANGE_RATE);
  const isAnyQuotaExceeded = isStorageQuotaExceeded || isDownloadQuotaExceeded;

  const alerts: string[] = [];
  if (isStorageQuotaExceeded) {
    alerts.push(
      `Quota Cloud Storage dépassé : ${totalStorageGB} Go utilisés (${storageExcessGB} Go excédentaires au-delà des 5 Go gratuits). Frais : $${storageAccruedCostUSD.toFixed(3)} USD.`
    );
  }
  if (isDownloadQuotaExceeded) {
    alerts.push(
      `Bande passante téléchargement quotidienne dépassée : ${totalDownloadBandwidthGB} Go transférés aujourd'hui (${totalDownloadRequests} req).`
    );
  }

  return {
    smsSentToday,
    smsSentAllTime,

    totalStorageBytes,
    totalStorageGB,
    totalStorageFiles,
    isExactStorageMeasured,
    storageMeasuredAt,
    storageByFolder,
    storageFreeTierGB,
    storageExcessGB,
    storageExtraUnitPriceUSD,
    storageAccruedCostUSD,
    storageAccruedCostFCFA,
    isStorageQuotaExceeded,

    totalDownloadRequests,
    totalDownloadBandwidthGB,
    totalDownloadRequestsAllTime,
    totalDownloadBandwidthAllTimeGB,
    downloadFreeTierOpsPerDay,
    downloadFreeTierBandwidthGB,
    downloadExcessGB,
    downloadExtraUnitPriceUSD,
    downloadAccruedCostUSD,
    downloadAccruedCostFCFA,
    isDownloadQuotaExceeded,

    totalAccruedCostUSD,
    totalAccruedCostFCFA,
    isAnyQuotaExceeded,
    alerts,
  };
}
