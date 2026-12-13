// Plan step 3.6: vault service — CRUD, cache + origin index, duplicates, URL normalization,
// per-item decrypt errors (TRD §6–7, AppFlow D12–D15).
import { STORAGE_KEYS, type VaultItemDTO } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createVaultService,
  normalizeUrl,
  type VaultService,
} from '../../src/background/vault-service.js';
import {
  createVaultSession,
  type VaultSessionService,
} from '../../src/background/vault-session.js';
import { fakeApi, type FakeApi } from './fake-api.js';
import { fastDeriveKek } from './fast-kdf.js';
import { installVaultServer, type FakeVaultServer } from './fake-vault-server.js';

const USER = '11111111-2222-4333-8444-555555555555';

let api: FakeApi;
let server: FakeVaultServer;
let session: VaultSessionService;
let vault: VaultService;

beforeEach(async () => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  api = fakeApi();
  server = installVaultServer(api);
  session = createVaultSession(api.client, { deriveKek: fastDeriveKek });
  vault = createVaultService(api.client, session);
  await fakeBrowser.storage.local.set({
    [STORAGE_KEYS.local.auth]: {
      token: 'T'.repeat(43),
      expiresAt: '2099-01-01T00:00:00.000Z',
      userId: USER,
      email: 'a@example.com',
      hasVault: false,
    },
  });
  await session.setup('master password 123');
});

const cacheRaw = async () =>
  (await fakeBrowser.storage.session.get(STORAGE_KEYS.session.vaultCache))[
    STORAGE_KEYS.session.vaultCache
  ] as
    | {
        items: VaultItemDTO[];
        index: { id: string; origin: string; username: string }[];
        fetchedAt: number;
      }
    | undefined;

describe('normalizeUrl', () => {
  it.each([
    ['example.com', 'https://example.com/', 'https://example.com', 'example.com'],
    [
      '  accounts.example.com/login  ',
      'https://accounts.example.com/login',
      'https://accounts.example.com',
      'accounts.example.com',
    ],
    [
      'https://a.example:8443/x?y=1',
      'https://a.example:8443/x?y=1',
      'https://a.example:8443',
      'a.example:8443',
    ],
    [
      'http://localhost:5174/login',
      'http://localhost:5174/login',
      'http://localhost:5174',
      'localhost:5174',
    ],
    ['http://127.0.0.1:5175', 'http://127.0.0.1:5175/', 'http://127.0.0.1:5175', '127.0.0.1:5175'],
    ['HTTPS://Example.COM', 'https://example.com/', 'https://example.com', 'example.com'],
  ])('%s → %s', (input, url, origin, host) => {
    expect(normalizeUrl(input)).toEqual({ url, origin, host });
  });

  it.each([
    ['plain http', 'http://example.com'],
    ['ftp', 'ftp://example.com'],
    ['javascript', 'javascript:alert(1)'],
    ['empty', '   '],
    ['credentials', 'https://user:pw@example.com'],
    ['spaces', 'https://exa mple.com'],
    ['too long', `example.com/${'a'.repeat(2048)}`],
  ])('rejects %s', (_label, input) => {
    expect(() => normalizeUrl(input)).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
  });
});

