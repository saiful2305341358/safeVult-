/**
 * Crypto failures (TRD §9.2). `CryptoError` is an `AppError` so callers can map it like any
 * other expected error. SECURITY: TRD §12.2 — messages are fixed strings and never include
 * keys, plaintext, or the input that failed.
 */
import { AppError } from '@securevault/shared';

export type CryptoErrorCode = 'DECRYPT_FAILED' | 'RECOVERY_KEY_TYPO' | 'VALIDATION_ERROR';

const MESSAGES: Record<CryptoErrorCode, string> = {
  DECRYPT_FAILED: 'Decryption failed.',
  RECOVERY_KEY_TYPO: 'That Recovery Key has a typo. Check each group of 4 characters.',
  VALIDATION_ERROR: 'Invalid cryptographic input.',
};

export class CryptoError extends AppError {
  constructor(code: CryptoErrorCode, options?: ErrorOptions) {
    super(code, MESSAGES[code], undefined, options);
  }
}
