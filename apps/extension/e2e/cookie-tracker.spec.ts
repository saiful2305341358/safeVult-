// Plan step 4.6: cookie tracker end to end (TRD §11, AppFlow P1–P3).
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { FIXTURE_ORIGIN, OTHER_ORIGIN } from './ports.js';

const HISTORY_KEY = 'sv.history.v1';

/** The slice of the `chrome` API used inside the service worker (types are erased there). */
interface WorkerChrome {
  storage: { local: { get(key: string | null): Promise<Record<string, unknown>> } };
  windows: {
    create(info: {
      url: string;
      focused: boolean;
      width: number;
      height: number;
    }): Promise<unknown>;
  };
}

/** Recorded sites: `sv.history.v1` is keyed by site (shared `historyStoreSchema`). */
async function historySites(worker: Worker): Promise<string[]> {
  return worker.evaluate(async (key) => {
    const { chrome } = globalThis as unknown as { chrome: WorkerChrome };
    const h = (await chrome.storage.local.get(key))[key] as Record<string, unknown> | undefined;
    return Object.keys(h ?? {}).sort();
  }, HISTORY_KEY);
}

/** `visitCount` of one recorded site (0 if absent). */
async function visits(worker: Worker, site: string): Promise<number> {
  return worker.evaluate(
    async ({ key, site: s }) => {
      const { chrome } = globalThis as unknown as { chrome: WorkerChrome };
      const h = (await chrome.storage.local.get(key))[key] as
        Record<string, { visitCount: number }> | undefined;
      return h?.[s]?.visitCount ?? 0;
    },
    { key: HISTORY_KEY, site },
  );
}

/**
 * Open popup.html the way the toolbar popup sees the browser: the page under test stays the
 * active tab of the last-focused window, so the popup is opened in a new UNFOCUSED window.
 */
async function openPopup(context: BrowserContext, worker: Worker, popupUrl: string): Promise<Page> {
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    worker.evaluate(async (url) => {
      const { chrome } = globalThis as unknown as { chrome: WorkerChrome };
      await chrome.windows.create({ url, focused: false, width: 380, height: 600 });
    }, popupUrl),
  ]);
  await popup.waitForLoadState();
  return popup;
}

async function summary(popup: Page): Promise<Record<string, string>> {
  const card = popup.getByLabel('Summary');
  await expect(card).toBeVisible();
  const terms = await card.locator('dt').allTextContents();
  const values = await card.locator('dd').allTextContents();
  return Object.fromEntries(terms.map((t, i) => [t, values[i] ?? '']));
}

test('cookie tracker: popup report, history, pause, clear, restricted pages', async ({
  context,
  serviceWorker,
  popupUrl,
}) => {
  // Chrome won't store a third-party SameSite=None cookie over plain HTTP, so seed it directly.
  await context.addCookies([
    {
      name: 'IDE',
      value: 'seeded-ad-cookie',
      domain: '127.0.0.1',
      path: '/',
      expires: Math.floor(Date.now() / 1000) + 86_400,
    },
  ]);
  const site = await context.newPage();

  await test.step('visit: 2 first-party cookies set + an image from 127.0.0.1 → recorded', async () => {
    // Chrome can drop webRequest events in the first moments after an extension is installed
    // (seen when this spec runs first in a fresh browser). Users install once, so warm up the
    // same way: first visit, then a reload; assert once the recorder has counted both.
    await site.goto(`${FIXTURE_ORIGIN}/cookies.html`);
    await expect
      .poll(() => historySites(serviceWorker), { timeout: 15_000 })
      .toEqual(['localhost']);
    await site.reload();
    await expect.poll(() => visits(serviceWorker, 'localhost'), { timeout: 15_000 }).toBe(2);
  });

  await test.step('P1 This site: 3 cookies, correct party and categories', async () => {
    const popup = await openPopup(context, serviceWorker, popupUrl);
    expect(await summary(popup)).toEqual({ Total: '3', 'First-party': '2', 'Third-party': '1' });
    const first = popup.getByLabel('First-party — localhost');
    await expect(first.getByRole('button', { name: /session_id/ })).toContainText('Essential');
    await expect(first.getByRole('button', { name: /_ga/ })).toContainText('Analytics');
    const third = popup.getByLabel('Third-party — 127.0.0.1');
    await expect(third.getByRole('button', { name: /IDE/ })).toContainText('Advertising');
    await popup.close();
  });

  await test.step('cookie values are never stored', async () => {
    const local = await serviceWorker.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: WorkerChrome };
      return JSON.stringify(await chrome.storage.local.get(null));
    });
    expect(local).toContain('session_id');
    for (const value of ['fixture-session', 'GA1.1.1.1', 'seeded-ad-cookie'])
      expect(local).not.toContain(value);
  });

  await test.step('P2 History lists the site; P3 shows its details', async () => {
    const popup = await openPopup(context, serviceWorker, popupUrl);
    await popup.getByRole('tab', { name: 'History' }).click();
    await popup.getByRole('button', { name: /localhost/ }).click();
    await expect(popup.getByText('Third-party domains contacted')).toBeVisible();
    await expect(popup.getByText('127.0.0.1').first()).toBeVisible();
    await popup.close();
  });

  await test.step('pause stops recording; turning it back on records again', async () => {
    const popup = await openPopup(context, serviceWorker, popupUrl);
    await popup.getByRole('switch').click();
    await expect(popup.getByText('Tracking paused')).toBeVisible();
    await site.goto(`${OTHER_ORIGIN}/login.html`);
    await site.waitForTimeout(3500); // past the 2 s snapshot debounce
    expect(await historySites(serviceWorker)).toEqual(['localhost']);
    await popup.getByRole('switch').click();
    await expect(popup.getByText('Tracking: On')).toBeVisible();
    await popup.close();
    await site.reload();
    await expect
      .poll(() => historySites(serviceWorker), { timeout: 15_000 })
      .toEqual(['127.0.0.1', 'localhost']);
  });

  await test.step('clear history empties it', async () => {
    const popup = await openPopup(context, serviceWorker, popupUrl);
    await popup.getByRole('tab', { name: 'History' }).click();
    await popup.getByRole('button', { name: 'Clear history' }).click();
    await popup.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(
      popup.getByText(
        'No sites recorded yet. Browse normally and SecureVault will list the sites you visit here.',
      ),
    ).toBeVisible();
    expect(await historySites(serviceWorker)).toEqual([]);
    await popup.close();
  });

  await test.step('chrome://extensions → restricted message', async () => {
    await site.goto('chrome://extensions');
    const popup = await openPopup(context, serviceWorker, popupUrl);
    await expect(popup.getByText("SecureVault can't read cookies on this page.")).toBeVisible();
    await popup.close();
  });
});
