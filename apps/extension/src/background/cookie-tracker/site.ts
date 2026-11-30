/**
 * Registrable site of a host (TRD §11.1) via the Public Suffix List bundled in tldts — including
 * private domains, so `user.github.io` stays separate from `other.github.io`. IPs and
 * single-label hosts such as `localhost` are their own site.
 */
import { getDomain } from 'tldts';

export function siteOf(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

/** Cookie `domain` → host: strip a leading dot, lower-case (TRD §11.1). */
export function normalizeCookieDomain(domain: string): string {
  return domain.replace(/^\./, '').toLowerCase();
}

export function partyOf(cookieDomain: string, pageSite: string): 'first' | 'third' {
  return siteOf(normalizeCookieDomain(cookieDomain)) === pageSite ? 'first' : 'third';
}
