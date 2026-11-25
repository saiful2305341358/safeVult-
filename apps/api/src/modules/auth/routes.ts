/** Auth routes (TRD §8.2), mounted under `/api/v1`. */
import { registerBodySchema, type RegisterBody } from '@securevault/shared';
import express, { type Router } from 'express';
import type { ServiceDeps } from '../../deps.js';
import { validate } from '../../middleware/validate.js';
import { register } from './service.js';

export function createAuthRouter(deps: ServiceDeps): Router {
  const router = express.Router();

  // Rate limited by the POST /auth/* limiter mounted in app.ts (20 / 15 min / IP).
  router.post('/auth/register', validate(registerBodySchema), async (req, res) => {
    await register(deps, req.body as RegisterBody);
    // Same status and body for new, unverified, and verified emails (TRD §12.14).
    res.status(202).json({});
  });

  return router;
}
