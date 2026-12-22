import {onCall, HttpsError} from "firebase-functions/v2/https";
import {getFirestore, Firestore, FieldValue} from "firebase-admin/firestore";
import {assertSuperAdmin} from "./adminAuth";
import {txWriteActivityLog, safeWriteActivityLog} from "./activityJournal";
import type {PromotionRule, PromotionScope, DiscountType} from "./pricing";
import {ALLOWED_CORS_ORIGINS} from "./securityHelpers";

export const WELCOME_PROMO_ID = "welcome_first_100";

export const VALID_SCOPES: PromotionScope[] = [
  "AD_PUBLISH",
  "AD_EXTEND",
  "AD_REACTIVATE",
  "SUBSCRIPTION",
  "BOOST",
  "ALL",
];

export const DEFAULT_WELCOME_PROMO: Omit<PromotionRule, "id"> & {
  description: string;
  enrolledAccountsCount: number;
  maxAccountsCount: number;
  createdAt: string;
  updatedAt: string;
} = {
  kind: "PROMOTION",
  name: "Offre de Bienvenue — 100 Premiers Comptes",
  description:
    "60 % de réduction sur les frais de publication de base des 3 premières annonces pour les 100 premiers nouveaux comptes inscrits.",
  discountType: "PERCENT",
  discountValue: 60,
  scopes: ["AD_PUBLISH"],
  applyToBaseOnly: true,
  isActive: true,
  isWelcomeFirst100: true,
  maxAccountsCount: 100,
  enrolledAccountsCount: 0,
  maxTotalUses: null,
  maxUsesPerUser: 3,
  currentUsesCount: 0,
  minAmountFcfa: null,
  startsAt: null,
  endsAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const CALLABLE_OPTIONS = {
  region: process.env.FUNCTION_REGION || "us-central1",
  maxInstances: 5,
  memory: "256MiB" as const,
  timeoutSeconds: 20,
  cors: ALLOWED_CORS_ORIGINS,
};

/**
 * Initialise le document système promotions/welcome_first_100 s'il n'existe pas encore
 * et n'a pas été définitivement supprimé par le Super Admin (Q-03 A).
 */
export async function ensureWelcomePromoExists(db: Firestore): Promise<void> {
  const [metaSnap, ref] = await Promise.all([
    db.collection("system_meta").doc("welcome_promo").get(),
    Promise.resolve(db.collection("promotions").doc(WELCOME_PROMO_ID)),
  ]);
  if (metaSnap.exists && metaSnap.data()?.deleted === true) {
    return;
  }
  const snap = await ref.get();
  if (!snap.exists) {
    const nowIso = new Date().toISOString();
    await ref.set({
      ...DEFAULT_WELCOME_PROMO,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }
}

/**
 * Inscrit un nouveau compte (uniquement les nouvelles inscriptions USER)
 * dans l'offre des 100 premiers comptes si celle-ci est active, non supprimée et non saturée.
 */
export async function enrollNewUserInWelcomePromo(
  db: Firestore,
  uid: string,
  userData: Record<string, unknown>
): Promise<void> {
  if (userData.welcomePromoEvaluated === true) return;
  const roleNorm = String(userData.role || "USER").trim().toUpperCase();
  if (roleNorm !== "USER") return;

  const promoRef = db.collection("promotions").doc(WELCOME_PROMO_ID);
  const metaRef = db.collection("system_meta").doc("welcome_promo");
  const userRef = db.collection("users").doc(uid);
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  let enrolledOrder: number | null = null;
  let maxAds = 3;
  let discountPct = 60;

  await db.runTransaction(async (tx) => {
    const [metaSnap, promoSnap, freshUserSnap] = await Promise.all([
      tx.get(metaRef),
      tx.get(promoRef),
      tx.get(userRef),
    ]);
    if (!freshUserSnap.exists) return;
    const freshUser = freshUserSnap.data() || {};
    if (freshUser.welcomePromoEvaluated === true) return;

    // Q-03 (A) : si l'offre de bienvenue a été définitivement supprimée, ne jamais la recréer.
    if (metaSnap.exists && metaSnap.data()?.deleted === true) {
      tx.update(userRef, {
        welcomePromoEvaluated: true,
        welcomePromoEligible: false,
        welcomePromoRemainingAds: 0,
        updatedAt: nowIso,
      });
      return;
    }

    let promoData = promoSnap.exists ? promoSnap.data() || {} : null;
    if (!promoData) {
      promoData = {
        ...DEFAULT_WELCOME_PROMO,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tx.set(promoRef, promoData);
    }

    const isActive = promoData.isActive === true;
    const maxAccounts = Math.max(1, Number(promoData.maxAccountsCount ?? 100));
    const currentEnrolled = Math.max(0, Number(promoData.enrolledAccountsCount ?? 0));
    maxAds = Math.max(1, Number(promoData.maxUsesPerUser ?? 3));
    discountPct = Math.max(1, Math.min(100, Number(promoData.discountValue ?? 60)));

    let withinDates = true;
    if (promoData.startsAt) {
      const s = Date.parse(String(promoData.startsAt));
      if (!Number.isNaN(s) && nowMs < s) withinDates = false;
    }
    if (promoData.endsAt) {
      const e = Date.parse(String(promoData.endsAt));
      if (!Number.isNaN(e) && nowMs > e) withinDates = false;
    }

    if (isActive && withinDates && currentEnrolled < maxAccounts) {
      const nextCount = currentEnrolled + 1;
      enrolledOrder = nextCount;
      tx.update(promoRef, {
        enrolledAccountsCount: nextCount,
        updatedAt: nowIso,
      });
      tx.update(userRef, {
        welcomePromoEvaluated: true,
        welcomePromoEligible: true,
        signupOrderNumber: nextCount,
        welcomePromoMaxAds: maxAds,
        welcomePromoRemainingAds: maxAds,
        welcomePromoDiscountPercent: discountPct,
        updatedAt: nowIso,
      });

      txWriteActivityLog(tx, db, {
        action: "WELCOME_PROMO_ENROLLED",
        category: "PROMOTIONS",
        source: "SITE",
        severity: "INFO",
        sensitive: false,
        summary: `Nouveau compte #${nextCount}/${maxAccounts} inscrit à l'offre bienvenue (-${discountPct}% sur ${maxAds} annonces)`,
        actorId: uid,
        actorName: (freshUser.name as string) || null,
        actorRole: "USER",
        targetType: "PROMOTION",
        targetId: WELCOME_PROMO_ID,
        targetLabel: String(promoData.name || DEFAULT_WELCOME_PROMO.name),
        metadata: {
          signupOrderNumber: nextCount,
          maxAccountsCount: maxAccounts,
          maxAds,
          discountPercent: discountPct,
        },
      });
    } else {
      tx.update(userRef, {
        welcomePromoEvaluated: true,
        welcomePromoEligible: false,
        welcomePromoRemainingAds: 0,
        updatedAt: nowIso,
      });
    }
  });

  if (enrolledOrder !== null) {
    console.log(
      `[promotions] Nouvel utilisateur ${uid} inscrit à l'offre bienvenue (#${enrolledOrder}, ${maxAds} annonces à -${discountPct}%).`
    );
  }
}

function docToPromotionRule(id: string, data: Record<string, unknown>): PromotionRule {
  return {
    id,
    kind: data.kind === "COUPON" ? "COUPON" : "PROMOTION",
    name: String(data.name || id),
    code: typeof data.code === "string" ? data.code.trim().toUpperCase() : undefined,
    discountType: data.discountType === "FIXED_FCFA" ? "FIXED_FCFA" : "PERCENT",
    discountValue: Number(data.discountValue || 0),
    scopes: Array.isArray(data.scopes)
      ? (data.scopes.filter((s) => VALID_SCOPES.includes(s as PromotionScope)) as PromotionScope[])
      : ["ALL"],
    applyToBaseOnly: Boolean(data.applyToBaseOnly),
    isActive: data.isActive === true,
    isWelcomeFirst100: Boolean(data.isWelcomeFirst100),
    maxTotalUses:
      data.maxTotalUses !== undefined && data.maxTotalUses !== null
        ? Number(data.maxTotalUses)
        : null,
    maxUsesPerUser:
      data.maxUsesPerUser !== undefined && data.maxUsesPerUser !== null
        ? Number(data.maxUsesPerUser)
        : null,
    currentUsesCount: Number(data.currentUsesCount || 0),
    minAmountFcfa:
      data.minAmountFcfa !== undefined && data.minAmountFcfa !== null
        ? Number(data.minAmountFcfa)
        : null,
    startsAt: typeof data.startsAt === "string" ? data.startsAt : null,
    endsAt: typeof data.endsAt === "string" ? data.endsAt : null,
  };
}

/**
 * Charge les promotions automatiques actives et résout un éventuel code promo saisi par l'utilisateur.
 */
export async function loadPromotionsForPricing(
  db: Firestore,
  rawCouponCode?: unknown
): Promise<{
  activePromotions: PromotionRule[];
  requestedCoupon: PromotionRule | null;
  couponLookupError: string | null;
}> {
  await ensureWelcomePromoExists(db);

  const activePromosSnap = await db
    .collection("promotions")
    .where("isActive", "==", true)
    .get();

  const activePromotions: PromotionRule[] = [];
  for (const docSnap of activePromosSnap.docs) {
    const data = docSnap.data() || {};
    if (data.kind !== "COUPON") {
      activePromotions.push(docToPromotionRule(docSnap.id, data));
    }
  }

  let requestedCoupon: PromotionRule | null = null;
  let couponLookupError: string | null = null;
  const cleanCode =
    typeof rawCouponCode === "string" ? rawCouponCode.trim().toUpperCase() : "";

  if (cleanCode) {
    if (!/^[A-Z0-9_-]{2,40}$/.test(cleanCode)) {
      couponLookupError = "Format de code promo invalide.";
    } else {
      const couponSnap = await db
        .collection("promotions")
        .where("kind", "==", "COUPON")
        .where("code", "==", cleanCode)
        .limit(1)
        .get();
      if (couponSnap.empty) {
        couponLookupError = `Code promo « ${cleanCode} » introuvable.`;
      } else {
        const docSnap = couponSnap.docs[0];
        requestedCoupon = docToPromotionRule(docSnap.id, docSnap.data() || {});
      }
    }
  }

  return {activePromotions, requestedCoupon, couponLookupError};
}

/**
 * Super Admin : garantit la présence de l'offre de bienvenue lors de l'ouverture de l'onglet Promotions.
 */
export const ensureWelcomePromotion = onCall(CALLABLE_OPTIONS, async (request) => {
  await assertSuperAdmin(request);
  const db = getFirestore();
  const metaSnap = await db.collection("system_meta").doc("welcome_promo").get();
  if (metaSnap.exists && metaSnap.data()?.deleted === true) {
    return {success: true, deleted: true};
  }
  await ensureWelcomePromoExists(db);
  return {success: true};
});

/**
 * Super Admin : crée ou met à jour une promotion automatique ou un code coupon.
 */
export const savePromotion = onCall(CALLABLE_OPTIONS, async (request) => {
  const adminUid = await assertSuperAdmin(request);
  const payload = (request.data || {}) as Record<string, unknown>;

  const promoId =
    typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : "";
  const isWelcome = promoId === WELCOME_PROMO_ID;
  const kind: "PROMOTION" | "COUPON" = isWelcome
    ? "PROMOTION"
    : payload.kind === "COUPON"
    ? "COUPON"
    : "PROMOTION";

  const name = String(payload.name || "").trim();
  if (name.length < 3 || name.length > 120) {
    throw new HttpsError(
      "invalid-argument",
      "Le nom de l'offre doit comporter entre 3 et 120 caractères."
    );
  }
  const description = String(payload.description || "").trim().slice(0, 500);

  let code: string | undefined;
  if (kind === "COUPON") {
    const rawCode = String(payload.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,40}$/.test(rawCode)) {
      throw new HttpsError(
        "invalid-argument",
        "Le code coupon doit contenir 2 à 40 caractères alphanumériques (lettres, chiffres, - ou _)."
      );
    }
    code = rawCode;
  }

  const discountType: DiscountType =
    payload.discountType === "FIXED_FCFA" ? "FIXED_FCFA" : "PERCENT";
  const discountValue = Number(payload.discountValue);
  if (
    Number.isNaN(discountValue) ||
    discountValue <= 0 ||
    (discountType === "PERCENT" && discountValue > 100) ||
    (discountType === "FIXED_FCFA" && discountValue > 1000000)
  ) {
    throw new HttpsError(
      "invalid-argument",
      discountType === "PERCENT"
        ? "Le pourcentage de réduction doit être compris entre 1 et 100%."
        : "Le montant de réduction FCFA doit être supérieur à 0."
    );
  }

  const rawScopes = Array.isArray(payload.scopes) ? payload.scopes : ["ALL"];
  const scopes = rawScopes.filter((s) =>
    VALID_SCOPES.includes(s as PromotionScope)
  ) as PromotionScope[];
  if (scopes.length === 0) {
    throw new HttpsError(
      "invalid-argument",
      "Sélectionnez au moins un type d'opération éligible."
    );
  }

  const parseOptionalInt = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) {
      throw new HttpsError("invalid-argument", "Les plafonds numériques doivent être des entiers positifs.");
    }
    return n;
  };

  const maxTotalUses = parseOptionalInt(payload.maxTotalUses);
  const maxUsesPerUser = parseOptionalInt(payload.maxUsesPerUser);
  const maxAccountsCount = isWelcome
    ? parseOptionalInt(payload.maxAccountsCount) ?? 100
    : null;
  const minAmountFcfa = parseOptionalInt(payload.minAmountFcfa);

  const parseOptionalDate = (v: unknown): string | null => {
    if (v === null || v === undefined || v === "") return null;
    const parsed = Date.parse(String(v));
    if (Number.isNaN(parsed)) {
      throw new HttpsError("invalid-argument", "Format de date invalide.");
    }
    return new Date(parsed).toISOString();
  };

  const startsAt = parseOptionalDate(payload.startsAt);
  const endsAt = parseOptionalDate(payload.endsAt);
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new HttpsError(
      "invalid-argument",
      "La date de fin doit être postérieure à la date de début."
    );
  }

  const isActive = payload.isActive !== false;
  const applyToBaseOnly = isWelcome ? true : Boolean(payload.applyToBaseOnly);

  const db = getFirestore();
  const nowIso = new Date().toISOString();
  const targetRef = promoId
    ? db.collection("promotions").doc(promoId)
    : db.collection("promotions").doc();
  let isUpdate = false;
  let prevData: Record<string, unknown> = {};

  // ANOM-MOY-10 : Vérification atomique d'unicité du code coupon en transaction
  await db.runTransaction(async (tx) => {
    if (kind === "COUPON" && code) {
      const dupQuery = db
        .collection("promotions")
        .where("kind", "==", "COUPON")
        .where("code", "==", code);
      const dupSnap = await tx.get(dupQuery);
      const conflict = dupSnap.docs.find((d) => d.id !== targetRef.id);
      if (conflict) {
        throw new HttpsError(
          "already-exists",
          `Un autre coupon utilise déjà le code « ${code} ».`
        );
      }
    }

    const existingSnap = promoId ? await tx.get(targetRef) : null;
    isUpdate = Boolean(existingSnap?.exists);
    prevData = existingSnap?.data() || {};

    const docData: Record<string, unknown> = {
      kind,
      name,
      description,
      ...(code ? {code} : {code: FieldValue.delete()}),
      discountType,
      discountValue: Math.round(discountValue),
      scopes,
      applyToBaseOnly,
      isActive,
      isWelcomeFirst100: isWelcome,
      maxTotalUses,
      maxUsesPerUser: isWelcome ? maxUsesPerUser ?? 3 : maxUsesPerUser,
      ...(isWelcome ? {maxAccountsCount} : {}),
      minAmountFcfa,
      startsAt,
      endsAt,
      updatedAt: nowIso,
      updatedBy: adminUid,
    };

    if (!isUpdate) {
      docData.currentUsesCount = 0;
      if (isWelcome) docData.enrolledAccountsCount = 0;
      docData.createdAt = nowIso;
      docData.createdBy = adminUid;
    }

    tx.set(targetRef, docData, {merge: true});
  });

  if (isWelcome) {
    await db.collection("settings").doc("public_config").set(
      {welcomePromoActive: isActive, updatedAt: nowIso},
      {merge: true}
    );
  }

  await safeWriteActivityLog(db, {
    action: isUpdate ? "PROMOTION_UPDATED" : "PROMOTION_CREATED",
    category: "PROMOTIONS",
    source: "ADMIN_PANEL",
    severity: "INFO",
    sensitive: true,
    summary: `${isUpdate ? "Modification" : "Création"} ${
      kind === "COUPON" ? `du coupon ${code}` : `de la promotion « ${name} »`
    }`,
    actorId: adminUid,
    actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
    actorRole: "SUPER_ADMIN",
    targetType: "PROMOTION",
    targetId: targetRef.id,
    targetLabel: code ? `${name} (${code})` : name,
    metadata: {
      kind,
      discountType,
      discountValue: Math.round(discountValue),
      scopes,
      applyToBaseOnly,
      isActive,
      previousActive: isUpdate ? Boolean(prevData.isActive) : null,
    },
  });

  return {success: true, id: targetRef.id};
});

