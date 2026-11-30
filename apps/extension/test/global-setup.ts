// Vitest global setup: build the extension once per run so tests can inspect the real
// MV3 output (.output/chrome-mv3). Runs in a child process to keep WXT's build state
// separate from the WxtVitest plugin used by the test environment.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export default function setup(): void {
  const root = join(import.meta.dirname, '..');
  // Vitest sets NODE_ENV=test; without overriding it the child build would be a development
  // bundle (dev JSX runtime, `import.meta.env.DEV` true) instead of what ships.
  execFileSync('npx', ['--no-install', 'wxt', 'build'], {
    cwd: root,
    stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'production' },
  });
}
