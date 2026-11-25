/**
 * Bearer-token authentication (Schema §5.2, TRD §8.4). Looks up SHA-256(token) in `sessions`
 * (not revoked, not expired, user verified) and attaches `{ userId, sessionId }` to the request.
 * Every failure is the same 401 so callers learn nothing about why.
 */
import { AppError, AUTH } from '@securevault/shared';
import type { Request, RequestHandler } from 'express';
import type { Pool } from '../db/pool.js';
import type { Clock } from '../lib/time.js';
import { hashToken, isTokenFormat } from '../lib/tokens.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
}

export interface RequireAuthDeps {
  pool: Pool;
  clock: Clock;
}

export const UNAUTHORIZED_MESSAGE = 'Authentication required.';

const contexts = new WeakMap<Request, AuthContext>();

/** The authenticated user for a request behind `requireAuth`. */
export function getAuth(req: Request): AuthContext {
  const auth = contexts.get(req);
  // Reaching this means a route forgot `requireAuth`: a server bug, not a client error.
  if (auth === undefined) throw new Error('getAuth() called on a route without requireAuth');
  return auth;
}

/** `Authorization: Bearer <43-char base64url>` → token; anything else → undefined. */
export function bearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  // RFC 6750: the scheme name is case-insensitive; exactly one space before the token.
  const match = /^Bearer ([^\s]+)$/i.exec(header);
  const token = match?.[1];
  return token !== undefined && isTokenFormat(token) ? token : undefined;
}

function unauthorized(): AppError {
  return new AppError('UNAUTHORIZED', UNAUTHORIZED_MESSAGE);
}

interface SessionRow {
  session_id: string;
  user_id: string;
  last_used_at: Date;
}

export function requireAuth({ pool, clock }: RequireAuthDeps): RequestHandler {
  return (req, res, next) => {
    const token = bearerToken(req.get('authorization'));
    if (token === undefined) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      next(unauthorized());
      return;
    }
    const now = clock.now();
    const run = async (): Promise<void> => {
      // SECURITY: TRD §12.10 — parameterized; only the token hash ever reaches the database.
      const { rows } = await pool.query<SessionRow>(
        `SELECT s.id AS session_id, s.user_id, s.last_used_at
           FROM sessions s
           JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1
            AND s.revoked_at IS NULL
            AND s.expires_at > $2
            AND u.email_verified_at IS NOT NULL`,
        [hashToken(token), now],
      );
      const row = rows[0];
      if (row === undefined) {
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
        throw unauthorized();
      }
      // Touch at most every 10 minutes to avoid a write on every request.
      const staleBefore = new Date(now.getTime() - AUTH.sessionTouchIntervalMs);
      if (row.last_used_at < staleBefore) {
        await pool.query(
          'UPDATE sessions SET last_used_at = $2 WHERE id = $1 AND last_used_at < $3',
          [row.session_id, now, staleBefore],
        );
      }
      contexts.set(req, { userId: row.user_id, sessionId: row.session_id });
    };
    run().then(() => {
      next();
    }, next);
  };
}
