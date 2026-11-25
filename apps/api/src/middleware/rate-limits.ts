/**
 * Rate limits (TRD §8.4): express-rate-limit with the in-memory store, keyed by client IP
 * (`req.ip`, which honours `trust proxy` only behind our TLS proxy).
 *   - global: 300 requests / minute / IP on every `/api/v1` route
 *   - auth: 20 requests / 15 minutes / IP on `POST /auth/*` and on `/vault/recovery/*`
 * Per-email throttling is separate (60 s code cooldown, Schema §5.1).
 */
import { AppError, AUTH } from '@securevault/shared';
import type { RequestHandler } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';

export interface RateLimitOptions {
  /** Tests turn limits off except where they test them (plan step 1.7). Default: on. */
  enabled?: boolean;
}

export interface RateLimits {
  global: RequestHandler;
  /** Applies to POST requests under `/auth`. */
  authPost: RequestHandler;
  /** Applies to every request under `/vault/recovery`. */
  recovery: RequestHandler;
}

/** Copy from 02_AppFlow §8 (`RATE_LIMITED`). */
export const RATE_LIMITED_MESSAGE = 'Too many attempts. Try again in a minute.';

const MINUTE_MS = 60_000;

/** Respond in the standard error format (TRD §8.3) via the error handler. */
const rateLimited: Options['handler'] = (_req, res, next, options) => {
  // express-rate-limit sets Retry-After (seconds) before calling the handler.
  const header = Number(res.getHeader('Retry-After'));
  const retryAfterSeconds =
    Number.isFinite(header) && header > 0 ? header : Math.ceil(options.windowMs / 1000);
  next(new AppError('RATE_LIMITED', RATE_LIMITED_MESSAGE, { retryAfterSeconds }));
};

function limiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimited,
  });
}

const passThrough: RequestHandler = (_req, _res, next) => {
  next();
};

export function createRateLimits({ enabled = true }: RateLimitOptions = {}): RateLimits {
  if (!enabled) return { global: passThrough, authPost: passThrough, recovery: passThrough };
  const auth = limiter(15 * MINUTE_MS, AUTH.rateLimitAuthPer15Min);
  return {
    global: limiter(MINUTE_MS, AUTH.rateLimitGlobalPerMinute),
    // One budget per IP shared by sign-in, registration, codes, and resets.
    authPost: (req, res, next) => {
      if (req.method === 'POST') {
        void auth(req, res, next);
        return;
      }
      next();
    },
    recovery: limiter(15 * MINUTE_MS, AUTH.rateLimitAuthPer15Min),
  };
}
