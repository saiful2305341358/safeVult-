/**
 * AES-256-GCM field encryption with additional authenticated data (TRD §9.1–9.2).
 * Every call uses a fresh random 96-bit IV; the ciphertext carries the 16-byte tag at its end.
 */
import { AAD, CRYPTO, ITEM_FIELDS, type ItemField } from '@securevault/shared';
import { bufferSource, wipe } from './bytes.js';
import { utf8Decode, utf8Encode } from './encoding.js';
import { CryptoError } from './errors.js';
import { randomBytes } from './random.js';

/** Raw IV + ciphertext‖tag. Base64 conversion happens in the extension's vault service. */
export interface EncFieldBytes {
  iv: Uint8Array;
  ct: Uint8Array;
}

const TAG_BITS = CRYPTO.tagBytes * 8;

/** Encrypt raw bytes. Internal: also used to wrap the DEK (keys.ts). */
export async function aesGcmEncrypt(
  key: CryptoKey,
  plaintext: Uint8Array,
  aad: string,
): Promise<EncFieldBytes> {
  const iv = randomBytes(CRYPTO.ivBytes);
  const ct = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bufferSource(utf8Encode(aad)), tagLength: TAG_BITS },
    key,
    bufferSource(plaintext),
  );
  return { iv, ct: new Uint8Array(ct) };
}

/**
 * Decrypt raw bytes. Any failure — wrong key, wrong AAD, tampered IV/ciphertext/tag, malformed
 * lengths — is reported as the same `DECRYPT_FAILED` (no oracle on which part was wrong).
 */
export async function aesGcmDecrypt(
  key: CryptoKey,
  field: EncFieldBytes,
  aad: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (field.iv.length !== CRYPTO.ivBytes || field.ct.length < CRYPTO.tagBytes) {
    throw new CryptoError('DECRYPT_FAILED');
  }
  try {
    const pt = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bufferSource(field.iv),
        additionalData: bufferSource(utf8Encode(aad)),
        tagLength: TAG_BITS,
      },
      key,
      bufferSource(field.ct),
    );
    return new Uint8Array(pt);
  } catch (err) {
    throw new CryptoError('DECRYPT_FAILED', { cause: err });
  }
}

export async function encryptField(
  dekKey: CryptoKey,
  plaintext: string,
  aad: string,
): Promise<EncFieldBytes> {
  const bytes = utf8Encode(plaintext);
  try {
    return await aesGcmEncrypt(dekKey, bytes, aad);
  } finally {
    wipe(bytes);
  }
}

export async function decryptField(
  dekKey: CryptoKey,
  f: EncFieldBytes,
  aad: string,
): Promise<string> {
  const bytes = await aesGcmDecrypt(dekKey, f, aad);
  try {
    return utf8Decode(bytes);
  } catch (err) {
    throw new CryptoError('DECRYPT_FAILED', { cause: err });
  } finally {
    wipe(bytes);
  }
}

/** `securevault:item:v1:{itemId}:{field}` — binds each ciphertext to its item and field. */
export function itemAad(itemId: string, field: ItemField): string {
  if (!(ITEM_FIELDS as readonly string[]).includes(field) || itemId.length === 0) {
    throw new CryptoError('VALIDATION_ERROR');
  }
  return `${AAD.itemPrefix}${itemId}:${field}`;
}
