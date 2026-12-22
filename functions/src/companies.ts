import * as crypto from "node:crypto";
import {onCall, HttpsError} from "firebase-functions/v2/https";
import {FieldValue, Firestore, Timestamp, getFirestore} from "firebase-admin/firestore";
import {
  ALLOWED_CORS_ORIGINS,
  extractClientIp,
  sanitizeContactPhones,
  sanitizeHttpsPortalUrl,
} from "./securityHelpers";
import {extractOwnedStoragePath} from "./storageHelpers";
import {cleanText, safeWriteUserNotification} from "./notifications";
import {assertNotBanned} from "./adminAuth";

const CALLABLE_OPTIONS = {
  cors: ALLOWED_CORS_ORIGINS,
  region: "us-central1",
};

export const EMPLOYER_PROOF_WARNING_MS = 30 * 24 * 60 * 60 * 1000;
export const EMPLOYER_PROOF_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

export function normalizePhoneKey(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\D/g, "");
}

export function slugifyCompanyName(name: string, fallbackUid: string): string {
  const base = (name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const suffix = fallbackUid.slice(0, 6).toLowerCase();
  return base ? `${base}-${suffix}` : `entreprise-${suffix}`;
}

export function isKycVerifiedUser(userData?: Record<string, any> | null): boolean {
  if (!userData) return false;
  return Boolean(userData.isKycVerified === true || userData.idVerificationStatus === "VERIFIED");
}

export function isActiveVerifiedEmployer(userData?: Record<string, any> | null): boolean {
  if (!userData) return false;
  return Boolean(
    !userData.isEmployerBadgePaused &&
    (userData.isVerifiedEmployer === true || userData.businessVerificationStatus === "VERIFIED")
  );
}

/**
 * Synchronise le document public companies/{ownerUid} lors de l'approbation Employeur.
 */
export async function syncCompanyOnEmployerApproval(
  db: Firestore,
  ownerUid: string,
  userData: Record<string, any>,
  proofExpiresAt: string | null,
  nowIso: string
): Promise<{slug: string}> {
  const compRef = db.collection("companies").doc(ownerUid);
  const compSnap = await compRef.get();
  const existing = compSnap.exists ? compSnap.data() || {} : {};
  const name = cleanText(existing.name || userData.name || "Entreprise", 100);
  const slug = String(existing.slug || userData.companySlug || slugifyCompanyName(name, ownerUid));
  const memberUids = Array.isArray(existing.memberUids)
    ? Array.from(new Set([ownerUid, ...existing.memberUids.filter((id: unknown) => typeof id === "string")]))
    : [ownerUid];

  await compRef.set(
    {
      id: ownerUid,
      ownerUid,
      slug,
      name,
      companyPhone: cleanText(existing.companyPhone || userData.companyPhone || userData.contactPhone || "", 30),
      businessAddress: cleanText(existing.businessAddress || userData.businessAddress || "", 240),
      city: cleanText(existing.city || userData.location?.city || "", 80),
      province: cleanText(existing.province || userData.location?.province || "", 80),
      isVerifiedEmployer: true,
      isBadgePaused: false,
      badgePausedReason: null,
      proofExpiresAt,
      proofGraceUntil: null,
      memberUids,
      isPublic: true,
      createdAt: existing.createdAt || nowIso,
      updatedAt: nowIso,
    },
    {merge: true}
  );

  // Aligner toutes les annonces de l'entreprise (OWNER + tous les membres, par lots de 10 pour Firestore `in`)
  for (let i = 0; i < memberUids.length; i += 10) {
    const chunk = memberUids.slice(i, i + 10);
    const adsSnap = await db.collection("ads").where("userId", "in", chunk).get();
    if (!adsSnap.empty) {
      let batch = db.batch();
      let count = 0;
      for (const docSnap of adsSnap.docs) {
        batch.update(docSnap.ref, {
          isEmployerVerified: true,
          companyId: ownerUid,
          companySlug: slug,
          companyName: name,
          ...(existing.logoUrl ? {companyLogoUrl: existing.logoUrl} : {}),
        });
        count++;
        if (count >= 450) {
          await batch.commit();
          batch = db.batch();
          count = 0;
        }
      }
      if (count > 0) await batch.commit();
    }
  }

  return {slug};
}

/**
 * Met à jour le profil vitrine public d'une entreprise vérifiée (et ses modèles de contacts).
 */
export const upsertCompanyProfile = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const db = getFirestore();
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) throw new HttpsError("not-found", "Profil introuvable.");
  const userData = userSnap.data() || {};

  if (!isActiveVerifiedEmployer(userData) || (userData.companyRole && userData.companyRole !== "OWNER")) {
    throw new HttpsError(
      "permission-denied",
      "Seul le propriétaire d'un compte Employeur / Entreprise vérifié peut modifier cette page."
    );
  }

  const data = (request.data || {}) as Record<string, unknown>;
  const name = cleanText(data.name, 100);
  if (name.length < 2) {
    throw new HttpsError("invalid-argument", "Le nom de l'entreprise est requis (min. 2 caractères).");
  }
  const companyPhone = cleanText(data.companyPhone, 30);
  if (normalizePhoneKey(companyPhone).length < 8) {
    throw new HttpsError("invalid-argument", "Numéro de téléphone professionnel invalide.");
  }
  const businessAddress = cleanText(data.businessAddress, 240);
  if (businessAddress.length < 5) {
    throw new HttpsError("invalid-argument", "Adresse professionnelle requise (min. 5 caractères).");
  }

  const sector = cleanText(data.sector, 80);
  const bio = cleanText(data.bio, 1500);
  const city = cleanText(data.city, 80);
  const province = cleanText(data.province, 80);
  const websiteUrl = data.websiteUrl ? sanitizeHttpsPortalUrl(data.websiteUrl) : null;

  let logoUrl: string | undefined;
  if (typeof data.logoUrl === "string" && data.logoUrl.trim()) {
    const cleanLogo = data.logoUrl.trim();
    if (extractOwnedStoragePath(cleanLogo, uid, ["company_logos"])) {
      logoUrl = cleanLogo;
    } else {
      throw new HttpsError("permission-denied", "Le logo doit appartenir à votre espace entreprise.");
    }
  }

  // Presets de contacts sauvegardés (max 5 presets, max 3 numéros chacun)
  const rawPresets = Array.isArray(data.contactPresets) ? data.contactPresets.slice(0, 5) : [];
  const contactPresets = rawPresets
    .map((item: any, idx: number) => {
      const label = cleanText(item?.label, 50);
      const phones = sanitizeContactPhones(item?.phones);
      const portalUrl = item?.portalUrl ? sanitizeHttpsPortalUrl(item.portalUrl) : null;
      if (!label || (phones.length === 0 && !portalUrl)) return null;
      return {
        id: cleanText(item?.id, 40) || `preset_${idx + 1}`,
        label,
        phones,
        ...(portalUrl ? {portalUrl} : {}),
      };
    })
    .filter(Boolean);

  const compRef = db.collection("companies").doc(uid);
  const compSnap = await compRef.get();
  const existing = compSnap.exists ? compSnap.data() || {} : {};
  const slug = String(existing.slug || userData.companySlug || slugifyCompanyName(name, uid));
  const nowIso = new Date().toISOString();
  const memberUids = Array.isArray(existing.memberUids)
    ? Array.from(new Set([uid, ...existing.memberUids.filter((id: unknown) => typeof id === "string")]))
    : [uid];

  await compRef.set(
    {
      id: uid,
      ownerUid: uid,
      slug,
      name,
      ...(logoUrl !== undefined ? {logoUrl} : {}),
      sector,
      bio,
      websiteUrl,
      companyPhone,
      businessAddress,
      city,
      province,
      contactPresets,
      isVerifiedEmployer: true,
      isBadgePaused: false,
      memberUids,
      isPublic: true,
      createdAt: existing.createdAt || nowIso,
      updatedAt: nowIso,
    },
    {merge: true}
  );

  await db.collection("users").doc(uid).set(
    {
      companyId: uid,
      companyRole: "OWNER",
      companySlug: slug,
      companyPhone,
      businessAddress,
    },
    {merge: true}
  );

  // Propager le nom/logo/slug public sur les annonces actives de l'entreprise
  const adsSnap = await db.collection("ads").where("companyId", "==", uid).limit(400).get();
  if (!adsSnap.empty) {
    const batch = db.batch();
    adsSnap.forEach((d) => {
      batch.update(d.ref, {
        companyName: name,
        companySlug: slug,
        ...(logoUrl !== undefined ? {companyLogoUrl: logoUrl} : {}),
      });
    });
    await batch.commit();
  }

  return {success: true, slug, companyId: uid};
});

