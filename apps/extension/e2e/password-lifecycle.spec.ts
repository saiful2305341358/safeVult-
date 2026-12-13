// Plan step 4.20 (D-27): the whole password lifecycle on the fixture site — create account →
// Save → login with the fill chip → change password → Update — and every case where nothing may
// be offered: HTML validation blocks the submit, the server rejects the registration / the
// password change / the login, the user dismisses the prompt. Several accounts on one site: the
// change updates the right one, never a duplicate.
import type { Page } from '@playwright/test';
import {
  addLogin,
  dashboardPassword,
  expect,
  onboard,
  submitLogin,
  test,
  uniqueEmail,
} from './fixtures.js';
import { FIXTURE_ORIGIN } from './ports.js';
import {
  clickShadow,
  expectNoWidgets,
  expectShadowButton,
  shadowNames,
  shadowText,
} from './shadow.js';

const LOGIN = `${FIXTURE_ORIGIN}/login.html`;
const REGISTER = `${FIXTURE_ORIGIN}/register.html`;
const CHANGE = `${FIXTURE_ORIGIN}/change-password.html`;
const SPA_REGISTER = `${FIXTURE_ORIGIN}/spa-register.html`;
const HOST = new URL(FIXTURE_ORIGIN).host;
/** Verification needs ≥ 500 ms steady; give a rejected submit time to (not) show a prompt. */
const SETTLE_MS = 2500;

async function register(page: Page, email: string, password: string): Promise<void> {
  await page.goto(REGISTER);
  await page.locator('#email').fill(email);
  await page.locator('#np').fill(password);
  await page.locator('#np2').fill(password);
  await Promise.all([
    page.waitForURL(/\/register$/),
    page.getByRole('button', { name: 'Create account' }).click(),
  ]);
}

async function changePassword(page: Page, current: string, next: string): Promise<void> {
  await page.goto(CHANGE);
  await page.locator('#cur').fill(current);
  await page.locator('#new').fill(next);
  await page.locator('#new2').fill(next);
  await Promise.all([
    page.waitForURL(/\/change-password$/),
    page.getByRole('button', { name: 'Change password' }).click(),
  ]);
}

/** Saved logins for the fixture site, as listed in D12. */
async function savedUsernames(
  dash: Page,
  dashboardUrl: (route?: string) => string,
): Promise<string[]> {
  await dash.goto(dashboardUrl('/passwords'));
  const table = dash.getByRole('table', { name: 'Saved logins' });
  await expect(table).toBeVisible();
  const rows = table.getByRole('row').filter({ hasText: HOST });
  return (await rows.allTextContents()).map((t) => /[a-z][a-z.-]*@example\.com/.exec(t)?.[0] ?? t);
}

test('create account → Save → autofill → change password → Update (no duplicate)', async ({
  context,
  dashboardUrl,
}) => {
  const dash = await context.newPage();
  await onboard(dash, dashboardUrl, uniqueEmail('lifecycle'));
  const page = await context.newPage();

  await test.step('HTML validation blocks the submit → no prompt', async () => {
    await page.goto(REGISTER);
    await page.locator('#email').fill('not-an-email');
    await page.locator('#np').fill('carol-pass-1');
    await page.locator('#np2').fill('carol-pass-1');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expectNoWidgets(page, SETTLE_MS);
    expect(page.url()).toBe(REGISTER); // the browser never submitted
  });

  await test.step('registration rejected by the server → no prompt', async () => {
    await register(page, 'taken@example.com', 'taken-pass-1');
    await expect(page.getByRole('alert')).toHaveText('That email is already registered.');
    await expectNoWidgets(page, SETTLE_MS);
  });

  await test.step('registration succeeds → Save banner: URL, username, masked; Show / Hide', async () => {
    await register(page, 'carol@example.com', 'carol-pass-1');
    await expect(page.getByRole('heading', { name: 'Account created' })).toBeVisible();
    await expectShadowButton(page, 'Save');
    const text = await shadowText(page);
    expect(text).toContain(`Save password for ${HOST}?`);
    expect(text).toContain(REGISTER);
    expect(text).toContain('carol@example.com');
    expect(text).toContain('••••••••');
    expect(text).not.toContain('carol-pass-1');
    await clickShadow(page, 'Show password');
    await expect.poll(() => shadowText(page)).toContain('carol-pass-1');
    await clickShadow(page, 'Hide password');
    await expect.poll(() => shadowText(page)).not.toContain('carol-pass-1');
    await clickShadow(page, 'Save');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect(await dashboardPassword(dash, dashboardUrl, 'carol@example.com')).toBe('carol-pass-1');
  });

  await test.step('login page → the fill chip fills the new account', async () => {
    await page.goto(LOGIN);
    await expectShadowButton(page, 'Fill with SecureVault');
    await clickShadow(page, 'Fill with SecureVault');
    await expect(page.locator('#u')).toHaveValue('carol@example.com');
    await expect(page.locator('#p')).toHaveValue('carol-pass-1');
  });

  await test.step('ordinary login with the saved password → no prompt', async () => {
    await submitLogin(page, LOGIN, { username: 'carol@example.com', password: 'carol-pass-1' });
    await expectNoWidgets(page, SETTLE_MS);
  });

  await test.step('failed login with another password → no Update prompt', async () => {
    await submitLogin(page, LOGIN, { username: 'carol@example.com', password: 'wrong-password' });
    await expect(page.getByRole('alert')).toHaveText('Incorrect username or password.');
    expect(await shadowNames(page, 'button')).not.toContain('Update');
    await page.waitForTimeout(SETTLE_MS);
    expect(await shadowNames(page, 'button')).not.toContain('Update');
  });

  await test.step('password change rejected (wrong current password) → no Update', async () => {
    await changePassword(page, 'wrong-current', 'carol-pass-2');
    await expect(page.getByRole('alert')).toHaveText('Current password is incorrect.');
    await expectNoWidgets(page, SETTLE_MS);
    expect(await dashboardPassword(dash, dashboardUrl, 'carol@example.com')).toBe('carol-pass-1');
  });

  await test.step('password change succeeds → Update → same entry updated, no duplicate', async () => {
    await changePassword(page, 'carol-pass-1', 'carol-pass-2');
    await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
    await expectShadowButton(page, 'Update');
    expect(await shadowText(page)).toContain(
      `Update saved password for carol@example.com on ${HOST}?`,
    );
    await clickShadow(page, 'Update');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect(await dashboardPassword(dash, dashboardUrl, 'carol@example.com')).toBe('carol-pass-2');
    expect(await savedUsernames(dash, dashboardUrl)).toEqual(['carol@example.com']);
  });

  await test.step('next login: the chip fills the updated password', async () => {
    await page.goto(LOGIN);
    await expectShadowButton(page, 'Fill with SecureVault');
    await clickShadow(page, 'Fill with SecureVault');
    await expect(page.locator('#p')).toHaveValue('carol-pass-2');
  });
});

