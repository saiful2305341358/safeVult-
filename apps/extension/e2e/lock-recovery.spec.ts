// Plan step 4.5: idle lock; browser restart → locked; unlock; forgot Master Password → recover
// with the Recovery Key → items intact; regenerate the key → the old key is rejected.
//
// Idle lock without a shipped test hook: the harness (CDP into the trusted service worker) moves
// `lastActivityAt` back past the 5-minute setting and fires the real `sv-idle` alarm, so the
// product's own idle check runs unchanged. Nothing test-only is compiled into the extension.
import type { Page } from '@playwright/test';
import {
  MASTER_PASSWORD,
  addLogin,
  dashboardPassword,
  emailCode,
  expect,
  extensionWorker,
  launchExtension,
  lockVault,
  newProfileDir,
  onboard,
  test,
  uniqueEmail,
} from './fixtures.js';
import { FIXTURE_ORIGIN } from './ports.js';

const NEW_MP = 'a completely new master password';

/** The slice of the `chrome` API used inside the service worker (types are erased there). */
interface WorkerChrome {
  storage: {
    session: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
  alarms: { create(name: string, info: { when: number }): Promise<void> };
}
const ITEM = {
  url: `${FIXTURE_ORIGIN}/login.html`,
  username: 'kept@example.com',
  password: 'kept-pass',
};

async function unlock(page: Page, masterPassword: string): Promise<void> {
  await page.getByLabel('Master Password', { exact: true }).fill(masterPassword);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.waitForURL(/#\/$/);
}

/** D10 from the unlock screen: email code (n-th message to `email`) + Recovery Key. */
async function startRecovery(page: Page, email: string, codeNumber: number, recoveryKey: string) {
  await page.getByRole('link', { name: 'Forgot Master Password?' }).click();
  await page.getByRole('button', { name: `Send code to ${email}` }).click();
  const code = await emailCode(email, codeNumber);
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(code);
  await page.getByLabel('Recovery Key', { exact: true }).fill(recoveryKey);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('New Master Password', { exact: true }).fill(NEW_MP);
  await page.getByLabel('Confirm Master Password').fill(NEW_MP);
  await page.getByRole('button', { name: 'Recover vault' }).click();
}

test('idle lock, restart, unlock, recovery, regenerated key', async () => {
  test.setTimeout(180_000); // includes one 60 s recovery-code cooldown
  const profile = newProfileDir();
  const email = uniqueEmail('lock');
  let context = await launchExtension(profile);
  let worker = await extensionWorker(context);
  const id = new URL(worker.url()).host;
  const dashboardUrl = (route = '/') => `chrome-extension://${id}/dashboard.html#${route}`;
  let dash = await context.newPage();
  const { recoveryKey: firstKey } = await onboard(dash, dashboardUrl, email);
  await addLogin(dash, dashboardUrl, ITEM);

  await test.step('idle: 5-minute auto-lock, 6 minutes idle, alarm fires → locked + toast', async () => {
    await dash.goto(dashboardUrl('/settings'));
    await dash.getByRole('radio', { name: '5 min', exact: true }).click();
    await expect(dash.getByRole('radio', { name: '5 min', exact: true })).toBeChecked();
    await dash.goto(dashboardUrl('/'));
    await expect(dash.getByText('Recently updated')).toBeVisible();
    await worker.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: WorkerChrome };
      const key = 'sv.vault.v1';
      const v = (await chrome.storage.session.get(key))[key] as { lastActivityAt: number };
      await chrome.storage.session.set({
        [key]: { ...v, lastActivityAt: Date.now() - 6 * 60_000 },
      });
      await chrome.alarms.create('sv-idle', { when: Date.now() + 100 });
    });
    await dash.waitForURL(/#\/unlock/);
    await expect(dash.getByText('Vault locked after inactivity')).toBeVisible();
    await unlock(dash, MASTER_PASSWORD);
  });

  await test.step('browser restart (same profile) → locked; unlock → item intact', async () => {
    await context.close();
    context = await launchExtension(profile);
    worker = await extensionWorker(context);
    dash = await context.newPage();
    await dash.goto(dashboardUrl('/'));
    await dash.waitForURL(/#\/unlock/);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await expect(popup.getByText('Locked', { exact: true })).toBeVisible();
    await popup.close();
    await unlock(dash, MASTER_PASSWORD);
    expect(await dashboardPassword(dash, dashboardUrl, ITEM.username)).toBe(ITEM.password);
  });

  let secondKey = '';
  await test.step('regenerate the Recovery Key (D17 → D8)', async () => {
    await dash.goto(dashboardUrl('/recovery'));
    await dash.getByRole('button', { name: 'Generate new Recovery Key' }).click();
    await dash.getByRole('dialog').getByRole('button', { name: 'Generate new key' }).click();
    await dash.waitForURL(/#\/recovery-key$/);
    secondKey = (
      (await dash.getByLabel('Recovery Key', { exact: true }).textContent()) ?? ''
    ).trim();
    expect(secondKey).not.toBe(firstKey);
    await dash.getByLabel('I saved my Recovery Key somewhere safe.').check();
    await dash.getByRole('button', { name: 'Continue' }).click();
    await dash.waitForURL(/#\/recovery$/);
  });

  await test.step('forgot Master Password with the OLD key → rejected, still locked', async () => {
    await lockVault(dash, dashboardUrl);
    await startRecovery(dash, email, 2, firstKey);
    await expect(dash.getByText("This Recovery Key doesn't match your vault.")).toBeVisible();
    await expect(dash).toHaveURL(/#\/recover-vault/);
  });

  await test.step('after the 60 s code cooldown: the NEW key recovers → items intact', async () => {
    // The API allows one recovery code per user per 60 s (Schema §5 cooldown); wait it out.
    await dash.waitForTimeout(61_000);
    await dash.goto(dashboardUrl('/unlock'));
    await startRecovery(dash, email, 3, secondKey.toLowerCase().replaceAll('-', ' '));
    await dash.waitForURL(/#\/$/);
    await expect(
      dash.getByText('Vault recovered. Your new Master Password is active.'),
    ).toBeVisible();
    expect(await dashboardPassword(dash, dashboardUrl, ITEM.username)).toBe(ITEM.password);
    await lockVault(dash, dashboardUrl);
    await dash.getByLabel('Master Password', { exact: true }).fill(MASTER_PASSWORD);
    await dash.getByRole('button', { name: 'Unlock' }).click();
    await expect(dash.getByText('Incorrect Master Password.')).toBeVisible();
    await unlock(dash, NEW_MP);
  });

  await context.close();
});