describe('CRUD + cache', () => {
  it('list is empty for a new vault', async () => {
    expect(await vault.list()).toEqual([]);
  });

  it('create normalizes, encrypts, caches and indexes; the API sees only ciphertext', async () => {
    const s = await vault.create({
      url: 'accounts.example.com/login?next=1',
      username: 'zoe',
      password: 'hunter2-pw',
    });
    expect(s).toMatchObject({
      url: 'https://accounts.example.com/login?next=1',
      origin: 'https://accounts.example.com',
      host: 'accounts.example.com',
      username: 'zoe',
    });
    expect(s).not.toHaveProperty('password');
    const body = JSON.stringify(
      api.calls.find((c) => c.method === 'POST' && c.path === '/vault/items')?.body,
    );
    for (const plain of ['hunter2-pw', 'zoe', 'accounts.example.com'])
      expect(body).not.toContain(plain);
    expect(server.items.get(s.id)?.id).toBe(s.id);

    const cache = await cacheRaw();
    expect(cache?.index).toEqual([
      { id: s.id, origin: 'https://accounts.example.com', username: 'zoe' },
    ]);
    // Cache = ciphertext + origin/username only: no password, no full URL path.
    const raw = JSON.stringify(cache);
    expect(raw).not.toContain('hunter2-pw');
    expect(raw).not.toContain('/login?next=1');
    expect(await vault.list()).toEqual([s]);
  });

  it('list fetches once and then serves from the cache', async () => {
    await vault.list();
    await vault.list();
    expect(api.calls.filter((c) => c.method === 'GET' && c.path === '/vault/items')).toHaveLength(
      1,
    );
  });

  it('getItem(reveal:false) omits the password; reveal:true includes it', async () => {
    const s = await vault.create({ url: 'example.com', username: 'u', password: 'pw-1' });
    const hidden = await vault.getItem(s.id, false);
    expect(hidden).toEqual(s);
    expect(hidden).not.toHaveProperty('password');
    expect(await vault.getItem(s.id, true)).toEqual({ ...s, password: 'pw-1' });
  });

  it('getEncrypted returns the Base64 exactly as the API stores it', async () => {
    const s = await vault.create({ url: 'example.com', username: 'u', password: 'pw-1' });
    expect(await vault.getEncrypted(s.id)).toEqual(server.items.get(s.id));
  });

  it('update re-encrypts, bumps the version, and re-indexes', async () => {
    const s = await vault.create({ url: 'old.example', username: 'u', password: 'pw-1' });
    const u = await vault.update({
      id: s.id,
      url: 'new.example',
      username: 'u2',
      password: 'pw-2',
    });
    expect(u).toMatchObject({ id: s.id, origin: 'https://new.example', username: 'u2' });
    expect(server.items.get(s.id)?.version).toBe(2);
    expect((await cacheRaw())?.index).toEqual([
      { id: s.id, origin: 'https://new.example', username: 'u2' },
    ]);
    expect((await vault.getItem(s.id, true)).password).toBe('pw-2');
    // A second update uses the new version.
    await vault.update({ id: s.id, url: 'new.example', username: 'u2', password: 'pw-3' });
    expect(server.items.get(s.id)?.version).toBe(3);
  });

  it('delete removes it from the server, cache and index', async () => {
    const s = await vault.create({ url: 'example.com', username: 'u', password: 'pw' });
    await vault.remove(s.id);
    expect(server.items.has(s.id)).toBe(false);
    expect(await cacheRaw()).toMatchObject({ items: [], index: [] });
    await expect(vault.getItem(s.id, false)).rejects.toMatchObject({ code: 'ITEM_NOT_FOUND' });
  });

  it('unknown id → ITEM_NOT_FOUND', async () => {
    const id = '0e0f5d4a-1b2c-4d3e-8f90-123456789abc';
    await expect(vault.getItem(id, false)).rejects.toMatchObject({
      code: 'ITEM_NOT_FOUND',
      message: 'This login no longer exists.',
    });
    await expect(vault.getEncrypted(id)).rejects.toMatchObject({ code: 'ITEM_NOT_FOUND' });
    await expect(vault.remove(id)).rejects.toMatchObject({ code: 'ITEM_NOT_FOUND' });
  });

  it('VERSION_CONFLICT on update drops the cache so the next read refetches', async () => {
    const s = await vault.create({ url: 'example.com', username: 'u', password: 'pw' });
    const stored = server.items.get(s.id);
    if (stored === undefined) throw new Error('missing');
    server.items.set(s.id, { ...stored, version: 5 }); // changed elsewhere
    await expect(
      vault.update({ id: s.id, url: 'example.com', username: 'u', password: 'x' }),
    ).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
    });
    expect(await cacheRaw()).toBeUndefined();
    expect((await vault.getEncrypted(s.id)).version).toBe(5);
  });
});

