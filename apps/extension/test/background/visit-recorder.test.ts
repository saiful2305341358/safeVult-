// Plan step 3.19: visit recorder + history store (TRD §11.2, §11.6, AppFlow §7).
import { STORAGE_KEYS, type SiteRecord } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearHistory,
  flushHistoryQueue,
  listHistory,
  pruneHistory,
  readHistory,
  upsertVisit,
} from '../../src/background/cookie-tracker/history-store.js';
import { startBackground } from '../../src/background/index.js';
import { createVisitRecorder } from '../../src/background/cookie-tracker/visit-recorder.js';
import { updateSettings } from '../../src/background/settings-store.js';
import { cookieJar, cookieOptions, getAllCalls, webRequest } from '../fake-extras.js';

const DAY = 86_400_000;
const VALUE = 'COOKIE-VALUE-NEVER-STORED';

function jarCookie(name: string, domain: string, over: Record<string, unknown> = {}) {
  cookieJar.push({
    name,
    value: VALUE,
    domain,
    path: '/',
    secure: true,
    httpOnly: false,
    sameSite: 'lax',
    session: true,
    hostOnly: false,
    storeId: '0',
    ...over,
  } as never);
}

/** Background listeners are fire-and-forget: wait for the queued storage writes. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await flushHistoryQueue();
}
const commit = async (tabId: number, url: string, frameId = 0) => {
  await fakeBrowser.webNavigation.onCommitted.trigger({
    tabId,
    url,
    frameId,
    timeStamp: 0,
  } as never);
  await settle();
};
const request = async (tabId: number, url: string) => {
  await webRequest.onCompleted.trigger({ tabId, url });
  await settle();
};
const completed = (tabId: number, frameId = 0) =>
  fakeBrowser.webNavigation.onCompleted.trigger({
    tabId,
    frameId,
    url: 'x',
    timeStamp: 0,
  } as never);

async function history(): Promise<Record<string, SiteRecord>> {
  return (await fakeBrowser.storage.local.get(STORAGE_KEYS.local.history))[
    STORAGE_KEYS.local.history
  ] as Record<string, SiteRecord>;
}
async function tabs(): Promise<Record<string, unknown> | undefined> {
  return (await fakeBrowser.storage.session.get(STORAGE_KEYS.session.tabs))[
    STORAGE_KEYS.session.tabs
  ] as Record<string, unknown> | undefined;
}
function hasValueKey(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasValueKey);
  if (typeof v !== 'object' || v === null) return false;
  return Object.keys(v).some(
    (k) => k === 'value' || hasValueKey((v as Record<string, unknown>)[k]),
  );
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(browser.storage.session, 'setAccessLevel').mockResolvedValue(undefined);
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(Date.parse('2026-11-30T12:00:00Z'));
  startBackground();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('recording', () => {
  it('commit → hosts → completed → 2 s debounce → SiteRecord (no cookie values)', async () => {
    jarCookie('_ga', '.news.example.co.uk');
    jarCookie('session_id', 'www.news.example.co.uk');
    jarCookie('IDE', '.doubleclick.net', { sameSite: 'no_restriction' });
    jarCookie('unrelated', '.elsewhere.org');
    await commit(5, 'https://www.news.example.co.uk/article?id=1');
    await request(5, 'https://ad.doubleclick.net/pixel.gif');
    await request(5, 'https://cdn.news.example.co.uk/a.js');
    await request(5, 'https://ad.doubleclick.net/again');
    expect((await tabs())?.['5']).toMatchObject({
      site: 'example.co.uk',
      origin: 'https://www.news.example.co.uk',
      hosts: ['ad.doubleclick.net', 'cdn.news.example.co.uk'],
    });
    await completed(5);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(await history()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(async () => {
      expect((await history())['example.co.uk']).toBeDefined();
    });
    const rec = (await history())['example.co.uk'];
    expect(rec).toMatchObject({
      site: 'example.co.uk',
      lastOrigin: 'https://www.news.example.co.uk',
      visitCount: 1,
      thirdPartySites: ['doubleclick.net'],
      counts: { total: 3, first: 2, third: 1 },
    });
    expect(rec?.cookies.map((c) => c.name).sort()).toEqual(['IDE', '_ga', 'session_id']);
    // TRD §11.3: no stored object anywhere has a `value` key.
    expect(hasValueKey(await fakeBrowser.storage.local.get(null))).toBe(false);
    expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain(VALUE);
    expect(JSON.stringify(await fakeBrowser.storage.session.get(null))).not.toContain(VALUE);
  });

  it('a request that completes while the commit is still being handled is not lost (event order kept)', async () => {
    // Chrome invokes listeners synchronously in event order; a fast subresource can complete while
    // the commit handler is still reading settings. Calls must be queued in call order.
    const rec = createVisitRecorder();
    const c = rec.onCommitted({ tabId: 7, url: 'http://localhost:5174/', frameId: 0 } as never);
    const r = rec.onRequestCompleted({ tabId: 7, url: 'http://127.0.0.1:5175/pixel.png' });
    await Promise.all([c, r]);
    await settle();
    expect((await tabs())?.['7']).toMatchObject({ site: 'localhost', hosts: ['127.0.0.1'] });
  });

  describe('documentId attribution (D-24: Chrome may dispatch a subresource before its commit)', () => {
    const commitDoc = (tabId: number, url: string, documentId: string) =>
      createdRecorder.onCommitted({ tabId, url, frameId: 0, documentId } as never);
    const req = (tabId: number, url: string, documentId: string, parentDocumentId?: string) =>
      createdRecorder.onRequestCompleted({
        tabId,
        url,
        documentId,
        ...(parentDocumentId === undefined ? {} : { parentDocumentId }),
      });
    let createdRecorder: ReturnType<typeof createVisitRecorder>;
    beforeEach(() => {
      createdRecorder = createVisitRecorder();
    });

    it("the new page's pixel completing BEFORE its commit is kept (reload of the same page)", async () => {
      await commitDoc(7, 'http://localhost:5174/', 'doc-1');
      await req(7, 'http://127.0.0.1:5175/pixel.png', 'doc-1');
      // Reload: pixel of doc-2 arrives first, then doc-2's commit.
      await req(7, 'http://127.0.0.1:5175/pixel.png', 'doc-2');
      await commitDoc(7, 'http://localhost:5174/', 'doc-2');
      await settle();
      expect((await tabs())?.['7']).toMatchObject({ documentId: 'doc-2', hosts: ['127.0.0.1'] });
    });

    it('as Chrome reports it: provisional frameId, empty parentDocumentId → still kept', async () => {
      await commitDoc(7, 'http://localhost:5174/', 'doc-1');
      await createdRecorder.onRequestCompleted({
        tabId: 7,
        url: 'http://127.0.0.1:5175/pixel.png',
        documentId: 'doc-2',
        parentDocumentId: '',
      });
      await commitDoc(7, 'http://localhost:5174/', 'doc-2');
      await settle();
      expect((await tabs())?.['7']).toMatchObject({ documentId: 'doc-2', hosts: ['127.0.0.1'] });
    });

    it('first page in a fresh tab: an early request is kept once the commit arrives', async () => {
      await req(9, 'https://cdn.example.net/a.js', 'doc-a');
      await commitDoc(9, 'https://example.com/', 'doc-a');
      await settle();
      expect((await tabs())?.['9']).toMatchObject({
        site: 'example.com',
        hosts: ['cdn.example.net'],
      });
    });

    it("a late request of the previous page doesn't count for the new page", async () => {
      await commitDoc(7, 'https://a.example/', 'doc-1');
      await commitDoc(7, 'https://b.example/', 'doc-2');
      await req(7, 'https://tracker.example.org/late.gif', 'doc-1');
      await settle();
      expect((await tabs())?.['7']).toMatchObject({ site: 'b.example', hosts: [] });
    });

    it('sub-frame requests still count for the tab page', async () => {
      await commitDoc(7, 'https://a.example/', 'doc-1');
      await req(7, 'https://ads.example.net/frame.js', 'frame-doc', 'doc-1');
      await settle();
      expect((await tabs())?.['7']).toMatchObject({ hosts: ['ads.example.net'] });
    });

    it('an early request with nothing committed yet is not snapshotted as a visit', async () => {
      await req(11, 'https://cdn.example.net/a.js', 'doc-x');
      await createdRecorder.snapshot(11);
      await settle();
      expect(await history()).toBeUndefined();
    });
  });

  it('asks for partitioned cookies under https://{site}; survives when unsupported', async () => {
    cookieOptions.partitionKeyThrows = true;
    jarCookie('a', 'example.com');
    await commit(1, 'https://example.com/');
    await completed(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(async () => {
      expect((await history())['example.com']?.counts.total).toBe(1);
    });
    expect(getAllCalls).toContainEqual({
      domain: 'example.com',
      partitionKey: { topLevelSite: 'https://example.com' },
    });
  });

  it('repeat visits: visitCount + 1, firstVisitAt kept, cookies replaced', async () => {
    jarCookie('a', 'example.com');
    await commit(1, 'https://example.com/');
    await completed(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(async () => {
      expect((await history())['example.com']).toBeDefined();
    });
    const first = (await history())['example.com'];
    cookieJar.length = 0;
    jarCookie('b', 'example.com');
    vi.setSystemTime(Date.now() + DAY);
    await commit(1, 'https://example.com/other');
    await completed(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(async () => {
      expect((await history())['example.com']?.visitCount).toBe(2);
    });
    const second = (await history())['example.com'];
    expect(second?.firstVisitAt).toBe(first?.firstVisitAt);
    expect((second?.lastVisitAt ?? 0) - (first?.lastVisitAt ?? 0)).toBeGreaterThanOrEqual(DAY);
    expect(second?.cookies.map((c) => c.name)).toEqual(['b']);
  });

  it('debounce: rapid completions in one tab produce one snapshot', async () => {
    await commit(1, 'https://example.com/');
    await completed(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await completed(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await completed(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(async () => {
      expect((await history())['example.com']?.visitCount).toBe(1);
    });
  });

  it('ignores sub-frames, non-http(s) pages, and requests without a tab', async () => {
    await commit(1, 'https://example.com/', 3);
    await commit(2, 'chrome://settings');
    await commit(3, 'file:///tmp/x.html');
    expect(await tabs()).toBeUndefined();
    await commit(4, 'https://example.com/');
    await request(-1, 'https://tracker.example.net/x');
    expect((await tabs())?.['4']).toMatchObject({ hosts: [] });
  });

  it('paused → nothing recorded (and tab scratch dropped)', async () => {
    await updateSettings({ trackingPaused: true });
    jarCookie('a', 'example.com');
    await commit(1, 'https://example.com/');
    await completed(1);
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(await history()).toBeUndefined();
    expect((await tabs())?.['1']).toBeUndefined();
  });

  it('pausing between commit and snapshot also records nothing', async () => {
    await commit(1, 'https://example.com/');
    await completed(1);
    await updateSettings({ trackingPaused: true });
    await vi.advanceTimersByTimeAsync(2_000);
    await settle();
    expect(await history()).toBeUndefined();
  });

  it('host list capped at 200, third-party sites capped at 50', async () => {
    await commit(1, 'https://example.com/');
    for (let i = 0; i < 230; i++) await request(1, `https://h${String(i)}.site${String(i)}.com/x`);
    expect(((await tabs())?.['1'] as { hosts: string[] }).hosts).toHaveLength(200);
    await completed(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(async () => {
      expect((await history())['example.com']?.thirdPartySites).toHaveLength(50);
    });
  });

  it('tab close cleans sv.tabs.v1 and cancels a pending snapshot', async () => {
    await commit(1, 'https://example.com/');
    await commit(2, 'https://other.org/');
    await completed(1);
    await fakeBrowser.tabs.onRemoved.trigger(1, { windowId: 1, isWindowClosing: false });
    await settle();
    expect(Object.keys((await tabs()) ?? {})).toEqual(['2']);
    await vi.advanceTimersByTimeAsync(3_000);
    await settle();
    expect(await history()).toBeUndefined();
  });
});

describe('history store', () => {
  const visit = (site: string, at: number) =>
    upsertVisit({ site, origin: `https://${site}`, cookies: [], thirdPartySites: [], at });

  it('500-site cap evicts the oldest', async () => {
    const base = Date.now();
    for (let i = 0; i < 500; i++) await visit(`s${String(i)}.com`, base + i);
    await visit('newest.com', base + 10_000);
    const h = await readHistory();
    expect(Object.keys(h)).toHaveLength(500);
    expect(h['s0.com']).toBeUndefined();
    expect(h['s1.com']).toBeDefined();
    expect(h['newest.com']).toBeDefined();
    // 501 sequential storage writes: ~2 s plain, ~5 s under v8 coverage — above the 5 s default.
  }, 30_000);

  it('prune removes sites last visited > 30 days ago', async () => {
    const now = Date.now();
    await visit('old.com', now - 30 * DAY - 1);
    await visit('edge.com', now - 30 * DAY);
    await visit('new.com', now - DAY);
    expect(await pruneHistory(now)).toBe(1);
    expect(Object.keys(await readHistory()).sort()).toEqual(['edge.com', 'new.com']);
  });

  it('startBackground prunes at startup and schedules the daily alarm', async () => {
    expect(await browser.alarms.get('sv-history-prune')).toMatchObject({ periodInMinutes: 1440 });
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.local.history]: {
        'old.com': {
          site: 'old.com',
          lastOrigin: 'https://old.com',
          firstVisitAt: 0,
          lastVisitAt: 0,
          visitCount: 1,
          thirdPartySites: [],
          cookies: [],
          counts: {
            total: 0,
            first: 0,
            third: 0,
            byCategory: { essential: 0, functional: 0, analytics: 0, advertising: 0, unknown: 0 },
          },
        },
      },
    });
    await fakeBrowser.alarms.onAlarm.trigger({
      name: 'sv-history-prune',
      scheduledTime: Date.now(),
    } as never);
    await vi.waitFor(async () => {
      expect(await readHistory()).toEqual({});
    });
  });

  it('concurrent upserts are serialized (no lost updates)', async () => {
    const at = Date.now();
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        visit(i % 5 === 0 ? 'same.com' : `x${String(i)}.com`, at + i),
      ),
    );
    const h = await readHistory();
    expect(Object.keys(h)).toHaveLength(21);
    expect(h['same.com']?.visitCount).toBe(5);
  });

  it('records with a smuggled `value` key are dropped on read', async () => {
    await visit('ok.com', Date.now());
    const raw = await history();
    const ok = raw['ok.com'] as SiteRecord;
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.local.history]: {
        ...raw,
        'bad.com': { ...ok, site: 'bad.com', cookies: [{ ...ok, value: 'x' }] },
      },
    });
    expect(Object.keys(await readHistory())).toEqual(['ok.com']);
  });

  it('list (search, newest first) and clear removes the key', async () => {
    await visit('alpha.com', 1);
    await visit('beta.org', 2);
    expect((await listHistory()).map((s) => s.site)).toEqual(['beta.org', 'alpha.com']);
    expect((await listHistory('ALP')).map((s) => s.site)).toEqual(['alpha.com']);
    await clearHistory();
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.history)).toEqual({});
  });
});
