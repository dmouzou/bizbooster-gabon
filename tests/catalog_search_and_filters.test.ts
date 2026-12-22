import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  CatalogFilterState,
  doesAdMatchSearchQuery,
  filterCatalogAds,
  getSearchSuggestions,
  getZeroResultsFallbackSuggestions,
  normalizeSearchText,
} from '../src/utils/catalogSearchAndFilters';
import { FilterSheet, FilterSheetProps } from '../src/components/FilterSheet';
import { SearchRow } from '../src/components/navigation/SearchRow';
import { Ad } from '../src/types';

const FUTURE_ISO = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
const FUTURE_EVENT_DAY = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

function makeBaseState(overrides: Partial<CatalogFilterState> = {}): CatalogFilterState {
  return {
    activeCategory: 'ALL',
    searchQuery: '',
    isVipCornerActive: false,
    isFavoritesOnly: false,
    globalTransaction: 'ALL',
    globalProvince: '',
    globalCity: '',
    priceMin: '',
    priceMax: '',
    immoTransaction: 'ALL',
    immoPropertyType: 'ALL',
    immoProvince: '',
    immoCity: '',
    immoNeighborhood: '',
    vehicleSubcategory: 'ALL',
    vehicleBrand: '',
    vehicleModel: '',
    vehicleTransaction: 'ALL',
    vehicleProvince: '',
    vehicleCity: '',
    bricCategory: 'ALL',
    extraProvince: '',
    extraCity: '',
    emploiJobKind: 'ALL',
    emploiJobType: 'ALL',
    emploiProvince: '',
    emploiCity: '',
    tutoringKind: 'ALL',
    tutoringSubject: 'ALL',
    tutoringLevel: 'ALL',
    tutoringProvince: '',
    tutoringCity: '',
    necroMinistry: 'ALL',
    avisFilterCategory: 'ALL',
    autresEmploisFilterSub: 'ALL',
    eventFilterType: 'ALL',
    ...overrides,
  };
}

function makeAd(overrides: Partial<Ad>): Ad {
  return {
    id: overrides.id || 'ad-1',
    title: overrides.title || 'Annonce test',
    description: overrides.description || 'Description suffisamment détaillée pour les tests unitaires.',
    mainCategory: overrides.mainCategory || 'IMMOBILIER',
    transactionType: overrides.transactionType || 'VENTE',
    price: overrides.price ?? 100000,
    priceUnit: overrides.priceUnit || 'total',
    status: 'ACTIVE',
    expiresAt: FUTURE_ISO,
    contactName: 'Annonceur Gabon',
    contactPhone: '+24174000000',
    location: overrides.location || {
      province: 'Estuaire',
      city: 'Libreville',
      neighborhood: 'Louis',
    },
    images: [],
    ...overrides,
  };
}

