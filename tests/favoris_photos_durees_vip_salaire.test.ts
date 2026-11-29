import fs from 'fs';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { getVisibleFavoriteIds } from '../src/utils/ads';
import { ILLUSTRATIONS, getAdCoverImage, getAdIllustration, slugifyAdType } from '../src/utils/adIllustrations';
import { formatAdPrice, getPriceOrSalaryLabel, normalizeJobSeekerSalary } from '../src/utils/formatters';
import { PRICING_CONFIG } from '../src/data/categoriesData';
import { PRICING_DURATIONS } from '../functions/src/pricing';
import { Step4Pricing } from '../src/features/publish/components/Step4Pricing';
import { CatalogVipSwitch } from '../src/components/CatalogVipSwitch';
import type { Ad } from '../src/types';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const ad = (overrides: Partial<Ad>): Ad =>
  ({
    id: 'a',
    mainCategory: 'IMMOBILIER',
    status: 'ACTIVE',
    expiresAt: '2026-12-30T12:00:00Z',
    price: 1000,
    ...overrides,
  }) as Ad;

describe('Favoris : seules les annonces consultables sont comptées', () => {
  const ads = [
    ad({ id: 'ok' }),
    ad({ id: 'expired', expiresAt: '2026-11-01T00:00:00Z' }),
    ad({ id: 'pending', status: 'PENDING_REVIEW' }),
  ];

  it('masque les favoris expirés, non publiés ou introuvables', () => {
    expect(getVisibleFavoriteIds(ads, ['ok', 'expired', 'pending', 'deleted'], false, NOW)).toEqual(['ok']);
  });

  it('fait réapparaître un favori après renouvellement', () => {
    const renewed = [ad({ id: 'expired' })];
    expect(getVisibleFavoriteIds(renewed, ['expired'], false, NOW)).toEqual(['expired']);
  });
});

describe('Illustrations des annonces sans photo', () => {
  it('fournit un fichier pour chaque catégorie et chaque type, public et admin', () => {
    for (const category of Object.values(ILLUSTRATIONS)) {
      const names = [category.slug, ...Object.keys(category.types).map((t) => `${category.slug}-${slugifyAdType(t)}`)];
      for (const name of names) {
        expect(fs.existsSync(`public/illustrations/${name}.svg`), name).toBe(true);
        expect(fs.existsSync(`admin/public/illustrations/${name}.svg`), name).toBe(true);
      }
    }
  });

  it('choisit l illustration selon le type, avec repli sur la catégorie', () => {
    expect(getAdIllustration(ad({ propertyType: 'Villa' }))).toBe('/illustrations/immobilier-villa.svg');
    expect(getAdIllustration(ad({ propertyType: 'Inconnu' as any }))).toBe('/illustrations/immobilier.svg');
  });

  it('préfère toujours la photo de l annonceur', () => {
    expect(getAdCoverImage(ad({ images: ['https://example.com/p.webp'] }))).toBe('https://example.com/p.webp');
    expect(getAdCoverImage(ad({ images: [] }))).toBe('/illustrations/immobilier.svg');
  });
});

describe('Durées de publication', () => {
  it('propose 3, 7, 15, 30 et 60 jours aux tarifs du serveur', () => {
    expect(PRICING_CONFIG.durations.map((d) => d.days)).toEqual([3, 7, 15, 30, 60]);
    for (const d of PRICING_CONFIG.durations) expect(PRICING_DURATIONS[d.days]).toBe(d.price);
  });

  it('affiche les cinq durées à l étape Prix & Durée', () => {
    const html = renderToString(
      React.createElement(Step4Pricing, {
        mainCategory: 'IMMOBILIER', transactionType: 'VENTE', price: 1000, onPriceChange: () => {},
        priceMax: '', onPriceMaxChange: () => {}, priceUnit: 'total', onPriceUnitChange: () => {},
        durationDays: 30, onDurationDaysChange: () => {}, isBoostFeatured: false,
        onIsBoostFeaturedChange: () => {}, serverQuote: null, quoteLoading: false, quoteError: null,
        isExempt: false, totalBillCalculated: 9500, photoCount: 0, hasVideo: false,
      })
    );
    for (const d of PRICING_CONFIG.durations) expect(html).toContain(d.label);
  });
});

describe('Salaire minimum des demandeurs d emploi', () => {
  const seeker = ad({ mainCategory: 'EMPLOI', jobKind: 'DEMANDE_EMPLOI', price: 150000, priceMax: 250000 });

  it('reprend l ancien maximum comme minimum', () => {
    const normalized = normalizeJobSeekerSalary(seeker);
    expect(normalized.price).toBe(250000);
    expect(normalized.priceMax).toBeUndefined();
    expect(formatAdPrice(seeker)).toMatch(/^Min\. 250\s000 FCFA$/);
    expect(getPriceOrSalaryLabel(seeker)).toBe('Salaire minimum souhaité');
  });

  it('laisse les offres d employeurs inchangées', () => {
    const offer = ad({ mainCategory: 'EMPLOI', jobKind: 'OFFRE_EMPLOI', price: 150000, priceMax: 250000 });
    expect(normalizeJobSeekerSalary(offer)).toBe(offer);
    expect(formatAdPrice(offer)).toContain(' - ');
  });
});

describe('Sélecteur Coin VIP', () => {
  it('affiche les deux choix et l état actif', () => {
    const html = renderToString(
      React.createElement(CatalogVipSwitch, { isVipActive: true, vipCount: 3, onChange: () => {} })
    );
    expect(html).toContain('Toutes les annonces');
    expect(html).toContain('Coin VIP');
    expect(html).toContain('aria-pressed="true"');
  });
});
