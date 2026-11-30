import { AAD, KDF_PBKDF2 } from '@securevault/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CryptoError,
  decryptField,
  dekAad,
  dekRecoveryAad,
  deriveKek,
  encryptField,
  generateDek,
  importDek,
  itemAad,
  randomBytes,
  unwrapDek,
  wrapDek,
  type EncFieldBytes,
} from '../src/index.js';

const USER = '11111111-2222-4333-8444-555555555555';
const OTHER_USER = '99999999-8888-4777-8666-555555555555';
const SALT = Uint8Array.from({ length: 16 }, (_, i) => 100 + i);
const SLOW = 60_000;

let kek: CryptoKey;
let wrongKek: CryptoKey;

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  const err: unknown = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CryptoError);
  expect((err as CryptoError).code).toBe(code);
}

beforeAll(async () => {
  // PBKDF2 keeps this file fast; Argon2id KEKs are covered in kdf.test.ts and the 2.10 round trip.
  kek = await deriveKek('correct master password', SALT, KDF_PBKDF2);
  wrongKek = await deriveKek('wrong master password!!', SALT, KDF_PBKDF2);
}, SLOW);

describe('generateDek', () => {
  it('returns 32 fresh random bytes', () => {
    const a = generateDek();
    const b = generateDek();
    expect(a).toHaveLength(32);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });
});

describe('AAD helpers', () => {
  it('use the shared prefixes', () => {
    expect(dekAad(USER)).toBe(`${AAD.dekPrefix}${USER}`);
    expect(dekAad(USER)).toBe(`securevault:dek:v1:${USER}`);
    expect(dekRecoveryAad(USER)).toBe(`securevault:dek-recovery:v1:${USER}`);
    expect(() => dekAad('')).toThrow(CryptoError);
    expect(() => dekRecoveryAad('')).toThrow(CryptoError);
  });
});

describe('wrapDek / unwrapDek', () => {
  let dek: Uint8Array;
  let wrapped: EncFieldBytes;

  beforeAll(async () => {
    dek = generateDek();
    wrapped = await wrapDek(dek, kek, dekAad(USER));
  });

  it('wrapped ct is 48 bytes with a 12-byte IV', () => {
    expect(wrapped.ct).toHaveLength(48);
    expect(wrapped.iv).toHaveLength(12);
  });

  it('round-trips with the right KEK and AAD', async () => {
    const out = await unwrapDek(wrapped, kek, dekAad(USER));
    expect(Buffer.from(out).equals(Buffer.from(dek))).toBe(true);
  });

  it('wrong password (different KEK) → DECRYPT_FAILED', async () => {
    await expectCode(unwrapDek(wrapped, wrongKek, dekAad(USER)), 'DECRYPT_FAILED');
  });

  it('wrong userId in AAD → DECRYPT_FAILED', async () => {
    await expectCode(unwrapDek(wrapped, kek, dekAad(OTHER_USER)), 'DECRYPT_FAILED');
  });

  it('master wrapper cannot be unwrapped as a recovery wrapper (AAD domain separation)', async () => {
    await expectCode(unwrapDek(wrapped, kek, dekRecoveryAad(USER)), 'DECRYPT_FAILED');
  });

  it('tampered or wrong-length wrapper → DECRYPT_FAILED', async () => {
    const flipped = Uint8Array.from(wrapped.ct);
    flipped[5] = (flipped[5] ?? 0) ^ 1;
    await expectCode(
      unwrapDek({ iv: wrapped.iv, ct: flipped }, kek, dekAad(USER)),
      'DECRYPT_FAILED',
    );
    await expectCode(
      unwrapDek({ iv: wrapped.iv, ct: wrapped.ct.subarray(0, 47) }, kek, dekAad(USER)),
      'DECRYPT_FAILED',
    );
  });

  it('a validly-encrypted payload that is not 32 bytes is rejected', async () => {
    // 32-byte check is enforced even if someone wraps a 33-byte blob under the same KEK.
    const blob = await encryptField(kek, 'x'.repeat(32), dekAad(USER));
    expect(blob.ct).toHaveLength(48);
    const okLen = await unwrapDek(blob, kek, dekAad(USER));
    expect(okLen).toHaveLength(32);
    const longer = await encryptField(kek, 'x'.repeat(33), dekAad(USER));
    await expectCode(unwrapDek(longer, kek, dekAad(USER)), 'DECRYPT_FAILED');
  });

  it('wrapDek refuses a DEK that is not 32 bytes', async () => {
    await expectCode(wrapDek(randomBytes(31), kek, dekAad(USER)), 'VALIDATION_ERROR');
    await expectCode(wrapDek(randomBytes(33), kek, dekAad(USER)), 'VALIDATION_ERROR');
  });
});

describe('importDek', () => {
  it('imports a non-extractable AES-GCM key; exportKey rejects', async () => {
    const key = await importDek(generateDek());
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    await expect(crypto.subtle.exportKey('jwk', key)).rejects.toThrow();
  });

  it('a re-imported DEK decrypts fields encrypted before (SW restart scenario)', async () => {
    const raw = generateDek();
    const k1 = await importDek(raw);
    const enc = await encryptField(k1, 'secret', itemAad(USER, 'password'));
    const k2 = await importDek(Uint8Array.from(raw));
    expect(await decryptField(k2, enc, itemAad(USER, 'password'))).toBe('secret');
  });

  it('rejects wrong key sizes', async () => {
    await expectCode(importDek(randomBytes(16)), 'VALIDATION_ERROR');
  });
});
