// Plan step 1.14: housekeeping job (Schema §6).
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from '../src/db/pool.js';
import { withUserTx } from '../src/db/tx.js';
import { runCleanup, startCleanupJob } from '../src/jobs/cleanup.js';
import {
  captureLogger,
  fixedClock,
  insertSession,
  insertUser,
  insertVaultItem,
  insertVaultKeys,
  resetDb,
  testPool,
} from './helpers.js';

const NOW = new Date('2026-07-01T12:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const pool = testPool();
afterAll(() => pool.end());
beforeEach(resetDb);

async function insertCode(userId: string, expiresAt: Date, consumedAt?: Date): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO email_codes (user_id, purpose, code_hmac, expires_at, created_at, consumed_at)
     VALUES ($1, 'verify_email', $2, $3, $4, $5) RETURNING id`,
    [userId, randomBytes(32).toString('hex'), expiresAt, ago(30 * DAY), consumedAt ?? null],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('code not created');
  return id;
}

async function insertGrant(userId: string, expiresAt: Date): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO recovery_grants (user_id, token_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [userId, randomBytes(32), expiresAt, ago(30 * DAY)],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('grant not created');
  return id;
}

async function ids(
  table: 'email_codes' | 'sessions' | 'recovery_grants' | 'users',
): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`);
  return rows.map((r) => r.id);
}

const sorted = (values: string[]): string[] => [...values].sort();

describe('runCleanup', () => {
  it('deletes email codes only once they expired more than a day ago', async () => {
    const user = await insertUser(pool, 'codes@example.com', { createdAt: ago(30 * DAY) });
    await insertCode(user, ago(DAY + 1));
    await insertCode(user, ago(3 * DAY), ago(4 * DAY)); // consumed and long expired
    const keep = [
      await insertCode(user, ago(DAY)), // exactly at the cut-off
      await insertCode(user, ago(HOUR)), // expired recently
      await insertCode(user, new Date(NOW.getTime() + 10 * MIN)), // still active
      await insertCode(user, new Date(NOW.getTime() + 5 * MIN), ago(MIN)), // consumed, not expired
    ];

    const result = await runCleanup(pool, NOW);

    expect(result.emailCodes).toBe(2);
    expect(await ids('email_codes')).toEqual(sorted(keep));
  });

  it('deletes expired sessions and sessions revoked more than a day ago', async () => {
    const user = await insertUser(pool, 'sessions@example.com', { createdAt: ago(60 * DAY) });
    const at = (createdAt: Date, expiresAt: Date, revokedAt?: Date): Promise<string> =>
      insertSession(pool, user, NOW, {
        createdAt,
        expiresAt,
        ...(revokedAt && { revokedAt }),
      }).then((s) => s.sessionId);
    await at(ago(31 * DAY), ago(1)); // expired 1 ms ago
    await at(ago(5 * DAY), new Date(NOW.getTime() + DAY), ago(DAY + 1)); // revoked > 1 day ago
    const keep = [
      await at(ago(DAY), new Date(NOW.getTime() + 29 * DAY)), // live
      await at(ago(30 * DAY), NOW), // expires exactly now: not yet expired
      await at(ago(2 * DAY), new Date(NOW.getTime() + DAY), ago(HOUR)), // revoked recently
      await at(ago(2 * DAY), new Date(NOW.getTime() + DAY), ago(DAY)), // revoked exactly 1 day ago
    ];

    const result = await runCleanup(pool, NOW);

    expect(result.sessions).toBe(2);
    expect(await ids('sessions')).toEqual(sorted(keep));
  });

  it('deletes recovery grants only once they expired more than a day ago', async () => {
    const user = await insertUser(pool, 'grants@example.com', { createdAt: ago(30 * DAY) });
    await insertGrant(user, ago(2 * DAY));
    const keep = [
      await insertGrant(user, ago(DAY)),
      await insertGrant(user, ago(MIN)),
      await insertGrant(user, new Date(NOW.getTime() + 10 * MIN)),
    ];

    const result = await runCleanup(pool, NOW);

    expect(result.recoveryGrants).toBe(1);
    expect(await ids('recovery_grants')).toEqual(sorted(keep));
  });

  it('deletes unverified users older than 7 days, with their rows; keeps everyone else', async () => {
    const stale = await insertUser(pool, 'stale@example.com', {
      verified: false,
      createdAt: ago(7 * DAY + 1),
    });
    const staleCode = await insertCode(stale, new Date(NOW.getTime() + 10 * MIN));
    const staleSession = await insertSession(pool, stale, NOW);
    // Unverified users can't create a vault through the API; seed one anyway to prove the
    // cascade reaches the RLS-protected vault tables.
    await insertVaultKeys(pool, stale);
    await insertVaultItem(pool, stale);

    const keep = [
      await insertUser(pool, 'boundary@example.com', { verified: false, createdAt: ago(7 * DAY) }),
      await insertUser(pool, 'recent@example.com', { verified: false, createdAt: ago(6 * DAY) }),
      await insertUser(pool, 'old-verified@example.com', { createdAt: ago(365 * DAY) }),
    ];

    const result = await runCleanup(pool, NOW);

    expect(result.unverifiedUsers).toBe(1);
    expect(await ids('users')).toEqual(sorted(keep));
    expect(await ids('email_codes')).not.toContain(staleCode);
    expect(await ids('sessions')).not.toContain(staleSession.sessionId);
    const vaultRows = await withUserTx(pool, stale, async (c) => {
      const { rows } = await c.query<{ n: number }>(
        `SELECT (SELECT count(*) FROM vault_keys)::int + (SELECT count(*) FROM vault_items)::int AS n`,
      );
      return rows[0]?.n;
    });
    expect(vaultRows).toBe(0);
  });

  it('reports zero and changes nothing when there is nothing to clean', async () => {
    const user = await insertUser(pool, 'fresh@example.com', { createdAt: NOW });
    await insertSession(pool, user, NOW);

    expect(await runCleanup(pool, NOW)).toEqual({
      emailCodes: 0,
      sessions: 0,
      recoveryGrants: 0,
      unverifiedUsers: 0,
    });
    expect(await ids('users')).toEqual([user]);
    expect(await ids('sessions')).toHaveLength(1);
  });
});

