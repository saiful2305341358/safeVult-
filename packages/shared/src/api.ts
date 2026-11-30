/**
 * REST API contracts (TRD §8.1–8.2): zod schemas shared by the API (request validation) and the
 * extension (client-side validation + response typing). Every object is `.strict()` so unknown
 * keys are rejected (TRD §12.11).
 */
import { z } from 'zod';
import { CRYPTO, EMAIL_CODE_PURPOSES, KDF_ARGON2ID, KDF_PBKDF2, LIMITS } from './constants.js';

// ---------------------------------------------------------------------------
// Field messages. D2 copy is fixed by 02_AppFlow §5; the others are new sentence-case copy.
// ---------------------------------------------------------------------------

export const VALIDATION_MESSAGES = {
  email: 'Enter a valid email address.',
  /** 02_AppFlow D2 — used for both the character and the 72-byte limit. */
  accountPassword: 'Use 8–64 characters.',
  code: 'Enter the 6-digit code.',
} as const;

const utf8 = new TextEncoder();

/** Unicode code points (an emoji counts once), which is what users perceive as characters. */
export function charCount(value: string): number {
  return Array.from(value).length;
}

export function utf8ByteLength(value: string): number {
  return utf8.encode(value).length;
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

/** Trimmed, lower-cased, ≤ 254 chars, then checked as an email (normalize before validating). */
export const emailSchema = z
  .string({ error: VALIDATION_MESSAGES.email })
  .trim()
  .toLowerCase()
  .max(LIMITS.emailMaxChars, { error: VALIDATION_MESSAGES.email })
  .pipe(z.email({ error: VALIDATION_MESSAGES.email }));

/**
 * Account password: 8–64 characters **and** ≤ 72 UTF-8 bytes (bcrypt limit, TRD §16 D-06).
 * Never trimmed — spaces are valid password characters.
 */
export const accountPasswordSchema = z
  .string({ error: VALIDATION_MESSAGES.accountPassword })
  .refine(
    (pw) => {
      const chars = charCount(pw);
      return (
        chars >= LIMITS.accountPasswordMinChars &&
        chars <= LIMITS.accountPasswordMaxChars &&
        utf8ByteLength(pw) <= LIMITS.accountPasswordMaxBytes
      );
    },
    { error: VALIDATION_MESSAGES.accountPassword },
  );

/** Exactly 6 ASCII digits (leading zeros allowed). */
export const codeSchema = z
  .string({ error: VALIDATION_MESSAGES.code })
  .regex(/^\d{6}$/, { error: VALIDATION_MESSAGES.code });

/** Purposes a user can ask to resend (vault recovery has its own endpoint, TRD §8.2). */
export const RESEND_CODE_PURPOSES = ['verify_email', 'reset_password'] as const;
export const resendPurposeSchema = z.enum(RESEND_CODE_PURPOSES);

export const emailCodePurposeSchema = z.enum(EMAIL_CODE_PURPOSES);

const isoDateTime = z.iso.datetime({ offset: true });

/** Opaque bearer token: 32 random bytes as unpadded base64url (TRD §8.4). */
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// ---------------------------------------------------------------------------
// Request bodies (TRD §8.2)
// ---------------------------------------------------------------------------

/** POST /auth/register */
export const registerBodySchema = z
  .object({ email: emailSchema, password: accountPasswordSchema })
  .strict();

/** POST /auth/verify-email */
export const verifyEmailBodySchema = z.object({ email: emailSchema, code: codeSchema }).strict();

/** POST /auth/resend-code */
export const resendCodeBodySchema = z
  .object({ email: emailSchema, purpose: resendPurposeSchema })
  .strict();

/** POST /auth/login */
export const loginBodySchema = z
  .object({ email: emailSchema, password: accountPasswordSchema })
  .strict();

/** POST /auth/password-reset/request */
export const passwordResetRequestBodySchema = z.object({ email: emailSchema }).strict();

/** POST /auth/password-reset/confirm */
export const passwordResetConfirmBodySchema = z
  .object({ email: emailSchema, code: codeSchema, newPassword: accountPasswordSchema })
  .strict();

/** DELETE /me — the account password confirms the deletion. */
export const deleteAccountBodySchema = z.object({ password: accountPasswordSchema }).strict();

// ---------------------------------------------------------------------------
// Responses (TRD §8.1–8.2)
// ---------------------------------------------------------------------------

export const userDtoSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    hasVault: z.boolean(),
    createdAt: isoDateTime,
  })
  .strict();

