// Plan step 3.4: auth handlers + session.getState (TRD §7, AppFlow §2).
import { STORAGE_KEYS, type SessionState } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authHandlers } from '../../src/background/auth-service.js';
import { createRouter } from '../../src/background/router.js';
import { apiError, fakeApi, type FakeApi } from './fake-api.js';

const USER = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';
const TOKEN = 'T'.repeat(43);
const EMAIL = 'a@example.com';
const tokenResponse = (hasVault: boolean, id = USER) => ({
  token: TOKEN,
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: { id, email: EMAIL, hasVault, createdAt: '2026-01-01T00:00:00.000Z' },
});

const PAGE = () => ({ id: browser.runtime.id, url: browser.runtime.getURL('/dashboard.html') });

let api: FakeApi;
let route: ReturnType<typeof createRouter>;
let broadcasts: () => SessionState[];

async function call(type: string, payload?: unknown) {
  return route(payload === undefined ? { type } : { type, payload }, PAGE());
}

beforeEach(() => {
  fakeBrowser.reset();
  const spy = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  broadcasts = () =>
    spy.mock.calls.map((c) => (c[0] as unknown as { payload: SessionState }).payload);
  api = fakeApi({
    'POST /auth/register': () => ({ status: 202, body: {} }),
    'POST /auth/verify-email': () => ({ status: 200, body: tokenResponse(false) }),
    'POST /auth/resend-code': () => ({ status: 202, body: {} }),
    'POST /auth/login': () => ({ status: 200, body: tokenResponse(true) }),
    'POST /auth/logout': () => ({ status: 204 }),
    'POST /auth/password-reset/request': () => ({ status: 202, body: {} }),
    'POST /auth/password-reset/confirm': () => ({ status: 204 }),
    'DELETE /me': () => ({ status: 204 }),
  });
  route = createRouter({
    handlers: authHandlers(api.client),
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL('/'),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const signedOut = { auth: 'signed_out', vault: 'none', email: null, lockReason: null };

describe('session.getState', () => {
  it('signed out by default', async () => {
    expect(await call('session.getState')).toEqual({ ok: true, data: signedOut });
  });
});

describe('auth.register / resendCode / password reset', () => {
  it('register posts the normalized body without a token and returns {}', async () => {
    expect(
      await call('auth.register', { email: ' A@Example.com', password: 'account-pw' }),
    ).toEqual({
      ok: true,
      data: {},
    });
    expect(api.calls[0]).toEqual({
      method: 'POST',
      path: '/auth/register',
      body: { email: EMAIL, password: 'account-pw' },
      authorization: null,
    });
  });

  it('register RATE_LIMITED is passed through', async () => {
    api.on('POST /auth/register', () =>
      apiError(429, 'RATE_LIMITED', 'Too many attempts. Try again in a minute.'),
    );
    expect(await call('auth.register', { email: EMAIL, password: 'account-pw' })).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
  });

  it('resendCode, requestPasswordReset and resetPassword forward their bodies', async () => {
    await call('auth.resendCode', { email: EMAIL, purpose: 'verify_email' });
    await call('auth.requestPasswordReset', { email: EMAIL });
    await call('auth.resetPassword', {
      email: EMAIL,
      code: '123456',
      newPassword: 'new-account-pw',
    });
    expect(api.calls.map((c) => [c.path, c.body])).toEqual([
      ['/auth/resend-code', { email: EMAIL, purpose: 'verify_email' }],
      ['/auth/password-reset/request', { email: EMAIL }],
      [
        '/auth/password-reset/confirm',
        { email: EMAIL, code: '123456', newPassword: 'new-account-pw' },
      ],
    ]);
  });

  it('CODE_INVALID from reset keeps details', async () => {
    api.on('POST /auth/password-reset/confirm', () =>
      apiError(400, 'CODE_INVALID', "That code isn't right.", { attemptsLeft: 3 }),
    );
    expect(
      await call('auth.resetPassword', {
        email: EMAIL,
        code: '000000',
        newPassword: 'new-account-pw',
      }),
    ).toEqual({
      ok: false,
      error: {
        code: 'CODE_INVALID',
        message: "That code isn't right.",
        details: { attemptsLeft: 3 },
      },
    });
  });
});

describe('auth.verifyEmail / auth.login', () => {
  it('verifyEmail stores the token (background only) and returns signed_in/no_vault', async () => {
    const res = await call('auth.verifyEmail', { email: EMAIL, code: '123456' });
    const expected = { auth: 'signed_in', vault: 'no_vault', email: EMAIL, lockReason: null };
    expect(res).toEqual({ ok: true, data: expected });
    expect(JSON.stringify(res)).not.toContain(TOKEN);
    expect(
      (await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth))[STORAGE_KEYS.local.auth],
    ).toEqual({
      token: TOKEN,
      expiresAt: '2099-01-01T00:00:00.000Z',
      userId: USER,
      email: EMAIL,
      hasVault: false,
    });
    expect(broadcasts()).toEqual([expected]);
  });

  it('login with a vault → locked with lockReason null (not browser_restart)', async () => {
    const res = await call('auth.login', { email: EMAIL, password: 'account-pw' });
    expect(res).toEqual({
      ok: true,
      data: { auth: 'signed_in', vault: 'locked', email: EMAIL, lockReason: null },
    });
  });

  it('login without a vault → no_vault', async () => {
    api.on('POST /auth/login', () => ({ status: 200, body: tokenResponse(false) }));
    expect(await call('auth.login', { email: EMAIL, password: 'account-pw' })).toMatchObject({
      data: { vault: 'no_vault' },
    });
  });

  it('EMAIL_NOT_VERIFIED is returned (dashboard goes to D3) and nothing is stored', async () => {
    api.on('POST /auth/login', () =>
      apiError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email first.'),
    );
    expect(await call('auth.login', { email: EMAIL, password: 'account-pw' })).toMatchObject({
      ok: false,
      error: { code: 'EMAIL_NOT_VERIFIED' },
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).toEqual({});
    expect(broadcasts()).toEqual([]);
  });

  it('INVALID_CREDENTIALS and ACCOUNT_LOCKED are passed through', async () => {
    api.on('POST /auth/login', () =>
      apiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
    );
    expect(await call('auth.login', { email: EMAIL, password: 'account-pw' })).toMatchObject({
      error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
    });
    api.on('POST /auth/login', () =>
      apiError(423, 'ACCOUNT_LOCKED', 'Locked', { retryAfterSeconds: 600 }),
    );
    expect(await call('auth.login', { email: EMAIL, password: 'account-pw' })).toMatchObject({
      error: { code: 'ACCOUNT_LOCKED', details: { retryAfterSeconds: 600 } },
    });
  });

  it("logging in as another user drops the previous user's vault session and cache", async () => {
    await fakeBrowser.storage.session.set({
      [STORAGE_KEYS.session.vault]: {
        userId: OTHER,
        dekB64: 'x',
        unlockedAt: 1,
        lastActivityAt: 1,
      },
      [STORAGE_KEYS.session.vaultCache]: { items: [], index: [], fetchedAt: 1 },
    });
    await call('auth.login', { email: EMAIL, password: 'account-pw' });
    expect(
      await fakeBrowser.storage.session.get([
        STORAGE_KEYS.session.vault,
        STORAGE_KEYS.session.vaultCache,
      ]),
    ).toEqual({});
  });
});

describe('auth.logout', () => {
  it('revokes on the server, then clears token, vault session and cache', async () => {
    await call('auth.login', { email: EMAIL, password: 'account-pw' });
    await fakeBrowser.storage.session.set({
      [STORAGE_KEYS.session.vault]: { userId: USER, dekB64: 'x', unlockedAt: 1, lastActivityAt: 1 },
      [STORAGE_KEYS.session.vaultCache]: { items: [], index: [], fetchedAt: 1 },
    });
    expect(await call('auth.logout')).toEqual({ ok: true, data: {} });
    expect(api.calls.at(-1)).toMatchObject({
      path: '/auth/logout',
      authorization: `Bearer ${TOKEN}`,
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).toEqual({});
    expect(
      await fakeBrowser.storage.session.get([
        STORAGE_KEYS.session.vault,
        STORAGE_KEYS.session.vaultCache,
      ]),
    ).toEqual({});
    expect(await call('session.getState')).toEqual({
      ok: true,
      data: { ...signedOut, lockReason: 'signed_out' },
    });
    expect(broadcasts().at(-1)).toEqual({ ...signedOut, lockReason: 'signed_out' });
  });

  it('offline logout still clears the local session', async () => {
    await call('auth.login', { email: EMAIL, password: 'account-pw' });
    api.offline();
    expect(await call('auth.logout')).toEqual({ ok: true, data: {} });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).toEqual({});
  });

  it('logout while signed out makes no API call', async () => {
    expect(await call('auth.logout')).toEqual({ ok: true, data: {} });
    expect(api.calls).toEqual([]);
  });
});

describe('auth.deleteAccount', () => {
  beforeEach(async () => {
    await call('auth.login', { email: EMAIL, password: 'account-pw' });
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.local.history]: { 'example.com': { site: 'example.com' } },
      [STORAGE_KEYS.local.recoveryConfirmed]: { [USER]: true, [OTHER]: true },
    });
  });

  it('DELETE /me with the password; clears account data, keeps cookie history', async () => {
    expect(await call('auth.deleteAccount', { password: 'account-pw' })).toEqual({
      ok: true,
      data: {},
    });
    expect(api.calls.at(-1)).toMatchObject({
      method: 'DELETE',
      path: '/me',
      body: { password: 'account-pw' },
      authorization: `Bearer ${TOKEN}`,
    });
    const local = await fakeBrowser.storage.local.get(null);
    expect(local[STORAGE_KEYS.local.auth]).toBeUndefined();
    expect(local[STORAGE_KEYS.local.history]).toEqual({ 'example.com': { site: 'example.com' } });
    expect(local[STORAGE_KEYS.local.recoveryConfirmed]).toEqual({ [OTHER]: true });
    expect(broadcasts().at(-1)).toMatchObject({ auth: 'signed_out' });
  });

  it('wrong password → INVALID_CREDENTIALS and still signed in', async () => {
    api.on('DELETE /me', () =>
      apiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
    );
    expect(await call('auth.deleteAccount', { password: 'wrong-pass' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_CREDENTIALS' },
    });
    expect((await call('session.getState')).ok && (await call('session.getState'))).toMatchObject({
      data: { auth: 'signed_in' },
    });
  });
});

it('handlers reject content-script senders (PAGE only)', async () => {
  const res = await route(
    { type: 'auth.logout' },
    { id: browser.runtime.id, url: 'https://evil.example/', frameId: 0, tab: { id: 1 } as never },
  );
  expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
});