describe('startCleanupJob', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs once at startup, then every interval, until stopped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const clock = fixedClock(NOW);
    const { logger, lines } = captureLogger();
    const finished = (): number => lines().filter((l) => l.msg === 'cleanup job finished').length;
    const user = await insertUser(pool, 'job@example.com', { createdAt: ago(60 * DAY) });

    await insertSession(pool, user, NOW, { createdAt: ago(31 * DAY), expiresAt: ago(1) });
    const job = startCleanupJob({ pool, clock, logger }, HOUR);
    await vi.waitFor(() => {
      expect(finished()).toBe(1);
    });
    expect(await ids('sessions')).toHaveLength(0);
    expect(lines().find((l) => l.msg === 'cleanup job finished')?.deleted).toMatchObject({
      sessions: 1,
    });

    // A session that expires later is removed by the next hourly pass.
    await insertSession(pool, user, NOW, {
      createdAt: ago(29 * DAY),
      expiresAt: new Date(NOW.getTime() + 30 * MIN),
    });
    clock.advance(HOUR);
    vi.advanceTimersByTime(HOUR);
    await vi.waitFor(() => {
      expect(finished()).toBe(2);
    });
    expect(await ids('sessions')).toHaveLength(0);

    await job.stop();
    vi.advanceTimersByTime(3 * HOUR);
    expect(finished()).toBe(2);
  });

  it('logs a failed pass without secrets and keeps running', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { logger, lines, raw } = captureLogger();
    let calls = 0;
    const broken = {
      connect: () => {
        calls += 1;
        return Promise.reject(new Error('connection refused'));
      },
    } as unknown as Pool;

    const job = startCleanupJob({ pool: broken, clock: fixedClock(NOW), logger }, HOUR);
    await vi.waitFor(() => {
      expect(lines().filter((l) => l.msg === 'cleanup job failed')).toHaveLength(1);
    });
    expect(lines().find((l) => l.msg === 'cleanup job failed')?.err).toMatchObject({
      name: 'Error',
      message: 'connection refused',
    });
    expect(raw()).not.toContain('devpass');

    vi.advanceTimersByTime(HOUR);
    await vi.waitFor(() => {
      expect(calls).toBe(2);
    });
    await job.stop();
  });
});
