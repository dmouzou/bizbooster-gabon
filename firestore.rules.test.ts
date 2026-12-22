import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import * as fs from 'fs';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const PROJECT_ID = 'bizbooster-gabon-test';

describe('Firestore Security Rules (Phase 1)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync('firestore.rules', 'utf8'),
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    if (testEnv) {
      await testEnv.clearFirestore();
    }
  });

  // 1. un utilisateur connecté ne peut pas créer une annonce avec status: 'ACTIVE' ou des clés de classement
  it('un utilisateur connecté ne peut pas créer une annonce avec status: ACTIVE ou rankingKeys', async () => {
    const userDb = testEnv.authenticatedContext('user_123').firestore();
    const adRef = doc(userDb, 'ads', 'ad_1');

    // Tentative de créer avec status ACTIVE -> doit échouer
    await assertFails(
      setDoc(adRef, {
        userId: 'user_123',
        title: 'Villa à louer',
        status: 'ACTIVE',
      })
    );

    // Tentative avec isFeatured -> doit échouer
    await assertFails(
      setDoc(adRef, {
        userId: 'user_123',
        title: 'Villa à louer',
        status: 'PENDING_REVIEW',
        isFeatured: true,
      })
    );

    // Tentative avec ownerTier -> doit échouer
    await assertFails(
      setDoc(adRef, {
        userId: 'user_123',
        title: 'Villa à louer',
        status: 'PENDING_REVIEW',
        ownerTier: 'BUSINESS',
      })
    );

    // Tentative avec isVipCorner -> doit échouer
    await assertFails(
      setDoc(adRef, {
        userId: 'user_123',
        title: 'Villa à louer',
        status: 'PENDING_REVIEW',
        isVipCorner: true,
      })
    );

    // Création légitime avec PENDING_REVIEW et sans rankingKeys -> doit réussir
    await assertSucceeds(
      setDoc(adRef, {
        userId: 'user_123',
        title: 'Villa à louer',
        status: 'PENDING_REVIEW',
        price: 500000,
        paymentReference: 'PAY-123456',
      })
    );
  });

  // 2. un propriétaire ne peut modifier aucune clé de rankingKeys(), ni userId, ni passer vers ACTIVE
  it('un propriétaire ne peut modifier aucune clé de rankingKeys(), ni userId, ni passer vers ACTIVE', async () => {
    // Pré-remplir l'annonce via contexte admin
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'ads', 'ad_owned'), {
        userId: 'user_owner',
        title: 'Voiture',
        status: 'PENDING_REVIEW',
        isFeatured: false,
        viewsCount: 10,
      });
    });

    const ownerDb = testEnv.authenticatedContext('user_owner').firestore();
    const adRef = doc(ownerDb, 'ads', 'ad_owned');

    // Tentative de passer à ACTIVE -> doit échouer
    await assertFails(
      updateDoc(adRef, {
        status: 'ACTIVE',
      })
    );

    // Tentative de modifier isFeatured -> doit échouer
    await assertFails(
      updateDoc(adRef, {
        isFeatured: true,
      })
    );

    // Tentative de modifier userId -> doit échouer
    await assertFails(
      updateDoc(adRef, {
        userId: 'user_other',
      })
    );

    // Modification autorisée : changer le titre en gardant PENDING_REVIEW
    await assertSucceeds(
      updateDoc(adRef, {
        title: 'Voiture Toyota mise à jour',
        status: 'PENDING_REVIEW',
      })
    );
  });

  // 3. un visiteur anonyme ne lit pas une annonce PENDING_REVIEW
  it('un visiteur anonyme ne lit pas une annonce PENDING_REVIEW, mais lit une ACTIVE', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'ads', 'ad_pending'), {
        userId: 'seller_1',
        title: 'Annonce en modération',
        status: 'PENDING_REVIEW',
        contactPhone: '+24107000000',
      });
      await setDoc(doc(context.firestore(), 'ads', 'ad_active'), {
        userId: 'seller_1',
        title: 'Annonce publique',
        status: 'ACTIVE',
      });
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(unauthDb, 'ads', 'ad_pending')));
    await assertSucceeds(getDoc(doc(unauthDb, 'ads', 'ad_active')));
  });

  // 4. un utilisateur ne peut pas modifier consumedFreeAdsCount ni freeBoostsRemaining
  it('un utilisateur ne peut pas modifier consumedFreeAdsCount ni freeBoostsRemaining sur son profil', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'user_me'), {
        name: 'Jean',
        role: 'USER',
        consumedFreeAdsCount: 1,
        freeBoostsRemaining: 2,
      });
    });

    const meDb = testEnv.authenticatedContext('user_me').firestore();
    const myProfileRef = doc(meDb, 'users', 'user_me');

    // Tentative de modifier consumedFreeAdsCount -> doit échouer
    await assertFails(
      updateDoc(myProfileRef, {
        consumedFreeAdsCount: 0,
      })
    );

    // Tentative de modifier freeBoostsRemaining -> doit échouer
    await assertFails(
      updateDoc(myProfileRef, {
        freeBoostsRemaining: 10,
      })
    );

    // Modification autorisée de son nom -> doit réussir
    await assertSucceeds(
      updateDoc(myProfileRef, {
        name: 'Jean Paul',
      })
    );
  });

  // 5. un utilisateur A ne lit pas les notifications de B
  it('un utilisateur A ne lit pas les notifications de B', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'user_notifications', 'notif_b'), {
        userId: 'user_b',
        title: 'Notification secrète',
        message: 'Bienvenue',
      });
    });

    const aDb = testEnv.authenticatedContext('user_a').firestore();
    await assertFails(getDoc(doc(aDb, 'user_notifications', 'notif_b')));

    const bDb = testEnv.authenticatedContext('user_b').firestore();
    await assertSucceeds(getDoc(doc(bDb, 'user_notifications', 'notif_b')));
  });

  // 6. un non-admin ne lit pas registeredPhones / system_config
  it('un non-admin ne lit pas registeredPhones / system_config, mais lit public_config', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'settings', 'system_config'), {
        registeredPhones: ['+24107000000', '+24162000000'],
        showTestAds: false,
      });
      await setDoc(doc(context.firestore(), 'settings', 'public_config'), {
        showTestAds: false,
      });
    });

    const normalUserDb = testEnv.authenticatedContext('user_regular').firestore();
    await assertFails(getDoc(doc(normalUserDb, 'settings', 'system_config')));
    await assertSucceeds(getDoc(doc(normalUserDb, 'settings', 'public_config')));
  });

  // 7. Étape 1.1 & SEC-02 : Fermer l'élévation de privilèges et l'écriture directe KYC par ADMIN
  it('un ADMIN ne peut ni s écrire des privilèges ni modifier directement le KYC (passage par Cloud Functions requis)', async () => {
    // Pré-créer un utilisateur et un admin dans Firestore
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'admin_1'), {
        role: 'ADMIN',
        name: 'Modérateur',
      });
      await setDoc(doc(context.firestore(), 'users', 'target_user'), {
        role: 'USER',
        name: 'Utilisateur Cible',
        idVerificationStatus: 'PENDING',
      });
    });

    const adminDb = testEnv.authenticatedContext('admin_1', { role: 'ADMIN' }).firestore();
    const adminSelfRef = doc(adminDb, 'users', 'admin_1');
    const targetRef = doc(adminDb, 'users', 'target_user');

    // Tentative de l'ADMIN de s'écrire isSuperAdmin: true -> doit échouer
    await assertFails(updateDoc(adminSelfRef, { isSuperAdmin: true }));

    // Tentative de l'ADMIN de modifier son rôle en SUPER_ADMIN -> doit échouer
    await assertFails(updateDoc(adminSelfRef, { role: 'SUPER_ADMIN' }));

    // Tentative de l'ADMIN de s'attribuer un forfait VIP -> doit échouer
    await assertFails(updateDoc(adminSelfRef, { subscriptionTier: 'VIP' }));

    // SEC-02 : Un ADMIN ne peut plus s'auto-valider ni approuver directement le KYC sans Cloud Function -> doit échouer
    await assertFails(
      updateDoc(adminSelfRef, {
        idVerificationStatus: 'VERIFIED',
        isKycVerified: true,
        isVerified: true,
      })
    );
    await assertFails(
      updateDoc(targetRef, {
        idVerificationStatus: 'VERIFIED',
        isKycVerified: true,
        isVerified: true,
        idVerifiedAt: new Date().toISOString(),
      })
    );
  });

  // 8. Étape 1.2 : Verrouiller KYC et badges (S-02, S-06)
  it('un propriétaire ne peut pas auto-attribuer VERIFIED, ni isKycVerified, et changer idDocumentUrl impose PENDING', async () => {
    const userDb = testEnv.authenticatedContext('user_kyc_test').firestore();
    const profileRef = doc(userDb, 'users', 'user_kyc_test');

    // Tentative de création avec idVerificationStatus: 'VERIFIED' -> doit échouer
    await assertFails(
      setDoc(profileRef, {
        role: 'USER',
        name: 'Frauduleux',
        idVerificationStatus: 'VERIFIED',
      })
    );

    // Tentative de création avec isKycVerified: true -> doit échouer
    await assertFails(
      setDoc(profileRef, {
        role: 'USER',
        name: 'Frauduleux',
        isKycVerified: true,
      })
    );

    // Création légitime en NOT_SUBMITTED -> doit réussir
    await assertSucceeds(
      setDoc(profileRef, {
        role: 'USER',
        name: 'Honnête',
        termsAccepted: true,
        idVerificationStatus: 'NOT_SUBMITTED',
      })
    );

    // Tentative de mise à jour pour s'auto-attribuer isKycVerified -> doit échouer
    await assertFails(
      updateDoc(profileRef, {
        isKycVerified: true,
      })
    );

    // Pré-valider le compte via le contexte de règles désactivées
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'users', 'user_kyc_test'), {
        idVerificationStatus: 'VERIFIED',
        idDocumentUrl: 'kyc/user_kyc_test/doc1.png',
      });
    });

    // Tentative de remplacer idDocumentUrl en restant VERIFIED -> doit échouer
    await assertFails(
      updateDoc(profileRef, {
        idDocumentUrl: 'kyc/user_kyc_test/doc2.png',
      })
    );

    // Tentative d'injecter un chemin appartenant à un autre utilisateur -> doit échouer
    await assertFails(
      updateDoc(profileRef, {
        idDocumentUrl: 'kyc/autre_uid/doc2.png',
        idVerificationStatus: 'PENDING',
      })
    );

    // Remplacer idDocumentUrl par un chemin valide sous kyc/{uid}/ en repassant le statut à PENDING -> doit réussir
    await assertSucceeds(
      updateDoc(profileRef, {
        idDocumentUrl: 'kyc/user_kyc_test/doc2.png',
        idVerificationStatus: 'PENDING',
      })
    );

    // Tentative de changer son numéro de téléphone -> doit échouer
    await assertFails(
      updateDoc(profileRef, {
        phone: '+24177999999',
      })
    );
  });

  // 9. Étape 1.3 : Signalements et compteurs (S-04, S-07)
  it('rapport anonyme refusé, second rapport ou incrément public refusé, system_counters super admin only', async () => {
    // 1. Rapport anonyme -> refusé
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(unauthDb, 'reports', 'ad_1_anon'), {
        adId: 'ad_1',
        reason: 'Arnaque',
        details: 'Détails...',
        reporterId: 'anon',
        reporterPhone: '+24100000000',
        status: 'PENDING',
        createdAt: new Date(),
      })
    );

    // 2. Rapport authentifié avec bon ID adId_uid -> désormais refusé côté client (création uniquement via reportAd)
    const reporterDb = testEnv.authenticatedContext('reporter_123').firestore();
    const validReportRef = doc(reporterDb, 'reports', 'ad_1_reporter_123');
    await assertFails(
      setDoc(validReportRef, {
        adId: 'ad_1',
        reason: 'Arnaque financière',
        details: 'Demande un transfert Mobile Money préalable',
        reporterId: 'reporter_123',
        reporterPhone: '+24160000000',
        status: 'PENDING',
        createdAt: serverTimestamp(),
      })
    );

    // 3. Rapport avec mauvais ID (pas adId_uid) -> refusé
    const invalidIdReportRef = doc(reporterDb, 'reports', 'random_id');
    await assertFails(
      setDoc(invalidIdReportRef, {
        adId: 'ad_1',
        reason: 'Arnaque',
        details: 'Détails...',
        reporterId: 'reporter_123',
        reporterPhone: '+24160000000',
        status: 'PENDING',
        createdAt: new Date(),
      })
    );

    // 4. Incrément public de reportsCount sur une annonce -> refusé
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'ads', 'ad_reported'), {
        userId: 'other_user',
        title: 'Annonce légitime',
        status: 'ACTIVE',
        reportsCount: 0,
      });
    });

    const adRef = doc(reporterDb, 'ads', 'ad_reported');
    await assertFails(
      updateDoc(adRef, {
        reportsCount: 1,
      })
    );

    // 5. system_counters : écriture par un admin simple -> refusé
    const adminDb = testEnv.authenticatedContext('admin_simple', { role: 'ADMIN' }).firestore();
    await assertFails(
      setDoc(doc(adminDb, 'system_counters', 'scalability_metrics'), {
        totalSmsSent: 0,
      })
    );

    // 6. system_counters : écriture par un SUPER_ADMIN -> réussi
    const superAdminDb = testEnv.authenticatedContext('super_admin_user', { role: 'SUPER_ADMIN' }).firestore();
    await assertSucceeds(
      setDoc(doc(superAdminDb, 'system_counters', 'scalability_metrics'), {
        totalSmsSent: 0,
      })
    );
  });

  // 10. Étape 1.4 : Réglages et notifications (S-08, S-09)
  it('settings liste blanche stricte et user_notifications non modifiable par le client', async () => {
    // Pré-créer un document dans settings autre que public_config
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'settings', 'secret_internal_config'), {
        secretKey: 'top_secret',
      });
      await setDoc(doc(context.firestore(), 'user_notifications', 'user_notif_1_notif_abc'), {
        userId: 'user_notif_1',
        notifId: 'notif_abc',
        title: 'Notification d origine',
      });
    });

    // 1. Lecture de secret_internal_config par un utilisateur normal -> doit échouer (liste blanche)
    const normalDb = testEnv.authenticatedContext('user_notif_1').firestore();
    await assertFails(getDoc(doc(normalDb, 'settings', 'secret_internal_config')));

    // 2. Création de notification par le propriétaire -> STRICTEMENT REFUSÉE (serveur uniquement)
    await assertFails(
      setDoc(doc(normalDb, 'user_notifications', 'user_notif_1_notif_new'), {
        userId: 'user_notif_1',
        notifId: 'notif_new',
        title: 'Validation annonce',
      })
    );

    // 3. Tentative de falsification / mise à jour de la notification par le propriétaire -> doit échouer
    await assertFails(
      updateDoc(doc(normalDb, 'user_notifications', 'user_notif_1_notif_abc'), {
        title: 'Notification modifiée frauduleusement',
      })
    );

    // 4. Suppression par un tiers -> doit échouer ; suppression permanente par le propriétaire -> autorisée
    const otherDb = testEnv.authenticatedContext('user_other_notif').firestore();
    await assertFails(
      deleteDoc(doc(otherDb, 'user_notifications', 'user_notif_1_notif_abc'))
    );
    await assertSucceeds(
      deleteDoc(doc(normalDb, 'user_notifications', 'user_notif_1_notif_abc'))
    );
  });

  // 11. Étape 1.5 : Rôles et custom claims (S-12) & séparation Admin / Super Admin
  it('un utilisateur avec custom claim ADMIN accède sans doc users/{uid}, mais system_config exige SUPER_ADMIN', async () => {
    // admin_ghost n'a aucun document dans users
    const ghostAdminDb = testEnv.authenticatedContext('admin_ghost', { role: 'ADMIN' }).firestore();
    await assertFails(getDoc(doc(ghostAdminDb, 'settings', 'system_config')));
    await assertSucceeds(getDoc(doc(ghostAdminDb, 'reports', 'nonexistent_report_id')));

    const ghostSuperAdminDb = testEnv.authenticatedContext('super_ghost', { role: 'SUPER_ADMIN' }).firestore();
    await assertSucceeds(getDoc(doc(ghostSuperAdminDb, 'settings', 'system_config')));
    await assertSucceeds(getDoc(doc(ghostSuperAdminDb, 'system_counters', 'scalability_metrics')));
  });

  // 12. Étape 1.6 : Suppression et interdiction absolue du champ password (S-03)
  it('interdit la création ou la mise à jour d un champ password dans users', async () => {
    const userDb = testEnv.authenticatedContext('user_pwd_test').firestore();
    const userRef = doc(userDb, 'users', 'user_pwd_test');

    // Tentative de création avec champ password -> refusé
    await assertFails(
      setDoc(userRef, {
        role: 'USER',
        name: 'Tentative Password',
        password: 'plain_password',
      })
    );

    // Création normale sans password -> autorisé
    await assertSucceeds(
      setDoc(userRef, {
        role: 'USER',
        name: 'Utilisateur Sans Mot De Passe',
        termsAccepted: true,
      })
    );

    // Tentative de mise à jour avec password -> refusé
    await assertFails(
      updateDoc(userRef, {
        password: 'hacked_password',
      })
    );
  });

  // 13. Étape 3.3 : Compteurs de vues répartis ad_counters (O-08, C-03)
  it('autorise la lecture publique de ad_counters mais interdit toute écriture client', async () => {
    // 1. Visiteur anonyme ou connecté peut lire un compteur
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const userDb = testEnv.authenticatedContext('user_viewer').firestore();
    const counterRefAnon = doc(anonDb, 'ad_counters', 'ad_123');
    const counterRefUser = doc(userDb, 'ad_counters', 'ad_123');

    // Lecture autorisée
    await assertSucceeds(getDoc(counterRefAnon));
    await assertSucceeds(getDoc(counterRefUser));

    // Tentative d'écriture client -> refusé
    await assertFails(
      setDoc(counterRefUser, {
        views: 9999,
      })
    );
    await assertFails(
      setDoc(counterRefAnon, {
        views: 1,
      })
    );
  });

  // 14. Priorité R1 : Inscription PhoneAuthModal (isVerified interdit au client)
  it('R1: refuse la création de compte avec isVerified mais accepte le payload conforme PhoneAuthModal', async () => {
    const userDb = testEnv.authenticatedContext('user_r1').firestore();
    const userRef = doc(userDb, 'users', 'user_r1');

    // Tentative avec isVerified: true (défaut initial de PhoneAuthModal) -> doit échouer
    await assertFails(
      setDoc(userRef, {
        name: 'Jean Paul',
        country: 'GA',
        operator: 'AIRTEL',
        role: 'USER',
        isVerified: true,
        termsAccepted: true,
        termsAcceptedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        contactPhone: '+24177000000',
        phoneNumber: '+24177000000',
      })
    );

    // Payload conforme corrigé sans isVerified -> doit réussir
    await assertSucceeds(
      setDoc(userRef, {
        name: 'Jean Paul',
        country: 'GA',
        operator: 'AIRTEL',
        role: 'USER',
        termsAccepted: true,
        termsAcceptedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        contactPhone: '+24177000000',
        phoneNumber: '+24177000000',
        location: {
          province: 'Estuaire',
          city: 'Libreville',
        },
      })
    );
  });

  // 15. B1 & B17 : Verrouillage strict boostRequested, withBoost, featuredPausedAt, publishedAt, moderatedAt
  it('B1 & B17: refuse la création avec boostRequested, withBoost, featuredPausedAt, publishedAt ou moderatedAt', async () => {
    const userDb = testEnv.authenticatedContext('user_b1').firestore();
    const adRef = doc(userDb, 'ads', 'ad_b1');

    // Création avec withBoost -> refusée
    await assertFails(
      setDoc(adRef, {
        userId: 'user_b1',
        title: 'Appartement vue mer',
        status: 'PENDING_REVIEW',
        price: 250000,
        withBoost: true,
      })
    );

    // Création avec boostRequested -> refusée
    await assertFails(
      setDoc(adRef, {
        userId: 'user_b1',
        title: 'Appartement vue mer',
        status: 'PENDING_REVIEW',
        price: 250000,
        boostRequested: true,
      })
    );

    // Création avec featuredPausedAt -> refusée
    await assertFails(
      setDoc(adRef, {
        userId: 'user_b1',
        title: 'Appartement vue mer',
        status: 'PENDING_REVIEW',
        price: 250000,
        featuredPausedAt: new Date().toISOString(),
      })
    );

    // Création avec publishedAt -> refusée (B17)
    await assertFails(
      setDoc(adRef, {
        userId: 'user_b1',
        title: 'Appartement vue mer',
        status: 'PENDING_REVIEW',
        price: 250000,
        publishedAt: new Date().toISOString(),
      })
    );

    // Création avec moderatedAt -> refusée (B17)
    await assertFails(
      setDoc(adRef, {
        userId: 'user_b1',
        title: 'Appartement vue mer',
        status: 'PENDING_REVIEW',
        price: 250000,
        moderatedAt: new Date().toISOString(),
      })
    );
  });

  // 16. B2 : freeBoosts (champ historique) verrouillé dans privilegedKeys
  it('B2: interdit l auto-attribution de freeBoosts sur le profil utilisateur', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'user_b2'), {
        role: 'USER',
        name: 'Test B2',
        freeBoostsRemaining: 0,
      });
    });

    const userDb = testEnv.authenticatedContext('user_b2').firestore();
    const userRef = doc(userDb, 'users', 'user_b2');

    // Tentative de modification de freeBoosts -> refusée
    await assertFails(
      updateDoc(userRef, {
        freeBoosts: 20,
      })
    );
  });

  // 17. B4 : Le contenu d une annonce ACTIVE est verrouillé en mise à jour directe (doit passer par resubmitAd)
  it('B4: interdit au propriétaire de modifier directement le contenu d une annonce ACTIVE', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'ads', 'ad_active_b4'), {
        userId: 'user_b4',
        title: 'Titre Original Approuve',
        description: 'Description initiale',
        status: 'ACTIVE',
        price: 100000,
      });
    });

    const userDb = testEnv.authenticatedContext('user_b4').firestore();
    const adRef = doc(userDb, 'ads', 'ad_active_b4');

    // Tentative de mise à jour directe du titre sur annonce ACTIVE -> refusée
    await assertFails(
      updateDoc(adRef, {
        title: 'Titre Frauduleux Modifie Sans Moderation',
      })
    );

    // Tentative de mise à jour du prix sur annonce ACTIVE -> refusée
    await assertFails(
      updateDoc(adRef, {
        price: 500,
      })
    );
  });

  it('synchro du nom: le propriétaire peut modifier seul contactName sur une annonce ACTIVE, pas autre chose', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'ads', 'ad_active_name'), {
        userId: 'user_name',
        title: 'Titre approuve',
        contactName: 'Ancien Nom',
        status: 'ACTIVE',
        price: 100000,
      });
    });

    const userDb = testEnv.authenticatedContext('user_name').firestore();
    const otherDb = testEnv.authenticatedContext('user_autre').firestore();
    const adRef = doc(userDb, 'ads', 'ad_active_name');

    await assertSucceeds(updateDoc(adRef, { contactName: 'Nouveau Nom' }));
    await assertFails(updateDoc(adRef, { contactName: 'Nouveau Nom', title: 'Titre modifie' }));
    await assertFails(updateDoc(adRef, { contactName: '' }));
    await assertFails(updateDoc(adRef, { contactName: 'x'.repeat(81) }));
    await assertFails(updateDoc(doc(otherDb, 'ads', 'ad_active_name'), { contactName: 'Pirate' }));
  });

  // 18. B31 : idVerificationStatus ne peut pas être repassé à PENDING si déjà VERIFIED
  it('B31: interdit de repasser idVerificationStatus à PENDING si le statut est déjà VERIFIED', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'user_b31_kyc'), {
        role: 'USER',
        name: 'Verified User',
        idVerificationStatus: 'VERIFIED',
      });
    });

    const userDb = testEnv.authenticatedContext('user_b31_kyc').firestore();
    const userRef = doc(userDb, 'users', 'user_b31_kyc');

    // Tentative de réinitialisation vers PENDING -> refusée
    await assertFails(
      updateDoc(userRef, {
        idVerificationStatus: 'PENDING',
      })
    );
  });

  // 19. B31 : settings/system_config protégé pour super admin uniquement, notifications auto-créables interdites
  it('B31: seul un SUPER_ADMIN peut écrire settings/system_config, les clients ne créent pas de notifications', async () => {
    const adminDb = testEnv.authenticatedContext('admin_simple', { role: 'ADMIN' }).firestore();
    const superAdminDb = testEnv.authenticatedContext('super_admin', { role: 'SUPER_ADMIN' }).firestore();
    const userDb = testEnv.authenticatedContext('user_notif').firestore();

    const sysConfigAdmin = doc(adminDb, 'settings', 'system_config');
    const sysConfigSuper = doc(superAdminDb, 'settings', 'system_config');

    // Admin simple tente d'écrire system_config -> refusé
    await assertFails(
      setDoc(sysConfigAdmin, {
        registeredPhones: ['+24177112233'],
      })
    );

    // Super Admin écrit system_config -> autorisé
    await assertSucceeds(
      setDoc(sysConfigSuper, {
        registeredPhones: ['+24177112233'],
      })
    );

    // Client tente de s'auto-créer une notification -> refusé
    const notifRef = doc(userDb, 'user_notifications', 'user_notif_n1');
    await assertFails(
      setDoc(notifRef, {
        userId: 'user_notif',
        title: 'Fausse notification',
        createdAt: new Date().toISOString(),
      })
    );
  });

  // 20. Durcissements Audit Sécurité : promo bienvenue, statut Employeur, téléphone, hasVideo, contactName KYC, ad_views
  it('interdit la falsification des champs promo, employeur, téléphone, hasVideo, contactName vérifié et ad_views', async () => {
    const uid = 'sec_user_1';
    const userDb = testEnv.authenticatedContext(uid).firestore();
    const userRef = doc(userDb, 'users', uid);

    // 1. Création avec champs privilégiés promo/employeur/ban/téléphone -> refusée
    await assertFails(
      setDoc(userRef, {
        role: 'USER',
        name: 'Fraudeur Promo',
        welcomePromoEligible: true,
        welcomePromoRemainingAds: 99,
      })
    );
    await assertFails(
      setDoc(userRef, {
        role: 'USER',
        name: 'Faux Employeur',
        isVerifiedEmployer: true,
      })
    );
    await assertFails(
      setDoc(userRef, {
        role: 'USER',
        name: 'Soumission Employeur Incomplète',
        businessVerificationStatus: 'PENDING',
      })
    );

    // Création légitime
    await assertSucceeds(
      setDoc(userRef, {
        role: 'USER',
        name: 'Utilisateur Légitime',
        termsAccepted: true,
      })
    );

    // Tentative de falsifier accountType/isEmployerAccount directement côté client -> refusée
    await assertFails(
      updateDoc(userRef, {
        accountType: 'EMPLOYER',
        isEmployerAccount: true,
      })
    );

    // Soumission Employeur complète -> autorisée si preuve + téléphone pro + adresse présents (accountType posé par serveur)
    await assertSucceeds(
      updateDoc(userRef, {
        companyPhone: '+24107001122',
        businessAddress: 'Boulevard Triomphal, Libreville',
        businessProofType: 'RCCM',
        businessProofUrl: `business_verifications/${uid}/rccm.pdf`,
        businessVerificationStatus: 'PENDING',
      })
    );

    // Tentative de falsification de téléphone, promo ou bannissement après création -> refusée
    await assertFails(updateDoc(userRef, { contactPhone: '+24177999999' }));
    await assertFails(updateDoc(userRef, { isBanned: false, bannedAt: null }));
    await assertFails(updateDoc(userRef, { welcomePromoRemainingAds: 3 }));
    await assertFails(updateDoc(userRef, { isVerifiedEmployer: true }));

    // Préparation d'une annonce vérifiée KYC pour tester l'immuabilité de contactName, hasVideo et isEmployerVerified
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adb = ctx.firestore();
      await setDoc(doc(adb, 'ads', 'ad_verified_lock_1'), {
        userId: uid,
        title: 'Annonce Vérifiée Test',
        description: 'Description détaillée conforme aux règles.',
        price: 15000,
        status: 'ACTIVE',
        isOwnerVerified: true,
        contactName: 'Identité Vérifiée',
        hasVideo: false,
        isEmployerVerified: false,
      });
    });

    const adRef = doc(userDb, 'ads', 'ad_verified_lock_1');
    await assertFails(updateDoc(adRef, { hasVideo: true }));
    await assertFails(updateDoc(adRef, { isEmployerVerified: true }));
    await assertFails(updateDoc(adRef, { contactName: 'Usurpation Nom' }));

    // ad_views est strictement fermé en écriture client
    await assertFails(
      setDoc(doc(userDb, 'ad_views', 'ad_verified_lock_1_fake'), {
        adId: 'ad_verified_lock_1',
        viewerUid: uid,
      })
    );
  });

  // 15. Notifications, Admin Inbox, Entreprises, Candidatures & nouvelles clés protégées
  it('verrouille user_notifications, admin_notifications, alert_subscriptions, push_tokens, companies, job_applications et nouvelles clés protégées', async () => {
    const ownerUid = 'notif_owner_1';
    const otherUid = 'notif_other_2';
    const recruiterUid = 'recruiter_3';
    const adminUid = 'mod_admin_4';
    const superUid = 'super_admin_5';

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adb = ctx.firestore();
      await setDoc(doc(adb, 'users', ownerUid), { role: 'USER', name: 'Owner' });
      await setDoc(doc(adb, 'users', otherUid), { role: 'USER', name: 'Other' });
      await setDoc(doc(adb, 'users', recruiterUid), {
        role: 'USER',
        name: 'Recruiter',
        companyId: 'comp_1',
        companyRole: 'RECRUITER',
      });
      await setDoc(doc(adb, 'users', adminUid), { role: 'ADMIN', name: 'Mod' });
      await setDoc(doc(adb, 'users', superUid), { role: 'SUPER_ADMIN', name: 'Super' });

      await setDoc(doc(adb, 'user_notifications', 'n1'), {
        userId: ownerUid,
        type: 'AD_VALIDATED',
        title: 'Annonce publiée',
        message: 'En ligne',
        isRead: false,
        timestamp: Date.now(),
      });
      await setDoc(doc(adb, 'admin_notifications', 'an_mod'), {
        audience: 'ADMIN',
        type: 'NEW_REPORT',
        title: 'Signalement',
        isRead: false,
        timestamp: Date.now(),
      });
      await setDoc(doc(adb, 'admin_notifications', 'an_super'), {
        audience: 'SUPER_ADMIN',
        type: 'PAYMENT_NEEDS_REVIEW',
        title: 'Paiement à vérifier',
        isRead: false,
        timestamp: Date.now(),
      });
      await setDoc(doc(adb, 'companies', 'comp_1'), {
        ownerUid,
        name: 'Gabon Tech SARL',
        companyPhone: '+24107001122',
        businessAddress: 'Libreville',
        isPublic: true,
        memberUids: [ownerUid, recruiterUid],
      });
      await setDoc(doc(adb, 'companies', 'comp_private'), {
        ownerUid,
        name: 'Private SARL',
        isPublic: false,
        memberUids: [ownerUid],
      });
      await setDoc(doc(adb, 'job_applications', 'app_1'), {
        adId: 'ad_job_1',
        companyId: 'comp_1',
        employerOwnerUid: ownerUid,
        candidateUid: otherUid,
        status: 'NEW',
      });
      await setDoc(doc(adb, 'alert_subscriptions', 'al_1'), {
        userId: ownerUid,
        label: 'Toyota',
        enabled: true,
      });
      await setDoc(doc(adb, 'ads', 'ad_lock_new'), {
        userId: ownerUid,
        title: 'Test clés',
        status: 'PENDING_REVIEW',
      });
    });

    const ownerDb = testEnv.authenticatedContext(ownerUid).firestore();
    const otherDb = testEnv.authenticatedContext(otherUid).firestore();
    const recruiterDb = testEnv.authenticatedContext(recruiterUid).firestore();
    const adminDb = testEnv.authenticatedContext(adminUid, { role: 'ADMIN' }).firestore();
    const superDb = testEnv.authenticatedContext(superUid, { role: 'SUPER_ADMIN' }).firestore();
    const anonDb = testEnv.unauthenticatedContext().firestore();

    // user_notifications : create refusé, update limité à isRead bool + readAt, delete autorisé uniquement au propriétaire / super admin
    await assertFails(
      setDoc(doc(ownerDb, 'user_notifications', 'fake_n'), {
        userId: ownerUid,
        title: 'Spoof',
        isRead: false,
      })
    );
    await assertFails(deleteDoc(doc(recruiterDb, 'user_notifications', 'n1')));
    await assertFails(updateDoc(doc(ownerDb, 'user_notifications', 'n1'), { isRead: 'yes' }));
    await assertFails(updateDoc(doc(ownerDb, 'user_notifications', 'n1'), { title: 'Hacked' }));
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'user_notifications', 'n1'), {
        isRead: true,
        readAt: new Date().toISOString(),
      })
    );
    await assertSucceeds(deleteDoc(doc(ownerDb, 'user_notifications', 'n1')));

    // seenNotificationIds et nouvelles clés privilégiées sur /users
    await assertFails(updateDoc(doc(ownerDb, 'users', ownerUid), { seenNotificationIds: ['x'] }));
    await assertFails(updateDoc(doc(ownerDb, 'users', ownerUid), { isVip: true }));
    await assertFails(updateDoc(doc(ownerDb, 'users', ownerUid), { scheduledDowngradeTier: 'PRO' }));
    await assertFails(updateDoc(doc(ownerDb, 'users', ownerUid), { companyId: 'comp_1' }));

    // nouvelles clés verrouillées sur /ads
    await assertFails(updateDoc(doc(ownerDb, 'ads', 'ad_lock_new'), { reviewPausedAt: '2026-01-01' }));
    await assertFails(updateDoc(doc(ownerDb, 'ads', 'ad_lock_new'), { maxPhotos: 5 }));
    await assertFails(updateDoc(doc(ownerDb, 'ads', 'ad_lock_new'), { paidVideo: true }));
    await assertFails(updateDoc(doc(ownerDb, 'ads', 'ad_lock_new'), { isTest: false }));
    await assertFails(updateDoc(doc(ownerDb, 'ads', 'ad_lock_new'), { companyId: 'comp_1' }));

    // admin_notifications : ADMIN lit ADMIN only, SUPER_ADMIN lit tout, user bloqué
    await assertFails(getDoc(doc(ownerDb, 'admin_notifications', 'an_mod')));
    await assertSucceeds(getDoc(doc(adminDb, 'admin_notifications', 'an_mod')));
    await assertFails(getDoc(doc(adminDb, 'admin_notifications', 'an_super')));
    await assertSucceeds(getDoc(doc(superDb, 'admin_notifications', 'an_super')));
    await assertSucceeds(updateDoc(doc(adminDb, 'admin_notifications', 'an_mod'), { isRead: true }));
    await assertFails(setDoc(doc(superDb, 'admin_notifications', 'an_fake'), { audience: 'ADMIN' }));

    // companies : lecture publique si isPublic==true, privé sinon, écriture client refusée
    await assertSucceeds(getDoc(doc(anonDb, 'companies', 'comp_1')));
    await assertFails(getDoc(doc(anonDb, 'companies', 'comp_private')));
    await assertSucceeds(getDoc(doc(ownerDb, 'companies', 'comp_private')));
    await assertFails(updateDoc(doc(ownerDb, 'companies', 'comp_1'), { name: 'Hacked' }));

    // job_applications : lecture pour candidat + recruteur + admin, pas tiers
    await assertSucceeds(getDoc(doc(otherDb, 'job_applications', 'app_1')));
    await assertSucceeds(getDoc(doc(recruiterDb, 'job_applications', 'app_1')));
    await assertFails(getDoc(doc(anonDb, 'job_applications', 'app_1')));
    await assertFails(
      setDoc(doc(otherDb, 'job_applications', 'app_fake'), {
        companyId: 'comp_1',
        candidateUid: otherUid,
      })
    );

    // alert_subscriptions : owner read only, push_tokens & ad_click_events fermés
    await assertSucceeds(getDoc(doc(ownerDb, 'alert_subscriptions', 'al_1')));
    await assertFails(getDoc(doc(otherDb, 'alert_subscriptions', 'al_1')));
    await assertFails(setDoc(doc(ownerDb, 'alert_subscriptions', 'al_fake'), { userId: ownerUid }));
    await assertFails(setDoc(doc(ownerDb, 'push_tokens', 'tok_1'), { userId: ownerUid }));
    await assertFails(setDoc(doc(ownerDb, 'ad_click_events', 'clk_1'), { adId: 'ad_1' }));
  });
});


