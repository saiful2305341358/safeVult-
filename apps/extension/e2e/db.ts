/**
 * Read-only checks against Postgres for E2E assertions, through `docker compose exec` as the
 * superuser (bypasses RLS on purpose: the test inspects what the server actually stored).
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');

/** Run one SQL statement; returns unaligned, tuples-only output. Values are bound with psql -v. */
export function psql(database: string, sql: string, vars: Record<string, string> = {}): string {
  const args = ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', database];
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`);
  args.push('-At', '-v', 'ON_ERROR_STOP=1');
  return execFileSync('docker', args, { cwd: ROOT, input: sql, encoding: 'utf8' }).trim();
}

export const TEST_DB = 'securevault_test';
export const DEV_DB = 'securevault';
