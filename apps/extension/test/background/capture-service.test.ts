// Plan step 3.26: capture service — save/update/none/locked, pending per tab for 120 s, never
// returns the password (TRD §10.5, AppFlow C4).
import { STORAGE_KEYS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTURE_TTL_MS,
  captureHandlers,
  captureUrl,
  createCaptureService,
  type CaptureService,
} from '../../src/background/capture-service.js';
import { createRouter, type MessageSender, type Router } from '../../src/background/router.js';
import { createVaultService, type VaultService } from '../../src/background/vault-service.js';
import {
  createVaultSession,
  type VaultSessionService,
} from '../../src/background/vault-session.js';
import { fakeApi } from './fake-api.js';
import { fastDeriveKek } from './fast-kdf.js';
import { installVaultServer } from './fake-vault-server.js';

const USER = '11111111-2222-4333-8444-555555555555';
const RUNTIME_ID = 'test-extension-id';
const BASE = `chrome-extension://${RUNTIME_ID}/`;

let session: VaultSessionService;
let items: VaultService;
let capture: CaptureService;
let router: Router;
let clock: number;

const tab = (tabId = 7, url = 'https://a.com/login?next=%2Fhome#frag') => ({
  tabId,
  origin: new URL(url).origin,
  url,
});
const content = (url: string, tabId = 7): MessageSender => ({
  id: RUNTIME_ID,
  url,
  frameId: 0,
  tab: { id: tabId } as MessageSender['tab'],
});
const stored = async () =>
  (await fakeBrowser.storage.session.get(STORAGE_KEYS.session.capture))[
    STORAGE_KEYS.session.capture
  ] as Record<string, { password: string }> | undefined;

beforeEach(async () => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  const api = fakeApi();
  installVaultServer(api);
  session = createVaultSession(api.client, { deriveKek: fastDeriveKek });
  items = createVaultService(api.client, session);
  clock = 1_000_000;
  capture = createCaptureService(items, () => clock);
  router = createRouter({
    handlers: captureHandlers(capture),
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
  await session.setup('master password 123');
  await items.create({ url: 'https://a.com/signin', username: 'alice', password: 'old-pass' });
});

describe('captureUrl', () => {
  it('keeps origin + path, drops query and fragment', () => {
    expect(captureUrl('https://a.com:8443/login?token=abc#x')).toBe('https://a.com:8443/login');
  });
});

describe('capture.submitted decisions', () => {
  it('new username for the origin → save', async () => {
    expect(await capture.submitted(tab(), { username: 'bob', password: 'p1' })).toBe('save');
    expect(await capture.getPending(7)).toEqual({ kind: 'save', host: 'a.com', username: 'bob' });
  });

  it('same username, different password → update', async () => {
    expect(await capture.submitted(tab(), { username: 'alice', password: 'new-pass' })).toBe(
      'update',
    );
    expect(await capture.getPending(7)).toEqual({
      kind: 'update',
      host: 'a.com',
      username: 'alice',
    });
  });

  it('same username and same password → none, nothing pending', async () => {
    expect(await capture.submitted(tab(), { username: 'alice', password: 'old-pass' })).toBe(
      'none',
    );
    expect(await capture.getPending(7)).toBeNull();
  });

  it('matching is by exact origin: www / port are different sites → save', async () => {
    expect(
      await capture.submitted(tab(7, 'https://www.a.com/login'), {
        username: 'alice',
        password: 'old-pass',
      }),
    ).toBe('save');
  });

  it('http (non-localhost) page → none; localhost http → save', async () => {
    expect(
      await capture.submitted(tab(7, 'http://a.com/login'), { username: 'x', password: 'y' }),
    ).toBe('none');
    expect(
      await capture.submitted(tab(8, 'http://localhost:5181/login.html'), {
        username: 'x',
        password: 'y',
      }),
    ).toBe('save');
  });

  it('locked → locked, nothing stored', async () => {
    await session.lock('manual');
    expect(await capture.submitted(tab(), { username: 'bob', password: 'p1' })).toBe('locked');
    expect(await stored()).toBeUndefined();
  });

  it('signed out → none', async () => {
    await fakeBrowser.storage.local.remove(STORAGE_KEYS.local.auth);
    expect(await capture.submitted(tab(), { username: 'bob', password: 'p1' })).toBe('none');
  });
});

describe('pending capture lifetime', () => {
  it('per tab: another tab sees nothing', async () => {
    await capture.submitted(tab(7), { username: 'bob', password: 'p1' });
    expect(await capture.getPending(8)).toBeNull();
  });

  it('expires at 120 s', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    clock += CAPTURE_TTL_MS - 1;
    expect(await capture.getPending(7)).not.toBeNull();
    clock += 1;
    expect(await capture.getPending(7)).toBeNull();
    // Expired entries are removed from storage on the next access, password included.
    expect(JSON.stringify(await stored())).not.toContain('p1');
  });

  it('lock clears pending captures (no plaintext kept while locked)', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    await session.lock('manual');
    expect(await stored()).toBeUndefined();
    await session.unlock('master password 123');
    expect(await capture.getPending(7)).toBeNull();
  });

  it('tab closed → forgotten', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    await capture.forgetTab(7);
    expect(await capture.getPending(7)).toBeNull();
    expect(JSON.stringify(await stored())).not.toContain('p1');
  });
});

