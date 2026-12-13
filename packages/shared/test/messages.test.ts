import { describe, expect, it } from 'vitest';
import {
  COOKIE_CATEGORIES,
  MESSAGE_SCHEMAS,
  MESSAGE_SENDERS,
  MESSAGE_TYPES,
  cookieMetaSchema,
  historyStoreSchema,
  parsePayload,
  pendingPromptSchema,
  requestEnvelopeSchema,
  responseEnvelopeSchema,
  sessionChangedSchema,
  sessionStateSchema,
  settingsPatchSchema,
  settingsSchema,
  siteRecordSchema,
  vaultItemSummarySchema,
  type MessageType,
} from '../src/index.js';

/** Copied by hand from TRD §7 (request/response types; `session.changed` is a broadcast; D-18 adds 2, D-27 adds 2). */
const TRD_MESSAGE_TYPES = [
  'session.getState',
  'auth.register',
  'auth.verifyEmail',
  'auth.resendCode',
  'auth.login',
  'auth.logout',
  'auth.requestPasswordReset',
  'auth.resetPassword',
  'auth.deleteAccount',
  'vault.setup',
  'vault.unlock',
  'vault.lock',
  'vault.changeMasterPassword',
  'vault.list',
  'vault.getItem',
  'vault.getEncrypted',
  'vault.create',
  'vault.update',
  'vault.delete',
  'recovery.start',
  'recovery.complete',
  'recovery.regenerate',
  'recovery.status',
  'recovery.confirm',
  'settings.get',
  'settings.update',
  'cookies.getForActiveTab',
  'history.list',
  'history.get',
  'history.clear',
  'tracking.setPaused',
  'ui.openDashboard',
  'autofill.query',
  'autofill.fill',
  'capture.submitted',
  'capture.getPending',
  'capture.outcome',
  'capture.reveal',
  'capture.decision',
];

/** TRD §7 "Sender" column, by hand. */
const CONTENT_ONLY = [
  'autofill.query',
  'autofill.fill',
  'capture.submitted',
  'capture.getPending',
  'capture.outcome',
  'capture.reveal',
  'capture.decision',
];

const ID = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
const ISO = '2026-11-30T10:00:00.000Z';
const STATE = { auth: 'signed_in', vault: 'locked', email: 'a@example.com', lockReason: 'idle' };
const counts = {
  total: 1,
  first: 1,
  third: 0,
  byCategory: { essential: 1, functional: 0, analytics: 0, advertising: 0, unknown: 0 },
};
const COOKIE = {
  name: 'sid',
  domain: 'example.com',
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'lax',
  session: true,
  expiresAt: null,
  partitioned: false,
  party: 'first',
  category: 'essential',
  provider: null,
  description: null,
  guessed: true,
};
const SITE = {
  site: 'example.com',
  lastOrigin: 'https://www.example.com',
  firstVisitAt: 1,
  lastVisitAt: 2,
  visitCount: 1,
  thirdPartySites: [],
  cookies: [COOKIE],
  counts,
};

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown): boolean =>
  s.safeParse(v).success;

/** One valid payload per type (undefined = no payload). */
const VALID_PAYLOADS: Record<string, unknown> = {
  'auth.register': { email: 'A@Example.com ', password: 'account-pw' },
  'auth.verifyEmail': { email: 'a@example.com', code: '012345' },
  'auth.resendCode': { email: 'a@example.com', purpose: 'verify_email' },
  'auth.login': { email: 'a@example.com', password: 'account-pw' },
  'auth.requestPasswordReset': { email: 'a@example.com' },
  'auth.resetPassword': { email: 'a@example.com', code: '123456', newPassword: 'new-account-pw' },
  'auth.deleteAccount': { password: 'account-pw' },
  'vault.setup': { masterPassword: 'twelve chars' },
  'vault.unlock': { masterPassword: 'x' },
  'vault.changeMasterPassword': {
    currentMasterPassword: 'old',
    newMasterPassword: 'a new master password',
  },
  'vault.getItem': { id: ID, reveal: false },
  'vault.getEncrypted': { id: ID },
  'vault.create': { url: 'example.com', username: '', password: 'p', force: true },
  'vault.update': { id: ID, url: 'https://example.com', username: 'u', password: 'p' },
  'vault.delete': { id: ID },
  'recovery.complete': {
    code: '123456',
    recoveryKey: 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789',
    newMasterPassword: 'a new master password',
  },
  'settings.update': { theme: 'dark' },
  'history.list': { query: 'exam' },
  'history.get': { site: 'example.com' },
  'tracking.setPaused': { paused: true },
  'ui.openDashboard': { route: '/unlock' },
  'autofill.fill': { itemId: ID },
  'capture.submitted': { username: 'u', password: 'p', formKind: 'change', currentPassword: 'o' },
  'capture.outcome': { outcome: 'success' },
  'capture.decision': { action: 'save' },
};

