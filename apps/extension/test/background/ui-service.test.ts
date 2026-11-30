// Plan step 3.21: ui.openDashboard focuses an existing dashboard tab (TRD §7, AppFlow P0).
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter } from '../../src/background/router.js';
import { uiHandlers } from '../../src/background/ui-service.js';

const DASH = (): string => browser.runtime.getURL('/dashboard.html');
let route: ReturnType<typeof createRouter>;

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  route = createRouter({
    handlers: uiHandlers(),
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL('/'),
  });
});

const popup = () => ({ id: browser.runtime.id, url: browser.runtime.getURL('/popup.html') });

describe('ui.openDashboard', () => {
  it('opens a new dashboard tab at the route when none is open', async () => {
    const before = (await browser.tabs.query({})).length;
    expect(
      await route({ type: 'ui.openDashboard', payload: { route: '/unlock' } }, popup()),
    ).toEqual({ ok: true, data: {} });
    const tabs = await browser.tabs.query({});
    expect(tabs).toHaveLength(before + 1);
    expect(tabs.at(-1)?.url).toBe(`${DASH()}#/unlock`);
  });

  it('focuses an existing dashboard tab instead of opening a duplicate', async () => {
    const existing = await browser.tabs.create({ url: `${DASH()}#/passwords`, active: false });
    await browser.tabs.create({ url: 'https://example.com/', active: true });
    const update = vi.spyOn(browser.tabs, 'update');
    const focus = vi.spyOn(browser.windows, 'update');
    const count = (await browser.tabs.query({})).length;
    await route({ type: 'ui.openDashboard', payload: { route: '/' } }, popup());
    expect((await browser.tabs.query({})).length).toBe(count);
    expect(update).toHaveBeenCalledWith(existing.id, { active: true, url: `${DASH()}#/` });
    expect(focus).toHaveBeenCalledWith(existing.windowId, { focused: true });
  });

  it('content scripts may only open /unlock (router rule)', async () => {
    const content = {
      id: browser.runtime.id,
      url: 'https://example.com/',
      frameId: 0,
      tab: { id: 3 } as never,
    };
    expect(
      await route({ type: 'ui.openDashboard', payload: { route: '/unlock' } }, content),
    ).toEqual({ ok: true, data: {} });
    expect(
      await route({ type: 'ui.openDashboard', payload: { route: '/passwords' } }, content),
    ).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
  });
});
