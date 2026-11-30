// Plan step 4.2: register → verify (Mailpit code) → create vault → Recovery Key confirmed → home.
import { DEV_DB, TEST_DB, psql } from './db.js';
import {
  ACCOUNT_PASSWORD,
  MASTER_PASSWORD,
  emailCode,
  expect,
  test,
  uniqueEmail,
} from './fixtures.js';

const RECOVERY_KEY_FORMAT = /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/;

test('onboarding through the dashboard, end to end', async ({
  context,
  dashboardUrl,
  popupUrl,
}) => {
  const email = uniqueEmail('onboard');
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // D1 → D2
  await page.goto(dashboardUrl('/'));
  await page.waitForURL(/#\/welcome$/);
  await page.getByRole('link', { name: 'Create account' }).click();
  await page.waitForURL(/#\/register$/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Account password').fill(ACCOUNT_PASSWORD);
  await page.getByLabel('Confirm password').fill(ACCOUNT_PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  // D3: the code comes from Mailpit
  await page.waitForURL(/#\/verify-email\?email=/);
  await expect(page.getByText(`We sent a 6-digit code to ${email}.`)).toBeVisible();
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(await emailCode(email));
  await page.getByRole('button', { name: 'Verify' }).click();

  // D7: create the vault (Argon2id in the service worker under the real CSP)
  await page.waitForURL(/#\/setup-vault$/);
  await page.getByLabel('Master Password', { exact: true }).fill(MASTER_PASSWORD);
  await page.getByLabel('Confirm Master Password').fill(MASTER_PASSWORD);
  await page.getByRole('button', { name: 'Create vault' }).click();

  // D8: Recovery Key shown once; Continue only after the checkbox
  await page.waitForURL(/#\/recovery-key$/);
  const key = ((await page.getByLabel('Recovery Key', { exact: true }).textContent()) ?? '').trim();
  expect(key).toMatch(RECOVERY_KEY_FORMAT);
  const cont = page.getByRole('button', { name: 'Continue' });
  await expect(cont).toBeDisabled();
  await page.getByLabel('I saved my Recovery Key somewhere safe.').check();
  await expect(cont).toBeEnabled();
  await cont.click();

  // D11 home: empty vault, Recovery Key confirmed
  await page.waitForURL(/#\/$/);
  await expect(page.getByText('No saved logins yet.', { exact: false })).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  // Popup agrees: unlocked
  const popup = await context.newPage();
  await popup.goto(popupUrl);
  await expect(popup.getByText('Unlocked', { exact: true })).toBeVisible();

  // The account and vault keys exist in the TEST database (not the dev one); the Recovery Key
  // and Master Password never reached the server.
  const row = psql(
    TEST_DB,
    `SELECT u.email_verified_at IS NOT NULL, count(k.user_id)
       FROM users u LEFT JOIN vault_keys k ON k.user_id = u.id
      WHERE u.email = :'email' GROUP BY u.email_verified_at;`,
    { email },
  );
  expect(row).toBe('t|1');
  expect(psql(DEV_DB, `SELECT count(*) FROM users WHERE email = :'email';`, { email })).toBe('0');
  const stored = psql(
    TEST_DB,
    `SELECT k::text FROM vault_keys k JOIN users u ON u.id = k.user_id WHERE u.email = :'email';`,
    {
      email,
    },
  );
  for (const secret of [MASTER_PASSWORD, key, key.replaceAll('-', '')]) {
    expect(stored).not.toContain(secret);
  }
  expect(errors).toEqual([]);
});
