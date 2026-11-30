/**
 * Pure CSV → cookie DB transform (TRD §11.5), shared by the build script and its tests.
 * No Node APIs here so the extension's browser-only type-check covers it.
 */
import type { CookieCategory } from '@securevault/shared';

export type DbEntry = [
  category: CookieCategory,
  provider: string | null,
  description: string | null,
];
export interface CookieDb {
  exact: Record<string, DbEntry>;
  /** Sorted by prefix length desc, then prefix, so the first match is the longest. */
  wildcard: [prefix: string, ...DbEntry][];
}

/** OCD category → SecureVault category (TRD §11.4). */
export const OCD_CATEGORY: Record<string, CookieCategory> = {
  Necessary: 'essential',
  Security: 'essential',
  Functional: 'functional',
  Personalization: 'functional',
  Analytics: 'analytics',
  Marketing: 'advertising',
};

/** RFC 4180 parser: quoted fields, "" escapes, CRLF/LF, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text.charAt(i + 1) === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const clean = (s: string | undefined): string | null => {
  const t = (s ?? '').trim();
  return t === '' ? null : t;
};

export function buildCookieDb(csv: string): { db: CookieDb; rows: number; duplicates: number } {
  const [header, ...rows] = parseCsv(csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv);
  if (header === undefined) throw new Error('empty CSV');
  const col = (name: string): number => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`missing column ${name}`);
    return i;
  };
  const iName = col('Cookie / Data Key name');
  const iCat = col('Category');
  const iPlatform = col('Platform');
  const iDesc = col('Description');
  const iWild = col('Wildcard match');
  const exact: Record<string, DbEntry> = {};
  const wildcard = new Map<string, DbEntry>();
  let duplicates = 0;
  for (const r of rows) {
    const name = (r[iName] ?? '').trim();
    if (name === '') continue;
    const category = OCD_CATEGORY[(r[iCat] ?? '').trim()];
    if (category === undefined)
      throw new Error(`unknown OCD category "${r[iCat] ?? ''}" for ${name}`);
    const entry: DbEntry = [category, clean(r[iPlatform]), clean(r[iDesc])];
    const target = (r[iWild] ?? '').trim() === '1' ? wildcard : null;
    // First row in CSV order wins for duplicate names (deterministic).
    if (target !== null) {
      if (wildcard.has(name)) duplicates++;
      else wildcard.set(name, entry);
    } else if (Object.hasOwn(exact, name)) duplicates++;
    else exact[name] = entry;
  }
  const sortedExact = Object.fromEntries(
    Object.keys(exact)
      .sort()
      .map((k) => [k, exact[k] as DbEntry]),
  );
  const sortedWildcard = [...wildcard.entries()]
    .sort(([a], [b]) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
    .map(([prefix, e]) => [prefix, ...e] as [string, ...DbEntry]);
  return { db: { exact: sortedExact, wildcard: sortedWildcard }, rows: rows.length, duplicates };
}
