// Plan step 1.2: transaction helpers (Schema §4.1, TRD §12.9) and the DB test harness.
import { AppError } from '@securevault/shared';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Pool, PoolClient } from '../src/db/pool.js';
import { withTx, withUserTx } from '../src/db/tx.js';
import type { Clock } from '../src/lib/time.js';
import { createTestApp, fixedClock, memoryMailer, resetDb, testPool } from './helpers.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
/** Satisfies the users_password_hash_fmt CHECK (bcrypt cost 12 shape). */
const FAKE_HASH = `$2b$12$${'a'.repeat(53)}`;

interface SessionInfo {
  pid: number;
  setting: string | null;
  current: string | null;
}

/** Backend pid, raw `app.user_id`, and what the RLS function sees. */
async function sessionInfo(client: Pool | PoolClient): Promise<SessionInfo> {
  const { rows } = await client.query<SessionInfo>(
    `SELECT pg_backend_pid() AS pid,
            current_setting('app.user_id', true) AS setting,
            app_current_user_id()::text AS current`,
  );
  const row = rows[0];
  if (!row) throw new Error('no row');
  return row;
}

async function countUsers(pool: Pool, email: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM users WHERE email = $1',
    [email],
  );
  return rows[0]?.n ?? -1;
}

describe('withUserTx', () => {
  // One client only: every call below reuses the same backend connection.
  const pool = testPool({ max: 1 });

  afterAll(async () => {
    await pool.end();
  });

  it('sets app.user_id only inside the transaction (empty after COMMIT on the same client)', async () => {
    const inside = await withUserTx(pool, USER_A, (client) => sessionInfo(client));
    expect(inside.setting).toBe(USER_A);
    expect(inside.current).toBe(USER_A);

    const after = await sessionInfo(pool);
    expect(after.pid).toBe(inside.pid); // same pooled connection
    expect(after.setting ?? '').toBe('');
    expect(after.current).toBeNull();
  });

  it('does not leak one user id into the next user transaction on the same client', async () => {
    const a = await withUserTx(pool, USER_A, (client) => sessionInfo(client));
    const b = await withUserTx(pool, USER_B, (client) => sessionInfo(client));
    expect(b.pid).toBe(a.pid);
    expect(b.current).toBe(USER_B);
  });

  it('clears app.user_id after ROLLBACK and rethrows the original error', async () => {
    let pidInside = -1;
    const boom = new Error('boom');
    await expect(
      withUserTx(pool, USER_A, async (client) => {
        pidInside = (await sessionInfo(client)).pid;
        throw boom;
      }),
    ).rejects.toBe(boom);

    const after = await sessionInfo(pool);
    expect(after.pid).toBe(pidInside);
    expect(after.setting ?? '').toBe('');
    expect(pool.totalCount).toBe(1);
    expect(pool.idleCount).toBe(1); // released back to the pool
  });

  it.each(['', 'not-a-uuid', `${USER_A}'; RESET ALL; --`])(
    'rejects a malformed user id %j before using a connection',
    async (bad) => {
      const fresh = testPool({ max: 1 });
      try {
        await expect(withUserTx(fresh, bad, () => Promise.resolve(1))).rejects.toBeInstanceOf(
          AppError,
        );
        expect(fresh.totalCount).toBe(0);
      } finally {
        await fresh.end();
      }
    },
  );

  it('keeps concurrent transactions on different clients isolated', async () => {
    const wide = testPool({ max: 2 });
    try {
      const [a, b] = await Promise.all([
        withUserTx(wide, USER_A, async (c) => {
          await c.query('SELECT pg_sleep(0.05)');
          return sessionInfo(c);
        }),
        withUserTx(wide, USER_B, async (c) => {
          await c.query('SELECT pg_sleep(0.05)');
          return sessionInfo(c);
        }),
      ]);
      expect(a.pid).not.toBe(b.pid);
      expect(a.current).toBe(USER_A);
      expect(b.current).toBe(USER_B);
    } finally {
      await wide.end();
    }
  });
});