/**
 * Invite un sous-compte recruteur par numéro de téléphone vérifié (KYC obligatoire).
 */
export const inviteCompanyRecruiter = onCall(CALLABLE_OPTIONS, async (request) => {
  const ownerUid = await assertNotBanned(request.auth);
  const rawPhone = typeof request.data?.phone === "string" ? request.data.phone.trim() : "";
  const phoneDigits = normalizePhoneKey(rawPhone);
  if (phoneDigits.length < 8 || phoneDigits.length > 15) {
    throw new HttpsError("invalid-argument", "Numéro de téléphone invalide.");
  }

  const db = getFirestore();
  const ownerSnap = await db.collection("users").doc(ownerUid).get();
  if (!ownerSnap.exists) throw new HttpsError("not-found", "Profil introuvable.");
  const ownerData = ownerSnap.data() || {};
  if (!isActiveVerifiedEmployer(ownerData) || (ownerData.companyRole && ownerData.companyRole !== "OWNER")) {
    throw new HttpsError(
      "permission-denied",
      "Seul un Employeur / Entreprise vérifié (propriétaire) peut inviter des recruteurs."
    );
  }

  // Anti-énumération : max 10 recherches/invitations par tranche de 24h par entreprise
  const inviteLimitRef = db.collection("sms_rate_limits").doc(`comp_inv_${ownerUid}`);
  const nowMs = Date.now();
  const windowMs = 24 * 60 * 60 * 1000;
  await db.runTransaction(async (tx) => {
    const limSnap = await tx.get(inviteLimitRef);
    const limData = limSnap.data() || {};
    const ws = Number(limData.windowStart || 0);
    const inWin = nowMs - ws < windowMs;
    const count = inWin ? Number(limData.count || 0) : 0;
    if (count >= 10) {
      throw new HttpsError(
        "resource-exhausted",
        "Limite quotidienne d'invitations recruteur atteinte (10 max / 24h)."
      );
    }
    tx.set(
      inviteLimitRef,
      {
        windowStart: inWin ? ws : nowMs,
        count: count + 1,
        expireAt: new Date(nowMs + 2 * windowMs),
      },
      {merge: true}
    );
  });

  // Rechercher le compte cible prioritairement par phoneNumber canonique (anti-empoisonnement contactPhone)
  const canonicalDigits =
    phoneDigits.startsWith("241") && phoneDigits.length === 12 && phoneDigits[3] === "0"
      ? `241${phoneDigits.slice(4)}`
      : phoneDigits.length === 9 && phoneDigits.startsWith("0")
        ? `241${phoneDigits.slice(1)}`
        : phoneDigits.length === 8
          ? `241${phoneDigits}`
          : phoneDigits;
  const candidates = new Set<string>([`+${canonicalDigits}`, rawPhone, `+${phoneDigits}`]);
  let targetDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  for (const candidate of candidates) {
    const q1 = await db.collection("users").where("phoneNumber", "==", candidate).limit(1).get();
    if (!q1.empty) {
      targetDoc = q1.docs[0];
      break;
    }
  }
  if (!targetDoc) {
    for (const candidate of candidates) {
      const q2 = await db.collection("users").where("contactPhone", "==", candidate).limit(1).get();
      if (!q2.empty) {
        targetDoc = q2.docs[0];
        break;
      }
    }
  }

  const genericUnavailableMsg =
    "Impossible d'inviter ce numéro (compte introuvable, suspendu, non vérifié KYC ou déjà rattaché à une équipe).";
  if (!targetDoc) {
    throw new HttpsError("failed-precondition", genericUnavailableMsg);
  }
  const targetUid = targetDoc.id;
  const targetData = targetDoc.data() || {};

  if (targetUid === ownerUid) {
    throw new HttpsError("invalid-argument", "Vous êtes déjà le propriétaire de ce compte entreprise.");
  }
  if (targetData.isBanned || !isKycVerifiedUser(targetData) || (targetData.companyId && targetData.companyId !== ownerUid)) {
    throw new HttpsError("failed-precondition", genericUnavailableMsg);
  }

  const compSnap = await db.collection("companies").doc(ownerUid).get();
  const companyName = cleanText(compSnap.data()?.name || ownerData.name || "Entreprise vérifiée", 100);
  const existingInv = await db
    .collection("company_invites")
    .where("companyId", "==", ownerUid)
    .where("inviteeUid", "==", targetUid)
    .where("status", "==", "PENDING")
    .limit(1)
    .get();
  if (!existingInv.empty) {
    return {success: true, inviteId: existingInv.docs[0].id, alreadyPending: true};
  }

  const nowIso = new Date().toISOString();
  const inviteRef = db.collection("company_invites").doc();
  await inviteRef.set({
    id: inviteRef.id,
    companyId: ownerUid,
    companyName,
    invitedByUid: ownerUid,
    inviteeUid: targetUid,
    inviteePhone: String(targetData.contactPhone || targetData.phoneNumber || rawPhone),
    inviteeName: cleanText(targetData.name || "Utilisateur", 100),
    role: "RECRUITER",
    status: "PENDING",
    createdAt: nowIso,
    respondedAt: null,
  });

  await safeWriteUserNotification(db, {
    userId: targetUid,
    notifId: `comp_inv_${inviteRef.id}`,
    type: "COMPANY_INVITE",
    severity: "INFO",
    title: `Invitation d'équipe — ${companyName}`,
    message: `${companyName} vous invite à rejoindre son espace recruteur vérifié sur BizBooster.`,
    targetType: "COMPANY",
    targetId: ownerUid,
    companyId: ownerUid,
    sendPush: true,
  });

  return {success: true, inviteId: inviteRef.id};
});

