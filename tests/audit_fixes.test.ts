import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { formatFCFA, formatRemainingTime } from '../src/utils/formatters';
import { normalizeAdPriceToMonthly, sortAdsByPriceDesc } from '../src/utils/personalization';
import { isAdVipCornerEligible as clientVipEligible } from '../src/utils/vipCorner';
import { isAdVipCornerEligible as serverVipEligible } from '../functions/src/vipCorner';
import { extractOwnedStoragePath } from '../functions/src/storageHelpers';
import { CatalogVipSwitch } from '../src/components/CatalogVipSwitch';
import { Step5Preview } from '../src/features/publish/components/Step5Preview';
import type { Ad } from '../src/types';

describe('Suite de vérification des correctifs audit & UI', () => {
  it('U14 : formatFCFA gère NaN et formatRemainingTime affiche < 1h en minutes', () => {
    expect(formatFCFA(Number.NaN)).toBe('0 FCFA');
    expect(formatFCFA('invalide' as unknown as number)).toBe('0 FCFA');
    const inThirtyMins = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const res = formatRemainingTime(inThirtyMins);
    expect(res.isExpired).toBe(false);
    expect(res.label).toContain('< 1h');
  });

  it('U13 : normalise les loyers horaires et trie correctement par prix décroissant', () => {
    const hourly = { id: 'h', price: 2000, priceUnit: 'heure', mainCategory: 'MATERIEL_ROULANT' } as Ad;
    const daily = { id: 'd', price: 15000, priceUnit: 'jour', mainCategory: 'MATERIEL_ROULANT' } as Ad;
    const monthly = { id: 'm', price: 300000, priceUnit: 'mois', mainCategory: 'MATERIEL_ROULANT' } as Ad;
    expect(normalizeAdPriceToMonthly(hourly)).toBe(352000);
    expect(normalizeAdPriceToMonthly(daily)).toBe(450000);
    expect(normalizeAdPriceToMonthly(monthly)).toBe(300000);

    const sorted = sortAdsByPriceDesc([monthly, daily, hourly]);
    expect(sorted[0].id).toBe('d');
    expect(sorted[1].id).toBe('h');
    expect(sorted[2].id).toBe('m');
  });

  it('F7 : refuse les annonces VIP sans sous-type explicite (pas de contournement par champ vide)', () => {
    const missingTypeImmo = { mainCategory: 'IMMOBILIER', transactionType: 'VENTE', price: 90_000_000 };
    expect(clientVipEligible(missingTypeImmo as any)).toBe(false);
    expect(serverVipEligible(missingTypeImmo)).toBe(false);

    const missingTypeVeh = { mainCategory: 'MATERIEL_ROULANT', transactionType: 'VENTE', price: 40_000_000 };
    expect(clientVipEligible(missingTypeVeh as any)).toBe(false);
    expect(serverVipEligible(missingTypeVeh)).toBe(false);
  });

  it('UI : Step5Preview évite le double slash et CatalogVipSwitch n a pas de contour doré', () => {
    const switchHtml = renderToString(
      React.createElement(CatalogVipSwitch, {
        isVipCornerActive: false,
        onToggleVipCorner: () => {},
        vipEligibleCount: 2,
      })
    );
    expect(switchHtml).not.toContain('border-amber-300');

    const previewHtml = renderToString(
      React.createElement(Step5Preview, {
        title: 'Villa Charbonnages',
        mainCategory: 'IMMOBILIER',
        transactionType: 'LOCATION',
        price: 1500000,
        priceUnit: 'mois',
        province: 'Estuaire',
        city: 'Libreville',
        neighborhood: 'Charbonnages',
        description: 'Belle villa',
        photos: [],
        contactName: 'Izaan',
        contactPhone: '+24174000000',
        durationDays: 30,
        isBoostFeatured: false,
        isVipEligible: true,
        illustrationUrl: '/illustrations/immobilier-villa.svg',
        onOpenCgu: () => {},
      })
    );
    expect(previewHtml).toContain('/ mois');
    expect(previewHtml).not.toContain('// mois');
  });

  it('S7/S8/S9 : extractOwnedStoragePath valide bucket, dossier autorisé et UID propriétaire', () => {
    const valid = extractOwnedStoragePath(
      'https://firebasestorage.googleapis.com/v0/b/bizbooster-gabon.firebasestorage.app/o/ads%2Fuser123%2Fphoto.webp?alt=media',
      'user123',
      ['ads']
    );
    expect(valid).toBe('ads/user123/photo.webp');

    expect(
      extractOwnedStoragePath(
        'https://firebasestorage.googleapis.com/v0/b/foreign-bucket.appspot.com/o/ads%2Fuser123%2Fphoto.webp?alt=media',
        'user123',
        ['ads']
      )
    ).toBeNull();

    expect(
      extractOwnedStoragePath(
        'https://firebasestorage.googleapis.com/v0/b/bizbooster-gabon.firebasestorage.app/o/ads%2FotherUser%2Fphoto.webp?alt=media',
        'user123',
        ['ads']
      )
    ).toBeNull();

    expect(
      extractOwnedStoragePath(
        'https://firebasestorage.googleapis.com/v0/b/bizbooster-gabon.firebasestorage.app/o/kyc%2Fuser123%2Fid.jpg?alt=media',
        'user123',
        ['ads']
      )
    ).toBeNull();
  });

  it('S5 : assertSuperAdmin rejette isSuperAdmin booléen et setRole protège la gouvernance Super Admin', () => {
    const adminAuthSrc = fs.readFileSync(path.resolve(__dirname, '../functions/src/adminAuth.ts'), 'utf-8');
    expect(adminAuthSrc).not.toContain('token.isSuperAdmin === true');
    expect(adminAuthSrc).not.toContain('userData?.isSuperAdmin === true');

    const setRoleSrc = fs.readFileSync(path.resolve(__dirname, '../functions/src/setRole.ts'), 'utf-8');
    expect(setRoleSrc).toContain('Un Super Administrateur ne peut pas être modifié ou rétrogradé depuis l\'interface.');
    expect(setRoleSrc).toContain('Vous ne pouvez pas modifier votre propre rôle Super Administrateur.');
    expect(setRoleSrc).toContain('Un compte utilisateur standard ne peut pas être promu administrateur depuis l\'interface');
    expect(setRoleSrc).toContain("Seule la promotion d'un modérateur (ADMIN) vers Super Administrateur (SUPER_ADMIN) est autorisée");
  });
});
