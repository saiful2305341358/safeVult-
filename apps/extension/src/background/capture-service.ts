/**
 * Capture → save/update prompt (TRD §10.5, AppFlow C4 + capture sequence, D-27). The content
 * script reports a submitted login / registration / password change; this decides `save` /
 * `update` / `none` / `locked` and keeps one pending capture per tab. The capture starts
 * **unverified**: the banner may only appear after the content script reports that the page
 * showed success (`capture.outcome`) within the verify window. Failure, unknown, or no report in
 * time → the capture is dropped and nothing is offered.
 *
 * SECURITY: TRD §5.3, §12.2–12.5 — the pending password lives only in `chrome.storage.session`
 * (trusted contexts, cleared on lock/sign-out), never while locked, and `capture.getPending`
 * never returns it. The one exception (D-27) is `capture.reveal`: after the user clicks [Show]
 * in the banner, the password goes back to the content script of the same tab **and** the same
 * origin it was typed on — and only once verified. The change form's current password is used
 * only to identify the account and is never stored.
 */
import {
  AppError,
  EXTENSION,
  STORAGE_KEYS,
  type CaptureFormKind,
  type PendingPrompt,
} from '@securevault/shared';
import { z } from 'zod';
import { isAutofillOrigin } from './autofill-service.js';
import type { Handlers, SenderInfo } from './router.js';
import { computeSessionState } from './session-state.js';
import { readKey, removeKeys, writeKey } from './storage.js';
import type { IndexEntry, VaultService } from './vault-service.js';

export const CAPTURE_TTL_MS = EXTENSION.pendingCaptureLifetimeMs;
export const CAPTURE_VERIFY_WINDOW_MS = EXTENSION.captureVerifyWindowMs;
export const NO_PENDING_MESSAGE = 'There is no password waiting to be saved.';

const pendingCaptureSchema = z
  .object({
    tabId: z.number().int(),
    origin: z.string(),
    url: z.string(),
    username: z.string(),
    password: z.string(),
    kind: z.enum(['save', 'update']),
    formKind: z.enum(['login', 'signup', 'change']),
    /** The saved item an update applies to, so it never creates a duplicate. */
    targetId: z.string().nullable(),
    verified: z.boolean(),
    createdAt: z.number(),
  })
  .strict();
export type PendingCapture = z.infer<typeof pendingCaptureSchema>;
const pendingMapSchema = z.record(z.string(), pendingCaptureSchema);
type PendingMap = z.infer<typeof pendingMapSchema>;

export type CapturePrompt = 'save' | 'update' | 'none' | 'locked';
export type CaptureOutcome = 'success' | 'failure' | 'unknown';

export interface SubmittedCredentials {
  username: string;
  password: string;
  formKind: CaptureFormKind;
  currentPassword?: string | undefined;
}

export interface CaptureService {
  submitted(
    tab: { tabId: number; origin: string; url: string },
    creds: SubmittedCredentials,
  ): Promise<CapturePrompt>;
  getPending(tabId: number): Promise<PendingPrompt | null>;
  /** The page reported how the submission went; returns the (now verified) prompt on success. */
  outcome(tabId: number, outcome: CaptureOutcome): Promise<PendingPrompt | null>;
  /** [Show] in the banner: the pending password, same tab + same origin + verified only. */
  reveal(tabId: number, origin: string): Promise<string>;
  decide(tabId: number, action: 'save' | 'update' | 'dismiss'): Promise<void>;
  /** Tab closed (AppFlow §7). */
  forgetTab(tabId: number): Promise<void>;
  /** Drop expired / unverified-too-long captures now (run from the 1-min idle alarm). */
  purge(): Promise<void>;
}

/** The URL we store: origin + path only (query strings and fragments often carry tokens). */
export function captureUrl(pageUrl: string): string {
  const u = new URL(pageUrl);
  return `${u.origin}${u.pathname}`;
}

const toPrompt = (p: PendingCapture): PendingPrompt => ({
  kind: p.kind,
  host: new URL(p.url).host,
  url: p.url,
  username: p.username,
  formKind: p.formKind,
  verified: p.verified,
});