/**
 * Accepte ou refuse une invitation de sous-compte recruteur (vérification KYC requise).
 */
export const respondCompanyInvite = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const inviteId = typeof request.data?.inviteId === "string" ? request.data.inviteId.trim() : "";
  const accept = request.data?.accept === true;
  if (!inviteId) throw new HttpsError("invalid-argument", "Identifiant d'invitation requis.");

  const db = getFirestore();
  const nowIso = new Date().toISOString();
  const invRef = db.collection("company_invites").doc(inviteId);

  const result = await db.runTransaction(async (tx) => {
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists) throw new HttpsError("not-found", "Invitation introuvable.");
    const inv = invSnap.data() || {};
    if (inv.inviteeUid !== uid) {
      throw new HttpsError("permission-denied", "Cette invitation ne vous est pas destinée.");
    }
    if (inv.status !== "PENDING") {
      throw new HttpsError("failed-precondition", "Cette invitation a déjà été traitée.");
    }

    const userRef = db.collection("users").doc(uid);
    const userSnap = await tx.get(userRef);
    const userData = userSnap.exists ? userSnap.data() || {} : {};
    if (accept && !isKycVerifiedUser(userData)) {
      throw new HttpsError(
        "failed-precondition",
        "Votre identité KYC doit être vérifiée pour rejoindre une équipe entreprise."
      );
    }

    const companyId = String(inv.companyId || "");
    const compRef = db.collection("companies").doc(companyId);
    const compSnap = await tx.get(compRef);

    tx.update(invRef, {
      status: accept ? "ACCEPTED" : "DECLINED",
      respondedAt: nowIso,
    });

    if (accept && compSnap.exists) {
      const compData = compSnap.data() || {};
      const memberUids = Array.from(
        new Set([...(Array.isArray(compData.memberUids) ? compData.memberUids : [companyId]), uid])
      );
      tx.update(compRef, {memberUids, updatedAt: nowIso});
      tx.set(
        userRef,
        {
          companyId,
          companyRole: "RECRUITER",
          companySlug: compData.slug || null,
          isVerifiedEmployer: compData.isVerifiedEmployer === true && !compData.isBadgePaused,
        },
        {merge: true}
      );
    }

    return {companyId, companyName: String(inv.companyName || "Entreprise"), inviteeName: String(userData.name || "Recruteur")};
  });

  await safeWriteUserNotification(db, {
    userId: result.companyId,
    notifId: `comp_inv_res_${inviteId}`,
    type: accept ? "COMPANY_INVITE_ACCEPTED" : "COMPANY_INVITE_DECLINED",
    severity: accept ? "SUCCESS" : "INFO",
    title: accept
      ? `${result.inviteeName} a rejoint votre équipe`
      : `${result.inviteeName} a décliné l'invitation`,
    message: accept
      ? `${result.inviteeName} dispose désormais des accès recruteur pour ${result.companyName}.`
      : `${result.inviteeName} a refusé de rejoindre ${result.companyName}.`,
    targetType: "COMPANY",
    targetId: result.companyId,
    companyId: result.companyId,
  });

  return {success: true, accepted: accept};
});

