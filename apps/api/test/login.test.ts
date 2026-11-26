// Plan step 1.10: POST /auth/login + lockout (Schema §5.2, TRD §8.2, §8.4, §12.14).
import { tokenResponseSchema } from '@securevault/shared';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import request from 'supertest';
import { DUMMY_HASH, hashPassword } from '../src/lib/passwords.js';
import { hashToken } from '../src/lib/tokens.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import { createTestApp, insertUser, resetDb } from './helpers.js';

// Observe bcrypt.compare (timing equalization) while keeping the real implementation.
vi.mock('bcryptjs', async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof import('bcryptjs') }>();
  const compare = vi.fn(actual.default.compare);
  return { ...actual, compare, default: { ...actual.default, compare } };
});
// bcrypt.compare is overloaded (promise + callback); tests only use the promise form.
const compare = bcrypt.compare as unknown as Mock<(s: string, hash: string) => Promise<boolean>>;

const NOW = new Date('2026-07-01T09:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const PASSWORD = 'correct horse battery';
const WRONG = 'wrong horse battery';
const EMAIL = 'nadia@example.com';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

interface UserState {
  failed_login_count: number;
  locked_until: Date | null;
}

describe('POST /auth/login', () => {
  const t = createTestApp({ now: NOW, routers: (deps) => [createAuthRouter(deps)] });
  let passwordHash = '';

  const login = (body: unknown): request.Test =>
    request(t.app)
      .post('/api/v1/auth/login')
      .send(body as object);

  /** Insert a user whose password is PASSWORD. */
  async function insertAccount(
    email = EMAIL,
    options: { verified?: boolean } = {},
  ): Promise<string> {
    const id = await insertUser(t.pool, email, { ...options, createdAt: NOW });
    await t.pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, passwordHash]);
    return id;
  }

  async function userState(id: string): Promise<UserState> {
    const { rows } = await t.pool.query<UserState>(
      'SELECT failed_login_count, locked_until FROM users WHERE id = $1',
      [id],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('missing user');
    return row;
  }

  async function countSessions(): Promise<number> {
    const { rows } = await t.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions');
    return rows[0]?.n ?? -1;
  }

  /**
   * `n` wrong-password logins. A real cost-12 compare takes ~250 ms, so these skip it (the
   * result would be `false` anyway); the other tests cover the real compare.
   */
  async function failTimes(n: number, email = EMAIL): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      compare.mockImplementationOnce(() => Promise.resolve(false));
      await login({ email, password: WRONG }).expect(401);
    }
  }

  beforeAll(async () => {
    passwordHash = await hashPassword(PASSWORD);
  });

  beforeEach(async () => {
    await resetDb();
    t.mailer.clear();
    t.clock.set(NOW);
    compare.mockClear();
  });

  afterAll(async () => {
    await t.close();
  });

  it('success → 200 {token, expiresAt, user}; DB stores only the token hash', async () => {
    const id = await insertAccount();
    const res = await login({ email: ' Nadia@Example.com ', password: PASSWORD })
      .set('User-Agent', 'SecureVault-Test/1.0')
      .expect(200);
    const body = tokenResponseSchema.parse(res.body);

    expect(body.expiresAt).toBe(new Date(NOW.getTime() + 30 * 24 * 60 * MINUTE).toISOString());
    expect(body.user).toEqual({ id, email: EMAIL, hasVault: false, createdAt: NOW.toISOString() });

    const { rows } = await t.pool.query<{ token_hash: Buffer; user_agent: string | null }>(
      'SELECT token_hash, user_agent FROM sessions WHERE user_id = $1',
      [id],
    );
    expect(rows).toEqual([
      { token_hash: hashToken(body.token), user_agent: 'SecureVault-Test/1.0' },
    ]);
    const dump = await t.pool.query('SELECT * FROM sessions');
    expect(JSON.stringify(dump.rows)).not.toContain(body.token);
  });

  it('each login creates its own session', async () => {
    await insertAccount();
    const a = tokenResponseSchema.parse((await login({ email: EMAIL, password: PASSWORD })).body);
    const b = tokenResponseSchema.parse((await login({ email: EMAIL, password: PASSWORD })).body);
    expect(a.token).not.toBe(b.token);
    expect(await countSessions()).toBe(2);
  });

  it('wrong password → 401 INVALID_CREDENTIALS; failure counted; no session', async () => {
    const id = await insertAccount();
    const res = await login({ email: EMAIL, password: WRONG }).expect(401);
    expect(res.body).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
    });
    expect(await userState(id)).toEqual({ failed_login_count: 1, locked_until: null });
    expect(await countSessions()).toBe(0);
  });

  it('unknown email → the same 401 body, and bcrypt still runs (against the dummy hash)', async () => {
    await insertAccount();
    const known = await login({ email: EMAIL, password: WRONG }).expect(401);
    compare.mockClear();
    const unknown = await login({ email: 'nobody@example.com', password: WRONG }).expect(401);

    expect(unknown.text).toBe(known.text);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare).toHaveBeenCalledWith(WRONG, DUMMY_HASH);
  });

  it('success resets the failure counter', async () => {
    const id = await insertAccount();
    await failTimes(3);
    await login({ email: EMAIL, password: PASSWORD }).expect(200);
    expect(await userState(id)).toEqual({ failed_login_count: 0, locked_until: null });
  });

  it('10 failures → locked: 423 ACCOUNT_LOCKED with retryAfterSeconds, even with the right password', async () => {
    const id = await insertAccount();
    await failTimes(9);
    expect((await userState(id)).failed_login_count).toBe(9);

    // The 10th failure still answers INVALID_CREDENTIALS (Schema §5.2) but sets the lock.
    await login({ email: EMAIL, password: WRONG }).expect(401);
    expect(await userState(id)).toEqual({
      failed_login_count: 0,
      locked_until: new Date(NOW.getTime() + 15 * MINUTE),
    });

    t.clock.advance(5 * MINUTE);
    compare.mockClear();
    const res = await login({ email: EMAIL, password: PASSWORD }).expect(423);
    expect(res.body).toEqual({
      error: {
        code: 'ACCOUNT_LOCKED',
        message: 'Too many failed attempts. Try again in 10 minutes.',
        details: { retryAfterSeconds: 600 },
      },
    });
    expect(compare).not.toHaveBeenCalled(); // the lock is checked first
    expect(await countSessions()).toBe(0);

    // Attempts during the lock don't extend it or count.
    await login({ email: EMAIL, password: WRONG }).expect(423);
    expect(await userState(id)).toEqual({
      failed_login_count: 0,
      locked_until: new Date(NOW.getTime() + 15 * MINUTE),
    });
  });

  it('the lock lifts after 15 minutes; a correct login then clears it', async () => {
    const id = await insertAccount();
    await failTimes(10);

    t.clock.advance(15 * MINUTE - SECOND);
    const res = await login({ email: EMAIL, password: PASSWORD }).expect(423);
    expect((res.body as ErrorBody).error).toMatchObject({
      message: 'Too many failed attempts. Try again in 1 minute.',
      details: { retryAfterSeconds: 1 },
    });

    t.clock.advance(SECOND);
    await login({ email: EMAIL, password: PASSWORD }).expect(200);
    expect(await userState(id)).toEqual({ failed_login_count: 0, locked_until: null });
  });

  it('after a lock expires, the count starts again from zero', async () => {
    const id = await insertAccount();
    await failTimes(10);
    t.clock.advance(15 * MINUTE);
    await failTimes(1);
    expect(await userState(id)).toEqual({
      failed_login_count: 1,
      locked_until: new Date(NOW.getTime() + 15 * MINUTE), // expired, left in place
    });
    await failTimes(9);
    expect(await userState(id)).toEqual({
      failed_login_count: 0,
      locked_until: new Date(t.clock.now().getTime() + 15 * MINUTE),
    });
  });

  it('a lock set while bcrypt ran beats a correct password', async () => {
    const id = await insertAccount();
    // Lock the account from "another request" between the lock check and the counter update.
    compare.mockImplementationOnce(async (password: string, hash: string) => {
      await t.pool.query('UPDATE users SET locked_until = $2 WHERE id = $1', [
        id,
        new Date(NOW.getTime() + 15 * MINUTE),
      ]);
      return bcrypt.compare(password, hash);
    });
    const res = await login({ email: EMAIL, password: PASSWORD }).expect(423);
    expect((res.body as ErrorBody).error.details).toEqual({ retryAfterSeconds: 900 });
    expect(await countSessions()).toBe(0);
  });

  describe('unverified account', () => {
    it('right password → 403 EMAIL_NOT_VERIFIED and a new verify_email code is emailed', async () => {
      const id = await insertAccount('rafi@example.com', { verified: false });
      const res = await login({ email: 'rafi@example.com', password: PASSWORD }).expect(403);
      expect(res.body).toEqual({
        error: {
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Verify your email to sign in. We sent you a new code.',
        },
      });
      expect(t.mailer.to('rafi@example.com').map((m) => m.subject)).toEqual([
        'Your SecureVault verification code',
      ]);
      const { rows } = await t.pool.query<{ purpose: string }>(
        'SELECT purpose FROM email_codes WHERE user_id = $1 AND consumed_at IS NULL',
        [id],
      );
      expect(rows).toEqual([{ purpose: 'verify_email' }]);
      expect(await countSessions()).toBe(0);
    });

    it('within the 60 s cooldown → still 403 EMAIL_NOT_VERIFIED, no second email', async () => {
      await insertAccount('rafi@example.com', { verified: false });
      await login({ email: 'rafi@example.com', password: PASSWORD }).expect(403);
      t.clock.advance(20 * SECOND);
      const res = await login({ email: 'rafi@example.com', password: PASSWORD }).expect(403);
      expect((res.body as ErrorBody).error.code).toBe('EMAIL_NOT_VERIFIED');
      expect(t.mailer.to('rafi@example.com')).toHaveLength(1);
    });

    it('wrong password → INVALID_CREDENTIALS (verification state not revealed), nothing sent', async () => {
      await insertAccount('rafi@example.com', { verified: false });
      const res = await login({ email: 'rafi@example.com', password: WRONG }).expect(401);
      expect((res.body as ErrorBody).error.code).toBe('INVALID_CREDENTIALS');
      expect(t.mailer.outbox).toHaveLength(0);
    });
  });

  it('never logs the password, the token, or the email address', async () => {
    await insertAccount();
    await login({ email: EMAIL, password: WRONG }).expect(401);
    const res = await login({ email: EMAIL, password: PASSWORD }).expect(200);
    const { token } = tokenResponseSchema.parse(res.body);
    const logs = t.rawLogs();
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain(WRONG);
    expect(logs).not.toContain(token);
    expect(logs).not.toContain(EMAIL);
  });

  it('validation: unknown keys and a missing password → 400 VALIDATION_ERROR, no bcrypt', async () => {
    const extra = await login({ email: EMAIL, password: PASSWORD, remember: true }).expect(400);
    expect((extra.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    const missing = await login({ email: EMAIL }).expect(400);
    expect((missing.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    expect(compare).not.toHaveBeenCalled();
  });
});
