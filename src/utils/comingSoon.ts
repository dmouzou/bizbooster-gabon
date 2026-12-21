/**
 * Hostnames that remain accessible for testing even when Coming Soon mode is enabled.
 */
export function isTestingBypassHost(hostname: string): boolean {
  const normalized = (hostname || '').trim().toLowerCase();
  return (
    normalized === 'bizbooster-gabon-e08ff.web.app' ||
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '0.0.0.0'
  );
}

/**
 * Resolves the `comingSoon` flag from `settings/public_config`.
 * Defaults to `true` (ON) when the document or field is absent.
 */
export function resolveComingSoonFlag(data?: { comingSoon?: unknown } | null): boolean {
  if (data && typeof data.comingSoon === 'boolean') {
    return data.comingSoon;
  }
  return true;
}

/**
 * Determines whether the current hostname should display the Coming Soon page.
 */
export function shouldShowComingSoonPage(comingSoonFlag: boolean, hostname: string): boolean {
  if (!comingSoonFlag) return false;
  return !isTestingBypassHost(hostname);
}
