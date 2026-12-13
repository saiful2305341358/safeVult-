// Plan steps 3.26 + 4.17: capture service — save/update/none/locked, verified before it is
// offered (D-27), pending per tab for 120 s, password only via same-origin reveal (TRD §10.5).
import { STORAGE_KEYS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTURE_TTL_MS,
  CAPTURE_VERIFY_WINDOW_MS,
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

const login = (username: string, password: string) => ({
  username,
  password,
  formKind: 'login' as const,
});
const signup = (username: string, password: string) => ({
  username,
  password,
  formKind: 'signup' as const,
});
const change = (username: string, password: string, currentPassword?: string) => ({
  username,
  password,
  formKind: 'change' as const,
  ...(currentPassword === undefined ? {} : { currentPassword }),
});
const prompt = (over: Partial<Record<string, unknown>> = {}) => ({
  kind: 'save',
  host: 'a.com',
  url: 'https://a.com/login',
  username: 'bob',
  formKind: 'login',
  verified: false,
  ...over,
});
/** Submit + the page reporting success (D-27). */
async function verified(creds: Parameters<CaptureService['submitted']>[1], tabId = 7) {
  const p = await capture.submitted(tab(tabId), creds);
  await capture.outcome(tabId, 'success');
  return p;
}

describe('capture.submitted decisions', () => {
  it('new username for the origin → save (unverified until the page reports success)', async () => {
    expect(await capture.submitted(tab(), login('bob', 'p1'))).toBe('save');
    expect(await capture.getPending(7)).toEqual(prompt());
  });

  it('same username, different password → update', async () => {
    expect(await capture.submitted(tab(), login('alice', 'new-pass'))).toBe('update');
    expect(await capture.getPending(7)).toEqual(prompt({ kind: 'update', username: 'alice' }));
  });

  it('ordinary login with the saved password → none, nothing pending', async () => {
    expect(await capture.submitted(tab(), login('alice', 'old-pass'))).toBe('none');
    expect(await capture.getPending(7)).toBeNull();
  });

  it('registration of a new account → save with formKind signup', async () => {
    expect(await capture.submitted(tab(), signup('new@a.com', 'n1'))).toBe('save');
    expect(await capture.getPending(7)).toEqual(
      prompt({ username: 'new@a.com', formKind: 'signup' }),
    );
  });

  it('matching is by exact origin: www / port are different sites → save', async () => {
    expect(
      await capture.submitted(tab(7, 'https://www.a.com/login'), login('alice', 'old-pass')),
    ).toBe('save');
  });

  it('http (non-localhost) page → none; localhost http → save', async () => {
    expect(await capture.submitted(tab(7, 'http://a.com/login'), login('x', 'y'))).toBe('none');
    expect(
      await capture.submitted(tab(8, 'http://localhost:5181/login.html'), login('x', 'y')),
    ).toBe('save');
  });

  it('locked → locked, nothing stored', async () => {
    await session.lock('manual');
    expect(await capture.submitted(tab(), login('bob', 'p1'))).toBe('locked');
    expect(await stored()).toBeUndefined();
  });

  it('signed out → none', async () => {
    await fakeBrowser.storage.local.remove(STORAGE_KEYS.local.auth);
    expect(await capture.submitted(tab(), login('bob', 'p1'))).toBe('none');
  });
});

describe('password-change forms: which account (D-27)', () => {
  beforeEach(async () => {
    await items.create({ url: 'https://a.com/signin', username: 'bob', password: 'bob-old' });
  });

  it('several accounts, no username field → the one whose password is the current password', async () => {
    expect(await capture.submitted(tab(), change('', 'bob-new', 'bob-old'))).toBe('update');
    expect(await capture.getPending(7)).toEqual(
      prompt({ kind: 'update', username: 'bob', formKind: 'change' }),
    );
  });

  it('current password unknown + username given → that account', async () => {
    expect(await capture.submitted(tab(), change('alice', 'alice-new', 'typo'))).toBe('update');
    expect((await capture.getPending(7))?.username).toBe('alice');
  });

  it('several accounts and nothing to tell them apart → none (no guess)', async () => {
    expect(await capture.submitted(tab(), change('', 'x-new'))).toBe('none');
    expect(await capture.submitted(tab(), change('', 'x-new', 'not-a-saved-password'))).toBe(
      'none',
    );
    expect(await capture.getPending(7)).toBeNull();
  });

  it('two accounts share the current password → the username decides; without one → none', async () => {
    await items.create({ url: 'https://a.com/', username: 'carol', password: 'bob-old' });
    expect(await capture.submitted(tab(), change('', 'n', 'bob-old'))).toBe('none');
    expect(await capture.submitted(tab(), change('carol', 'n', 'bob-old'))).toBe('update');
    expect((await capture.getPending(7))?.username).toBe('carol');
  });

  it('only one account for the site and no username → that account', async () => {
    const other = tab(7, 'https://b.com/settings/password');
    await items.create({ url: 'https://b.com/', username: 'solo', password: 's-old' });
    expect(await capture.submitted(other, change('', 's-new'))).toBe('update');
    expect((await capture.getPending(7))?.username).toBe('solo');
  });

  it('nothing saved for the site → save', async () => {
    expect(await capture.submitted(tab(7, 'https://c.com/pw'), change('', 'c-new'))).toBe('save');
  });

  it('the next page asks right after the submit → it waits until the capture is stored', async () => {
    const submit = capture.submitted(tab(), change('', 'bob-new', 'bob-old'));
    const next = capture.getPending(7); // form POST navigated; new page's content script asks
    expect(await next).toEqual(prompt({ kind: 'update', username: 'bob', formKind: 'change' }));
    expect(await submit).toBe('update');
  });

  it('new password equals the saved one → none', async () => {
    expect(await capture.submitted(tab(), change('', 'bob-old', 'bob-old'))).toBe('none');
  });
});

describe('verification (D-27)', () => {
  it('success → verified prompt; failure / unknown → dropped, password gone', async () => {
    await capture.submitted(tab(), login('bob', 'p1'));
    expect(await capture.outcome(7, 'success')).toEqual(prompt({ verified: true }));
    expect(await capture.getPending(7)).toEqual(prompt({ verified: true }));

    for (const outcome of ['failure', 'unknown'] as const) {
      await capture.submitted(tab(), login('bob', 'p1-secret'));
      expect(await capture.outcome(7, outcome)).toBeNull();
      expect(await capture.getPending(7)).toBeNull();
      expect(JSON.stringify(await stored())).not.toContain('p1-secret');
    }
  });

  it('no report within the verify window → dropped; a late success verifies nothing', async () => {
    await capture.submitted(tab(), login('bob', 'p1'));
    clock += CAPTURE_VERIFY_WINDOW_MS;
    expect(await capture.outcome(7, 'success')).toBeNull();
    expect(await capture.getPending(7)).toBeNull();
  });

  it('a verified capture lives on to 120 s from the submit', async () => {
    await capture.submitted(tab(), login('bob', 'p1'));
    clock += CAPTURE_VERIFY_WINDOW_MS - 1;
    await capture.outcome(7, 'success');
    clock = 1_000_000 + CAPTURE_TTL_MS - 1;
    expect(await capture.getPending(7)).not.toBeNull();
    clock += 1;
    expect(await capture.getPending(7)).toBeNull();
    expect(JSON.stringify(await stored())).not.toContain('p1');
  });

  it('outcome with nothing pending → null; while locked → null', async () => {
    expect(await capture.outcome(7, 'success')).toBeNull();
    await capture.submitted(tab(), login('bob', 'p1'));
    await session.lock('manual');
    expect(await capture.outcome(7, 'success')).toBeNull();
  });

  it('unverified: Save does nothing (never stored without verified success)', async () => {
    await capture.submitted(tab(), login('bob', 'p1'));
    await capture.decide(7, 'save');
    expect(await items.list()).toHaveLength(1);
    expect(JSON.stringify(await stored())).not.toContain('p1');
  });
});

describe('pending capture lifetime', () => {
  it('the vault locks while a submit is still matching accounts → no password left behind', async () => {
    for (let i = 0; i < 4; i++)
      await items.create({
        url: 'https://a.com/',
        username: `u${String(i)}`,
        password: `p${String(i)}`,
      });
    // Lock at every point of the submit's async work (it decrypts several items).
    for (let ticks = 0; ticks < 60; ticks++) {
      await session.unlock('master password 123');
      const submit = capture.submitted(tab(), change('', 'NEW-SECRET', 'p2'));
      for (let k = 0; k < ticks; k++) await Promise.resolve();
      const locking = session.lock('manual');
      await submit;
      await locking;
      expect([ticks, JSON.stringify((await stored()) ?? null)]).not.toContainEqual(
        expect.stringContaining('NEW-SECRET'),
      );
    }
  });

  it('the vault locks while an outcome is being recorded → the password is not written back', async () => {
    for (let ticks = 0; ticks < 30; ticks++) {
      await session.unlock('master password 123');
      await capture.submitted(tab(), login('bob', 'OUT-SECRET'));
      const out = capture.outcome(7, 'success');
      for (let k = 0; k < ticks; k++) await Promise.resolve();
      const locking = session.lock('manual');
      await out;
      await locking;
      expect([ticks, JSON.stringify((await stored()) ?? null)]).not.toContainEqual(
        expect.stringContaining('OUT-SECRET'),
      );
    }
  });

  it('purge() drops expired and unverified-too-long captures without any other call', async () => {
    await capture.submitted(tab(), login('bob', 'PURGE-SECRET'));
    clock += CAPTURE_VERIFY_WINDOW_MS;
    expect(JSON.stringify(await stored())).toContain('PURGE-SECRET'); // nothing touched it yet
    await capture.purge();
    expect(JSON.stringify(await stored())).not.toContain('PURGE-SECRET');
  });

  it('per tab: another tab sees nothing', async () => {
    await capture.submitted(tab(7), login('bob', 'p1'));
    expect(await capture.getPending(8)).toBeNull();
    expect(await capture.outcome(8, 'success')).toBeNull();
  });

  it('lock clears pending captures (no plaintext kept while locked)', async () => {
    await verified(login('bob', 'p1'));
    await session.lock('manual');
    expect(await stored()).toBeUndefined();
    await session.unlock('master password 123');
    expect(await capture.getPending(7)).toBeNull();
  });

  it('tab closed → forgotten', async () => {
    await verified(login('bob', 'p1'));
    await capture.forgetTab(7);
    expect(await capture.getPending(7)).toBeNull();
    expect(JSON.stringify(await stored())).not.toContain('p1');
  });
});

describe('capture.reveal (banner [Show], D-27)', () => {
  it('verified + same origin → the password', async () => {
    await verified(login('bob', 'p1'));
    expect(await capture.reveal(7, 'https://a.com')).toBe('p1');
  });

  it('refused before verification, from another origin or tab, after a decision', async () => {
    await capture.submitted(tab(), login('bob', 'p1'));
    await expect(capture.reveal(7, 'https://a.com')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await capture.outcome(7, 'success');
    await expect(capture.reveal(7, 'https://www.a.com')).rejects.toMatchObject({
      code: 'ORIGIN_MISMATCH',
    });
    await expect(capture.reveal(8, 'https://a.com')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await capture.decide(7, 'dismiss');
    await expect(capture.reveal(7, 'https://a.com')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('locked → VAULT_LOCKED', async () => {
    await verified(login('bob', 'p1'));
    await session.lock('manual');
    await expect(capture.reveal(7, 'https://a.com')).rejects.toMatchObject({
      code: 'VAULT_LOCKED',
    });
  });
});

describe('capture.decision', () => {
  it('save creates the item (origin + path URL) and clears the pending capture', async () => {
    await verified(login('bob', 'p1'));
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
    await verified(login('alice', 'new-pass'));
    await capture.decide(7, 'update');
    const list = await items.list();
    expect(list).toHaveLength(1);
    const alice = list[0];
    if (alice === undefined) throw new Error('missing');
    expect(alice.url).toBe('https://a.com/signin');
    expect((await items.getItem(alice.id, true)).password).toBe('new-pass');
  });

  it('change form: updates the right one of several accounts, keeps its URL + username, no duplicate', async () => {
    const bob = await items.create({ url: 'https://a.com/b', username: 'bob', password: 'b-old' });
    await verified(change('', 'b-new', 'b-old'));
    await capture.decide(7, 'update');
    const list = await items.list();
    expect(list).toHaveLength(2);
    const after = await items.getItem(bob.id, true);
    expect(after).toMatchObject({ url: 'https://a.com/b', username: 'bob', password: 'b-new' });
    const alice = list.find((i) => i.username === 'alice');
    expect((await items.getItem(alice?.id ?? '', true)).password).toBe('old-pass');
  });

  it('change form with a changed username: updates the account found by current password', async () => {
    await verified(change('alice2', 'a-new', 'old-pass'));
    await capture.decide(7, 'update');
    const list = await items.list();
    expect(list).toHaveLength(1);
    expect(await items.getItem(list[0]?.id ?? '', true)).toMatchObject({
      username: 'alice2',
      password: 'a-new',
      url: 'https://a.com/signin',
    });
  });

  it('update target deleted meanwhile → saved as a new login', async () => {
    await verified(login('alice', 'new-pass'));
    const [alice] = await items.list();
    await items.remove(alice?.id ?? '');
    await capture.decide(7, 'update');
    const list = await items.list();
    expect(list.map((i) => i.username)).toEqual(['alice']);
    expect(list[0]?.url).toBe('https://a.com/login');
  });

  it('save that raced with the same login being saved elsewhere updates instead of duplicating', async () => {
    await verified(login('bob', 'p1'));
    await items.create({ url: 'https://a.com/', username: 'bob', password: 'other' });
    await capture.decide(7, 'save');
    const bobs = (await items.list()).filter((i) => i.username === 'bob');
    expect(bobs).toHaveLength(1);
    expect((await items.getItem(bobs[0]?.id ?? '', true)).password).toBe('p1');
  });

  it('dismiss stores nothing and clears the pending capture', async () => {
    await verified(login('bob', 'p1'));
    await capture.decide(7, 'dismiss');
    expect(await items.list()).toHaveLength(1);
    expect(await capture.getPending(7)).toBeNull();
  });

  it('locked between capture and decision → no-op (lock already dropped it), nothing kept', async () => {
    await verified(login('bob', 'p1'));
    await session.lock('manual');
    await expect(capture.decide(7, 'save')).resolves.toBeUndefined();
    expect(await stored()).toBeUndefined(); // lock removed the key; nothing written back
  });
});

describe('through the router', () => {
  const submitted = (payload: Record<string, unknown>, url = 'https://a.com/login') =>
    router({ type: 'capture.submitted', payload: { formKind: 'login', ...payload } }, content(url));

  it('pending survives navigation in the same tab (another origin asks) and never returns the password', async () => {
    expect(await submitted({ username: 'bob', password: 'p1-secret' })).toEqual({
      ok: true,
      data: { prompt: 'save' },
    });
    const out = await router(
      { type: 'capture.outcome', payload: { outcome: 'success' } },
      content('https://www.a.com/home'),
    );
    expect(out).toEqual({ ok: true, data: prompt({ verified: true }) });
    const res = await router({ type: 'capture.getPending' }, content('https://www.a.com/home'));
    expect(res).toEqual({ ok: true, data: prompt({ verified: true }) });
    expect(JSON.stringify([out, res])).not.toContain('p1-secret');
    // [Show] from the other origin is refused; from the capture origin it works.
    expect(
      await router({ type: 'capture.reveal' }, content('https://www.a.com/home')),
    ).toMatchObject({ ok: false, error: { code: 'ORIGIN_MISMATCH' } });
    expect(await router({ type: 'capture.reveal' }, content('https://a.com/welcome'))).toEqual({
      ok: true,
      data: { password: 'p1-secret' },
    });
  });

  it('decision via the router creates the item', async () => {
    await submitted({ username: 'bob', password: 'p1' });
    await router(
      { type: 'capture.outcome', payload: { outcome: 'success' } },
      content('https://a.com/x'),
    );
    expect(
      await router(
        { type: 'capture.decision', payload: { action: 'save' } },
        content('https://a.com/x'),
      ),
    ).toEqual({ ok: true, data: {} });
    expect((await items.list()).map((i) => i.username).sort()).toEqual(['alice', 'bob']);
  });

  it('payload origin / unknown keys / bad form kind are rejected; pages and sub-frames refused', async () => {
    for (const bad of [
      { username: 'b', password: 'p', origin: 'https://x' },
      { username: 'b', password: 'p', formKind: 'reset' },
    ])
      expect(await submitted(bad)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
    expect(
      await router(
        { type: 'capture.outcome', payload: { outcome: 'success', verified: true } },
        content('https://a.com/'),
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    for (const type of ['capture.getPending', 'capture.reveal'] as const) {
      expect(
        await router({ type }, { id: RUNTIME_ID, url: `${BASE}dashboard.html#/` }),
      ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await router({ type }, { ...content('https://a.com/'), frameId: 2 })).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
  });

  it('rate limits: 10/min per tab for submits, outcomes and reveals', async () => {
    for (let i = 0; i < 10; i++)
      expect((await submitted({ username: 'alice', password: 'old-pass' })).ok).toBe(true);
    expect(await submitted({ username: 'alice', password: 'old-pass' })).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    for (const msg of [
      { type: 'capture.outcome', payload: { outcome: 'unknown' } },
      { type: 'capture.reveal' },
    ] as const) {
      for (let i = 0; i < 10; i++) await router(msg, content('https://a.com/x'));
      expect(await router(msg, content('https://a.com/x'))).toMatchObject({
        ok: false,
        error: { code: 'RATE_LIMITED' },
      });
    }
  });
});