/**
 * Super Admin : active ou désactive (ON/OFF) une promotion ou un coupon en un clic.
 */
export const togglePromotionStatus = onCall(CALLABLE_OPTIONS, async (request) => {
  const adminUid = await assertSuperAdmin(request);
  const {promoId, isActive} = (request.data || {}) as {
    promoId?: unknown;
    isActive?: unknown;
  };
  if (!promoId || typeof promoId !== "string" || promoId.includes("/")) {
    throw new HttpsError("invalid-argument", "Identifiant de promotion requis.");
  }

  const nextActive = Boolean(isActive);
  const db = getFirestore();
  const ref = db.collection("promotions").doc(promoId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Promotion ou coupon introuvable.");
  }
  const data = snap.data() || {};
  const nowIso = new Date().toISOString();

  await ref.update({
    isActive: nextActive,
    updatedAt: nowIso,
    updatedBy: adminUid,
  });

  if (promoId === WELCOME_PROMO_ID) {
    await db.collection("settings").doc("public_config").set(
      {welcomePromoActive: nextActive, updatedAt: nowIso},
      {merge: true}
    );
  }

  await safeWriteActivityLog(db, {
    action: "PROMOTION_TOGGLED",
    category: "PROMOTIONS",
    source: "ADMIN_PANEL",
    severity: "WARNING",
    sensitive: true,
    summary: `${data.kind === "COUPON" ? "Coupon" : "Promotion"} « ${
      data.name || promoId
    } » ${nextActive ? "activé(e)" : "désactivé(e)"}`,
    actorId: adminUid,
    actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
    actorRole: "SUPER_ADMIN",
    targetType: "PROMOTION",
    targetId: promoId,
    targetLabel: data.code ? `${data.name} (${data.code})` : String(data.name || promoId),
    metadata: {
      before: {isActive: Boolean(data.isActive)},
      after: {isActive: nextActive},
    },
  });

  return {success: true, promoId, isActive: nextActive};
});

