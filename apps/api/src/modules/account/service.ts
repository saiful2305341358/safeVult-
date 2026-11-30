/** Account use cases (Schema §5.7). */
import { AppError, type DeleteAccountBody, type UserDTO } from '@securevault/shared';
import { withUserTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { verifyPassword } from '../../lib/passwords.js';
import { INVALID_CREDENTIALS_MESSAGE } from '../auth/service.js';
import { deleteUser, findPasswordHash, loadUserDto } from './repo.js';

/** GET /me — `hasVault` reads vault_keys, so the query runs under RLS (TRD §12.9). */
export async function getMe(deps: ServiceDeps, userId: string): Promise<UserDTO> {
  return withUserTx(deps.pool, userId, (client) => loadUserDto(client, userId));
}

/**
 * DELETE /me (Schema §5.7): the account password must match (bcrypt), then the user row and,
 * by cascade, all of their data are deleted → 204. A wrong password → 401 INVALID_CREDENTIALS.
 * Wrong passwords here don't feed the login lockout: the caller already holds a valid session.
 */
export async function deleteAccount(
  deps: ServiceDeps,
  userId: string,
  body: DeleteAccountBody,
): Promise<void> {
  const hash = await findPasswordHash(deps.pool, userId);
  // bcrypt runs outside the transaction (no row lock held for its ~250 ms).
  if (!(await verifyPassword(body.password, hash ?? null))) {
    throw new AppError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
  }
  // SECURITY: TRD §12.9 — vault rows are deleted by cascade; scope the transaction to the user.
  await withUserTx(deps.pool, userId, (client) => deleteUser(client, userId));
}
