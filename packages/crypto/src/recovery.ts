/**
 * Recovery Key (TRD §9.1, §9.3): 16 random bytes + 4-byte SHA-256 checksum, shown as 32 Crockford
 * Base32 characters in 8 dash-separated groups. The Recovery KEK is HKDF-SHA256 of the secret.
 */
import { AAD, CRYPTO } from '@securevault/shared';
import { bufferSource, wipe } from './bytes.js';
import { fromCrockfordBase32, toCrockfordBase32, utf8Encode } from './encoding.js';
import { CryptoError } from './errors.js';
import { randomBytes } from './random.js';
import { sha256 } from './sha256.js';

const PAYLOAD_BYTES = CRYPTO.recoverySecretBytes + CRYPTO.recoveryChecksumBytes;

function checksum(secret: Uint8Array): Uint8Array {
  return sha256(secret).subarray(0, CRYPTO.recoveryChecksumBytes);
}

function format(chars: string): string {
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += CRYPTO.recoveryKeyGroupSize) {
    groups.push(chars.slice(i, i + CRYPTO.recoveryKeyGroupSize));
  }
  return groups.join('-');
}

/** Display form of a given secret (exported so tests and re-display use one formatter). */
export function formatRecoveryKey(secret: Uint8Array): string {
  if (secret.length !== CRYPTO.recoverySecretBytes) throw new CryptoError('VALIDATION_ERROR');
  const payload = new Uint8Array(PAYLOAD_BYTES);
  payload.set(secret, 0);
  payload.set(checksum(secret), CRYPTO.recoverySecretBytes);
  try {
    return format(toCrockfordBase32(payload));
  } finally {
    wipe(payload);
  }
}

export function createRecoveryKey(): { secret: Uint8Array; display: string } {
  const secret = randomBytes(CRYPTO.recoverySecretBytes);
  return { secret, display: formatRecoveryKey(secret) };
}

/**
 * Accepts lower case, spaces, missing/extra dashes and the look-alikes O→0, I/L→1.
 * Any other problem (wrong length, invalid character, checksum mismatch) is `RECOVERY_KEY_TYPO`,
 * detected locally before any network call (AppFlow D10).
 */
export function parseRecoveryKey(input: string): Uint8Array {
  const compact = input.toUpperCase().replace(/[\s-]+/g, '');
  if (compact.length !== CRYPTO.recoveryKeyChars) throw new CryptoError('RECOVERY_KEY_TYPO');
  let payload: Uint8Array;
  try {
    payload = fromCrockfordBase32(compact);
  } catch (err) {
    throw new CryptoError('RECOVERY_KEY_TYPO', { cause: err });
  }
  const secret = payload.slice(0, CRYPTO.recoverySecretBytes);
  const given = payload.subarray(CRYPTO.recoverySecretBytes);
  const expected = checksum(secret);
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (given[i] ?? 0) ^ (expected[i] ?? 0);
  wipe(payload);
  if (diff !== 0) {
    wipe(secret);
    throw new CryptoError('RECOVERY_KEY_TYPO');
  }
  return secret;
}

/** HKDF-SHA256(secret, salt, info "securevault:recovery-kek:v1") → non-extractable AES-256-GCM. */
export async function deriveRecoveryKek(secret: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
  if (secret.length !== CRYPTO.recoverySecretBytes || salt.length !== CRYPTO.saltBytes) {
    throw new CryptoError('VALIDATION_ERROR');
  }
  const base = await globalThis.crypto.subtle.importKey(
    'raw',
    bufferSource(secret),
    'HKDF',
    false,
    ['deriveKey'],
  );
  // SECURITY: TRD §12.3 — extractable:false.
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bufferSource(salt),
      info: bufferSource(utf8Encode(AAD.recoveryKekInfo)),
    },
    base,
    { name: 'AES-GCM', length: CRYPTO.keyBytes * 8 },
    false,
    ['encrypt', 'decrypt'],
  );
}
