import { KDF_ARGON2ID, KDF_PBKDF2 } from '@securevault/shared';
import { describe, expect, it } from 'vitest';
import {
  CryptoError,
  argon2idBits,
  decryptField,
  deriveKek,
  deriveKekBits,
  encryptField,
  isSupportedKdf,
  pbkdf2Bits,
  utf8Encode,
  type KdfParams,
} from '../src/index.js';

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const ascii = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'utf8'));

/**
 * RFC 7914 §11, PBKDF2-HMAC-SHA256 (P="passwd", S="salt", c=1, dkLen=64).
 * Cross-checked 2026-11-30 with three independent implementations: Python
 * `hashlib.pbkdf2_hmac('sha256', b'passwd', b'salt', 1, 64)`, OpenSSL 3 `openssl kdf … PBKDF2`,
 * and Node `crypto.pbkdf2Sync` — all identical.
 */
const RFC7914_PBKDF2 =
  '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc' +
  '49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783';

/** Regression vectors generated with argon2-cffi 25.1.0 `hash_secret_raw` (Type.ID, v0x13). */
const PASSWORD = 'correct horse battery staple ✓';
const SALT_0_15 = Uint8Array.from({ length: 16 }, (_, i) => i);
const ARGON2ID_VECTOR = 'e19fcc47005273599bfd0e1f9743abb56e263eb165b6fceace742996e9b6993e';
const ARGON2ID_A_FF = '1ea70b3c9ff369a12acae8a706fb78fa3775e28fc0ff7aca16bcfca4eb0201f0';
/** Python hashlib + Node pbkdf2Sync, same password/salt, 600,000 iterations, 32 bytes. */
const PBKDF2_600K_VECTOR = '27611b188b22c0b3018eecea42e5240421c6a7e48f848b093f65d14075c3d27e';

/** Argon2id at 64 MiB / t=3 takes ~0.3–2 s in WASM; keep real derivations in this file small. */
const SLOW = 60_000;

describe('PBKDF2-HMAC-SHA256', () => {
  it('matches the RFC 7914 §11 known-answer test (c=1, dkLen=64)', async () => {
    expect(hex(await pbkdf2Bits(ascii('passwd'), ascii('salt'), 1, 64))).toBe(RFC7914_PBKDF2);
  });

  it(
    'deriveKekBits with the production params matches an independent vector',
    async () => {
      const t0 = performance.now();
      const bits = await deriveKekBits(PASSWORD, SALT_0_15, KDF_PBKDF2);
      console.log(
        `[kdf] PBKDF2-SHA256 600,000 iterations: ${(performance.now() - t0).toFixed(0)} ms`,
      );
      expect(hex(bits)).toBe(PBKDF2_600K_VECTOR);
    },
    SLOW,
  );
});

describe('Argon2id (hash-wasm)', () => {
  it(
    'matches the argon2-cffi regression vector (m=65536 KiB, t=3, p=1, 32 B) and logs runtime',
    async () => {
      const t0 = performance.now();
      const bits = await deriveKekBits(PASSWORD, SALT_0_15, KDF_ARGON2ID);
      const ms = performance.now() - t0;
      console.log(`[kdf] Argon2id m=64 MiB t=3 p=1: ${ms.toFixed(0)} ms`);
      expect(bits).toHaveLength(32);
      expect(hex(bits)).toBe(ARGON2ID_VECTOR);
    },
    SLOW,
  );

  it(
    'one-char password + 0xff salt vector (raw seam)',
    async () => {
      const bits = await argon2idBits(ascii('a'), new Uint8Array(16).fill(0xff), KDF_ARGON2ID);
      expect(hex(bits)).toBe(ARGON2ID_A_FF);
    },
    SLOW,
  );

  it('hash-wasm throws on an empty password (unreachable: Master Password ≥ 12 chars)', async () => {
    await expect(deriveKekBits('', SALT_0_15, KDF_ARGON2ID)).rejects.toThrow();
  });

  it(
    'a different salt gives a different key (Argon2id and PBKDF2)',
    async () => {
      const other = Uint8Array.from(SALT_0_15);
      other[15] = 0xff;
      expect(hex(await deriveKekBits(PASSWORD, other, KDF_ARGON2ID))).not.toBe(ARGON2ID_VECTOR);
      expect(hex(await deriveKekBits(PASSWORD, other, KDF_PBKDF2))).not.toBe(PBKDF2_600K_VECTOR);
    },
    SLOW,
  );
});

describe('deriveKek', () => {
  it(
    'returns a non-extractable AES-GCM key that encrypts and decrypts; exportKey rejects',
    async () => {
      const kek = await deriveKek(PASSWORD, SALT_0_15, KDF_PBKDF2);
      expect(kek.extractable).toBe(false);
      expect(kek.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
      expect([...kek.usages].sort()).toEqual(['decrypt', 'encrypt']);
      await expect(crypto.subtle.exportKey('raw', kek)).rejects.toThrow();
      const enc = await encryptField(kek, 'x', 'aad');
      expect(await decryptField(kek, enc, 'aad')).toBe('x');
    },
    SLOW,
  );

  it(
    'the same password + salt + params gives an equivalent key (decrypts the other one’s output)',
    async () => {
      const a = await deriveKek(PASSWORD, SALT_0_15, KDF_PBKDF2);
      const b = await deriveKek(PASSWORD, SALT_0_15, KDF_PBKDF2);
      expect(await decryptField(b, await encryptField(a, 'same', 'aad'), 'aad')).toBe('same');
    },
    SLOW,
  );

  it('rejects salts that are not exactly 16 bytes', async () => {
    for (const len of [0, 15, 17]) {
      await expect(deriveKek(PASSWORD, new Uint8Array(len), KDF_PBKDF2)).rejects.toBeInstanceOf(
        CryptoError,
      );
    }
  });

  it('rejects KDF records that are not the exact TRD §9.1 parameter sets (no downgrade)', async () => {
    const bad: unknown[] = [
      { algorithm: 'pbkdf2-sha256', iterations: 1 },
      { algorithm: 'pbkdf2-sha256', iterations: 600_000, extra: 1 },
      { algorithm: 'argon2id', memoryKiB: 8, iterations: 3, parallelism: 1 },
      { algorithm: 'argon2id', memoryKiB: 65536, iterations: 1, parallelism: 1 },
      { algorithm: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 4 },
      { algorithm: 'argon2id', memoryKiB: 65536, iterations: 3 },
      { algorithm: 'scrypt' },
      null,
      'argon2id',
    ];
    for (const kdf of bad) {
      expect(isSupportedKdf(kdf)).toBe(false);
      await expect(deriveKek(PASSWORD, SALT_0_15, kdf as KdfParams)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    expect(isSupportedKdf({ ...KDF_ARGON2ID })).toBe(true);
    expect(isSupportedKdf({ ...KDF_PBKDF2 })).toBe(true);
  });

  it('password text is UTF-8 encoded (multibyte password ≠ its Latin-1 bytes)', async () => {
    const utf8 = await pbkdf2Bits(utf8Encode('é'), ascii('salt'), 1);
    const latin1 = await pbkdf2Bits(Uint8Array.of(0xe9), ascii('salt'), 1);
    expect(hex(utf8)).not.toBe(hex(latin1));
  });
});
