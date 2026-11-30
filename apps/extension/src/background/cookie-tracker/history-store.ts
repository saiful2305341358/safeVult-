/**
 * Local cookie history `sv.history.v1` (TRD §11.6). Device-only (TRD §12.8). All writes go
 * through one promise queue so concurrent tab events can't lose updates.
 */
import {
  COOKIE_TRACKER,
  STORAGE_KEYS,
  siteRecordSchema,
  type CookieMeta,
  type SiteRecord,
  type SiteSummary,
} from '@securevault/shared';
import { browser } from 'wxt/browser';
import { countCookies } from './cookie-reader.js';

let queue: Promise<unknown> = Promise.resolve();

/** Run `fn` after every earlier write has settled (TRD §11.6). */
export function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** Valid records only; anything malformed (or carrying extra keys such as `value`) is dropped. */
export async function readHistory(): Promise<Record<string, SiteRecord>> {
  const key = STORAGE_KEYS.local.history;
  const raw: unknown = (await browser.storage.local.get(key))[key];
  if (typeof raw !== 'object' || raw === null) return {};
  const out: Record<string, SiteRecord> = {};
  for (const [site, rec] of Object.entries(raw)) {
    const parsed = siteRecordSchema.safeParse(rec);
    if (parsed.success && parsed.data.site === site) out[site] = parsed.data;
  }
  return out;
}

async function write(history: Record<string, SiteRecord>): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.local.history]: history });
}

export interface Visit {
  site: string;
  origin: string;
  cookies: CookieMeta[];
  thirdPartySites: string[];
  at: number;
}

export function upsertVisit(v: Visit): Promise<SiteRecord> {
  return enqueue(async () => {
    const history = await readHistory();
    const prev = history[v.site];
    const record: SiteRecord = {
      site: v.site,
      lastOrigin: v.origin,
      firstVisitAt: prev?.firstVisitAt ?? v.at,
      lastVisitAt: v.at,
      visitCount: (prev?.visitCount ?? 0) + 1,
      thirdPartySites: [...v.thirdPartySites].sort(),
      cookies: v.cookies,
      counts: countCookies(v.cookies),
    };
    history[v.site] = record;
    // ≤ 500 sites: evict the smallest lastVisitAt.
    const overflow = Object.keys(history).length - COOKIE_TRACKER.maxSites;
    const evict = new Set(
      overflow > 0
        ? Object.values(history)
            .sort((a, b) => a.lastVisitAt - b.lastVisitAt)
            .slice(0, overflow)
            .map((r) => r.site)
        : [],
    );
    await write(Object.fromEntries(Object.entries(history).filter(([site]) => !evict.has(site))));
    return record;
  });
}

/** Drop sites not visited within 30 days (startup + daily alarm). Returns removed count. */
export function pruneHistory(now: number = Date.now()): Promise<number> {
  return enqueue(async () => {
    const history = await readHistory();
    const cutoff = now - COOKIE_TRACKER.historyRetentionMs;
    const kept = Object.fromEntries(
      Object.entries(history).filter(([, r]) => r.lastVisitAt >= cutoff),
    );
    const removed = Object.keys(history).length - Object.keys(kept).length;
    if (removed > 0) await write(kept);
    return removed;
  });
}

/** `history.clear` removes the key entirely (TRD §11.6). */
export function clearHistory(): Promise<void> {
  return enqueue(() => browser.storage.local.remove(STORAGE_KEYS.local.history));
}

export function toSummary(r: SiteRecord): SiteSummary {
  return { site: r.site, lastVisitAt: r.lastVisitAt, visitCount: r.visitCount, counts: r.counts };
}

export async function listHistory(query = ''): Promise<SiteSummary[]> {
  const q = query.trim().toLowerCase();
  const all = Object.values(await readHistory());
  return all
    .filter((r) => q === '' || r.site.includes(q))
    .sort((a, b) => b.lastVisitAt - a.lastVisitAt)
    .map(toSummary);
}

export async function getSite(site: string): Promise<SiteRecord | null> {
  return (await readHistory())[site] ?? null;
}

/** Resolves once every write queued so far has settled (tests, shutdown). */
export function flushHistoryQueue(): Promise<void> {
  return enqueue(() => Promise.resolve());
}