/** 200 from verify-email and login. */
export const tokenResponseSchema = z
  .object({
    token: tokenSchema,
    expiresAt: isoDateTime,
    user: userDtoSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Vault (TRD §8.1–8.2, 05_Schema §3 CHECKs). Binary values are standard Base64 with padding,
// validated by their **decoded** byte length.
// ---------------------------------------------------------------------------

const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BASE64_VALUES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Decoded length of canonical padded Base64, or -1 if the text is not canonical Base64
 * (bad alphabet, missing/extra padding, whitespace, or non-zero bits hidden in the padding).
 */
export function base64DecodedLength(text: string): number {
  if (!BASE64_RE.test(text)) return -1;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  if (pad > 0) {
    const last = BASE64_VALUES.indexOf(text.charAt(text.length - pad - 1));
    // '==' keeps 4 unused low bits, '=' keeps 2; canonical encoders set them to zero.
    if ((last & (pad === 2 ? 0b1111 : 0b11)) !== 0) return -1;
  }
  return (text.length / 4) * 3 - pad;
}

export const VAULT_MESSAGES = {
  base64: 'Must be Base64 of the expected length.',
} as const;

/** Base64 whose decoded length is in [min, max] bytes. */
export function base64BytesSchema(min: number, max: number = min): z.ZodString {
  return z.string({ error: VAULT_MESSAGES.base64 }).refine(
    (v) => {
      const n = base64DecodedLength(v);
      return n >= min && n <= max;
    },
    { error: VAULT_MESSAGES.base64 },
  );
}

function encFieldSchema(ctMin: number, ctMax: number) {
  return z
    .object({
      iv: base64BytesSchema(CRYPTO.ivBytes),
      ct: base64BytesSchema(ctMin, ctMax),
    })
    .strict();
}

export const urlEncFieldSchema = encFieldSchema(
  LIMITS.ciphertextMinBytes,
  LIMITS.urlCiphertextMaxBytes,
);
export const usernameEncFieldSchema = encFieldSchema(
  LIMITS.ciphertextMinBytes,
  LIMITS.usernameCiphertextMaxBytes,
);
export const passwordEncFieldSchema = encFieldSchema(
  LIMITS.ciphertextMinBytes,
  LIMITS.passwordCiphertextMaxBytes,
);
/** Wrapped DEK: 32-byte key + 16-byte tag. */
export const wrappedDekSchema = encFieldSchema(CRYPTO.wrappedDekBytes, CRYPTO.wrappedDekBytes);
export const saltSchema = base64BytesSchema(CRYPTO.saltBytes);

/** Only the two exact parameter sets in TRD §9.1 (mirrors the `vault_keys_kdf` CHECK). */
export const kdfParamsSchema = z.discriminatedUnion('algorithm', [
  z
    .object({
      algorithm: z.literal(KDF_ARGON2ID.algorithm),
      memoryKiB: z.literal(KDF_ARGON2ID.memoryKiB),
      iterations: z.literal(KDF_ARGON2ID.iterations),
      parallelism: z.literal(KDF_ARGON2ID.parallelism),
    })
    .strict(),
  z
    .object({
      algorithm: z.literal(KDF_PBKDF2.algorithm),
      iterations: z.literal(KDF_PBKDF2.iterations),
    })
    .strict(),
]);

const keyVersionSchema = z.int().min(1);
const itemVersionSchema = z.int().min(1);
/** Recovery grant: 32 random bytes as unpadded base64url (TRD §8.4). */
export const recoveryGrantSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const itemIdSchema = z.uuid();

/** GET/POST/PUT /vault/keys response. Never contains recovery fields. */
export const vaultKeysDtoSchema = z
  .object({
    kdf: kdfParamsSchema,
    kdfSalt: saltSchema,
    wrappedDek: wrappedDekSchema,
    keyVersion: keyVersionSchema,
    recoveryCreatedAt: isoDateTime,
  })
  .strict();

/** POST /vault/keys */
export const createVaultKeysBodySchema = z
  .object({
    kdf: kdfParamsSchema,
    kdfSalt: saltSchema,
    wrappedDek: wrappedDekSchema,
    recoverySalt: saltSchema,
    recoveryWrappedDek: wrappedDekSchema,
  })
  .strict();

/** PUT /vault/keys/master */
export const updateMasterKeysBodySchema = z
  .object({
    kdf: kdfParamsSchema,
    kdfSalt: saltSchema,
    wrappedDek: wrappedDekSchema,
    keyVersion: keyVersionSchema,
  })
  .strict();

/** PUT /vault/keys/recovery */
export const updateRecoveryKeysBodySchema = z
  .object({ recoverySalt: saltSchema, recoveryWrappedDek: wrappedDekSchema })
  .strict();

/** POST /vault/recovery/verify */
export const recoveryVerifyBodySchema = z.object({ code: codeSchema }).strict();

/** 200 from POST /vault/recovery/verify */
export const recoveryVerifyResponseSchema = z
  .object({
    grant: recoveryGrantSchema,
    recoverySalt: saltSchema,
    recoveryWrappedDek: wrappedDekSchema,
  })
  .strict();

/** POST /vault/recovery/complete */
export const recoveryCompleteBodySchema = z
  .object({
    grant: recoveryGrantSchema,
    kdf: kdfParamsSchema,
    kdfSalt: saltSchema,
    wrappedDek: wrappedDekSchema,
  })
  .strict();

export const vaultItemDtoSchema = z
  .object({
    id: itemIdSchema,
    url: urlEncFieldSchema,
    username: usernameEncFieldSchema,
    password: passwordEncFieldSchema,
    version: itemVersionSchema,
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .strict();

/** GET /vault/items */
export const vaultItemsResponseSchema = z.object({ items: z.array(vaultItemDtoSchema) }).strict();

/** POST /vault/items — `id` is the client-generated UUID bound into the AAD (TRD §9.1). */
export const createItemBodySchema = z
  .object({
    id: itemIdSchema,
    url: urlEncFieldSchema,
    username: usernameEncFieldSchema,
    password: passwordEncFieldSchema,
  })
  .strict();

/** PUT /vault/items/:id */
export const updateItemBodySchema = z
  .object({
    url: urlEncFieldSchema,
    username: usernameEncFieldSchema,
    password: passwordEncFieldSchema,
    version: itemVersionSchema,
  })
  .strict();

/** `:id` route params for item routes. */
export const itemIdParamsSchema = z.object({ id: itemIdSchema }).strict();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ResendCodePurpose = z.infer<typeof resendPurposeSchema>;
export type RegisterBody = z.infer<typeof registerBodySchema>;
export type VerifyEmailBody = z.infer<typeof verifyEmailBodySchema>;
export type ResendCodeBody = z.infer<typeof resendCodeBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type PasswordResetRequestBody = z.infer<typeof passwordResetRequestBodySchema>;
export type PasswordResetConfirmBody = z.infer<typeof passwordResetConfirmBodySchema>;
export type DeleteAccountBody = z.infer<typeof deleteAccountBodySchema>;
export type UserDTO = z.infer<typeof userDtoSchema>;
export type TokenResponse = z.infer<typeof tokenResponseSchema>;
export type EncField = z.infer<typeof urlEncFieldSchema>;
export type KdfParamsDTO = z.infer<typeof kdfParamsSchema>;
export type VaultKeysDTO = z.infer<typeof vaultKeysDtoSchema>;
export type CreateVaultKeysBody = z.infer<typeof createVaultKeysBodySchema>;
export type UpdateMasterKeysBody = z.infer<typeof updateMasterKeysBodySchema>;
export type UpdateRecoveryKeysBody = z.infer<typeof updateRecoveryKeysBodySchema>;
export type RecoveryVerifyBody = z.infer<typeof recoveryVerifyBodySchema>;
export type RecoveryVerifyResponse = z.infer<typeof recoveryVerifyResponseSchema>;
export type RecoveryCompleteBody = z.infer<typeof recoveryCompleteBodySchema>;
export type VaultItemDTO = z.infer<typeof vaultItemDtoSchema>;
export type VaultItemsResponse = z.infer<typeof vaultItemsResponseSchema>;
export type CreateItemBody = z.infer<typeof createItemBodySchema>;
export type UpdateItemBody = z.infer<typeof updateItemBodySchema>;
