/**
 * Popup-facing cookie tracker handlers (TRD §7, §11.2). Live reports never write history; cookie
 * values never leave the mapper (TRD §12.7). Visit history never leaves the device (TRD §12.8).
 */
import {
  AppError,
  STORAGE_KEYS,
  type CookieReport,
  type RestrictedReport,
} from '@securevault/shared';
import { browser } from 'wxt/browser';
import { z } from 'zod';
import type { Handlers } from '../router.js';
import { updateSettings } from '../settings-store.js';
import { countCookies } from './cookie-reader.js';
import { clearHistory, getSite, listHistory } from './history-store.js';
import { siteOf } from './site.js';
import { isHttp, snapshotCookies } from './visit-recorder.js';

export const RESTRICTED_REASON = {
  noTab: 'no_tab',
  notHttp: 'not_http',
  webStore: 'web_store',
} as const;

/** Chrome blocks extensions on internal pages and the Web Store (TRD §11.2 step 5). */
export function restrictionOf(url: string | undefined): string | null {
  if (url === undefined || url === '') return RESTRICTED_REASON.noTab;
  if (!isHttp(url)) return RESTRICTED_REASON.notHttp;
  const u = new URL(url);
  if (u.hostname === 'chromewebstore.google.com') return RESTRICTED_REASON.webStore;
  if (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'))
    return RESTRICTED_REASON.webStore;
  return null;
}

const hostsSchema = z.record(z.string(), z.object({ hosts: z.array(z.string()) }).loose());

async function hostsForTab(tabId: number | undefined): Promise<string[]> {
  if (tabId === undefined) return [];
  const key = STORAGE_KEYS.session.tabs;
  const parsed = hostsSchema.safeParse((await browser.storage.session.get(key))[key]);
  return parsed.success ? (parsed.data[String(tabId)]?.hosts ?? []) : [];
}

export async function reportForActiveTab(
  now: number = Date.now(),
): Promise<CookieReport | RestrictedReport> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const reason = restrictionOf(tab?.url);
  if (reason !== null || tab?.url === undefined)
    return { restricted: true, reason: reason ?? RESTRICTED_REASON.noTab };
  const u = new URL(tab.url);
  const site = siteOf(u.hostname);
  const { cookies, thirdPartySites } = await snapshotCookies(site, await hostsForTab(tab.id));
  const prev = await getSite(site);
  return {
    site,
    lastOrigin: u.origin,
    firstVisitAt: prev?.firstVisitAt ?? now,
    lastVisitAt: prev?.lastVisitAt ?? now,
    visitCount: prev?.visitCount ?? 0,
    thirdPartySites,
    cookies,
    counts: countCookies(cookies),
    live: true,
  };
}

export function cookieHandlers(): Handlers {
  return {
    'cookies.getForActiveTab': () => reportForActiveTab(),
    'history.list': async ({ query }) => ({ sites: await listHistory(query ?? '') }),
    'history.get': async ({ site }) => {
      const rec = await getSite(site);
      if (rec === null) throw new AppError('NOT_FOUND', 'No history for this site.');
      return rec;
    },
    'history.clear': async () => {
      await clearHistory();
      return {};
    },
    'tracking.setPaused': ({ paused }) => updateSettings({ trackingPaused: paused }),
  };
}
