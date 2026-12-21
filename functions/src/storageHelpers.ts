import { getStorage } from "firebase-admin/storage";

const DEFAULT_ALLOWED_FOLDERS = ["ads", "cvs", "videos", "kyc", "business_verifications", "company_logos"];

/**
 * Retourne la liste blanche des buckets Storage du projet.
 */
export function getProjectStorageBuckets(): string[] {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "bizbooster-gabon";
  const buckets = new Set<string>([
    `${projectId}.appspot.com`,
    `${projectId}.firebasestorage.app`,
    "bizbooster-gabon.appspot.com",
    "bizbooster-gabon.firebasestorage.app",
  ]);
  if (process.env.FIREBASE_STORAGE_BUCKET) {
    buckets.add(process.env.FIREBASE_STORAGE_BUCKET);
  }
  try {
    const defaultBucket = getStorage().bucket().name;
    if (defaultBucket) buckets.add(defaultBucket);
  } catch {
    // Ignore outside initialized admin app (unit tests)
  }
  return Array.from(buckets);
}

/**
 * Extrait et valide un chemin Storage appartenant uniquement au bucket du projet
 * et aux dossiers autorisés (et optionnellement à un propriétaire précis).
 * Rejette tout bucket tiers, URL externe ou traversée de chemin (`..`).
 */
export function extractOwnedStoragePath(
  urlOrPath: unknown,
  expectedOwnerUid?: string,
  allowedFolders: string[] = DEFAULT_ALLOWED_FOLDERS
): string | null {
  if (typeof urlOrPath !== "string") return null;
  const trimmed = urlOrPath.trim();
  if (!trimmed) return null;

  let objectPath: string | null = null;

  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    // Chemin relatif direct (ex: "kyc/uid/file.jpg")
    objectPath = trimmed.replace(/^\/+/, "");
  } else {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") return null;
      const allowedBuckets = getProjectStorageBuckets();

      if (allowedBuckets.includes(parsed.hostname)) {
        objectPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      } else if (parsed.hostname === "firebasestorage.googleapis.com") {
        const match = parsed.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
        if (match && allowedBuckets.includes(match[1])) {
          objectPath = decodeURIComponent(match[2]);
        }
      } else if (
        parsed.hostname === "storage.googleapis.com" ||
        parsed.hostname === "storage.cloud.google.com"
      ) {
        const cleanPath = parsed.pathname.replace(/^\/+/, "");
        const slashIdx = cleanPath.indexOf("/");
        if (slashIdx > 0) {
          const bucketName = cleanPath.slice(0, slashIdx);
          if (allowedBuckets.includes(bucketName)) {
            objectPath = decodeURIComponent(cleanPath.slice(slashIdx + 1));
          }
        }
      }
    } catch {
      return null;
    }
  }

  if (!objectPath || objectPath.includes("..")) return null;
  const segments = objectPath.split("/").filter(Boolean);
  if (segments.length < 3) return null;

  const [folder, ownerUid] = segments;
  if (!allowedFolders.includes(folder)) return null;
  if (expectedOwnerUid && ownerUid !== expectedOwnerUid) return null;

  return objectPath;
}

/**
 * Supprime en toute sécurité une liste d'URLs/chemins appartenant au propriétaire dans le bucket du projet.
 */
export async function deleteOwnedStorageFiles(
  urlsOrPaths: unknown[],
  expectedOwnerUid?: string,
  allowedFolders: string[] = ["ads", "cvs", "videos"]
): Promise<void> {
  if (!urlsOrPaths.length) return;
  const bucket = getStorage().bucket();
  const seen = new Set<string>();

  for (const item of urlsOrPaths) {
    const objectPath = extractOwnedStoragePath(item, expectedOwnerUid, allowedFolders);
    if (!objectPath || seen.has(objectPath)) continue;
    seen.add(objectPath);
    try {
      await bucket.file(objectPath).delete({ ignoreNotFound: true });
    } catch (err) {
      console.warn(`[storageHelpers] Échec suppression ${objectPath}:`, err);
    }
  }
}

