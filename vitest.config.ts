import { defineConfig } from 'vitest/config';

// Root config: one Vitest project per workspace (TRD §3.1, §14).
// API tests need `npm run db:up` once database steps land (Phase 1).
export default defineConfig({
  test: {
    projects: [
      'packages/shared/vitest.config.ts',
      'packages/crypto/vitest.config.ts',
      'apps/api/vitest.config.ts',
      'apps/extension/vitest.config.ts',
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.{ts,tsx}'],
      exclude: ['**/*.d.ts', '**/*.generated.*'],
      reporter: ['text', 'html'],
      reportsDirectory: 'coverage',
    },
  },
});
