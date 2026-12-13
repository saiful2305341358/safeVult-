// Plan step 4.10: UI §9 accessibility checklist on every screen, light and dark.
import type { Page } from '@playwright/test';
import { auditPage } from './a11y-audit.js';
import {
  ACCOUNT_PASSWORD,
  MASTER_PASSWORD,
  addLogin,
  emailCode,
  expect,
  lockVault,
  test,
  uniqueEmail,
} from './fixtures.js';
import { FIXTURE_ORIGIN } from './ports.js';
import { expectShadowButton, shadowNames } from './shadow.js';

type Theme = 'light' | 'dark';
const THEMES: Theme[] = ['light', 'dark'];

test('accessibility audit: dashboard, popup (light + dark)', async ({
  context,
  dashboardUrl,
  popupUrl,
}) => {
  test.setTimeout(300_000);
  const issues: string[] = [];
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const email = uniqueEmail('a11y');

  async function screen(route: string, name: string, ready: (p: Page) => Promise<unknown>) {
    for (const theme of THEMES) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(dashboardUrl(route));
      await ready(page);
      issues.push(...(await auditPage(page, `${name} [${theme}]`)));
    }
  }
  const heading = (p: Page) => p.getByRole('heading', { level: 1 }).first().waitFor();

  // Signed out
  await screen('/welcome', 'D1 welcome', heading);
  await screen('/register', 'D2 register', heading);
  await screen(`/verify-email?email=${encodeURIComponent(email)}`, 'D3 verify', heading);
  await screen('/login', 'D4 login', heading);
  await screen('/forgot-password', 'D5 forgot', heading);
  await screen(`/reset-password?email=${encodeURIComponent(email)}`, 'D6 reset', heading);

  // Onboarding: D7, D8
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(dashboardUrl('/register'));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Account password').fill(ACCOUNT_PASSWORD);
  await page.getByLabel('Confirm password').fill(ACCOUNT_PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(await emailCode(email));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/#\/setup-vault$/);
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    await heading(page);
    issues.push(...(await auditPage(page, `D7 setup vault [${theme}]`)));
  }
  await page.getByLabel('Master Password', { exact: true }).fill(MASTER_PASSWORD);
  await page.getByLabel('Confirm Master Password').fill(MASTER_PASSWORD);
  await page.getByRole('button', { name: 'Create vault' }).click();
  await page.waitForURL(/#\/recovery-key$/);
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    await heading(page);
    issues.push(...(await auditPage(page, `D8 recovery key [${theme}]`)));
  }
  await page.getByLabel('I saved my Recovery Key somewhere safe.').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/#\/$/);
  await addLogin(page, dashboardUrl, {
    url: `${FIXTURE_ORIGIN}/login.html`,
    username: 'alice@example.com',
    password: 'alice-pass-1',
  });
  const itemRoute = new URL(page.url()).hash.slice(1);

  // Content widgets: names come from the AX tree, which includes the closed shadow root.
  const site0 = await context.newPage();
  await site0.goto(`${FIXTURE_ORIGIN}/login.html`);
  await expectShadowButton(site0, 'Fill with SecureVault');
  issues.push(...(await auditPage(site0, 'C1 fill chip', { focus: false })));
  await site0.locator('#u').focus();
  await expect.poll(() => shadowNames(site0, 'option')).toEqual(['alice@example.com']);
  issues.push(...(await auditPage(site0, 'C2 chooser', { focus: false })));
  await site0.close();

  // Unlocked app
  await screen('/', 'D11 home', (p) => p.getByText('Recently updated').waitFor());
  await screen('/passwords', 'D12 all passwords', (p) =>
    p.getByRole('table', { name: 'Saved logins' }).waitFor(),
  );
  await screen('/passwords/new', 'D13 add', heading);
  // D-26: D14 opens on Encrypted; audit it, then the Decrypted tab after a click.
  await screen(itemRoute, 'D14 detail (encrypted)', (p) =>
    p.getByRole('region', { name: 'Password ciphertext' }).waitFor(),
  );
  // Same-hash goto doesn't remount, so the dark pass may already be on Decrypted.
  await screen(itemRoute, 'D14 detail (decrypted)', async (p) => {
    await p.getByRole('tab', { name: 'Decrypted' }).click();
    await p.getByText('alice@example.com').first().waitFor();
  });
  await screen(`${itemRoute}/edit`, 'D15 edit', heading);
  await screen('/generator', 'D16 generator', heading);
  await screen('/recovery', 'D17 recovery', heading);
  await screen('/settings', 'D18 settings', (p) =>
    p.getByRole('radio', { name: '30 min' }).waitFor(),
  );

  // Locked: D9, D10
  await lockVault(page, dashboardUrl);
  await screen('/unlock', 'D9 unlock', heading);
  await screen('/recover-vault', 'D10 recover', heading);

  // Popup P0–P3 at its real size
  const site = await context.newPage();
  await site.goto(`${FIXTURE_ORIGIN}/cookies.html`);
  await site.waitForTimeout(3000);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 560 });
  for (const theme of THEMES) {
    await popup.emulateMedia({ colorScheme: theme });
    await popup.goto(popupUrl);
    await popup.getByRole('tab', { name: 'This site' }).waitFor();
    issues.push(...(await auditPage(popup, `P0/P1 popup [${theme}]`)));
    await popup.getByRole('tab', { name: 'History' }).click();
    await popup.getByRole('button', { name: /localhost/ }).waitFor();
    issues.push(...(await auditPage(popup, `P2 history [${theme}]`)));
    await popup.getByRole('button', { name: /localhost/ }).click();
    await popup.getByText('Third-party domains contacted').waitFor();
    issues.push(...(await auditPage(popup, `P3 site details [${theme}]`)));
  }

  test.info().annotations.push({ type: 'issues', description: issues.join('\n') || 'none' });
  console.log(`A11Y ISSUES (${String(issues.length)}):\n${issues.join('\n')}`);
  expect(issues).toEqual([]);
});

test('the audit itself detects each kind of problem', async ({ context }) => {
  const page = await context.newPage();
  await page.goto(`${FIXTURE_ORIGIN}/login.html`);
  await page.evaluate(() => {
    document.body.innerHTML = `
      <p style="color:#bbb;background:#fff">Low contrast text</p>
      <input id="nolabel">
      <button id="tiny" style="width:12px;height:12px;padding:0">x</button>
      <button id="nofocus" style="outline:none">Plain</button>
      <style>#nofocus:focus{outline:none;box-shadow:none}</style>
      <div tabindex="3">positive</div>`;
  });
  const found = (await auditPage(page, 'self-test')).join('\n');
  expect(found).toMatch(/contrast .* "Low contrast text"/);
  expect(found).toMatch(/textbox without an accessible name/);
  expect(found).toMatch(/target 12×12 px/);
  expect(found).toMatch(/no visible focus indicator on <button> "Plain"/);
  expect(found).toMatch(/positive tabindex/);
});
