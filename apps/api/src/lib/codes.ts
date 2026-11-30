/**
 * 6-digit email codes (TRD §8.4, Schema §5.1). Stored only as
 * hex HMAC-SHA256(CODE_PEPPER, `${purpose}:${userId}:${code}`), compared in constant time.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { LIMITS, type EmailCodePurpose } from '@securevault/shared';

const CODE_SPACE = 10 ** LIMITS.codeDigits; // 1_000_000
export const CODE_PATTERN = /^\d{6}$/;
const HMAC_HEX_PATTERN = /^[0-9a-f]{64}$/;

/** Uniform 6-digit code, zero-padded (e.g. "004217"). */
export function generateCode(): string {
  return randomInt(0, CODE_SPACE).toString().padStart(LIMITS.codeDigits, '0');
}

/** Decode the hex pepper from config into the HMAC key (≥ 32 bytes, validated in config.ts). */
function pepperKey(pepperHex: string): Buffer {
  return Buffer.from(pepperHex, 'hex');
}

/** Hex HMAC stored in `email_codes.code_hmac`. Binding purpose + user stops code reuse across them. */
export function hmacCode(
  pepperHex: string,
  purpose: EmailCodePurpose,
  userId: string,
  code: string,
): string {
  return createHmac('sha256', pepperKey(pepperHex))
    .update(`${purpose}:${userId}:${code}`, 'utf8')
    .digest('hex');
}

/** Constant-time check of a submitted code against the stored HMAC. */
export function verifyCode(
  pepperHex: string,
  purpose: EmailCodePurpose,
  userId: string,
  code: string,
  storedHmacHex: string,
): boolean {
  // Malformed input can't match; the shape check leaks nothing about the stored code.
  if (!CODE_PATTERN.test(code) || !HMAC_HEX_PATTERN.test(storedHmacHex)) return false;
  const expected = Buffer.from(storedHmacHex, 'hex');
  const actual = Buffer.from(hmacCode(pepperHex, purpose, userId, code), 'hex');
  // SECURITY: TRD §8.4 — no early-exit string compare on secrets.
  return timingSafeEqual(actual, expected);
}