describe('MessageType matches TRD §7', () => {
  it('exactly the TRD names, no more, no fewer', () => {
    expect([...MESSAGE_TYPES].sort()).toEqual([...TRD_MESSAGE_TYPES].sort());
    expect(MESSAGE_TYPES).toHaveLength(39);
  });

  it('every type has a payload and a data schema', () => {
    for (const t of TRD_MESSAGE_TYPES) {
      const entry = MESSAGE_SCHEMAS[t as MessageType];
      expect(entry.payload, t).toBeDefined();
      expect(entry.data, t).toBeDefined();
    }
  });

  it('sender classes match the TRD column', () => {
    for (const t of TRD_MESSAGE_TYPES) {
      const expected =
        t === 'ui.openDashboard'
          ? ['PAGE', 'CONTENT']
          : CONTENT_ONLY.includes(t)
            ? ['CONTENT']
            : ['PAGE'];
      expect(MESSAGE_SENDERS[t as MessageType], t).toEqual(expected);
    }
  });
});

describe('payload validation', () => {
  it.each(TRD_MESSAGE_TYPES)('%s accepts its valid payload', (t) => {
    expect(() => parsePayload(t as MessageType, VALID_PAYLOADS[t])).not.toThrow();
  });

  it.each(TRD_MESSAGE_TYPES)('%s rejects an unknown extra key', (t) => {
    const base = VALID_PAYLOADS[t];
    const withExtra =
      base === undefined ? { extra: 1 } : { ...(base as object), origin: 'https://evil.example' };
    expect(() => parsePayload(t as MessageType, withExtra)).toThrow();
  });

  it('payload-less types reject any payload object', () => {
    expect(() => {
      parsePayload('autofill.query', { origin: 'https://evil.example' });
    }).toThrow();
    expect(() => {
      parsePayload('session.getState', {});
    }).toThrow();
    expect(() => {
      parsePayload('vault.lock', null);
    }).toThrow();
  });

  it.each([
    ['auth.register', { email: 'not-email', password: 'account-pw' }],
    ['auth.register', { email: 'a@example.com', password: 'short' }],
    ['auth.verifyEmail', { email: 'a@example.com', code: '12345' }],
    ['auth.resendCode', { email: 'a@example.com', purpose: 'recover_vault' }],
    ['vault.setup', { masterPassword: 'elevenchars' }],
    ['vault.setup', { masterPassword: 'x'.repeat(1025) }],
    ['vault.unlock', { masterPassword: '' }],
    ['vault.changeMasterPassword', { currentMasterPassword: 'x', newMasterPassword: 'short' }],
    ['vault.getItem', { id: 'nope', reveal: true }],
    ['vault.getItem', { id: ID }],
    ['vault.create', { url: '', username: '', password: 'p' }],
    ['vault.create', { url: 'x'.repeat(2049), username: '', password: 'p' }],
    ['vault.create', { url: 'example.com', username: 'u'.repeat(257), password: 'p' }],
    ['vault.create', { url: 'example.com', username: '', password: '' }],
    ['vault.create', { url: 'example.com', username: '', password: 'p'.repeat(257) }],
    ['settings.update', { theme: 'blue' }],
    ['settings.update', { idleTimeoutMinutes: 10 }],
    ['tracking.setPaused', { paused: 'yes' }],
    ['ui.openDashboard', { route: 'https://evil.example/' }],
    ['ui.openDashboard', { route: 'javascript:alert(1)' }],
    ['autofill.fill', { itemId: ID, origin: 'https://evil.example' }],
    ['capture.submitted', { username: 'u', password: '', formKind: 'login' }],
    ['capture.submitted', { username: 'u', password: 'p' }],
    ['capture.submitted', { username: 'u', password: 'p', formKind: 'reset' }],
    [
      'capture.submitted',
      { username: 'u', password: 'p', formKind: 'change', currentPassword: '' },
    ],
    ['capture.outcome', { outcome: 'maybe' }],
    ['capture.outcome', { outcome: 'success', verified: true }],
    ['capture.reveal', { origin: 'https://a.com' }],
    ['capture.decision', { action: 'delete' }],
    ['history.get', { site: '' }],
  ])('%s rejects %j', (t, payload) => {
    expect(() => parsePayload(t as MessageType, payload)).toThrow();
  });

  it('256-char username/password boundaries (code points)', () => {
    expect(() =>
      parsePayload('vault.create', {
        url: 'a.com',
        username: '🔐'.repeat(256),
        password: 'p'.repeat(256),
      }),
    ).not.toThrow();
  });
});

