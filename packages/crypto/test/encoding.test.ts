import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { AppError } from '@securevault/shared';
import { describe, expect, it } from 'vitest';
import {
  CROCKFORD_ALPHABET,
  fromBase64,
  fromBase64Url,
  fromCrockfordBase32,
  toBase64,
  toBase64Url,
  toCrockfordBase32,
  utf8Decode,
  utf8Encode,
} from '../src/index.js';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const ascii = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'latin1'));
const ALL_BYTES = Uint8Array.from({ length: 256 }, (_, i) => i);

function expectValidationError(fn: () => unknown): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('VALIDATION_ERROR');
    return;
  }
  throw new Error('expected a VALIDATION_ERROR to be thrown');
}

describe('Base64 (standard, padded)', () => {
  // RFC 4648 §10 test vectors.
  const vectors: [string, string][] = [
    ['', ''],
    ['f', 'Zg=='],
    ['fo', 'Zm8='],
    ['foo', 'Zm9v'],
    ['foob', 'Zm9vYg=='],
    ['fooba', 'Zm9vYmE='],
    ['foobar', 'Zm9vYmFy'],
  ];

  it.each(vectors)('encodes and decodes RFC 4648 vector %j ↔ %j', (plain, encoded) => {
    expect(toBase64(ascii(plain))).toBe(encoded);
    expect(fromBase64(encoded)).toEqual(ascii(plain));
  });

  it('handles empty input and binary edge bytes', () => {
    expect(toBase64(new Uint8Array(0))).toBe('');
    expect(fromBase64('')).toEqual(new Uint8Array(0));
    expect(toBase64(bytes(0x00))).toBe('AA==');
    expect(toBase64(bytes(0xff))).toBe('/w==');
    expect(toBase64(bytes(0xfb, 0xff))).toBe('+/8=');
    const all = toBase64(ALL_BYTES);
    expect(all).toBe(Buffer.from(ALL_BYTES).toString('base64'));
    expect(all.startsWith('AAECAwQFBgcICQoL')).toBe(true);
    expect(all.endsWith('/P3+/w==')).toBe(true);
    expect(fromBase64(all)).toEqual(ALL_BYTES);
  });

  it('round-trips random data of every length 0–64 and matches Node’s encoder', () => {
    for (let len = 0; len <= 64; len++) {
      const data = Uint8Array.from(randomBytes(len));
      const encoded = toBase64(data);
      expect(encoded).toBe(Buffer.from(data).toString('base64'));
      expect(fromBase64(encoded)).toEqual(data);
    }
  });

  it.each([
    ['Zg=', 'length not a multiple of 4'],
    ['Zg', 'missing padding'],
    ['Z===', 'three padding characters'],
    ['Zm9v====', 'four padding characters'],
    ['Zg==Zg==', 'padding in the middle'],
    ['Zm=v', 'data after padding'],
    ['Zh==', 'non-zero trailing bits'],
    ['Zm9vYmF=', 'non-zero trailing bits (2 bytes)'],
    ['Zm9v Ym', 'whitespace'],
    ['Zm9v\nYmFy', 'newline'],
    ['-_8=', 'Base64url alphabet'],
    ['Zm9vYmF€', 'non-ASCII character'],
  ])('rejects %j (%s)', (input) => {
    expectValidationError(() => fromBase64(input));
  });
});

describe('Base64url (unpadded)', () => {
  it('uses the URL-safe alphabet without padding', () => {
    expect(toBase64Url(bytes(0xfb, 0xff))).toBe('-_8');
    expect(fromBase64Url('-_8')).toEqual(bytes(0xfb, 0xff));
    expect(toBase64Url(ascii('foobar'))).toBe('Zm9vYmFy');
    expect(toBase64Url(new Uint8Array(0))).toBe('');
    expect(fromBase64Url('')).toEqual(new Uint8Array(0));
  });

  it('round-trips all byte values and random data, matching Node’s encoder', () => {
    expect(fromBase64Url(toBase64Url(ALL_BYTES))).toEqual(ALL_BYTES);
    for (let len = 0; len <= 64; len++) {
      const data = Uint8Array.from(randomBytes(len));
      const encoded = toBase64Url(data);
      expect(encoded).toBe(Buffer.from(data).toString('base64url'));
      expect(fromBase64Url(encoded)).toEqual(data);
    }
  });

  it('encodes a 32-byte token as 43 characters (TRD §8.4)', () => {
    expect(toBase64Url(Uint8Array.from(randomBytes(32)))).toHaveLength(43);
  });

  it.each([
    ['+/8', 'standard alphabet'],
    ['-_8=', 'padding'],
    ['Zg==', 'padding'],
    ['Z', 'impossible length (4n+1)'],
    ['Zh', 'non-zero trailing bits'],
    ['Zm9v Ym', 'whitespace'],
  ])('rejects %j (%s)', (input) => {
    expectValidationError(() => fromBase64Url(input));
  });
});

