// Plan step 1.12: account password reset (Schema §5.3, TRD §8.2, §8.4, §12.14).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { withUserTx } from '../src/db/tx.js';
import { hashPassword, verifyPassword } from '../src/lib/passwords.js';
import { createAccountRouter } from '../src/modules/account/routes.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import {
  createTestApp,
  insertSession,
  insertUser,
  insertVaultItem,
  insertVaultKeys,
  resetDb,
} from './helpers.js';

const NOW = new Date('2026-07-01T09:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const EMAIL = 'nadia@example.com';
const OLD_PASSWORD = 'old horse battery';
const NEW_PASSWORD = 'new staple battery';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

describe('account password reset', () => {
  const t = createTestApp({
    now: NOW,
    routers: (deps) => [createAuthRouter(deps), createAccountRouter(deps)],
  });
  let oldHash = '';

  const post = (path: string, body: unknown): request.Test =>
    request(t.app)
      .post(`/api/v1/auth/${path}`)
      .send(body as object);
  const requestReset = (email: string): request.Test => post('password-reset/request', { email });
  const confirm = (body: unknown): request.Test => post('password-reset/confirm', body);

  /** Verified account whose password is OLD_PASSWORD. */
  async function insertAccount(email = EMAIL, verified = true): Promise<string> {
    const id = await insertUser(t.pool, email, { verified, createdAt: NOW });
    await t.pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, oldHash]);
    return id;
  }

  function lastCodeSentTo(to: string): string {
    const code = /\b(\d{6})\b/.exec(t.mailer.to(to).at(-1)?.text ?? '')?.[1];
    if (code === undefined) throw new Error(`no code emailed to ${to}`);
    return code;
  }

  /** Request a reset for EMAIL and return the emailed code. */
  async function resetCode(): Promise<string> {
    await requestReset(EMAIL).expect(202);
    return lastCodeSentTo(EMAIL);
  }

  function wrong(code: string): string {
    return code === '000000' ? '000001' : '000000';
  }

  async function account(id: string): Promise<{
    password_hash: string;
    failed_login_count: number;
    locked_until: Date | null;
  }> {
    const { rows } = await t.pool.query<{
      password_hash: string;
      failed_login_count: number;
      locked_until: Date | null;
    }>('SELECT password_hash, failed_login_count, locked_until FROM users WHERE id = $1', [id]);
    const row = rows[0];
    if (row === undefined) throw new Error('missing user');
    return row;
  }

  async function revokedAt(sessionId: string): Promise<Date | null> {
    const { rows } = await t.pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [sessionId],
    );
    return rows[0]?.revoked_at ?? null;
  }

  /** All of a user's vault rows, read under their RLS scope (unscoped reads see nothing). */
  async function vaultRows(userId: string): Promise<unknown> {
    return withUserTx(t.pool, userId, async (c) => {
      const keys = await c.query('SELECT * FROM vault_keys');
      const items = await c.query('SELECT * FROM vault_items ORDER BY id');
      return { keys: keys.rows, items: items.rows };
    });
  }

  beforeAll(async () => {
    oldHash = await hashPassword(OLD_PASSWORD);
  });

  beforeEach(async () => {
    await resetDb();
    t.mailer.clear();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('POST /auth/password-reset/request', () => {
    it('verified account → 202 {} and a reset_password code is emailed', async () => {
      const id = await insertAccount();
      const res = await requestReset(' Nadia@Example.com').expect(202);
      expect(res.body).toEqual({});
      expect(t.mailer.to(EMAIL).map((m) => m.subject)).toEqual([
        'Reset your SecureVault account password',
      ]);
      const { rows } = await t.pool.query<{ purpose: string; expires_at: Date }>(
        'SELECT purpose, expires_at FROM email_codes WHERE user_id = $1',
        [id],
      );
      expect(rows).toEqual([
        { purpose: 'reset_password', expires_at: new Date(NOW.getTime() + 10 * MINUTE) },
      ]);
    });

    it.each([
      ['unknown email', 'nobody@example.com'],
      ['unverified account', 'pending@example.com'],
    ])('%s → 202 {} and nothing sent', async (_label, email) => {
      await insertAccount('pending@example.com', false);
      await requestReset(email).expect(202, {});
      expect(t.mailer.outbox).toHaveLength(0);
      const { rows } = await t.pool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM email_codes',
      );
      expect(rows[0]?.n).toBe(0);
    });

    it('answers byte-identically whether or not the account exists (TRD §12.14)', async () => {
      await insertAccount();
      const fingerprint = (res: request.Response): unknown => {
        const headers = { ...res.headers } as Record<string, unknown>;
        delete headers['x-request-id'];
        delete headers.date;
        return { status: res.status, text: res.text, headers };
      };
      const known = await requestReset(EMAIL);
      const unknown = await requestReset('nobody@example.com');
      expect(t.mailer.outbox).toHaveLength(1);
      expect(fingerprint(unknown)).toEqual(fingerprint(known));
    });

    it('within 60 s → 429 RATE_LIMITED; after the cooldown a new code replaces the old one', async () => {
      await insertAccount();
      const first = await resetCode();
      t.clock.advance(30 * SECOND);
      const res = await requestReset(EMAIL).expect(429);
      expect((res.body as ErrorBody).error.details).toEqual({ retryAfterSeconds: 30 });

      t.clock.advance(30 * SECOND);
      await requestReset(EMAIL).expect(202);
      const second = lastCodeSentTo(EMAIL);
      if (second === first) return; // 1-in-a-million collision
      const stale = await confirm({ email: EMAIL, code: first, newPassword: NEW_PASSWORD });
      expect((stale.body as ErrorBody).error.code).toBe('CODE_INVALID');
    });
  });

  describe('POST /auth/password-reset/confirm', () => {
    it('valid code → 204: new hash, lockout cleared, all sessions revoked, vault untouched', async () => {
      const id = await insertAccount();
      const laptop = await insertSession(t.pool, id, NOW);
      const phone = await insertSession(t.pool, id, NOW);
      const oldRevokedAt = new Date(NOW.getTime() - MINUTE);
      const old = await insertSession(t.pool, id, NOW, { revokedAt: oldRevokedAt });
      await insertVaultKeys(t.pool, id);
      await insertVaultItem(t.pool, id);
      await insertVaultItem(t.pool, id);
      const vaultBefore = await vaultRows(id);
      expect(vaultBefore).toMatchObject({ keys: [{ user_id: id }], items: [{}, {}] });
      // Locked out from earlier failures.
      await t.pool.query(
        'UPDATE users SET failed_login_count = 7, locked_until = $2 WHERE id = $1',
        [id, new Date(NOW.getTime() + 10 * MINUTE)],
      );

      const code = await resetCode();
      t.clock.advance(MINUTE);
      const res = await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(204);
      expect(res.text).toBe('');

      const after = await account(id);
      expect(await verifyPassword(NEW_PASSWORD, after.password_hash)).toBe(true);
      expect(await verifyPassword(OLD_PASSWORD, after.password_hash)).toBe(false);
      expect(after.failed_login_count).toBe(0);
      expect(after.locked_until).toBeNull();

      expect(await revokedAt(laptop.sessionId)).toEqual(t.clock.now());
      expect(await revokedAt(phone.sessionId)).toEqual(t.clock.now());
      expect(await revokedAt(old.sessionId)).toEqual(oldRevokedAt); // kept as it was
      await request(t.app)
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${laptop.token}`)
        .expect(401);

      expect(await vaultRows(id)).toEqual(vaultBefore); // byte-for-byte, timestamps included

      const { rows } = await t.pool.query<{ consumed_at: Date | null }>(
        'SELECT consumed_at FROM email_codes WHERE user_id = $1',
        [id],
      );
      expect(rows).toEqual([{ consumed_at: t.clock.now() }]);
    });

    it('login works with the new password (even after a lockout) and not with the old one', async () => {
      const id = await insertAccount();
      await t.pool.query('UPDATE users SET locked_until = $2 WHERE id = $1', [
        id,
        new Date(NOW.getTime() + 10 * MINUTE),
      ]);
      const code = await resetCode();
      await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(204);
      await post('login', { email: EMAIL, password: OLD_PASSWORD }).expect(401);
      await post('login', { email: EMAIL, password: NEW_PASSWORD }).expect(200);
    });

    it('wrong code → 400 CODE_INVALID with attemptsLeft; password and sessions unchanged', async () => {
      const id = await insertAccount();
      const session = await insertSession(t.pool, id, NOW);
      const code = await resetCode();
      const res = await confirm({
        email: EMAIL,
        code: wrong(code),
        newPassword: NEW_PASSWORD,
      }).expect(400);
      expect(res.body).toEqual({
        error: {
          code: 'CODE_INVALID',
          message: "That code isn't right.",
          details: { attemptsLeft: 4 },
        },
      });
      expect((await account(id)).password_hash).toBe(oldHash);
      expect(await revokedAt(session.sessionId)).toBeNull();
    });

    it('5 wrong codes → CODE_ATTEMPTS_EXCEEDED; the right code is then refused', async () => {
      const id = await insertAccount();
      const code = await resetCode();
      for (let i = 0; i < 4; i += 1) {
        await confirm({ email: EMAIL, code: wrong(code), newPassword: NEW_PASSWORD }).expect(400);
      }
      await confirm({ email: EMAIL, code: wrong(code), newPassword: NEW_PASSWORD }).expect(429);
      const res = await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(429);
      expect((res.body as ErrorBody).error.code).toBe('CODE_ATTEMPTS_EXCEEDED');
      expect((await account(id)).password_hash).toBe(oldHash);
    }, 20_000);

    it('expired code (clock +11 min) → CODE_EXPIRED', async () => {
      await insertAccount();
      const code = await resetCode();
      t.clock.advance(11 * MINUTE);
      const res = await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(400);
      expect(res.body).toEqual({
        error: { code: 'CODE_EXPIRED', message: 'This code has expired. Request a new one.' },
      });
    });

    it('a code works once: reuse → CODE_EXPIRED', async () => {
      await insertAccount();
      const code = await resetCode();
      await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(204);
      const res = await confirm({ email: EMAIL, code, newPassword: 'third staple battery' }).expect(
        400,
      );
      expect((res.body as ErrorBody).error.code).toBe('CODE_EXPIRED');
    });

    it('a verify_email code cannot reset the password', async () => {
      const id = await insertAccount();
      await t.pool.query(`UPDATE users SET email_verified_at = NULL WHERE id = $1`, [id]);
      await post('resend-code', { email: EMAIL, purpose: 'verify_email' }).expect(202);
      const code = lastCodeSentTo(EMAIL);
      await t.pool.query('UPDATE users SET email_verified_at = $2 WHERE id = $1', [id, NOW]);
      const res = await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('CODE_EXPIRED');
      expect((await account(id)).password_hash).toBe(oldHash);
    });

    it('unknown email → CODE_EXPIRED', async () => {
      const res = await confirm({
        email: 'nobody@example.com',
        code: '123456',
        newPassword: NEW_PASSWORD,
      }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('CODE_EXPIRED');
    });

    it.each([
      [
        '7-char password',
        { email: EMAIL, code: '123456', newPassword: 'a'.repeat(7) },
        'newPassword',
      ],
      [
        '73-byte password',
        { email: EMAIL, code: '123456', newPassword: `${'€'.repeat(24)}a` },
        'newPassword',
      ],
      ['bad code', { email: EMAIL, code: '12345', newPassword: NEW_PASSWORD }, 'code'],
    ])('validation: %s → 400 VALIDATION_ERROR', async (_label, body, field) => {
      const res = await confirm(body).expect(400);
      const error = (res.body as { error: { code: string; details: { fieldErrors: object } } })
        .error;
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(Object.keys(error.details.fieldErrors)).toEqual([field]);
    });

    it('never logs the new password, the code, or the email address', async () => {
      await insertAccount();
      const code = await resetCode();
      await confirm({ email: EMAIL, code, newPassword: NEW_PASSWORD }).expect(204);
      const logs = t.rawLogs();
      expect(logs).not.toContain(NEW_PASSWORD);
      expect(logs).not.toContain(code);
      expect(logs).not.toContain(EMAIL);
    });
  });
});
