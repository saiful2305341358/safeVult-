// Plan step 1.6: auth DTO schemas (TRD §8.1–8.2). Boundary cases from the plan's Done-when.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  accountPasswordSchema,
  charCount,
  codeSchema,
  deleteAccountBodySchema,
  emailSchema,
  loginBodySchema,
  passwordResetConfirmBodySchema,
  passwordResetRequestBodySchema,
  registerBodySchema,
  resendCodeBodySchema,
  tokenResponseSchema,
  userDtoSchema,
  utf8ByteLength,
  VALIDATION_MESSAGES,
  verifyEmailBodySchema,
} from '../src/index.js';

/** First issue message for a failed parse. */
function firstError(schema: z.ZodType, value: unknown): string | undefined {
  const result = schema.safeParse(value);
  return result.success ? undefined : result.error.issues[0]?.message;
}

describe('accountPasswordSchema (8–64 chars, ≤ 72 UTF-8 bytes)', () => {
  it.each([
    ['7 chars', 'a'.repeat(7), false],
    ['8 chars', 'a'.repeat(8), true],
    ['64 chars', 'a'.repeat(64), true],
    ['65 chars', 'a'.repeat(65), false],
  ])('%s → %s', (_label, pw, ok) => {
    expect(accountPasswordSchema.safeParse(pw).success).toBe(ok);
  });

  it('accepts exactly 72 bytes of multibyte text and rejects 73', () => {
    const seventyTwo = '€'.repeat(24); // 24 chars × 3 bytes
    expect(utf8ByteLength(seventyTwo)).toBe(72);
    expect(accountPasswordSchema.safeParse(seventyTwo).success).toBe(true);
    const seventyThree = `${seventyTwo}a`; // 25 chars, 73 bytes — within 64 chars
    expect(utf8ByteLength(seventyThree)).toBe(73);
    expect(charCount(seventyThree)).toBe(25);
    expect(firstError(accountPasswordSchema, seventyThree)).toBe(
      VALIDATION_MESSAGES.accountPassword,
    );
  });

  it('counts an emoji as one character (code points, not UTF-16 units)', () => {
    const eightEmoji = '🔐'.repeat(8); // 8 chars, 16 UTF-16 units, 32 bytes
    expect(charCount(eightEmoji)).toBe(8);
    expect(accountPasswordSchema.safeParse(eightEmoji).success).toBe(true);
    expect(accountPasswordSchema.safeParse('🔐'.repeat(7)).success).toBe(false);
  });

  it('keeps spaces (no trimming) and shows the D2 copy on failure', () => {
    expect(accountPasswordSchema.parse('  spaced pass  ')).toBe('  spaced pass  ');
    expect(firstError(accountPasswordSchema, 'short')).toBe('Use 8–64 characters.');
    expect(accountPasswordSchema.safeParse(12345678).success).toBe(false);
  });
});

describe('emailSchema', () => {
  it('trims and lower-cases before validating', () => {
    expect(emailSchema.parse('  Rafi.Student@Example.COM ')).toBe('rafi.student@example.com');
  });

  it.each(['', '   ', 'not-an-email', 'a@b', '@example.com', 'a b@example.com'])(
    'rejects %j',
    (value) => {
      expect(firstError(emailSchema, value)).toBe(VALIDATION_MESSAGES.email);
    },
  );

  it('allows 254 characters and rejects 255 (after trimming)', () => {
    const domain = '@example.com'; // 12 chars
    const at254 = `${'a'.repeat(64)}.${'b'.repeat(254 - 12 - 65)}${domain}`;
    expect(at254).toHaveLength(254);
    expect(emailSchema.safeParse(`  ${at254}  `).success).toBe(true);
    expect(emailSchema.safeParse(`x${at254}`).success).toBe(false);
  });
});

describe('codeSchema', () => {
  it.each([
    ['000000', true],
    ['048213', true],
    ['12345', false],
    ['1234567', false],
    ['12345a', false],
    [' 123456', false],
    ['１２３４５６', false], // full-width digits
  ])('%j → %s', (code, ok) => {
    expect(codeSchema.safeParse(code).success).toBe(ok);
  });
});

