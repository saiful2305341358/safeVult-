// Plan step 3.18: site + cookie mapping (TRD §11.1–11.3, §12.7).
import { cookieMetaSchema } from '@securevault/shared';
import { describe, expect, it } from 'vitest';
import {
  cookieKey,
  countCookies,
  mapCookies,
  toCookieMeta,
  type ChromeCookie,
} from '../../src/background/cookie-tracker/cookie-reader.js';
import {
  normalizeCookieDomain,
  partyOf,
  siteOf,
} from '../../src/background/cookie-tracker/site.js';

const SECRET = 'SECRET-COOKIE-VALUE-123';

function cookie(over: Partial<ChromeCookie> = {}): ChromeCookie {
  return {
    name: 'sid',
    value: SECRET,
    domain: '.example.com',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    session: false,
    expirationDate: 1_900_000_000.75,
    hostOnly: false,
    storeId: '0',
    ...over,
  };
}

/** True if `value` (or any nested object) has a key named "value". */
function hasValueKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasValueKey);
  if (typeof value !== 'object' || value === null) return false;
  return Object.keys(value).some(
    (k) => k === 'value' || hasValueKey((value as Record<string, unknown>)[k]),
  );
}

describe('siteOf (tldts, private domains)', () => {
  it.each([
    ['a.b.example.co.uk', 'example.co.uk'],
    ['www.example.com', 'example.com'],
    ['example.com', 'example.com'],
    ['WWW.Example.COM.', 'example.com'],
    ['user.github.io', 'user.github.io'],
    ['other.github.io', 'other.github.io'],
    ['foo.user.github.io', 'user.github.io'],
    ['localhost', 'localhost'],
    ['127.0.0.1', '127.0.0.1'],
    ['192.168.1.10', '192.168.1.10'],
    ['[::1]', '[::1]'],
  ])('%s → %s', (host, site) => {
    expect(siteOf(host)).toBe(site);
  });

  it('cookie domain normalization + party', () => {
    expect(normalizeCookieDomain('.Doubleclick.NET')).toBe('doubleclick.net');
    expect(partyOf('.www.example.com', 'example.com')).toBe('first');
    expect(partyOf('ad.doubleclick.net', 'example.com')).toBe('third');
    expect(partyOf('other.github.io', 'user.github.io')).toBe('third');
    expect(partyOf('localhost', 'localhost')).toBe('first');
    expect(partyOf('127.0.0.1', 'localhost')).toBe('third');
  });
});

describe('toCookieMeta', () => {
  it('never copies the value — deep check, also over many shapes', () => {
    const variants = [
      cookie(),
      cookie({ session: true, expirationDate: undefined }),
      cookie({ partitionKey: { topLevelSite: 'https://example.com' } }),
      cookie({ name: '_ga', domain: 'example.com' }),
      cookie({
        name: 'IDE',
        domain: '.doubleclick.net',
        sameSite: 'no_restriction',
        secure: false,
      }),
    ];
    for (const c of variants) {
      const meta = toCookieMeta(c, 'example.com');
      expect(hasValueKey(meta)).toBe(false);
      expect(JSON.stringify(meta)).not.toContain(SECRET);
      expect(cookieMetaSchema.safeParse(meta).success).toBe(true); // strict: no extra keys
    }
  });

  it('maps fields explicitly', () => {
    const meta = toCookieMeta(cookie({ name: '_ga', domain: '.Example.com' }), 'example.com');
    expect(typeof meta.description).toBe('string');
    expect({ ...meta, description: 'x' }).toEqual({
      name: '_ga',
      domain: 'example.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      session: false,
      expiresAt: 1_900_000_000,
      partitioned: false,
      party: 'first',
      category: 'analytics',
      provider: 'Google Analytics',
      description: 'x',
      guessed: false,
    });
  });

  it('session vs persistent expiry', () => {
    expect(
      toCookieMeta(cookie({ session: true, expirationDate: undefined }), 'example.com'),
    ).toMatchObject({
      session: true,
      expiresAt: null,
    });
    // A session cookie never reports an expiry even if a date is present.
    expect(toCookieMeta(cookie({ session: true }), 'example.com').expiresAt).toBeNull();
    expect(
      toCookieMeta(cookie({ expirationDate: 1_800_000_000.999 }), 'example.com').expiresAt,
    ).toBe(1_800_000_000);
  });

  it('partitioned flag, party and SameSite mapping', () => {
    const p = toCookieMeta(
      cookie({ partitionKey: { topLevelSite: 'https://example.com' } }),
      'example.com',
    );
    expect(p.partitioned).toBe(true);
    expect(toCookieMeta(cookie({ domain: '.doubleclick.net' }), 'example.com').party).toBe('third');
    for (const s of ['no_restriction', 'lax', 'strict', 'unspecified'] as const) {
      expect(toCookieMeta(cookie({ sameSite: s }), 'example.com').sameSite).toBe(s);
    }
  });
});

describe('mapCookies + countCookies', () => {
  it('dedupes by name|domain|path|partitionKey and keeps the first', () => {
    const list = [
      cookie({ name: 'a' }),
      cookie({ name: 'a', domain: 'example.com' }), // same after normalization
      cookie({ name: 'a', path: '/x' }),
      cookie({ name: 'a', partitionKey: { topLevelSite: 'https://example.com' } }),
    ];
    expect(new Set(list.map(cookieKey)).size).toBe(3);
    const mapped = mapCookies(list, 'example.com');
    expect(mapped.map((c) => `${c.path}|${String(c.partitioned)}`)).toEqual([
      '/|false',
      '/x|false',
      '/|true',
    ]);
    expect(hasValueKey(mapped)).toBe(false);
  });

  it('caps at 500 cookies', () => {
    const many = Array.from({ length: 600 }, (_, i) => cookie({ name: `c${String(i)}` }));
    expect(mapCookies(many, 'example.com')).toHaveLength(500);
  });

  it('counts total / first / third / by category', () => {
    const mapped = mapCookies(
      [
        cookie({ name: '_ga' }),
        cookie({ name: 'session_id' }),
        cookie({ name: 'IDE', domain: '.doubleclick.net' }),
        cookie({ name: 'zz_unknown', domain: '.cdn.other.com' }),
      ],
      'example.com',
    );
    expect(countCookies(mapped)).toEqual({
      total: 4,
      first: 2,
      third: 2,
      byCategory: { essential: 1, functional: 0, analytics: 1, advertising: 1, unknown: 1 },
    });
  });
});
