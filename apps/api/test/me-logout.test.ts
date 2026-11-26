// Plan step 1.11: POST /auth/logout + GET /me (Schema §5.2, TRD §8.1–8.2).
import { randomBytes } from 'node:crypto';
import { userDtoSchema } from '@securevault/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { withUserTx } from '../src/db/tx.js';
import { createAccountRouter } from '../src/modules/account/routes.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import { createTestApp, insertSession, insertUser, resetDb } from './helpers.js';

const NOW = new Date('2026-07-01T09:00:00.000Z');
const MINUTE = 60_000;

describe('logout and /me', () => {
  const t = createTestApp({
    now: NOW,
    routers: (deps) => [createAuthRouter(deps), createAccountRouter(deps)],
  });

  const me = (token?: string): request.Test => {
    const req = request(t.app).get('/api/v1/me');
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };
  const logout = (token?: string): request.Test => {
    const req = request(t.app).post('/api/v1/auth/logout');
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };

  async function sessionRow(id: string): Promise<{ last_used_at: Date; revoked_at: Date | null }> {
    const { rows } = await t.pool.query<{ last_used_at: Date; revoked_at: Date | null }>(
      'SELECT last_used_at, revoked_at FROM sessions WHERE id = $1',
      [id],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('missing session');
    return row;
  }

  /** A vault_keys row (random ciphertext), inserted under the owner's RLS scope. */
  async function insertVaultKeys(userId: string): Promise<void> {
    await withUserTx(t.pool, userId, async (c) => {
      await c.query(
        `INSERT INTO vault_keys
           (user_id, kdf_algorithm, kdf_params, kdf_salt, wrapped_dek_iv, wrapped_dek_ct,
            recovery_salt, recovery_wrapped_dek_iv, recovery_wrapped_dek_ct)
         VALUES ($1, 'argon2id', '{"memoryKiB": 65536, "iterations": 3, "parallelism": 1}',
                 $2, $3, $4, $5, $6, $7)`,
        [
          userId,
          randomBytes(16),
          randomBytes(12),
          randomBytes(48),
          randomBytes(16),
          randomBytes(12),
          randomBytes(48),
        ],
      );
    });
  }

  beforeEach(async () => {
    await resetDb();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('GET /me', () => {
    it('returns the UserDTO with hasVault:false when there is no vault_keys row', async () => {
      const id = await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      const { token } = await insertSession(t.pool, id, NOW);
      const res = await me(token).expect(200);
      expect(userDtoSchema.parse(res.body)).toEqual({
        id,
        email: 'nadia@example.com',
        hasVault: false,
        createdAt: NOW.toISOString(),
      });
    });

    it('hasVault:true once the user has a vault_keys row', async () => {
      const id = await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      const { token } = await insertSession(t.pool, id, NOW);
      await insertVaultKeys(id);
      const res = await me(token).expect(200);
      expect((res.body as { hasVault: boolean }).hasVault).toBe(true);
    });

    it("hasVault reflects only the caller's own vault (RLS)", async () => {
      const a = await insertUser(t.pool, 'a@example.com', { createdAt: NOW });
      const b = await insertUser(t.pool, 'b@example.com', { createdAt: NOW });
      await insertVaultKeys(b);
      const { token } = await insertSession(t.pool, a, NOW);
      const res = await me(token).expect(200);
      expect(res.body).toMatchObject({ id: a, email: 'a@example.com', hasVault: false });
    });

    it('without a token or with an unknown token → 401 UNAUTHORIZED', async () => {
      await me().expect(401);
      const res = await me(randomBytes(32).toString('base64url')).expect(401);
      expect((res.body as { error: { code: string } }).error.code).toBe('UNAUTHORIZED');
    });

    it('updates last_used_at at most every 10 minutes', async () => {
      const id = await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      const { token, sessionId } = await insertSession(t.pool, id, NOW);

      t.clock.advance(9 * MINUTE);
      await me(token).expect(200);
      expect((await sessionRow(sessionId)).last_used_at).toEqual(NOW); // too soon: unchanged

      t.clock.advance(2 * MINUTE); // 11 min since last use
      const touchedAt = t.clock.now();
      await me(token).expect(200);
      expect((await sessionRow(sessionId)).last_used_at).toEqual(touchedAt);

      t.clock.advance(5 * MINUTE);
      await me(token).expect(200);
      expect((await sessionRow(sessionId)).last_used_at).toEqual(touchedAt);
    });
  });

  describe('POST /auth/logout', () => {
    it('revokes the session → 204; the token then gets 401', async () => {
      const id = await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      const { token, sessionId } = await insertSession(t.pool, id, NOW);
      await me(token).expect(200);

      t.clock.advance(MINUTE);
      const res = await logout(token).expect(204);
      expect(res.text).toBe('');
      expect((await sessionRow(sessionId)).revoked_at).toEqual(t.clock.now());

      await me(token).expect(401);
      await logout(token).expect(401);
    });

    it("revokes only the caller's session; other sessions keep working", async () => {
      const id = await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      const laptop = await insertSession(t.pool, id, NOW);
      const desktop = await insertSession(t.pool, id, NOW);
      await logout(laptop.token).expect(204);
      await me(laptop.token).expect(401);
      await me(desktop.token).expect(200);
      expect((await sessionRow(desktop.sessionId)).revoked_at).toBeNull();
    });

    it('without a token → 401', async () => {
      await logout().expect(401);
    });
  });
});
