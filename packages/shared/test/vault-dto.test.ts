import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  base64DecodedLength,
  createItemBodySchema,
  createVaultKeysBodySchema,
  itemIdParamsSchema,
  kdfParamsSchema,
  passwordEncFieldSchema,
  recoveryCompleteBodySchema,
  recoveryVerifyBodySchema,
  recoveryVerifyResponseSchema,
  saltSchema,
  updateItemBodySchema,
  updateMasterKeysBodySchema,
  updateRecoveryKeysBodySchema,
  urlEncFieldSchema,
  usernameEncFieldSchema,
  vaultItemDtoSchema,
  vaultKeysDtoSchema,
  wrappedDekSchema,
} from '../src/index.js';

const b64 = (n: number): string => randomBytes(n).toString('base64');
const enc = (ctBytes: number) => ({ iv: b64(12), ct: b64(ctBytes) });
const ARGON = { algorithm: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 };
const PBKDF2 = { algorithm: 'pbkdf2-sha256', iterations: 600000 };
const ID = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
const GRANT = randomBytes(32).toString('base64url');
const ISO = '2026-11-30T10:00:00.000Z';

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown): boolean =>
  schema.safeParse(v).success;

describe('base64DecodedLength', () => {
  it('matches Node for every length 0–40', () => {
    for (let n = 0; n <= 40; n++) {
      expect(base64DecodedLength(b64(n))).toBe(n);
    }
  });

  it.each([
    ['missing padding', 'AAA'],
    ['url-safe alphabet', 'ab-_'],
    ['whitespace', 'AAAA AAAA'],
    ['newline', 'AAAA\nAAAA'],
    ['extra padding', 'AA==='],
    ['padding in the middle', 'AA==AAAA'],
    ['non-canonical bits under "=="', 'AB=='],
    ['non-canonical bits under "="', 'AAB='],
    ['non-ASCII', 'AAAé'],
  ])('rejects %s', (_label, text) => {
    expect(base64DecodedLength(text)).toBe(-1);
  });
});

describe('EncField schemas (decoded-length limits, TRD §8.2)', () => {
  it('IV must decode to exactly 12 bytes', () => {
    expect(ok(urlEncFieldSchema, enc(16))).toBe(true);
    for (const n of [0, 11, 13, 16]) {
      expect(ok(urlEncFieldSchema, { iv: b64(n), ct: b64(16) })).toBe(false);
    }
  });

  it('url ct 16–8,208 bytes', () => {
    expect(ok(urlEncFieldSchema, enc(16))).toBe(true);
    expect(ok(urlEncFieldSchema, enc(8208))).toBe(true);
    expect(ok(urlEncFieldSchema, enc(15))).toBe(false);
    expect(ok(urlEncFieldSchema, enc(8209))).toBe(false);
  });

  it('username / password ct 16–1,040 bytes', () => {
    for (const s of [usernameEncFieldSchema, passwordEncFieldSchema]) {
      expect(ok(s, enc(16))).toBe(true);
      expect(ok(s, enc(1040))).toBe(true);
      expect(ok(s, enc(15))).toBe(false);
      expect(ok(s, enc(1041))).toBe(false);
    }
  });

  it('length is checked on decoded bytes, not string length', () => {
    // 1,040 bytes → 1,388 Base64 chars; 1,041 bytes → 1,388 chars as well ("=" vs no padding).
    const at = b64(1040);
    const over = b64(1041);
    expect(at.length).toBe(over.length);
    expect(ok(passwordEncFieldSchema, { iv: b64(12), ct: at })).toBe(true);
    expect(ok(passwordEncFieldSchema, { iv: b64(12), ct: over })).toBe(false);
  });

  it('rejects bad Base64, non-strings, unknown keys, missing keys', () => {
    expect(ok(urlEncFieldSchema, { iv: b64(12), ct: `${b64(16).slice(0, -1)}!` })).toBe(false);
    expect(ok(urlEncFieldSchema, { iv: b64(12), ct: randomBytes(16).toString('base64url') })).toBe(
      false,
    );
    expect(ok(urlEncFieldSchema, { iv: 12, ct: b64(16) })).toBe(false);
    expect(ok(urlEncFieldSchema, { ...enc(16), tag: b64(16) })).toBe(false);
    expect(ok(urlEncFieldSchema, { iv: b64(12) })).toBe(false);
  });

  it('wrapped DEK ct exactly 48 bytes; salt exactly 16', () => {
    expect(ok(wrappedDekSchema, enc(48))).toBe(true);
    expect(ok(wrappedDekSchema, enc(47))).toBe(false);
    expect(ok(wrappedDekSchema, enc(49))).toBe(false);
    expect(ok(saltSchema, b64(16))).toBe(true);
    expect(ok(saltSchema, b64(15))).toBe(false);
    expect(ok(saltSchema, b64(17))).toBe(false);
  });
});

describe('kdfParamsSchema (literal values only)', () => {
  it('accepts the two TRD §9.1 parameter sets', () => {
    expect(ok(kdfParamsSchema, ARGON)).toBe(true);
    expect(ok(kdfParamsSchema, PBKDF2)).toBe(true);
  });

  it.each([
    ['low argon memory', { ...ARGON, memoryKiB: 1024 }],
    ['argon t=1', { ...ARGON, iterations: 1 }],
    ['argon p=2', { ...ARGON, parallelism: 2 }],
    ['argon missing param', { algorithm: 'argon2id', memoryKiB: 65536, iterations: 3 }],
    ['pbkdf2 100k', { ...PBKDF2, iterations: 100000 }],
    ['pbkdf2 as string', { ...PBKDF2, iterations: '600000' }],
    ['pbkdf2 with argon fields', { ...PBKDF2, memoryKiB: 65536 }],
    ['unknown algorithm', { algorithm: 'scrypt', iterations: 600000 }],
    ['extra key', { ...ARGON, salt: 'x' }],
  ])('rejects %s', (_label, v) => {
    expect(ok(kdfParamsSchema, v)).toBe(false);
  });
});

