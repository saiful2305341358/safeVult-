// Plan step 1.13: DELETE /me (Schema §5.7, TRD §8.2).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { withUserTx } from '../src/db/tx.js';
import { hashPassword } from '../src/lib/passwords.js';
import { createAccountRouter } from '../src/modules/account/routes.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import {
  createTestApp,
  insertSession,
  insertUser,
  insertVaultItem,
  insertVaultKeys,
  resetDb,
  type SessionFixture,
} from './helpers.js';

const NOW = new Date('2026-07-01T09:00:00.000Z');
const PASSWORD = 'correct horse battery';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

/** Row counts per table for one user; vault tables read under that user's RLS scope. */
interface Footprint {
  users: number;
  email_codes: number;
  sessions: number;
  recovery_grants: number;
  vault_keys: number;
  vault_items: number;
}

describe('DELETE /me', () => {
  const t = createTestApp({
    now: NOW,
    routers: (deps) => [createAuthRouter(deps), createAccountRouter(deps)],
  });
  let passwordHash = '';

  const del = (token: string, body: unknown): request.Test =>
    request(t.app)
      .delete('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);

  /** A verified user (password PASSWORD) with a session, a code, a grant, and a 2-item vault. */
  async function seedUser(email: string): Promise<{ id: string; session: SessionFixture }> {
    const id = await insertUser(t.pool, email, { createdAt: NOW });
    await t.pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, passwordHash]);
    const session = await insertSession(t.pool, id, NOW);
    await insertSession(t.pool, id, NOW); // a second device
    await t.pool.query(
      `INSERT INTO email_codes (user_id, purpose, code_hmac, expires_at)
       VALUES ($1, 'recover_vault', $2, $3)`,
      [id, 'a'.repeat(64), new Date(NOW.getTime() + 600_000)],
    );
    await t.pool.query(
      `INSERT INTO recovery_grants (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [id, Buffer.alloc(32, email.length), new Date(NOW.getTime() + 600_000)],
    );
    await insertVaultKeys(t.pool, id);
    await insertVaultItem(t.pool, id);
    await insertVaultItem(t.pool, id);
    return { id, session };
  }

  async function footprint(userId: string): Promise<Footprint> {
    return withUserTx(t.pool, userId, async (c) => {
      const { rows } = await c.query<Footprint>(
        `SELECT
           (SELECT count(*) FROM users           WHERE id = $1)::int      AS users,
           (SELECT count(*) FROM email_codes     WHERE user_id = $1)::int AS email_codes,
           (SELECT count(*) FROM sessions        WHERE user_id = $1)::int AS sessions,
           (SELECT count(*) FROM recovery_grants WHERE user_id = $1)::int AS recovery_grants,
           (SELECT count(*) FROM vault_keys      WHERE user_id = $1)::int AS vault_keys,
           (SELECT count(*) FROM vault_items     WHERE user_id = $1)::int AS vault_items`,
        [userId],
      );
      const row = rows[0];
      if (row === undefined) throw new Error('no footprint');
      return row;
    });
  }

  const FULL: Footprint = {
    users: 1,
    email_codes: 1,
    sessions: 2,
    recovery_grants: 1,
    vault_keys: 1,
    vault_items: 2,
  };
  const GONE: Footprint = {
    users: 0,
    email_codes: 0,
    sessions: 0,
    recovery_grants: 0,
    vault_keys: 0,
    vault_items: 0,
  };

  beforeAll(async () => {
    passwordHash = await hashPassword(PASSWORD);
  });

  beforeEach(async () => {
    await resetDb();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  it('correct password → 204; user, codes, sessions, grants and vault rows are gone', async () => {
    const { id, session } = await seedUser('nadia@example.com');
    expect(await footprint(id)).toEqual(FULL);

    const res = await del(session.token, { password: PASSWORD }).expect(204);
    expect(res.text).toBe('');
    expect(await footprint(id)).toEqual(GONE);

    // The token died with the account.
    await request(t.app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${session.token}`)
      .expect(401);
  });

  it('other users are untouched', async () => {
    const nadia = await seedUser('nadia@example.com');
    const rafi = await seedUser('rafi@example.com');
    await del(nadia.session.token, { password: PASSWORD }).expect(204);

    expect(await footprint(nadia.id)).toEqual(GONE);
    expect(await footprint(rafi.id)).toEqual(FULL);
    await request(t.app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${rafi.session.token}`)
      .expect(200);
  });

  it('wrong password → 401 INVALID_CREDENTIALS; nothing deleted, session still valid', async () => {
    const { id, session } = await seedUser('nadia@example.com');
    const res = await del(session.token, { password: 'wrong horse battery' }).expect(401);
    expect(res.body).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
    });
    expect(await footprint(id)).toEqual(FULL);
    // Not a login failure: the lockout counter is unchanged.
    const { rows } = await t.pool.query<{ failed_login_count: number }>(
      'SELECT failed_login_count FROM users WHERE id = $1',
      [id],
    );
    expect(rows[0]?.failed_login_count).toBe(0);
  });

  it('without a valid session → 401 UNAUTHORIZED, nothing deleted', async () => {
    const { id } = await seedUser('nadia@example.com');
    const res = await request(t.app).delete('/api/v1/me').send({ password: PASSWORD }).expect(401);
    expect((res.body as ErrorBody).error.code).toBe('UNAUTHORIZED');
    expect(await footprint(id)).toEqual(FULL);
  });

  it.each([
    ['missing password', {}],
    ['short password', { password: 'short' }],
    ['unknown key', { password: PASSWORD, confirm: 'DELETE' }],
  ])('validation: %s → 400 VALIDATION_ERROR, nothing deleted', async (_label, body) => {
    const { id, session } = await seedUser('nadia@example.com');
    const res = await del(session.token, body).expect(400);
    expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    expect(await footprint(id)).toEqual(FULL);
  });

  it('never logs the password or the email address', async () => {
    const { session } = await seedUser('nadia@example.com');
    await del(session.token, { password: 'wrong horse battery' }).expect(401);
    await del(session.token, { password: PASSWORD }).expect(204);
    const logs = t.rawLogs();
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain('wrong horse battery');
    expect(logs).not.toContain('nadia@example.com');
  });
});
