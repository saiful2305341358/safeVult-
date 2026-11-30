// Plan step 3.5: vault session — setup / unlock / lock / idle / withDek (TRD §5.3–5.4, §9.1).
import { KDF_ARGON2ID, KDF_PBKDF2, STORAGE_KEYS, type SessionState } from '@securevault/shared';
import {
  decryptField,
  deriveKek,
  deriveRecoveryKek,
  dekRecoveryAad,
  encryptField,
  fromBase64,
  parseRecoveryKey,
  toBase64,
  unwrapDek,
} from '@securevault/crypto';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBackground } from '../../src/background/index.js';
import { createCaptureService } from '../../src/background/capture-service.js';
import { createRecoveryService } from '../../src/background/recovery-service.js';
import { computeSessionState } from '../../src/background/session-state.js';
import { createVaultService } from '../../src/background/vault-service.js';
import { updateSettings } from '../../src/background/settings-store.js';
import {
  createVaultSession,
  fromWire,
  type VaultSessionService,
} from '../../src/background/vault-session.js';
import { fakeApi, type FakeApi } from './fake-api.js';
import { installVaultServer, type FakeVaultServer } from './fake-vault-server.js';

const USER = '11111111-2222-4333-8444-555555555555';
const MP = 'correct horse battery staple';
const SLOW = 60_000;
const MINUTE = 60_000;

let api: FakeApi;
let server: FakeVaultServer;
let vault: VaultSessionService;
let broadcasts: () => SessionState[];

async function signIn(hasVault = false): Promise<void> {
  await fakeBrowser.storage.local.set({
    [STORAGE_KEYS.local.auth]: {
      token: 'T'.repeat(43),
      expiresAt: '2099-01-01T00:00:00.000Z',
      userId: USER,
      email: 'a@example.com',
      hasVault,
    },
  });
}

const sessionRecord = async () =>
  (await fakeBrowser.storage.session.get(STORAGE_KEYS.session.vault))[
    STORAGE_KEYS.session.vault
  ] as { userId: string; dekB64: string; unlockedAt: number; lastActivityAt: number } | undefined;

/** Encrypt something with the current DEK so later tests can prove the same key is back. */
const seal = (text: string) => vault.withDek(({ key }) => encryptField(key, text, 'probe'));