describe('request bodies', () => {
  const email = 'Rafi@Example.com';
  const password = 'correct horse';

  it('normalize the email in every body', () => {
    expect(registerBodySchema.parse({ email, password }).email).toBe('rafi@example.com');
    expect(loginBodySchema.parse({ email, password }).email).toBe('rafi@example.com');
    expect(verifyEmailBodySchema.parse({ email, code: '000001' }).email).toBe('rafi@example.com');
    expect(passwordResetRequestBodySchema.parse({ email }).email).toBe('rafi@example.com');
  });

  it.each([
    ['register', registerBodySchema, { email, password }],
    ['verify-email', verifyEmailBodySchema, { email, code: '123456' }],
    ['resend-code', resendCodeBodySchema, { email, purpose: 'verify_email' }],
    ['login', loginBodySchema, { email, password }],
    ['password-reset/request', passwordResetRequestBodySchema, { email }],
    [
      'password-reset/confirm',
      passwordResetConfirmBodySchema,
      { email, code: '123456', newPassword: password },
    ],
    ['DELETE /me', deleteAccountBodySchema, { password }],
  ] as const)('%s accepts a valid body and rejects unknown keys', (_name, schema, body) => {
    expect(schema.safeParse(body).success).toBe(true);
    const result = schema.safeParse({ ...body, isAdmin: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe('unrecognized_keys');
  });

  it('require every field', () => {
    expect(registerBodySchema.safeParse({ email }).success).toBe(false);
    expect(verifyEmailBodySchema.safeParse({ code: '123456' }).success).toBe(false);
    expect(passwordResetConfirmBodySchema.safeParse({ email, code: '123456' }).success).toBe(false);
    expect(registerBodySchema.safeParse(null).success).toBe(false);
    expect(deleteAccountBodySchema.safeParse({}).success).toBe(false);
  });

  it('DELETE /me applies the account-password rules', () => {
    expect(deleteAccountBodySchema.safeParse({ password: 'short' }).success).toBe(false);
    expect(deleteAccountBodySchema.safeParse({ password: `${'€'.repeat(24)}a` }).success).toBe(
      false,
    );
  });

  it('resend-code only allows verify_email and reset_password', () => {
    expect(resendCodeBodySchema.safeParse({ email, purpose: 'reset_password' }).success).toBe(true);
    expect(resendCodeBodySchema.safeParse({ email, purpose: 'recover_vault' }).success).toBe(false);
  });

  it('password-reset/confirm applies the account-password rules to newPassword', () => {
    expect(
      passwordResetConfirmBodySchema.safeParse({ email, code: '123456', newPassword: 'short' })
        .success,
    ).toBe(false);
  });
});

describe('responses', () => {
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'rafi@example.com',
    hasVault: false,
    createdAt: '2026-11-25T10:00:00.000Z',
  };

  it('UserDTO accepts the documented shape and rejects extra keys', () => {
    expect(userDtoSchema.parse(user)).toEqual(user);
    expect(userDtoSchema.safeParse({ ...user, passwordHash: 'x' }).success).toBe(false);
    expect(userDtoSchema.safeParse({ ...user, id: 'nope' }).success).toBe(false);
    expect(userDtoSchema.safeParse({ ...user, createdAt: 'yesterday' }).success).toBe(false);
  });

  it('token response requires a 43-char base64url token, ISO expiry, and a user', () => {
    const ok = { token: 'a'.repeat(43), expiresAt: '2026-12-25T10:00:00.000Z', user };
    expect(tokenResponseSchema.parse(ok)).toEqual(ok);
    expect(tokenResponseSchema.safeParse({ ...ok, token: 'a'.repeat(42) }).success).toBe(false);
    expect(tokenResponseSchema.safeParse({ ...ok, token: `${'a'.repeat(42)}=` }).success).toBe(
      false,
    );
    expect(tokenResponseSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