/**
 * Retire un recruteur de l'équipe (par le propriétaire) ou permet de quitter l'équipe.
 */
export const removeCompanyMember = onCall(CALLABLE_OPTIONS, async (request) => {
  const callerUid = await assertNotBanned(request.auth);
  const memberUid = typeof request.data?.memberUid === "string" ? request.data.memberUid.trim() : callerUid;
  const db = getFirestore();
  const callerSnap = await db.collection("users").doc(callerUid).get();
  const callerData = callerSnap.exists ? callerSnap.data() || {} : {};
  const companyId =
    callerData.companyRole === "OWNER" || !callerData.companyId
      ? callerUid
      : String(callerData.companyId);

  if (memberUid === companyId) {
    throw new HttpsError("invalid-argument", "Le propriétaire ne peut pas être retiré de son propre compte.");
  }
  if (callerUid !== companyId && callerUid !== memberUid) {
    throw new HttpsError("permission-denied", "Action réservée au propriétaire ou au membre concerné.");
  }

  const nowIso = new Date().toISOString();
  const compRef = db.collection("companies").doc(companyId);
  await db.runTransaction(async (tx) => {
    const compSnap = await tx.get(compRef);
    if (compSnap.exists) {
      const members = Array.isArray(compSnap.data()?.memberUids)
        ? compSnap.data()!.memberUids.filter((id: string) => id !== memberUid)
        : [companyId];
      tx.update(compRef, {memberUids: members, updatedAt: nowIso});
    }
    tx.set(
      db.collection("users").doc(memberUid),
      {
        companyId: FieldValue.delete(),
        companyRole: FieldValue.delete(),
        companySlug: FieldValue.delete(),
        isVerifiedEmployer: FieldValue.delete(),
      },
      {merge: true}
    );
  });

  return {success: true};
});