/**
 * Super Admin : supprime une promotion ou un coupon (y compris l'offre système welcome_first_100).
 */
export const deletePromotion = onCall(CALLABLE_OPTIONS, async (request) => {
  const adminUid = await assertSuperAdmin(request);
  const {promoId} = (request.data || {}) as {promoId?: unknown};
  if (!promoId || typeof promoId !== "string" || promoId.includes("/")) {
    throw new HttpsError("invalid-argument", "Identifiant de promotion requis.");
  }

  const db = getFirestore();
  const ref = db.collection("promotions").doc(promoId);
  const snap = await ref.get();
  if (!snap.exists) {
    if (promoId === WELCOME_PROMO_ID) {
      await db.collection("system_meta").doc("welcome_promo").set({deleted: true, deletedAt: new Date().toISOString()}, {merge: true});
    }
    return {success: true, promoId};
  }
  const data = snap.data() || {};
  await ref.delete();
  if (promoId === WELCOME_PROMO_ID) {
    const nowIso = new Date().toISOString();
    await Promise.all([
      db.collection("system_meta").doc("welcome_promo").set({
        deleted: true,
        deletedBy: adminUid,
        deletedAt: nowIso,
      }, {merge: true}),
      db.collection("settings").doc("public_config").set(
        {welcomePromoActive: false, updatedAt: nowIso},
        {merge: true}
      ),
    ]);
  }

  await safeWriteActivityLog(db, {
    action: "PROMOTION_DELETED",
    category: "PROMOTIONS",
    source: "ADMIN_PANEL",
    severity: "WARNING",
    sensitive: true,
    summary: `${data.kind === "COUPON" ? "Coupon" : "Promotion"} supprimé(e) : ${
      data.name || promoId
    }`,
    actorId: adminUid,
    actorEmail: request.auth?.token?.email ? String(request.auth.token.email) : null,
    actorRole: "SUPER_ADMIN",
    targetType: "PROMOTION",
    targetId: promoId,
    targetLabel: data.code ? `${data.name} (${data.code})` : String(data.name || promoId),
    metadata: {
      kind: data.kind || "PROMOTION",
      code: data.code || null,
      currentUsesCount: Number(data.currentUsesCount || 0),
    },
  });

  return {success: true, promoId};
});
