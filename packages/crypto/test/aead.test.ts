import { AAD, AppError, CRYPTO } from '@securevault/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CryptoError,
  decryptField,
  encryptField,
  itemAad,
  randomBytes,
  randomUUID,
  toBase64,
  utf8Encode,
  type EncFieldBytes,
} from '../src/index.js';

let key: CryptoKey;
let otherKey: CryptoKey;
const ITEM = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
const OTHER_ITEM = '0e0f5d4a-1b2c-4d3e-8f90-123456789abc';

async function newKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', randomBytes(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function expectDecryptFailed(p: Promise<unknown>): Promise<void> {
  const err: unknown = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CryptoError);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe('DECRYPT_FAILED');
  expect((err as AppError).message).toBe('Decryption failed.');
}

function flipBit(bytes: Uint8Array, index: number, bit = 0): Uint8Array {
  const copy = Uint8Array.from(bytes);
  copy[index] = (copy[index] ?? 0) ^ (1 << bit);
  return copy;
}

beforeAll(async () => {
  key = await newKey();
  otherKey = await newKey();
});

describe('randomBytes / randomUUID', () => {
  it('returns the requested length, including 0 and > 65,536 bytes', () => {
    expect(randomBytes(0)).toHaveLength(0);
    expect(randomBytes(12)).toHaveLength(12);
    const big = randomBytes(70_000);
    expect(big).toHaveLength(70_000);
    // The tail past the first 64 KiB chunk is filled too (not left zero).
    expect(big.subarray(65_536).some((b) => b !== 0)).toBe(true);
  });

  it('rejects negative or non-integer lengths', () => {
    expect(() => randomBytes(-1)).toThrow(CryptoError);
    expect(() => randomBytes(1.5)).toThrow(CryptoError);
  });

  it('randomUUID is a v4 UUID', () => {
    expect(randomUUID()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe('itemAad', () => {
  it('uses the shared AAD prefix', () => {
    expect(itemAad(ITEM, 'password')).toBe(`${AAD.itemPrefix}${ITEM}:password`);
    expect(itemAad(ITEM, 'url')).toBe(`securevault:item:v1:${ITEM}:url`);
  });

  it('rejects an empty id or unknown field', () => {
    expect(() => itemAad('', 'url')).toThrow(CryptoError);
    expect(() => itemAad(ITEM, 'notes' as 'url')).toThrow(CryptoError);
  });
});

describe('encryptField / decryptField', () => {
  const cases: [string, string][] = [
    ['ASCII', 'correct horse battery staple'],
    ['emoji + multibyte', 'pässwörd 🔐🦄 日本語'],
    ['2,048-char URL', `https://example.com/${'a'.repeat(2048 - 'https://example.com/'.length)}`],
    ['empty string', ''],
  ];

  it.each(cases)('round-trips %s', async (_label, text) => {
    const aad = itemAad(ITEM, 'url');
    const enc = await encryptField(key, text, aad);
    expect(await decryptField(key, enc, aad)).toBe(text);
  });

  it.each(cases)('ct length = UTF-8 length + 16 and IV is 12 bytes (%s)', async (_label, text) => {
    const enc = await encryptField(key, text, itemAad(ITEM, 'username'));
    expect(enc.iv).toHaveLength(CRYPTO.ivBytes);
    expect(enc.ct).toHaveLength(utf8Encode(text).length + CRYPTO.tagBytes);
  });

  it('the 2,048-char URL is exactly 2,048 chars (boundary sanity)', () => {
    expect(cases[2]?.[1]).toHaveLength(2048);
  });

  it('uses a fresh IV on each of 1,000 calls (and ciphertexts differ)', async () => {
    const aad = itemAad(ITEM, 'password');
    const ivs = new Set<string>();
    const cts = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const enc = await encryptField(key, 'same plaintext', aad);
      ivs.add(toBase64(enc.iv));
      cts.add(toBase64(enc.ct));
    }
    expect(ivs.size).toBe(1000);
    expect(cts.size).toBe(1000);
  });

  describe('tampering → DECRYPT_FAILED', () => {
    let enc: EncFieldBytes;
    const aad = itemAad(ITEM, 'password');

    beforeAll(async () => {
      enc = await encryptField(key, 'hunter2-hunter2', aad);
    });

    it('flipped bit in ciphertext body', async () => {
      await expectDecryptFailed(decryptField(key, { iv: enc.iv, ct: flipBit(enc.ct, 0) }, aad));
    });

    it('flipped bit in the tag (last byte)', async () => {
      await expectDecryptFailed(
        decryptField(key, { iv: enc.iv, ct: flipBit(enc.ct, enc.ct.length - 1, 7) }, aad),
      );
    });

    it('flipped bit in the IV', async () => {
      await expectDecryptFailed(decryptField(key, { iv: flipBit(enc.iv, 11, 3), ct: enc.ct }, aad));
    });

    it('wrong AAD: other item id', async () => {
      await expectDecryptFailed(decryptField(key, enc, itemAad(OTHER_ITEM, 'password')));
    });

    it('wrong AAD: other field of the same item', async () => {
      await expectDecryptFailed(decryptField(key, enc, itemAad(ITEM, 'username')));
    });

    it('wrong key', async () => {
      await expectDecryptFailed(decryptField(otherKey, enc, aad));
    });

    it('truncated ciphertext (shorter than the tag) and wrong IV length', async () => {
      await expectDecryptFailed(decryptField(key, { iv: enc.iv, ct: enc.ct.subarray(0, 15) }, aad));
      await expectDecryptFailed(decryptField(key, { iv: enc.iv.subarray(0, 11), ct: enc.ct }, aad));
      await expectDecryptFailed(decryptField(key, { iv: new Uint8Array(16), ct: enc.ct }, aad));
    });

    it('ciphertext dropped one byte', async () => {
      await expectDecryptFailed(
        decryptField(key, { iv: enc.iv, ct: enc.ct.subarray(0, enc.ct.length - 1) }, aad),
      );
    });

    it('the original still decrypts (tests used copies)', async () => {
      expect(await decryptField(key, enc, aad)).toBe('hunter2-hunter2');
    });
  });

  it('decrypting a valid ciphertext of non-UTF-8 bytes → DECRYPT_FAILED', async () => {
    const aad = itemAad(ITEM, 'url');
    const iv = randomBytes(12);
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
        key,
        Uint8Array.from([0xff, 0xfe]),
      ),
    );
    await expectDecryptFailed(decryptField(key, { iv, ct }, aad));
  });
});