describe('duplicates (same origin + username)', () => {
  it('→ DUPLICATE_ITEM with the existing id, unless force', async () => {
    const first = await vault.create({
      url: 'https://a.example/login',
      username: 'u',
      password: 'p1',
    });
    await expect(
      vault.create({ url: 'a.example/other', username: 'u', password: 'p2' }),
    ).rejects.toMatchObject({
      code: 'DUPLICATE_ITEM',
      message: 'You already saved this username for this site.',
      details: { itemId: first.id },
    });
    const forced = await vault.create({
      url: 'a.example/other',
      username: 'u',
      password: 'p2',
      force: true,
    });
    expect(forced.id).not.toBe(first.id);
    expect(await vault.list()).toHaveLength(2);
  });

  it('origins are exact: www, scheme and port differ; other usernames are fine', async () => {
    await vault.create({ url: 'https://a.example', username: 'u', password: 'p' });
    await vault.create({ url: 'https://www.a.example', username: 'u', password: 'p' });
    await vault.create({ url: 'https://a.example:8443', username: 'u', password: 'p' });
    await vault.create({ url: 'https://a.example', username: 'other', password: 'p' });
    expect(await vault.list()).toHaveLength(4);
    expect((await vault.findByOrigin('https://a.example')).map((e) => e.username).sort()).toEqual([
      'other',
      'u',
    ]);
  });
});

describe('decrypt errors', () => {
  it('a corrupted item is listed with decryptError (not a crash); others still decrypt', async () => {
    const good = await vault.create({ url: 'good.example', username: 'g', password: 'p' });
    const bad = await vault.create({ url: 'bad.example', username: 'b', password: 'p' });
    const stored = server.items.get(bad.id);
    if (stored === undefined) throw new Error('missing');
    const ct = Buffer.from(stored.url.ct, 'base64');
    ct[0] = (ct[0] ?? 0) ^ 1;
    server.items.set(bad.id, { ...stored, url: { ...stored.url, ct: ct.toString('base64') } });
    await vault.invalidate();

    const list = await vault.list();
    expect(list.find((i) => i.id === good.id)).toMatchObject({ username: 'g' });
    expect(list.find((i) => i.id === bad.id)).toMatchObject({
      decryptError: true,
      url: '',
      username: '',
    });
    expect(await vault.getItem(bad.id, true)).not.toHaveProperty('password');
    expect((await cacheRaw())?.index.map((e) => e.id)).toEqual([good.id]); // not autofillable
    await vault.remove(bad.id); // delete is still offered
  });
});

describe('locked vault', () => {
  it('every operation → VAULT_LOCKED', async () => {
    const s = await vault.create({ url: 'example.com', username: 'u', password: 'p' });
    await session.lock('manual');
    const ops = [
      () => vault.list(),
      () => vault.getItem(s.id, true),
      () => vault.getEncrypted(s.id),
      () => vault.create({ url: 'x.example', username: '', password: 'p' }),
      () => vault.update({ id: s.id, url: 'x.example', username: '', password: 'p' }),
      () => vault.remove(s.id),
      () => vault.findByOrigin('https://example.com'),
    ];
    for (const op of ops) await expect(op()).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
    expect(server.items.has(s.id)).toBe(true);
  });
});

describe('a lock while an operation is in flight (review finding, D-28)', () => {
  it('never writes the DEK or the cache back: the vault stays locked', async () => {
    for (let i = 0; i < 4; i++)
      await vault.create({ url: `https://s${String(i)}.example`, username: 'u', password: 'p' });
    const ops = [
      () => vault.list(),
      () => vault.findByOrigin('https://s1.example'),
      async () => {
        await vault.invalidate(); // forces a refetch + cache rebuild inside withDek
        return vault.list();
      },
    ];
    for (const [n, op] of ops.entries()) {
      for (let ticks = 0; ticks < 40; ticks++) {
        await session.unlock('master password 123');
        const running = op().catch((e: unknown) => e);
        for (let k = 0; k < ticks; k++) await Promise.resolve();
        await session.lock('manual');
        const result = await running;
        const left = await fakeBrowser.storage.session.get([
          STORAGE_KEYS.session.vault,
          STORAGE_KEYS.session.vaultCache,
        ]);
        // The fake storage returns asked-for keys that are missing with undefined values.
        const present = Object.keys(left).filter((k) => left[k] !== undefined);
        expect([n, ticks, present]).toEqual([n, ticks, []]);
        // Either it finished before the lock, or it reports VAULT_LOCKED (never a TypeError).
        if (result instanceof Error) expect(result).toMatchObject({ code: 'VAULT_LOCKED' });
      }
    }
  });
});
