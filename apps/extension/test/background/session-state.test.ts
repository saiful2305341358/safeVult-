// Plan step 3.2: settings store + session state (TRD §5.3–5.4, AppFlow §2).
import { STORAGE_KEYS, type SessionState } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreHandlers, startBackground } from '../../src/background/index.js';
import { createRouter } from '../../src/background/router.js';
import {
  broadcastSessionState,
  computeSessionState,
  publishSessionState,
  restrictStorageAccess,
  setLockReason,
} from '../../src/background/session-state.js';
import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
} from '../../src/background/settings-store.js';

const USER = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'A'.repeat(43);
const FUTURE = '2099-01-01T00:00:00.000Z';
const auth = (over: Record<string, unknown> = {}) => ({
  token: TOKEN,
  expiresAt: FUTURE,
  userId: USER,
  email: 'a@example.com',
  hasVault: true,
  ...over,
});
const vault = (over: Record<string, unknown> = {}) => ({
  userId: USER,
  dekB64: 'x',
  unlockedAt: 1,
  lastActivityAt: 1,
  ...over,
});
const setLocal = (k: string, v: unknown) => fakeBrowser.storage.local.set({ [k]: v });
const setSession = (k: string, v: unknown) => fakeBrowser.storage.session.set({ [k]: v });

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('settings store', () => {
  it('defaults: system theme, 30 min, tracking on', async () => {
    expect(await getSettings()).toEqual({
      theme: 'system',
      idleTimeoutMinutes: 30,
      trackingPaused: false,
    });
    expect(DEFAULT_SETTINGS).toEqual(await getSettings());
  });

  it('partial update merges, persists, and returns the full settings', async () => {
    expect(await updateSettings({ theme: 'dark' })).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' });
    expect(await updateSettings({ idleTimeoutMinutes: 0 })).toEqual({
      theme: 'dark',
      idleTimeoutMinutes: 0,
      trackingPaused: false,
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.settings)).toEqual({
      [STORAGE_KEYS.local.settings]: {
        theme: 'dark',
        idleTimeoutMinutes: 0,
        trackingPaused: false,
      },
    });
    expect(await updateSettings({})).toEqual(await getSettings());
  });

  it('corrupt stored fields fall back to their defaults one by one', async () => {
    await setLocal(STORAGE_KEYS.local.settings, {
      theme: 'neon',
      idleTimeoutMinutes: 15,
      trackingPaused: 'yes',
    });
    expect(await getSettings()).toEqual({
      theme: 'system',
      idleTimeoutMinutes: 15,
      trackingPaused: false,
    });
    await setLocal(STORAGE_KEYS.local.settings, 'garbage');
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('rejects invalid values', async () => {
    await expect(updateSettings({ idleTimeoutMinutes: 7 as 5 })).rejects.toThrow();
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('never uses storage.sync', async () => {
    await updateSettings({ trackingPaused: true });
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({});
  });

  it('settings.get / settings.update through the router', async () => {
    const route = createRouter({
      handlers: coreHandlers(),
      runtimeId: browser.runtime.id,
      extensionBaseUrl: browser.runtime.getURL('/'),
    });
    const sender = { id: browser.runtime.id, url: browser.runtime.getURL('/popup.html') };
    expect(
      await route({ type: 'settings.update', payload: { trackingPaused: true } }, sender),
    ).toEqual({
      ok: true,
      data: { ...DEFAULT_SETTINGS, trackingPaused: true },
    });
    expect(await route({ type: 'settings.get' }, sender)).toEqual({
      ok: true,
      data: { ...DEFAULT_SETTINGS, trackingPaused: true },
    });
    expect(
      await route({ type: 'settings.update', payload: { theme: 'blue' } }, sender),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
  });
});

describe('computeSessionState', () => {
  const state = (s: Partial<SessionState>): SessionState => ({
    auth: 'signed_in',
    vault: 'locked',
    email: 'a@example.com',
    lockReason: null,
    ...s,
  });

  it('signed out when there is no auth record', async () => {
    expect(await computeSessionState()).toEqual({
      auth: 'signed_out',
      vault: 'none',
      email: null,
      lockReason: null,
    });
  });

  it('signed out (lockReason signed_out) right after a sign-out', async () => {
    await setLockReason('signed_out');
    expect((await computeSessionState()).lockReason).toBe('signed_out');
  });

  it('expired or malformed auth record → signed out', async () => {
    await setLocal(STORAGE_KEYS.local.auth, auth({ expiresAt: '2020-01-01T00:00:00.000Z' }));
    expect((await computeSessionState()).auth).toBe('signed_out');
    await setLocal(STORAGE_KEYS.local.auth, { ...auth(), token: 'short' });
    expect((await computeSessionState()).auth).toBe('signed_out');
  });

  it('signed in without a vault → no_vault', async () => {
    await setLocal(STORAGE_KEYS.local.auth, auth({ hasVault: false }));
    expect(await computeSessionState()).toEqual(state({ vault: 'no_vault' }));
  });

  it('vault session present for this user → unlocked', async () => {
    await setLocal(STORAGE_KEYS.local.auth, auth());
    await setSession(STORAGE_KEYS.session.vault, vault());
    expect(await computeSessionState()).toEqual(state({ vault: 'unlocked' }));
  });

  it("another user's vault session does not unlock this account", async () => {
    await setLocal(STORAGE_KEYS.local.auth, auth());
    await setSession(
      STORAGE_KEYS.session.vault,
      vault({ userId: '99999999-8888-4777-8666-555555555555' }),
    );
    expect((await computeSessionState()).vault).toBe('locked');
  });

  it('locked: idle / manual / null from sv.lock.v1; no record at all ⇒ browser_restart', async () => {
    await setLocal(STORAGE_KEYS.local.auth, auth());
    expect(await computeSessionState()).toEqual(state({ lockReason: 'browser_restart' }));
    await setLockReason('idle');
    expect((await computeSessionState()).lockReason).toBe('idle');
    await setLockReason('manual');
    expect((await computeSessionState()).lockReason).toBe('manual');
    await setLockReason(null); // fresh sign-in, vault not unlocked yet
    expect((await computeSessionState()).lockReason).toBeNull();
    await fakeBrowser.storage.session.clear(); // browser restart
    expect((await computeSessionState()).lockReason).toBe('browser_restart');
  });
});

describe('session.changed broadcast', () => {
  it('broadcasts on each transition with the new state', async () => {
    const spy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    const sent = (): unknown[] => spy.mock.calls.map((c) => c[0] as unknown);
    await publishSessionState(); // signed out
    await setLocal(STORAGE_KEYS.local.auth, auth({ hasVault: false }));
    await publishSessionState(); // no vault
    await setLocal(STORAGE_KEYS.local.auth, auth());
    await setSession(STORAGE_KEYS.session.vault, vault());
    await publishSessionState(); // unlocked
    await fakeBrowser.storage.session.remove(STORAGE_KEYS.session.vault);
    await setLockReason('idle');
    await publishSessionState(); // locked (idle)
    expect(sent().map((m) => (m as { payload: SessionState }).payload.vault)).toEqual([
      'none',
      'no_vault',
      'unlocked',
      'locked',
    ]);
    expect(sent().every((m) => (m as { type: string }).type === 'session.changed')).toBe(true);
    expect((sent()[3] as { payload: SessionState }).payload.lockReason).toBe('idle');
  });

  it('broadcast without listeners does not throw', async () => {
    expect(fakeBrowser.runtime.onMessage.hasListeners()).toBe(false);
    await expect(
      broadcastSessionState({ auth: 'signed_out', vault: 'none', email: null, lockReason: null }),
    ).resolves.toBeUndefined();
    vi.spyOn(browser.runtime, 'sendMessage').mockRejectedValue(
      new Error('Could not establish connection. Receiving end does not exist.'),
    );
    await expect(publishSessionState()).resolves.toMatchObject({ auth: 'signed_out' });
  });

  it('the broadcast never contains the token or DEK', async () => {
    const spy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    const sent = (): unknown[] => spy.mock.calls.map((c) => c[0] as unknown);
    await setLocal(STORAGE_KEYS.local.auth, auth());
    await setSession(STORAGE_KEYS.session.vault, vault({ dekB64: 'DEK-BYTES' }));
    await publishSessionState();
    expect(JSON.stringify(sent())).not.toContain(TOKEN);
    expect(JSON.stringify(sent())).not.toContain('DEK-BYTES');
  });
});

describe('startup', () => {
  it('limits storage.session AND storage.local to TRUSTED_CONTEXTS at startup (D-23)', async () => {
    const session = vi
      .spyOn(browser.storage.session, 'setAccessLevel')
      .mockResolvedValue(undefined);
    const local = vi.spyOn(browser.storage.local, 'setAccessLevel').mockResolvedValue(undefined);
    startBackground();
    await vi.waitFor(() => {
      expect(local).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
    });
    expect(session).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it('local is still restricted when the session call fails', async () => {
    vi.spyOn(browser.storage.session, 'setAccessLevel').mockRejectedValue(new Error('x'));
    const local = vi.spyOn(browser.storage.local, 'setAccessLevel').mockResolvedValue(undefined);
    await restrictStorageAccess();
    expect(local).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it('a failing setAccessLevel does not break startup', async () => {
    vi.spyOn(browser.storage.session, 'setAccessLevel').mockRejectedValue(new Error('unsupported'));
    vi.spyOn(browser.storage.local, 'setAccessLevel').mockRejectedValue(new Error('unsupported'));
    await expect(restrictStorageAccess()).resolves.toBeUndefined();
    expect(() => {
      startBackground();
    }).not.toThrow();
  });
});
