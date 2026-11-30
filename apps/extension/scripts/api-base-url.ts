/**
 * Build-time guard for the API base URL (TRD §4.2, §12.12): the extension may only talk to an
 * HTTPS API, except a local development server on localhost / 127.0.0.1.
 */
export const DEFAULT_API_BASE_URL = 'http://localhost:8080/api/v1';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

export function resolveApiBaseUrl(raw: string | undefined): string {
  const value = raw === undefined || raw.trim() === '' ? DEFAULT_API_BASE_URL : raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`WXT_API_BASE_URL is not a valid URL: "${value}"`);
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error(
      `WXT_API_BASE_URL must use https:// (http:// is allowed only for localhost or 127.0.0.1); got "${value}"`,
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('WXT_API_BASE_URL must not contain credentials');
  }
  if (url.search !== '' || url.hash !== '') {
    throw new Error('WXT_API_BASE_URL must not contain a query string or fragment');
  }
  // Normalise: no trailing slash, so callers can append "/auth/login".
  return url.href.replace(/\/+$/, '');
}
