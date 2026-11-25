// Plan step 1.4: opaque tokens (TRD §8.4).
import { describe, expect, it } from 'vitest';
import { generateToken, hashToken, isTokenFormat, TOKEN_PATTERN } from '../src/lib/tokens.js';

describe('generateToken', () => {
  it('returns 43-char base64url (32 random bytes, unpadded)', () => {
    const token = generateToken();
    expect(token).toHaveLength(43);
    expect(token).toMatch(TOKEN_PATTERN);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  });

  it('is unique across 1,000 draws', () => {
    const tokens = new Set(Array.from({ length: 1000 }, generateToken));
    expect(tokens.size).toBe(1000);
  });
});

describe('hashToken', () => {
  it('is SHA-256: 32 bytes, matches an independent vector', () => {
    const digest = hashToken('abc');
    expect(digest).toHaveLength(32);
    expect(digest.toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('is deterministic and differs per token', () => {
    const a = generateToken();
    expect(hashToken(a).equals(hashToken(a))).toBe(true);
    expect(hashToken(a).equals(hashToken(generateToken()))).toBe(false);
  });
});

describe('isTokenFormat', () => {
  it.each([
    ['generated token', generateToken(), true],
    ['42 chars', 'a'.repeat(42), false],
    ['44 chars', 'a'.repeat(44), false],
    ['standard base64 chars', `${'a'.repeat(42)}+`, false],
    ['padding', `${'a'.repeat(42)}=`, false],
    ['whitespace', ` ${'a'.repeat(42)}`, false],
  ])('%s → %s', (_label, value, ok) => {
    expect(isTokenFormat(value)).toBe(ok);
  });
});
