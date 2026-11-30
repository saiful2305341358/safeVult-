/**
 * Cookie tracker data shapes (TRD §11.3). Stored only in `chrome.storage.local` and never sent
 * anywhere (TRD §12.7–12.8). SECURITY: TRD §12.7 — `CookieMeta` has **no `value` field**; the
 * strict schema rejects any object that carries one.
 */
import { z } from 'zod';

export const COOKIE_CATEGORIES = [
  'essential',
  'functional',
  'analytics',
  'advertising',
  'unknown',
] as const;
export const cookieCategorySchema = z.enum(COOKIE_CATEGORIES);
export type CookieCategory = z.infer<typeof cookieCategorySchema>;

export const SAME_SITE_VALUES = ['no_restriction', 'lax', 'strict', 'unspecified'] as const;

export const cookieMetaSchema = z
  .object({
    name: z.string(),
    domain: z.string(),
    path: z.string(),
    secure: z.boolean(),
    httpOnly: z.boolean(),
    sameSite: z.enum(SAME_SITE_VALUES),
    session: z.boolean(),
    /** Epoch seconds; null for session cookies. */
    expiresAt: z.number().nullable(),
    partitioned: z.boolean(),
    party: z.enum(['first', 'third']),
    category: cookieCategorySchema,
    provider: z.string().nullable(),
    description: z.string().nullable(),
    /** True when the category came from the name heuristic, not the database. */
    guessed: z.boolean(),
  })
  .strict();
export type CookieMeta = z.infer<typeof cookieMetaSchema>;

export const cookieCountsSchema = z
  .object({
    total: z.int().min(0),
    first: z.int().min(0),
    third: z.int().min(0),
    byCategory: z
      .object({
        essential: z.int().min(0),
        functional: z.int().min(0),
        analytics: z.int().min(0),
        advertising: z.int().min(0),
        unknown: z.int().min(0),
      })
      .strict(),
  })
  .strict();
export type CookieCounts = z.infer<typeof cookieCountsSchema>;

export const siteRecordSchema = z
  .object({
    site: z.string(),
    lastOrigin: z.string(),
    /** Epoch ms. */
    firstVisitAt: z.number(),
    lastVisitAt: z.number(),
    visitCount: z.int().min(0),
    thirdPartySites: z.array(z.string()),
    cookies: z.array(cookieMetaSchema),
    counts: cookieCountsSchema,
  })
  .strict();
export type SiteRecord = z.infer<typeof siteRecordSchema>;

/** Live popup view of the active tab (not necessarily stored). */
export const cookieReportSchema = siteRecordSchema.extend({ live: z.literal(true) }).strict();
export type CookieReport = z.infer<typeof cookieReportSchema>;

export const restrictedReportSchema = z
  .object({ restricted: z.literal(true), reason: z.string() })
  .strict();
export type RestrictedReport = z.infer<typeof restrictedReportSchema>;

/** One History row (P2): no cookie list, just the numbers. */
export const siteSummarySchema = z
  .object({
    site: z.string(),
    lastVisitAt: z.number(),
    visitCount: z.int().min(0),
    counts: cookieCountsSchema,
  })
  .strict();
export type SiteSummary = z.infer<typeof siteSummarySchema>;

/** `sv.history.v1` — keyed by site. */
export const historyStoreSchema = z.record(z.string(), siteRecordSchema);
export type HistoryStore = z.infer<typeof historyStoreSchema>;
