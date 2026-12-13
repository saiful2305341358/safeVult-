// Plan step 3.1: message router + typed messaging (TRD §6–7).
import { AppError, VALIDATION_MESSAGES, type MessageType } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startBackground } from '../../src/background/index.js';
import {
  classifySender,
  createMessageListener,
  createRouter,
  type Handlers,
  type MessageSender,
} from '../../src/background/router.js';
import { onSessionChanged, send } from '../../src/lib/messaging.js';

const RUNTIME_ID = 'test-extension-id';
const BASE = `chrome-extension://${RUNTIME_ID}/`;
const ITEM = '6f9619ff-8b86-4011-b42d-00c04fc964ff';

const page = (extra: Partial<MessageSender> = {}): MessageSender => ({
  id: RUNTIME_ID,
  url: `${BASE}dashboard.html#/`,
  ...extra,
});
const content = (
  url = 'https://a.example/login',
  extra: Partial<MessageSender> = {},
): MessageSender => ({
  id: RUNTIME_ID,
  url,
  frameId: 0,
  tab: { id: 7 } as MessageSender['tab'],
  ...extra,
});

function setup(handlers: Handlers = {}, now = () => Date.now()) {
  return createRouter({ handlers, runtimeId: RUNTIME_ID, extensionBaseUrl: BASE, now });
}

const STATE = { auth: 'signed_out', vault: 'none', email: null, lockReason: null } as const;

describe('classifySender', () => {
  it('extension pages are PAGE (popup without tab, dashboard with tab)', () => {
    expect(classifySender(page(), RUNTIME_ID, BASE)).toEqual({ kind: 'PAGE', tabId: null });
    expect(
      classifySender(page({ tab: { id: 3 } as MessageSender['tab'] }), RUNTIME_ID, BASE),
    ).toEqual({ kind: 'PAGE', tabId: 3 });
  });

  it('top-frame http(s) content scripts are CONTENT with origin from sender', () => {
    expect(classifySender(content('https://a.example:8443/x?y'), RUNTIME_ID, BASE)).toEqual({
      kind: 'CONTENT',
      tabId: 7,
      origin: 'https://a.example:8443',
      url: 'https://a.example:8443/x?y',
    });
    expect(
      classifySender(
        content('http://localhost:5174/', { origin: 'http://localhost:5174' }),
        RUNTIME_ID,
        BASE,
      ),
    ).toMatchObject({ origin: 'http://localhost:5174' });
  });

  it.each([
    ['another extension', content(undefined, { id: 'other-extension' })],
    ['no url', { id: RUNTIME_ID, frameId: 0, tab: { id: 1 } } as MessageSender],
    ['sub-frame', content(undefined, { frameId: 2 })],
    ['no frameId', content(undefined, { frameId: undefined })],
    ['no tab', content(undefined, { tab: undefined })],
    ['file: URL', content('file:///etc/passwd')],
    ['chrome: URL', content('chrome://settings')],
    ['opaque origin', content(undefined, { origin: 'null' })],
    [
      'origin disagrees with url',
      content('https://a.example/', { origin: 'https://evil.example' }),
    ],
    ['malformed url', content('not a url')],
  ])('rejects %s', (_label, sender) => {
    expect(classifySender(sender, RUNTIME_ID, BASE)).toBeNull();
  });
});

