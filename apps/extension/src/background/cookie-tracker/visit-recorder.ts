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
    /** The committed top-level document (Chrome `documentId`), when the browser reports it. */
    documentId: z.string().optional(),
    /**
     * Hosts from a top-frame document whose commit hasn't been seen yet: Chrome may dispatch a
     * subresource's `webRequest.onCompleted` before `webNavigation.onCommitted` (D-24).
     */
    early: z
      .object({ documentId: z.string(), hosts: z.array(z.string()) })
      .strict()
      .optional(),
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
  onRequestCompleted(d: {
    tabId: number;
    url: string;
    documentId?: string;
    parentDocumentId?: string;
  }): Promise<void>;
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
    if (entry === undefined || entry.site === '') return; // nothing committed yet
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
        const prev = tabs[String(d.tabId)];
        // Requests of this document that completed before its commit event arrived (D-24).
        const early =
          prev?.early !== undefined && prev.early.documentId === d.documentId
            ? prev.early.hosts
            : [];
        tabs[String(d.tabId)] = {
          site: siteOf(u.hostname),
          origin: u.origin,
          hosts: [...early],
          committedAt: at,
          documentId: d.documentId,
        };
      });
    },

    onRequestCompleted(d) {
      if (d.tabId < 0 || !isHttp(d.url)) return Promise.resolve();
      const host = new URL(d.url).hostname.toLowerCase();
      const add = (list: string[]): void => {
        if (!list.includes(host) && list.length < COOKIE_TRACKER.maxHostsPerTab) list.push(host);
      };
      return updateTabs(async (tabs) => {
        const key = String(d.tabId);
        const t = tabs[key];
        // A request from a top-level document (no parent document) other than the committed one:
        // the next page, whose commit event hasn't arrived yet (Chrome then even reports a
        // provisional frameId), or a late request of the previous page. Buffer it under its
        // document; `onCommitted` adopts the buffer only for the matching document. Requests from
        // iframes carry their parent's id and count for the tab's page as before.
        const topLevel = d.parentDocumentId === undefined || d.parentDocumentId === '';
        if (d.documentId !== undefined && topLevel && t?.documentId !== d.documentId) {
          if (t === undefined) {
            if ((await getSettings()).trackingPaused) return;
            tabs[key] = {
              site: '',
              origin: '',
              hosts: [],
              committedAt: 0,
              early: { documentId: d.documentId, hosts: [host] },
            };
            return;
          }
          if (t.early?.documentId !== d.documentId)
            t.early = { documentId: d.documentId, hosts: [] };
          add(t.early.hosts);
          return;
        }
        if (t === undefined || t.site === '') return;
        add(t.hosts);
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
