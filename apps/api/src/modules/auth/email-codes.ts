/**
 * Email-code issuing and delivery (Schema §5.1 `issueCode`, TRD §8.4). Shared by registration,
 * resend, password reset, and vault recovery.
 *
 * Only HMAC(pepper, purpose:userId:code) is stored; the plaintext code exists in memory until the
 * email is handed to the mailer.
 */
import { AppError, AUTH, type EmailCodePurpose } from '@securevault/shared';
import type { PoolClient } from '../../db/pool.js';
import { sendCodeEmail } from '../../email/mailer.js';
import { generateCode, hmacCode, verifyCode } from '../../lib/codes.js';
import type { ServiceDeps } from '../../deps.js';
import { RATE_LIMITED_MESSAGE } from '../../middleware/rate-limits.js';

/** A code that was stored and still has to be emailed (after the transaction commits). */
export interface IssuedCode {
  userId: string;
  email: string;
  purpose: EmailCodePurpose;
  code: string;
}

/**
 * Issue a new code inside the caller's transaction:
 *   1. cooldown — if any code for (user, purpose) was created < 60 s ago → RATE_LIMITED
 *   2. consume every older unconsumed code for (user, purpose)
 *   3. insert the new code's HMAC with a 10-minute expiry
 * Callers must hold a row lock on the user (`SELECT … FOR UPDATE`) so concurrent requests
 * serialize on the cooldown check.
 */
export async function issueCode(
  client: PoolClient,
  deps: Pick<ServiceDeps, 'config' | 'clock'>,
  user: { id: string; email: string },
  purpose: EmailCodePurpose,
): Promise<IssuedCode> {
  const now = deps.clock.now();

  const latest = await client.query<{ created_at: Date }>(
    `SELECT created_at FROM email_codes
      WHERE user_id = $1 AND purpose = $2
      ORDER BY created_at DESC LIMIT 1`,
    [user.id, purpose],
  );
  const lastCreated = latest.rows[0]?.created_at;
  if (lastCreated !== undefined) {
    const waitMs = lastCreated.getTime() + AUTH.codeResendCooldownMs - now.getTime();
    if (waitMs > 0) {
      throw new AppError('RATE_LIMITED', RATE_LIMITED_MESSAGE, {
        retryAfterSeconds: Math.ceil(waitMs / 1000),
      });
    }
  }

  await client.query(
    `UPDATE email_codes SET consumed_at = $3
      WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL`,
    [user.id, purpose, now],
  );

  const code = generateCode();
  await client.query(
    `INSERT INTO email_codes (user_id, purpose, code_hmac, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      user.id,
      purpose,
      hmacCode(deps.config.CODE_PEPPER, purpose, user.id, code),
      new Date(now.getTime() + AUTH.codeLifetimeMs),
      now,
    ],
  );
  return { userId: user.id, email: user.email, purpose, code };
}

/** Client-facing messages (copy: AppFlow D3). `CODE_INVALID` carries `details.attemptsLeft`. */
export const CODE_INVALID_MESSAGE = "That code isn't right.";
export const CODE_EXPIRED_MESSAGE = 'This code has expired. Request a new one.';
export const CODE_ATTEMPTS_EXCEEDED_MESSAGE = 'Too many attempts. Request a new code.';

/**
 * Result of checking a submitted code. Failures are *returned*, not thrown, because a wrong
 * attempt must be committed (attempts + 1) before the error reaches the client: throwing inside
 * `withTx` would roll the counter back and allow unlimited guesses.
 */
export type CodeCheck = { ok: true } | { ok: false; error: AppError };

/**
 * Check `code` against the active (latest unconsumed) code for (user, purpose), inside the
 * caller's transaction (Schema §5.1):
 *   - none, or expired                → CODE_EXPIRED
 *   - already 5 failed attempts       → CODE_ATTEMPTS_EXCEEDED
 *   - mismatch                        → attempts + 1 → CODE_INVALID {attemptsLeft},
 *                                       or CODE_ATTEMPTS_EXCEEDED when that was the 5th miss
 *   - match                           → consumed_at = now (single use)
 * The code row is locked so concurrent guesses can't share one attempt count.
 */
export async function checkCode(
  client: PoolClient,
  deps: Pick<ServiceDeps, 'config' | 'clock'>,
  userId: string,
  purpose: EmailCodePurpose,
  code: string,
): Promise<CodeCheck> {
  const now = deps.clock.now();
  const { rows } = await client.query<{
    id: string;
    code_hmac: string;
    attempts: number;
    expires_at: Date;
  }>(
    `SELECT id, code_hmac, attempts, expires_at FROM email_codes
      WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1
      FOR UPDATE`,
    [userId, purpose],
  );
  const active = rows[0];
  if (active === undefined || active.expires_at.getTime() <= now.getTime()) {
    return { ok: false, error: new AppError('CODE_EXPIRED', CODE_EXPIRED_MESSAGE) };
  }
  if (active.attempts >= AUTH.codeMaxAttempts) {
    return {
      ok: false,
      error: new AppError('CODE_ATTEMPTS_EXCEEDED', CODE_ATTEMPTS_EXCEEDED_MESSAGE),
    };
  }

  // SECURITY: TRD §8.4 — constant-time HMAC compare; plaintext codes are never stored.
  if (!verifyCode(deps.config.CODE_PEPPER, purpose, userId, code, active.code_hmac)) {
    const attempts = active.attempts + 1;
    await client.query('UPDATE email_codes SET attempts = $2 WHERE id = $1', [active.id, attempts]);
    const attemptsLeft = AUTH.codeMaxAttempts - attempts;
    return {
      ok: false,
      error:
        attemptsLeft > 0
          ? new AppError('CODE_INVALID', CODE_INVALID_MESSAGE, { attemptsLeft })
          : new AppError('CODE_ATTEMPTS_EXCEEDED', CODE_ATTEMPTS_EXCEEDED_MESSAGE),
    };
  }

  await client.query('UPDATE email_codes SET consumed_at = $2 WHERE id = $1', [active.id, now]);
  return { ok: true };
}

/**
 * Email an issued code **without delaying the HTTP response**: response timing must not reveal
 * whether an email was sent (no account enumeration, TRD §12.14). The mailer call starts
 * synchronously; failures are logged without the code or the address, and the user can resend.
 */
export function deliverCode(
  deps: Pick<ServiceDeps, 'mailer' | 'logger'>,
  issued: IssuedCode,
): void {
  sendCodeEmail(deps.mailer, issued.email, issued.purpose, issued.code).catch((err: unknown) => {
    const name = err instanceof Error ? err.name : 'UnknownError';
    deps.logger.error(
      { err: { name }, userId: issued.userId, purpose: issued.purpose },
      'code email delivery failed',
    );
  });
}
