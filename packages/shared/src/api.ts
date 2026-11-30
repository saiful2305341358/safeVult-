/**
 * REST API contracts (TRD §8.1–8.2): zod schemas shared by the API (request validation) and the
 * extension (client-side validation + response typing). Every object is `.strict()` so unknown
 * keys are rejected (TRD §12.11).
 */
import { z } from 'zod';
import { EMAIL_CODE_PURPOSES, LIMITS } from './constants.js';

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
