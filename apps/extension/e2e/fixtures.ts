/**
 * Extension fixtures (Playwright's Chrome-extension guide): a persistent Chromium context with
 * the E2E build loaded, its service worker and extension id, and helpers for the dashboard,
 * popup, Mailpit codes and onboarding.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  chromium,
  test as base,
  expect,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';
import { E2E_EXTENSION_DIR } from './global-setup.js';
import { MAILPIT_URL } from './ports.js';

export { expect };

export interface ExtensionFixtures {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** `chrome-extension://<id>/dashboard.html#<route>` */
  dashboardUrl: (route?: string) => string;
  popupUrl: string;
}

/** Launch Chromium with the E2E build in `userDataDir` (reuse the dir to simulate a restart). */
export function launchExtension(userDataDir: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    ...(process.env.SV_E2E_CHROMIUM === undefined
      ? {}
      : { executablePath: process.env.SV_E2E_CHROMIUM }),
    args: [
      `--disable-extensions-except=${E2E_EXTENSION_DIR}`,
      `--load-extension=${E2E_EXTENSION_DIR}`,
    ],
  });
}

export const newProfileDir = (): string => mkdtempSync(join(tmpdir(), 'sv-e2e-'));

/** The extension's service worker, woken (see `serviceWorker` fixture). */
export async function extensionWorker(context: BrowserContext): Promise<Worker> {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  await worker.evaluate(() => true);
  return worker;
}

export const test = base.extend<ExtensionFixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures must destructure their deps
  context: async ({}, use) => {
    const context = await launchExtension(newProfileDir());
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    // Chrome drops events that arrive before a freshly installed worker's first run has finished
    // registering listeners: wake it before driving pages (found in plan step 3.21).
    await use(await extensionWorker(context));
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
  dashboardUrl: async ({ extensionId }, use) => {
    await use((route = '/') => `chrome-extension://${extensionId}/dashboard.html#${route}`);
  },
  popupUrl: async ({ extensionId }, use) => {
    await use(`chrome-extension://${extensionId}/popup.html`);
  },
});

let counter = 0;
/** A fresh address per test; Mailpit keeps every message, so codes are looked up by recipient. */
export function uniqueEmail(prefix: string): string {
  counter += 1;
  return `${prefix}-${String(Date.now())}-${String(counter)}@example.com`;
}

interface MailpitMessage {
  ID: string;
}

/** Newest 6-digit code sent to `to` once at least `minCount` messages have arrived. */
export async function emailCode(to: string, minCount = 1): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const search = (await (
      await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
    ).json()) as { messages: MailpitMessage[] };
    const newest = search.messages[0];
    if (newest !== undefined && search.messages.length >= minCount) {
      const msg = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${newest.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(msg.Text)?.[1];
      if (code !== undefined) return code;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No email code for ${to}`);
}

export const ACCOUNT_PASSWORD = 'account-pass-1';
export const MASTER_PASSWORD = 'correct horse battery staple';

/** Register → verify (Mailpit code) → create vault → confirm Recovery Key → home. */
export async function onboard(
  page: Page,
  dashboardUrl: (route?: string) => string,
  email: string,
): Promise<{ recoveryKey: string }> {
  await page.goto(dashboardUrl('/register'));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Account password').fill(ACCOUNT_PASSWORD);
  await page.getByLabel('Confirm password').fill(ACCOUNT_PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(await emailCode(email));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/#\/setup-vault$/);
  await page.getByLabel('Master Password', { exact: true }).fill(MASTER_PASSWORD);
  await page.getByLabel('Confirm Master Password').fill(MASTER_PASSWORD);
  await page.getByRole('button', { name: 'Create vault' }).click();
  await page.waitForURL(/#\/recovery-key$/);
  const recoveryKey = (await page.getByLabel('Recovery Key', { exact: true }).textContent()) ?? '';
  await page.getByLabel('I saved my Recovery Key somewhere safe.').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/#\/$/);
  return { recoveryKey: recoveryKey.trim() };
}

/** Add a login through D13 (the dashboard form), as a user would. */
export async function addLogin(
  page: Page,
  dashboardUrl: (route?: string) => string,
  login: { url: string; username: string; password: string },
): Promise<void> {
  await page.goto(dashboardUrl('/passwords/new'));
  await page.getByLabel('Website URL').fill(login.url);
  await page.getByLabel('Username').fill(login.username);
  await page.getByLabel('Password', { exact: true }).fill(login.password);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL(/#\/passwords\/[0-9a-f-]{36}$/);
}

/** Lock from the dashboard sidebar. */
export async function lockVault(page: Page, dashboardUrl: (route?: string) => string) {
  await page.goto(dashboardUrl('/'));
  await page.getByRole('button', { name: 'Lock now' }).click();
  await page.waitForURL(/#\/unlock$/);
}

/** Log in on a fixture page and submit with Enter (the page then POSTs and navigates). */
export async function submitLogin(
  page: Page,
  url: string,
  creds: { username: string; password: string },
): Promise<void> {
  await page.goto(url);
  await page.locator('#u').fill(creds.username);
  await page.locator('#p').fill(creds.password);
  await Promise.all([page.waitForURL(/\/session$/), page.locator('#p').press('Enter')]);
}

/** Reveal a saved login's password in D14 (by username) — used to check updates. */
export async function dashboardPassword(
  page: Page,
  dashboardUrl: (route?: string) => string,
  username: string,
): Promise<string> {
  await page.goto(dashboardUrl('/passwords'));
  const table = page.getByRole('table', { name: 'Saved logins' });
  await table.getByRole('row').filter({ hasText: username }).getByRole('link').click();
  await page.waitForURL(/#\/passwords\/[0-9a-f-]{36}$/);
  // D-26: D14 opens on the Encrypted tab; the password row is on Decrypted.
  await page.getByRole('tab', { name: 'Decrypted' }).click();
  await page.getByRole('button', { name: 'Show' }).click();
  const field = page.getByLabel('Password', { exact: true });
  await expect(field).not.toHaveText('');
  return ((await field.textContent()) ?? '').trim();
}
