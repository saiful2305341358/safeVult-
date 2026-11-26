/**
 * Session creation (Schema §5.2 `createSession`, TRD §8.4). The plaintext token is returned to
 * the caller once and never stored: the database keeps only SHA-256(token).
 */
import { AUTH } from '@securevault/shared';
import type { PoolClient } from '../../db/pool.js';
import { generateToken, hashToken } from '../../lib/tokens.js';

/** Matches the sessions_user_agent_len CHECK. */
const USER_AGENT_MAX = 512;

export interface NewSession {
  token: string;
  expiresAt: Date;
}

/** Insert a 30-day session for `userId` inside the caller's transaction. */
export async function createSession(
  client: PoolClient,
  userId: string,
  now: Date,
  userAgent: string | undefined,
): Promise<NewSession> {
  // SECURITY: TRD §8.4 — the token leaves only in the response body; only its hash is stored.
  const token = generateToken();
  const expiresAt = new Date(now.getTime() + AUTH.sessionLifetimeMs);
  await client.query(
    `INSERT INTO sessions (user_id, token_hash, user_agent, created_at, last_used_at, expires_at)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    [userId, hashToken(token), userAgent?.slice(0, USER_AGENT_MAX) ?? null, now, expiresAt],
  );
  return { token, expiresAt };
}