beforeEach(async () => {
  fakeBrowser.reset();
  const spy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  broadcasts = () =>
    spy.mock.calls.map((c) => (c[0] as unknown as { payload: SessionState }).payload);
  api = fakeApi();
  server = installVaultServer(api);
  vault = createVaultSession(api.client);
  await signIn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('vault.setup', () => {
  it(
    'creates keys (Argon2id), unlocks, and returns a working Recovery Key',
    async () => {
      const { recoveryKey } = await vault.setup(MP);
      expect(recoveryKey).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(server.keys?.kdf).toEqual(KDF_ARGON2ID);
      expect(await computeSessionState()).toMatchObject({ vault: 'unlocked', lockReason: null });
      expect(broadcasts().at(-1)).toMatchObject({ vault: 'unlocked' });
      const auth = (await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth))[
        STORAGE_KEYS.local.auth
      ];
      expect(auth).toMatchObject({ hasVault: true });

      // The Recovery Key really unwraps the server's recovery wrapper to the session DEK.
      const keys = server.keys;
      if (keys === null) throw new Error('no keys');
      const rk = await deriveRecoveryKek(
        parseRecoveryKey(recoveryKey),
        fromBase64(keys.recoverySalt),
      );
      const dek = await unwrapDek(fromWire(keys.recoveryWrappedDek), rk, dekRecoveryAad(USER));
      expect(toBase64(dek)).toBe((await sessionRecord())?.dekB64);
    },
    SLOW,
  );

  it(
    'the API only ever receives wrapped keys (no Master Password, DEK or Recovery Key)',
    async () => {
      const { recoveryKey } = await vault.setup(MP);
      const sent = JSON.stringify(api.calls);
      expect(sent).not.toContain(MP);
      expect(sent).not.toContain(recoveryKey);
      expect(sent).not.toContain(recoveryKey.replaceAll('-', ''));
      expect(sent).not.toContain((await sessionRecord())?.dekB64 ?? 'missing');
    },
    SLOW,
  );

  it(
    'the DEK is stored only in storage.session, never in storage.local or a broadcast',
    async () => {
      await vault.setup(MP);
      const dekB64 = (await sessionRecord())?.dekB64 ?? 'missing';
      expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain(dekB64);
      expect(JSON.stringify(broadcasts())).not.toContain(dekB64);
    },
    SLOW,
  );

  it(
    'falls back to PBKDF2 only when Argon2id throws; the fallback is stored and honoured',
    async () => {
      const calls: string[] = [];
      const blocked = createVaultSession(api.client, {
        deriveKek: (pw, salt, kdf) => {
          calls.push(kdf.algorithm);
          if (kdf.algorithm === 'argon2id') return Promise.reject(new Error('WebAssembly blocked'));
          return deriveKek(pw, salt, kdf);
        },
      });
      await blocked.setup(MP);
      expect(server.keys?.kdf).toEqual(KDF_PBKDF2);
      await blocked.lock('manual');
      await blocked.unlock(MP); // argon2id would throw — it must not even be tried
      expect(calls).toEqual(['argon2id', 'pbkdf2-sha256', 'pbkdf2-sha256']);
      expect((await computeSessionState()).vault).toBe('unlocked');
    },
    SLOW,
  );

  it(
    'Argon2id success never touches PBKDF2',
    async () => {
      const spy = vi.fn(deriveKek);
      await createVaultSession(api.client, { deriveKek: spy }).setup(MP);
      expect(spy.mock.calls.map((c) => c[2])).toEqual([KDF_ARGON2ID]);
    },
    SLOW,
  );

  it(
    'VAULT_EXISTS: locally known vault → no API call; server-side vault → state refreshed',
    async () => {
      await signIn(true);
      await expect(vault.setup(MP)).rejects.toMatchObject({ code: 'VAULT_EXISTS' });
      expect(api.calls).toEqual([]);

      await signIn(false);
      api.on('POST /vault/keys', () => ({
        status: 409,
        body: { error: { code: 'VAULT_EXISTS', message: 'x' } },
      }));
      await expect(vault.setup(MP)).rejects.toMatchObject({ code: 'VAULT_EXISTS' });
      expect(await computeSessionState()).toMatchObject({ vault: 'locked' });
    },
    SLOW,
  );

  it('signed out → UNAUTHORIZED', async () => {
    await fakeBrowser.storage.local.clear();
    await expect(vault.setup(MP)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('lock / unlock', () => {
  it(
    'setup → lock → unlock round trip restores the same DEK',
    async () => {
      await vault.setup(MP);
      const sealed = await seal('secret');
      expect(await vault.lock('manual')).toMatchObject({ vault: 'locked', lockReason: 'manual' });
      expect(await sessionRecord()).toBeUndefined();
      await expect(seal('x')).rejects.toMatchObject({
        code: 'VAULT_LOCKED',
        message: 'Vault locked',
      });

      expect(await vault.unlock(MP)).toMatchObject({ vault: 'unlocked', lockReason: null });
      expect(await vault.withDek(({ key }) => decryptField(key, sealed, 'probe'))).toBe('secret');
    },
    SLOW,
  );

  it(
    'wrong Master Password → WRONG_MASTER_PASSWORD, stays locked',
    async () => {
      await vault.setup(MP);
      await vault.lock('manual');
      await expect(vault.unlock(`${MP}!`)).rejects.toMatchObject({
        code: 'WRONG_MASTER_PASSWORD',
        message: 'Incorrect Master Password.',
      });
      expect(await computeSessionState()).toMatchObject({ vault: 'locked', lockReason: 'manual' });
    },
    SLOW,
  );

  it(
    'lock clears the DEK, the vault cache and pending captures',
    async () => {
      await vault.setup(MP);
      await fakeBrowser.storage.session.set({
        [STORAGE_KEYS.session.vaultCache]: { items: [] },
        [STORAGE_KEYS.session.capture]: { 1: { password: 'p' } },
      });
      await vault.lock('manual');
      expect(await fakeBrowser.storage.session.get(null)).toEqual({
        [STORAGE_KEYS.session.lock]: { reason: 'manual' },
      });
    },
    SLOW,
  );

  it('unlock when the server has no vault → VAULT_NOT_FOUND and state no_vault', async () => {
    await signIn(true);
    await expect(vault.unlock(MP)).rejects.toMatchObject({ code: 'VAULT_NOT_FOUND' });
    expect((await computeSessionState()).vault).toBe('no_vault');
  });

  it(
    'withDek updates lastActivityAt',
    async () => {
      await vault.setup(MP);
      const before = (await sessionRecord())?.lastActivityAt ?? 0;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(before + 5 * MINUTE);
      await seal('x');
      expect((await sessionRecord())?.lastActivityAt).toBe(before + 5 * MINUTE);
    },
    SLOW,
  );
});

describe('restarts', () => {
  it(
    'service-worker restart (module caches cleared, session storage kept) → still unlocked',
    async () => {
      await vault.setup(MP);
      const sealed = await seal('survives');
      vi.resetModules();
      const fresh = await import('../../src/background/vault-session.js');
      const freshState = await import('../../src/background/session-state.js');
      const restarted = fresh.createVaultSession(api.client);
      expect((await freshState.computeSessionState()).vault).toBe('unlocked');
      expect(await restarted.withDek(({ key }) => decryptField(key, sealed, 'probe'))).toBe(
        'survives',
      );
      // The re-imported key is non-extractable.
      await restarted.withDek(async ({ key }) => {
        expect(key.extractable).toBe(false);
        await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
      });
    },
    SLOW,
  );

  it(
    'browser restart (session storage cleared) → locked with lockReason browser_restart',
    async () => {
      await vault.setup(MP);
      await fakeBrowser.storage.session.clear();
      expect(await computeSessionState()).toMatchObject({
        vault: 'locked',
        lockReason: 'browser_restart',
      });
      await expect(seal('x')).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
    },
    SLOW,
  );
});

describe('idle lock (alarm sv-idle)', () => {
  async function unlockedAt(lastActivityAt: number): Promise<void> {
    await fakeBrowser.storage.session.set({
      [STORAGE_KEYS.session.vault]: {
        userId: USER,
        dekB64: toBase64(new Uint8Array(32)),
        unlockedAt: 0,
        lastActivityAt,
      },
    });
    await signIn(true);
  }

  it('startBackground creates the 1-minute alarm and locks after the timeout via the alarm', async () => {
    vi.spyOn(browser.storage.session, 'setAccessLevel').mockResolvedValue(undefined);
    const items = createVaultService(api.client, vault);
    startBackground({
      services: {
        api: api.client,
        vault,
        items,
        recovery: createRecoveryService(api.client, vault, items),
        capture: createCaptureService(items),
      },
    });
    await vi.waitFor(async () => {
      expect(await browser.alarms.get('sv-idle')).toMatchObject({ periodInMinutes: 1 });
    });
    await unlockedAt(Date.now() - 31 * MINUTE);
    await fakeBrowser.alarms.onAlarm.trigger({
      name: 'sv-idle',
      scheduledTime: Date.now(),
      periodInMinutes: 1,
    } as never);
    await vi.waitFor(async () => {
      expect(await computeSessionState()).toMatchObject({ vault: 'locked', lockReason: 'idle' });
    });
    expect(broadcasts().at(-1)).toMatchObject({ vault: 'locked', lockReason: 'idle' });
  });

  it('default 30 min: 29 min idle stays unlocked, 30 min + 1 ms locks', async () => {
    const now = 10_000_000;
    await unlockedAt(now - 29 * MINUTE);
    await vault.checkIdle(now);
    expect((await computeSessionState()).vault).toBe('unlocked');
    await vault.checkIdle(now + MINUTE + 1);
    expect((await computeSessionState()).vault).toBe('locked');
  });

  it('honours the configured timeout (5 min)', async () => {
    await updateSettings({ idleTimeoutMinutes: 5 });
    const now = 10_000_000;
    await unlockedAt(now - 6 * MINUTE);
    await vault.checkIdle(now);
    expect(await computeSessionState()).toMatchObject({ vault: 'locked', lockReason: 'idle' });
  });

  it('idleTimeoutMinutes = 0 never idle-locks', async () => {
    await updateSettings({ idleTimeoutMinutes: 0 });
    const now = 10_000_000;
    await unlockedAt(now - 365 * 24 * 60 * MINUTE);
    await vault.checkIdle(now);
    expect((await computeSessionState()).vault).toBe('unlocked');
  });

  it('locked vault: the alarm is a no-op', async () => {
    await vault.checkIdle(Date.now());
    expect(broadcasts()).toEqual([]);
  });
});
