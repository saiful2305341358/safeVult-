/**
 * Auth-table queries (Schema §1: users, email_codes, sessions are touched only by the auth and
 * account modules and requireAuth). Parameterized SQL only (TRD §12.10).
 */
import type { Pool, PoolClient } from '../../db/pool.js';

export interface UserRow {
  id: string;
  email: string;
  verified: boolean;
}

/** Find a user by normalized email and lock the row for this transaction. */
export async function findUserByEmailForUpdate(
  client: PoolClient,
  email: string,
): Promise<UserRow | undefined> {
  const { rows } = await client.query<UserRow>(
    `SELECT id, email, email_verified_at IS NOT NULL AS verified
       FROM users WHERE email = $1 FOR UPDATE`,
    [email],
  );
  return rows[0];
}

/**
 * Insert an unverified user. Returns undefined if the email already exists (a concurrent
 * registration won the race); the caller then treats it as an existing user.
 */
export async function insertUnverifiedUser(
  client: PoolClient,
  email: string,
  passwordHash: string,
  now: Date,
): Promise<UserRow | undefined> {
  const { rows } = await client.query<UserRow>(
    `INSERT INTO users (email, password_hash, created_at, updated_at)
     VALUES ($1, $2, $3, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email, false AS verified`,
    [email, passwordHash, now],
  );
  return rows[0];
}

export async function updatePasswordHash(
  client: PoolClient,
  userId: string,
  passwordHash: string,
): Promise<void> {
  await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
}

/** Mark the user's email verified (idempotent: keeps the first verification time). */
export async function markEmailVerified(
  client: PoolClient,
  userId: string,
  now: Date,
): Promise<void> {
  await client.query(
    'UPDATE users SET email_verified_at = COALESCE(email_verified_at, $2) WHERE id = $1',
    [userId, now],
  );
}

export interface LoginUserRow {
  id: string;
  email: string;
  password_hash: string;
  verified: boolean;
  locked_until: Date | null;
}

/** Credentials and lock state for login (no row lock: bcrypt must not run inside a transaction). */
export async function findUserForLogin(
  client: Pool | PoolClient,
  email: string,
): Promise<LoginUserRow | undefined> {
  const { rows } = await client.query<LoginUserRow>(
    `SELECT id, email, password_hash, email_verified_at IS NOT NULL AS verified, locked_until
       FROM users WHERE email = $1`,
    [email],
  );
  return rows[0];
}

/**
 * Count a failed login atomically (Schema §5.2). The threshold-th failure sets
 * `locked_until = now + lockMs` and resets the counter. A row that is already locked is left
 * alone. Returns the new `locked_until` when this failure locked the account.
 */
export async function recordFailedLogin(
  client: Pool | PoolClient,
  userId: string,
  now: Date,
  threshold: number,
  lockMs: number,
): Promise<Date | undefined> {
  const { rows } = await client.query<{ locked_until: Date | null }>(
    `UPDATE users SET
        failed_login_count = CASE WHEN failed_login_count + 1 >= $3 THEN 0
                                  ELSE failed_login_count + 1 END,
        locked_until       = CASE WHEN failed_login_count + 1 >= $3 THEN $4::timestamptz
                                  ELSE locked_until END
      WHERE id = $1 AND (locked_until IS NULL OR locked_until <= $2)
      RETURNING locked_until`,
    [userId, now, threshold, new Date(now.getTime() + lockMs)],
  );
  const lockedUntil = rows[0]?.locked_until ?? null;
  return lockedUntil !== null && lockedUntil > now ? lockedUntil : undefined;
}

/**
 * Clear the failure counter and lock after a correct password. Returns false (nothing changed)
 * when a concurrent failure locked the account in the meantime: the lock wins.
 */
export async function recordSuccessfulLogin(
  client: Pool | PoolClient,
  userId: string,
  now: Date,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE users SET failed_login_count = 0, locked_until = NULL
      WHERE id = $1 AND (locked_until IS NULL OR locked_until <= $2)`,
    [userId, now],
  );
  return rowCount === 1;
}

/** Current `locked_until` if still in the future. */
export async function activeLockUntil(
  client: Pool | PoolClient,
  userId: string,
  now: Date,
): Promise<Date | undefined> {
  const { rows } = await client.query<{ locked_until: Date | null }>(
    'SELECT locked_until FROM users WHERE id = $1',
    [userId],
  );
  const lockedUntil = rows[0]?.locked_until ?? null;
  return lockedUntil !== null && lockedUntil > now ? lockedUntil : undefined;
}

/** Revoke one session (logout). Already-revoked sessions keep their original revocation time. */
export async function revokeSession(
  client: Pool | PoolClient,
  sessionId: string,
  now: Date,
): Promise<void> {
  await client.query('UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL', [
    sessionId,
    now,
  ]);
}

/** Password reset (Schema §5.3): new hash, and any failure count or lock is cleared. */
export async function resetPasswordAndLockout(
  client: PoolClient,
  userId: string,
  passwordHash: string,
): Promise<void> {
  await client.query(
    `UPDATE users SET password_hash = $2, failed_login_count = 0, locked_until = NULL
      WHERE id = $1`,
    [userId, passwordHash],
  );
}

/** Revoke every live session of a user (password reset; TRD §8.4). */
export async function revokeAllSessions(
  client: PoolClient,
  userId: string,
  now: Date,
): Promise<void> {
  await client.query(
    'UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL',
    [userId, now],
  );
}

/** Lock the user row by id (serializes per-user code issuing and checking). */
export async function findUserByIdForUpdate(
  client: PoolClient,
  userId: string,
): Promise<UserRow | undefined> {
  const { rows } = await client.query<UserRow>(
    `SELECT id, email, email_verified_at IS NOT NULL AS verified
       FROM users WHERE id = $1 FOR UPDATE`,
    [userId],
  );
  return rows[0];
}
