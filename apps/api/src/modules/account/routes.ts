/** Account routes (TRD §8.2), mounted under `/api/v1`. `DELETE /me` arrives in plan step 1.13. */
import express, { type Router } from 'express';
import { withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { getAuth, requireAuth } from '../../middleware/require-auth.js';
import { loadUserDto } from './repo.js';

export function createAccountRouter(deps: ServiceDeps): Router {
  const router = express.Router();

  router.get('/me', requireAuth(deps), async (req, res) => {
    const { userId } = getAuth(req);
    // SECURITY: TRD §12.9 — `hasVault` reads vault_keys, so the query runs under RLS.
    res.status(200).json(await withUserTx(deps.pool, userId, (c) => loadUserDto(c, userId)));
  });

  return router;
}
