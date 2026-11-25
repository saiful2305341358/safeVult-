/**
 * PostgreSQL connection pool for the running API. Always the **app role** (`DATABASE_URL`,
 * NOBYPASSRLS) — never the migration owner — so vault tables stay behind RLS (Schema §2, §4).
 */
import pg from 'pg';
import type { Logger } from '../logger.js';

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;

export interface CreatePoolOptions {
  connectionString: string;
  logger?: Logger;
  /** Maximum clients; tests use 1 to observe connection reuse. */
  max?: number;
}

export function createPool({ connectionString, logger, max = 10 }: CreatePoolOptions): Pool {
  const pool = new pg.Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'securevault-api',
  });
  // An idle client can error (e.g. server restart); without a listener this crashes the process.
  // Log the message only — pg errors never include the connection string (TRD §12.2, §12.15).
  pool.on('error', (err) => {
    logger?.error({ err: { name: err.name, message: err.message } }, 'idle database client error');
  });
  return pool;
}
