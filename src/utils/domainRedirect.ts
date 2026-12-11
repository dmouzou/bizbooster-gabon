const DEFAULT_FIREBASE_HOSTS = new Set([
  'bizbooster-gabon.web.app',
  'bizbooster-gabon.firebaseapp.com',
]);

const CANONICAL_ORIGIN = 'https://bizboosterstore.com';

export interface RedirectLocationLike {
  hostname: string;
  pathname: string;
  search: string;
  hash: string;
}

/**
 * Returns the canonical bizboosterstore.com URL when visiting via a default
 * Firebase Hosting domain, or null when no redirect is needed.
 */
export function getCanonicalRedirectUrl(loc: RedirectLocationLike): string | null {
  if (!DEFAULT_FIREBASE_HOSTS.has(loc.hostname.toLowerCase())) {
    return null;
  }
  return `${CANONICAL_ORIGIN}${loc.pathname}${loc.search}${loc.hash}`;
}

/**
 * Redirects visitors arriving via default Firebase domains to bizboosterstore.com.
 * Returns true if a redirect was triggered.
 */
export function redirectFromDefaultFirebaseDomains(): boolean {
  if (typeof window === 'undefined' || !window.location) {
    return false;
  }
  const targetUrl = getCanonicalRedirectUrl(window.location);
  if (!targetUrl) {
    return false;
  }
  window.location.replace(targetUrl);
  return true;
}
