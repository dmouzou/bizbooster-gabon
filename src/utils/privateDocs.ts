import { getBlob, ref, uploadBytes } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { functions, storage } from '../services/firebase';
import { isValidStorageUrl } from './ads';
import { CvVisibility } from '../types';

export type PrivateDocFolder = 'kyc' | 'cvs' | 'business_verifications';

const PRIVATE_DOC_REGEX = /^(kyc|cvs|business_verifications)\/[A-Za-z0-9_-]{3,128}\/[^/]+$/;

/**
 * Vérifie qu'une référence documentaire est soit un chemin relatif Storage privé autorisé,
 * soit une URL Firebase/Google Cloud Storage officielle du projet (compatibilité ascendante).
 */
export function isValidPrivateDocumentRef(
  value?: string | null,
  allowedFolders: PrivateDocFolder[] = ['kyc', 'cvs', 'business_verifications']
): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('..')) return false;

  const match = trimmed.match(PRIVATE_DOC_REGEX);
  if (match) {
    return allowedFolders.includes(match[1] as PrivateDocFolder);
  }
  return isValidStorageUrl(trimmed);
}

/**
 * Valide une URL externe facultative de portail de candidature Employeur (https:// uniquement).
 */
export function sanitizeHttpsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Détermine le MIME type exact d'un document bureautique / justificatif avant envoi Storage.
 */
