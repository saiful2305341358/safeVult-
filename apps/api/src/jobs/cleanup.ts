/**
 * Housekeeping job (Schema §6). Runs in-process at startup and every 60 minutes and deletes:
 *   - email codes that expired more than 1 day ago
 *   - sessions that have expired, or were revoked more than 1 day ago
 *   - recovery grants that expired more than 1 day ago
 *   - users who never verified their email within 7 days (cascades to their codes and sessions)
 * The cut-offs use the injected clock (not SQL `now()`) so tests can pin time.
 */
import type { Pool } from '../db/pool.js';
import { withTx } from '../db/tx.js';
import type { Clock } from '../lib/time.js';
import type { Logger } from '../logger.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const CLEANUP_INTERVAL_MS = HOUR_MS;
/** Grace period before expired / revoked rows are deleted. */
export const EXPIRED_ROW_GRACE_MS = DAY_MS;
/** How long an unverified account may wait for email verification. */
export const UNVERIFIED_USER_MAX_AGE_MS = 7 * DAY_MS;

export interface CleanupResult {
  emailCodes: number;
  sessions: number;
  recoveryGrants: number;
  unverifiedUsers: number;
}

/** Run one cleanup pass in a single transaction; returns the rows deleted per table. */
export async function runCleanup(pool: Pool, now: Date): Promise<CleanupResult> {
  const graceCutoff = new Date(now.getTime() - EXPIRED_ROW_GRACE_MS);
  const unverifiedCutoff = new Date(now.getTime() - UNVERIFIED_USER_MAX_AGE_MS);

  return withTx(pool, async (client) => {
    // SECURITY: TRD §12.10 — parameterized SQL only.
    const emailCodes = await client.query('DELETE FROM email_codes WHERE expires_at < $1', [
      graceCutoff,
    ]);
    const sessions = await client.query(
      'DELETE FROM sessions WHERE expires_at < $1 OR revoked_at < $2',
      [now, graceCutoff],
    );
    const recoveryGrants = await client.query('DELETE FROM recovery_grants WHERE expires_at < $1', [
      graceCutoff,
    ]);
    // Auth tables have no RLS; ON DELETE CASCADE removes the user's remaining rows.
    const unverifiedUsers = await client.query(
      'DELETE FROM users WHERE email_verified_at IS NULL AND created_at < $1',
      [unverifiedCutoff],
    );
    return {
      emailCodes: emailCodes.rowCount ?? 0,
      sessions: sessions.rowCount ?? 0,
      recoveryGrants: recoveryGrants.rowCount ?? 0,
      unverifiedUsers: unverifiedUsers.rowCount ?? 0,
    };
  });
}

export interface CleanupJobDeps {
  pool: Pool;
  clock: Clock;
  logger: Logger;
}

export interface CleanupJob {
  /** Stop the timer and wait for a pass that is still running. */
  stop(): Promise<void>;
}

/**
 * Start the job: one pass now, then one every `intervalMs`. A failed pass is logged (error name
 * and message only) and retried on the next tick; passes never overlap. The timer is unref'd so
 * it never keeps the process alive on its own.
 */
export function startCleanupJob(
  { pool, clock, logger }: CleanupJobDeps,
  intervalMs: number = CLEANUP_INTERVAL_MS,
): CleanupJob {
  let running: Promise<void> | undefined;

  const tick = (): void => {
    if (running !== undefined) return; // the previous pass is still going
    running = runCleanup(pool, clock.now())
      .then(
        (deleted) => {
          logger.info({ deleted }, 'cleanup job finished');
        },
        (err: unknown) => {
          const { name, message } =
            err instanceof Error ? err : { name: 'UnknownError', message: String(err) };
          logger.error({ err: { name, message } }, 'cleanup job failed');
        },
      )
      .finally(() => {
        running = undefined;
      });
  };

  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();

  return {
    stop: async () => {
      clearInterval(timer);
      await running;
    },
  };
}
