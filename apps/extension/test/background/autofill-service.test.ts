// Plan step 3.23: autofill service — exact-origin matching, locked state, fill re-checks,
// rate limit (TRD §10.3, §12.4–12.6).
import { STORAGE_KEYS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  autofillHandlers,
  createAutofillService,
  isAutofillOrigin,
  type AutofillService,
} from '../../src/background/autofill-service.js';
import { coreHandlers } from '../../src/background/index.js';
import { createRouter, type MessageSender, type Router } from '../../src/background/router.js';
import { createVaultService, type VaultService } from '../../src/background/vault-service.js';
import {
  createVaultSession,
  type VaultSessionService,
} from '../../src/background/vault-session.js';
import { fakeApi, type FakeApi } from './fake-api.js';
import { fastDeriveKek } from './fast-kdf.js';
import { installVaultServer } from './fake-vault-server.js';

const USER = '11111111-2222-4333-8444-555555555555';
const RUNTIME_ID = 'test-extension-id';
const BASE = `chrome-extension://${RUNTIME_ID}/`;
const MP = 'master password 123';

let api: FakeApi;
let session: VaultSessionService;
let items: VaultService;
let autofill: AutofillService;
let router: Router;
const LOGINS = [
  ['a', 'https://a.com/login', 'alice'],
  ['www', 'https://www.a.com', 'wendy'],
  ['port', 'https://a.com:8443/sign-in', 'pat'],
  ['b1', 'https://b.com', 'bob'],
  ['b2', 'https://b.com/other/path', 'bea'],
  ['local', 'http://localhost:5174/login', 'dev'],
] as const;
type Key = (typeof LOGINS)[number][0];
let ids: Record<Key, string>;

const content = (url: string, extra: Partial<MessageSender> = {}): MessageSender => ({
  id: RUNTIME_ID,
  url,
  frameId: 0,
  tab: { id: 7 } as MessageSender['tab'],
  ...extra,
});

beforeEach(async () => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  api = fakeApi();
  installVaultServer(api);
  session = createVaultSession(api.client, { deriveKek: fastDeriveKek });
  items = createVaultService(api.client, session);
  autofill = createAutofillService(items);
  router = createRouter({
    handlers: autofillHandlers(autofill),
    runtimeId: RUNTIME_ID,
    extensionBaseUrl: BASE,
  });
  await fakeBrowser.storage.local.set({
    [STORAGE_KEYS.local.auth]: {
      token: 'T'.repeat(43),
      expiresAt: '2099-01-01T00:00:00.000Z',
      userId: USER,
      email: 'a@example.com',
      hasVault: false,
    },
  });
  await session.setup(MP);
  ids = {} as Record<Key, string>;
  for (const [key, url, username] of LOGINS) {
    ids[key] = (await items.create({ url, username, password: `pw-${key}` })).id;
  }
});

describe('isAutofillOrigin', () => {
  it.each([
    ['https://a.com', true],
    ['http://localhost:5174', true],
    ['http://127.0.0.1', true],
    ['http://a.com', false],
    ['http://localhost.evil.com', false],
    ['file://', false],
    ['not a url', false],
  ])('%s → %s', (origin, ok) => {
    expect(isAutofillOrigin(origin)).toBe(ok);
  });
});

describe('autofill.query', () => {
  it('exact origin only: https://a.com ≠ www ≠ http ≠ :8443', async () => {
    expect(await autofill.query('https://a.com')).toEqual({
      state: 'single',
      accounts: [{ id: ids.a, username: 'alice' }],
    });
    expect(await autofill.query('https://www.a.com')).toEqual({
      state: 'single',
      accounts: [{ id: ids.www, username: 'wendy' }],
    });
    expect(await autofill.query('https://a.com:8443')).toEqual({
      state: 'single',
      accounts: [{ id: ids.port, username: 'pat' }],
    });
    expect(await autofill.query('https://sub.a.com')).toEqual({ state: 'none', accounts: [] });
  });

  it('an http:// (non-localhost) page gets nothing, even for the same host', async () => {
    expect(await autofill.query('http://a.com')).toEqual({ state: 'none', accounts: [] });
  });

  it('http://localhost is allowed', async () => {
    expect((await autofill.query('http://localhost:5174')).state).toBe('single');
    expect((await autofill.query('http://localhost:5175')).state).toBe('none');
  });

  it('two logins for the same origin (different paths) → multiple', async () => {
    const r = await autofill.query('https://b.com');
    expect(r.state).toBe('multiple');
    expect(r.accounts.map((a) => a.username).sort()).toEqual(['bea', 'bob']);
  });

  it('never returns passwords', async () => {
    expect(JSON.stringify(await autofill.query('https://b.com'))).not.toContain('pw-');
  });

  it('locked → locked with no accounts; signed out / no vault → none', async () => {
    await session.lock('manual');
    expect(await autofill.query('https://a.com')).toEqual({ state: 'locked', accounts: [] });
    await fakeBrowser.storage.local.remove(STORAGE_KEYS.local.auth);
    expect(await autofill.query('https://a.com')).toEqual({ state: 'none', accounts: [] });
  });

  it('locked on an ineligible page → none (no hint on http pages)', async () => {
    await session.lock('manual');
    expect(await autofill.query('http://a.com')).toEqual({ state: 'none', accounts: [] });
  });
});

