// Plan step 3.7: recovery service + change Master Password (AppFlow D10, D17, D18).
import { createRecoveryKey } from '@securevault/crypto';
import { STORAGE_KEYS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRecoveryService,
  type RecoveryService,
} from '../../src/background/recovery-service.js';
import { computeSessionState } from '../../src/background/session-state.js';
import { createVaultService, type VaultService } from '../../src/background/vault-service.js';
import {
  createVaultSession,
  type VaultSessionService,
} from '../../src/background/vault-session.js';
import { fakeApi, type FakeApi } from './fake-api.js';
import { fastDeriveKek } from './fast-kdf.js';
import { installVaultServer, type FakeVaultServer } from './fake-vault-server.js';

const USER = '11111111-2222-4333-8444-555555555555';
const MP = 'original master password';
const NEW_MP = 'brand new master password';

let api: FakeApi;
let server: FakeVaultServer;
let session: VaultSessionService;
let items: VaultService;
let recovery: RecoveryService;
let recoveryKey: string;
let itemId: string;

beforeEach(async () => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  api = fakeApi();
  server = installVaultServer(api);
  session = createVaultSession(api.client, { deriveKek: fastDeriveKek });
  items = createVaultService(api.client, session);
  recovery = createRecoveryService(api.client, session, items);
  await fakeBrowser.storage.local.set({
    [STORAGE_KEYS.local.auth]: {
      token: 'T'.repeat(43),
      expiresAt: '2099-01-01T00:00:00.000Z',
      userId: USER,
      email: 'a@example.com',
      hasVault: false,
    },
  });
  ({ recoveryKey } = await session.setup(MP));
  itemId = (await items.create({ url: 'example.com', username: 'zoe', password: 'item-secret' }))
    .id;
});

/** Forgot-MP flow from a locked vault: request code → read it like the user → complete. */
async function recover(key: string, newMp = NEW_MP) {
  await recovery.start();
  const code = server.recoveryCode;
  if (code === null) throw new Error('no code issued');
  return recovery.complete({ code, recoveryKey: key, newMasterPassword: newMp });
}

describe('recovery.complete', () => {
  it('right Recovery Key → unlocked with the new Master Password; items still decrypt', async () => {
    await session.lock('manual');
    const state = await recover(recoveryKey.toLowerCase().replaceAll('-', ' '));
    expect(state).toMatchObject({ vault: 'unlocked', lockReason: null });
    expect((await items.getItem(itemId, true)).password).toBe('item-secret');
    expect(server.keys?.keyVersion).toBe(2);
    // The new MP unlocks; the old one no longer does.
    await session.lock('manual');
    await expect(session.unlock(MP)).rejects.toMatchObject({ code: 'WRONG_MASTER_PASSWORD' });
    await session.unlock(NEW_MP);
    expect((await items.getItem(itemId, true)).password).toBe('item-secret');
  });

  it('wrong Recovery Key → WRONG_RECOVERY_KEY, still locked, keys unchanged', async () => {
    await session.lock('manual');
    const wrong = createRecoveryKey().display;
    const before = JSON.stringify(server.keys);
    await expect(recover(wrong)).rejects.toMatchObject({
      code: 'WRONG_RECOVERY_KEY',
      message: "This Recovery Key doesn't match your vault.",
    });
    expect((await computeSessionState()).vault).toBe('locked');
    expect(JSON.stringify(server.keys)).toBe(before);
  });

  it('typo → RECOVERY_KEY_TYPO with no network call', async () => {
    await session.lock('manual');
    const chars = recoveryKey.split('');
    const i = chars.findIndex((c) => c !== '-');
    chars[i] = chars[i] === 'A' ? 'B' : 'A';
    const callsBefore = api.calls.length;
    await expect(
      recovery.complete({ code: '123456', recoveryKey: chars.join(''), newMasterPassword: NEW_MP }),
    ).rejects.toMatchObject({
      code: 'RECOVERY_KEY_TYPO',
      message: 'This Recovery Key has a typo.',
    });
    expect(api.calls.length).toBe(callsBefore);
  });

  it('wrong email code → CODE_INVALID passed through', async () => {
    await session.lock('manual');
    await recovery.start();
    await expect(
      recovery.complete({ code: '000000', recoveryKey, newMasterPassword: NEW_MP }),
    ).rejects.toMatchObject({ code: 'CODE_INVALID', details: { attemptsLeft: 4 } });
  });

  it('expired grant → RECOVERY_GRANT_EXPIRED, still locked', async () => {
    await session.lock('manual');
    api.on('POST /vault/recovery/complete', () => ({
      status: 410,
      body: {
        error: {
          code: 'RECOVERY_GRANT_EXPIRED',
          message: 'This recovery session expired. Start again.',
        },
      },
    }));
    await expect(recover(recoveryKey)).rejects.toMatchObject({ code: 'RECOVERY_GRANT_EXPIRED' });
    expect((await computeSessionState()).vault).toBe('locked');
  });

  it('nothing secret goes to the API', async () => {
    await session.lock('manual');
    await recover(recoveryKey);
    const sent = JSON.stringify(api.calls);
    for (const s of [NEW_MP, MP, recoveryKey, recoveryKey.replaceAll('-', '')])
      expect(sent).not.toContain(s);
  });
});

