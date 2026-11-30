/**
 * Account queries (`/me`). With `modules/auth`, the only module that touches auth tables
 * (TRD §12.9). Parameterized SQL only (TRD §12.10).
 */
import type { UserDTO } from '@securevault/shared';
import type { Pool, PoolClient } from '../../db/pool.js';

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

/** The stored bcrypt hash, for re-authenticating a destructive action. */
export async function findPasswordHash(
  client: Pool | PoolClient,
  userId: string,
): Promise<string | undefined> {
  const { rows } = await client.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1',
    [userId],
  );
  return rows[0]?.password_hash;
}

/**
 * Delete the user (Schema §5.7). Every other table references users ON DELETE CASCADE, so
 * email codes, sessions, recovery grants, vault keys and vault items go in the same statement.
 * Returns false if the user was already gone.
 */
export async function deleteUser(client: PoolClient, userId: string): Promise<boolean> {
  const { rowCount } = await client.query('DELETE FROM users WHERE id = $1', [userId]);
  return rowCount === 1;
}
