// Plan step 4.8: API edge cases over HTTP (TRD §8, Schema §5.6). Every rejected request must
// leave the database unchanged. Already covered elsewhere and referenced in the Progress log:
// rate limits (middleware.test.ts, register.test.ts, vault-recovery.test.ts), the 64 KB limit
// on a generic route (app.test.ts), concurrent updates and the 5,000-item cap (vault-items.test.ts).
import { randomBytes, randomUUID } from 'node:crypto';
import { base64DecodedLength } from '@securevault/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withUserTx } from '../src/db/tx.js';
import { createVaultItemsRouter } from '../src/modules/vault-items/routes.js';
import { createVaultKeysRouter } from '../src/modules/vault-keys/routes.js';
import {
  b64Random,
  createTestApp,
  encFieldRandom,
  errCode,
  resetDb,
  signedInUser,
  vaultKeysBody,
} from './helpers.js';

const NOW = new Date('2026-10-01T10:00:00.000Z');
const item = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  url: encFieldRandom(60),
  username: encFieldRandom(30),
  password: encFieldRandom(40),
  ...over,
});
/** A valid 12-byte IV with one character swapped for `bad`. */
const ivWith = (bad: string) => `${b64Random(12).slice(0, 8)}${bad}`.padEnd(16, 'A').slice(0, 16);

