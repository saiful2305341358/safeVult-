/**
 * Data Encryption Key lifecycle (TRD §9.1–9.2, §9.4). The DEK is 32 random bytes, wrapped with
 * AES-GCM under the KEK (or Recovery KEK) with an AAD that binds the wrapper to its user.
 */
import { AAD, CRYPTO } from '@securevault/shared';
import { aesGcmDecrypt, aesGcmEncrypt, type EncFieldBytes } from './aead.js';
import { wipe } from './bytes.js';
import { CryptoError } from './errors.js';
import { importAesKey } from './kdf.js';
import { randomBytes } from './random.js';

export function generateDek(): Uint8Array {
  return randomBytes(CRYPTO.keyBytes);
}

/** `securevault:dek:v1:{userId}` */
export function dekAad(userId: string): string {
  if (userId.length === 0) throw new CryptoError('VALIDATION_ERROR');
  return `${AAD.dekPrefix}${userId}`;
}

/** `securevault:dek-recovery:v1:{userId}` */
export function dekRecoveryAad(userId: string): string {
  if (userId.length === 0) throw new CryptoError('VALIDATION_ERROR');
  return `${AAD.dekRecoveryPrefix}${userId}`;
}

export async function wrapDek(
  dek: Uint8Array,
  kek: CryptoKey,
  aad: string,
): Promise<EncFieldBytes> {
  if (dek.length !== CRYPTO.keyBytes) throw new CryptoError('VALIDATION_ERROR');
  return aesGcmEncrypt(kek, dek, aad);
}

/** Throws `DECRYPT_FAILED` for a wrong password/Recovery Key (tag failure) or a wrong AAD. */
export async function unwrapDek(
  w: EncFieldBytes,
  kek: CryptoKey,
  aad: string,
): Promise<Uint8Array> {
  if (w.ct.length !== CRYPTO.wrappedDekBytes) throw new CryptoError('DECRYPT_FAILED');
  const dek = await aesGcmDecrypt(kek, w, aad);
  if (dek.length !== CRYPTO.keyBytes) {
    wipe(dek);
    throw new CryptoError('DECRYPT_FAILED');
  }
  return dek;
}

/**
 * SECURITY: TRD §12.3 — the DEK `CryptoKey` is non-extractable. The caller still owns `dek`
 * (the background keeps it only as Base64 in `storage.session`) and should wipe its copy.
 */
export async function importDek(dek: Uint8Array): Promise<CryptoKey> {
  return importAesKey(dek);
}
