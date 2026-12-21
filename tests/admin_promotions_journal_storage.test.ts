import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ActivityJournalPanel } from '../src/components/ActivityJournalPanel';
import { PromotionsAdminPanel } from '../src/components/PromotionsAdminPanel';
import {
  hydratePersonalizationFromUser,
  recordAdInteraction,
  getUserPreferences,
  getUserSelectedPreferences,
} from '../src/utils/personalization';
import { ActivityJournalEntry, PromotionItem } from '../src/types';

describe('Suite Admin & Confidentialité : Promotions, Journal Holistique & Sans localStorage', () => {
  beforeEach(() => {
    hydratePersonalizationFromUser(null);
  });

  it('personalization.ts fonctionne en mémoire et par hydratation Firestore sans dépendre de localStorage', () => {
    hydratePersonalizationFromUser({
      id: 'user_abc',
      preferences: {
        preferredCategories: ['IMMOBILIER'],
        preferredProvinces: ['Estuaire'],
      },
      personalizationSignals: {
        categories: { IMMOBILIER: 3 },
        locations: { Libreville: 2 },
        viewedAdIds: ['ad_1'],
      },
    });

    const selected = getUserSelectedPreferences();
    expect(selected.preferredCategories).toEqual(['IMMOBILIER']);
    expect(selected.preferredProvinces).toEqual(['Estuaire']);

    recordAdInteraction({
      id: 'ad_2',
      title: 'Villa Akanda',
      mainCategory: 'IMMOBILIER',
      price: 500000,
      description: 'Test',
      contactPhone: '+24174000000',
      contactName: 'Test',
      durationDays: 30,
      status: 'ACTIVE',
      location: { province: 'Estuaire', city: 'Akanda', neighborhood: 'Angondjé' },
    });

    const prefs = getUserPreferences();
    expect(prefs.viewedAdIds).toContain('ad_2');
    expect(prefs.categories.IMMOBILIER).toBe(4);

    // Réinitialisation à la déconnexion
    hydratePersonalizationFromUser(null);
    expect(getUserPreferences().viewedAdIds).toEqual([]);
  });

  it("ActivityJournalPanel masque les entrées sensibles aux modérateurs mais les affiche au Super Admin", () => {
    const entries: ActivityJournalEntry[] = [
      {
        id: 'log_public',
        action: 'APPROVE_AD',
        category: 'MODERATION',
        source: 'ADMIN_PANEL',
        severity: 'INFO',
        sensitive: false,
        summary: 'Annonce validée publiquement',
        actorName: 'Modérateur A',
        createdAt: '2026-12-19T12:00:00.000Z',
      },
      {
        id: 'log_secret',
        action: 'DELETE_USER_ACCOUNT',
        category: 'ACCOUNTS',
        source: 'ADMIN_PANEL',
        severity: 'CRITICAL',
        sensitive: true,
        summary: 'Compte supprimé par Super Admin',
        actorName: 'Super Admin',
        createdAt: '2026-12-19T13:00:00.000Z',
      },
    ];

    const moderatorHtml = renderToString(
      React.createElement(ActivityJournalPanel, { entries, isSuper: false })
    );
    expect(moderatorHtml).toContain('Annonce validée publiquement');
    expect(moderatorHtml).not.toContain('Compte supprimé par Super Admin');
    expect(moderatorHtml).toContain('Vue Modérateur');

    const superHtml = renderToString(
      React.createElement(ActivityJournalPanel, { entries, isSuper: true })
    );
    expect(superHtml).toContain('Annonce validée publiquement');
    expect(superHtml).toContain('Compte supprimé par Super Admin');
    expect(superHtml).toContain('Accès Complet Super Admin');
  });

  it('PromotionsAdminPanel affiche la promotion système des 100 premiers comptes et les coupons', () => {
    const promotions: PromotionItem[] = [
      {
        id: 'welcome_first_100',
        kind: 'PROMOTION',
        name: 'Offre de Bienvenue — 100 Premiers Comptes',
        description: '-60% sur les 3 premières annonces',
        discountType: 'PERCENT',
        discountValue: 60,
        scopes: ['AD_PUBLISH'],
        applyToBaseOnly: true,
        isActive: true,
        isWelcomeFirst100: true,
        enrolledAccountsCount: 12,
        maxAccountsCount: 100,
        maxUsesPerUser: 3,
        currentUsesCount: 18,
      },
      {
        id: 'coupon_1',
        kind: 'COUPON',
        name: 'Coupon Décembre',
        code: 'DEC2026',
        discountType: 'FIXED_FCFA',
        discountValue: 1500,
        scopes: ['AD_PUBLISH'],
        isActive: false,
        currentUsesCount: 4,
      },
    ];

    const html = renderToString(
      React.createElement(PromotionsAdminPanel, { promotions })
    ).replace(/<!-- -->/g, '');
    expect(html).toContain('Offre de Bienvenue');
    expect(html).toContain('12 / 100');
    expect(html).toContain('DEC2026');
    expect(html).toContain('Coupon Décembre');
  });
});
