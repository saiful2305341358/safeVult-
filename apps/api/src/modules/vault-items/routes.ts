/** Vault item routes (TRD §8.2), mounted under `/api/v1`; all require auth. */
import {
  createItemBodySchema,
  itemIdParamsSchema,
  updateItemBodySchema,
  type CreateItemBody,
  type UpdateItemBody,
} from '@securevault/shared';
import express, { type Request, type Router } from 'express';
import type { ServiceDeps } from '../../deps.js';
import { getAuth, requireAuth } from '../../middleware/require-auth.js';
import { validate } from '../../middleware/validate.js';
import { changeItem, createItem, getItems, removeItem } from './service.js';

const itemId = (req: Request): string => (req.params as { id: string }).id;

export function createVaultItemsRouter(deps: ServiceDeps): Router {
  const router = express.Router();
  const auth = requireAuth(deps);

  router.get('/vault/items', auth, async (req, res) => {
    res.status(200).json({ items: await getItems(deps, getAuth(req).userId) });
  });

  router.post('/vault/items', auth, validate(createItemBodySchema), async (req, res) => {
    res.status(201).json(await createItem(deps, getAuth(req).userId, req.body as CreateItemBody));
  });

  router.put(
    '/vault/items/:id',
    auth,
    validate(itemIdParamsSchema, 'params'),
    validate(updateItemBodySchema),
    async (req, res) => {
      res
        .status(200)
        .json(await changeItem(deps, getAuth(req).userId, itemId(req), req.body as UpdateItemBody));
    },
  );

  router.delete(
    '/vault/items/:id',
    auth,
    validate(itemIdParamsSchema, 'params'),
    async (req, res) => {
      await removeItem(deps, getAuth(req).userId, itemId(req));
      res.status(204).end();
    },
  );

  return router;
}
