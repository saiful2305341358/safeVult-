// Plan step 1.8: POST /auth/register + issueCode (Schema §5.1, TRD §8.2, §8.4, §12.14).
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { hmacCode } from '../src/lib/codes.js';
import * as passwords from '../src/lib/passwords.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import { createTestApp, FAKE_PASSWORD_HASH, insertUser, resetDb, type TestApp } from './helpers.js';

// Observe hashPassword calls (timing equalization) while keeping the real implementation.
vi.mock('../src/lib/passwords.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/passwords.js')>();
  return { ...actual, hashPassword: vi.fn(actual.hashPassword) };
});
const hashPassword = vi.mocked(passwords.hashPassword);

const NOW = new Date('2026-07-01T09:00:00.000Z');
const SECOND = 1000;
const PASSWORD = 'correct horse battery';

interface UserState {
  id: string;
  email: string;
  password_hash: string;
  email_verified_at: Date | null;
}

interface CodeRow {
  purpose: string;
  code_hmac: string;
  attempts: number;
  created_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
}

function app(): TestApp {
  return createTestApp({ now: NOW, routers: (deps) => [createAuthRouter(deps)] });
}

describe('POST /auth/register', () => {
  const t = app();

  const register = (body: unknown): request.Test =>
    request(t.app)
      .post('/api/v1/auth/register')
      .send(body as object);

  async function userByEmail(email: string): Promise<UserState | undefined> {
    const { rows } = await t.pool.query<UserState>(
      'SELECT id, email, password_hash, email_verified_at FROM users WHERE email = $1',
      [email],
    );
    return rows[0];
  }

  async function codesFor(userId: string): Promise<CodeRow[]> {
    const { rows } = await t.pool.query<CodeRow>(
      `SELECT purpose, code_hmac, attempts, created_at, expires_at, consumed_at
         FROM email_codes WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    return rows;
  }

  async function countUsers(): Promise<number> {
    const { rows } = await t.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    return rows[0]?.n ?? -1;
  }

  /** The 6-digit code from the most recent email to `to`. */
  function lastCodeSentTo(to: string): string {
    const mail = t.mailer.to(to).at(-1);
    const code = /\b(\d{6})\b/.exec(mail?.text ?? '')?.[1];
    if (code === undefined) throw new Error(`no code emailed to ${to}`);
    return code;
  }

  beforeEach(async () => {
    await resetDb();
    t.mailer.clear();
    t.clock.set(NOW);
    hashPassword.mockClear();
  });

  afterAll(async () => {
    await t.close();
  });

  describe('new email', () => {
    it('creates an unverified user, stores only the code HMAC, emails the code → 202 {}', async () => {
      const res = await register({ email: '  Rafi@Example.COM ', password: PASSWORD }).expect(202);
      expect(res.body).toEqual({});

      const user = await userByEmail('rafi@example.com');
      expect(user).toBeDefined();
      if (user === undefined) return;
      expect(user.email_verified_at).toBeNull();
      expect(user.password_hash).toMatch(passwords.BCRYPT_HASH_PATTERN);
      expect(await passwords.verifyPassword(PASSWORD, user.password_hash)).toBe(true);

      expect(t.mailer.outbox).toHaveLength(1);
      const mail = t.mailer.outbox[0];
      expect(mail?.to).toBe('rafi@example.com');
      expect(mail?.subject).toBe('Your SecureVault verification code');
      const code = lastCodeSentTo('rafi@example.com');

      const codes = await codesFor(user.id);
      expect(codes).toHaveLength(1);
      expect(codes[0]).toEqual({
        purpose: 'verify_email',
        code_hmac: hmacCode(t.config.CODE_PEPPER, 'verify_email', user.id, code),
        attempts: 0,
        created_at: NOW,
        expires_at: new Date(NOW.getTime() + 10 * 60 * SECOND),
        consumed_at: null,
      });
      expect(codes[0]?.code_hmac).not.toContain(code);
    });

    it('never logs the password, the code, or the email address', async () => {
      await register({ email: 'quiet@example.com', password: PASSWORD }).expect(202);
      const code = lastCodeSentTo('quiet@example.com');
      const logs = t.rawLogs();
      expect(logs).not.toContain(PASSWORD);
      expect(logs).not.toContain(code);
      expect(logs).not.toContain('quiet@example.com');
    });
  });

  describe('existing verified email', () => {
    it('changes nothing and sends nothing, but still answers 202 {}', async () => {
      const id = await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      const res = await register({ email: 'nadia@example.com', password: PASSWORD }).expect(202);
      expect(res.body).toEqual({});

      const user = await userByEmail('nadia@example.com');
      expect(user?.id).toBe(id);
      expect(user?.password_hash).toBe(FAKE_PASSWORD_HASH);
      expect(user?.email_verified_at).toEqual(NOW);
      expect(await codesFor(id)).toEqual([]);
      expect(t.mailer.outbox).toHaveLength(0);
    });

    it('still pays the bcrypt cost so timing matches the other paths', async () => {
      await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      await register({ email: 'nadia@example.com', password: PASSWORD }).expect(202);
      expect(hashPassword).toHaveBeenCalledTimes(1);
    });
  });

  describe('existing unverified email', () => {
    it('after the cooldown: replaces the password hash, consumes the old code, emails a new one', async () => {
      await register({ email: 'rafi@example.com', password: 'first password' }).expect(202);
      const firstCode = lastCodeSentTo('rafi@example.com');

      t.clock.advance(61 * SECOND);
      await register({ email: 'rafi@example.com', password: PASSWORD }).expect(202, {});

      const user = await userByEmail('rafi@example.com');
      if (user === undefined) throw new Error('missing user');
      expect(await passwords.verifyPassword(PASSWORD, user.password_hash)).toBe(true);
      expect(await passwords.verifyPassword('first password', user.password_hash)).toBe(false);
      expect(user.email_verified_at).toBeNull();
      expect(await countUsers()).toBe(1);

      const secondCode = lastCodeSentTo('rafi@example.com');
      expect(t.mailer.to('rafi@example.com')).toHaveLength(2);
      const codes = await codesFor(user.id);
      expect(codes).toHaveLength(2);
      expect(codes[0]?.consumed_at).toEqual(t.clock.now()); // old code consumed
      expect(codes[0]?.code_hmac).toBe(
        hmacCode(t.config.CODE_PEPPER, 'verify_email', user.id, firstCode),
      );
      expect(codes[1]?.consumed_at).toBeNull(); // new code active
      expect(codes[1]?.code_hmac).toBe(
        hmacCode(t.config.CODE_PEPPER, 'verify_email', user.id, secondCode),
      );
    });

    it('within 60 s: 429 RATE_LIMITED with retryAfterSeconds, and nothing changes', async () => {
      await register({ email: 'rafi@example.com', password: 'first password' }).expect(202);
      const before = await userByEmail('rafi@example.com');
      if (before === undefined) throw new Error('missing user');

      t.clock.advance(30 * SECOND);
      const res = await register({ email: 'rafi@example.com', password: PASSWORD }).expect(429);
      expect(res.body).toEqual({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Try again in a minute.',
          details: { retryAfterSeconds: 30 },
        },
      });

      const after = await userByEmail('rafi@example.com');
      expect(after?.password_hash).toBe(before.password_hash); // rolled back
      expect(await codesFor(before.id)).toHaveLength(1);
      expect(t.mailer.outbox).toHaveLength(1);
    });

    it('cooldown boundary: 59 s → 429 (retry in 1 s); exactly 60 s → 202', async () => {
      await register({ email: 'rafi@example.com', password: PASSWORD }).expect(202);
      t.clock.advance(59 * SECOND);
      const res = await register({ email: 'rafi@example.com', password: PASSWORD }).expect(429);
      expect((res.body as { error: { details: unknown } }).error.details).toEqual({
        retryAfterSeconds: 1,
      });
      t.clock.advance(1 * SECOND);
      await register({ email: 'rafi@example.com', password: PASSWORD }).expect(202);
      expect(t.mailer.outbox).toHaveLength(2);
    });

    it('treats differently-cased/padded spellings as the same account', async () => {
      await register({ email: 'rafi@example.com', password: PASSWORD }).expect(202);
      await register({ email: ' RAFI@example.com', password: PASSWORD }).expect(429);
      expect(await countUsers()).toBe(1);
    });

    it('cooldown is per purpose: a recent reset_password code does not block verification', async () => {
      const id = await insertUser(t.pool, 'rafi@example.com', { verified: false, createdAt: NOW });
      await t.pool.query(
        `INSERT INTO email_codes (user_id, purpose, code_hmac, expires_at, created_at)
         VALUES ($1, 'reset_password', $2, $3, $4)`,
        [id, 'a'.repeat(64), new Date(NOW.getTime() + 600 * SECOND), NOW],
      );
      await register({ email: 'rafi@example.com', password: PASSWORD }).expect(202);
      const codes = await codesFor(id);
      expect(codes.map((c) => [c.purpose, c.consumed_at])).toEqual([
        ['reset_password', null], // other purposes are not consumed
        ['verify_email', null],
      ]);
    });
  });

  describe('no account enumeration (TRD §12.14)', () => {
    /** Status, body bytes, and headers minus the per-request id and date. */
    function fingerprint(res: request.Response): unknown {
      const headers = { ...res.headers } as Record<string, unknown>;
      delete headers['x-request-id'];
      delete headers.date;
      return { status: res.status, text: res.text, headers };
    }

    it('answers byte-identically for new, unverified, and verified emails', async () => {
      await insertUser(t.pool, 'verified@example.com', { createdAt: NOW });
      await insertUser(t.pool, 'pending@example.com', { verified: false, createdAt: NOW });

      const fresh = await register({ email: 'new@example.com', password: PASSWORD });
      const verified = await register({ email: 'verified@example.com', password: PASSWORD });
      const pending = await register({ email: 'pending@example.com', password: PASSWORD });

      expect(fresh.status).toBe(202);
      expect(fresh.text).toBe('{}');
      expect(fingerprint(verified)).toEqual(fingerprint(fresh));
      expect(fingerprint(pending)).toEqual(fingerprint(fresh));
      expect(hashPassword).toHaveBeenCalledTimes(3);
    });
  });

  describe('validation (400 VALIDATION_ERROR, nothing stored or sent)', () => {
    it.each([
      ['invalid email', { email: 'not-an-email', password: PASSWORD }, 'email'],
      ['7-char password', { email: 'a@example.com', password: 'a'.repeat(7) }, 'password'],
      ['65-char password', { email: 'a@example.com', password: 'a'.repeat(65) }, 'password'],
      ['73-byte password', { email: 'a@example.com', password: `${'€'.repeat(24)}a` }, 'password'],
      ['missing password', { email: 'a@example.com' }, 'password'],
    ])('%s', async (_label, body, field) => {
      const res = await register(body).expect(400);
      const error = (res.body as { error: { code: string; details: { fieldErrors: object } } })
        .error;
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(Object.keys(error.details.fieldErrors)).toEqual([field]);
      expect(await countUsers()).toBe(0);
      expect(t.mailer.outbox).toHaveLength(0);
      expect(hashPassword).not.toHaveBeenCalled();
    });

    it('accepts the boundaries: 8 and 64 chars, 72 bytes', async () => {
      await register({ email: 'b8@example.com', password: 'a'.repeat(8) }).expect(202);
      await register({ email: 'b64@example.com', password: 'a'.repeat(64) }).expect(202);
      await register({ email: 'b72@example.com', password: '€'.repeat(24) }).expect(202);
      expect(await countUsers()).toBe(3);
    });

    it('rejects unknown keys and a non-JSON body', async () => {
      await register({ email: 'a@example.com', password: PASSWORD, verified: true }).expect(400);
      await request(t.app)
        .post('/api/v1/auth/register')
        .set('Content-Type', 'text/plain')
        .send(`email=a@example.com&password=${PASSWORD}`)
        .expect(400);
      expect(await countUsers()).toBe(0);
    });
  });

  describe('robustness', () => {
    it('still answers 202 and keeps the code when email delivery fails (logged without secrets)', async () => {
      const send = vi.spyOn(t.mailer, 'send').mockRejectedValueOnce(new Error('SMTP down'));
      try {
        await register({ email: 'rafi@example.com', password: PASSWORD }).expect(202, {});
        await vi.waitFor(() => {
          expect(t.logs().some((l) => l.msg === 'code email delivery failed')).toBe(true);
        });
        const user = await userByEmail('rafi@example.com');
        if (user === undefined) throw new Error('missing user');
        expect(await codesFor(user.id)).toHaveLength(1);
        const line = t.logs().find((l) => l.msg === 'code email delivery failed');
        expect(line).toMatchObject({ userId: user.id, purpose: 'verify_email' });
        expect(t.rawLogs()).not.toContain('rafi@example.com');
      } finally {
        send.mockRestore();
      }
    });

    it('serializes concurrent registrations of one email: one user, one code', async () => {
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          register({ email: 'race@example.com', password: PASSWORD }),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 202)).toHaveLength(1);
      expect(statuses.every((s) => s === 202 || s === 429)).toBe(true);
      expect(await countUsers()).toBe(1);
      const user = await userByEmail('race@example.com');
      expect(await codesFor(user?.id ?? '')).toHaveLength(1);
      expect(t.mailer.outbox).toHaveLength(1);
    });
  });
});

describe('POST /auth/register rate limit (TRD §8.4)', () => {
  it('counts toward the 20 / 15 min / IP auth budget', async () => {
    const t = createTestApp({
      now: NOW,
      rateLimit: true,
      routers: (deps) => [createAuthRouter(deps)],
    });
    try {
      // Cheap invalid requests use up the budget without bcrypt work.
      for (let i = 0; i < 20; i++) {
        await request(t.app).post('/api/v1/auth/register').send({}).expect(400);
      }
      const res = await request(t.app)
        .post('/api/v1/auth/register')
        .send({ email: 'late@example.com', password: PASSWORD })
        .expect(429);
      expect((res.body as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
      expect(t.mailer.outbox).toHaveLength(0);
    } finally {
      await t.close();
    }
  });
});
