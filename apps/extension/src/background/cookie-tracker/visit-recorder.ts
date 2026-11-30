/**
 * Visit recording (TRD §11.2): commit → collect request hosts → completed (2 s debounce) →
 * cookie snapshot → `SiteRecord`. Tab scratch lives in `sv.tabs.v1` (session) so a service-worker
 * restart keeps it; only debounce timers are in memory. Nothing is recorded while paused.
 */
import { COOKIE_TRACKER, STORAGE_KEYS, type CookieMeta } from '@securevault/shared';
import { browser, type Browser } from 'wxt/browser';
import { z } from 'zod';
import { getSettings } from '../settings-store.js';
import { mapCookies, type ChromeCookie } from './cookie-reader.js';
import { enqueue, upsertVisit } from './history-store.js';
import { siteOf } from './site.js';

const tabEntrySchema = z
  .object({
    site: z.string(),
    origin: z.string(),
    hosts: z.array(z.string()),
    committedAt: z.number(),
  })
  .strict();
export type TabEntry = z.infer<typeof tabEntrySchema>;
const tabsSchema = z.record(z.string(), tabEntrySchema);

async function readTabs(): Promise<Record<string, TabEntry>> {
  const key = STORAGE_KEYS.session.tabs;
  const parsed = tabsSchema.safeParse((await browser.storage.session.get(key))[key]);
  return parsed.success ? parsed.data : {};
}

/**
 * Tab scratch writes share the history queue: one ordered stream of storage writes. Callers
 * enqueue synchronously, in event order; anything they need to read (e.g. the pause flag) is read
 * inside `fn`, so a slow read can't let a later event's write overtake this one.
 */
function updateTabs(fn: (tabs: Record<string, TabEntry>) => void | Promise<void>): Promise<void> {
  return enqueue(async () => {
    const tabs = await readTabs();
    await fn(tabs);
    await browser.storage.session.set({ [STORAGE_KEYS.session.tabs]: tabs });
  });
}

export const isHttp = (url: string): boolean => /^https?:\/\//i.test(url);

/**
 * Cookies for the given page site and contacted hosts (TRD §11.2 step 3): unpartitioned +
 * partitioned-under-this-site per domain, mapped immediately (values dropped), deduped, capped.
 */
export async function snapshotCookies(
  site: string,
  hosts: readonly string[],
): Promise<{ cookies: CookieMeta[]; thirdPartySites: string[] }> {
  const third = [...new Set(hosts.map(siteOf))]
    .filter((s) => s !== site)
    .slice(0, COOKIE_TRACKER.maxThirdPartySitesPerVisit);
  const raw: ChromeCookie[] = [];
  for (const domain of [site, ...third]) {
    raw.push(...(await browser.cookies.getAll({ domain })));
    try {
      raw.push(
        ...(await browser.cookies.getAll({
          domain,
          partitionKey: { topLevelSite: `https://${site}` },
        })),
      );
    } catch {
      // Partitioned cookies need Chrome 119+ (TRD §11.2): skip them when unsupported.
    }
  }
  return { cookies: mapCookies(raw, site), thirdPartySites: third };
}

export interface VisitRecorder {
  onCommitted(d: Browser.webNavigation.WebNavigationTransitionCallbackDetails): Promise<void>;
  onRequestCompleted(d: { tabId: number; url: string }): Promise<void>;
  onNavigationCompleted(d: Browser.webNavigation.WebNavigationFramedCallbackDetails): void;
  onTabRemoved(tabId: number): Promise<void>;
  /** Immediately snapshot a tab (debounce target; exported for tests). */
  snapshot(tabId: number): Promise<void>;
}

export function createVisitRecorder(now: () => number = Date.now): VisitRecorder {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();

  async function snapshot(tabId: number): Promise<void> {
    timers.delete(tabId);
    if ((await getSettings()).trackingPaused) return;
    const entry = (await readTabs())[String(tabId)];
    if (entry === undefined) return;
    const { cookies, thirdPartySites } = await snapshotCookies(entry.site, entry.hosts);
    await upsertVisit({
      site: entry.site,
      origin: entry.origin,
      cookies,
      thirdPartySites,
      at: now(),
    });
  }

  return {
    onCommitted(d) {
      if (d.frameId !== 0 || !isHttp(d.url)) return Promise.resolve();
      const u = new URL(d.url);
      const at = now();
      // Enqueue synchronously (event order); the pause flag is read inside the queued write.
      return updateTabs(async (tabs) => {
        if ((await getSettings()).trackingPaused) {
          Reflect.deleteProperty(tabs, String(d.tabId));
          return;
        }
        tabs[String(d.tabId)] = {
          site: siteOf(u.hostname),
          origin: u.origin,
          hosts: [],
          committedAt: at,
        };
      });
    },

    onRequestCompleted(d) {
      if (d.tabId < 0 || !isHttp(d.url)) return Promise.resolve();
      const host = new URL(d.url).hostname.toLowerCase();
      return updateTabs((tabs) => {
        const t = tabs[String(d.tabId)];
        if (
          t === undefined ||
          t.hosts.includes(host) ||
          t.hosts.length >= COOKIE_TRACKER.maxHostsPerTab
        )
          return;
        t.hosts.push(host);
      });
    },

    onNavigationCompleted(d) {
      if (d.frameId !== 0) return;
      const prev = timers.get(d.tabId);
      if (prev !== undefined) clearTimeout(prev);
      timers.set(
        d.tabId,
        setTimeout(() => {
          void snapshot(d.tabId);
        }, COOKIE_TRACKER.snapshotDebounceMs),
      );
    },

    async onTabRemoved(tabId) {
      const t = timers.get(tabId);
      if (t !== undefined) clearTimeout(t);
      timers.delete(tabId);
      await updateTabs((tabs) => {
        Reflect.deleteProperty(tabs, String(tabId));
      });
    },

    snapshot,
  };
}
