/** Vault key management (Schema §5.4). Ciphertext and wrapped keys only — TRD §12.1–12.2. */
import {
  AppError,
  type CreateVaultKeysBody,
  type UpdateMasterKeysBody,
  type UpdateRecoveryKeysBody,
  type VaultKeysDTO,
} from '@securevault/shared';
import { withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { insertKeys, keysExist, selectKeys, updateMasterKeys, updateRecoveryKeys } from './repo.js';

export const VAULT_NOT_FOUND_MESSAGE = 'No vault exists for this account yet.';
export const VAULT_EXISTS_MESSAGE = 'A vault already exists for this account.';
export const KEYS_VERSION_CONFLICT_MESSAGE =
  'Your vault keys were changed elsewhere. Reload and try again.';

export const vaultNotFound = (): AppError =>
  new AppError('VAULT_NOT_FOUND', VAULT_NOT_FOUND_MESSAGE);

type Deps = Pick<ServiceDeps, 'pool' | 'clock'>;

export async function getKeys(deps: Deps, userId: string): Promise<VaultKeysDTO> {
  const keys = await withUserTx(deps.pool, userId, (c) => selectKeys(c, userId));
  if (keys === null) throw vaultNotFound();
  return keys;
}

export async function createKeys(
  deps: Deps,
  userId: string,
  body: CreateVaultKeysBody,
): Promise<VaultKeysDTO> {
  const keys = await withUserTx(deps.pool, userId, (c) =>
    insertKeys(c, userId, body, deps.clock.now()),
  );
  if (keys === null) throw new AppError('VAULT_EXISTS', VAULT_EXISTS_MESSAGE);
  return keys;
}

export async function changeMasterKeys(
  deps: Deps,
  userId: string,
  body: UpdateMasterKeysBody,
): Promise<VaultKeysDTO> {
  return withUserTx(deps.pool, userId, async (c) => {
    const keys = await updateMasterKeys(c, userId, body, body.keyVersion);
    if (keys !== null) return keys;
    if (await keysExist(c, userId)) {
      throw new AppError('VERSION_CONFLICT', KEYS_VERSION_CONFLICT_MESSAGE);
    }
    throw vaultNotFound();
  });
}

export async function replaceRecoveryKeys(
  deps: Deps,
  userId: string,
  body: UpdateRecoveryKeysBody,
): Promise<VaultKeysDTO> {
  const keys = await withUserTx(deps.pool, userId, (c) =>
    updateRecoveryKeys(c, userId, body, deps.clock.now()),
  );
  if (keys === null) throw vaultNotFound();
  return keys;
}
