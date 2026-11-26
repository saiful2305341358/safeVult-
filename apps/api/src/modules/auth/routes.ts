/** Auth routes (TRD §8.2), mounted under `/api/v1`. */
import {
  loginBodySchema,
  registerBodySchema,
  resendCodeBodySchema,
  verifyEmailBodySchema,
  type LoginBody,
  type RegisterBody,
  type ResendCodeBody,
  type VerifyEmailBody,
} from '@securevault/shared';
import express, { type Router } from 'express';
import type { ServiceDeps } from '../../deps.js';
import { getAuth, requireAuth } from '../../middleware/require-auth.js';
import { validate } from '../../middleware/validate.js';
import { login, logout, register, resendCode, verifyEmail } from './service.js';

export function createAuthRouter(deps: ServiceDeps): Router {
  const router = express.Router();

  // Rate limited by the POST /auth/* limiter mounted in app.ts (20 / 15 min / IP).
  router.post('/auth/register', validate(registerBodySchema), async (req, res) => {
    await register(deps, req.body as RegisterBody);
    // Same status and body for new, unverified, and verified emails (TRD §12.14).
    res.status(202).json({});
  });

  router.post('/auth/verify-email', validate(verifyEmailBodySchema), async (req, res) => {
    res
      .status(200)
      .json(await verifyEmail(deps, req.body as VerifyEmailBody, req.get('user-agent')));
  });

  router.post('/auth/resend-code', validate(resendCodeBodySchema), async (req, res) => {
    await resendCode(deps, req.body as ResendCodeBody);
    // Same answer whether or not the email has an account (TRD §12.14).
    res.status(202).json({});
  });

  router.post('/auth/login', validate(loginBodySchema), async (req, res) => {
    res.status(200).json(await login(deps, req.body as LoginBody, req.get('user-agent')));
  });

  router.post('/auth/logout', requireAuth(deps), async (req, res) => {
    await logout(deps, getAuth(req).sessionId);
    res.status(204).end();
  });

  return router;
}
