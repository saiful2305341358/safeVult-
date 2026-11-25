import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { defineProject } from 'vitest/config';

/**
 * Test-database URLs for API tests: process env wins, then apps/api/.env, then the committed
 * .env.example defaults (local Docker, dev-only passwords). Only TEST_* keys are forwarded so
 * development settings never leak into tests.
 */
function testDatabaseEnv(): Record<string, string> {
  const file = ['.env', '.env.example']
    .map((name) => join(import.meta.dirname, name))
    .find((path) => existsSync(path));
  const fromFile = file === undefined ? {} : parseEnv(readFileSync(file, 'utf8'));
  const env: Record<string, string> = {};
  for (const key of ['TEST_DATABASE_URL', 'TEST_DATABASE_MIGRATION_URL']) {
    const value = process.env[key] ?? fromFile[key];
    if (value !== undefined && value !== '') env[key] = value;
  }
  return env;
}

export default defineProject({
  test: {
    name: 'api',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: testDatabaseEnv(),
  },
});