describe('withTx', () => {
  const pool = testPool({ max: 1 });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('commits when the callback resolves', async () => {
    const email = 'commit@example.test';
    const result = await withTx(pool, async (client) => {
      await client.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [
        email,
        FAKE_HASH,
      ]);
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(await countUsers(pool, email)).toBe(1);
  });

  it('rolls back every statement when the callback throws', async () => {
    const email = 'rollback@example.test';
    await expect(
      withTx(pool, async (client) => {
        await client.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [
          email,
          FAKE_HASH,
        ]);
        throw new Error('fail after insert');
      }),
    ).rejects.toThrow('fail after insert');
    expect(await countUsers(pool, email)).toBe(0);
  });

  it('rolls back when a statement fails (constraint violation)', async () => {
    await expect(
      withTx(pool, async (client) => {
        await client.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [
          'ok@example.test',
          FAKE_HASH,
        ]);
        // Violates users_password_hash_fmt.
        await client.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [
          'bad@example.test',
          'plaintext',
        ]);
      }),
    ).rejects.toThrow(/users_password_hash_fmt/);
    expect(await countUsers(pool, 'ok@example.test')).toBe(0);
    expect(pool.idleCount).toBe(1);
  });

  it('discards a connection that died mid-transaction instead of reusing it', async () => {
    const fresh = testPool({ max: 1 });
    try {
      const { pid } = await sessionInfo(fresh);
      await expect(
        withTx(fresh, async (client) => {
          // Kill our own backend: COMMIT/ROLLBACK can no longer run on this client.
          await client.query('SELECT pg_terminate_backend(pg_backend_pid())');
        }),
      ).rejects.toThrow();
      const next = await sessionInfo(fresh);
      expect(next.pid).not.toBe(pid);
    } finally {
      await fresh.end();
    }
  });
});

describe('test harness', () => {
  it('resetDb empties application tables', async () => {
    const pool = testPool({ max: 1 });
    try {
      await pool.query('INSERT INTO users (email, password_hash) VALUES ($1, $2)', [
        'reset@example.test',
        FAKE_HASH,
      ]);
      await resetDb();
      const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
      expect(rows[0]?.n).toBe(0);
    } finally {
      await pool.end();
    }
  });

  it('fixedClock starts where told and only moves when advanced or set', () => {
    const clock = fixedClock('2026-03-01T10:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2026-03-01T10:00:00.000Z');
    clock.advance(11 * 60_000);
    expect(clock.now().toISOString()).toBe('2026-03-01T10:11:00.000Z');
    clock.set('2027-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(() => fixedClock('not a date')).toThrow();
  });

  it('memoryMailer records messages per recipient', async () => {
    const mailer = memoryMailer();
    await mailer.send({ to: 'a@example.test', subject: 's1', text: 't', html: '<p>t</p>' });
    await mailer.send({ to: 'b@example.test', subject: 's2', text: 't', html: '<p>t</p>' });
    expect(mailer.outbox).toHaveLength(2);
    expect(mailer.to('a@example.test').map((m) => m.subject)).toEqual(['s1']);
    mailer.clear();
    expect(mailer.outbox).toHaveLength(0);
  });

  describe('createTestApp', () => {
    const t = createTestApp({
      now: '2026-05-05T12:00:00.000Z',
      // Probe router: proves deps reach feature routers and the pool is the app role.
      routers: ({ clock, pool }) => [probeRouter(clock, pool)],
    });

    afterEach(() => {
      t.mailer.clear();
    });

    afterAll(async () => {
      await t.close();
    });

    it('serves the API with injected deps (fixed clock, app-role pool)', async () => {
      const res = await request(t.app).get('/api/v1/__probe').expect(200);
      expect(res.body).toEqual({ now: '2026-05-05T12:00:00.000Z', role: 'securevault_app' });
      expect(t.config.NODE_ENV).toBe('test');
      expect(t.logs().length).toBeGreaterThan(0);
    });
  });
});

function probeRouter(clock: Clock, pool: Pool): express.Router {
  const router = express.Router();
  router.get('/__probe', async (_req, res) => {
    const { rows } = await pool.query<{ role: string }>('SELECT current_user AS role');
    res.json({ now: clock.now().toISOString(), role: rows[0]?.role });
  });
  return router;
}
