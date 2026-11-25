/**
 * Byte/text encodings used by SecureVault (TRD §9.2–9.3):
 * - standard Base64 with padding — API wire format for IVs, ciphertext, salts (TRD §8);
 * - Base64url without padding — opaque tokens;
 * - UTF-8 — plaintext fields;
 * - Crockford Base32 — the human-readable Recovery Key.
 *
 * Decoders are strict and canonical: any input that would not be produced by the matching
 * encoder is rejected, so one byte string has exactly one accepted encoding.
 */
import { AppError } from '@securevault/shared';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Crockford Base32 (TRD §9.3): no I, L, O, U. */
export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function buildLookup(alphabet: string): Int16Array {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
}

const BASE64_LOOKUP = buildLookup(BASE64_ALPHABET);
const BASE64URL_LOOKUP = buildLookup(BASE64URL_ALPHABET);
const CROCKFORD_LOOKUP = (() => {
  const table = buildLookup(CROCKFORD_ALPHABET);
  // Crockford decoding is case-insensitive and maps look-alike letters.
  for (let i = 0; i < CROCKFORD_ALPHABET.length; i++) {
    const lower = CROCKFORD_ALPHABET.charAt(i).toLowerCase();
    table[lower.charCodeAt(0)] = i;
  }
  for (const [ch, value] of [
    ['O', 0],
    ['o', 0],
    ['I', 1],
    ['i', 1],
    ['L', 1],
    ['l', 1],
  ] as const) {
    table[ch.charCodeAt(0)] = value;
  }
  return table;
})();

function invalid(kind: string): AppError {
  return new AppError('VALIDATION_ERROR', `Invalid ${kind} input.`);
}

/** Encode bytes as unpadded 6-bit text in the given alphabet. */
function encodeBits(bytes: Uint8Array, alphabet: string): string {
  let out = '';
  let i = 0;
  for (; i + 3 <= bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out +=
      alphabet.charAt((n >>> 18) & 63) +
      alphabet.charAt((n >>> 12) & 63) +
      alphabet.charAt((n >>> 6) & 63) +
      alphabet.charAt(n & 63);
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = (bytes[i] ?? 0) << 16;
    out += alphabet.charAt((n >>> 18) & 63) + alphabet.charAt((n >>> 12) & 63);
  } else if (rest === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8);
    out +=
      alphabet.charAt((n >>> 18) & 63) +
      alphabet.charAt((n >>> 12) & 63) +
      alphabet.charAt((n >>> 6) & 63);
  }
  return out;
}

/** Decode unpadded 6-bit text; rejects bad chars, impossible lengths, and non-zero trailing bits. */
function decodeBits(text: string, lookup: Int16Array, kind: string): Uint8Array {
  if (text.length % 4 === 1) throw invalid(kind);
  const out = new Uint8Array(Math.floor((text.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const value = code < 128 ? (lookup[code] ?? -1) : -1;
    if (value < 0) throw invalid(kind);
    buffer = ((buffer << 6) | value) & 0xffff; // never more than 14 live bits
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buffer >>> bits) & 0xff;
    }
  }
  // Canonical form: leftover bits must be zero ("Zh==" is not an encoding of "f").
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) throw invalid(kind);
  return out;
}

/** Standard Base64 with `=` padding (RFC 4648 §4). */
export function toBase64(bytes: Uint8Array): string {
  const body = encodeBits(bytes, BASE64_ALPHABET);
  return body + '='.repeat((4 - (body.length % 4)) % 4);
}

/** Strict standard Base64: padding required, no whitespace, canonical trailing bits. */
export function fromBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0) throw invalid('Base64');
  const firstPad = text.indexOf('=');
  if (firstPad !== -1) {
    const padding = text.length - firstPad;
    if (padding > 2 || text.slice(firstPad) !== '='.repeat(padding)) throw invalid('Base64');
  }
  return decodeBits(firstPad === -1 ? text : text.slice(0, firstPad), BASE64_LOOKUP, 'Base64');
}

/** Base64url without padding (RFC 4648 §5) — used for opaque tokens. */
export function toBase64Url(bytes: Uint8Array): string {
  return encodeBits(bytes, BASE64URL_ALPHABET);
}

/** Strict Base64url: URL-safe alphabet only, no padding, canonical trailing bits. */
export function fromBase64Url(text: string): Uint8Array {
  return decodeBits(text, BASE64URL_LOOKUP, 'Base64url');
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** UTF-8 encode. Lone surrogates become U+FFFD (WHATWG TextEncoder behaviour). */
export function utf8Encode(text: string): Uint8Array {
  return utf8Encoder.encode(text);
}

/** Strict UTF-8 decode: malformed byte sequences throw instead of becoming U+FFFD. */
export function utf8Decode(bytes: Uint8Array): string {
  try {
    return utf8Decoder.decode(bytes);
  } catch (cause) {
    throw new AppError('VALIDATION_ERROR', 'Invalid UTF-8 input.', undefined, { cause });
  }
}

/** Crockford Base32, upper-case, no padding, no separators (5 bits per char, MSB first). */
export function toCrockfordBase32(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD_ALPHABET.charAt((buffer >>> bits) & 31);
    }
  }
  if (bits > 0) {
    out += CROCKFORD_ALPHABET.charAt((buffer << (5 - bits)) & 31);
  }
  return out;
}

/**
 * Crockford Base32 decode: case-insensitive, `O→0`, `I/L→1`, hyphens ignored (Crockford spec).
 * Rejects `U`, other characters, impossible lengths, and non-zero trailing bits.
 */
export function fromCrockfordBase32(text: string): Uint8Array {
  const compact = text.replaceAll('-', '');
  const out = new Uint8Array(Math.floor((compact.length * 5) / 8));
  // Lengths whose trailing bits can't hold a canonical encoding (e.g. 1, 3, 6 chars) are invalid.
  if (Math.ceil((out.length * 8) / 5) !== compact.length) throw invalid('Base32');
  let buffer = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < compact.length; i++) {
    const code = compact.charCodeAt(i);
    const value = code < 128 ? (CROCKFORD_LOOKUP[code] ?? -1) : -1;
    if (value < 0) throw invalid('Base32');
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buffer >>> bits) & 0xff;
    }
  }
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) throw invalid('Base32');
  return out;
}
