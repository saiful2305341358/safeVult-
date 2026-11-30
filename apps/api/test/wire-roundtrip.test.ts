// Plan step 2.10: wire-format round trip — real API + real client crypto (@securevault/crypto).
// register → verify → create keys + item client-side → GET → fresh unlock → decrypt → equal.
import { randomUUID } from 'node:crypto';
import {
  ITEM_FIELDS,
  KDF_ARGON2ID,
  KDF_PBKDF2,
  tokenResponseSchema,
  vaultItemsResponseSchema,
  vaultKeysDtoSchema,
  recoveryVerifyResponseSchema,
  type EncField,
  type ItemField,
} from '@securevault/shared';
import {
  createRecoveryKey,
  decryptField,
  dekAad,
  dekRecoveryAad,
  deriveKek,
  deriveRecoveryKek,
  encryptField,
  fromBase64,
  generateDek,
  importDek,
  itemAad,
  parseRecoveryKey,
  randomBytes,
  toBase64,
  unwrapDek,
  wrapDek,
  type EncFieldBytes,
  type KdfParams,
} from '@securevault/crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createAccountRouter } from '../src/modules/account/routes.js';
import { createAuthRouter } from '../src/modules/auth/routes.js';
import { createVaultItemsRouter } from '../src/modules/vault-items/routes.js';
import { createVaultKeysRouter } from '../src/modules/vault-keys/routes.js';
import { createTestApp, dto, resetDb } from './helpers.js';

const toWire = (f: EncFieldBytes): EncField => ({ iv: toBase64(f.iv), ct: toBase64(f.ct) });
const fromWire = (f: EncField): EncFieldBytes => ({ iv: fromBase64(f.iv), ct: fromBase64(f.ct) });

const MASTER_PASSWORD = 'Correct-Horse-Battery-9!';
const PLAINTEXT: Record<ItemField, string> = {
  url: 'https://accounts.example.com/login?next=%2Fhome',
  username: 'zoë@example.com',
  password: 'p@ss wörd 🔐 with spaces',
};

