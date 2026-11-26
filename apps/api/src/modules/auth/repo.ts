/**
 * Auth-table queries (Schema §1: users, email_codes, sessions are touched only by the auth and
 * account modules and requireAuth). Parameterized SQL only (TRD §12.10).
 */
import type { UserDTO } from '@securevault/shared';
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

/**
 * `UserDTO` (TRD §8.1). Must run inside `withUserTx(userId)`: `hasVault` reads `vault_keys`,
 * which RLS hides unless `app.user_id` is set (TRD §12.9).
 */
export async function loadUserDto(client: PoolClient, userId: string): Promise<UserDTO> {
  const { rows } = await client.query<{
    id: string;
    email: string;
    created_at: Date;
    has_vault: boolean;
  }>(
    `SELECT u.id, u.email, u.created_at,
            EXISTS (SELECT 1 FROM vault_keys k WHERE k.user_id = u.id) AS has_vault
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('user not found');
  return {
    id: row.id,
    email: row.email,
    hasVault: row.has_vault,
    createdAt: row.created_at.toISOString(),
  };
}