describe('shared shapes', () => {
  it('SessionState', () => {
    expect(ok(sessionStateSchema, STATE)).toBe(true);
    expect(ok(sessionStateSchema, { ...STATE, lockReason: null, email: null })).toBe(true);
    expect(ok(sessionStateSchema, { ...STATE, vault: 'open' })).toBe(false);
    expect(ok(sessionStateSchema, { ...STATE, token: 'x' })).toBe(false);
  });

  it('Settings + patch', () => {
    const s = { theme: 'system', idleTimeoutMinutes: 30, trackingPaused: false };
    expect(ok(settingsSchema, s)).toBe(true);
    for (const m of [5, 15, 30, 60, 0])
      expect(ok(settingsSchema, { ...s, idleTimeoutMinutes: m })).toBe(true);
    expect(ok(settingsSchema, { ...s, idleTimeoutMinutes: 45 })).toBe(false);
    expect(ok(settingsPatchSchema, {})).toBe(true);
    expect(ok(settingsPatchSchema, { trackingPaused: true })).toBe(true);
    expect(ok(settingsPatchSchema, { sync: true })).toBe(false);
  });

  it('PendingPrompt never carries a password', () => {
    const p = {
      kind: 'save',
      host: 'a.com',
      url: 'https://a.com/register',
      username: 'u',
      formKind: 'signup',
      verified: false,
    };
    expect(ok(pendingPromptSchema, p)).toBe(true);
    expect(ok(pendingPromptSchema, { ...p, password: 'p' })).toBe(false);
    expect(ok(pendingPromptSchema, { ...p, verified: undefined })).toBe(false);
  });

  it('VaultItemSummary has no password; getItem data may', () => {
    const summary = {
      id: ID,
      url: 'https://a.com/',
      origin: 'https://a.com',
      host: 'a.com',
      username: 'u',
      createdAt: ISO,
      updatedAt: ISO,
    };
    expect(ok(vaultItemSummarySchema, summary)).toBe(true);
    expect(ok(vaultItemSummarySchema, { ...summary, decryptError: true })).toBe(true);
    expect(ok(vaultItemSummarySchema, { ...summary, password: 'p' })).toBe(false);
    expect(ok(MESSAGE_SCHEMAS['vault.getItem'].data, { ...summary, password: 'p' })).toBe(true);
  });

  it('autofill.query data and fill data', () => {
    const q = MESSAGE_SCHEMAS['autofill.query'].data;
    expect(ok(q, { state: 'single', accounts: [{ id: ID, username: 'u' }] })).toBe(true);
    expect(ok(q, { state: 'single', accounts: [{ id: ID, username: 'u', password: 'p' }] })).toBe(
      false,
    );
    expect(ok(q, { state: 'open', accounts: [] })).toBe(false);
  });

  it('session.changed broadcast', () => {
    expect(ok(sessionChangedSchema, { type: 'session.changed', payload: STATE })).toBe(true);
    expect(
      ok(sessionChangedSchema, { type: 'session.changed', payload: { ...STATE, dek: 'x' } }),
    ).toBe(false);
  });
});

describe('cookie contracts (TRD §11.3)', () => {
  it('CookieMeta is strict: a `value` key is rejected', () => {
    expect(ok(cookieMetaSchema, COOKIE)).toBe(true);
    expect(ok(cookieMetaSchema, { ...COOKIE, value: 'secret' })).toBe(false);
  });

  it('categories are the five TRD values', () => {
    expect(COOKIE_CATEGORIES).toEqual([
      'essential',
      'functional',
      'analytics',
      'advertising',
      'unknown',
    ]);
    expect(ok(cookieMetaSchema, { ...COOKIE, category: 'marketing' })).toBe(false);
  });

  it('SiteRecord / history store / cookie report', () => {
    expect(ok(siteRecordSchema, SITE)).toBe(true);
    expect(ok(historyStoreSchema, { 'example.com': SITE })).toBe(true);
    expect(
      ok(historyStoreSchema, { 'example.com': { ...SITE, cookies: [{ ...COOKIE, value: 'v' }] } }),
    ).toBe(false);
    const report = MESSAGE_SCHEMAS['cookies.getForActiveTab'].data;
    expect(ok(report, { ...SITE, live: true })).toBe(true);
    expect(ok(report, { restricted: true, reason: 'chrome://' })).toBe(true);
    expect(ok(report, { restricted: false, reason: 'x' })).toBe(false);
  });
});

describe('envelopes', () => {
  it('request envelope: known type, optional payload, nothing else', () => {
    expect(ok(requestEnvelopeSchema, { type: 'vault.lock' })).toBe(true);
    expect(ok(requestEnvelopeSchema, { type: 'vault.open' })).toBe(false);
    expect(ok(requestEnvelopeSchema, { type: 'session.changed' })).toBe(false);
    expect(ok(requestEnvelopeSchema, { type: 'vault.lock', sender: 'x' })).toBe(false);
    expect(ok(requestEnvelopeSchema, 'vault.lock')).toBe(false);
  });

  it('response envelope', () => {
    expect(ok(responseEnvelopeSchema, { ok: true, data: {} })).toBe(true);
    expect(
      ok(responseEnvelopeSchema, { ok: false, error: { code: 'VAULT_LOCKED', message: 'm' } }),
    ).toBe(true);
    expect(ok(responseEnvelopeSchema, { ok: false, error: { code: 'NOPE', message: 'm' } })).toBe(
      false,
    );
  });
});
