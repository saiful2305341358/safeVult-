/**
 * Transaction helpers (Schema §4.1). Every vault-table query runs inside `withUserTx`, which
 * scopes RLS to one user for exactly one transaction.
 */
import { AppError } from '@securevault/shared';
import type { Pool, PoolClient } from './pool.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Run `fn` in a transaction on one pooled client: COMMIT on success, ROLLBACK on error. */
export async function withTx<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  // pg-pool only listens for errors on *idle* clients. If the connection dies while checked out,
  // the client emits 'error'; unhandled, that would crash the process. The pending query rejects
  // on its own, so just mark the client as unusable.
  const onError = (): void => {
    broken = true;
  };
  client.on('error', onError);
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection is unusable (e.g. terminated): discard it instead of returning it.
      broken = true;
    }
    throw err;
  } finally {
    client.off('error', onError);
    client.release(broken);
  }
}

/**
 * Run `fn` in a transaction with `app.user_id` set for RLS. The setting is transaction-local,
 * so a pooled connection never carries one user's id into another request.
 */
export async function withUserTx<T>(
  pool: Pool,
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  // Fail before touching the DB: a malformed id would only error later inside the policy cast.
  if (!UUID.test(userId)) throw new AppError('INTERNAL_ERROR', 'Invalid user id for transaction.');
  return withTx(pool, async (client) => {
    // SECURITY: TRD §12.9 — scope every vault query to this user via RLS.
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]); // true = LOCAL to this tx
    return fn(client);
  });
}
