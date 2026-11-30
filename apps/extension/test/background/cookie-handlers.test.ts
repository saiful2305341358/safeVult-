// Plan step 3.20: cookies.getForActiveTab, history.list/get/clear, tracking.setPaused (TRD §7, §11.2).
import { STORAGE_KEYS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieHandlers, restrictionOf } from '../../src/background/cookie-tracker/handlers.js';
import { readHistory, upsertVisit } from '../../src/background/cookie-tracker/history-store.js';
import { createRouter } from '../../src/background/router.js';
import { cookieJar } from '../fake-extras.js';

const PAGE = () => ({ id: browser.runtime.id, url: browser.runtime.getURL('/popup.html') });
let route: ReturnType<typeof createRouter>;
const call = (type: string, payload?: unknown) =>
  route(payload === undefined ? { type } : { type, payload }, PAGE());

let nextTabId = 100;
/** The fake's tabs.query({currentWindow}) crashes, so the active-tab lookup is stubbed. */
function activeTab(url: string): Promise<number> {
  const id = nextTabId++;
  vi.spyOn(browser.tabs, 'query').mockResolvedValue([{ id, url }] as never);
  return Promise.resolve(id);
}

function jar(name: string, domain: string) {
  cookieJar.push({
    name,
    value: 'v',
    domain,
    path: '/',
    secure: true,
    httpOnly: false,
    sameSite: 'lax',
    session: true,
    hostOnly: false,
    storeId: '0',
  } as never);
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  route = createRouter({
    handlers: cookieHandlers(),
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL('/'),
  });
});

describe('restrictionOf', () => {
  it.each([
    ['chrome://settings', 'not_http'],
    ['chrome-extension://abc/dashboard.html', 'not_http'],
    ['about:blank', 'not_http'],
    ['file:///tmp/a.html', 'not_http'],
    ['https://chromewebstore.google.com/detail/x', 'web_store'],
    ['https://chrome.google.com/webstore/detail/x', 'web_store'],
    [undefined, 'no_tab'],
    ['https://chrome.google.com/search', null],
    ['https://example.com/', null],
    ['http://localhost:5174/', null],
  ])('%s → %s', (url, reason) => {
    expect(restrictionOf(url)).toBe(reason);
  });
});

describe('cookies.getForActiveTab', () => {
  it.each([
    ['chrome://extensions', 'not_http'],
    ['https://chromewebstore.google.com/', 'web_store'],
    ['chrome-extension://abcdef/popup.html', 'not_http'],
  ])('%s → restricted', async (url, reason) => {
    await activeTab(url);
    expect(await call('cookies.getForActiveTab')).toEqual({
      ok: true,
      data: { restricted: true, reason },
    });
  });

  it('live report for an http(s) tab: cookies of the site + contacted hosts, nothing written to history', async () => {
    const tabId = await activeTab('https://www.example.com/page');
    await fakeBrowser.storage.session.set({
      [STORAGE_KEYS.session.tabs]: {
        [String(tabId)]: {
          site: 'example.com',
          origin: 'https://www.example.com',
          hosts: ['ad.doubleclick.net'],
          committedAt: 1,
        },
      },
    });
    jar('_ga', '.example.com');
    jar('IDE', '.doubleclick.net');
    jar('other', '.unrelated.org');
    const res = await call('cookies.getForActiveTab');
    expect(res.ok).toBe(true);
    const data = (res as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      site: 'example.com',
      lastOrigin: 'https://www.example.com',
      live: true,
      visitCount: 0,
      thirdPartySites: ['doubleclick.net'],
      counts: { total: 2, first: 1, third: 1 },
    });
    expect(JSON.stringify(data)).not.toContain('"value"');
    expect(await readHistory()).toEqual({});
  });

  it('uses stored visit stats when the site is in history; works when the tab is unknown to the recorder', async () => {
    await upsertVisit({
      site: 'example.com',
      origin: 'https://example.com',
      cookies: [],
      thirdPartySites: [],
      at: 1_000,
    });
    await activeTab('https://example.com/');
    const res = await call('cookies.getForActiveTab');
    expect((res as { data: { visitCount: number; firstVisitAt: number } }).data).toMatchObject({
      visitCount: 1,
      firstVisitAt: 1_000,
    });
  });
});

describe('history.*', () => {
  beforeEach(async () => {
    await upsertVisit({
      site: 'alpha.com',
      origin: 'https://alpha.com',
      cookies: [],
      thirdPartySites: [],
      at: 10,
    });
    await upsertVisit({
      site: 'beta.org',
      origin: 'https://beta.org',
      cookies: [],
      thirdPartySites: [],
      at: 20,
    });
  });

  it('list (newest first) + search filter', async () => {
    const all = await call('history.list', {});
    expect((all as { data: { sites: { site: string }[] } }).data.sites.map((s) => s.site)).toEqual([
      'beta.org',
      'alpha.com',
    ]);
    const filtered = await call('history.list', { query: 'alp' });
    expect(
      (filtered as { data: { sites: { site: string }[] } }).data.sites.map((s) => s.site),
    ).toEqual(['alpha.com']);
    const none = await call('history.list', { query: 'zzz' });
    expect(none).toEqual({ ok: true, data: { sites: [] } });
  });

  it('get returns the SiteRecord; unknown site → NOT_FOUND', async () => {
    expect(await call('history.get', { site: 'alpha.com' })).toMatchObject({
      ok: true,
      data: { site: 'alpha.com' },
    });
    expect(await call('history.get', { site: 'nope.com' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('clear empties storage (key removed)', async () => {
    expect(await call('history.clear')).toEqual({ ok: true, data: {} });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.history)).toEqual({});
    expect(await call('history.list', {})).toEqual({ ok: true, data: { sites: [] } });
  });
});

describe('tracking.setPaused', () => {
  it('persists the flag and returns Settings', async () => {
    expect(await call('tracking.setPaused', { paused: true })).toEqual({
      ok: true,
      data: { theme: 'system', idleTimeoutMinutes: 30, trackingPaused: true },
    });
    expect(await call('tracking.setPaused', { paused: false })).toMatchObject({
      data: { trackingPaused: false },
    });
  });

  it('the active tab is looked up in the current window', async () => {
    await activeTab('https://example.com/');
    await call('cookies.getForActiveTab');
    expect(browser.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
  });

  it('no active tab → restricted no_tab', async () => {
    vi.spyOn(browser.tabs, 'query').mockResolvedValue([] as never);
    expect(await call('cookies.getForActiveTab')).toEqual({
      ok: true,
      data: { restricted: true, reason: 'no_tab' },
    });
  });

  it('content scripts cannot call cookie/history handlers', async () => {
    const res = await route(
      { type: 'history.list', payload: {} },
      { id: browser.runtime.id, url: 'https://evil.example/', frameId: 0, tab: { id: 9 } as never },
    );
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
