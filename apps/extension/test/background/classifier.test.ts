// Plan step 3.17: cookie purpose database + classifier (TRD §2.6, §11.4–11.5).
// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCookieDb, OCD_CATEGORY, parseCsv } from '../../scripts/cookie-db-build.js';
import {
  classifyCookie,
  HEURISTIC_DESCRIPTION,
} from '../../src/background/cookie-tracker/classifier.js';

const root = join(import.meta.dirname, '..', '..');
const CSV = join(root, 'data/open-cookie-database/open-cookie-database.csv');
const JSON_OUT = join(root, 'src/background/cookie-tracker/cookie-db.generated.json');

describe('pinned Open Cookie Database', () => {
  it('is the pinned file: 2,288 rows and the recorded SHA-256', () => {
    const bytes = readFileSync(CSV);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      'ed4836ea285719d77c7340582be68d355f7358edded50e6b96bb3139fc0eb8c0',
    );
    expect(parseCsv(bytes.toString('utf8')).length - 1).toBe(2288);
    const notice = readFileSync(join(root, 'data/open-cookie-database/NOTICE.md'), 'utf8');
    expect(notice).toContain('7786335566460016f07a50705a92fc781c976f6f');
    expect(notice).toContain('ed4836ea285719d77c7340582be68d355f7358edded50e6b96bb3139fc0eb8c0');
    expect(readFileSync(join(root, 'data/open-cookie-database/LICENSE'), 'utf8')).toContain(
      'Apache License',
    );
  });

  it('generated JSON is up to date with the CSV and ≤ 600 KB', () => {
    const { db, rows, duplicates } = buildCookieDb(readFileSync(CSV, 'utf8'));
    expect(rows).toBe(2288);
    expect(Object.keys(db.exact).length + db.wildcard.length + duplicates).toBe(2288);
    expect(readFileSync(JSON_OUT, 'utf8')).toBe(`${JSON.stringify(db)}\n`);
    expect(statSync(JSON_OUT).size).toBeLessThanOrEqual(600 * 1024);
  });

  it('wildcards are sorted longest first', () => {
    const { db } = buildCookieDb(readFileSync(CSV, 'utf8'));
    for (let i = 1; i < db.wildcard.length; i++) {
      expect((db.wildcard[i - 1]?.[0] ?? '').length).toBeGreaterThanOrEqual(
        (db.wildcard[i]?.[0] ?? '').length,
      );
    }
  });
});

describe('category mapping (TRD §11.4) — all 6 OCD categories', () => {
  it.each([
    ['Necessary', 'essential'],
    ['Security', 'essential'],
    ['Functional', 'functional'],
    ['Personalization', 'functional'],
    ['Analytics', 'analytics'],
    ['Marketing', 'advertising'],
  ])('%s → %s', (ocd, ours) => {
    expect(OCD_CATEGORY[ocd]).toBe(ours);
    const csv = `ID,Platform,Category,Cookie / Data Key name,Domain,Description,Retention period,Data Controller,User Privacy & GDPR Rights Portals,Wildcard match\n1,P,${ocd},n,,d,,,,0\n`;
    expect(buildCookieDb(csv).db.exact.n?.[0]).toBe(ours);
  });

  it('an unknown OCD category fails the build', () => {
    const csv =
      'ID,Platform,Category,Cookie / Data Key name,Domain,Description,Retention period,Data Controller,User Privacy & GDPR Rights Portals,Wildcard match\n1,P,Weird,n,,d,,,,0\n';
    expect(() => buildCookieDb(csv)).toThrow(/unknown OCD category/);
  });
});

describe('classifyCookie', () => {
  it('exact (case-sensitive): _ga → analytics / Google Analytics', () => {
    expect(classifyCookie('_ga')).toMatchObject({
      category: 'analytics',
      provider: 'Google Analytics',
      guessed: false,
    });
    expect(classifyCookie('IDE')).toMatchObject({ category: 'advertising', guessed: false });
    expect(classifyCookie('_GA').category).not.toBe('analytics');
  });

  it('database entries beat the heuristic (D-19)', () => {
    expect(classifyCookie('PHPSESSID')).toMatchObject({
      category: 'functional',
      provider: 'PHP.net',
      guessed: false,
    });
    expect(classifyCookie('ASP.NET_SessionId')).toMatchObject({
      category: 'functional',
      provider: 'ASP.net',
      guessed: false,
    });
    expect(classifyCookie('JSESSIONID')).toMatchObject({
      category: 'functional',
      provider: 'J2EE',
      guessed: false,
    });
    expect(classifyCookie('XSRF-TOKEN')).toMatchObject({ category: 'essential', guessed: false });
    expect(classifyCookie('_csrf')).toMatchObject({
      category: 'essential',
      provider: 'Stonly',
      guessed: false,
    });
  });

  it('wildcard: longest prefix wins', () => {
    expect(classifyCookie('_ga_ABC123')).toMatchObject({
      category: 'analytics',
      provider: 'Google Analytics',
    });
    expect(classifyCookie('_gac_gb_XYZ')).toMatchObject({
      category: 'advertising',
      provider: 'Google Ads',
    });
    expect(classifyCookie('_gac_UA-1')).toMatchObject({
      category: 'advertising',
      provider: 'Google Analytics',
    });
  });

  it.each([
    'session_id',
    'sessionToken',
    'sid',
    'csrftoken',
    'csrf_token',
    'xsrf',
    '__Host-auth',
    '__Secure-id',
  ])('heuristic: %s → essential, guessed', (name) => {
    expect(classifyCookie(name)).toEqual({
      category: 'essential',
      provider: null,
      description: HEURISTIC_DESCRIPTION,
      guessed: true,
    });
  });

  it('heuristic is anchored: "sidebar" and "my_session" are not essential', () => {
    expect(classifyCookie('sidebar').guessed).toBe(false);
    expect(classifyCookie('my_session').category).toBe('unknown');
  });

  it('unknown → category unknown, provider null', () => {
    expect(classifyCookie('zz_totally_unknown_cookie')).toEqual({
      category: 'unknown',
      provider: null,
      description: null,
      guessed: false,
    });
  });
});

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, commas and newlines inside fields, CRLF', () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n"x\ny",z\n')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['x\ny', 'z'],
    ]);
  });
});
