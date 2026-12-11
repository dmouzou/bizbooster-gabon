import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  getCanonicalRedirectUrl,
  redirectFromDefaultFirebaseDomains,
} from '../src/utils/domainRedirect';

describe('Client-side default Firebase domain redirect', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('redirects bizbooster-gabon.web.app and bizbooster-gabon.firebaseapp.com to bizboosterstore.com preserving path, query, and hash', () => {
    expect(
      getCanonicalRedirectUrl({
        hostname: 'bizbooster-gabon.web.app',
        pathname: '/',
        search: '',
        hash: '',
      }),
    ).toBe('https://bizboosterstore.com/');

    expect(
      getCanonicalRedirectUrl({
        hostname: 'bizbooster-gabon.firebaseapp.com',
        pathname: '/annonces/123',
        search: '?cat=immo',
        hash: '#details',
      }),
    ).toBe('https://bizboosterstore.com/annonces/123?cat=immo#details');

    expect(
      getCanonicalRedirectUrl({
        hostname: 'BIZBOOSTER-GABON.WEB.APP',
        pathname: '/publier',
        search: '',
        hash: '',
      }),
    ).toBe('https://bizboosterstore.com/publier');
  });

  it('does not redirect dev site, custom domain, or localhost', () => {
    for (const hostname of [
      'bizbooster-gabon-e08ff.web.app',
      'bizbooster-gabon-e08ff.firebaseapp.com',
      'bizboosterstore.com',
      'www.bizboosterstore.com',
      'localhost',
      '127.0.0.1',
    ]) {
      expect(
        getCanonicalRedirectUrl({
          hostname,
          pathname: '/',
          search: '',
          hash: '',
        }),
      ).toBeNull();
    }
  });

  it('calls window.location.replace and returns true on default Firebase domains', () => {
    const replace = vi.fn();
    vi.stubGlobal('window', {
      location: {
        hostname: 'bizbooster-gabon.web.app',
        pathname: '/test',
        search: '?a=1',
        hash: '#x',
        replace,
      },
    });

    expect(redirectFromDefaultFirebaseDomains()).toBe(true);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('https://bizboosterstore.com/test?a=1#x');
  });

  it('returns false without calling replace on dev or canonical domains', () => {
    const replace = vi.fn();
    vi.stubGlobal('window', {
      location: {
        hostname: 'bizbooster-gabon-e08ff.web.app',
        pathname: '/',
        search: '',
        hash: '',
        replace,
      },
    });

    expect(redirectFromDefaultFirebaseDomains()).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});