test('several accounts on one site: the change updates the right one; dismissing stores nothing', async ({
  context,
  dashboardUrl,
}) => {
  const dash = await context.newPage();
  await onboard(dash, dashboardUrl, uniqueEmail('multi'));
  await addLogin(dash, dashboardUrl, {
    url: LOGIN,
    username: 'dave@example.com',
    password: 'dave-old',
  });
  await addLogin(dash, dashboardUrl, {
    url: LOGIN,
    username: 'erin@example.com',
    password: 'erin-old',
  });
  const page = await context.newPage();

  await test.step('change erin (identified by her current password) → Update erin only', async () => {
    await changePassword(page, 'erin-old', 'erin-new');
    await expectShadowButton(page, 'Update');
    expect(await shadowText(page)).toContain('Update saved password for erin@example.com');
    await clickShadow(page, 'Update');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect(await dashboardPassword(dash, dashboardUrl, 'erin@example.com')).toBe('erin-new');
    expect(await dashboardPassword(dash, dashboardUrl, 'dave@example.com')).toBe('dave-old');
    expect((await savedUsernames(dash, dashboardUrl)).sort()).toEqual([
      'dave@example.com',
      'erin@example.com',
    ]);
  });

  await test.step('Update prompt dismissed → saved password unchanged', async () => {
    await changePassword(page, 'dave-old', 'dave-new');
    await expectShadowButton(page, 'Update');
    expect(await shadowText(page)).toContain('Update saved password for dave@example.com');
    await clickShadow(page, 'Not now');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect(await dashboardPassword(dash, dashboardUrl, 'dave@example.com')).toBe('dave-old');
  });

  await test.step('Save prompt dismissed → nothing saved', async () => {
    await register(page, 'frank@example.com', 'frank-pass-1');
    await expectShadowButton(page, 'Save');
    await clickShadow(page, 'Close');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect((await savedUsernames(dash, dashboardUrl)).sort()).toEqual([
      'dave@example.com',
      'erin@example.com',
    ]);
  });
});

test('single-page app registration: error message → nothing; success message → Save', async ({
  context,
  dashboardUrl,
}) => {
  const dash = await context.newPage();
  await onboard(dash, dashboardUrl, uniqueEmail('spa'));
  const page = await context.newPage();

  await test.step('rejected in the page (no navigation) → no prompt', async () => {
    await page.goto(SPA_REGISTER);
    await page.locator('#email').fill('taken@example.com');
    await page.locator('#pw').fill('gina-pass-1');
    await page.getByRole('button', { name: 'Sign up' }).click();
    await expect(page.getByRole('alert')).toHaveText('That email is already registered.');
    await expectNoWidgets(page, SETTLE_MS);
  });

  await test.step('accepted in the page → Save → stored', async () => {
    await page.goto(SPA_REGISTER);
    await page.locator('#email').fill('gina@example.com');
    await page.locator('#pw').fill('gina-pass-1');
    await page.getByRole('button', { name: 'Sign up' }).click();
    await expect(page.getByRole('heading', { name: 'Account created' })).toBeVisible();
    await expectShadowButton(page, 'Save');
    expect(await shadowText(page)).toContain(SPA_REGISTER);
    await clickShadow(page, 'Save');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect(await dashboardPassword(dash, dashboardUrl, 'gina@example.com')).toBe('gina-pass-1');
  });
});
