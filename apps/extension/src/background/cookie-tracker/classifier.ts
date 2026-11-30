/**
 * Cookie purpose classification (TRD §11.4): exact name → longest wildcard prefix → name
 * heuristic (`guessed`) → unknown. Data: Open Cookie Database (Apache-2.0, see data/…/NOTICE.md).
 */
import type { CookieCategory } from '@securevault/shared';
import type { CookieDb } from '../../../scripts/cookie-db-build.js';
import generated from './cookie-db.generated.json';

export interface Classification {
  category: CookieCategory;
  provider: string | null;
  description: string | null;
  guessed: boolean;
}

export const HEURISTIC_DESCRIPTION = 'Likely keeps you signed in or protects forms.';
const ESSENTIAL_HEURISTIC =
  /^(sess|session|sid$|phpsessid|jsessionid|asp\.net_sessionid|connect\.sid|csrf|xsrf|_csrf|__host-|__secure-)/i;

const DB = generated as unknown as CookieDb;

export function classifyCookie(name: string, db: CookieDb = DB): Classification {
  // 1. Exact, case-sensitive.
  if (Object.hasOwn(db.exact, name)) {
    const [category, provider, description] = db.exact[name] ?? ['unknown', null, null];
    return { category, provider, description, guessed: false };
  }
  // 2. Longest wildcard prefix (the list is sorted longest first).
  for (const [prefix, category, provider, description] of db.wildcard) {
    if (name.startsWith(prefix)) return { category, provider, description, guessed: false };
  }
  // 3. Heuristic.
  if (ESSENTIAL_HEURISTIC.test(name)) {
    return {
      category: 'essential',
      provider: null,
      description: HEURISTIC_DESCRIPTION,
      guessed: true,
    };
  }
  return { category: 'unknown', provider: null, description: null, guessed: false };
}