export function resolveDocumentContentType(file: File): string {
  const name = (file.name || '').toLowerCase();
  if (file.type && file.type !== 'application/octet-stream') {
    return file.type;
  }
  if (name.endsWith('.pdf')) return 'application/pdf';
  if (name.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (name.endsWith('.doc')) return 'application/msword';
  if (name.endsWith('.md')) return 'text/markdown';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

/**
 * Téléverse un document privé dans Firebase Storage et retourne uniquement son `storagePath`
 * (jamais de token permanent via `getDownloadURL`), garantissant le contrôle d'accès serveur.
 */
export async function uploadPrivateDocument(
  file: File | Blob,
  folder: PrivateDocFolder,
  uid: string,
  originalFileName?: string
): Promise<string> {
  const cleanName = (originalFileName || (file instanceof File ? file.name : 'document.jpg'))
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  const randomPrefix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const storagePath = `${folder}/${uid}/${randomPrefix}_${cleanName}`;
  const storageRef = ref(storage, storagePath);

  const contentType =
    file instanceof File
      ? resolveDocumentContentType(file)
      : file.type || 'image/jpeg';

  await uploadBytes(storageRef, file, {
    contentType,
    cacheControl: 'private, max-age=3600',
  });

  return storagePath;
}

/**
 * Extrait un chemin relatif Storage depuis une référence relative ou une URL Firebase/GCS du projet.
 */
function extractPrivateObjectPath(
  pathOrUrl: string,
  allowedFolder: PrivateDocFolder
): string | null {
  const trimmed = pathOrUrl.trim();
  if (!trimmed || trimmed.includes('..')) return null;
  const directMatch = trimmed.match(PRIVATE_DOC_REGEX);
  if (directMatch && directMatch[1] === allowedFolder) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname === 'firebasestorage.googleapis.com') {
      const m = parsed.pathname.match(/^\/v0\/b\/[^/]+\/o\/(.+)$/);
      if (m) {
        const decoded = decodeURIComponent(m[1]);
        if (decoded.startsWith(`${allowedFolder}/`) && !decoded.includes('..')) {
          return decoded;
        }
      }
    } else if (
      parsed.hostname === 'storage.googleapis.com' ||
      parsed.hostname === 'storage.cloud.google.com'
    ) {
      const clean = parsed.pathname.replace(/^\/+/, '');
      const idx = clean.indexOf('/');
      if (idx > 0) {
        const decoded = decodeURIComponent(clean.slice(idx + 1));
        if (decoded.startsWith(`${allowedFolder}/`) && !decoded.includes('..')) {
          return decoded;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Demande une URL signée éphémère (15 min) auprès du serveur pour afficher ou télécharger un document privé.
 * Si la signature côté serveur échoue (ex: droit IAM signBlob manquant sur Cloud Run),
 * tente un téléchargement sécurisé direct via Firebase Storage SDK (protégé par storage.rules) en repli.
 */
export async function resolveSignedDocumentUrl(params: {
  pathOrUrl: string;
  folder: PrivateDocFolder;
  adId?: string;
  applicationId?: string;
}): Promise<string> {
  const { pathOrUrl, folder, adId, applicationId } = params;
  if (!pathOrUrl) {
    throw new Error('Chemin de document manquant.');
  }
  if (pathOrUrl.startsWith('data:') || pathOrUrl.startsWith('blob:')) {
    return pathOrUrl;
  }

  let serverErr: unknown = null;
  try {
    const fn = httpsCallable<
      { pathOrUrl: string; folder: PrivateDocFolder; adId?: string; applicationId?: string },
      { signedUrl?: string; dataUrl?: string; contentType?: string; objectPath: string; expiresInSeconds: number }
    >(functions, 'getSignedDocumentUrl');

    const res = await fn({
      pathOrUrl,
      folder,
      ...(adId ? { adId } : {}),
      ...(applicationId ? { applicationId } : {}),
    });
    if (res.data?.signedUrl) {
      return res.data.signedUrl;
    }
    if (res.data?.dataUrl) {
      const commaIdx = res.data.dataUrl.indexOf(',');
      if (commaIdx > 0) {
        const header = res.data.dataUrl.slice(0, commaIdx);
        const base64 = res.data.dataUrl.slice(commaIdx + 1);
        const mimeMatch = header.match(/data:([^;]+);base64/);
        const mimeType = res.data.contentType || mimeMatch?.[1] || 'application/octet-stream';
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
      }
      return res.data.dataUrl;
    }
  } catch (err) {
    serverErr = err;
    console.warn('[privateDocs] getSignedDocumentUrl failed, trying Storage SDK fallback:', err);
  }

  // Repli sécurisé direct via Storage SDK (protégé par storage.rules : propriétaire ou admin)
  const objectPath = extractPrivateObjectPath(pathOrUrl, folder);
  if (objectPath) {
    try {
      const blob = await getBlob(ref(storage, objectPath));
      return URL.createObjectURL(blob);
    } catch (storageErr: any) {
      const code = storageErr?.code || '';
      const serverCode = (serverErr as any)?.code || '';
      if (code === 'storage/object-not-found' || serverCode === 'functions/not-found') {
        throw new Error('Fichier introuvable dans Firebase Storage (l’envoi a peut-être échoué ou le fichier a été supprimé).');
      }
      if (code === 'storage/unauthorized' || serverCode === 'functions/permission-denied') {
        throw new Error('Accès refusé à ce document privé.');
      }
      throw new Error(
        storageErr?.message ||
          (serverErr as any)?.message ||
          "Impossible d'obtenir un lien d'accès sécurisé."
      );
    }
  }

  throw new Error(
    (serverErr as any)?.message || "Impossible d'obtenir un lien d'accès sécurisé."
  );
}

export const CV_VISIBILITY_OPTIONS: Array<{
  value: CvVisibility;
  label: string;
  description: string;
}> = [
  {
    value: 'SIGNED_IN',
    label: 'Utilisateurs connectés uniquement',
    description: 'Par défaut : seuls les membres inscrits et connectés peuvent télécharger votre CV.',
  },
  {
    value: 'EMPLOYERS_ONLY',
    label: 'Employeurs / Entreprises vérifiés uniquement',
    description: 'Confidentialité renforcée : réservé aux comptes Employeurs / Entreprises approuvés.',
  },
  {
    value: 'PUBLIC',
    label: 'Visible par tous (Public)',
    description: 'Tout visiteur consultant votre annonce (même non connecté) peut télécharger votre CV.',
  },
];

/**
 * Agrège et déduplique jusqu'à 3 numéros de téléphone d'une annonce.
 */
export function getAdContactPhones(ad: {
  contactPhone?: string;
  contactPhones?: string[];
}): string[] {
  const list: string[] = [];
  const seenDigits = new Set<string>();
  const raw = [...(Array.isArray(ad.contactPhones) ? ad.contactPhones : []), ad.contactPhone || ''];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 8) continue;
    if (seenDigits.has(digits)) continue;
    seenDigits.add(digits);
    list.push(trimmed);
    if (list.length >= 3) break;
  }
  return list;
}
