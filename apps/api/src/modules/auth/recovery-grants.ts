/**
 * Vault recovery grants (Schema §5.5, TRD §8.4): 32 random bytes as base64url, stored only as
 * SHA-256, valid 10 minutes, single use. Lives in the auth module because `recovery_grants` is
 * an auth table (TRD §12.9); the vault-keys module calls these helpers.
 */
import { AUTH } from '@securevault/shared';
import type { PoolClient } from '../../db/pool.js';
import { generateToken, hashToken } from '../../lib/tokens.js';

/** Create a grant for `userId`; returns the plaintext grant (sent to the client once). */
export async function createRecoveryGrant(
  client: PoolClient,
  userId: string,
  now: Date,
): Promise<string> {
  const grant = generateToken();
  await client.query(
    `INSERT INTO recovery_grants (user_id, token_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4)`,
    [userId, hashToken(grant), new Date(now.getTime() + AUTH.recoveryGrantLifetimeMs), now],
  );
  return grant;
}

/**
 * Mark the grant used if it belongs to `userId`, is unused, and has not expired. Returns false
 * otherwise (unknown, another user's, reused, or expired — all the same answer to the client).
 */
export async function consumeRecoveryGrant(
  client: PoolClient,
  userId: string,
  grant: string,
  now: Date,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE recovery_grants SET used_at = $3
      WHERE token_hash = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > $3`,
    [hashToken(grant), userId, now],
  );
  return rowCount === 1;
}
