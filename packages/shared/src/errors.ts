/**
 * Error codes and the AppError type (TRD §8.3, §15).
 * API codes travel over HTTP; extension-only codes never leave the extension.
 */

/** HTTP status for every API error code (TRD §8.3). */
export const API_ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  EMAIL_NOT_VERIFIED: 403,
  NOT_FOUND: 404,
  VAULT_NOT_FOUND: 404,
  ITEM_NOT_FOUND: 404,
  CONFLICT: 409,
  VAULT_EXISTS: 409,
  VERSION_CONFLICT: 409,
  RECOVERY_GRANT_EXPIRED: 410,
  ACCOUNT_LOCKED: 423,
  INVALID_CREDENTIALS: 401,
  CODE_INVALID: 400,
  CODE_EXPIRED: 400,
  CODE_ATTEMPTS_EXCEEDED: 429,
  RATE_LIMITED: 429,
  ITEM_LIMIT_REACHED: 409,
  INTERNAL_ERROR: 500,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

export const API_ERROR_CODES = Object.keys(API_ERROR_STATUS) as readonly ApiErrorCode[];

/** Codes produced only inside the extension (TRD §8.3). */
export const EXTENSION_ERROR_CODES = [
  'NETWORK_ERROR',
  'WRONG_MASTER_PASSWORD',
  'WRONG_RECOVERY_KEY',
  'RECOVERY_KEY_TYPO',
  'VAULT_LOCKED',
  'DECRYPT_FAILED',
  'ORIGIN_MISMATCH',
  'DUPLICATE_ITEM',
  'RESTRICTED_PAGE',
] as const;

export type ExtensionErrorCode = (typeof EXTENSION_ERROR_CODES)[number];

export type ErrorCode = ApiErrorCode | ExtensionErrorCode;

export const ERROR_CODES: readonly ErrorCode[] = [...API_ERROR_CODES, ...EXTENSION_ERROR_CODES];

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && Object.hasOwn(API_ERROR_STATUS, value);
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return (
    isApiErrorCode(value) ||
    (typeof value === 'string' && (EXTENSION_ERROR_CODES as readonly string[]).includes(value))
  );
}

/** HTTP status for a code; extension-only codes are never sent over HTTP, so they map to 500. */
export function httpStatusFor(code: ErrorCode): number {
  return isApiErrorCode(code) ? API_ERROR_STATUS[code] : 500;
}

/** Serializable error shape used in API bodies (`{ error: … }`) and runtime-message responses. */
export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

/**
 * The only error type thrown for expected failures. `message` must be safe to show to the
 * user — SECURITY: TRD §12.2 — never put secrets, plaintext credentials, or keys in
 * `message` or `details`.
 */
export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return httpStatusFor(this.code);
  }

  /** Payload without stack trace or cause (TRD §8.3: never return stack traces). */
  toJSON(): ErrorPayload {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details };
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}
