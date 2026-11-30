/**
 * Website URL rules shared by the vault service (stored URL) and the add/edit form preview
 * (AppFlow D13): bare domains get `https://`; only `https:` or `http://localhost|127.0.0.1`.
 */
import { AppError, LIMITS } from '@securevault/shared';

export const INVALID_URL_MESSAGE =
  'Enter a web address starting with https:// (or http://localhost).';
const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1']);

export function invalidUrl(): AppError {
  return new AppError('VALIDATION_ERROR', 'Some fields are invalid.', {
    fieldErrors: { url: [INVALID_URL_MESSAGE] },
  });
}

export function normalizeUrl(input: string): { url: string; origin: string; host: string } {
  const trimmed = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    throw invalidUrl();
  }
  const ok =
    u.hostname !== '' &&
    (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(u.hostname))) &&
    u.username === '' &&
    u.password === '';
  if (!ok || u.href.length > LIMITS.urlMaxChars) throw invalidUrl();
  return { url: u.href, origin: u.origin, host: u.host };
}

/** Non-throwing variant for live previews. */
export function tryNormalizeUrl(
  input: string,
): { url: string; origin: string; host: string } | null {
  try {
    return normalizeUrl(input);
  } catch {
    return null;
  }
}