describe('createRouter', () => {
  it('dispatches a PAGE message and validates the data', async () => {
    const route = setup({ 'session.getState': () => Promise.resolve(STATE) });
    expect(await route({ type: 'session.getState' }, page())).toEqual({ ok: true, data: STATE });
  });

  it('PAGE-only messages from content scripts → FORBIDDEN (handler not called)', async () => {
    const handler = vi.fn(() => Promise.resolve({}));
    const route = setup({ 'auth.logout': handler, 'vault.list': vi.fn() });
    for (const type of ['auth.logout', 'vault.list', 'session.getState'] as MessageType[]) {
      const res = await route({ type }, content());
      expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('CONTENT-only messages from extension pages → FORBIDDEN', async () => {
    const handler = vi.fn(() => Promise.resolve({ state: 'none' as const, accounts: [] }));
    const route = setup({ 'autofill.query': handler });
    expect(await route({ type: 'autofill.query' }, page())).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('frameId ≠ 0 → FORBIDDEN', async () => {
    const handler = vi.fn(() => Promise.resolve({ state: 'none' as const, accounts: [] }));
    const route = setup({ 'autofill.query': handler });
    const res = await route({ type: 'autofill.query' }, content(undefined, { frameId: 1 }));
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('payload origin fields are ignored: rejected as unknown keys; handler sees sender origin', async () => {
    const seen: unknown[] = [];
    const route = setup({
      'autofill.query': (_p, ctx) => {
        seen.push(ctx.sender);
        return Promise.resolve({ state: 'none' as const, accounts: [] });
      },
      'autofill.fill': (_p, ctx) => {
        seen.push(ctx.sender);
        return Promise.resolve({ username: 'u', password: 'p' });
      },
    });
    const forged = await route(
      { type: 'autofill.fill', payload: { itemId: ITEM, origin: 'https://bank.example' } },
      content('https://evil.example/'),
    );
    expect(forged).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    await route({ type: 'autofill.query', payload: undefined }, content('https://evil.example/'));
    expect(seen).toEqual([
      { kind: 'CONTENT', tabId: 7, origin: 'https://evil.example', url: 'https://evil.example/' },
    ]);
  });

  it('validation errors are mapped to VALIDATION_ERROR with fieldErrors', async () => {
    const route = setup({ 'auth.login': vi.fn() });
    const res = await route(
      { type: 'auth.login', payload: { email: 'x', password: 'short' } },
      page(),
    );
    expect(res).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        details: {
          fieldErrors: {
            email: [VALIDATION_MESSAGES.email],
            password: [VALIDATION_MESSAGES.accountPassword],
          },
        },
      },
    });
    const extra = await route({ type: 'vault.lock', payload: { now: true } }, page());
    expect(extra).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it.each([
    ['unknown type', { type: 'vault.dump' }],
    ['broadcast as request', { type: 'session.changed', payload: STATE }],
    ['not an object', 'vault.list'],
    ['null', null],
    ['extra envelope key', { type: 'vault.list', sender: 'page' }],
  ])('%s → VALIDATION_ERROR', async (_label, message) => {
    const route = setup({ 'vault.list': vi.fn() });
    expect(await route(message, page())).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
  });

  it('known type without a handler → NOT_FOUND', async () => {
    expect(await setup()({ type: 'vault.list' }, page())).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('AppError from a handler keeps its code, message and details', async () => {
    const route = setup({
      'vault.unlock': () =>
        Promise.reject(new AppError('WRONG_MASTER_PASSWORD', 'Incorrect Master Password.')),
      'auth.login': () =>
        Promise.reject(new AppError('ACCOUNT_LOCKED', 'Locked.', { retryAfterSeconds: 60 })),
    });
    expect(await route({ type: 'vault.unlock', payload: { masterPassword: 'x' } }, page())).toEqual(
      {
        ok: false,
        error: { code: 'WRONG_MASTER_PASSWORD', message: 'Incorrect Master Password.' },
      },
    );
    expect(
      await route(
        { type: 'auth.login', payload: { email: 'a@b.co', password: 'password1' } },
        page(),
      ),
    ).toEqual({
      ok: false,
      error: { code: 'ACCOUNT_LOCKED', message: 'Locked.', details: { retryAfterSeconds: 60 } },
    });
  });

  it('unexpected errors → INTERNAL_ERROR without leaking the message', async () => {
    const route = setup({ 'vault.list': () => Promise.reject(new Error('dek=secret-bytes')) });
    const res = await route({ type: 'vault.list' }, page());
    expect(res).toEqual({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
    });
    expect(JSON.stringify(res)).not.toContain('secret');
  });

  it('handler data that breaks the data schema (e.g. a leaked password) → INTERNAL_ERROR', async () => {
    const route = setup({
      'capture.getPending': () =>
        Promise.resolve({ kind: 'save', host: 'a.example', username: 'u', password: 'p' } as never),
    });
    const res = await route({ type: 'capture.getPending' }, content());
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(res)).not.toContain('"p"');
  });

  it('ui.openDashboard: CONTENT may only open /unlock; PAGE may open any route', async () => {
    const handler = vi.fn(() => Promise.resolve({}));
    const route = setup({ 'ui.openDashboard': handler });
    expect(
      await route({ type: 'ui.openDashboard', payload: { route: '/unlock' } }, content()),
    ).toEqual({
      ok: true,
      data: {},
    });
    for (const payload of [{ route: '/settings' }, {}, { route: '/unlock/../settings' }]) {
      expect(await route({ type: 'ui.openDashboard', payload }, content())).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    expect(
      await route({ type: 'ui.openDashboard', payload: { route: '/settings' } }, page()),
    ).toEqual({
      ok: true,
      data: {},
    });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('rate limit: autofill.fill and capture.submitted 10/min per tab', async () => {
    let t = 1_000_000;
    const route = setup(
      {
        'autofill.fill': () => Promise.resolve({ username: 'u', password: 'p' }),
        'capture.submitted': () => Promise.resolve({ prompt: 'none' as const }),
      },
      () => t,
    );
    const fill = (tabId: number) =>
      route(
        { type: 'autofill.fill', payload: { itemId: ITEM } },
        content(undefined, { tab: { id: tabId } as MessageSender['tab'] }),
      );
    for (let i = 0; i < 10; i++) expect((await fill(7)).ok).toBe(true);
    expect(await fill(7)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect((await fill(8)).ok).toBe(true); // other tab unaffected
    // capture.submitted has its own budget.
    for (let i = 0; i < 10; i++) {
      expect(
        (
          await route(
            {
              type: 'capture.submitted',
              payload: { username: 'u', password: 'p', formKind: 'login' },
            },
            content(),
          )
        ).ok,
      ).toBe(true);
    }
    expect(
      await route(
        { type: 'capture.submitted', payload: { username: 'u', password: 'p', formKind: 'login' } },
        content(),
      ),
    ).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    t += 59_999;
    expect(await fill(7)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    t += 1;
    expect((await fill(7)).ok).toBe(true);
  });

  it('other content messages are not rate limited', async () => {
    const route = setup({
      'autofill.query': () => Promise.resolve({ state: 'none' as const, accounts: [] }),
    });
    for (let i = 0; i < 30; i++)
      expect((await route({ type: 'autofill.query' }, content())).ok).toBe(true);
  });
});

describe('createMessageListener', () => {
  it('answers through sendResponse and returns true (async reply works in every Chrome)', async () => {
    const listener = createMessageListener(
      setup({ 'session.getState': () => Promise.resolve(STATE) }),
    );
    const sendResponse = vi.fn();
    expect(listener({ type: 'session.getState' }, page(), sendResponse)).toBe(true);
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({ ok: true, data: STATE });
    });
  });

  it('ignores session.changed broadcasts (returns false, never responds)', () => {
    const listener = createMessageListener(setup());
    const sendResponse = vi.fn();
    expect(listener({ type: 'session.changed', payload: STATE }, page(), sendResponse)).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it('a router that throws still produces an INTERNAL_ERROR response', async () => {
    const listener = createMessageListener(() => Promise.reject(new Error('boom')));
    const sendResponse = vi.fn();
    listener({ type: 'vault.list' }, page(), sendResponse);
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
      });
    });
  });
});

describe('startBackground + fake browser', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('registers the message listener synchronously', () => {
    expect(fakeBrowser.runtime.onMessage.hasListeners()).toBe(false);
    startBackground();
    expect(fakeBrowser.runtime.onMessage.hasListeners()).toBe(true);
  });

  it('round trip through runtime.sendMessage uses the sendResponse path', async () => {
    startBackground({ handlers: { 'session.getState': () => Promise.resolve(STATE) } });
    // The fake browser passes an empty sender ({}), so the router must refuse it.
    const res: unknown = await browser.runtime.sendMessage({ type: 'session.getState' });
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});

describe('send() / onSessionChanged()', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it('returns typed data for ok responses', async () => {
    vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue({ ok: true, data: STATE } as never);
    expect(await send('session.getState')).toEqual(STATE);
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: 'session.getState' });
  });

  it('passes the payload', async () => {
    vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue({ ok: true, data: {} } as never);
    await send('vault.delete', { id: ITEM });
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'vault.delete',
      payload: { id: ITEM },
    });
  });

  it('throws AppError with the same code for error responses', async () => {
    vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue({
      ok: false,
      error: { code: 'VAULT_LOCKED', message: 'Vault locked', details: { a: 1 } },
    } as never);
    await expect(send('vault.list')).rejects.toMatchObject({
      name: 'AppError',
      code: 'VAULT_LOCKED',
      message: 'Vault locked',
      details: { a: 1 },
    });
  });

  it('malformed responses, data that fails its schema, or a dead background → INTERNAL_ERROR', async () => {
    const spy = vi.spyOn(browser.runtime, 'sendMessage');
    spy.mockResolvedValueOnce(undefined);
    await expect(send('vault.list')).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    spy.mockResolvedValueOnce({ ok: true, data: { items: 'nope' } } as never);
    await expect(send('vault.list')).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    spy.mockRejectedValueOnce(new Error('Could not establish connection.'));
    await expect(send('vault.list')).rejects.toBeInstanceOf(AppError);
  });

  it('onSessionChanged receives broadcasts only and never answers', async () => {
    const fire = async (message: unknown): Promise<void> => {
      const results: unknown[] = await fakeBrowser.runtime.onMessage.trigger(message, {}, vi.fn());
      expect(results.every((r) => r === undefined)).toBe(true); // pages never answer
    };
    const cb = vi.fn();
    const off = onSessionChanged(cb);
    await fire({ type: 'session.changed', payload: STATE });
    await fire({ type: 'vault.list' });
    await fire({ type: 'session.changed', payload: { bad: 1 } });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(STATE);
    off();
    await fire({ type: 'session.changed', payload: STATE });
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
