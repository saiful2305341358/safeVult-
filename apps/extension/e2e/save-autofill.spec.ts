// Plan step 4.3: banner save → reload → fill chip → click → filled (nothing before the click,
// D-20); second account → chooser; changed password → update banner.
import { dashboardPassword, expect, onboard, submitLogin, test, uniqueEmail } from './fixtures.js';
import { FIXTURE_ORIGIN } from './ports.js';
import { clickShadow, expectNoWidgets, expectShadowButton, shadowNames } from './shadow.js';

const LOGIN = `${FIXTURE_ORIGIN}/login.html`;
const HOST = new URL(FIXTURE_ORIGIN).host;

test('save via banner, user-initiated autofill, chooser, update', async ({
  context,
  dashboardUrl,
}) => {
  const dash = await context.newPage();
  await onboard(dash, dashboardUrl, uniqueEmail('autofill'));
  const page = await context.newPage();

  await test.step('submit a login → Save banner on the next page → Save', async () => {
    await submitLogin(page, LOGIN, { username: 'alice@example.com', password: 'alice-pass-1' });
    await expectShadowButton(page, 'Save');
    await clickShadow(page, 'Save');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]); // "Saved ✓" then closed
    await dash.goto(dashboardUrl('/passwords'));
    await expect(dash.getByRole('table', { name: 'Saved logins' })).toContainText(HOST);
    await expect(dash.getByRole('table', { name: 'Saved logins' })).toContainText(
      'alice@example.com',
    );
  });

  await test.step('login page → chip; nothing filled until it is clicked', async () => {
    await page.goto(LOGIN);
    await expectShadowButton(page, 'Fill with SecureVault');
    await page.waitForTimeout(500);
    await expect(page.locator('#u')).toHaveValue('');
    await expect(page.locator('#p')).toHaveValue('');
    await clickShadow(page, 'Fill with SecureVault');
    await expect(page.locator('#u')).toHaveValue('alice@example.com');
    await expect(page.locator('#p')).toHaveValue('alice-pass-1');
  });

  await test.step('second account → chooser lists both → pick bob', async () => {
    await submitLogin(page, LOGIN, { username: 'bob@example.com', password: 'bob-pass-1' });
    await expectShadowButton(page, 'Save');
    await clickShadow(page, 'Save');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    await page.goto(LOGIN);
    await expectShadowButton(page, 'Fill with SecureVault');
    await clickShadow(page, 'Fill with SecureVault');
    await expect
      .poll(() => shadowNames(page, 'option'))
      .toEqual(expect.arrayContaining(['alice@example.com', 'bob@example.com']));
    expect(await shadowNames(page, 'option')).toHaveLength(2);
    await expect(page.locator('#p')).toHaveValue('');
    await clickShadow(page, 'bob@example.com', 'option');
    await expect(page.locator('#u')).toHaveValue('bob@example.com');
    await expect(page.locator('#p')).toHaveValue('bob-pass-1');
  });

  await test.step('keyboard path: focus the field → chooser → ↓ Enter', async () => {
    await page.goto(LOGIN);
    await expectShadowButton(page, 'Fill with SecureVault');
    await page.locator('#u').focus();
    await expect.poll(() => shadowNames(page, 'option')).toHaveLength(2);
    const first = (await shadowNames(page, 'option'))[0] ?? '';
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('#u')).toHaveValue(first);
    await expect(page.locator('#p')).not.toHaveValue('');
  });

  await test.step('changed password → Update banner → Update', async () => {
    await submitLogin(page, LOGIN, { username: 'alice@example.com', password: 'alice-pass-2' });
    await expectShadowButton(page, 'Update');
    await clickShadow(page, 'Update');
    await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
    expect(await dashboardPassword(dash, dashboardUrl, 'alice@example.com')).toBe('alice-pass-2');
  });

  await test.step('same password again → no banner', async () => {
    await submitLogin(page, LOGIN, { username: 'alice@example.com', password: 'alice-pass-2' });
    await expectNoWidgets(page);
  });
});