describe('recovery.regenerate', () => {
  it('new key works, the old key stops working, confirmation reset', async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.local.recoveryConfirmed]: { [USER]: true },
    });
    const { recoveryKey: fresh } = await recovery.regenerate();
    expect(fresh).not.toBe(recoveryKey);
    expect(
      (await fakeBrowser.storage.local.get(STORAGE_KEYS.local.recoveryConfirmed))[
        STORAGE_KEYS.local.recoveryConfirmed
      ],
    ).toEqual({ [USER]: false });

    await session.lock('manual');
    await expect(recover(recoveryKey)).rejects.toMatchObject({ code: 'WRONG_RECOVERY_KEY' });
    await recover(fresh);
    expect((await items.getItem(itemId, true)).password).toBe('item-secret');
  });

  it('locked → VAULT_LOCKED', async () => {
    await session.lock('manual');
    await expect(recovery.regenerate()).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
  });
});

describe('recovery.status / recovery.confirm (D-18)', () => {
  it('not confirmed after setup; confirm sets it for this user only; regenerate resets it', async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.local.recoveryConfirmed]: { other: true },
    });
    const before = await recovery.status();
    expect(before).toEqual({ createdAt: server.keys?.recoveryCreatedAt, confirmed: false });
    await recovery.confirm();
    expect((await recovery.status()).confirmed).toBe(true);
    expect(
      (await fakeBrowser.storage.local.get(STORAGE_KEYS.local.recoveryConfirmed))[
        STORAGE_KEYS.local.recoveryConfirmed
      ],
    ).toEqual({ other: true, [USER]: true });
    await recovery.regenerate();
    expect((await recovery.status()).confirmed).toBe(false);
  });

  it('works while locked (D17/D11 read it after unlock; status only needs the token)', async () => {
    await session.lock('manual');
    expect((await recovery.status()).confirmed).toBe(false);
  });
});

describe('vault.changeMasterPassword', () => {
  it('requires the correct current Master Password', async () => {
    const before = JSON.stringify(server.keys);
    await expect(
      recovery.changeMasterPassword({ currentMasterPassword: 'not it', newMasterPassword: NEW_MP }),
    ).rejects.toMatchObject({ code: 'WRONG_MASTER_PASSWORD' });
    expect(JSON.stringify(server.keys)).toBe(before);
  });

  it('old Master Password stops working, new one unlocks, items intact, Recovery Key still works', async () => {
    await recovery.changeMasterPassword({ currentMasterPassword: MP, newMasterPassword: NEW_MP });
    expect(server.keys?.keyVersion).toBe(2);
    await session.lock('manual');
    await expect(session.unlock(MP)).rejects.toMatchObject({ code: 'WRONG_MASTER_PASSWORD' });
    await session.unlock(NEW_MP);
    expect((await items.getItem(itemId, true)).password).toBe('item-secret');
    await session.lock('manual');
    await recover(recoveryKey, 'third master password');
    expect((await computeSessionState()).vault).toBe('unlocked');
  });

  it('VERSION_CONFLICT from a concurrent change is passed through', async () => {
    api.on('PUT /vault/keys/master', () => ({
      status: 409,
      body: { error: { code: 'VERSION_CONFLICT', message: 'x' } },
    }));
    await expect(
      recovery.changeMasterPassword({ currentMasterPassword: MP, newMasterPassword: NEW_MP }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('locked → VAULT_LOCKED', async () => {
    await session.lock('manual');
    await expect(
      recovery.changeMasterPassword({ currentMasterPassword: MP, newMasterPassword: NEW_MP }),
    ).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
  });
});
