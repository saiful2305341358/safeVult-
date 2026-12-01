// Plan step 4.4: security negatives (TRD §10.1, §10.3, §12.4–12.6).
import type { Page } from '@playwright/test';
import { addLogin, expect, lockVault, onboard, test, uniqueEmail } from './fixtures.js';
import { FIXTURE_ORIGIN, OTHER_ORIGIN, OTHER_PORT_ORIGIN } from './ports.js';
import { clickShadow, expectNoWidgets, expectShadowButton } from './shadow.js';

interface ExecutionContext {
  id: number;
  name: string;
  origin: string;
  auxData?: { type?: string; isDefault?: boolean };
}

/** Evaluate in the SecureVault content script's isolated world of `page` (via CDP). */
async function inContentScript(page: Page, extensionId: string, expression: string) {
  const cdp = await page.context().newCDPSession(page);
  const contexts: ExecutionContext[] = [];
  cdp.on('Runtime.executionContextCreated', (e: { context: ExecutionContext }) => {
    contexts.push(e.context);
  });
  await cdp.send('Runtime.enable');
  const world = contexts.find(
    (c) => c.auxData?.type === 'isolated' && c.origin === `chrome-extension://${extensionId}`,
  );
  if (world === undefined) throw new Error('content script world not found');
  const { result } = (await cdp.send('Runtime.evaluate', {
    expression,
    contextId: world.id,
    awaitPromise: true,
    returnByValue: true,
  })) as { result: { value: unknown } };
  await cdp.detach();
  return result.value;
}

test('security negatives', async ({ context, dashboardUrl, extensionId }) => {
  const dash = await context.newPage();
  await onboard(dash, dashboardUrl, uniqueEmail('negatives'));
  await addLogin(dash, dashboardUrl, {
    url: `${FIXTURE_ORIGIN}/login.html`,
    username: 'alice@example.com',
    password: 'alice-pass',
  });
  await addLogin(dash, dashboardUrl, {
    url: `${OTHER_ORIGIN}/login.html`,
    username: 'eve@example.com',
    password: 'eve-pass',
  });
  const page = await context.newPage();

  await test.step('control: the saved origins do get the chip as a top-level page', async () => {
    await page.goto(`${OTHER_ORIGIN}/login.html`);
    await expectShadowButton(page, 'Fill with SecureVault');
    await page.goto(`${FIXTURE_ORIGIN}/login.html`);
    await expectShadowButton(page, 'Fill with SecureVault');
  });

  await test.step('no fill in a cross-origin iframe (top frame only)', async () => {
    await page.goto(`${FIXTURE_ORIGIN}/frame.html?src=${OTHER_ORIGIN}/login.html`);
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('#p')).toBeVisible();
    await expectNoWidgets(page);
    await expect(frame.locator('securevault-ui')).toHaveCount(0);
    await expect(frame.locator('#u')).toHaveValue('');
    await expect(frame.locator('#p')).toHaveValue('');
  });

  await test.step('no fill on a different port of the same host', async () => {
    await page.goto(`${OTHER_PORT_ORIGIN}/login.html`);
    await expectNoWidgets(page);
    await expect(page.locator('#p')).toHaveValue('');
  });

  await test.step('honeypot: the hidden password field is never filled', async () => {
    await page.goto(`${FIXTURE_ORIGIN}/honeypot.html`);
    await expectShadowButton(page, 'Fill with SecureVault');
    await clickShadow(page, 'Fill with SecureVault');
    await expect(page.locator('#p')).toHaveValue('alice-pass');
    await expect(page.locator('#trap')).toHaveValue('');
  });

  await test.step('no fill on a signup form', async () => {
    await page.goto(`${FIXTURE_ORIGIN}/signup.html`);
    await expectNoWidgets(page);
    for (const sel of ['#email', '#p1', '#p2']) await expect(page.locator(sel)).toHaveValue('');
  });

  await test.step('the page itself cannot message the extension', async () => {
    await page.goto(`${FIXTURE_ORIGIN}/login.html`);
    const reachable = await page.evaluate((id) => {
      const runtime = (globalThis as { chrome?: { runtime?: { sendMessage?: unknown } } }).chrome
        ?.runtime;
      if (typeof runtime?.sendMessage !== 'function') return 'no runtime';
      try {
        (runtime.sendMessage as (id: string, m: unknown) => unknown)(id, {
          type: 'autofill.query',
        });
        return 'sent';
      } catch {
        return 'threw';
      }
    }, extensionId);
    test.info().annotations.push({ type: 'page → extension message', description: reachable });
    expect(['no runtime', 'threw']).toContain(reachable);
  });

  await test.step('content script cannot read storage.local (auth token, history; D-23)', async () => {
    await page.goto(`${FIXTURE_ORIGIN}/login.html`);
    await expectShadowButton(page, 'Fill with SecureVault');
    const outcome = await inContentScript(
      page,
      extensionId,
      `chrome.storage.local.get(null).then(
         (v) => 'read ' + Object.keys(v).length + ' keys',
         (e) => 'threw: ' + e.message,
       )`,
    );
    test.info().annotations.push({
      type: 'storage.local from content script',
      description: String(outcome),
    });
    expect(String(outcome)).toMatch(/^threw: /);
  });

  await test.step('content script cannot read storage.session (DEK lives there)', async () => {
    await page.goto(`${FIXTURE_ORIGIN}/login.html`);
    await expectShadowButton(page, 'Fill with SecureVault');
    const outcome = await inContentScript(
      page,
      extensionId,
      `chrome.storage.session.get(null).then(
         (v) => 'read ' + Object.keys(v).length + ' keys',
         (e) => 'threw: ' + e.message,
       )`,
    );
    test.info().annotations.push({
      type: 'storage.session from content script',
      description: String(outcome),
    });
    expect(String(outcome)).toMatch(/^threw: /);
    // Control: the same world can use the APIs it is meant to (runtime messaging works).
    expect(await inContentScript(page, extensionId, `typeof chrome.runtime.sendMessage`)).toBe(
      'function',
    );
  });

  await test.step('locked → "Unlock SecureVault" hint; click opens the dashboard on #/unlock', async () => {
    await lockVault(dash, dashboardUrl);
    await dash.goto(dashboardUrl('/settings')); // guard keeps it on #/unlock
    await page.goto(`${FIXTURE_ORIGIN}/login.html`);
    await expectShadowButton(page, 'Unlock SecureVault');
    await expect(page.locator('#p')).toHaveValue('');
    await clickShadow(page, 'Unlock SecureVault');
    await expect
      .poll(() => context.pages().some((p) => p.url().startsWith(dashboardUrl('/unlock'))))
      .toBe(true);
  });
});
