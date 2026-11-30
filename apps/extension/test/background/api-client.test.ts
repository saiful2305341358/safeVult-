// Plan step 3.3: API client (TRD §6) with a mocked fetch.
import { STORAGE_KEYS, userDtoSchema } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiBaseUrlFromEnv, createApiClient } from '../../src/background/api-client.js';
import { computeSessionState } from '../../src/background/session-state.js';

const BASE = 'http://localhost:8080/api/v1';
const TOKEN = 'T'.repeat(43);
const USER = '11111111-2222-4333-8444-555555555555';
const USER_DTO = {
  id: USER,
  email: 'a@example.com',
  hasVault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function signIn(): Promise<void> {
  await fakeBrowser.storage.local.set({
    [STORAGE_KEYS.local.auth]: {
      token: TOKEN,
      expiresAt: '2099-01-01T00:00:00.000Z',
      userId: USER,
      email: 'a@example.com',
      hasVault: true,
    },
  });
  await fakeBrowser.storage.session.set({
    [STORAGE_KEYS.session.vault]: { userId: USER, dekB64: 'x', unlockedAt: 1, lastActivityAt: 1 },
    [STORAGE_KEYS.session.vaultCache]: { items: [], index: [], fetchedAt: 1 },
  });
}

function client(fetchImpl: typeof fetch) {
  return createApiClient({ baseUrl: BASE, fetchImpl });
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('requests', () => {
  it('sends the Bearer token, JSON body, and parses the response with the schema', async () => {
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(200, USER_DTO));
    const res = await client(fetchImpl).request('POST', '/me', {
      body: { a: 1 },
      schema: userDtoSchema,
    });
    expect(res).toEqual(USER_DTO);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/me`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
    });
    expect(init?.body).toBe('{"a":1}');
    expect(init?.credentials).toBe('omit');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('auth:false sends no Authorization header (and needs no token)', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    await client(fetchImpl).request('POST', '/auth/register', { body: {}, auth: false });
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).not.toHaveProperty('Authorization');
  });

  it('204/202 without a schema resolve to undefined', async () => {
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(client(fetchImpl).request('DELETE', '/vault/items/x')).resolves.toBeUndefined();
  });

  it('a body that fails the schema → INTERNAL_ERROR', async () => {
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(200, { ...USER_DTO, extra: 1 }));
    await expect(
      client(fetchImpl).request('GET', '/me', { schema: userDtoSchema }),
    ).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
  });

  it('auth required but no token → UNAUTHORIZED without calling fetch', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(client(fetchImpl).request('GET', '/me')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('errors', () => {
  it('10 s timeout → NETWORK_ERROR', async () => {
    vi.useFakeTimers();
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    });
    const p = client(fetchImpl).request('GET', '/me');
    const settled = expect(p).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: "Can't reach the SecureVault server. Check your connection and try again.",
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await settled;
  });

  it('fetch failure (offline) → NETWORK_ERROR', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(
      client(fetchImpl).request('POST', '/auth/login', { auth: false }),
    ).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });

  it('API error JSON → AppError with the same code, message and details', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json(423, {
        error: {
          code: 'ACCOUNT_LOCKED',
          message: 'Too many failed attempts. Try again in 15 minutes.',
          details: { retryAfterSeconds: 900 },
        },
      }),
    );
    await expect(
      client(fetchImpl).request('POST', '/auth/login', { auth: false }),
    ).rejects.toMatchObject({
      name: 'AppError',
      code: 'ACCOUNT_LOCKED',
      message: 'Too many failed attempts. Try again in 15 minutes.',
      details: { retryAfterSeconds: 900 },
    });
  });

  it('unknown or extension-only codes and non-JSON errors → INTERNAL_ERROR', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(500, { error: { code: 'WRONG_MASTER_PASSWORD', message: 'x' } }))
      .mockResolvedValueOnce(json(500, { error: { code: 'NOPE', message: 'x' } }))
      .mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }));
    const c = client(fetchImpl);
    for (let i = 0; i < 3; i++) {
      await expect(c.request('POST', '/auth/register', { auth: false })).rejects.toMatchObject({
        code: 'INTERNAL_ERROR',
      });
    }
  });

  it('authenticated 401 → token, DEK and cache cleared, state signed_out broadcast', async () => {
    await signIn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json(401, { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } }),
      );
    await expect(client(fetchImpl).request('GET', '/vault/items')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Your session ended. Please log in again.',
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).toEqual({});
    expect(
      await fakeBrowser.storage.session.get([
        STORAGE_KEYS.session.vault,
        STORAGE_KEYS.session.vaultCache,
      ]),
    ).toEqual({});
    const state = await computeSessionState();
    expect(state).toEqual({
      auth: 'signed_out',
      vault: 'none',
      email: null,
      lockReason: 'signed_out',
    });
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'session.changed',
      payload: state,
    });
  });

  it('unauthenticated 401 (wrong login password) is an ordinary error, nothing cleared', async () => {
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json(401, {
        error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
      }),
    );
    await expect(
      client(fetchImpl).request('POST', '/auth/login', { auth: false }),
    ).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).not.toEqual({});
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('authenticated 401 INVALID_CREDENTIALS (wrong password on DELETE /me) keeps the session', async () => {
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json(401, {
        error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
      }),
    );
    await expect(
      client(fetchImpl).request('DELETE', '/me', { body: { password: 'wrong-pass' } }),
    ).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).not.toEqual({});
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('authenticated 401 without a parseable body still ends the session', async () => {
    await signIn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('nope', { status: 401 }));
    await expect(client(fetchImpl).request('GET', '/me')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.local.auth)).toEqual({});
  });

  it('never writes to the console (bodies and tokens are not logged)', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m),
    );
    await signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'));
    await expect(client(fetchImpl).request('GET', '/me')).rejects.toBeDefined();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});

describe('apiBaseUrlFromEnv', () => {
  it('returns the build-time URL without a trailing slash', () => {
    expect(apiBaseUrlFromEnv()).toBe(BASE);
  });
});