const AMBIGUOUS = Symbol('ambiguous');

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
      for (const [k, v] of Object.entries(stored)) {
        const age = t - v.createdAt;
        // D-27: an unverified capture lives only for the verify window.
        if (age < CAPTURE_TTL_MS && (v.verified || age < CAPTURE_VERIFY_WINDOW_MS)) live[k] = v;
      }
      const before = JSON.stringify(stored);
      const result = await fn(live);
      // Write only on change (expired entries dropped above count): e.g. nothing while locked.
      if (JSON.stringify(live) !== before) {
        await writeKey('session', STORAGE_KEYS.session.capture, live);
        // SECURITY: TRD §10.5 — `lock()` clears this key outside the queue; a lock that landed
        // between our read and our write would be undone by the write. Check after writing (storage
        // operations are ordered): if the vault isn't unlocked any more, remove it again.
        if ((await computeSessionState()).vault !== 'unlocked')
          await removeKeys('session', [STORAGE_KEYS.session.capture]);
      }
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function unlocked(): Promise<boolean> {
    return (await computeSessionState()).vault === 'unlocked';
  }

  const passwordOf = (id: string): Promise<string | null> => items.decryptItemField(id, 'password');

  /**
   * Which saved account a password-change form changes: the one whose password is the form's
   * current password, else the one with the form's username, else the only account for the
   * origin. Several candidates and nothing to tell them apart → AMBIGUOUS (no prompt).
   */
  async function changeTarget(
    entries: IndexEntry[],
    creds: SubmittedCredentials,
  ): Promise<IndexEntry | undefined | typeof AMBIGUOUS> {
    const { currentPassword, username } = creds;
    if (currentPassword !== undefined) {
      const byCurrent: IndexEntry[] = [];
      for (const e of entries) if ((await passwordOf(e.id)) === currentPassword) byCurrent.push(e);
      const narrowed =
        byCurrent.length > 1 && username !== ''
          ? byCurrent.filter((e) => e.username === username)
          : byCurrent;
      if (narrowed.length === 1) return narrowed[0];
      if (narrowed.length > 1) return AMBIGUOUS;
    }
    if (username !== '') return entries.find((e) => e.username === username);
    if (entries.length <= 1) return entries[0];
    return AMBIGUOUS;
  }

  return {
    submitted(tab, creds) {
      // Entered into the queue at once (no await before it): the next page's
      // `capture.getPending` queues behind this, so a form POST that navigates quickly can't
      // ask before the capture is stored (change forms decrypt several items first).
      return withPending(async (map): Promise<CapturePrompt> => {
        if (!isAutofillOrigin(tab.origin) || creds.password === '') return 'none';
        const state = await computeSessionState();
        // SECURITY: TRD §10.5 — nothing is stored while locked (AppFlow C4 toast instead).
        if (state.vault === 'locked') return 'locked';
        if (state.vault !== 'unlocked') return 'none';

        let target: IndexEntry | undefined;
        try {
          const entries = await items.findByOrigin(tab.origin);
          const found =
            creds.formKind === 'change'
              ? await changeTarget(entries, creds)
              : entries.find((e) => e.username === creds.username);
          if (found === AMBIGUOUS) return 'none';
          target = found;
          if (target !== undefined && (await passwordOf(target.id)) === creds.password)
            return 'none';
        } catch (err) {
          if (err instanceof AppError && err.code === 'VAULT_LOCKED') return 'locked';
          throw err;
        }
        const kind = target === undefined ? 'save' : 'update';
        // A change form without a username field keeps the saved username.
        const username = creds.username !== '' ? creds.username : (target?.username ?? '');

        map[String(tab.tabId)] = {
          tabId: tab.tabId,
          origin: tab.origin,
          url: captureUrl(tab.url),
          username,
          password: creds.password,
          kind,
          formKind: creds.formKind,
          targetId: target?.id ?? null,
          verified: false,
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
        return p === undefined ? null : toPrompt(p);
      });
    },

    async outcome(tabId, outcome) {
      if (!(await unlocked())) return null;
      return withPending((map) => {
        const p = map[String(tabId)];
        if (p === undefined) return null;
        if (outcome !== 'success') {
          // Failed or unconfirmed: drop it — the password doesn't linger (D-27).
          Reflect.deleteProperty(map, String(tabId));
          return null;
        }
        p.verified = true;
        return toPrompt(p);
      });
    },

    async reveal(tabId, origin) {
      if (!(await unlocked())) throw new AppError('VAULT_LOCKED', 'The vault is locked.');
      const p = await withPending((map) => map[String(tabId)]);
      if (p === undefined || !p.verified) throw new AppError('NOT_FOUND', NO_PENDING_MESSAGE);
      // SECURITY: TRD §12.4–12.5 (D-27) — only back to the origin the password was typed on.
      if (p.origin !== origin) throw new AppError('ORIGIN_MISMATCH', 'Origin mismatch.');
      return p.password;
    },

    async decide(tabId, action) {
      // Take the pending capture out first: whatever happens next, the password doesn't linger.
      const pending = await withPending((map) => {
        const p = map[String(tabId)];
        Reflect.deleteProperty(map, String(tabId));
        return p;
      });
      // SECURITY: D-27 — nothing is stored unless the user confirmed a verified prompt.
      if (pending === undefined || action === 'dismiss' || !pending.verified) return;
      const { url, username, password, origin, targetId } = pending;
      const existingId =
        targetId ??
        (await items.findByOrigin(origin)).find((e) => e.username === username)?.id ??
        null;
      if (existingId !== null) {
        let current: Awaited<ReturnType<VaultService['getItem']>> | null = null;
        try {
          current = await items.getItem(existingId, false);
        } catch (err) {
          // Deleted in the dashboard since the submit: save it as a new login instead.
          if (!(err instanceof AppError && err.code === 'ITEM_NOT_FOUND')) throw err;
        }
        if (current !== null) {
          // Update (or a save that raced with another tab saving the same login): keep its URL.
          await items.update({ id: existingId, url: current.url, username, password });
          return;
        }
      }
      await items.create({ url, username, password, force: true });
    },

    forgetTab: (tabId) =>
      withPending((map) => {
        Reflect.deleteProperty(map, String(tabId));
      }),

    // withPending already drops what expired; nothing else to do.
    purge: () => withPending(() => undefined),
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
    'capture.outcome': ({ outcome }, { sender }) => service.outcome(content(sender).tabId, outcome),
    'capture.reveal': async (_payload, { sender }) => {
      const s = content(sender);
      return { password: await service.reveal(s.tabId, s.origin) };
    },
    'capture.decision': async ({ action }, { sender }) => {
      await service.decide(content(sender).tabId, action);
      return {};
    },
  };
}
