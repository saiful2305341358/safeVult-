// Vitest global setup for API tests: migrate the test database once per run (plan step 1.2).
import { runMigrations } from '../scripts/migrate.js';
import { testDatabaseEnv } from './test-env.js';

export default async function setup(): Promise<void> {
  const url = testDatabaseEnv().TEST_DATABASE_MIGRATION_URL;
  if (url === undefined) {
    throw new Error('TEST_DATABASE_MIGRATION_URL is not set: add it to apps/api/.env.');
  }
  try {
    await runMigrations({ databaseUrl: url, direction: 'up' });
  } catch (err) {
    // Name the likely cause; never print the URL (it contains a password).
    throw new Error(
      `Could not migrate the test database (is Postgres running? \`npm run db:up\`): ${String(err)}`,
      { cause: err },
    );
  }
}
