/** CSPRNG helpers (TRD §9: all randomness from `crypto.getRandomValues`). */
import { CryptoError } from './errors.js';

/** Web Crypto caps one `getRandomValues` call at 65,536 bytes. */
const MAX_CHUNK = 65_536;

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new CryptoError('VALIDATION_ERROR');
  }
  const out = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += MAX_CHUNK) {
    globalThis.crypto.getRandomValues(out.subarray(offset, Math.min(length, offset + MAX_CHUNK)));
  }
  return out;
}

/** UUID v4 for client-generated item ids (TRD §9.1). */
export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}
