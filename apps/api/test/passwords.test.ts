// Plan step 1.4: account-password hashing (TRD §8.4, Schema §3 CHECK, D-06 72-byte limit).
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BCRYPT_HASH_PATTERN,
  DUMMY_HASH,
  fitsBcrypt,
  hashPassword,
  utf8ByteLength,
  verifyPassword,
} from '../src/lib/passwords.js';
import { resetDb, testPool } from './helpers.js';

// Wrap bcrypt.compare so tests can see it runs even for unknown users (namespace exports are
// read-only, so the module is mocked rather than spied on).
vi.mock('bcryptjs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('bcryptjs')>();
  const compare = vi.fn(actual.compare);
  return { ...actual, compare, default: { ...actual, compare } };
});

/** 72 bytes exactly: 24 × "€" (3 bytes each). */
const SEVENTY_TWO_BYTES = '€'.repeat(24);

describe('hashPassword', () => {
  let hash: string;

  beforeAll(async () => {
    hash = await hashPassword('correct horse battery');
  });

  it('produces a cost-12 bcrypt hash matching the users_password_hash_fmt CHECK', () => {
    expect(hash).toMatch(BCRYPT_HASH_PATTERN);
    expect(hash.startsWith('$2b$12$')).toBe(true);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('correct horse battery')).not.toBe(hash);
  });

  it('is accepted by the database CHECK constraint', async () => {
    await resetDb();
    const pool = testPool({ max: 1 });
    try {
      await pool.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [
        'hash@example.test',
        hash,
      ]);
    } finally {
      await pool.end();
    }
  });

  it('accepts exactly 72 UTF-8 bytes and rejects 73 (multibyte) or empty', async () => {
    expect(utf8ByteLength(SEVENTY_TWO_BYTES)).toBe(72);
    expect(fitsBcrypt(SEVENTY_TWO_BYTES)).toBe(true);
    expect(fitsBcrypt(`${SEVENTY_TWO_BYTES}a`)).toBe(false);
    await expect(hashPassword(`${SEVENTY_TWO_BYTES}a`)).rejects.toThrow(RangeError);
    await expect(hashPassword('')).rejects.toThrow(RangeError);
  });
});

describe('verifyPassword', () => {
  const compare = vi.mocked(bcrypt.compare);
  let hash: string;

  beforeAll(async () => {
    hash = await hashPassword('s3cret-Passw0rd');
  });

  beforeEach(() => {
    compare.mockClear();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('accepts the right password and rejects a wrong one', async () => {
    expect(await verifyPassword('s3cret-Passw0rd', hash)).toBe(true);
    expect(await verifyPassword('s3cret-passw0rd', hash)).toBe(false);
  });

  it('still runs bcrypt against DUMMY_HASH for an unknown user, and returns false', async () => {
    expect(await verifyPassword('anything', null)).toBe(false);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare).toHaveBeenCalledWith('anything', DUMMY_HASH);
  });

  it('never accepts an over-long password whose first 72 bytes match (no silent truncation)', async () => {
    const longHash = await hashPassword(SEVENTY_TWO_BYTES);
    compare.mockClear();
    expect(await verifyPassword(`${SEVENTY_TWO_BYTES}extra`, longHash)).toBe(false);
    expect(compare).toHaveBeenCalledTimes(1); // timing-equivalent path
  });

  it('DUMMY_HASH is a valid cost-12 hash', () => {
    expect(DUMMY_HASH).toMatch(BCRYPT_HASH_PATTERN);
    expect(bcrypt.getRounds(DUMMY_HASH)).toBe(12);
  });
});
