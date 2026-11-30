/**
 * Master Password → KEK (TRD §9.1). Argon2id (hash-wasm) is the default; PBKDF2-SHA256 is the
 * fallback chosen only when Argon2id throws during vault setup. The KEK is a non-extractable
 * AES-256-GCM key used only to wrap/unwrap the DEK.
 */
import { CRYPTO, KDF_ARGON2ID, KDF_PBKDF2 } from '@securevault/shared';
import { argon2id } from 'hash-wasm';
import { bufferSource, wipe } from './bytes.js';
import { utf8Encode } from './encoding.js';
import { CryptoError } from './errors.js';

export type Argon2idParams = typeof KDF_ARGON2ID;
export type Pbkdf2Params = typeof KDF_PBKDF2;
export type KdfParams = Argon2idParams | Pbkdf2Params;

/**
 * Only the exact parameter sets in TRD §9.1 are accepted: a stored or tampered record cannot
 * downgrade the KDF (e.g. 1 PBKDF2 iteration or 8 KiB of Argon2 memory).
 */
export function isSupportedKdf(kdf: unknown): kdf is KdfParams {
  if (typeof kdf !== 'object' || kdf === null) return false;
  const k = kdf as Record<string, unknown>;
  const keys = Object.keys(k).sort().join(',');
  if (k.algorithm === KDF_ARGON2ID.algorithm) {
    return (
      keys === 'algorithm,iterations,memoryKiB,parallelism' &&
      k.memoryKiB === KDF_ARGON2ID.memoryKiB &&
      k.iterations === KDF_ARGON2ID.iterations &&
      k.parallelism === KDF_ARGON2ID.parallelism
    );
  }
  if (k.algorithm === KDF_PBKDF2.algorithm) {
    return keys === 'algorithm,iterations' && k.iterations === KDF_PBKDF2.iterations;
  }
  return false;
}

/** Test-only seam: Argon2id raw output with explicit parameters (any salt length ≥ 8). */
export async function argon2idBits(
  password: Uint8Array,
  salt: Uint8Array,
  params: { memoryKiB: number; iterations: number; parallelism: number },
  length: number = CRYPTO.keyBytes,
): Promise<Uint8Array> {
  return argon2id({
    password,
    salt,
    memorySize: params.memoryKiB,
    iterations: params.iterations,
    parallelism: params.parallelism,
    hashLength: length,
    outputType: 'binary',
  });
}

/** Test-only seam: PBKDF2-HMAC-SHA256 raw output via Web Crypto (any salt, any iterations). */
export async function pbkdf2Bits(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  length: number = CRYPTO.keyBytes,
): Promise<Uint8Array> {
  const base = await globalThis.crypto.subtle.importKey(
    'raw',
    bufferSource(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bufferSource(salt), iterations },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

/** Raw 32-byte KEK material for the given KDF record. Exported for tests only. */
export async function deriveKekBits(
  password: string,
  salt: Uint8Array,
  kdf: KdfParams,
): Promise<Uint8Array> {
  if (!isSupportedKdf(kdf) || salt.length !== CRYPTO.saltBytes) {
    throw new CryptoError('VALIDATION_ERROR');
  }
  const pw = utf8Encode(password);
  try {
    return kdf.algorithm === 'argon2id'
      ? await argon2idBits(pw, salt, kdf)
      : await pbkdf2Bits(pw, salt, kdf.iterations);
  } finally {
    wipe(pw);
  }
}

/** Import raw bytes as a non-extractable AES-256-GCM key. Internal (kdf, keys, recovery). */
export async function importAesKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== CRYPTO.keyBytes) {
    throw new CryptoError('VALIDATION_ERROR');
  }
  // SECURITY: TRD §12.3 — extractable:false, so the key bytes can never be exported again.
  return globalThis.crypto.subtle.importKey('raw', bufferSource(raw), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function deriveKek(
  password: string,
  salt: Uint8Array,
  kdf: KdfParams,
): Promise<CryptoKey> {
  const bits = await deriveKekBits(password, salt, kdf);
  try {
    return await importAesKey(bits);
  } finally {
    wipe(bits);
  }
}
