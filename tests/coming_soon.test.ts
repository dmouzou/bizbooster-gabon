import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { ComingSoonPage } from '../src/components/ComingSoonPage';
import {
  isTestingBypassHost,
  resolveComingSoonFlag,
  shouldShowComingSoonPage,
} from '../src/utils/comingSoon';

describe('Page Bientôt en ligne & contrôle Super Admin', () => {
  it('affiche le logo BIZBOOSTER, la tagline et le message en français', () => {
    const html = renderToString(React.createElement(ComingSoonPage));
    expect(html).toContain('BIZ');
    expect(html).toContain('BOOST');
    expect(html).toContain('ER');
    expect(html).toContain('BUY · SELL · GROW');
    expect(html).toContain('Notre plateforme arrive bientôt en ligne');
    expect(html).toContain('Ouverture prochaine');
    expect(html).toContain('Mise en ligne imminente');
    expect(html).not.toContain('Accès public temporairement fermé');
  });

  it('autorise toujours bizbooster-gabon-e08ff.web.app et localhost pour les tests, et bloque les domaines personnalisés', () => {
    expect(isTestingBypassHost('bizbooster-gabon-e08ff.web.app')).toBe(true);
    expect(isTestingBypassHost('BIZBOOSTER-GABON-E08FF.WEB.APP')).toBe(true);
    expect(isTestingBypassHost('bizbooster-gabon.web.app')).toBe(false);
    expect(isTestingBypassHost('localhost')).toBe(true);
    expect(isTestingBypassHost('127.0.0.1')).toBe(true);
    expect(isTestingBypassHost('bizboosterstore.com')).toBe(false);
    expect(isTestingBypassHost('www.bizboosterstore.com')).toBe(false);

    expect(shouldShowComingSoonPage(true, 'bizbooster-gabon-e08ff.web.app')).toBe(false);
    expect(shouldShowComingSoonPage(true, 'localhost')).toBe(false);
    expect(shouldShowComingSoonPage(true, 'bizboosterstore.com')).toBe(true);
    expect(shouldShowComingSoonPage(true, 'www.bizboosterstore.com')).toBe(true);
    expect(shouldShowComingSoonPage(false, 'bizboosterstore.com')).toBe(false);
  });

  it('active Coming Soon par défaut (ON) si settings/public_config ou le champ est absent', () => {
    expect(resolveComingSoonFlag(undefined)).toBe(true);
    expect(resolveComingSoonFlag(null)).toBe(true);
    expect(resolveComingSoonFlag({})).toBe(true);
    expect(resolveComingSoonFlag({ comingSoon: true })).toBe(true);
    expect(resolveComingSoonFlag({ comingSoon: false })).toBe(false);
  });

  it('relie App.tsx, AdminPanel.tsx et firestore.rules à settings/public_config', () => {
    const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
    const adminSource = fs.readFileSync(path.resolve('src/components/AdminPanel.tsx'), 'utf-8');
    const rulesSource = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');

    expect(appSource).toContain('resolveComingSoonFlag(data)');
    expect(appSource).toContain('shouldShowComingSoonPage(comingSoonMode, currentHostname)');
    expect(adminSource).toContain('resolveComingSoonFlag(data)');
    expect(adminSource).toContain('comingSoon: nextVal');
    expect(adminSource).toContain('comingSoonPasswordModal');
    expect(adminSource).toContain('reauthenticateWithCredential');
    expect(adminSource).toContain('isSuper && (');
    expect(rulesSource).toContain('function hasRecentAuth()');
    expect(rulesSource).toContain("settingId != 'public_config'");
    expect(rulesSource).toContain("affectedKeys().hasAny(['comingSoon'])");
    expect(rulesSource).toContain('hasRecentAuth()');
  });
});
