/** Vault key routes (TRD §8.2), mounted under `/api/v1`; all require auth. */
import {
  createVaultKeysBodySchema,
  recoveryCompleteBodySchema,
  recoveryVerifyBodySchema,
  type RecoveryCompleteBody,
  type RecoveryVerifyBody,
  updateMasterKeysBodySchema,
  updateRecoveryKeysBodySchema,
  type CreateVaultKeysBody,
  type UpdateMasterKeysBody,
  type UpdateRecoveryKeysBody,
} from '@securevault/shared';
import express, { type Router } from 'express';
import type { ServiceDeps } from '../../deps.js';
import { getAuth, requireAuth } from '../../middleware/require-auth.js';
import { validate } from '../../middleware/validate.js';
import { completeRecovery, requestRecovery, verifyRecovery } from './recovery-service.js';
import { changeMasterKeys, createKeys, getKeys, replaceRecoveryKeys } from './service.js';

export function createVaultKeysRouter(deps: ServiceDeps): Router {
  const router = express.Router();
  const auth = requireAuth(deps);

  router.get('/vault/keys', auth, async (req, res) => {
    res.status(200).json(await getKeys(deps, getAuth(req).userId));
  });

  router.post('/vault/keys', auth, validate(createVaultKeysBodySchema), async (req, res) => {
    res
      .status(201)
      .json(await createKeys(deps, getAuth(req).userId, req.body as CreateVaultKeysBody));
  });

  router.put('/vault/keys/master', auth, validate(updateMasterKeysBodySchema), async (req, res) => {
    res
      .status(200)
      .json(await changeMasterKeys(deps, getAuth(req).userId, req.body as UpdateMasterKeysBody));
  });

  router.put(
    '/vault/keys/recovery',
    auth,
    validate(updateRecoveryKeysBodySchema),
    async (req, res) => {
      res
        .status(200)
        .json(
          await replaceRecoveryKeys(deps, getAuth(req).userId, req.body as UpdateRecoveryKeysBody),
        );
    },
  );

  router.post('/vault/recovery/request', auth, async (req, res) => {
    await requestRecovery(deps, getAuth(req).userId);
    res.status(202).json({});
  });

  router.post(
    '/vault/recovery/verify',
    auth,
    validate(recoveryVerifyBodySchema),
    async (req, res) => {
      const { code } = req.body as RecoveryVerifyBody;
      res.status(200).json(await verifyRecovery(deps, getAuth(req).userId, code));
    },
  );

  router.post(
    '/vault/recovery/complete',
    auth,
    validate(recoveryCompleteBodySchema),
    async (req, res) => {
      res
        .status(200)
        .json(await completeRecovery(deps, getAuth(req).userId, req.body as RecoveryCompleteBody));
    },
  );

  return router;
}
