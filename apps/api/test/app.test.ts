import { AppError } from '@securevault/shared';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { captureLogger, testConfig } from './helpers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const GENERIC_500 = {
  error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
};

/** Routes that fail on purpose, to exercise the error handler. */
function failingRoutes(): express.Router {
  const router = express.Router();
  router.get('/boom-sync', () => {
    throw new Error('db password=hunter2 at Pool.connect');
  });
  router.get('/boom-async', async () => {
    await Promise.resolve();
    throw new TypeError('secret internals: token=abc123');
  });
  router.get('/locked', () => {
    throw new AppError('ACCOUNT_LOCKED', 'Too many failed attempts.', { retryAfterSeconds: 900 });
  });
  router.post('/echo', (req, res) => {
    res.json({ received: req.body as unknown });
  });
  return router;
}

function buildApp(): ReturnType<typeof captureLogger> & { app: ReturnType<typeof createApp> } {
  const capture = captureLogger();
  const app = createApp({
    config: testConfig(),
    logger: capture.logger,
    routers: [failingRoutes()],
  });
  return { ...capture, app };
}

describe('GET /api/v1/health', () => {
  it('returns 200 {status:"ok"} as JSON', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['content-type']).toMatch(/^application\/json/);
  });

  it('sends security headers, no-store, a request id, and no X-Powered-By', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('ignores a client-supplied request id', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/health').set('X-Request-Id', 'attacker-chosen');
    expect(res.headers['x-request-id']).toMatch(UUID);
  });
});

describe('unknown routes', () => {
  it.each([
    ['GET', '/api/v1/nope'],
    ['POST', '/api/v1/vault/items/whatever'],
    ['GET', '/'],
    ['DELETE', '/api/v2/health'],
  ])('%s %s → 404 NOT_FOUND error JSON', async (method, path) => {
    const { app } = buildApp();
    const res = await request(app)[method.toLowerCase() as 'get' | 'post' | 'delete'](path);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });
});

describe('error handling (TRD §8.3)', () => {
  it.each(['/api/v1/boom-sync', '/api/v1/boom-async'])(
    'a thrown error at %s → 500 INTERNAL_ERROR without stack or details',
    async (path) => {
      const { app, lines } = buildApp();
      const res = await request(app).get(path);
      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERIC_500);
      expect(res.text).not.toMatch(/stack|hunter2|abc123|at Pool|Error:/);

      // The cause is logged server-side with the request id for debugging.
      const logged = lines().find((l) => l.msg === 'unhandled error');
      expect(logged).toBeDefined();
      expect(logged?.reqId).toBe(res.headers['x-request-id']);
    },
  );

  it('maps AppError to its status, code, message, and details', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/v1/locked');
    expect(res.status).toBe(423);
    expect(res.body).toEqual({
      error: {
        code: 'ACCOUNT_LOCKED',
        message: 'Too many failed attempts.',
        details: { retryAfterSeconds: 900 },
      },
    });
  });

  it('rejects malformed JSON with 400 VALIDATION_ERROR', async () => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON.' },
    });
  });

  it('accepts a 64 KB body and rejects a larger one with 413 VALIDATION_ERROR', async () => {
    const { app } = buildApp();
    const fits = JSON.stringify({ data: 'x'.repeat(64 * 1024 - 20) });
    expect(Buffer.byteLength(fits)).toBeLessThanOrEqual(64 * 1024);
    const ok = await request(app)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send(fits);
    expect(ok.status).toBe(200);

    const tooBig = JSON.stringify({ data: 'x'.repeat(64 * 1024) });
    const res = await request(app)
      .post('/api/v1/echo')
      .set('Content-Type', 'application/json')
      .send(tooBig);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'Request body is too large.' },
    });
  });
});

describe('request logging (TRD §8.4)', () => {
  it('logs method, path, status, route, id — never headers, query, or bodies', async () => {
    const { app, lines, raw } = buildApp();
    await request(app)
      .post('/api/v1/echo?email=someone@example.com')
      .set('Authorization', 'Bearer super-secret-session-token')
      .set('Cookie', 'sid=secret-cookie-value')
      .send({ email: 'someone@example.com', password: 'CorrectHorseBattery9!' });

    const entry = lines().find((l) => l.msg === 'request completed');
    expect(entry).toMatchObject({
      req: { method: 'POST', path: '/api/v1/echo' },
      res: { statusCode: 200 },
      route: '/api/v1/echo',
    });
    expect(typeof entry?.responseTime).toBe('number');

    const output = raw();
    for (const secret of [
      'super-secret-session-token',
      'secret-cookie-value',
      'CorrectHorseBattery9!',
      'someone@example.com',
    ]) {
      expect(output).not.toContain(secret);
    }
  });

  it('redacts credentials even if a log call includes them directly', () => {
    const { logger, raw } = captureLogger();
    logger.info({ req: { headers: { authorization: 'Bearer leak', cookie: 'c=leak' } } }, 'x');
    logger.info({ body: { password: 'leak-pw', token: 'leak-token' } }, 'y');
    expect(raw()).not.toMatch(/leak/);
    expect(raw()).toContain('[REDACTED]');
  });
});
