import {Firestore} from "firebase-admin/firestore";

const GET_ALL_CHUNK_SIZE = 100;
const BATCH_WRITE_LIMIT = 500;

/**
 * Synchronizes incremented view counters from `ad_counters/{adId}` into
 * `ads/{adId}.viewsCount` without updating `ads` on every single view.
 */
export async function syncAdViewCounters(
  db: Firestore
): Promise<{checked: number; updated: number}> {
  const countersSnap = await db.collection("ad_counters").get();
  if (countersSnap.empty) {
    return {checked: 0, updated: 0};
  }

  const counterEntries: Array<{
    adId: string;
    views: number;
    impressions: number;
    whatsappClicks: number;
    phoneClicks: number;
    portalClicks: number;
    needsSync?: boolean;
  }> = [];
  for (const counterDoc of countersSnap.docs) {
    const data = counterDoc.data() || {};
    const rawViews = data.views;
    const views = typeof rawViews === "number" && Number.isFinite(rawViews) && rawViews >= 0 ? rawViews : -1;
    const impressions = typeof data.impressions === "number" && Number.isFinite(data.impressions) && data.impressions >= 0 ? data.impressions : 0;
    const whatsappClicks = typeof data.whatsappClicks === "number" && data.whatsappClicks >= 0 ? data.whatsappClicks : 0;
    const phoneClicks = typeof data.phoneClicks === "number" && data.phoneClicks >= 0 ? data.phoneClicks : 0;
    const portalClicks = typeof data.portalClicks === "number" && data.portalClicks >= 0 ? data.portalClicks : 0;
    if (views >= 0 || impressions > 0 || whatsappClicks > 0 || phoneClicks > 0 || portalClicks > 0) {
      counterEntries.push({
        adId: counterDoc.id,
        views: Math.max(0, views),
        impressions,
        whatsappClicks,
        phoneClicks,
        portalClicks,
        needsSync: data.needsSync === true,
      });
    }
  }

  if (counterEntries.length === 0) {
    return {checked: 0, updated: 0};
  }

  const pendingUpdates: Array<{
    ref: FirebaseFirestore.DocumentReference;
    counterRef: FirebaseFirestore.DocumentReference;
    payload: Record<string, number>;
    clearNeedsSync: boolean;
  }> = [];

  for (let i = 0; i < counterEntries.length; i += GET_ALL_CHUNK_SIZE) {
    const chunk = counterEntries.slice(i, i + GET_ALL_CHUNK_SIZE);
    const refs = chunk.map((entry) => db.collection("ads").doc(entry.adId));
    const adSnaps = await db.getAll(...refs);

    for (let j = 0; j < adSnaps.length; j++) {
      const adSnap = adSnaps[j];
      if (!adSnap.exists) continue;
      const entry = chunk[j];
      const existing = adSnap.data() || {};
      const payload: Record<string, number> = {};

      if (entry.views > (typeof existing.viewsCount === "number" ? existing.viewsCount : 0)) {
        payload.viewsCount = entry.views;
      }
      if (entry.impressions > (typeof existing.impressionsCount === "number" ? existing.impressionsCount : 0)) {
        payload.impressionsCount = entry.impressions;
      }
      if (entry.whatsappClicks > (typeof existing.whatsappClicks === "number" ? existing.whatsappClicks : 0)) {
        payload.whatsappClicks = entry.whatsappClicks;
      }
      if (entry.phoneClicks > (typeof existing.phoneClicks === "number" ? existing.phoneClicks : 0)) {
        payload.phoneClicks = entry.phoneClicks;
      }
      if (entry.portalClicks > (typeof existing.portalClicks === "number" ? existing.portalClicks : 0)) {
        payload.portalClicks = entry.portalClicks;
      }

      if (Object.keys(payload).length > 0 || entry.needsSync) {
        pendingUpdates.push({
          ref: adSnap.ref,
          counterRef: db.collection("ad_counters").doc(entry.adId),
          payload,
          clearNeedsSync: Boolean(entry.needsSync),
        });
      }
    }
  }

  let updatedCount = 0;
  for (let i = 0; i < pendingUpdates.length; i += BATCH_WRITE_LIMIT) {
    const batch = db.batch();
    const slice = pendingUpdates.slice(i, i + BATCH_WRITE_LIMIT);
    for (const item of slice) {
      if (Object.keys(item.payload).length > 0) {
        batch.update(item.ref, item.payload);
        updatedCount++;
      }
      if (item.clearNeedsSync) {
        batch.update(item.counterRef, {needsSync: false});
      }
    }
    await batch.commit();
  }

  return {
    checked: counterEntries.length,
    updated: updatedCount,
  };
}