describe('vault keys bodies + DTO', () => {
  const create = {
    kdf: ARGON,
    kdfSalt: b64(16),
    wrappedDek: enc(48),
    recoverySalt: b64(16),
    recoveryWrappedDek: enc(48),
  };

  it('create body', () => {
    expect(ok(createVaultKeysBodySchema, create)).toBe(true);
    expect(ok(createVaultKeysBodySchema, { ...create, kdf: PBKDF2 })).toBe(true);
    expect(ok(createVaultKeysBodySchema, { ...create, keyVersion: 1 })).toBe(false);
    const missing: Partial<typeof create> = { ...create };
    delete missing.recoverySalt;
    expect(ok(createVaultKeysBodySchema, missing)).toBe(false);
    expect(ok(createVaultKeysBodySchema, { ...create, recoveryWrappedDek: enc(32) })).toBe(false);
  });

  it('master update requires an integer keyVersion ≥ 1', () => {
    const body = { kdf: PBKDF2, kdfSalt: b64(16), wrappedDek: enc(48), keyVersion: 3 };
    expect(ok(updateMasterKeysBodySchema, body)).toBe(true);
    for (const keyVersion of [0, -1, 1.5, '3', null]) {
      expect(ok(updateMasterKeysBodySchema, { ...body, keyVersion })).toBe(false);
    }
    expect(ok(updateMasterKeysBodySchema, { ...body, recoverySalt: b64(16) })).toBe(false);
  });

  it('recovery update', () => {
    expect(
      ok(updateRecoveryKeysBodySchema, { recoverySalt: b64(16), recoveryWrappedDek: enc(48) }),
    ).toBe(true);
    expect(ok(updateRecoveryKeysBodySchema, { recoverySalt: b64(16) })).toBe(false);
  });

  it('VaultKeysDTO has no recovery fields (strict)', () => {
    const dto = {
      kdf: ARGON,
      kdfSalt: b64(16),
      wrappedDek: enc(48),
      keyVersion: 1,
      recoveryCreatedAt: ISO,
    };
    expect(ok(vaultKeysDtoSchema, dto)).toBe(true);
    expect(ok(vaultKeysDtoSchema, { ...dto, recoverySalt: b64(16) })).toBe(false);
    expect(ok(vaultKeysDtoSchema, { ...dto, recoveryCreatedAt: 'yesterday' })).toBe(false);
  });
});

describe('vault recovery bodies', () => {
  it('verify body / response, complete body', () => {
    expect(ok(recoveryVerifyBodySchema, { code: '012345' })).toBe(true);
    expect(ok(recoveryVerifyBodySchema, { code: '12345' })).toBe(false);
    expect(ok(recoveryVerifyBodySchema, { code: '012345', grant: GRANT })).toBe(false);
    expect(
      ok(recoveryVerifyResponseSchema, {
        grant: GRANT,
        recoverySalt: b64(16),
        recoveryWrappedDek: enc(48),
      }),
    ).toBe(true);
    const complete = { grant: GRANT, kdf: ARGON, kdfSalt: b64(16), wrappedDek: enc(48) };
    expect(ok(recoveryCompleteBodySchema, complete)).toBe(true);
    expect(ok(recoveryCompleteBodySchema, { ...complete, grant: GRANT.slice(1) })).toBe(false);
    expect(ok(recoveryCompleteBodySchema, { ...complete, grant: `${GRANT.slice(1)}=` })).toBe(
      false,
    );
    expect(ok(recoveryCompleteBodySchema, { ...complete, keyVersion: 1 })).toBe(false);
  });
});

describe('vault item bodies + DTO', () => {
  const fields = { url: enc(40), username: enc(20), password: enc(30) };

  it('create body needs a UUID id and the three EncFields', () => {
    expect(ok(createItemBodySchema, { id: ID, ...fields })).toBe(true);
    expect(ok(createItemBodySchema, { id: 'not-a-uuid', ...fields })).toBe(false);
    expect(ok(createItemBodySchema, fields)).toBe(false);
    expect(ok(createItemBodySchema, { id: ID, ...fields, version: 1 })).toBe(false);
    expect(ok(createItemBodySchema, { id: ID, ...fields, notes: enc(20) })).toBe(false);
    expect(ok(createItemBodySchema, { id: ID, ...fields, username: enc(1041) })).toBe(false);
    // Plaintext instead of an EncField is rejected outright.
    expect(ok(createItemBodySchema, { id: ID, ...fields, password: 'hunter2' })).toBe(false);
  });

  it('update body needs version ≥ 1 and no id', () => {
    expect(ok(updateItemBodySchema, { ...fields, version: 1 })).toBe(true);
    expect(ok(updateItemBodySchema, { ...fields, version: 0 })).toBe(false);
    expect(ok(updateItemBodySchema, { ...fields })).toBe(false);
    expect(ok(updateItemBodySchema, { id: ID, ...fields, version: 1 })).toBe(false);
  });

  it('item DTO and :id params', () => {
    expect(
      ok(vaultItemDtoSchema, { id: ID, ...fields, version: 2, createdAt: ISO, updatedAt: ISO }),
    ).toBe(true);
    expect(ok(vaultItemDtoSchema, { id: ID, ...fields, version: 2, createdAt: ISO })).toBe(false);
    expect(ok(itemIdParamsSchema, { id: ID })).toBe(true);
    expect(ok(itemIdParamsSchema, { id: '1' })).toBe(false);
  });
});
