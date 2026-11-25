/**
 * Test-database URLs: process env wins, then apps/api/.env, then the committed .env.example
 * defaults (local Docker, dev-only passwords). Only TEST_* keys are read so development
 * settings never leak into tests. Used by vitest.config.ts and test/global-setup.ts.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const KEYS = ['TEST_DATABASE_URL', 'TEST_DATABASE_MIGRATION_URL'] as const;
export type TestEnvKey = (typeof KEYS)[number];

export function testDatabaseEnv(): Partial<Record<TestEnvKey, string>> {
  const file = ['.env', '.env.example']
    .map((name) => join(import.meta.dirname, '..', name))
    .find((path) => existsSync(path));
  const fromFile = file === undefined ? {} : parseEnv(readFileSync(file, 'utf8'));
  const env: Partial<Record<TestEnvKey, string>> = {};
  for (const key of KEYS) {
    const value = process.env[key] ?? fromFile[key];
    if (value !== undefined && value !== '') env[key] = value;
  }
  return env;
}

/** Read a test URL inside a test worker (forwarded by vitest.config.ts `test.env`). */
export function requireTestEnv(key: TestEnvKey): string {
  const value = process.env[key];
  if (value === undefined || value === '') {
    throw new Error(`${key} is not set: add it to apps/api/.env (see .env.example).`);
  }
  return value;
}
