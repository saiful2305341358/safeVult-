/**
 * Vault items (TRD §6–7, AppFlow D12–D15): fetch + cache ciphertext, decrypt for the dashboard,
 * encrypt on save. SECURITY: TRD §12.1 — only `EncField`s and the item UUID go to the API;
 * passwords leave this module only via `getItem({reveal:true})` and autofill.
 */
import {
  AppError,
  ITEM_FIELDS,
  LIMITS,
  STORAGE_KEYS,
  vaultItemDtoSchema,
  vaultItemsResponseSchema,
  type ItemField,
  type VaultItemDTO,
  type VaultItemSummary,
} from '@securevault/shared';
import { decryptField, encryptField, itemAad, randomUUID } from '@securevault/crypto';
import { z } from 'zod';
import type { ApiClient } from './api-client.js';
import { readKey, removeKeys, writeKey } from './storage.js';
import { fromWire, toWire, type UnlockedVault, type VaultSessionService } from './vault-session.js';

export const DUPLICATE_ITEM_MESSAGE = 'You already saved this username for this site.';
export const ITEM_NOT_FOUND_MESSAGE = 'This login no longer exists.';
export const INVALID_URL_MESSAGE =
  'Enter a web address starting with https:// (or http://localhost).';

const indexEntrySchema = z
  .object({ id: z.uuid(), origin: z.string(), username: z.string() })
  .strict();
export type IndexEntry = z.infer<typeof indexEntrySchema>;

/** `sv.vaultCache.v1` (TRD §5.3): ciphertext + decrypted origin/username only. */
const cacheSchema = z
  .object({
    items: z.array(vaultItemDtoSchema),
    index: z.array(indexEntrySchema),
    fetchedAt: z.number(),
  })
  .strict();
type Cache = z.infer<typeof cacheSchema>;

const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Normalize what the user typed (AppFlow D13): bare domains get `https://`; only `https:` or
 * `http://localhost|127.0.0.1` are accepted. Returns the URL, its origin and host.
 */
export function normalizeUrl(input: string): { url: string; origin: string; host: string } {
  const trimmed = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    throw invalidUrl();
  }
  const ok =
    u.hostname !== '' &&
    (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(u.hostname))) &&
    u.username === '' &&
    u.password === '';
  if (!ok || u.href.length > LIMITS.urlMaxChars) throw invalidUrl();
  return { url: u.href, origin: u.origin, host: u.host };
}

function invalidUrl(): AppError {
  return new AppError('VALIDATION_ERROR', 'Some fields are invalid.', {
    fieldErrors: { url: [INVALID_URL_MESSAGE] },
  });
}

export interface VaultService {
  list(): Promise<VaultItemSummary[]>;
  getItem(id: string, reveal: boolean): Promise<VaultItemSummary & { password?: string }>;
  getEncrypted(id: string): Promise<VaultItemDTO>;
  create(input: {
    url: string;
    username: string;
    password: string;
    force?: boolean;
  }): Promise<VaultItemSummary>;
  update(input: {
    id: string;
    url: string;
    username: string;
    password: string;
  }): Promise<VaultItemSummary>;
  remove(id: string): Promise<void>;
  /** Index entries whose origin equals `origin` exactly (autofill, capture). */
  findByOrigin(origin: string): Promise<IndexEntry[]>;
  /** Decrypt one field of a cached item (autofill/capture), or null if missing. */
  decryptItemField(id: string, field: ItemField): Promise<string | null>;
  /** Drop the cache so the next call refetches (e.g. after key changes). */
  invalidate(): Promise<void>;
}

