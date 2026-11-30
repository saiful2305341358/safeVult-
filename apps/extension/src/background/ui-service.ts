/** `ui.openDashboard` (TRD §7, AppFlow P0/C3): focus an existing dashboard tab, else open one. */
import { browser } from 'wxt/browser';
import type { Handlers } from './router.js';

export async function openDashboard(route = '/'): Promise<void> {
  const base = browser.runtime.getURL('/dashboard.html');
  const url = `${base}#${route}`;
  const tabs = await browser.tabs.query({});
  const existing = tabs.find((t) => t.url?.startsWith(base) === true && t.id !== undefined);
  if (existing?.id !== undefined) {
    await browser.tabs.update(existing.id, { active: true, url });
    {
      await browser.windows.update(existing.windowId, { focused: true }).catch(() => undefined);
    }
    return;
  }
  await browser.tabs.create({ url, active: true });
}

export function uiHandlers(): Handlers {
  return {
    'ui.openDashboard': async ({ route }) => {
      await openDashboard(route ?? '/');
      return {};
    },
  };
}
