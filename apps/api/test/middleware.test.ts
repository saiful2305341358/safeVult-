// Plan step 1.7: validate, rate limits, requireAuth (TRD §8.3–8.4, Schema §5.2).
import { registerBodySchema } from '@securevault/shared';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { getAuth, requireAuth } from '../src/middleware/require-auth.js';
import { validate } from '../src/middleware/validate.js';
import { createTestApp, insertSession, insertUser, resetDb, type TestDeps } from './helpers.js';

const UNAUTHORIZED = { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } };

/** Probe routes exercising each middleware. */
function probeRouter(deps: TestDeps): express.Router {
  const router = express.Router();
  router.post('/__validate', validate(registerBodySchema), (req, res) => {
    res.json({ body: req.body as unknown });
  });
  router.get(
    '/__items/:id',
    validate(z.object({ id: z.uuid() }).strict(), 'params'),
    (req, res) => {
      res.json({ id: req.params.id });
    },
  );
  router.get('/__me', requireAuth(deps), (req, res) => {
    res.json(getAuth(req));
  });
  router.get('/__forgot-auth', (req, res) => {
    res.json(getAuth(req)); // no requireAuth: server bug → 500
  });
  return router;
}

describe('validate()', () => {
  const t = createTestApp({ routers: (deps) => [probeRouter(deps)] });

  afterAll(async () => {
    await t.close();
  });

  it('passes the parsed, normalized body to the handler', async () => {
    const res = await request(t.app)
      .post('/api/v1/__validate')
      .send({ email: '  Rafi@Example.COM ', password: 'correct horse' })
      .expect(200);
    expect(res.body).toEqual({ body: { email: 'rafi@example.com', password: 'correct horse' } });
  });

  it('returns 400 VALIDATION_ERROR with per-field messages', async () => {
    const res = await request(t.app)
      .post('/api/v1/__validate')
      .send({ email: 'not-an-email', password: 'short' })
      .expect(400);
    expect(res.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid.',
        details: {
          fieldErrors: {
            email: ['Enter a valid email address.'],
            password: ['Use 8–64 characters.'],
          },
        },
      },
    });
  });

  it('reports unknown keys as form errors', async () => {
    const res = await request(t.app)
      .post('/api/v1/__validate')
      .send({ email: 'a@example.com', password: 'correct horse', isAdmin: true })
      .expect(400);
    const details = (res.body as { error: { details: Record<string, unknown> } }).error.details;
    expect(details.fieldErrors).toEqual({});
    expect(details.formErrors).toEqual([expect.stringContaining('isAdmin')]);
  });

  it('rejects a missing or non-JSON body', async () => {
    await request(t.app).post('/api/v1/__validate').expect(400);
    await request(t.app)
      .post('/api/v1/__validate')
      .set('Content-Type', 'text/plain')
      .send('email=a@example.com')
      .expect(400);
  });

  it('never echoes submitted values in the error', async () => {
    const secret = 'Sup3r-Secret-Value-That-Is-Way-Too-Long-For-An-Account-Password-0123456789';
    const res = await request(t.app)
      .post('/api/v1/__validate')
      .send({ email: 'leaky@example.com', password: secret })
      .expect(400);
    expect(res.text).not.toContain(secret);
    expect(res.text).not.toContain('leaky@example.com');
  });

  it('validates route params', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    await request(t.app).get(`/api/v1/__items/${id}`).expect(200, { id });
    const res = await request(t.app).get('/api/v1/__items/not-a-uuid').expect(400);
    const details = (res.body as { error: { details: { fieldErrors: Record<string, unknown> } } })
      .error.details;
    expect(Object.keys(details.fieldErrors)).toEqual(['id']);
  });
});

