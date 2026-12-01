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
      // TRD §14 coverage gates (lines); `npm run test:coverage` fails below them.
      thresholds: {
        'packages/crypto/src/**': { lines: 90 },
        'apps/api/src/**': { lines: 80 },
        'apps/extension/src/background/**': { lines: 70 },
      },
    },
  },
});