export function createVaultService(api: ApiClient, session: VaultSessionService): VaultService {
  const readCache = (): Promise<Cache | null> =>
    readKey('session', STORAGE_KEYS.session.vaultCache, cacheSchema);
  const writeCache = (cache: Cache): Promise<void> =>
    writeKey('session', STORAGE_KEYS.session.vaultCache, cache);

  async function decrypt(v: UnlockedVault, item: VaultItemDTO, field: ItemField): Promise<string> {
    return decryptField(v.key, fromWire(item[field]), itemAad(item.id, field));
  }

  /** Decrypted url/username; null when the item can't be decrypted (kept, flagged). */
  async function headline(
    v: UnlockedVault,
    item: VaultItemDTO,
  ): Promise<{ url: string; origin: string; host: string; username: string } | null> {
    try {
      const url = await decrypt(v, item, 'url');
      const username = await decrypt(v, item, 'username');
      const u = new URL(url);
      return { url, origin: u.origin, host: u.host, username };
    } catch {
      return null;
    }
  }

  async function summarize(v: UnlockedVault, item: VaultItemDTO): Promise<VaultItemSummary> {
    const h = await headline(v, item);
    const base = { id: item.id, createdAt: item.createdAt, updatedAt: item.updatedAt };
    return h === null
      ? { ...base, url: '', origin: '', host: '', username: '', decryptError: true }
      : { ...base, ...h };
  }

  async function buildCache(v: UnlockedVault, items: VaultItemDTO[]): Promise<Cache> {
    const index: IndexEntry[] = [];
    for (const item of items) {
      const h = await headline(v, item);
      if (h !== null) index.push({ id: item.id, origin: h.origin, username: h.username });
    }
    return { items, index, fetchedAt: Date.now() };
  }

  async function cache(v: UnlockedVault): Promise<Cache> {
    const cached = await readCache();
    if (cached !== null) return cached;
    const { items } = await api.request('GET', '/vault/items', {
      schema: vaultItemsResponseSchema,
    });
    const fresh = await buildCache(v, items);
    await writeCache(fresh);
    return fresh;
  }

  async function findItem(v: UnlockedVault, id: string): Promise<VaultItemDTO> {
    const item = (await cache(v)).items.find((i) => i.id === id);
    if (item === undefined) throw new AppError('ITEM_NOT_FOUND', ITEM_NOT_FOUND_MESSAGE);
    return item;
  }

  async function encryptItem(
    v: UnlockedVault,
    id: string,
    plain: Record<ItemField, string>,
  ): Promise<Pick<VaultItemDTO, ItemField>> {
    const out: Partial<Pick<VaultItemDTO, ItemField>> = {};
    for (const field of ITEM_FIELDS) {
      out[field] = toWire(await encryptField(v.key, plain[field], itemAad(id, field)));
    }
    return out as Pick<VaultItemDTO, ItemField>;
  }

  /** Replace or insert one item in the cache and re-index it. */
  async function putInCache(v: UnlockedVault, item: VaultItemDTO): Promise<void> {
    const c = await cache(v);
    const items = [item, ...c.items.filter((i) => i.id !== item.id)];
    const index = c.index.filter((e) => e.id !== item.id);
    const h = await headline(v, item);
    if (h !== null) index.unshift({ id: item.id, origin: h.origin, username: h.username });
    await writeCache({ items, index, fetchedAt: c.fetchedAt });
  }

  async function dropFromCache(id: string): Promise<void> {
    const c = await readCache();
    if (c === null) return;
    await writeCache({
      items: c.items.filter((i) => i.id !== id),
      index: c.index.filter((e) => e.id !== id),
      fetchedAt: c.fetchedAt,
    });
  }

  function duplicateOf(
    c: Cache,
    origin: string,
    username: string,
    exceptId?: string,
  ): IndexEntry | undefined {
    return c.index.find((e) => e.origin === origin && e.username === username && e.id !== exceptId);
  }

  return {
    list: () =>
      session.withDek(async (v) => {
        const c = await cache(v);
        return Promise.all(c.items.map((item) => summarize(v, item)));
      }),

    getItem: (id, reveal) =>
      session.withDek(async (v) => {
        const item = await findItem(v, id);
        const summary = await summarize(v, item);
        if (!reveal || summary.decryptError === true) return summary;
        try {
          return { ...summary, password: await decrypt(v, item, 'password') };
        } catch {
          return { ...summary, decryptError: true as const };
        }
      }),

    getEncrypted: (id) => session.withDek((v) => findItem(v, id)),

    create: (input) =>
      session.withDek(async (v) => {
        const { url } = normalizeUrl(input.url);
        const { origin } = new URL(url);
        const c = await cache(v);
        const dup = duplicateOf(c, origin, input.username);
        if (dup !== undefined && input.force !== true) {
          throw new AppError('DUPLICATE_ITEM', DUPLICATE_ITEM_MESSAGE, { itemId: dup.id });
        }
        const id = randomUUID();
        const fields = await encryptItem(v, id, {
          url,
          username: input.username,
          password: input.password,
        });
        const created = await api.request('POST', '/vault/items', {
          body: { id, ...fields },
          schema: vaultItemDtoSchema,
        });
        await putInCache(v, created);
        return summarize(v, created);
      }),

    update: (input) =>
      session.withDek(async (v) => {
        const { url } = normalizeUrl(input.url);
        const current = await findItem(v, input.id);
        const fields = await encryptItem(v, input.id, {
          url,
          username: input.username,
          password: input.password,
        });
        let updated: VaultItemDTO;
        try {
          updated = await api.request('PUT', `/vault/items/${encodeURIComponent(input.id)}`, {
            body: { ...fields, version: current.version },
            schema: vaultItemDtoSchema,
          });
        } catch (err) {
          if (err instanceof AppError && err.code === 'VERSION_CONFLICT')
            await removeKeys('session', [STORAGE_KEYS.session.vaultCache]);
          if (err instanceof AppError && err.code === 'ITEM_NOT_FOUND')
            await dropFromCache(input.id);
          throw err;
        }
        await putInCache(v, updated);
        return summarize(v, updated);
      }),

    remove: (id) =>
      session.withDek(async () => {
        try {
          await api.request('DELETE', `/vault/items/${encodeURIComponent(id)}`);
        } finally {
          // Gone either way: deleted now, or ITEM_NOT_FOUND because it was deleted elsewhere.
          await dropFromCache(id);
        }
      }),

    findByOrigin: (origin) =>
      session.withDek(async (v) => (await cache(v)).index.filter((e) => e.origin === origin)),

    decryptItemField: (id, field) =>
      session.withDek(async (v) => {
        const item = (await cache(v)).items.find((i) => i.id === id);
        return item === undefined ? null : decrypt(v, item, field);
      }),

    invalidate: () => removeKeys('session', [STORAGE_KEYS.session.vaultCache]),
  };
}