/**
 * Candidature "en 1 clic" (RÉSERVÉE aux utilisateurs KYC vérifiés).
 */
export const submitJobApplication = onCall(CALLABLE_OPTIONS, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Connectez-vous pour postuler en 1 clic.");
  }
  const candidateUid = request.auth.uid;
  const adId = typeof request.data?.adId === "string" ? request.data.adId.trim() : "";
  const rawCvPath = typeof request.data?.cvPath === "string" ? request.data.cvPath.trim() : "";
  const cvFileName = cleanText(request.data?.cvFileName, 140) || "Curriculum_Vitae.pdf";
  const cvFileType = cleanText(request.data?.cvFileType, 20) || "pdf";
  const cvFileSize = typeof request.data?.cvFileSize === "number" ? request.data.cvFileSize : 0;
  const message = cleanText(request.data?.message, 1000);

  if (!adId) throw new HttpsError("invalid-argument", "Identifiant d'annonce manquant.");
  const validCvPath = extractOwnedStoragePath(rawCvPath, candidateUid, ["cvs"]);
  if (!validCvPath) {
    throw new HttpsError("invalid-argument", "Veuillez joindre un CV valide (PDF ou DOCX) depuis votre compte.");
  }

  const db = getFirestore();
  const [candSnap, adSnap] = await Promise.all([
    db.collection("users").doc(candidateUid).get(),
    db.collection("ads").doc(adId).get(),
  ]);
  if (!candSnap.exists) throw new HttpsError("not-found", "Profil candidat introuvable.");
  const candData = candSnap.data() || {};
  if (candData.isBanned) throw new HttpsError("permission-denied", "Votre compte est suspendu.");
  if (!isKycVerifiedUser(candData)) {
    throw new HttpsError(
      "failed-precondition",
      "Les candidatures en 1 clic sont réservées exclusivement aux comptes dont l'identité KYC est vérifiée."
    );
  }
  if (!adSnap.exists) throw new HttpsError("not-found", "Annonce introuvable.");
  const adData = adSnap.data() || {};
  if (adData.status !== "ACTIVE") {
    throw new HttpsError("failed-precondition", "Cette annonce n'est plus ouverte aux candidatures.");
  }
  if (adData.userId === candidateUid) {
    throw new HttpsError("invalid-argument", "Vous ne pouvez pas postuler à votre propre annonce.");
  }

  const employerOwnerUid = String(adData.userId || "");
  const companyId = String(adData.companyId || employerOwnerUid);
  const appId = `${adId}_${candidateUid}`;
  const appRef = db.collection("job_applications").doc(appId);
  const existing = await appRef.get();
  if (existing.exists) {
    throw new HttpsError("already-exists", "Vous avez déjà postulé à cette annonce.");
  }

  const nowIso = new Date().toISOString();
  await appRef.set({
    id: appId,
    adId,
    adTitle: cleanText(adData.title || "Annonce", 120),
    companyId,
    employerOwnerUid,
    candidateUid,
    candidateName: cleanText(candData.verifiedName || candData.name || "Candidat", 100),
    candidatePhone: String(candData.contactPhone || candData.phoneNumber || ""),
    message,
    cvPath: validCvPath,
    cvFileName,
    cvFileType,
    cvFileSize,
    status: "NEW",
    employerNote: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  // Notifier le recruteur (propriétaire + membres de l'entreprise)
  const recipients = new Set<string>([employerOwnerUid]);
  if (companyId) {
    const compSnap = await db.collection("companies").doc(companyId).get();
    const members = compSnap.exists ? compSnap.data()?.memberUids : null;
    if (Array.isArray(members)) {
      members.forEach((m: unknown) => {
        if (typeof m === "string" && m) recipients.add(m);
      });
    }
  }

  await Promise.all(
    Array.from(recipients).map((recipientUid) =>
      safeWriteUserNotification(db, {
        userId: recipientUid,
        notifId: `app_new_${appId}`,
        type: "JOB_APPLICATION_RECEIVED",
        severity: "SUCCESS",
        title: `Nouvelle candidature : ${cleanText(adData.title || "Offre", 60)}`,
        message: `${cleanText(candData.verifiedName || candData.name || "Un candidat vérifié", 60)} a postulé en 1 clic.`,
        targetType: "APPLICATION",
        targetId: appId,
        adId,
        applicationId: appId,
        sendPush: true,
      })
    )
  );

  return {success: true, applicationId: appId};
});

