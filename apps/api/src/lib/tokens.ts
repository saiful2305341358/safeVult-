/**
 * Opaque bearer secrets (TRD §8.4): session tokens and recovery grants. The client gets 32
 * random bytes as base64url (43 chars); the database stores only SHA-256(token) as bytea, so a
 * database leak doesn't yield usable tokens.
 */
import { createHash, randomBytes } from 'node:crypto';
import { AUTH } from '@securevault/shared';

/** base64url of 32 bytes, unpadded. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** New random token: `AUTH.sessionTokenBytes` (= `recoveryGrantBytes`) bytes as base64url. */
export function generateToken(): string {
  return randomBytes(AUTH.sessionTokenBytes).toString('base64url');
}

/** SHA-256 of the token's UTF-8 text (32 bytes): the value stored in `token_hash`. */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Cheap shape check before any DB lookup (e.g. `Authorization: Bearer …`). */
export function isTokenFormat(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}
