import { defineProject } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineProject({
  // Resolves WXT auto-imports, `#imports`, and mocks `browser` with @webext-core/fake-browser.
  // `root` pinned so WXT finds entrypoints/ when Vitest runs from the repo root.
  plugins: [WxtVitest({ root: import.meta.dirname })],
  test: {
    name: 'extension',
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    // Builds the extension once so test/manifest.test.ts can read .output/chrome-mv3.
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup.ts'],
    // Load the real content-widget CSS (imported with `?inline`) so tests see what ships.
    css: { include: [/src\/content\/ui\/content\.css/] },
  },
});