describe('wire-format round trip (API ⇄ @securevault/crypto)', () => {
  const t = createTestApp({
    routers: (deps) => [
      createAuthRouter(deps),
      createAccountRouter(deps),
      createVaultKeysRouter(deps),
      createVaultItemsRouter(deps),
    ],
  });

  beforeEach(async () => {
    await resetDb();
    t.mailer.clear();
  });

  afterAll(async () => {
    await t.close();
  });

  async function registerAndVerify(email: string): Promise<{ auth: string; userId: string }> {
    await request(t.app)
      .post('/api/v1/auth/register')
      .send({ email, password: 'account-pass-1' })
      .expect(202);
    await new Promise((r) => setImmediate(r));
    const code = /\b(\d{6})\b/.exec(t.mailer.to(email).at(-1)?.text ?? '')?.[1] ?? '';
    const res = await request(t.app)
      .post('/api/v1/auth/verify-email')
      .send({ email, code })
      .expect(200);
    const body = dto(tokenResponseSchema, res);
    return { auth: `Bearer ${body.token}`, userId: body.user.id };
  }

  it.each([
    ['argon2id', KDF_ARGON2ID],
    ['pbkdf2-sha256', KDF_PBKDF2],
  ] as [string, KdfParams][])(
    '%s: setup → save item → fresh unlock decrypts the same plaintext',
    async (_label, kdf) => {
      const { auth, userId } = await registerAndVerify(`rt-${kdf.algorithm}@example.com`);

      // ---- vault setup (what vault.setup does in the background) ----
      const dek = generateDek();
      const kdfSalt = randomBytes(16);
      const kek = await deriveKek(MASTER_PASSWORD, kdfSalt, kdf);
      const recovery = createRecoveryKey();
      const recoverySalt = randomBytes(16);
      const recoveryKek = await deriveRecoveryKek(recovery.secret, recoverySalt);
      await request(t.app)
        .post('/api/v1/vault/keys')
        .set('Authorization', auth)
        .send({
          kdf,
          kdfSalt: toBase64(kdfSalt),
          wrappedDek: toWire(await wrapDek(dek, kek, dekAad(userId))),
          recoverySalt: toBase64(recoverySalt),
          recoveryWrappedDek: toWire(await wrapDek(dek, recoveryKek, dekRecoveryAad(userId))),
        })
        .expect(201);

      // ---- save an item ----
      const id = randomUUID();
      const dekKey = await importDek(dek);
      const body: Record<string, unknown> = { id };
      for (const field of ITEM_FIELDS) {
        body[field] = toWire(await encryptField(dekKey, PLAINTEXT[field], itemAad(id, field)));
      }
      await request(t.app)
        .post('/api/v1/vault/items')
        .set('Authorization', auth)
        .send(body)
        .expect(201);
      dek.fill(0); // forget everything client-side

      // ---- fresh unlock: only the Master Password + what the API returns ----
      const keys = dto(
        vaultKeysDtoSchema,
        await request(t.app).get('/api/v1/vault/keys').set('Authorization', auth).expect(200),
      );
      expect(keys.kdf).toEqual(kdf);
      const freshKek = await deriveKek(MASTER_PASSWORD, fromBase64(keys.kdfSalt), keys.kdf);
      const freshDek = await unwrapDek(fromWire(keys.wrappedDek), freshKek, dekAad(userId));
      const freshKey = await importDek(freshDek);
      const { items } = dto(
        vaultItemsResponseSchema,
        await request(t.app).get('/api/v1/vault/items').set('Authorization', auth).expect(200),
      );
      expect(items).toHaveLength(1);
      const item = items[0];
      if (item === undefined) throw new Error('missing item');
      expect(item.id).toBe(id);
      for (const field of ITEM_FIELDS) {
        expect(await decryptField(freshKey, fromWire(item[field]), itemAad(item.id, field))).toBe(
          PLAINTEXT[field],
        );
      }

      // Wrong Master Password fails on unwrap (tag failure).
      const wrongKek = await deriveKek(`${MASTER_PASSWORD}x`, fromBase64(keys.kdfSalt), keys.kdf);
      await expect(
        unwrapDek(fromWire(keys.wrappedDek), wrongKek, dekAad(userId)),
      ).rejects.toMatchObject({
        code: 'DECRYPT_FAILED',
      });

      // The recovery path (verify → recovery wrapper) unwraps the same DEK with the typed key.
      await request(t.app)
        .post('/api/v1/vault/recovery/request')
        .set('Authorization', auth)
        .expect(202);
      await new Promise((r) => setImmediate(r));
      const email = `rt-${kdf.algorithm}@example.com`;
      const code = /\b(\d{6})\b/.exec(t.mailer.to(email).at(-1)?.text ?? '')?.[1] ?? '';
      const rec = dto(
        recoveryVerifyResponseSchema,
        await request(t.app)
          .post('/api/v1/vault/recovery/verify')
          .set('Authorization', auth)
          .send({ code })
          .expect(200),
      );
      const typed = parseRecoveryKey(recovery.display.toLowerCase());
      const rk = await deriveRecoveryKek(typed, fromBase64(rec.recoverySalt));
      const recovered = await unwrapDek(
        fromWire(rec.recoveryWrappedDek),
        rk,
        dekRecoveryAad(userId),
      );
      expect(toBase64(recovered)).toBe(toBase64(freshDek));

      // The server stored no plaintext: none of the values appear in the DB rows we can read.
      const dump = await t.pool.query('SELECT * FROM users');
      const serialized = JSON.stringify(dump.rows) + JSON.stringify(items) + JSON.stringify(keys);
      for (const value of Object.values(PLAINTEXT)) expect(serialized).not.toContain(value);
      expect(serialized).not.toContain(MASTER_PASSWORD);
    },
    120_000,
  );
});