describe('UTF-8', () => {
  it('encodes and decodes empty, ASCII, accented, and emoji text', () => {
    expect(utf8Encode('')).toEqual(new Uint8Array(0));
    expect(utf8Decode(new Uint8Array(0))).toBe('');
    expect(Buffer.from(utf8Encode('héllo')).toString('hex')).toBe('68c3a96c6c6f');
    expect(Buffer.from(utf8Encode('🔐')).toString('hex')).toBe('f09f9490');
    for (const text of ['https://example.com/login', 'ব্যবহারকারী', 'p@ss w0rd ✓ 🔐', '\u0000']) {
      expect(utf8Decode(utf8Encode(text))).toBe(text);
    }
  });

  it('keeps a leading BOM instead of silently stripping it', () => {
    expect(utf8Decode(bytes(0xef, 0xbb, 0xbf, 0x61))).toBe('﻿a');
  });

  it('replaces lone surrogates with U+FFFD when encoding', () => {
    expect(Buffer.from(utf8Encode('\uD800')).toString('hex')).toBe('efbfbd');
  });

  it.each([
    [[0xff], 'invalid byte'],
    [[0xc3], 'truncated sequence'],
    [[0xc0, 0xaf], 'overlong encoding'],
    [[0xed, 0xa0, 0x80], 'encoded surrogate'],
  ])('rejects malformed bytes %j (%s)', (input) => {
    expectValidationError(() => utf8Decode(Uint8Array.from(input)));
  });
});

describe('Crockford Base32', () => {
  // Expected values computed with an independent Python implementation.
  const vectors: [Uint8Array, string][] = [
    [new Uint8Array(0), ''],
    [bytes(0x00), '00'],
    [bytes(0xff), 'ZW'],
    [ascii('f'), 'CR'],
    [ascii('foobar'), 'CSQPYRK1E8'],
    [ascii('Hello, SecureVault!'), '91JPRV3F5GG56SB3ENS6ANK1ENP7888'],
    [Uint8Array.from({ length: 20 }, (_, i) => i), '000G40R40M30E209185GR38E1W8124GK'],
    [new Uint8Array(20).fill(0xff), 'Z'.repeat(32)],
  ];

  it.each(vectors)('encodes and decodes %j ↔ %j', (data, encoded) => {
    expect(toCrockfordBase32(data)).toBe(encoded);
    expect(fromCrockfordBase32(encoded)).toEqual(data);
  });

  it('turns a 20-byte Recovery Key payload into exactly 32 characters (TRD §9.3)', () => {
    const payload = Uint8Array.from(randomBytes(20));
    const encoded = toCrockfordBase32(payload);
    expect(encoded).toHaveLength(32);
    expect(encoded).toMatch(/^[0-9A-HJKMNP-TV-Z]{32}$/);
    expect(fromCrockfordBase32(encoded)).toEqual(payload);
  });

  it('only ever emits the Crockford alphabet (never I, L, O, U)', () => {
    expect(CROCKFORD_ALPHABET).toHaveLength(32);
    expect(CROCKFORD_ALPHABET).not.toMatch(/[ILOU]/);
    expect(toCrockfordBase32(ALL_BYTES)).toMatch(/^[0-9A-HJKMNP-TV-Z]+$/);
  });

  it('round-trips random data of every length 0–40', () => {
    for (let len = 0; len <= 40; len++) {
      const data = Uint8Array.from(randomBytes(len));
      expect(fromCrockfordBase32(toCrockfordBase32(data))).toEqual(data);
    }
  });

  it('decodes case-insensitively and maps O→0, I→1, L→1', () => {
    expect(fromCrockfordBase32('csqpyrk1e8')).toEqual(ascii('foobar'));
    expect(fromCrockfordBase32('OO')).toEqual(bytes(0x00));
    expect(fromCrockfordBase32('oo')).toEqual(bytes(0x00));
    const withOnes = toCrockfordBase32(bytes(0x08, 0x42, 0x10, 0x84, 0x21)); // all-"1" groups
    expect(withOnes).toBe('11111111');
    for (const lookalike of ['IIIIIIII', 'LLLLLLLL', 'iIlL1iIl']) {
      expect(fromCrockfordBase32(lookalike)).toEqual(bytes(0x08, 0x42, 0x10, 0x84, 0x21));
    }
  });

  it('ignores hyphens used to group characters', () => {
    expect(fromCrockfordBase32('CSQP-YRK1-E8')).toEqual(ascii('foobar'));
  });

  it.each([
    ['U0', 'U is not in the alphabet'],
    ['C*', 'symbol'],
    ['CS QP', 'space'],
    ['C', 'impossible length (1)'],
    ['CSQ', 'impossible length (3)'],
    ['ZZ', 'non-zero trailing bits'],
    ['CÉ', 'non-ASCII character'],
  ])('rejects %j (%s)', (input) => {
    expectValidationError(() => fromCrockfordBase32(input));
  });
});
