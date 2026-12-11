# BIZBOOSTER Gabon

Plateforme web d'annonces classées au Gabon (Immobilier, Matériel Roulant, Bric-à-Brac, Emploi Maison & Bâtiment, Cours à Domicile, Nécrologie, Avis de Recherche, Autres Emplois et Événements) avec paiement Mobile Money (SingPay : Airtel Money & Moov Money) et cockpit d'administration séparé.

## Prérequis

- Node.js 24 (`functions/package.json` cible Node 24)
- Firebase CLI (`firebase-tools`) pour le déploiement et les émulateurs

## Installation locale

```bash
npm ci
npm --prefix admin ci
npm --prefix functions ci
```

Configurer les variables Firebase Web (`VITE_FIREBASE_*`) dans `.env.local` à la racine du projet.

## Commandes principales

- `npm run dev` : lance le frontend (`:3000`) et le panneau admin (`:3001`)
- `npm run lint` : vérification TypeScript (`tsc --noEmit`)
- `npm run build` : compilation production de `dist-frontend/` et `dist-admin/`
- `npm run check:budget` : vérifie la taille gzip du bundle principal (`<= 150 KB`)
- `npm test` : suite de tests Vitest frontend/contrat
- `npm --prefix functions run lint && npm --prefix functions run build` : lint et compilation des Cloud Functions v2
- `npm run deploy:dev` : déploie le frontend sur le site de dev (`https://bizbooster-gabon-e08ff.web.app`)
- `npm run promote:prod` : promeut la version validée du site de dev vers le site réel (`https://bizbooster-gabon.web.app`) sans recompiler
- `npm run deploy:prod` : déploie les sites de production (`frontend` -> `bizbooster-gabon.web.app` et `admin` -> `bizbooster-admin.web.app`)

## Déploiement Firebase Hosting (Dev -> Production)

- **Site de dev (`target: dev`)** : `https://bizbooster-gabon-e08ff.web.app` (déployé automatiquement sur la branche `dev` ou via `npm run deploy:dev`).
- **Site réel / production (`target: frontend`)** : `https://bizbooster-gabon.web.app` (déployé sur la branche `main`, via `npm run promote:prod`, ou via `npm run deploy:prod`).
- **Admin (`target: admin`)** : `https://bizbooster-admin.web.app`.

## Authentification SMS OTP (Infobip 2FA)

L'authentification par SMS repose exclusivement sur les Cloud Functions (`functions/src/infobip.ts`) et l'API Infobip 2FA (canal SMS uniquement ; WhatsApp n'est pas utilisé).

### Variables serveur & Secret Manager

Ne jamais exposer ces valeurs dans `.env.local` frontend (`VITE_*`) ni côté client :

- `INFOBIP_BASE_URL` : URL de base assignée au compte (ex. `https://xxxx.api.infobip.com`)
- `INFOBIP_API_KEY` : Clé API privée Infobip (`Authorization: App <KEY>`)
- `INFOBIP_2FA_APPLICATION_ID` : Identifiant de l'application 2FA Infobip (créé une fois dans le portail ou via le Cockpit Super Admin)
- `INFOBIP_2FA_MESSAGE_ID` : Identifiant du modèle SMS Infobip contenant `{{pin}}`
- `INFOBIP_PIN_LENGTH` : Longueur du code PIN (`6` par défaut)

En production Firebase, configurez-les avec :

```bash
firebase functions:secrets:set INFOBIP_BASE_URL
firebase functions:secrets:set INFOBIP_API_KEY
firebase functions:secrets:set INFOBIP_2FA_APPLICATION_ID
firebase functions:secrets:set INFOBIP_2FA_MESSAGE_ID
```

Vous pouvez également gérer ces identifiants et lancer l'initialisation / les tests d'envoi Airtel Gabon & Moov Africa Gabon depuis le Cockpit Super Admin (onglet **Infobip SMS (+241)**, document `private_config/infobip`).
