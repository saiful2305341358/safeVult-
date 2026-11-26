// Plan step 1.9: POST /auth/verify-email + POST /auth/resend-code (Schema §5.1, TRD §8.2, §8.4).
import { tokenResponseSchema } from '@securevault/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { hashToken } from '../src/lib/tokens.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import { createTestApp, insertUser, resetDb, type TestApp } from './helpers.js';

const NOW = new Date('2026-07-01T09:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const PASSWORD = 'correct horse battery';
const EMAIL = 'rafi@example.com';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

function app(): TestApp {
  return createTestApp({ now: NOW, routers: (deps) => [createAuthRouter(deps)] });
}

describe('email verification', () => {
  const t = app();

  const post = (path: string, body: unknown): request.Test =>
    request(t.app)
      .post(`/api/v1/auth/${path}`)
      .send(body as object);
  const verify = (body: unknown): request.Test => post('verify-email', body);
  const resend = (body: unknown): request.Test => post('resend-code', body);

  /** The 6-digit code from the most recent email to `to`. */
  function lastCodeSentTo(to: string): string {
    const code = /\b(\d{6})\b/.exec(t.mailer.to(to).at(-1)?.text ?? '')?.[1];
    if (code === undefined) throw new Error(`no code emailed to ${to}`);
    return code;
  }

  /** Register `email` and return the code that was emailed. */
  async function registerAndGetCode(email = EMAIL): Promise<string> {
    await post('register', { email, password: PASSWORD }).expect(202);
    return lastCodeSentTo(email);
  }

  /** Any 6-digit code other than `code`. */
  function wrong(code: string): string {
    return code === '000000' ? '000001' : '000000';
  }

  async function userRow(email = EMAIL): Promise<{ id: string; email_verified_at: Date | null }> {
    const { rows } = await t.pool.query<{ id: string; email_verified_at: Date | null }>(
      'SELECT id, email_verified_at FROM users WHERE email = $1',
      [email],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('missing user');
    return row;
  }

  async function codeRows(
    userId: string,
  ): Promise<{ purpose: string; attempts: number; consumed_at: Date | null }[]> {
    const { rows } = await t.pool.query<{
      purpose: string;
      attempts: number;
      consumed_at: Date | null;
    }>(
      'SELECT purpose, attempts, consumed_at FROM email_codes WHERE user_id = $1 ORDER BY created_at',
      [userId],
    );
    return rows;
  }

  async function countSessions(): Promise<number> {
    const { rows } = await t.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions');
    return rows[0]?.n ?? -1;
  }

  beforeEach(async () => {
    await resetDb();
    t.mailer.clear();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('POST /auth/verify-email', () => {
    it('correct code → 200 {token, expiresAt, user hasVault:false}; email verified; session stored as hash', async () => {
      const code = await registerAndGetCode();
      t.clock.advance(2 * MINUTE);
      const verifiedAt = t.clock.now();

      const res = await verify({ email: ' Rafi@Example.com', code })
        .set('User-Agent', 'SecureVault-Test/1.0')
        .expect(200);
      const body = tokenResponseSchema.parse(res.body);
      const user = await userRow();

      expect(body.expiresAt).toBe(
        new Date(verifiedAt.getTime() + 30 * 24 * 60 * MINUTE).toISOString(),
      );
      expect(body.user).toEqual({
        id: user.id,
        email: EMAIL,
        hasVault: false,
        createdAt: NOW.toISOString(),
      });
      expect(user.email_verified_at).toEqual(verifiedAt);
      expect(await codeRows(user.id)).toEqual([
        { purpose: 'verify_email', attempts: 0, consumed_at: verifiedAt },
      ]);

      const { rows } = await t.pool.query<{
        user_id: string;
        token_hash: Buffer;
        user_agent: string | null;
        created_at: Date;
        expires_at: Date;
        revoked_at: Date | null;
      }>(
        'SELECT user_id, token_hash, user_agent, created_at, expires_at, revoked_at FROM sessions',
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({
        user_id: user.id,
        token_hash: hashToken(body.token),
        user_agent: 'SecureVault-Test/1.0',
        created_at: verifiedAt,
        expires_at: new Date(body.expiresAt),
        revoked_at: null,
      });
      // The plaintext token exists only in the response.
      const dump = await t.pool.query('SELECT * FROM sessions');
      expect(JSON.stringify(dump.rows)).not.toContain(body.token);
    });

    it('wrong code → 400 CODE_INVALID with attemptsLeft; the attempt is persisted', async () => {
      const code = await registerAndGetCode();
      const res = await verify({ email: EMAIL, code: wrong(code) }).expect(400);
      expect(res.body).toEqual({
        error: {
          code: 'CODE_INVALID',
          message: "That code isn't right.",
          details: { attemptsLeft: 4 },
        },
      });
      const user = await userRow();
      expect(user.email_verified_at).toBeNull();
      expect((await codeRows(user.id))[0]?.attempts).toBe(1);
      expect(await countSessions()).toBe(0);
    });

    it('5 wrong → CODE_ATTEMPTS_EXCEEDED; then even the correct code is refused', async () => {
      const code = await registerAndGetCode();
      for (const left of [4, 3, 2, 1]) {
        const res = await verify({ email: EMAIL, code: wrong(code) }).expect(400);
        expect((res.body as ErrorBody).error.details).toEqual({ attemptsLeft: left });
      }
      const fifth = await verify({ email: EMAIL, code: wrong(code) }).expect(429);
      expect(fifth.body).toEqual({
        error: {
          code: 'CODE_ATTEMPTS_EXCEEDED',
          message: 'Too many attempts. Request a new code.',
        },
      });

      const correct = await verify({ email: EMAIL, code }).expect(429);
      expect((correct.body as ErrorBody).error.code).toBe('CODE_ATTEMPTS_EXCEEDED');
      const user = await userRow();
      expect(user.email_verified_at).toBeNull();
      expect((await codeRows(user.id))[0]).toMatchObject({ attempts: 5, consumed_at: null });
      expect(await countSessions()).toBe(0);
    });

    it('a resent code works after attempts were exhausted on the old one', async () => {
      const code = await registerAndGetCode();
      for (let i = 0; i < 5; i += 1) await verify({ email: EMAIL, code: wrong(code) });
      t.clock.advance(61 * SECOND);
      await resend({ email: EMAIL, purpose: 'verify_email' }).expect(202);
      await verify({ email: EMAIL, code: lastCodeSentTo(EMAIL) }).expect(200);
    });

    it('expired (clock +11 min) → 400 CODE_EXPIRED; exactly 10 min is already expired', async () => {
      const code = await registerAndGetCode();
      t.clock.advance(10 * MINUTE - 1);
      // Still valid 1 ms before expiry (checked with a wrong code so the real one stays usable).
      await verify({ email: EMAIL, code: wrong(code) }).expect(400);

      t.clock.set(new Date(NOW.getTime() + 10 * MINUTE));
      const atExpiry = await verify({ email: EMAIL, code }).expect(400);
      expect((atExpiry.body as ErrorBody).error.code).toBe('CODE_EXPIRED');

      t.clock.set(new Date(NOW.getTime() + 11 * MINUTE));
      const res = await verify({ email: EMAIL, code }).expect(400);
      expect(res.body).toEqual({
        error: { code: 'CODE_EXPIRED', message: 'This code has expired. Request a new one.' },
      });
      expect((await userRow()).email_verified_at).toBeNull();
      expect(await countSessions()).toBe(0);
    });

    it('code reuse fails: a second verify with the same code → CODE_EXPIRED, no new session', async () => {
      const code = await registerAndGetCode();
      await verify({ email: EMAIL, code }).expect(200);
      const again = await verify({ email: EMAIL, code }).expect(400);
      expect((again.body as ErrorBody).error.code).toBe('CODE_EXPIRED');
      expect(await countSessions()).toBe(1);
    });

    it('resend invalidates the old code', async () => {
      const oldCode = await registerAndGetCode();
      t.clock.advance(61 * SECOND);
      await resend({ email: EMAIL, purpose: 'verify_email' }).expect(202);
      const newCode = lastCodeSentTo(EMAIL);
      if (newCode === oldCode) return; // 1-in-a-million collision: nothing to distinguish

      const res = await verify({ email: EMAIL, code: oldCode }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('CODE_INVALID');
      await verify({ email: EMAIL, code: newCode }).expect(200);
    });

    it('a code of another purpose does not verify the email', async () => {
      const code = await registerAndGetCode();
      const { id } = await userRow();
      // Relabel the stored code: right digits, wrong purpose (the HMAC also binds the purpose).
      await t.pool.query(`UPDATE email_codes SET purpose = 'reset_password' WHERE user_id = $1`, [
        id,
      ]);
      const res = await verify({ email: EMAIL, code }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('CODE_EXPIRED');
    });

    it('unknown email → CODE_EXPIRED, nothing created', async () => {
      const res = await verify({ email: 'nobody@example.com', code: '123456' }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('CODE_EXPIRED');
      expect(await countSessions()).toBe(0);
    });

    it('never logs the code, the token, or the email address', async () => {
      const code = await registerAndGetCode();
      await verify({ email: EMAIL, code: wrong(code) }).expect(400);
      const res = await verify({ email: EMAIL, code }).expect(200);
      const { token } = tokenResponseSchema.parse(res.body);
      const logs = t.rawLogs();
      expect(logs).not.toContain(code);
      expect(logs).not.toContain(token);
      expect(logs).not.toContain(EMAIL);
    });

    it.each([
      ['5-digit code', { email: EMAIL, code: '12345' }, 'code'],
      ['non-digit code', { email: EMAIL, code: '12345a' }, 'code'],
      ['invalid email', { email: 'nope', code: '123456' }, 'email'],
    ])('validation: %s → 400 VALIDATION_ERROR', async (_label, body, field) => {
      const res = await verify(body).expect(400);
      const error = (res.body as { error: { code: string; details: { fieldErrors: object } } })
        .error;
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(Object.keys(error.details.fieldErrors)).toEqual([field]);
    });

    it('validation: unknown keys are rejected', async () => {
      const res = await verify({ email: EMAIL, code: '123456', extra: 1 }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /auth/resend-code', () => {
    it('verify_email for an unverified user after the cooldown → 202 {} and a new code', async () => {
      await registerAndGetCode();
      t.clock.advance(61 * SECOND);
      const res = await resend({ email: EMAIL, purpose: 'verify_email' }).expect(202);
      expect(res.body).toEqual({});
      expect(t.mailer.to(EMAIL)).toHaveLength(2);
      expect(t.mailer.to(EMAIL).at(-1)?.subject).toBe('Your SecureVault verification code');

      const { id } = await userRow();
      const codes = await codeRows(id);
      expect(codes.map((c) => c.consumed_at)).toEqual([t.clock.now(), null]);
      expect(lastCodeSentTo(EMAIL)).toMatch(/^\d{6}$/);
    });

    it('within 60 s → 429 RATE_LIMITED with retryAfterSeconds; no new code', async () => {
      await registerAndGetCode();
      t.clock.advance(45 * SECOND);
      const res = await resend({ email: EMAIL, purpose: 'verify_email' }).expect(429);
      expect(res.body).toEqual({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Try again in a minute.',
          details: { retryAfterSeconds: 15 },
        },
      });
      expect(t.mailer.to(EMAIL)).toHaveLength(1);
    });

    it('reset_password for a verified user → 202 and a reset email', async () => {
      await insertUser(t.pool, 'nadia@example.com', { createdAt: NOW });
      await resend({ email: 'nadia@example.com', purpose: 'reset_password' }).expect(202, {});
      expect(t.mailer.to('nadia@example.com').map((m) => m.subject)).toEqual([
        'Reset your SecureVault account password',
      ]);
    });

    it.each([
      ['unknown email, verify_email', 'nobody@example.com', 'verify_email'],
      ['unknown email, reset_password', 'nobody@example.com', 'reset_password'],
      ['verified user, verify_email', 'verified@example.com', 'verify_email'],
      ['unverified user, reset_password', 'pending@example.com', 'reset_password'],
    ])('%s → 202 {} and nothing sent', async (_label, email, purpose) => {
      await insertUser(t.pool, 'verified@example.com', { createdAt: NOW });
      await insertUser(t.pool, 'pending@example.com', { verified: false, createdAt: NOW });
      await resend({ email, purpose }).expect(202, {});
      expect(t.mailer.outbox).toHaveLength(0);
      const { rows } = await t.pool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM email_codes',
      );
      expect(rows[0]?.n).toBe(0);
    });

    it('answers byte-identically whether or not a code was sent (TRD §12.14)', async () => {
      await insertUser(t.pool, 'pending@example.com', { verified: false, createdAt: NOW });
      const fingerprint = (res: request.Response): unknown => {
        const headers = { ...res.headers } as Record<string, unknown>;
        delete headers['x-request-id'];
        delete headers.date;
        return { status: res.status, text: res.text, headers };
      };
      const sent = await resend({ email: 'pending@example.com', purpose: 'verify_email' });
      const unknown = await resend({ email: 'nobody@example.com', purpose: 'verify_email' });
      expect(t.mailer.outbox).toHaveLength(1);
      expect(fingerprint(unknown)).toEqual(fingerprint(sent));
    });

    it('recover_vault is not resendable here → 400 VALIDATION_ERROR', async () => {
      const res = await resend({ email: EMAIL, purpose: 'recover_vault' }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');
    });
  });
});
