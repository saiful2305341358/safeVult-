/**
 * Auth-table queries (Schema §1: users, email_codes, sessions are touched only by the auth and
 * account modules and requireAuth). Parameterized SQL only (TRD §12.10).
 */
import type { PoolClient } from '../../db/pool.js';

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
