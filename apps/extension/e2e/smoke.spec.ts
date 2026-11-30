// Plan step 4.1: the harness loads the built extension and opens its two pages.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures.js';
import { E2E_EXTENSION_DIR } from './global-setup.js';
import { E2E_API_BASE_URL } from './ports.js';

test('popup and dashboard pages open from the loaded extension', async ({
  context,
  popupUrl,
  dashboardUrl,
}) => {
  const errors: string[] = [];
  const popup = await context.newPage();
  popup.on('pageerror', (e) => errors.push(e.message));
  await popup.goto(popupUrl);
  await expect(popup.getByText('Signed out')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Open Password Manager' })).toBeVisible();

  const dashboard = await context.newPage();
  dashboard.on('pageerror', (e) => errors.push(e.message));
  await dashboard.goto(dashboardUrl('/'));
  // Signed out → the guard sends `/` to the D1 welcome screen.
  await dashboard.waitForURL(/#\/welcome$/);
  await expect(dashboard.getByRole('heading', { level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the E2E build is configured with the test API URL', () => {
  const background = readFileSync(join(E2E_EXTENSION_DIR, 'background.js'), 'utf8');
  // The configured URL is the argument of the build-time resolver. (`localhost:8080` also appears
  // once: the resolver's documented fallback. 4.2 proves requests reach the test database.)
  expect(background).toContain(`(\`${E2E_API_BASE_URL}\`)`);
});
