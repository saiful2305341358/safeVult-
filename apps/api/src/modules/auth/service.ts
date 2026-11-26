/** Auth use cases (Schema §5). */
import {
  AppError,
  type RegisterBody,
  type ResendCodeBody,
  type TokenResponse,
  type VerifyEmailBody,
} from '@securevault/shared';
import { withTx, withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { hashPassword } from '../../lib/passwords.js';
import {
  checkCode,
  CODE_EXPIRED_MESSAGE,
  deliverCode,
  issueCode,
  type CodeCheck,
  type IssuedCode,
} from './email-codes.js';
import {
  findUserByEmailForUpdate,
  insertUnverifiedUser,
  loadUserDto,
  markEmailVerified,
  updatePasswordHash,
  type UserRow,
} from './repo.js';
import { createSession, type NewSession } from './sessions.js';

/**
 * POST /auth/register (Schema §5.1). The caller always answers 202 `{}`; nothing observable
 * says whether the email was new, unverified, or already verified (TRD §12.14):
 *   - new email          → create unverified user, issue + email a verify_email code
 *   - existing unverified → replace the password hash, issue + email a fresh code
 *                           (60 s cooldown → RATE_LIMITED, nothing changed)
 *   - existing verified  → no change, no email
 * The bcrypt hash is computed on every path so all three take about the same time, and email
 * delivery happens after commit without blocking the response.
 */
export async function register(deps: ServiceDeps, body: RegisterBody): Promise<void> {
  // SECURITY: TRD §12.14 — always pay the bcrypt cost, even when the result is discarded.
  const passwordHash = await hashPassword(body.password);

  const issued = await withTx(deps.pool, async (client): Promise<IssuedCode | undefined> => {
    const now = deps.clock.now();
    let user: UserRow | undefined = await findUserByEmailForUpdate(client, body.email);
    if (user === undefined) {
      const created = await insertUnverifiedUser(client, body.email, passwordHash, now);
      if (created !== undefined) return issueCode(client, deps, created, 'verify_email');
      // Lost a race with a concurrent registration: continue as an existing user.
      user = await findUserByEmailForUpdate(client, body.email);
      if (user === undefined) throw new Error('user vanished during registration');
    }
    if (user.verified) return undefined; // Schema §5.1: do nothing visible.

    // Cooldown is checked inside issueCode; on RATE_LIMITED the transaction rolls back, so the
    // password hash is not replaced either.
    const code = await issueCode(client, deps, user, 'verify_email');
    await updatePasswordHash(client, user.id, passwordHash);
    return code;
  });

  // Only after COMMIT: never email a code that was rolled back.
  if (issued !== undefined) deliverCode(deps, issued);
}

type VerifyOutcome =
  { ok: true; userId: string; session: NewSession } | Extract<CodeCheck, { ok: false }>;

/**
 * POST /auth/verify-email (Schema §5.1). A correct code marks the email verified and opens a
 * session. Wrong attempts are committed before the error is thrown (see `checkCode`).
 * An unknown or already-verified email has no active verify_email code → CODE_EXPIRED.
 */
export async function verifyEmail(
  deps: ServiceDeps,
  body: VerifyEmailBody,
  userAgent: string | undefined,
): Promise<TokenResponse> {
  const outcome = await withTx(deps.pool, async (client): Promise<VerifyOutcome> => {
    const user = await findUserByEmailForUpdate(client, body.email);
    if (user === undefined || user.verified) {
      return { ok: false, error: new AppError('CODE_EXPIRED', CODE_EXPIRED_MESSAGE) };
    }
    const check = await checkCode(client, deps, user.id, 'verify_email', body.code);
    if (!check.ok) return check;

    const now = deps.clock.now();
    await markEmailVerified(client, user.id, now);
    const session = await createSession(client, user.id, now, userAgent);
    return { ok: true, userId: user.id, session };
  });
  if (!outcome.ok) throw outcome.error; // after COMMIT: the attempt counter persists

  const user = await withUserTx(deps.pool, outcome.userId, (client) =>
    loadUserDto(client, outcome.userId),
  );
  return {
    token: outcome.session.token,
    expiresAt: outcome.session.expiresAt.toISOString(),
    user,
  };
}

/**
 * POST /auth/resend-code (TRD §8.2). Always 202 `{}` unless the per-(user, purpose) cooldown
 * applies (RATE_LIMITED, as for register). A code is issued only when it is usable:
 *   - verify_email   → existing *unverified* user
 *   - reset_password → existing *verified* user (Schema §5.3)
 * Unknown emails and the other cases do nothing, indistinguishably (TRD §12.14).
 */
export async function resendCode(deps: ServiceDeps, body: ResendCodeBody): Promise<void> {
  const issued = await withTx(deps.pool, async (client): Promise<IssuedCode | undefined> => {
    const user = await findUserByEmailForUpdate(client, body.email);
    if (user === undefined) return undefined;
    const eligible = body.purpose === 'verify_email' ? !user.verified : user.verified;
    if (!eligible) return undefined;
    return issueCode(client, deps, user, body.purpose);
  });
  if (issued !== undefined) deliverCode(deps, issued);
}
