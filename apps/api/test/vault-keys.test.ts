// Plan step 2.7: GET/POST /vault/keys, PUT /vault/keys/master, PUT /vault/keys/recovery (Schema §5.4).
import { userDtoSchema, vaultKeysDtoSchema } from '@securevault/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withUserTx } from '../src/db/tx.js';
import { createAccountRouter } from '../src/modules/account/routes.js';
import { createVaultKeysRouter } from '../src/modules/vault-keys/routes.js';
import {
  PBKDF2_KDF,
  b64Random,
  createTestApp,
  dto,
  encFieldRandom,
  errCode,
  resetDb,
  signedInUser,
  vaultKeysBody,
} from './helpers.js';

const NOW = new Date('2026-08-01T12:00:00.000Z');

describe('vault keys endpoints', () => {
  const t = createTestApp({
    now: NOW,
    routers: (deps) => [createAccountRouter(deps), createVaultKeysRouter(deps)],
  });

  const get = (auth: string): request.Test =>
    request(t.app).get('/api/v1/vault/keys').set('Authorization', auth);
  const post = (auth: string, body: unknown): request.Test =>
    request(t.app)
      .post('/api/v1/vault/keys')
      .set('Authorization', auth)
      .send(body as object);
  const putMaster = (auth: string, body: unknown): request.Test =>
    request(t.app)
      .put('/api/v1/vault/keys/master')
      .set('Authorization', auth)
      .send(body as object);
  const putRecovery = (auth: string, body: unknown): request.Test =>
    request(t.app)
      .put('/api/v1/vault/keys/recovery')
      .set('Authorization', auth)
      .send(body as object);

  /** Raw row under the owner's RLS scope (the only way to read recovery columns in tests). */
  async function row(userId: string): Promise<Record<string, unknown> | undefined> {
    return withUserTx(t.pool, userId, async (c) => {
      const { rows } = await c.query<Record<string, unknown>>(
        'SELECT * FROM vault_keys WHERE user_id = $1',
        [userId],
      );
      return rows[0];
    });
  }

  beforeEach(async () => {
    await resetDb();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  it('POST creates the vault → 201 VaultKeysDTO without recovery fields', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const body = vaultKeysBody();
    const res = await post(a.auth, body).expect(201);
    expect(vaultKeysDtoSchema.parse(res.body)).toEqual({
      kdf: body.kdf,
      kdfSalt: body.kdfSalt,
      wrappedDek: body.wrappedDek,
      keyVersion: 1,
      recoveryCreatedAt: NOW.toISOString(),
    });
    expect(res.body).not.toHaveProperty('recoverySalt');
    expect(res.body).not.toHaveProperty('recoveryWrappedDek');
    const stored = await row(a.id);
    expect((stored?.recovery_salt as Buffer).toString('base64')).toBe(body.recoverySalt);
    expect((stored?.recovery_wrapped_dek_ct as Buffer).toString('base64')).toBe(
      body.recoveryWrappedDek.ct,
    );
  });

  it('PBKDF2 params round-trip', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    await post(a.auth, vaultKeysBody(PBKDF2_KDF)).expect(201);
    const res = await get(a.auth).expect(200);
    expect(dto(vaultKeysDtoSchema, res).kdf).toEqual(PBKDF2_KDF);
  });

  it('second POST → 409 VAULT_EXISTS and the first keys are unchanged', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const first = vaultKeysBody();
    await post(a.auth, first).expect(201);
    const res = await post(a.auth, vaultKeysBody()).expect(409);
    expect(errCode(res)).toBe('VAULT_EXISTS');
    expect(dto(vaultKeysDtoSchema, await get(a.auth).expect(200)).wrappedDek).toEqual(
      first.wrappedDek,
    );
  });

  it('concurrent creates → exactly one 201, the other VAULT_EXISTS', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const results = await Promise.all([
      post(a.auth, vaultKeysBody()),
      post(a.auth, vaultKeysBody()),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('GET without a vault → 404 VAULT_NOT_FOUND; after create → 200 same DTO', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const res = await get(a.auth).expect(404);
    expect(errCode(res)).toBe('VAULT_NOT_FOUND');
    const created = await post(a.auth, vaultKeysBody()).expect(201);
    const fetched = await get(a.auth).expect(200);
    expect(fetched.body).toEqual(created.body);
    expect(Object.keys(fetched.body as object).sort()).toEqual(
      ['kdf', 'kdfSalt', 'keyVersion', 'recoveryCreatedAt', 'wrappedDek'].sort(),
    );
  });

  it('/me.hasVault flips to true after create', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const me = (): request.Test => request(t.app).get('/api/v1/me').set('Authorization', a.auth);
    expect(dto(userDtoSchema, await me().expect(200)).hasVault).toBe(false);
    await post(a.auth, vaultKeysBody()).expect(201);
    expect(dto(userDtoSchema, await me().expect(200)).hasVault).toBe(true);
  });

  describe('PUT /vault/keys/master', () => {
    const master = (keyVersion: number) => ({
      kdf: PBKDF2_KDF,
      kdfSalt: b64Random(16),
      wrappedDek: encFieldRandom(48),
      keyVersion,
    });

    it('matching keyVersion → 200, keyVersion + 1, new wrapper and KDF', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const created = await post(a.auth, vaultKeysBody()).expect(201);
      const body = master(1);
      const res = await putMaster(a.auth, body).expect(200);
      expect(res.body).toEqual({
        kdf: PBKDF2_KDF,
        kdfSalt: body.kdfSalt,
        wrappedDek: body.wrappedDek,
        keyVersion: 2,
        recoveryCreatedAt: dto(vaultKeysDtoSchema, created).recoveryCreatedAt,
      });
      // Recovery wrapper untouched by a master change.
      const stored = await row(a.id);
      expect(stored?.recovery_wrapped_dek_ct).toBeInstanceOf(Buffer);
      await putMaster(a.auth, master(2)).expect(200);
    });

    it('stale keyVersion → 409 VERSION_CONFLICT and nothing changes', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      await post(a.auth, vaultKeysBody()).expect(201);
      await putMaster(a.auth, master(1)).expect(200);
      const before = await get(a.auth).expect(200);
      for (const v of [1, 3]) {
        const res = await putMaster(a.auth, master(v)).expect(409);
        expect(errCode(res)).toBe('VERSION_CONFLICT');
      }
      expect((await get(a.auth).expect(200)).body).toEqual(before.body);
    });

    it('concurrent updates with the same keyVersion → one 200, one 409', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      await post(a.auth, vaultKeysBody()).expect(201);
      const results = await Promise.all([
        putMaster(a.auth, master(1)),
        putMaster(a.auth, master(1)),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(dto(vaultKeysDtoSchema, await get(a.auth).expect(200)).keyVersion).toBe(2);
    });

    it('no vault → 404 VAULT_NOT_FOUND', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      expect(errCode(await putMaster(a.auth, master(1)).expect(404))).toBe('VAULT_NOT_FOUND');
    });

    it('rejects a downgraded KDF or recovery fields (400 VALIDATION_ERROR)', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      await post(a.auth, vaultKeysBody()).expect(201);
      await putMaster(a.auth, { ...master(1), kdf: { ...PBKDF2_KDF, iterations: 1 } }).expect(400);
      await putMaster(a.auth, { ...master(1), recoverySalt: b64Random(16) }).expect(400);
      expect(dto(vaultKeysDtoSchema, await get(a.auth).expect(200)).keyVersion).toBe(1);
    });
  });

  describe('PUT /vault/keys/recovery', () => {
    it('replaces the recovery wrapper and sets recovery_created_at; keyVersion unchanged', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      await post(a.auth, vaultKeysBody()).expect(201);
      t.clock.advance(3_600_000);
      const body = { recoverySalt: b64Random(16), recoveryWrappedDek: encFieldRandom(48) };
      const res = await putRecovery(a.auth, body).expect(200);
      expect(dto(vaultKeysDtoSchema, res).recoveryCreatedAt).toBe(
        new Date(NOW.getTime() + 3_600_000).toISOString(),
      );
      expect(dto(vaultKeysDtoSchema, res).keyVersion).toBe(1);
      expect(res.body).not.toHaveProperty('recoverySalt');
      const stored = await row(a.id);
      expect((stored?.recovery_salt as Buffer).toString('base64')).toBe(body.recoverySalt);
      expect((stored?.recovery_wrapped_dek_iv as Buffer).toString('base64')).toBe(
        body.recoveryWrappedDek.iv,
      );
    });

    it('no vault → 404; bad wrapper length → 400', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = { recoverySalt: b64Random(16), recoveryWrappedDek: encFieldRandom(48) };
      await putRecovery(a.auth, body).expect(404);
      await post(a.auth, vaultKeysBody()).expect(201);
      await putRecovery(a.auth, { ...body, recoveryWrappedDek: encFieldRandom(47) }).expect(400);
    });
  });

  it('cross-user: B never sees or changes A’s keys', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const b = await signedInUser(t.pool, 'b@example.com', NOW);
    const aKeys = await post(a.auth, vaultKeysBody()).expect(201);
    await get(b.auth).expect(404);
    await putMaster(b.auth, {
      kdf: PBKDF2_KDF,
      kdfSalt: b64Random(16),
      wrappedDek: encFieldRandom(48),
      keyVersion: 1,
    }).expect(404);
    await putRecovery(b.auth, {
      recoverySalt: b64Random(16),
      recoveryWrappedDek: encFieldRandom(48),
    }).expect(404);
    // B creating its own vault doesn't conflict with A's.
    await post(b.auth, vaultKeysBody()).expect(201);
    expect((await get(a.auth).expect(200)).body).toEqual(aKeys.body);
  });

  it('every route requires auth (401)', async () => {
    await request(t.app).get('/api/v1/vault/keys').expect(401);
    await request(t.app).post('/api/v1/vault/keys').send(vaultKeysBody()).expect(401);
    await request(t.app).put('/api/v1/vault/keys/master').send({}).expect(401);
    await request(t.app).put('/api/v1/vault/keys/recovery').send({}).expect(401);
  });

  it('logs never contain the submitted key material', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const body = vaultKeysBody();
    await post(a.auth, body).expect(201);
    const raw = t.rawLogs();
    expect(raw).not.toContain(body.wrappedDek.ct);
    expect(raw).not.toContain(body.recoveryWrappedDek.ct);
    expect(raw).not.toContain(a.token);
  });
});
