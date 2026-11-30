/**
 * Cookie → `CookieMeta` (TRD §11.2–11.3). SECURITY: TRD §12.7 — `toCookieMeta` copies fields one
 * by one and never reads `value`; nothing returned here can carry a cookie value.
 */
import {
  COOKIE_TRACKER,
  type CookieCategory,
  type CookieCounts,
  type CookieMeta,
} from '@securevault/shared';
import type { Browser } from 'wxt/browser';
import { classifyCookie } from './classifier.js';
import { normalizeCookieDomain, partyOf } from './site.js';

export type ChromeCookie = Browser.cookies.Cookie;

const SAME_SITE: Record<string, CookieMeta['sameSite']> = {
  no_restriction: 'no_restriction',
  lax: 'lax',
  strict: 'strict',
  unspecified: 'unspecified',
};

export function toCookieMeta(c: ChromeCookie, pageSite: string): CookieMeta {
  const domain = normalizeCookieDomain(c.domain);
  const cls = classifyCookie(c.name);
  // Explicit field-by-field mapping — never `{ ...c }`.
  return {
    name: c.name,
    domain,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: SAME_SITE[c.sameSite] ?? 'unspecified',
    session: c.session,
    expiresAt: c.session || c.expirationDate === undefined ? null : Math.floor(c.expirationDate),
    partitioned: c.partitionKey !== undefined,
    party: partyOf(domain, pageSite),
    category: cls.category,
    provider: cls.provider,
    description: cls.description,
    guessed: cls.guessed,
  };
}

/** Dedupe key `name|domain|path|partitionKey` (TRD §11.2). */
export function cookieKey(c: ChromeCookie): string {
  return [c.name, normalizeCookieDomain(c.domain), c.path, c.partitionKey?.topLevelSite ?? ''].join(
    '|',
  );
}

/** Map + dedupe + cap (500) in one pass; raw cookies are dropped as soon as they are mapped. */
export function mapCookies(raw: readonly ChromeCookie[], pageSite: string): CookieMeta[] {
  const seen = new Set<string>();
  const out: CookieMeta[] = [];
  for (const c of raw) {
    if (out.length >= COOKIE_TRACKER.maxCookiesPerSite) break;
    const key = cookieKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(toCookieMeta(c, pageSite));
  }
  return out;
}

export function countCookies(cookies: readonly CookieMeta[]): CookieCounts {
  const byCategory: Record<CookieCategory, number> = {
    essential: 0,
    functional: 0,
    analytics: 0,
    advertising: 0,
    unknown: 0,
  };
  let first = 0;
  for (const c of cookies) {
    byCategory[c.category]++;
    if (c.party === 'first') first++;
  }
  return { total: cookies.length, first, third: cookies.length - first, byCategory };
}