/**
 * Met à jour le statut d'une candidature dans le pipeline recruteur.
 */
export const updateApplicationStatus = onCall(CALLABLE_OPTIONS, async (request) => {
  const uid = await assertNotBanned(request.auth);
  const applicationId = typeof request.data?.applicationId === "string" ? request.data.applicationId.trim() : "";
  const status = String(request.data?.status || "").toUpperCase();
  const employerNote = cleanText(request.data?.employerNote, 500);
  const allowedStatuses = new Set(["NEW", "IN_REVIEW", "SHORTLISTED", "REJECTED"]);
  if (!applicationId || !allowedStatuses.has(status)) {
    throw new HttpsError("invalid-argument", "Paramètres de statut invalides.");
  }

  const db = getFirestore();
  const [appSnap, callerSnap] = await Promise.all([
    db.collection("job_applications").doc(applicationId).get(),
    db.collection("users").doc(uid).get(),
  ]);
  if (!appSnap.exists) throw new HttpsError("not-found", "Candidature introuvable.");
  const appData = appSnap.data() || {};
  const callerData = callerSnap.exists ? callerSnap.data() || {} : {};
  const isMember =
    appData.employerOwnerUid === uid ||
    (callerData.companyId && callerData.companyId === appData.companyId);
  if (!isMember) {
    throw new HttpsError("permission-denied", "Accès non autorisé à cette candidature.");
  }

  const nowIso = new Date().toISOString();
  await appSnap.ref.update({
    status,
    employerNote: employerNote || null,
    updatedAt: nowIso,
  });

  const statusLabels: Record<string, string> = {
    NEW: "Reçue",
    IN_REVIEW: "En cours d'examen",
    SHORTLISTED: "Présélectionnée",
    REJECTED: "Non retenue",
  };
  await safeWriteUserNotification(db, {
    userId: String(appData.candidateUid || ""),
    notifId: `app_stat_${applicationId}_${status}`,
    type: "APPLICATION_STATUS_UPDATED",
    severity: status === "SHORTLISTED" ? "SUCCESS" : status === "REJECTED" ? "WARNING" : "INFO",
    title: `Candidature : ${statusLabels[status] || status}`,
    message: `Votre candidature pour « ${cleanText(appData.adTitle || "Annonce", 70)} » est passée au statut « ${statusLabels[status] || status} ».`,
    targetType: "APPLICATION",
    targetId: applicationId,
    adId: String(appData.adId || ""),
    applicationId,
    sendPush: true,
  });

  return {success: true, status};
});