describe('autofill.fill', () => {
  it('returns username + password for an exact-origin match', async () => {
    expect(await autofill.fill('https://a.com', ids.a)).toEqual({
      username: 'alice',
      password: 'pw-a',
    });
  });

  it.each([
    ['www subdomain', 'https://www.a.com'],
    ['scheme', 'http://a.com'],
    ['port', 'https://a.com:8443'],
    ['other site', 'https://evil.example'],
  ])('another origin (%s) asking for a.com item → ORIGIN_MISMATCH', async (_l, origin) => {
    await expect(autofill.fill(origin, ids.a)).rejects.toMatchObject({ code: 'ORIGIN_MISMATCH' });
  });

  it('unknown item → ORIGIN_MISMATCH', async () => {
    await expect(
      autofill.fill('https://a.com', '00000000-0000-4000-8000-000000000000'),
    ).rejects.toMatchObject({ code: 'ORIGIN_MISMATCH' });
  });

  it('item deleted after the query → ORIGIN_MISMATCH', async () => {
    await items.remove(ids.a);
    await expect(autofill.fill('https://a.com', ids.a)).rejects.toMatchObject({
      code: 'ORIGIN_MISMATCH',
    });
  });

  it('locked → ORIGIN_MISMATCH (silent), nothing decrypted', async () => {
    await session.lock('manual');
    await expect(autofill.fill('https://a.com', ids.a)).rejects.toMatchObject({
      code: 'ORIGIN_MISMATCH',
    });
  });
});

describe('through the router (origin from sender, top frame, rate limit)', () => {
  const fill = (itemId: string, sender: MessageSender) =>
    router({ type: 'autofill.fill', payload: { itemId } }, sender);

  it('origin comes from sender.url, not the payload', async () => {
    expect(
      await router(
        { type: 'autofill.fill', payload: { itemId: ids.a, origin: 'https://a.com' } },
        content('https://evil.example/'),
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await fill(ids.a, content('https://evil.example/'))).toMatchObject({
      ok: false,
      error: { code: 'ORIGIN_MISMATCH' },
    });
    expect(await fill(ids.a, content('https://a.com/login?x=1'))).toEqual({
      ok: true,
      data: { username: 'alice', password: 'pw-a' },
    });
  });

  it('a sub-frame (frameId ≠ 0) is refused for query and fill', async () => {
    const iframe = content('https://a.com/login', { frameId: 3 });
    expect(await fill(ids.a, iframe)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await router({ type: 'autofill.query' }, iframe)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
  });

  it('extension pages may not call autofill', async () => {
    const page = { id: RUNTIME_ID, url: `${BASE}dashboard.html#/` };
    expect(await fill(ids.a, page)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('query result through the router', async () => {
    expect(await router({ type: 'autofill.query' }, content('https://b.com/'))).toMatchObject({
      ok: true,
      data: { state: 'multiple' },
    });
  });

  it('rate limit: 10 fills/min per tab, then RATE_LIMITED; other tabs unaffected', async () => {
    const tab7 = content('https://a.com/');
    for (let i = 0; i < 10; i++) expect((await fill(ids.a, tab7)).ok).toBe(true);
    expect(await fill(ids.a, tab7)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    const tab8 = content('https://a.com/', { tab: { id: 8 } as MessageSender['tab'] });
    expect((await fill(ids.a, tab8)).ok).toBe(true);
  });

  it('coreHandlers wires autofill.query/autofill.fill', () => {
    const h = coreHandlers({
      api: api.client,
      vault: session,
      items,
      recovery: {} as never,
      capture: {} as never,
    });
    expect(typeof h['autofill.query']).toBe('function');
    expect(typeof h['autofill.fill']).toBe('function');
  });
});