describe('capture.decision', () => {
  it('save creates the item (origin + path URL) and clears the pending capture', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    await capture.decide(7, 'save');
    const list = await items.list();
    const bob = list.find((i) => i.username === 'bob');
    expect(bob?.url).toBe('https://a.com/login');
    if (bob === undefined) throw new Error('not saved');
    expect((await items.getItem(bob.id, true)).password).toBe('p1');
    expect(await capture.getPending(7)).toBeNull();
    await capture.decide(7, 'save'); // second click: no-op
    expect((await items.list()).filter((i) => i.username === 'bob')).toHaveLength(1);
  });

  it('update changes the password and keeps the saved URL', async () => {
    await capture.submitted(tab(), { username: 'alice', password: 'new-pass' });
    await capture.decide(7, 'update');
    const list = await items.list();
    expect(list).toHaveLength(1);
    const alice = list[0];
    if (alice === undefined) throw new Error('missing');
    expect(alice.url).toBe('https://a.com/signin');
    expect((await items.getItem(alice.id, true)).password).toBe('new-pass');
  });

  it('save that raced with the same login being saved elsewhere updates instead of duplicating', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    await items.create({ url: 'https://a.com/', username: 'bob', password: 'other' });
    await capture.decide(7, 'save');
    const bobs = (await items.list()).filter((i) => i.username === 'bob');
    expect(bobs).toHaveLength(1);
    expect((await items.getItem(bobs[0]?.id ?? '', true)).password).toBe('p1');
  });

  it('dismiss stores nothing and clears the pending capture', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    await capture.decide(7, 'dismiss');
    expect(await items.list()).toHaveLength(1);
    expect(await capture.getPending(7)).toBeNull();
  });

  it('locked between capture and decision → no-op (lock already dropped it), nothing kept', async () => {
    await capture.submitted(tab(), { username: 'bob', password: 'p1' });
    await session.lock('manual');
    await expect(capture.decide(7, 'save')).resolves.toBeUndefined();
    expect(await stored()).toEqual({});
  });
});

describe('through the router', () => {
  it('pending survives navigation in the same tab (another origin asks) and never returns the password', async () => {
    expect(
      await router(
        { type: 'capture.submitted', payload: { username: 'bob', password: 'p1-secret' } },
        content('https://a.com/login'),
      ),
    ).toEqual({ ok: true, data: { prompt: 'save' } });
    const res = await router({ type: 'capture.getPending' }, content('https://www.a.com/home'));
    expect(res).toEqual({ ok: true, data: { kind: 'save', host: 'a.com', username: 'bob' } });
    expect(JSON.stringify(res)).not.toContain('p1-secret');
  });

  it('decision via the router creates the item', async () => {
    await router(
      { type: 'capture.submitted', payload: { username: 'bob', password: 'p1' } },
      content('https://a.com/login'),
    );
    expect(
      await router(
        { type: 'capture.decision', payload: { action: 'save' } },
        content('https://a.com/x'),
      ),
    ).toEqual({ ok: true, data: {} });
    expect((await items.list()).map((i) => i.username).sort()).toEqual(['alice', 'bob']);
  });

  it('payload origin is rejected; extension pages and sub-frames are refused', async () => {
    expect(
      await router(
        {
          type: 'capture.submitted',
          payload: { username: 'b', password: 'p', origin: 'https://x' },
        },
        content('https://a.com/login'),
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(
      await router(
        { type: 'capture.getPending' },
        { id: RUNTIME_ID, url: `${BASE}dashboard.html#/` },
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(
      await router({ type: 'capture.getPending' }, { ...content('https://a.com/'), frameId: 2 }),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('rate limit: 10 submits/min per tab', async () => {
    const submit = () =>
      router(
        { type: 'capture.submitted', payload: { username: 'alice', password: 'old-pass' } },
        content('https://a.com/login'),
      );
    for (let i = 0; i < 10; i++) expect((await submit()).ok).toBe(true);
    expect(await submit()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
  });
});