describe('Système de recherche & filtres multi-catégories', () => {
  const sampleAds: Ad[] = [
    makeAd({
      id: 'ad-immo-1',
      title: 'Villa moderne à louer à La Sablière',
      mainCategory: 'IMMOBILIER',
      transactionType: 'LOCATION',
      propertyType: 'Villa',
      price: 850000,
      location: { province: 'Estuaire', city: 'Akanda', neighborhood: 'Sablière' },
    }),
    makeAd({
      id: 'ad-veh-car',
      title: 'Vente Toyota Hilux 4x4 2021',
      mainCategory: 'MATERIEL_ROULANT',
      transactionType: 'VENTE',
      price: 14500000,
      vehicleData: { category: 'Voitures', brand: 'TOYOTA', model: 'Hilux' },
      location: { province: 'Ogooué-Maritime', city: 'Port-Gentil', neighborhood: 'Centre' },
    }),
    makeAd({
      id: 'ad-veh-engin',
      title: 'Location Pelleteuse Caterpillar chantier',
      description: 'Pelle mécanique disponible immédiatement pour travaux de terrassement à Owendo.',
      mainCategory: 'MATERIEL_ROULANT',
      transactionType: 'LOCATION',
      price: 250000,
      vehicleData: { category: 'Engins de chantiers' },
      location: { province: 'Estuaire', city: 'Owendo', neighborhood: 'Port' },
    }),
    makeAd({
      id: 'ad-bric-1',
      title: 'iPhone 14 Pro Max 256 Go état neuf',
      mainCategory: 'BRIC_A_BRAC',
      transactionType: 'VENTE',
      bricCategory: 'Électronique & Smartphones',
      price: 420000,
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Nzeng-Ayong' },
    }),
    makeAd({
      id: 'ad-emp-offre',
      title: 'Recrute Maçon qualifié pour villa',
      mainCategory: 'EMPLOI',
      transactionType: 'EMPLOYER',
      jobKind: 'OFFRE_EMPLOI',
      domesticJobType: 'Maçons',
      price: 0,
      location: { province: 'Haut-Ogooué', city: 'Franceville', neighborhood: 'Potos' },
    }),
    makeAd({
      id: 'ad-emp-demande',
      title: 'Nounou expérimentée disponible',
      mainCategory: 'EMPLOI',
      transactionType: 'CHERCHE_EMPLOI',
      jobKind: 'DEMANDE_EMPLOI',
      domesticJobType: 'Nounous (garde-bébé)',
      price: 120000,
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'PK8' },
    }),
    makeAd({
      id: 'ad-cours-1',
      title: 'Professeur de Mathématiques à domicile',
      mainCategory: 'COURS_A_DOMICILE',
      transactionType: 'OFFRE',
      price: 5000,
      tutoringData: { kind: 'OFFRE', subject: 'Mathématiques', level: 'Tous niveaux' },
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Glass' },
    }),
    makeAd({
      id: 'ad-necro-1',
      title: "Avis d'obsèques - Hommage solennel",
      mainCategory: 'NECROLOGIE',
      price: 0,
      necrologieData: { ministry: 'Éducation nationale', deceasedName: 'M. Obame' },
    }),
    makeAd({
      id: 'ad-avis-1',
      title: 'Passeport égaré secteur Carrefour Léon Mba',
      mainCategory: 'AVIS_DE_RECHERCHE',
      price: 0,
      avisRechercheData: { category: 'Document ou Titre officiel perdu', targetName: 'Passeport' },
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Centre' },
    }),
    makeAd({
      id: 'ad-autres-1',
      title: 'Comptable senior cherche poste CDI',
      mainCategory: 'AUTRES_EMPLOIS',
      transactionType: 'CHERCHE_EMPLOI',
      price: 450000,
      autresEmploisData: { subCategory: "Demandeur d'emploi", profession: 'Comptable', contractType: 'CDI' },
      location: { province: 'Woleu-Ntem', city: 'Oyem', neighborhood: 'Centre' },
    }),
    makeAd({
      id: 'ad-event-1',
      title: 'Grand Gala des Entrepreneurs du Gabon',
      mainCategory: 'EVENEMENTS',
      price: 25000,
      eventData: { eventType: 'Gala & Cérémonie', eventDate: FUTURE_EVENT_DAY, venue: 'Radisson Blu' },
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Okala' },
    }),
  ];

  it('normalise accents, tirets (bric-à-brac), élisions (d’emploi) et pluriels simples', () => {
    expect(normalizeSearchText("Offre d'emploi Bric-à-Brac")).toBe('offre emploi bric a brac');
    expect(doesAdMatchSearchQuery(sampleAds[3], 'bric-à-brac')).toBe(true);
    expect(doesAdMatchSearchQuery(sampleAds[0], 'villas sabliere')).toBe(true);
    expect(doesAdMatchSearchQuery(sampleAds[6], 'mathematiques')).toBe(true);
    expect(doesAdMatchSearchQuery(sampleAds[7], "avis d'obseques education")).toBe(true);
  });

  it('génère des suggestions multi-rubriques pertinentes et classées', () => {
    const res = getSearchSuggestions(sampleAds, 'Libreville', { showTestAds: false });
    expect(res.totalMatches).toBeGreaterThanOrEqual(5);
    expect(res.matchingCategories.length).toBeGreaterThanOrEqual(3);
    expect(res.topAds.length).toBeLessThanOrEqual(5);

    const exact = getSearchSuggestions(sampleAds, 'Toyota Hilux', { showTestAds: false });
    expect(exact.totalMatches).toBe(1);
    expect(exact.topAds[0].id).toBe('ad-veh-car');
  });

  it('filtre correctement en vue ALL avec transaction, localisation et fourchette de prix', () => {
    const byEmployer = filterCatalogAds(
      sampleAds,
      makeBaseState({ activeCategory: 'ALL', globalTransaction: 'EMPLOYER' }),
      { showTestAds: false, favoriteIds: [] }
    );
    expect(byEmployer.map((a) => a.id)).toContain('ad-emp-offre');
    expect(byEmployer.map((a) => a.id)).toContain('ad-autres-1');

    const byGlobalLoc = filterCatalogAds(
      sampleAds,
      makeBaseState({ activeCategory: 'ALL', globalProvince: 'Woleu-Ntem', globalCity: 'Oyem' }),
      { showTestAds: false, favoriteIds: [] }
    );
    expect(byGlobalLoc.map((a) => a.id)).toEqual(['ad-autres-1']);

    // Le filtre budget doit exclure les rubriques sans prix (Nécrologie, Avis, Maçon bâtiment)
    const byBudget = filterCatalogAds(
      sampleAds,
      makeBaseState({ activeCategory: 'ALL', priceMin: '100000', priceMax: '500000' }),
      { showTestAds: false, favoriteIds: [] }
    );
    expect(byBudget.map((a) => a.id).sort()).toEqual([
      'ad-autres-1',
      'ad-bric-1',
      'ad-emp-demande',
      'ad-veh-engin',
    ]);
  });

  it('filtre chaque catégorie spécialisée y compris Véhicules non-voitures, Bric-à-Brac et Tous niveaux', () => {
    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'IMMOBILIER',
          immoTransaction: 'LOCATION',
          immoPropertyType: 'Villa',
          immoProvince: 'Estuaire',
          immoCity: 'Akanda',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-immo-1']);

    // Engin de chantier sans vehicleData.model stocké doit matcher par mots-clés normalisés
    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'MATERIEL_ROULANT',
          vehicleSubcategory: 'Engins de chantiers',
          vehicleModel: 'Pelleteuses (Excavatrices)',
          vehicleProvince: 'Estuaire',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-veh-engin']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'BRIC_A_BRAC',
          bricCategory: 'Électronique & Smartphones',
          extraCity: 'Libreville',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-bric-1']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'EMPLOI',
          emploiJobKind: 'OFFRE_EMPLOI',
          emploiJobType: 'Maçons',
          emploiProvince: 'Haut-Ogooué',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-emp-offre']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'COURS_A_DOMICILE',
          tutoringSubject: 'Mathématiques',
          tutoringLevel: 'Tous niveaux',
          tutoringCity: 'Libreville',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-cours-1']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({ activeCategory: 'NECROLOGIE', necroMinistry: 'Éducation nationale' }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-necro-1']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'AVIS_DE_RECHERCHE',
          avisFilterCategory: 'Document ou Titre officiel perdu',
          extraCity: 'Libreville',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-avis-1']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'AUTRES_EMPLOIS',
          autresEmploisFilterSub: "Demandeur d'emploi",
          extraProvince: 'Woleu-Ntem',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-autres-1']);

    expect(
      filterCatalogAds(
        sampleAds,
        makeBaseState({
          activeCategory: 'EVENEMENTS',
          eventFilterType: 'Gala & Cérémonie',
          extraCity: 'Libreville',
        }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).toEqual(['ad-event-1']);
  });

  it('rend FilterSheet pour Bric-à-Brac, localisation mobile et fourchette de budget', () => {
    const baseSheetProps: FilterSheetProps = {
      isOpen: true,
      onClose: () => {},
      activeCategory: 'BRIC_A_BRAC',
      resultsCount: 4,
      immoTransaction: 'ALL',
      onChangeImmoTransaction: () => {},
      immoPropertyType: 'ALL',
      onChangeImmoPropertyType: () => {},
      immoProvince: '',
      onChangeImmoProvince: () => {},
      immoCity: '',
      onChangeImmoCity: () => {},
      immoNeighborhood: '',
      onChangeImmoNeighborhood: () => {},
      vehicleSubcategory: 'ALL',
      onChangeVehicleSubcategory: () => {},
      vehicleBrand: '',
      onChangeVehicleBrand: () => {},
      vehicleModel: '',
      onChangeVehicleModel: () => {},
      vehicleTransaction: 'ALL',
      onChangeVehicleTransaction: () => {},
      emploiJobKind: 'ALL',
      onChangeEmploiJobKind: () => {},
      emploiJobType: 'ALL',
      onChangeEmploiJobType: () => {},
      emploiProvince: '',
      onChangeEmploiProvince: () => {},
      emploiCity: '',
      onChangeEmploiCity: () => {},
      tutoringKind: 'ALL',
      onChangeTutoringKind: () => {},
      tutoringSubject: 'ALL',
      onChangeTutoringSubject: () => {},
      tutoringLevel: 'ALL',
      onChangeTutoringLevel: () => {},
      tutoringProvince: '',
      onChangeTutoringProvince: () => {},
      tutoringCity: '',
      onChangeTutoringCity: () => {},
      necroMinistry: 'ALL',
      onChangeNecroMinistry: () => {},
      avisFilterCategory: 'ALL',
      onChangeAvisFilterCategory: () => {},
      autresEmploisFilterSub: 'ALL',
      onChangeAutresEmploisFilterSub: () => {},
      eventFilterType: 'ALL',
      onChangeEventFilterType: () => {},
      globalTransaction: 'ALL',
      onChangeGlobalTransaction: () => {},
      bricCategory: 'ALL',
      onChangeBricCategory: () => {},
      priceMin: '50000',
      priceMax: '200000',
      isVipCornerActive: false,
      onToggleVipCorner: () => {},
      onResetAllFilters: () => {},
    };

    const bricHtml = renderToString(React.createElement(FilterSheet, baseSheetProps));
    expect(bricHtml).toContain('Rayon Bric-à-Brac');
    expect(bricHtml).toContain('Électronique &amp; Smartphones');
    expect(bricHtml).toContain('Budget (FCFA)');
    expect(bricHtml).toContain('Toutes les 9 provinces');

    const enginHtml = renderToString(
      React.createElement(FilterSheet, {
        ...baseSheetProps,
        activeCategory: 'MATERIEL_ROULANT',
        vehicleSubcategory: 'Engins de chantiers',
      })
    );
    expect(enginHtml).toContain('Type d&#x27;Engin de Chantier');
    expect(enginHtml).toContain('Pelleteuses (Excavatrices)');
  });

  it('rend SearchRow avec bouton de recherche et support des suggestions', () => {
    const html = renderToString(
      React.createElement(SearchRow, {
        value: 'Toyota',
        onChange: () => {},
        onOpenFilterSheet: () => {},
        hasActiveFilters: true,
        suggestions: {
          totalMatches: 2,
          matchingCategories: [{ category: 'MATERIEL_ROULANT', label: 'Matériel roulant', count: 2 }],
          topAds: [sampleAds[1]],
        },
      })
    );
    expect(html).toContain('id="search-row-submit-button"');
    expect(html).toContain('value="Toyota"');
  });

  it("ne contourne aucun filtre pour les annonces d'un compte VIP exonéré, mais les inclut dans « Voir plutôt » à égalité avec les annonces boostées", () => {
    const vipAccountAd = makeAd({
      id: 'ad-vip-exempt',
      title: 'Bureau de standing à Libreville',
      mainCategory: 'IMMOBILIER',
      transactionType: 'LOCATION',
      propertyType: 'Bureau / Local commercial',
      price: 1200000,
      isOwnerVip: true,
      ownerTier: 'VIP' as any,
      publishedAt: '2026-12-10T10:00:00.000Z',
      location: { province: 'Estuaire', city: 'Libreville', neighborhood: 'Louis' },
    });
    const newerBoostedAd = makeAd({
      id: 'ad-boosted-std',
      title: 'Appartement récent à Akanda',
      mainCategory: 'IMMOBILIER',
      transactionType: 'VENTE',
      propertyType: 'Appartement',
      price: 35000000,
      isFeatured: true,
      featuredUntil: FUTURE_ISO,
      featuredAt: '2026-12-12T10:00:00.000Z',
      ownerTier: 'STANDARD',
      location: { province: 'Estuaire', city: 'Akanda', neighborhood: 'Angondjé' },
    });
    const nonPromotedAd = makeAd({
      id: 'ad-normal-1',
      title: 'Studio simple',
      mainCategory: 'IMMOBILIER',
      price: 150000,
    });

    const pool = [...sampleAds, vipAccountAd, newerBoostedAd, nonPromotedAd];

    // 1. Aucun contournement de filtre pour le compte VIP (catégorie, recherche, transaction, ville ou budget)
    expect(
      filterCatalogAds(
        pool,
        makeBaseState({ activeCategory: 'MATERIEL_ROULANT' }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).not.toContain('ad-vip-exempt');

    expect(
      filterCatalogAds(
        pool,
        makeBaseState({ activeCategory: 'IMMOBILIER', immoTransaction: 'VENTE' }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).not.toContain('ad-vip-exempt');

    expect(
      filterCatalogAds(
        pool,
        makeBaseState({ activeCategory: 'ALL', searchQuery: 'Toyota' }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).not.toContain('ad-vip-exempt');

    expect(
      filterCatalogAds(
        pool,
        makeBaseState({ activeCategory: 'IMMOBILIER', priceMax: '500000' }),
        { showTestAds: false, favoriteIds: [] }
      ).map((a) => a.id)
    ).not.toContain('ad-vip-exempt');

    // 2. Suggestions « Voir plutôt » : boostées + VIP en priorité à égalité, complétées équitablement par des annonces organiques récentes
    const voirPlutot = getZeroResultsFallbackSuggestions(pool, {
      activeCategory: 'IMMOBILIER',
      showTestAds: false,
    });
    expect(voirPlutot.slice(0, 2).map((a) => a.id)).toEqual(['ad-boosted-std', 'ad-vip-exempt']);
    expect(voirPlutot.length).toBeGreaterThanOrEqual(2);
  });

  it("prend en charge les préfixes courts ('i', 'par') tout en excluant les parcelles lors d'une recherche « villa »", () => {
    const villaAd = makeAd({
      id: 'ad-villa-real',
      title: 'Superbe Villa 4 chambres avec piscine et groupe',
      mainCategory: 'IMMOBILIER',
      transactionType: 'LOCATION',
      propertyType: 'Villa',
      price: 1500000,
    });
    const parcelleAd = makeAd({
      id: 'ad-parcelle-other',
      title: 'Parcelle clôturée 800 m² avec titre foncier',
      description: 'Terrain plat prêt à bâtir à Angondjé Château, accès bitumé.',
      mainCategory: 'IMMOBILIER',
      transactionType: 'VENTE',
      propertyType: 'Terrain / Parcelle',
      price: 28000000,
    });
    const iphoneAd = makeAd({
      id: 'ad-iphone-other',
      title: 'Iphone 17 PRO - 512 GB',
      description: 'Smartphone neuf sous scellé à Libreville.',
      mainCategory: 'BRIC_A_BRAC',
      transactionType: 'VENTE',
      bricCategory: 'Électronique & Smartphones',
      price: 900000,
    });

    const all = [iphoneAd, parcelleAd, villaAd];

    expect(
      filterCatalogAds(all, makeBaseState({ activeCategory: 'ALL', searchQuery: 'i' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toContain('ad-iphone-other');

    expect(
      filterCatalogAds(all, makeBaseState({ activeCategory: 'ALL', searchQuery: 'par' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toContain('ad-parcelle-other');

    expect(
      filterCatalogAds(all, makeBaseState({ activeCategory: 'ALL', searchQuery: 'villa' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toEqual(['ad-villa-real']);
  });

  it('gère les mots vides français, fautes de frappe et évite les faux positifs sous-chaînes (moto vs motoculteur)', () => {
    const motoAd = makeAd({
      id: 'ad-moto-real',
      title: 'Moto Yamaha 125cc neuve',
      mainCategory: 'MATERIEL_ROULANT',
    });
    const motoculteurAd = makeAd({
      id: 'ad-motoculteur',
      title: 'Motoculteur agricole diesel',
      mainCategory: 'BRIC_A_BRAC',
    });
    const toyotaAd = makeAd({
      id: 'ad-toyota-typo',
      title: 'Toyota Prado TXL 2021',
      mainCategory: 'MATERIEL_ROULANT',
    });

    const pool = [motoAd, motoculteurAd, toyotaAd];

    expect(
      filterCatalogAds(pool, makeBaseState({ activeCategory: 'ALL', searchQuery: 'moto' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toEqual(['ad-moto-real']);

    expect(
      filterCatalogAds(pool, makeBaseState({ activeCategory: 'ALL', searchQuery: 'toyta' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toEqual(['ad-toyota-typo']);

    expect(
      filterCatalogAds(pool, makeBaseState({ activeCategory: 'ALL', searchQuery: 'la moto de yamaha' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toEqual(['ad-moto-real']);
  });

  it('trouve les résultats de manière continue pour tous les préfixes progressifs (cam, cami, camio, camion, ordi, appa)', () => {
    const camionAd = makeAd({
      id: 'ad-camion-benne',
      title: 'Camion Benne HOWO Sinotruk 10 roues 20m³',
      mainCategory: 'MATERIEL_ROULANT',
      vehicleData: { category: 'Camions Bennes' },
      location: { province: 'Estuaire', city: 'Owendo', neighborhood: "Port d'Owendo" },
    });
    const ordiAd = makeAd({
      id: 'ad-ordinateur',
      title: 'Ordinateur portable HP EliteBook i7',
      mainCategory: 'BRIC_A_BRAC',
    });
    const appartAd = makeAd({
      id: 'ad-appartement',
      title: 'Appartement F3 moderne à Akanda',
      mainCategory: 'IMMOBILIER',
    });

    const pool = [camionAd, ordiAd, appartAd];

    for (const prefix of ['c', 'ca', 'cam', 'cami', 'camio', 'camion']) {
      expect(
        filterCatalogAds(pool, makeBaseState({ activeCategory: 'ALL', searchQuery: prefix }), {
          showTestAds: false,
          favoriteIds: [],
        }).map((a) => a.id)
      ).toEqual(['ad-camion-benne']);

      expect(
        getSearchSuggestions(pool, prefix, { showTestAds: false }).totalMatches
      ).toBe(1);
    }

    expect(
      filterCatalogAds(pool, makeBaseState({ activeCategory: 'ALL', searchQuery: 'ordi' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toEqual(['ad-ordinateur']);

    expect(
      filterCatalogAds(pool, makeBaseState({ activeCategory: 'ALL', searchQuery: 'appa' }), {
        showTestAds: false,
        favoriteIds: [],
      }).map((a) => a.id)
    ).toEqual(['ad-appartement']);
  });

  it('applique les améliorations inspirées de Typesense (préfixes non bloqués par le fuzzy, transpositions, synonymes symétriques et phrase pog)', () => {
    const terrainAd = makeAd({ id: 'ad-terrain', title: 'Terrain plat 1000 m² à Akanda', mainCategory: 'IMMOBILIER' });
    const terreAd = makeAd({ id: 'ad-terre', title: 'Livraison de terre végétale', mainCategory: 'BRIC_A_BRAC' });
    const ordiAd = makeAd({ id: 'ad-ordi', title: 'Ordinateur Dell XPS 15', mainCategory: 'BRIC_A_BRAC' });
    const ordreAd = makeAd({ id: 'ad-ordre', title: 'Remise en ordre électrique maison', mainCategory: 'EMPLOI' });
    const villaAd = makeAd({ id: 'ad-villa-tr', title: 'Villa F5 avec piscine', mainCategory: 'IMMOBILIER' });
    const pcAd = makeAd({ id: 'ad-pc', title: 'PC HP Pavilion neuf', mainCategory: 'BRIC_A_BRAC' });
    const frigoAd = makeAd({ id: 'ad-frigo', title: 'Frigo Samsung 400L', mainCategory: 'BRIC_A_BRAC' });
    const btpAd = makeAd({ id: 'ad-btp', title: 'Entreprise BTP tous corps d’état', mainCategory: 'EMPLOI' });
    const pogAd = makeAd({
      id: 'ad-pog',
      title: 'Appartement à louer',
      location: { province: 'Ogooué-Maritime', city: 'Port-Gentil', neighborhood: 'Centre' },
    });
    const owendoPortAd = makeAd({
      id: 'ad-owendo-port',
      title: 'Terrain proche Port d’Owendo',
      location: { province: 'Estuaire', city: 'Owendo', neighborhood: 'Port' },
    });

    const pool = [terrainAd, terreAd, ordiAd, ordreAd, villaAd, pcAd, frigoAd, btpAd, pogAd, owendoPortAd];

    // 1. Préfixe non masqué par un voisin fuzzy (dist 1)
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'terr' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toContain('ad-terrain');
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'ordi' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toContain('ad-ordi');

    // 2. Transposition adjacente (Damerau-Levenshtein = distance 1)
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'vlila' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toContain('ad-villa-tr');

    // 3. Synonymes symétriques
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'laptop' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toContain('ad-pc');
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'congelateur' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toContain('ad-frigo');
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'batiment' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toContain('ad-btp');

    // 4. Synonyme de phrase exacte "pog" -> "port gentil" (jamais "Port d'Owendo")
    expect(
      filterCatalogAds(pool, makeBaseState({ searchQuery: 'pog' }), { showTestAds: false, favoriteIds: [] }).map((a) => a.id)
    ).toEqual(['ad-pog']);
  });

  it('n’indexe jamais les noms de fichiers CV/documents privés et normalise les caractères spéciaux (SEARCH-01 & SEARCH-06)', () => {
    const privateDocAd = makeAd({
      id: 'ad-private-cv',
      mainCategory: 'AUTRES_EMPLOIS',
      title: 'Assistant administratif',
      description: 'Poste basé à Libreville',
      cvFileName: 'CV_Confidentiel_Jean_Dupont_Secret99.pdf',
      cvVisibility: 'EMPLOYERS_ONLY',
      autresEmploisData: {
        subCategory: "Demandeur d'emploi",
        jobDocFileName: 'Diplome_Prive_XYZ777.pdf',
      },
    });

    expect(
      filterCatalogAds([privateDocAd], makeBaseState({ searchQuery: 'Secret99' }), {
        showTestAds: false,
        favoriteIds: [],
      })
    ).toHaveLength(0);

    expect(
      filterCatalogAds([privateDocAd], makeBaseState({ searchQuery: 'XYZ777' }), {
        showTestAds: false,
        favoriteIds: [],
      })
    ).toHaveLength(0);

    expect(normalizeSearchText('***+++@@@###$$$')).toBe('');
  });
});
