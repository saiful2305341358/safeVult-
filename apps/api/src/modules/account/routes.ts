/** Account routes (TRD §8.2), mounted under `/api/v1`. */
import { deleteAccountBodySchema, type DeleteAccountBody } from '@securevault/shared';
import express, { type Router } from 'express';
import type { ServiceDeps } from '../../deps.js';
import { getAuth, requireAuth } from '../../middleware/require-auth.js';
import { validate } from '../../middleware/validate.js';
import { deleteAccount, getMe } from './service.js';

export function createAccountRouter(deps: ServiceDeps): Router {
  const router = express.Router();

  router.get('/me', requireAuth(deps), async (req, res) => {
    res.status(200).json(await getMe(deps, getAuth(req).userId));
  });

  router.delete('/me', requireAuth(deps), validate(deleteAccountBodySchema), async (req, res) => {
    await deleteAccount(deps, getAuth(req).userId, req.body as DeleteAccountBody);
    res.status(204).end();
  });

  return router;
}
