/** Vault items (Schema §5.6). Ciphertext only — the server never sees plaintext (TRD §12.1). */
import {
  AppError,
  LIMITS,
  type CreateItemBody,
  type UpdateItemBody,
  type VaultItemDTO,
} from '@securevault/shared';
import { withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import {
  countItems,
  deleteItem,
  insertItem,
  itemExists,
  listItems,
  lockUserItems,
  updateItem,
} from './repo.js';

/** AppFlow §8 copy where it exists; the rest is new sentence-case copy. */
export const ITEM_NOT_FOUND_MESSAGE = 'This login no longer exists.';
export const ITEM_VERSION_CONFLICT_MESSAGE = 'This login was changed elsewhere.';
export const ITEM_LIMIT_MESSAGE = 'You have reached the limit of 5,000 saved logins.';
export const ITEM_CONFLICT_MESSAGE = 'An item with this id already exists.';

type Deps = Pick<ServiceDeps, 'pool'>;

const notFound = (): AppError => new AppError('ITEM_NOT_FOUND', ITEM_NOT_FOUND_MESSAGE);

export async function getItems(deps: Deps, userId: string): Promise<VaultItemDTO[]> {
  return withUserTx(deps.pool, userId, (c) => listItems(c, userId));
}

export async function createItem(
  deps: Deps,
  userId: string,
  body: CreateItemBody,
): Promise<VaultItemDTO> {
  return withUserTx(deps.pool, userId, async (c) => {
    await lockUserItems(c, userId);
    if ((await countItems(c, userId)) >= LIMITS.maxItemsPerUser) {
      throw new AppError('ITEM_LIMIT_REACHED', ITEM_LIMIT_MESSAGE, {
        limit: LIMITS.maxItemsPerUser,
      });
    }
    const item = await insertItem(c, userId, body);
    if (item === null) throw new AppError('CONFLICT', ITEM_CONFLICT_MESSAGE);
    return item;
  });
}

export async function changeItem(
  deps: Deps,
  userId: string,
  id: string,
  body: UpdateItemBody,
): Promise<VaultItemDTO> {
  return withUserTx(deps.pool, userId, async (c) => {
    const item = await updateItem(c, userId, id, body);
    if (item !== null) return item;
    if (await itemExists(c, userId, id)) {
      throw new AppError('VERSION_CONFLICT', ITEM_VERSION_CONFLICT_MESSAGE);
    }
    throw notFound();
  });
}

export async function removeItem(deps: Deps, userId: string, id: string): Promise<void> {
  const deleted = await withUserTx(deps.pool, userId, (c) => deleteItem(c, userId, id));
  if (!deleted) throw notFound();
}