describe('API edge cases', () => {
  const t = createTestApp({
    now: NOW,
    routers: (deps) => [createVaultItemsRouter(deps), createVaultKeysRouter(deps)],
  });
  let auth: string;
  let userId: string;

  const post = (path: string, body: unknown) =>
    request(t.app)
      .post(`/api/v1${path}`)
      .set('Authorization', auth)
      .send(body as object);
  async function itemCount(): Promise<number> {
    return withUserTx(t.pool, userId, async (c) => {
      const { rows } = await c.query<{ n: string }>('SELECT count(*) AS n FROM vault_items');
      return Number(rows[0]?.n);
    });
  }

  beforeEach(async () => {
    await resetDb();
    t.clock.set(NOW);
    const u = await signedInUser(t.pool, 'edge@example.com', NOW);
    auth = u.auth;
    userId = u.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('control: a well-formed item is accepted', async () => {
    await post('/vault/items', item()).expect(201);
    expect(await itemCount()).toBe(1);
  });

  describe('malformed Base64 → 400 VALIDATION_ERROR, nothing stored', () => {
    it.each([
      ['non-alphabet character', ivWith('!')],
      ['base64url alphabet (-)', ivWith('-')],
      ['base64url alphabet (_)', ivWith('_')],
      ['embedded whitespace', `${b64Random(12).slice(0, 8)} ${b64Random(12).slice(0, 7)}`],
      ['missing padding', randomBytes(13).toString('base64').replace(/=+$/, '')],
      ['data URL prefix', `data:;base64,${b64Random(12)}`],
    ])('iv: %s', async (_label, iv) => {
      expect(base64DecodedLength(iv)).toBe(-1); // rejected as malformed, not just as a length
      const res = await post('/vault/items', item({ url: { iv, ct: b64Random(60) } })).expect(400);
      expect(errCode(res)).toBe('VALIDATION_ERROR');
      expect(await itemCount()).toBe(0);
    });

    it('empty IV string', async () => {
      await post('/vault/items', item({ url: { iv: '', ct: b64Random(60) } })).expect(400);
      expect(await itemCount()).toBe(0);
    });

    it('non-canonical padding bits in a padded ciphertext', async () => {
      const valid = randomBytes(41).toString('base64'); // 41 bytes → ends with one '='
      expect(base64DecodedLength(valid)).toBe(41);
      const last = valid.charAt(valid.length - 2);
      const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      const bumped = ALPHABET.charAt(ALPHABET.indexOf(last) | 1); // set a must-be-zero bit
      const ct = `${valid.slice(0, -2)}${bumped}=`;
      expect(base64DecodedLength(ct)).toBe(-1);
      await post('/vault/items', item({ password: { iv: b64Random(12), ct } })).expect(400);
      await post('/vault/items', item({ password: { iv: b64Random(12), ct: valid } })).expect(201);
    });

    it.each([
      ['number', 123],
      ['null', null],
      ['array', ['AAAA']],
      ['object', { b64: 'AAAA' }],
    ])('ct of the wrong JSON type (%s)', async (_label, ct) => {
      await post('/vault/items', item({ password: { iv: b64Random(12), ct } })).expect(400);
      expect(await itemCount()).toBe(0);
    });

    it('plaintext instead of an EncField', async () => {
      await post('/vault/items', item({ username: 'alice@example.com' })).expect(400);
      expect(await itemCount()).toBe(0);
    });
  });

  describe('wrong IV / ciphertext length → 400', () => {
    it.each([0, 11, 13, 16, 24])('IV of %i bytes', async (n) => {
      await post(
        '/vault/items',
        item({ username: { iv: randomBytes(n).toString('base64'), ct: b64Random(30) } }),
      ).expect(400);
      expect(await itemCount()).toBe(0);
    });

    it('ciphertext shorter than the 16-byte GCM tag', async () => {
      await post('/vault/items', item({ password: encFieldRandom(15) })).expect(400);
      expect(await itemCount()).toBe(0);
    });

    it('ciphertext over the per-field maximum (password 1,040 bytes, URL 8,208)', async () => {
      await post('/vault/items', item({ password: encFieldRandom(1041) })).expect(400);
      await post('/vault/items', item({ url: encFieldRandom(8209) })).expect(400);
      await post('/vault/items', item({ password: encFieldRandom(1040) })).expect(201);
    });
  });

  describe('unknown keys are rejected at every level (.strict())', () => {
    it.each([
      ['top level', item({ extra: 1 })],
      ['inside an EncField', item({ url: { ...encFieldRandom(60), tag: b64Random(16) } })],
      ['a plaintext field smuggled in', item({ plaintextPassword: 'hunter2' })],
    ])('vault item: %s', async (_label, body) => {
      const res = await post('/vault/items', body).expect(400);
      expect(errCode(res)).toBe('VALIDATION_ERROR');
      expect(await itemCount()).toBe(0);
    });

    it('vault keys: unknown key in kdf or the wrapped DEK; a raw DEK field', async () => {
      const body = vaultKeysBody();
      await post('/vault/keys', {
        ...body,
        kdf: { ...body.kdf, saltRounds: 1 },
      }).expect(400);
      await post('/vault/keys', {
        ...body,
        wrappedDek: { ...body.wrappedDek, alg: 'none' },
      }).expect(400);
      await post('/vault/keys', { ...body, dek: b64Random(32) }).expect(400);
      await post('/vault/keys', body).expect(201); // control
    });

    it('__proto__ in the body is rejected and pollutes nothing', async () => {
      const raw = `{"id":"${randomUUID()}","url":${JSON.stringify(encFieldRandom(60))},"username":${JSON.stringify(encFieldRandom(30))},"password":${JSON.stringify(encFieldRandom(40))},"__proto__":{"polluted":true}}`;
      await request(t.app)
        .post('/api/v1/vault/items')
        .set('Authorization', auth)
        .set('Content-Type', 'application/json')
        .send(raw)
        .expect(400);
      expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
      expect(await itemCount()).toBe(0);
    });
  });

  describe('body handling', () => {
    it('64 KB limit on a vault route → 413 VALIDATION_ERROR, nothing stored', async () => {
      const res = await post(
        '/vault/items',
        item({ password: { iv: b64Random(12), ct: b64Random(64 * 1024) } }),
      ).expect(413);
      expect(res.body).toEqual({
        error: { code: 'VALIDATION_ERROR', message: 'Request body is too large.' },
      });
      expect(await itemCount()).toBe(0);
    });

    it('invalid JSON → 400 VALIDATION_ERROR', async () => {
      const res = await request(t.app)
        .post('/api/v1/vault/items')
        .set('Authorization', auth)
        .set('Content-Type', 'application/json')
        .send('{"id": "x",')
        .expect(400);
      expect(res.body).toEqual({
        error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON.' },
      });
    });

    it('non-JSON content type → 400 VALIDATION_ERROR (body not parsed)', async () => {
      const res = await request(t.app)
        .post('/api/v1/vault/items')
        .set('Authorization', auth)
        .set('Content-Type', 'text/plain')
        .send(JSON.stringify(item()))
        .expect(400);
      expect(errCode(res)).toBe('VALIDATION_ERROR');
      expect(await itemCount()).toBe(0);
    });
  });

  describe('versions on update', () => {
    it.each([
      ['string', '1'],
      ['zero', 0],
      ['negative', -1],
      ['fraction', 1.5],
      ['missing', undefined],
    ])('version %s → 400', async (_label, version) => {
      const body = item();
      await post('/vault/items', body).expect(201);
      const next = item();
      await request(t.app)
        .put(`/api/v1/vault/items/${body.id}`)
        .set('Authorization', auth)
        .send({ url: next.url, username: next.username, password: next.password, version })
        .expect(400);
    });
  });
});
