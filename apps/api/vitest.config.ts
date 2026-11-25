import { defineProject } from 'vitest/config';
import { testDatabaseEnv } from './test/test-env.js';

export default defineProject({
  test: {
    name: 'api',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: testDatabaseEnv(),
    // Migrates securevault_test once per run; tests then use resetDb() for isolation.
    globalSetup: ['test/global-setup.ts'],
    // Test files share one database: run them one at a time so resetDb() can't race.
    fileParallelism: false,
  },
});
