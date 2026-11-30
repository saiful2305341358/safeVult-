/** Error copy for dashboard screens (AppFlow §8). Unknown errors fall back to INTERNAL_ERROR copy. */
import { isAppError, type ErrorCode } from '@securevault/shared';

export const COPY = {
  NETWORK_ERROR: "Can't reach the SecureVault server. Check your connection and try again.",
  RATE_LIMITED: 'Too many attempts. Try again in a minute.',
  INVALID_CREDENTIALS: 'Email or password is incorrect.',
  CODE_EXPIRED: 'This code has expired. Request a new one.',
  CODE_ATTEMPTS_EXCEEDED: 'Too many attempts. Request a new code.',
  WRONG_MASTER_PASSWORD: 'Incorrect Master Password.',
  WRONG_RECOVERY_KEY: "This Recovery Key doesn't match your vault.",
  RECOVERY_KEY_TYPO: 'This Recovery Key has a typo.',
  RECOVERY_GRANT_EXPIRED: 'This recovery session expired. Start again.',
  VERSION_CONFLICT: 'This login was changed elsewhere.',
  ITEM_NOT_FOUND: 'This login no longer exists.',
  DUPLICATE_ITEM: 'You already saved this username for this site.',
  INTERNAL_ERROR: 'Something went wrong. Please try again.',
} as const;

export const codeInvalidCopy = (attemptsLeft: number): string =>
  `That code isn't right. ${String(attemptsLeft)} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`;

export const accountLockedCopy = (minutes: number): string =>
  `Too many failed attempts. Try again in ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`;

export function errorCode(err: unknown): ErrorCode {
  return isAppError(err) ? err.code : 'INTERNAL_ERROR';
}

/** Field errors from a VALIDATION_ERROR (`details.fieldErrors`), first message per field. */
export function fieldErrorsOf(err: unknown): Record<string, string> {
  if (!isAppError(err) || err.code !== 'VALIDATION_ERROR') return {};
  const fe =
    (err.details as { fieldErrors?: Record<string, string[] | undefined> } | undefined)
      ?.fieldErrors ?? {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(fe)) if (v?.[0] !== undefined) out[k] = v[0];
  return out;
}

/** One top-level message for any error (AppFlow §8). */
export function messageFor(err: unknown): string {
  const code = errorCode(err);
  if (isAppError(err)) {
    if (code === 'CODE_INVALID') {
      const left = (err.details as { attemptsLeft?: unknown } | undefined)?.attemptsLeft;
      return codeInvalidCopy(typeof left === 'number' ? left : 0);
    }
    if (code === 'ACCOUNT_LOCKED') {
      const secs = (err.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
      return accountLockedCopy(typeof secs === 'number' ? Math.max(1, Math.ceil(secs / 60)) : 15);
    }
    if (code === 'VALIDATION_ERROR') return 'Some fields are invalid.';
  }
  return code in COPY ? COPY[code as keyof typeof COPY] : COPY.INTERNAL_ERROR;
}
