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
