/**
 * Autofill matching (TRD §10.3, AppFlow C1–C3). The content script asks what matches its page
 * (`autofill.query`) and, only after the user clicks the fill chip or picks an account (D-20),
 * asks for one login (`autofill.fill`).
 *
 * SECURITY: TRD §12.4–12.6 — the page origin is the router's sender origin (top frame only),
 * never the payload; matching is exact `origin` equality; content scripts get account ids and
 * usernames for their own origin, and one password per user-initiated fill.
 */
import { AppError } from '@securevault/shared';
import { computeSessionState } from './session-state.js';
import type { Handlers, SenderInfo } from './router.js';
import type { VaultService } from './vault-service.js';

export const ORIGIN_MISMATCH_MESSAGE = 'This login is not available here.';
const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1']);

export type AutofillQueryResult = {
  state: 'locked' | 'none' | 'single' | 'multiple';
  accounts: { id: string; username: string }[];
};

/** SECURITY: TRD §12.6 — HTTPS pages, or http on localhost/127.0.0.1 only. */
export function isAutofillOrigin(origin: string): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(u.hostname));
}

export interface AutofillService {
  query(origin: string): Promise<AutofillQueryResult>;
  fill(origin: string, itemId: string): Promise<{ username: string; password: string }>;
}

export function createAutofillService(items: VaultService): AutofillService {
  const mismatch = (): AppError => new AppError('ORIGIN_MISMATCH', ORIGIN_MISMATCH_MESSAGE);

  return {
    async query(origin) {
      if (!isAutofillOrigin(origin)) return { state: 'none', accounts: [] };
      const state = await computeSessionState();
      if (state.vault === 'locked') return { state: 'locked', accounts: [] };
      if (state.vault !== 'unlocked') return { state: 'none', accounts: [] };
      let matches;
      try {
        matches = await items.findByOrigin(origin);
      } catch (err) {
        // Locked between the state read and the index read (idle alarm, other tab).
        if (err instanceof AppError && err.code === 'VAULT_LOCKED')
          return { state: 'locked', accounts: [] };
        throw err;
      }
      const accounts = matches.map((e) => ({ id: e.id, username: e.username }));
      const kind = accounts.length === 0 ? 'none' : accounts.length === 1 ? 'single' : 'multiple';
      return { state: kind, accounts };
    },

    async fill(origin, itemId) {
      // SECURITY: TRD §10.3 — re-check everything; any failure is a silent ORIGIN_MISMATCH.
      if (!isAutofillOrigin(origin)) throw mismatch();
      if ((await computeSessionState()).vault !== 'unlocked') throw mismatch();
      try {
        const entry = (await items.findByOrigin(origin)).find((e) => e.id === itemId);
        if (entry === undefined || entry.origin !== origin) throw mismatch();
        const username = await items.decryptItemField(itemId, 'username');
        const password = await items.decryptItemField(itemId, 'password');
        if (username === null || password === null) throw mismatch();
        return { username, password };
      } catch (err) {
        if (err instanceof AppError && err.code === 'ORIGIN_MISMATCH') throw err;
        if (err instanceof AppError && err.code === 'VAULT_LOCKED') throw mismatch();
        throw err;
      }
    },
  };
}

/** Router handlers; the origin comes from the classified sender (CONTENT, frameId 0). */
export function autofillHandlers(service: AutofillService): Handlers {
  const contentOrigin = (sender: SenderInfo): string => {
    if (sender.kind !== 'CONTENT')
      throw new AppError('FORBIDDEN', 'This sender may not send that message.');
    return sender.origin;
  };
  return {
    'autofill.query': (_payload, { sender }) => service.query(contentOrigin(sender)),
    'autofill.fill': ({ itemId }, { sender }) => service.fill(contentOrigin(sender), itemId),
  };
}
