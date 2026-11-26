/** Auth use cases (Schema §5). */
import {
  AppError,
  AUTH,
  isAppError,
  type LoginBody,
  type PasswordResetConfirmBody,
  type PasswordResetRequestBody,
  type RegisterBody,
  type ResendCodeBody,
  type TokenResponse,
  type VerifyEmailBody,
} from '@securevault/shared';
import { withTx, withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { hashPassword, verifyPassword } from '../../lib/passwords.js';
import {
  checkCode,
  CODE_EXPIRED_MESSAGE,
  deliverCode,
  issueCode,
  type CodeCheck,
  type IssuedCode,
} from './email-codes.js';
import {
  activeLockUntil,
  findUserByEmailForUpdate,
  findUserForLogin,
  insertUnverifiedUser,
  markEmailVerified,
  recordFailedLogin,
  recordSuccessfulLogin,
  resetPasswordAndLockout,
  revokeAllSessions,
  revokeSession,
  updatePasswordHash,
  type UserRow,
} from './repo.js';
import { loadUserDto } from '../account/repo.js';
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
  return tokenResponse(deps, outcome.userId, outcome.session);
}

/** 200 body of verify-email and login (TRD §8.2). `hasVault` needs RLS scope (TRD §12.9). */
async function tokenResponse(
  deps: ServiceDeps,
  userId: string,
  session: NewSession,
): Promise<TokenResponse> {
  const user = await withUserTx(deps.pool, userId, (client) => loadUserDto(client, userId));
  return { token: session.token, expiresAt: session.expiresAt.toISOString(), user };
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

export const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect.';
export const EMAIL_NOT_VERIFIED_MESSAGE = 'Verify your email to sign in. We sent you a new code.';

function accountLocked(lockedUntil: Date, now: Date): AppError {
  const retryAfterSeconds = Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return new AppError(
    'ACCOUNT_LOCKED',
    `Too many failed attempts. Try again in ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    { retryAfterSeconds },
  );
}

/**
 * POST /auth/login (Schema §5.2, TRD §8.4).
 *   - locked (locked_until > now)   → 423 ACCOUNT_LOCKED {retryAfterSeconds}
 *   - wrong password / unknown email → 401 INVALID_CREDENTIALS (one bcrypt compare either way);
 *     each failure counts, the 10th locks the account for 15 min and resets the counter
 *   - correct but unverified         → new verify_email code emailed → 403 EMAIL_NOT_VERIFIED
 *   - correct                        → counter and lock cleared, 30-day session → 200
 * bcrypt runs outside any transaction; the counter updates are single atomic statements.
 */
export async function login(
  deps: ServiceDeps,
  body: LoginBody,
  userAgent: string | undefined,
): Promise<TokenResponse> {
  const user = await findUserForLogin(deps.pool, body.email);
  const startedAt = deps.clock.now();
  if (user?.locked_until != null && user.locked_until > startedAt) {
    throw accountLocked(user.locked_until, startedAt);
  }

  // SECURITY: TRD §12.14 — unknown emails still pay one bcrypt compare (against DUMMY_HASH).
  const ok = await verifyPassword(body.password, user?.password_hash ?? null);
  const now = deps.clock.now();

  if (user === undefined || !ok) {
    if (user !== undefined) {
      await recordFailedLogin(
        deps.pool,
        user.id,
        now,
        AUTH.lockoutThreshold,
        AUTH.lockoutDurationMs,
      );
    }
    // Same answer whether or not this failure triggered the lock (Schema §5.2).
    throw new AppError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
  }

  if (!user.verified) {
    await sendVerificationForLogin(deps, body.email);
    throw new AppError('EMAIL_NOT_VERIFIED', EMAIL_NOT_VERIFIED_MESSAGE);
  }

  const session = await withTx(deps.pool, async (client): Promise<NewSession | Date> => {
    // A concurrent failure may have locked the account while bcrypt ran: the lock wins.
    if (!(await recordSuccessfulLogin(client, user.id, now))) {
      return (await activeLockUntil(client, user.id, now)) ?? now;
    }
    return createSession(client, user.id, now, userAgent);
  });
  if (session instanceof Date) throw accountLocked(session, now);
  return tokenResponse(deps, user.id, session);
}

/**
 * Login with a correct password on an unverified account re-sends the verify_email code. Inside
 * the 60 s cooldown nothing is sent: D3 already shows the resend countdown, and the client still
 * needs EMAIL_NOT_VERIFIED (not RATE_LIMITED) to navigate there.
 */
async function sendVerificationForLogin(deps: ServiceDeps, email: string): Promise<void> {
  let issued: IssuedCode | undefined;
  try {
    issued = await withTx(deps.pool, async (client) => {
      const locked = await findUserByEmailForUpdate(client, email);
      if (locked === undefined || locked.verified) return undefined;
      return issueCode(client, deps, locked, 'verify_email');
    });
  } catch (err) {
    if (!(isAppError(err) && err.code === 'RATE_LIMITED')) throw err;
  }
  if (issued !== undefined) deliverCode(deps, issued);
}

/** POST /auth/logout (Schema §5.2): revoke the session that made the request. */
export async function logout(deps: ServiceDeps, sessionId: string): Promise<void> {
  await revokeSession(deps.pool, sessionId, deps.clock.now());
}

/**
 * POST /auth/password-reset/request (Schema §5.3). Issues and emails a reset_password code only
 * when a *verified* account has this email; always 202 `{}` otherwise (TRD §12.14). The 60 s
 * per-(user, purpose) cooldown answers RATE_LIMITED, as for register and resend.
 */
export async function requestPasswordReset(
  deps: ServiceDeps,
  body: PasswordResetRequestBody,
): Promise<void> {
  const issued = await withTx(deps.pool, async (client): Promise<IssuedCode | undefined> => {
    const user = await findUserByEmailForUpdate(client, body.email);
    if (user === undefined || !user.verified) return undefined;
    return issueCode(client, deps, user, 'reset_password');
  });
  if (issued !== undefined) deliverCode(deps, issued);
}

/**
 * POST /auth/password-reset/confirm (Schema §5.3). A valid reset_password code replaces the
 * account password hash, clears the login lockout, and revokes **all** sessions → 204.
 * Vault data is untouched: it is encrypted under the Master Password, not this password.
 * Code failures follow `checkCode` (attempts committed before the error is thrown).
 */
export async function confirmPasswordReset(
  deps: ServiceDeps,
  body: PasswordResetConfirmBody,
): Promise<void> {
  // Hashed before the transaction so the code row isn't locked for the bcrypt time.
  const passwordHash = await hashPassword(body.newPassword);

  const outcome = await withTx(deps.pool, async (client): Promise<CodeCheck> => {
    const user = await findUserByEmailForUpdate(client, body.email);
    if (user === undefined || !user.verified) {
      return { ok: false, error: new AppError('CODE_EXPIRED', CODE_EXPIRED_MESSAGE) };
    }
    const check = await checkCode(client, deps, user.id, 'reset_password', body.code);
    if (!check.ok) return check;

    await resetPasswordAndLockout(client, user.id, passwordHash);
    // SECURITY: TRD §8.4 — a password reset signs out every device.
    await revokeAllSessions(client, user.id, deps.clock.now());
    return check;
  });
  if (!outcome.ok) throw outcome.error; // after COMMIT: the attempt counter persists
}
