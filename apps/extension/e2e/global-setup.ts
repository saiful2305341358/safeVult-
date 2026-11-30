/**
 * Build the extension for E2E (TRD §14): production bundle (`NODE_ENV=production`, so dev-only
 * screens and logs are absent like in the real build) pointed at the E2E API, written to
 * `.output/chrome-mv3-e2e` so it never replaces the normal build.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { E2E_API_BASE_URL } from './ports.js';

export const E2E_EXTENSION_DIR = join(import.meta.dirname, '..', '.output', 'chrome-mv3-e2e');

export default function globalSetup(): void {
  execFileSync('npx', ['wxt', 'build', '--mode', 'e2e'], {
    cwd: join(import.meta.dirname, '..'),
    env: { ...process.env, NODE_ENV: 'production', WXT_API_BASE_URL: E2E_API_BASE_URL },
    stdio: 'inherit',
  });
}
