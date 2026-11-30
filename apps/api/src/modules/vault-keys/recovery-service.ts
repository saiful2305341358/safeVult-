/**
 * Vault recovery — forgot Master Password (Schema §5.5). The server only ever returns the
 * *recovery-wrapped* DEK; unwrapping needs the user's offline Recovery Key (TRD §12.2).
 */
import {
  AppError,
  type RecoveryCompleteBody,
  type RecoveryVerifyResponse,
  type VaultKeysDTO,
} from '@securevault/shared';
import { withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { checkCode, deliverCode, issueCode, type IssuedCode } from '../auth/email-codes.js';
import { consumeRecoveryGrant, createRecoveryGrant } from '../auth/recovery-grants.js';
import { findUserByIdForUpdate } from '../auth/repo.js';
import { keysExist, selectRecoveryWrapper, updateMasterKeys } from './repo.js';
import { vaultNotFound } from './service.js';

/** AppFlow §8 copy. */
export const RECOVERY_GRANT_EXPIRED_MESSAGE = 'This recovery session expired. Start again.';

/** POST /vault/recovery/request → email a `recover_vault` code (60 s cooldown applies). */
export async function requestRecovery(deps: ServiceDeps, userId: string): Promise<void> {
  const issued = await withUserTx(deps.pool, userId, async (c): Promise<IssuedCode> => {
    const user = await findUserByIdForUpdate(c, userId);
    if (user === undefined) throw new AppError('UNAUTHORIZED', 'Authentication required.');
    if (!(await keysExist(c, userId))) throw vaultNotFound();
    return issueCode(c, deps, user, 'recover_vault');
  });
  deliverCode(deps, issued);
}

type VerifyOutcome = { ok: true; result: RecoveryVerifyResponse } | { ok: false; error: AppError };

/** POST /vault/recovery/verify → grant + recovery wrapper. */
export async function verifyRecovery(
  deps: ServiceDeps,
  userId: string,
  code: string,
): Promise<RecoveryVerifyResponse> {
  const outcome = await withUserTx(deps.pool, userId, async (c): Promise<VerifyOutcome> => {
    await findUserByIdForUpdate(c, userId);
    const wrapper = await selectRecoveryWrapper(c, userId);
    if (wrapper === null) return { ok: false, error: vaultNotFound() };
    const check = await checkCode(c, deps, userId, 'recover_vault', code);
    if (!check.ok) return check;
    const grant = await createRecoveryGrant(c, userId, deps.clock.now());
    return { ok: true, result: { grant, ...wrapper } };
  });
  // Thrown after COMMIT so a wrong attempt is counted (see checkCode).
  if (!outcome.ok) throw outcome.error;
  return outcome.result;
}

/** POST /vault/recovery/complete → new master wrapper; grant consumed in the same transaction. */
export async function completeRecovery(
  deps: ServiceDeps,
  userId: string,
  body: RecoveryCompleteBody,
): Promise<VaultKeysDTO> {
  return withUserTx(deps.pool, userId, async (c) => {
    if (!(await consumeRecoveryGrant(c, userId, body.grant, deps.clock.now()))) {
      throw new AppError('RECOVERY_GRANT_EXPIRED', RECOVERY_GRANT_EXPIRED_MESSAGE);
    }
    const keys = await updateMasterKeys(c, userId, body, null);
    if (keys === null) throw vaultNotFound(); // rolls back: the grant stays unused
    return keys;
  });
}
