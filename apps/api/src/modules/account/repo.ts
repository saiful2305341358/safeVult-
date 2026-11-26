/**
 * Account queries (`/me`). With `modules/auth`, the only module that touches auth tables
 * (TRD §12.9). Parameterized SQL only (TRD §12.10).
 */
import type { UserDTO } from '@securevault/shared';
import type { PoolClient } from '../../db/pool.js';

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
