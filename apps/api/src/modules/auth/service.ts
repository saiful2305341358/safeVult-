/** Auth use cases (Schema §5). */
import type { RegisterBody } from '@securevault/shared';
import { withTx } from '../../db/tx.js';
import type { ServiceDeps } from '../../deps.js';
import { hashPassword } from '../../lib/passwords.js';
import { deliverCode, issueCode, type IssuedCode } from './email-codes.js';
import {
  findUserByEmailForUpdate,
  insertUnverifiedUser,
  updatePasswordHash,
  type UserRow,
} from './repo.js';

/**
 * POST /auth/register (Schema §5.1). The caller always answers 202 `{}`; nothing observable
 * says whether the email was new, unverified, or already verified (TRD §12.14):
 *   - new email          → create unverified user, issue + email a verify_email code
 *   - existing unverified → replace the password hash, issue + email a fresh code
 *                           (60 s cooldown → RATE_LIMITED, nothing changed)
 *   - existing verified  → no change, no email
 * The bcrypt hash is computed on every path so all three take about the same time, and email
 * delivery happens after commit without blocking the response.
 */
export async function register(deps: ServiceDeps, body: RegisterBody): Promise<void> {
  // SECURITY: TRD §12.14 — always pay the bcrypt cost, even when the result is discarded.
  const passwordHash = await hashPassword(body.password);

  const issued = await withTx(deps.pool, async (client): Promise<IssuedCode | undefined> => {
    const now = deps.clock.now();
    let user: UserRow | undefined = await findUserByEmailForUpdate(client, body.email);
    if (user === undefined) {
      const created = await insertUnverifiedUser(client, body.email, passwordHash, now);
      if (created !== undefined) return issueCode(client, deps, created, 'verify_email');
      // Lost a race with a concurrent registration: continue as an existing user.
      user = await findUserByEmailForUpdate(client, body.email);
      if (user === undefined) throw new Error('user vanished during registration');
    }
    if (user.verified) return undefined; // Schema §5.1: do nothing visible.

    // Cooldown is checked inside issueCode; on RATE_LIMITED the transaction rolls back, so the
    // password hash is not replaced either.
    const code = await issueCode(client, deps, user, 'verify_email');
    await updatePasswordHash(client, user.id, passwordHash);
    return code;
  });

  // Only after COMMIT: never email a code that was rolled back.
  if (issued !== undefined) deliverCode(deps, issued);
}