/**
 * Comptabilise de façon dédupliquée (24h glissantes) les clics WhatsApp, Téléphone et Portail externe.
 */
export const trackAdContactClick = onCall(CALLABLE_OPTIONS, async (request) => {
  const adId = typeof request.data?.adId === "string" ? request.data.adId.trim() : "";
  const clickType = String(request.data?.clickType || "").toUpperCase();
  if (!adId || !["WHATSAPP", "PHONE", "PORTAL"].includes(clickType)) {
    throw new HttpsError("invalid-argument", "Paramètres de clic invalides.");
  }

  const db = getFirestore();
  const actorKey = request.auth?.uid || extractClientIp(request.rawRequest);
  const bucket24h = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  const dedupId = crypto
    .createHash("sha256")
    .update(`${adId}:${clickType}:${actorKey}:${bucket24h}`)
    .digest("hex")
    .slice(0, 40);

  const dedupRef = db.collection("ad_click_events").doc(dedupId);
  const counterRef = db.collection("ad_counters").doc(adId);
  const adRef = db.collection("ads").doc(adId);
  const fieldName =
    clickType === "WHATSAPP"
      ? "whatsappClicks"
      : clickType === "PHONE"
        ? "phoneClicks"
        : "portalClicks";

  const recorded = await db.runTransaction(async (tx) => {
    const [dedupSnap, adSnap] = await Promise.all([tx.get(dedupRef), tx.get(adRef)]);
    if (!adSnap.exists || adSnap.data()?.status !== "ACTIVE") return false;
    if (dedupSnap.exists) return false;
    const nowMs = Date.now();
    tx.set(dedupRef, {
      adId,
      clickType,
      createdAtMs: nowMs,
      expireAt: Timestamp.fromMillis(nowMs + 2 * 24 * 60 * 60 * 1000),
    });
    tx.set(
      counterRef,
      {
        [fieldName]: FieldValue.increment(1),
        updatedAt: new Date(nowMs).toISOString(),
        needsSync: true,
      },
      {merge: true}
    );
    return true;
  });

  return {recorded};
});

/**
 * Tâche périodique : rappel 30 jours avant échéance de justificatif Employeur,
 * délai de grâce de 14 jours, puis mise en pause du badge (annonces conservées ACTIVE).
 */
