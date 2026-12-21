import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { CGU_SECTIONS } from '../src/data/cguData';
import { BUILDING_JOB_TYPES, HOME_JOB_TYPES } from '../src/data/categoriesData';
import { formatAdPrice, isBuildingSectorJobAd } from '../src/utils/formatters';
import { buildAdPayload } from '../src/features/publish/payloadBuilder';
import { Step4Pricing } from '../src/features/publish/components/Step4Pricing';
import { Step5Preview } from '../src/features/publish/components/Step5Preview';
import { AdCard } from '../src/components/AdCard';
import { AdCardCompact } from '../src/components/AdCardCompact';
import { AdDetailModal } from '../src/components/AdDetailModal';
import { AdDetailPage } from '../src/components/AdDetailPage';
import { PhoneAuthModal } from '../src/components/PhoneAuthModal';
import { beginGlobalLoading, endGlobalLoading, withGlobalLoading } from '../src/utils/loadingManager';
import { Ad } from '../src/types';

describe('Mises à jour produit & UI', () => {
  it('Clause 5.4 inclut tous les utilisateurs et Article 1 mentionne uniquement SMS', () => {
    const disclaimer = CGU_SECTIONS.find((s) => s.id === 'clause-non-responsabilite');
    expect(disclaimer).toBeDefined();
    const clause54 = disclaimer!.content.find((line) => line.startsWith('5.4.'));
    expect(clause54).toContain('pour tous les utilisateurs');
    expect(clause54).not.toContain('utilisateurs gabonais');

    const acces = CGU_SECTIONS.find((s) => s.id === 'acces-compte');
    expect(acces!.content.join(' ')).not.toContain('WhatsApp');
  });

  it('Option Boost à la publication utilise un arrière-plan doré et non vert', () => {
    const html = renderToString(
      React.createElement(Step4Pricing, {
        mainCategory: 'IMMOBILIER',
        transactionType: 'VENTE',
        price: 1000000,
        onPriceChange: () => {},
        priceMax: '',
        onPriceMaxChange: () => {},
        priceUnit: 'total',
        onDurationDaysChange: () => {},
        onPriceUnitChange: () => {},
        durationDays: 7,
        isBoostFeatured: true,
        onIsBoostFeaturedChange: () => {},
        serverQuote: null,
        quoteLoading: false,
        quoteError: null,
        isExempt: false,
        totalBillCalculated: 8000,
        photoCount: 1,
        hasVideo: false,
      })
    );

    expect(html).toContain('Option Boost : En tête de liste');
    expect(html).toContain('from-amber-50');
    expect(html).toContain('to-amber-100');
    expect(html).not.toContain('from-emerald-50 to-teal-50');
  });

  it('Supprime l affichage et la saisie du prix pour tous les métiers du secteur du bâtiment (offres & demandes)', () => {
    for (const trade of BUILDING_JOB_TYPES) {
      const buildingOffer: Ad = {
        id: `bat-${trade}`,
        title: `Offre d'emploi - ${trade}`,
        description: 'Recherche ouvrier qualifié',
        mainCategory: 'EMPLOI',
        transactionType: 'EMPLOYER',
        jobKind: 'OFFRE_EMPLOI',
        domesticJobType: trade,
        price: 250000,
        priceUnit: 'mois',
        status: 'ACTIVE',
        contactName: 'Entreprise BTP',
        contactPhone: '+24177123456',
        location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Nzeng-Ayong' },
        images: [],
      };

      expect(isBuildingSectorJobAd(buildingOffer)).toBe(true);
      expect(formatAdPrice(buildingOffer)).toBe('');

      const cardHtml = renderToString(
        React.createElement(AdCard, { ad: buildingOffer, onSelectAd: () => {} })
      );
      expect(cardHtml).not.toContain('250');
      expect(cardHtml).not.toContain('FCFA');

      const compactHtml = renderToString(
        React.createElement(AdCardCompact, { ad: buildingOffer, onSelectAd: () => {} })
      );
      expect(compactHtml).not.toContain('250');
      expect(compactHtml).not.toContain('FCFA');

      const detailModalHtml = renderToString(
        React.createElement(AdDetailModal, {
          ad: buildingOffer,
          onClose: () => {},
          onOpenExtendModal: () => {},
        })
      );
      expect(detailModalHtml).not.toContain('250');
      expect(detailModalHtml).not.toContain('FCFA');

      const detailPageHtml = renderToString(
        React.createElement(AdDetailPage, {
          ad: buildingOffer,
          onClose: () => {},
          onOpenExtendModal: () => {},
        })
      );
      expect(detailPageHtml).not.toContain('250');
      expect(detailPageHtml).not.toContain('FCFA');
    }

    // Les métiers de maison conservent bien l'affichage du salaire
    const homeJobAd: Ad = {
      id: 'home-1',
      title: `Offre d'emploi - ${HOME_JOB_TYPES[0]}`,
      description: 'Nounou expérimentée',
      mainCategory: 'EMPLOI',
      transactionType: 'EMPLOYER',
      jobKind: 'OFFRE_EMPLOI',
      domesticJobType: HOME_JOB_TYPES[0],
      price: 150000,
      priceUnit: 'mois',
      status: 'ACTIVE',
      contactName: 'Famille',
      contactPhone: '+24177123456',
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Glass' },
      images: [],
    };
    expect(isBuildingSectorJobAd(homeJobAd)).toBe(false);
    expect(formatAdPrice(homeJobAd)).toContain('150');

    // Step4Pricing & Step5Preview & buildAdPayload pour le bâtiment
    const step4Html = renderToString(
      React.createElement(Step4Pricing, {
        mainCategory: 'EMPLOI',
        transactionType: 'EMPLOYER',
        domesticJobType: 'Maçons',
        price: 200000,
        onPriceChange: () => {},
        priceMax: '',
        onPriceMaxChange: () => {},
        priceUnit: 'mois',
        onPriceUnitChange: () => {},
        durationDays: 7,
        onDurationDaysChange: () => {},
        isBoostFeatured: false,
        onIsBoostFeaturedChange: () => {},
        serverQuote: null,
        quoteLoading: false,
        quoteError: null,
        isExempt: false,
        totalBillCalculated: 3000,
        photoCount: 0,
        hasVideo: false,
      })
    );
    expect(step4Html).not.toContain('publish-price-input');
    expect(step4Html).toContain('secteur du bâtiment');

    const step5Html = renderToString(
      React.createElement(Step5Preview, {
        title: "Demande d'emploi - Plombiers",
        mainCategory: 'EMPLOI',
        transactionType: 'CHERCHE_EMPLOI',
        domesticJobType: 'Plombiers',
        price: 180000,
        priceUnit: 'mois',
        province: 'Estuaire',
        city: 'Libreville',
        neighborhood: 'Louis',
        description: 'Plombier qualifié',
        photos: [],
        contactName: 'Jean',
        contactPhone: '+24177123456',
        durationDays: 7,
        isBoostFeatured: false,
        isVipEligible: false,
        illustrationUrl: '',
        onOpenCgu: () => {},
      })
    );
    expect(step5Html).not.toContain('180');

    const payload = buildAdPayload({
      id: 'ad-bat-payload',
      title: "Offre d'emploi - Maçons",
      mainCategory: 'EMPLOI',
      transactionType: 'EMPLOYER',
      jobKind: 'OFFRE_EMPLOI',
      domesticJobType: 'Maçons',
      province: 'Estuaire',
      city: 'Libreville',
      neighborhood: 'PK8',
      price: 200000,
      priceMax: 300000,
      priceUnit: 'mois',
      description: 'Maçon qualifié',
      images: [],
      contactPhone: '077123456',
      contactName: 'Entreprise',
      durationDays: 7,
      createdAt: new Date().toISOString(),
    });
    expect(payload.price).toBe(0);
    expect(payload.priceMax).toBeUndefined();
  });

  it('Supprime WhatsApp de la modale d authentification SMS', () => {
    const html = renderToString(
      React.createElement(PhoneAuthModal, {
        isOpen: true,
        onClose: () => {},
        initialMode: 'REGISTER',
      })
    );
    expect(html).not.toContain('WhatsApp');
    expect(html).toContain('SMS');
    // Par défaut : seul le Gabon est visible (pas de Cameroun / Sénégal / Inde)
    expect(html).toContain('Gabon');
    expect(html).not.toContain('Cameroun');
    expect(html).not.toContain('Sénégal');
    expect(html).not.toContain('Inde');
  });

  it('Affiche uniquement les pays sélectionnés par le Super Admin dans PhoneAuthModal', () => {
    const html = renderToString(
      React.createElement(PhoneAuthModal, {
        isOpen: true,
        onClose: () => {},
        initialMode: 'LOGIN',
        allowedAuthCountries: ['GA', 'SN'],
      })
    );
    expect(html).toContain('Gabon');
    expect(html).toContain('Sénégal');
    expect(html).not.toContain('Cameroun');
    expect(html).not.toContain('Ghana');
    expect(html).not.toContain('Inde');
  });

  it('Place Type d opération, puis Coin VIP, puis la barre de recherche dans cet ordre exact', () => {
    const appSource = fs.readFileSync(path.resolve(__dirname, '../src/App.tsx'), 'utf-8');
    const headerSource = fs.readFileSync(path.resolve(__dirname, '../src/components/Header.tsx'), 'utf-8');

    expect(headerSource).not.toContain('SearchRow');
    expect(headerSource).not.toContain('id="top-search-bar"');

    const opIdx = appSource.indexOf("<span>Type d'opération :</span>");
    const vipIdx = appSource.indexOf('<CatalogVipSwitch');
    const searchIdx = appSource.indexOf('id="catalog-search-bar"');

    expect(opIdx).toBeGreaterThan(-1);
    expect(vipIdx).toBeGreaterThan(opIdx);
    expect(searchIdx).toBeGreaterThan(vipIdx);
  });

  it('Gère correctement les tâches concurrentes dans loadingManager', async () => {
    const id1 = beginGlobalLoading('Tâche 1');
    const id2 = beginGlobalLoading('Tâche 2');
    endGlobalLoading(id1);
    endGlobalLoading(id2);

    const result = await withGlobalLoading(Promise.resolve(42), 'Calcul');
    expect(result).toBe(42);
  });
});
