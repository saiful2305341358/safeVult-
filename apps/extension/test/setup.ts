// Component-test setup (TRD §14): jest-dom matchers + Testing Library cleanup between tests.
// Some files (e.g. manifest.test.ts) run in the node environment: DOM-only parts are guarded.
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach } from 'vitest';
import { installFakeExtras, resetFakeExtras } from './fake-extras.js';

// Fake-browser gaps (webRequest, cookies) for every extension test.
installFakeExtras();
beforeEach(() => {
  resetFakeExtras();
});

if (typeof window !== 'undefined') {
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
  });

  // jsdom lacks matchMedia; theme code and components only need the basic API.
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
  }
}