export async function checkEmployerProofExpiry(db: Firestore, nowMs = Date.now()): Promise<{
  warned: number;
  graced: number;
  paused: number;
}> {
  const nowIso = new Date(nowMs).toISOString();
  const snap = await db
    .collection("users")
    .where("isVerifiedEmployer", "==", true)
    .limit(500)
    .get();

  let warned = 0;
  let graced = 0;
  let paused = 0;

  for (const userDoc of snap.docs) {
    const data = userDoc.data() || {};
    const expStr = typeof data.proofExpiresAt === "string" ? data.proofExpiresAt.trim() : "";
    if (!expStr) continue; // Sans date d'expiration
    const expMs = new Date(expStr).getTime();
    if (isNaN(expMs)) continue;

    const uid = userDoc.id;
    const timeLeft = expMs - nowMs;

    if (timeLeft > 0 && timeLeft <= EMPLOYER_PROOF_WARNING_MS) {
      if (data.proofReminderSentFor !== expStr) {
        await userDoc.ref.update({proofReminderSentFor: expStr});
        await safeWriteUserNotification(db, {
          userId: uid,
          notifId: `emp_exp_warn_${uid}_${expStr.slice(0, 10)}`,
          type: "EMPLOYER_PROOF_EXPIRING",
          severity: "WARNING",
          title: "Renouvellement de justificatif entreprise (< 30 jours)",
          message: `Votre justificatif professionnel expire le ${new Date(expMs).toLocaleDateString("fr-FR")}. Transmettez une pièce renouvelée pour conserver votre badge vérifié.`,
          targetType: "COMPANY",
          targetId: uid,
          companyId: uid,
          sendPush: true,
        });
        warned++;
      }
      continue;
    }

    if (timeLeft <= 0) {
      const graceEndMs = expMs + EMPLOYER_PROOF_GRACE_MS;
      if (nowMs < graceEndMs) {
        if (!data.proofGraceUntil) {
          const graceIso = new Date(graceEndMs).toISOString();
          await userDoc.ref.update({proofGraceUntil: graceIso});
          await db.collection("companies").doc(uid).set(
            {proofGraceUntil: graceIso, updatedAt: nowIso},
            {merge: true}
          );
          await safeWriteUserNotification(db, {
            userId: uid,
            notifId: `emp_exp_grace_${uid}_${expStr.slice(0, 10)}`,
            type: "EMPLOYER_PROOF_GRACE",
            severity: "WARNING",
            title: "Période de grâce active (14 jours) — Justificatif expiré",
            message: `Votre justificatif entreprise a expiré. Vous disposez jusqu'au ${new Date(graceEndMs).toLocaleDateString("fr-FR")} pour le renouveler avant la mise en pause du badge.`,
            targetType: "COMPANY",
            targetId: uid,
            companyId: uid,
            sendPush: true,
          });
          graced++;
        }
      } else {
        // Fin des 14 jours de grâce : pause du badge (les annonces restent ACTIVE)
        await userDoc.ref.update({
          isVerifiedEmployer: false,
          isEmployerBadgePaused: true,
          businessVerificationStatus: "EXPIRED",
          updatedAt: nowIso,
        });
        await db.collection("companies").doc(uid).set(
          {
            isVerifiedEmployer: false,
            isBadgePaused: true,
            badgePausedReason: "PROOF_EXPIRED",
            updatedAt: nowIso,
          },
          {merge: true}
        );

        const adsSnap = await db.collection("ads").where("companyId", "==", uid).limit(400).get();
        if (!adsSnap.empty) {
          const batch = db.batch();
          adsSnap.forEach((d) => batch.update(d.ref, {isEmployerVerified: false}));
          await batch.commit();
        }

        await safeWriteUserNotification(db, {
          userId: uid,
          notifId: `emp_badge_paused_${uid}_${expStr.slice(0, 10)}`,
          type: "EMPLOYER_BADGE_PAUSED",
          severity: "ERROR",
          title: "Badge Entreprise Vérifiée mis en pause",
          message: "Le délai de grâce de 14 jours est écoulé. Vos annonces restent en ligne ; renouvelez votre justificatif pour réactiver le badge.",
          targetType: "COMPANY",
          targetId: uid,
          companyId: uid,
          sendPush: true,
        });
        paused++;
      }
    }
  }

  return {warned, graced, paused};
}
