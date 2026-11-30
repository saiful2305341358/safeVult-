/**
 * Capture → save/update prompt (TRD §10.5, AppFlow C4 + capture sequence). The content script
 * reports a submitted login; this decides `save` / `update` / `none` / `locked` and keeps one
 * pending capture per tab for 120 s so the banner can appear after the page navigates.
 *
 * SECURITY: TRD §5.3, §12.2–12.5 — the pending password lives only in `chrome.storage.session`
 * (trusted contexts, cleared on lock/sign-out), never while locked, and is never returned to a
 * content script: `capture.getPending` gives `{kind, host, username}` only.
 */
import { AppError, STORAGE_KEYS, type PendingPrompt } from '@securevault/shared';
import { z } from 'zod';
import { isAutofillOrigin } from './autofill-service.js';
import type { Handlers, SenderInfo } from './router.js';
import { computeSessionState } from './session-state.js';
import { readKey, writeKey } from './storage.js';
import type { VaultService } from './vault-service.js';

export const CAPTURE_TTL_MS = 120_000;

const pendingCaptureSchema = z
  .object({
    tabId: z.number().int(),
    origin: z.string(),
    url: z.string(),
    username: z.string(),
    password: z.string(),
    kind: z.enum(['save', 'update']),
    createdAt: z.number(),
  })
  .strict();
export type PendingCapture = z.infer<typeof pendingCaptureSchema>;
const pendingMapSchema = z.record(z.string(), pendingCaptureSchema);
type PendingMap = z.infer<typeof pendingMapSchema>;

export type CapturePrompt = 'save' | 'update' | 'none' | 'locked';

export interface CaptureService {
  submitted(
    tab: { tabId: number; origin: string; url: string },
    creds: { username: string; password: string },
  ): Promise<CapturePrompt>;
  getPending(tabId: number): Promise<PendingPrompt | null>;
  decide(tabId: number, action: 'save' | 'update' | 'dismiss'): Promise<void>;
  /** Tab closed (AppFlow §7). */
  forgetTab(tabId: number): Promise<void>;
}

/** The URL we store: origin + path only (query strings and fragments often carry tokens). */
export function captureUrl(pageUrl: string): string {
  const u = new URL(pageUrl);
  return `${u.origin}${u.pathname}`;
}

export function createCaptureService(
  items: VaultService,
  now: () => number = Date.now,
): CaptureService {
  // Serialize read-modify-write of the pending map (several tabs can submit at once).
  let queue: Promise<unknown> = Promise.resolve();
  function withPending<T>(fn: (map: PendingMap) => Promise<T> | T): Promise<T> {
    const run = queue.then(async () => {
      const stored =
        (await readKey('session', STORAGE_KEYS.session.capture, pendingMapSchema)) ?? {};
      const t = now();
      const live: PendingMap = {};
      for (const [k, v] of Object.entries(stored))
        if (t - v.createdAt < CAPTURE_TTL_MS) live[k] = v;
      const result = await fn(live);
      await writeKey('session', STORAGE_KEYS.session.capture, live);
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function unlocked(): Promise<boolean> {
    return (await computeSessionState()).vault === 'unlocked';
  }

  return {
    async submitted(tab, creds) {
      if (!isAutofillOrigin(tab.origin) || creds.password === '') return 'none';
      const state = await computeSessionState();
      // SECURITY: TRD §10.5 — nothing is stored while locked (AppFlow C4 toast instead).
      if (state.vault === 'locked') return 'locked';
      if (state.vault !== 'unlocked') return 'none';

      let kind: 'save' | 'update';
      try {
        const same = (await items.findByOrigin(tab.origin)).find(
          (e) => e.username === creds.username,
        );
        if (same === undefined) kind = 'save';
        else if ((await items.decryptItemField(same.id, 'password')) === creds.password)
          return 'none';
        else kind = 'update';
      } catch (err) {
        if (err instanceof AppError && err.code === 'VAULT_LOCKED') return 'locked';
        throw err;
      }

      return withPending((map) => {
        map[String(tab.tabId)] = {
          tabId: tab.tabId,
          origin: tab.origin,
          url: captureUrl(tab.url),
          username: creds.username,
          password: creds.password,
          kind,
          createdAt: now(),
        };
        return kind;
      });
    },

    async getPending(tabId) {
      if (!(await unlocked())) return null;
      return withPending((map) => {
        const p = map[String(tabId)];
        // SECURITY: TRD §7 — never the password.
        return p === undefined
          ? null
          : { kind: p.kind, host: new URL(p.url).host, username: p.username };
      });
    },

    async decide(tabId, action) {
      // Take the pending capture out first: whatever happens next, the password doesn't linger.
      const pending = await withPending((map) => {
        const p = map[String(tabId)];
        Reflect.deleteProperty(map, String(tabId));
        return p;
      });
      if (pending === undefined || action === 'dismiss') return;
      const { url, username, password, origin } = pending;
      const existing = (await items.findByOrigin(origin)).find((e) => e.username === username);
      if (existing === undefined) {
        await items.create({ url, username, password, force: true });
        return;
      }
      // Update (or a save that raced with another tab saving the same login): keep its URL.
      const current = await items.getItem(existing.id, false);
      await items.update({ id: existing.id, url: current.url, username, password });
    },

    forgetTab: (tabId) =>
      withPending((map) => {
        Reflect.deleteProperty(map, String(tabId));
      }),
  };
}

export function captureHandlers(service: CaptureService): Handlers {
  const content = (sender: SenderInfo) => {
    if (sender.kind !== 'CONTENT')
      throw new AppError('FORBIDDEN', 'This sender may not send that message.');
    return sender;
  };
  return {
    'capture.submitted': async (creds, { sender }) => {
      const s = content(sender);
      return {
        prompt: await service.submitted({ tabId: s.tabId, origin: s.origin, url: s.url }, creds),
      };
    },
    'capture.getPending': (_payload, { sender }) => service.getPending(content(sender).tabId),
    'capture.decision': async ({ action }, { sender }) => {
      await service.decide(content(sender).tabId, action);
      return {};
    },
  };
}