describe('rate limits', () => {
  /** Fire `n` requests sequentially; return the status codes. */
  async function statuses(n: number, fire: () => request.Test): Promise<number[]> {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push((await fire()).status);
    return out;
  }

  it('limits POST /auth/* to 20 per 15 minutes per IP, in the standard error format', async () => {
    const t = createTestApp({ rateLimit: true });
    try {
      const first = await statuses(20, () => request(t.app).post('/api/v1/auth/login'));
      expect(first.every((s) => s === 404)).toBe(true); // no route yet, but counted
      const res = await request(t.app).post('/api/v1/auth/register').expect(429);
      const body = res.body as { error: { code: string; message: string; details: unknown } };
      expect(body.error.code).toBe('RATE_LIMITED');
      expect(body.error.message).toBe('Too many attempts. Try again in a minute.');
      expect(body.error.details).toEqual({ retryAfterSeconds: expect.any(Number) as number });
      const { retryAfterSeconds } = body.error.details as { retryAfterSeconds: number };
      expect(retryAfterSeconds).toBeGreaterThan(0);
      expect(retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
      expect(res.headers['retry-after']).toBe(String(retryAfterSeconds));
      expect(res.headers['ratelimit-policy']).toBe('20;w=900');
      // GET under /auth is not part of the auth budget.
      await request(t.app).get('/api/v1/auth/anything').expect(404);
    } finally {
      await t.close();
    }
  });

  it('limits every method under /vault/recovery to 20 per 15 minutes per IP', async () => {
    const t = createTestApp({ rateLimit: true });
    try {
      const first = await statuses(20, () => request(t.app).get('/api/v1/vault/recovery/x'));
      expect(first.every((s) => s === 404)).toBe(true);
      await request(t.app).post('/api/v1/vault/recovery/request').expect(429);
    } finally {
      await t.close();
    }
  });

  it('limits all API routes to 300 per minute per IP', async () => {
    const t = createTestApp({ rateLimit: true });
    try {
      const ok = await statuses(300, () => request(t.app).get('/api/v1/health'));
      expect(ok.every((s) => s === 200)).toBe(true);
      const res = await request(t.app).get('/api/v1/health').expect(429);
      expect((res.body as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
      expect(res.headers['ratelimit-policy']).toBe('300;w=60');
    } finally {
      await t.close();
    }
  }, 30_000);

  it('is disabled in tests by default', async () => {
    const t = createTestApp();
    try {
      const all = await statuses(25, () => request(t.app).post('/api/v1/auth/login'));
      expect(all.includes(429)).toBe(false);
    } finally {
      await t.close();
    }
  });
});

describe('requireAuth', () => {
  const NOW = new Date('2026-06-01T12:00:00.000Z');
  const DAY = 24 * 3_600_000;
  const t = createTestApp({ now: NOW, routers: (deps) => [probeRouter(deps)] });
  let userId: string;

  beforeAll(async () => {
    await resetDb();
  });

  beforeEach(async () => {
    await resetDb();
    t.clock.set(NOW);
    userId = await insertUser(t.pool, 'rafi@example.test', {
      createdAt: new Date(NOW.getTime() - DAY),
    });
  });

  afterAll(async () => {
    await t.close();
  });

  const me = (authorization?: string): request.Test => {
    const req = request(t.app).get('/api/v1/__me');
    return authorization === undefined ? req : req.set('Authorization', authorization);
  };

  it('accepts a live session and exposes { userId, sessionId }', async () => {
    const { token, sessionId } = await insertSession(t.pool, userId, NOW);
    await me(`Bearer ${token}`).expect(200, { userId, sessionId });
    // RFC 6750: the scheme is case-insensitive.
    await me(`bearer ${token}`).expect(200);
  });

  it('401 when the Authorization header is missing', async () => {
    const res = await me().expect(401, UNAUTHORIZED);
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it.each([
    ['another scheme', 'Basic dXNlcjpwYXNz'],
    ['scheme only', 'Bearer'],
    ['two spaces', `Bearer  ${'a'.repeat(43)}`],
    ['42 chars', `Bearer ${'a'.repeat(42)}`],
    ['44 chars', `Bearer ${'a'.repeat(44)}`],
    ['base64 padding', `Bearer ${'a'.repeat(42)}=`],
    ['trailing data', `Bearer ${'a'.repeat(43)} extra`],
  ])('401 for a malformed header (%s)', async (_label, header) => {
    await me(header).expect(401, UNAUTHORIZED);
  });

  it('401 for a well-formed but unknown token', async () => {
    const res = await me(`Bearer ${'A'.repeat(43)}`).expect(401, UNAUTHORIZED);
    expect(res.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
  });

  it('401 for an expired session (expiry is checked against the injected clock)', async () => {
    const { token } = await insertSession(t.pool, userId, NOW, {
      createdAt: new Date(NOW.getTime() - 31 * DAY),
      expiresAt: new Date(NOW.getTime() + 60_000),
    });
    await me(`Bearer ${token}`).expect(200);
    t.clock.advance(60_000); // now === expires_at → expired
    await me(`Bearer ${token}`).expect(401, UNAUTHORIZED);
  });

  it('401 for a revoked session', async () => {
    const { token } = await insertSession(t.pool, userId, NOW, {
      revokedAt: new Date(NOW.getTime() - 1000),
    });
    await me(`Bearer ${token}`).expect(401, UNAUTHORIZED);
  });

  it('401 when the user’s email is not verified', async () => {
    const unverified = await insertUser(t.pool, 'nadia@example.test', {
      verified: false,
      createdAt: new Date(NOW.getTime() - DAY),
    });
    const { token } = await insertSession(t.pool, unverified, NOW);
    await me(`Bearer ${token}`).expect(401, UNAUTHORIZED);
  });

  it('touches last_used_at only when older than 10 minutes', async () => {
    const lastUsedAt = new Date(NOW.getTime() - 9 * 60_000);
    const { token, sessionId } = await insertSession(t.pool, userId, NOW, {
      createdAt: new Date(NOW.getTime() - DAY),
      lastUsedAt,
    });
    const lastUsed = async (): Promise<Date | undefined> => {
      const { rows } = await t.pool.query<{ last_used_at: Date }>(
        'SELECT last_used_at FROM sessions WHERE id = $1',
        [sessionId],
      );
      return rows[0]?.last_used_at;
    };

    await me(`Bearer ${token}`).expect(200);
    expect(await lastUsed()).toEqual(lastUsedAt); // 9 min old: untouched

    t.clock.advance(2 * 60_000); // now 11 min since last use
    await me(`Bearer ${token}`).expect(200);
    expect(await lastUsed()).toEqual(t.clock.now());
  });

  it('getAuth() on a route without requireAuth is a server error, not a 401', async () => {
    await request(t.app).get('/api/v1/__forgot-auth').expect(500);
  });
});
