/**
 * Playwright E2E (TRD §14, plan 4.1). Chromium with the built extension in a persistent context;
 * an API on the **test** database (port 8081, migrated first); the fixture site on :5174–5176;
 * Mailpit (`npm run db:up`) for email codes. Run: `npm run test:e2e`.
 *
 * Browser: Playwright's Chromium (`npx playwright install chromium`), or set SV_E2E_CHROMIUM to
 * a Chromium binary.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { defineConfig } from '@playwright/test';
import { API_LOG_FILE, E2E_API_BASE_URL, E2E_API_PORT, FIXTURE_ORIGIN } from './ports.js';

const API_DIR = join(import.meta.dirname, '..', '..', 'api');

function apiTestDatabaseUrl(): string {
  let env: Record<string, string | undefined>;
  try {
    env = parseEnv(readFileSync(join(API_DIR, '.env'), 'utf8'));
  } catch {
    throw new Error(
      'apps/api/.env is missing: copy apps/api/.env.example (E2E reads TEST_DATABASE_URL).',
    );
  }
  const url = process.env.TEST_DATABASE_URL ?? env.TEST_DATABASE_URL;
  if (url === undefined || url === '')
    throw new Error('TEST_DATABASE_URL is not set in apps/api/.env.');
  return url;
}

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // One browser at a time: every test launches Chromium with the extension, and the API's
  // auth rate limit (20 req / 15 min / IP) is shared by all tests in a run.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './global-setup.ts',
  use: { trace: 'off' },
  webServer: [
    {
      // Fresh API process per run (in-memory rate limits start empty) on the test database.
      // Its output is also written to API_LOG_FILE (production log level) for the canary scan.
      command: `npx tsx --env-file=.env scripts/migrate.ts up --test && npx tsx --env-file=.env src/server.ts 2>&1 | tee "${API_LOG_FILE}"`,
      cwd: API_DIR,
      url: `${E2E_API_BASE_URL}/health`,
      env: {
        PORT: String(E2E_API_PORT),
        DATABASE_URL: apiTestDatabaseUrl(),
        NODE_ENV: 'test',
        LOG_LEVEL: 'info',
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'npx tsx e2e/fixture-server.ts',
      cwd: join(import.meta.dirname, '..'),
      url: `${FIXTURE_ORIGIN}/health`,
      reuseExistingServer: false,
    },
  ],
});
