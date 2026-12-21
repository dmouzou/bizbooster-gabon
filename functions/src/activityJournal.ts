import {FieldValue, Firestore, Transaction} from "firebase-admin/firestore";

export type ActivityCategory =
  | "MODERATION"
  | "KYC"
  | "REPORTS"
  | "ACCOUNTS"
  | "PAYMENTS"
  | "PROMOTIONS"
  | "SYSTEM"
  | "ADS"
  | "SECURITY";

export type ActivitySource = "ADMIN_PANEL" | "SITE";
export type ActivitySeverity = "INFO" | "WARNING" | "CRITICAL";

export interface ActivityLogInput {
  action: string;
  category: ActivityCategory;
  source: ActivitySource;
  severity?: ActivitySeverity;
  sensitive?: boolean;
  summary: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  actorPhone?: string | null;
  actorEmail?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Nettoie un objet metadata pour Firestore (supprime les valeurs undefined).
 */
function sanitizeMetadata(
  raw?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  try {
    return JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function buildActivityPayload(entry: ActivityLogInput) {
  const cleanMeta = sanitizeMetadata(entry.metadata);
  return {
    action: entry.action,
    category: entry.category,
    source: entry.source,
    severity: entry.severity || "INFO",
    sensitive: Boolean(entry.sensitive),
    summary: String(entry.summary || entry.action).slice(0, 500),
    actorId: entry.actorId || null,
    actorName: entry.actorName || null,
    actorRole: entry.actorRole || null,
    actorPhone: entry.actorPhone || null,
    actorEmail: entry.actorEmail || null,
    targetType: entry.targetType || null,
    targetId: entry.targetId || null,
    targetLabel: entry.targetLabel || null,
    reason: entry.reason ? String(entry.reason).slice(0, 500) : null,
    ...(cleanMeta ? {metadata: cleanMeta} : {}),
    createdAt: new Date().toISOString(),
    timestamp: FieldValue.serverTimestamp(),
  };
}

/**
 * Écrit une entrée d'activité dans une transaction Firestore atomique.
 */
export function txWriteActivityLog(
  tx: Transaction,
  db: Firestore,
  entry: ActivityLogInput
): void {
  const ref = db.collection("activity_logs").doc();
  tx.set(ref, buildActivityPayload(entry));
}

/**
 * Écrit une entrée d'activité hors transaction (best-effort : ne jette pas d'erreur bloquante).
 */
export async function safeWriteActivityLog(
  db: Firestore,
  entry: ActivityLogInput
): Promise<void> {
  try {
    let enriched = entry;
    if (entry.actorId && (!entry.actorName || !entry.actorRole)) {
      try {
        const actorSnap = await db.collection("users").doc(entry.actorId).get();
        if (actorSnap.exists) {
          const u = actorSnap.data() || {};
          enriched = {
            ...entry,
            actorName: entry.actorName || (u.name as string) || null,
            actorRole: entry.actorRole || (u.role as string) || null,
            actorPhone:
              entry.actorPhone ||
              (u.contactPhone as string) ||
              (u.phoneNumber as string) ||
              null,
            actorEmail: entry.actorEmail || (u.email as string) || null,
          };
        }
      } catch {
        // Ignorer l'enrichissement en cas d'erreur de lecture
      }
    }
    await db.collection("activity_logs").add(buildActivityPayload(enriched));
  } catch (err) {
    console.warn("[activityJournal] Échec écriture activity_logs:", err);
  }
}
