// Plan step 2.9: GET/POST /vault/items, PUT/DELETE /vault/items/:id (Schema §5.6).
import { randomUUID } from 'node:crypto';
import { vaultItemDtoSchema, vaultItemsResponseSchema } from '@securevault/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withUserTx } from '../src/db/tx.js';
import { lockUserItems } from '../src/modules/vault-items/repo.js';
import { createVaultItemsRouter } from '../src/modules/vault-items/routes.js';
import { createTestApp, dto, encFieldRandom, errCode, resetDb, signedInUser } from './helpers.js';

const NOW = new Date('2026-10-01T10:00:00.000Z');

const fields = () => ({
  url: encFieldRandom(60),
  username: encFieldRandom(30),
  password: encFieldRandom(40),
});
const newItem = () => ({ id: randomUUID(), ...fields() });

describe('vault items endpoints', () => {
  const t = createTestApp({ now: NOW, routers: (deps) => [createVaultItemsRouter(deps)] });

  const list = (auth: string) =>
    request(t.app).get('/api/v1/vault/items').set('Authorization', auth);
  const create = (auth: string, body: unknown) =>
    request(t.app)
      .post('/api/v1/vault/items')
      .set('Authorization', auth)
      .send(body as object);
  const update = (auth: string, id: string, body: unknown) =>
    request(t.app)
      .put(`/api/v1/vault/items/${id}`)
      .set('Authorization', auth)
      .send(body as object);
  const remove = (auth: string, id: string) =>
    request(t.app).delete(`/api/v1/vault/items/${id}`).set('Authorization', auth);
  const items = async (auth: string) =>
    dto(vaultItemsResponseSchema, await list(auth).expect(200)).items;

  beforeEach(async () => {
    await resetDb();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('happy paths', () => {
    it('empty list → {items: []}', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      expect((await list(a.auth).expect(200)).body).toEqual({ items: [] });
    });

    it('create → 201 DTO with version 1 and the exact ciphertext; then listed', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = newItem();
      const created = dto(vaultItemDtoSchema, await create(a.auth, body).expect(201));
      expect(created).toMatchObject({ ...body, version: 1 });
      expect(created.createdAt).toBe(created.updatedAt);
      expect(await items(a.auth)).toEqual([created]);
    });

    it('update with current version → 200, version + 1, new ciphertext', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      const next = fields();
      const res = dto(
        vaultItemDtoSchema,
        await update(a.auth, body.id, { ...next, version: 1 }).expect(200),
      );
      expect(res).toMatchObject({ id: body.id, ...next, version: 2 });
      await update(a.auth, body.id, { ...fields(), version: 2 }).expect(200);
      expect((await items(a.auth))[0]?.version).toBe(3);
    });

    it('delete → 204, then gone', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      await remove(a.auth, body.id).expect(204);
      expect(await items(a.auth)).toEqual([]);
    });

    it('list is ordered by updated_at DESC', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const first = newItem();
      const second = newItem();
      await create(a.auth, first).expect(201);
      await create(a.auth, second).expect(201);
      await update(a.auth, first.id, { ...fields(), version: 1 }).expect(200);
      expect((await items(a.auth)).map((i) => i.id)).toEqual([first.id, second.id]);
    });
  });

  describe('errors', () => {
    it('update with a stale version → 409 VERSION_CONFLICT, row unchanged', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      await update(a.auth, body.id, { ...fields(), version: 1 }).expect(200);
      const before = await items(a.auth);
      for (const version of [1, 3]) {
        const res = await update(a.auth, body.id, { ...fields(), version }).expect(409);
        expect(res.body).toEqual({
          error: { code: 'VERSION_CONFLICT', message: 'This login was changed elsewhere.' },
        });
      }
      expect(await items(a.auth)).toEqual(before);
    });

    it('concurrent updates with the same version → one 200, one VERSION_CONFLICT', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      const results = await Promise.all([
        update(a.auth, body.id, { ...fields(), version: 1 }),
        update(a.auth, body.id, { ...fields(), version: 1 }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('unknown id → 404 ITEM_NOT_FOUND on update and delete', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const id = randomUUID();
      expect(errCode(await update(a.auth, id, { ...fields(), version: 1 }).expect(404))).toBe(
        'ITEM_NOT_FOUND',
      );
      expect(errCode(await remove(a.auth, id).expect(404))).toBe('ITEM_NOT_FOUND');
    });

    it('duplicate id → 409 CONFLICT, original kept', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      expect(errCode(await create(a.auth, { ...body, ...fields() }).expect(409))).toBe('CONFLICT');
      expect((await items(a.auth))[0]?.password).toEqual(body.password);
    });

    it('malformed id param or body → 400 VALIDATION_ERROR', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      expect(errCode(await remove(a.auth, 'not-a-uuid').expect(400))).toBe('VALIDATION_ERROR');
      await update(a.auth, 'nope', { ...fields(), version: 1 }).expect(400);
      await create(a.auth, { ...newItem(), password: 'plaintext' }).expect(400);
      await create(a.auth, { ...newItem(), url: encFieldRandom(8209) }).expect(400);
      await create(a.auth, { ...newItem(), extra: 1 }).expect(400);
    });

    it('5,001st item → 409 ITEM_LIMIT_REACHED (5,000 seeded inside withUserTx as the user)', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      // The owner role cannot see or insert vault rows (FORCE RLS scoped to securevault_app),
      // so the seed runs as the user, under RLS, in one INSERT … SELECT.
      await withUserTx(t.pool, a.id, async (c) => {
        await c.query(
          `INSERT INTO vault_items
             (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
           SELECT gen_random_uuid(), $1, $2, $3, $2, $3, $2, $3 FROM generate_series(1, 4999)`,
          [a.id, Buffer.alloc(12), Buffer.alloc(16)],
        );
      });
      await create(a.auth, newItem()).expect(201); // the 5,000th
      const res = await create(a.auth, newItem()).expect(409);
      expect(res.body).toMatchObject({
        error: { code: 'ITEM_LIMIT_REACHED', details: { limit: 5000 } },
      });
      expect(await items(a.auth)).toHaveLength(5000);
      // Another user is unaffected by A's count.
      const b = await signedInUser(t.pool, 'b@example.com', NOW);
      await create(b.auth, newItem()).expect(201);
      // Deleting one frees a slot.
      const one = (await items(a.auth))[0];
      if (one === undefined) throw new Error('no item');
      await remove(a.auth, one.id).expect(204);
      await create(a.auth, newItem()).expect(201);
    }, 60_000);

    it('10 concurrent creates at 4,999 items → only one succeeds', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      await withUserTx(t.pool, a.id, async (c) => {
        await c.query(
          `INSERT INTO vault_items
             (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
           SELECT gen_random_uuid(), $1, $2, $3, $2, $3, $2, $3 FROM generate_series(1, 4999)`,
          [a.id, Buffer.alloc(12), Buffer.alloc(16)],
        );
      });
      const results = await Promise.all(
        Array.from({ length: 10 }, () => create(a.auth, newItem())),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(9);
      expect(await items(a.auth)).toHaveLength(5000);
    }, 60_000);
    it('a create waits for an in-flight create holding the per-user lock (deterministic race)', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      await withUserTx(t.pool, a.id, async (c) => {
        await c.query(
          `INSERT INTO vault_items
             (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
           SELECT gen_random_uuid(), $1, $2, $3, $2, $3, $2, $3 FROM generate_series(1, 4999)`,
          [a.id, Buffer.alloc(12), Buffer.alloc(16)],
        );
      });
      let release: () => void = () => undefined;
      const held = new Promise<void>((r) => {
        release = r;
      });
      let locked: () => void = () => undefined;
      const lockTaken = new Promise<void>((r) => {
        locked = r;
      });
      // Transaction 1 takes the lock and inserts the 5,000th row, but has not committed yet.
      const tx1 = withUserTx(t.pool, a.id, async (c) => {
        await lockUserItems(c, a.id);
        await c.query(
          `INSERT INTO vault_items
             (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
           VALUES (gen_random_uuid(), $1, $2, $3, $2, $3, $2, $3)`,
          [a.id, Buffer.alloc(12), Buffer.alloc(16)],
        );
        locked();
        await held;
      });
      await lockTaken;
      try {
        let settled = false;
        const second = create(a.auth, newItem()).then((r) => {
          settled = true;
          return r;
        });
        await new Promise((r) => setTimeout(r, 300));
        // Without the lock it would count 4,999 (row 5,000 is uncommitted) and insert a 5,001st.
        expect(settled).toBe(false);
        release();
        await tx1;
        expect(errCode(await second)).toBe('ITEM_LIMIT_REACHED');
        expect(await items(a.auth)).toHaveLength(5000);
      } finally {
        release(); // never leave the transaction open if an assertion fails
        await tx1;
      }
    }, 60_000);
  });

  describe('cross-user isolation (through the API)', () => {
    it("B cannot see, update, or delete A's items", async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const b = await signedInUser(t.pool, 'b@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      expect(await items(b.auth)).toEqual([]);
      expect(errCode(await update(b.auth, body.id, { ...fields(), version: 1 }).expect(404))).toBe(
        'ITEM_NOT_FOUND',
      );
      expect(errCode(await remove(b.auth, body.id).expect(404))).toBe('ITEM_NOT_FOUND');
      const aItems = await items(a.auth);
      expect(aItems).toHaveLength(1);
      expect(aItems[0]).toMatchObject({ ...body, version: 1 });
    });

    it("B reusing A's item id gets CONFLICT and cannot take it over", async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      const b = await signedInUser(t.pool, 'b@example.com', NOW);
      const body = newItem();
      await create(a.auth, body).expect(201);
      await create(b.auth, { ...body, ...fields() }).expect(409);
      expect(await items(b.auth)).toEqual([]);
      expect((await items(a.auth))[0]?.url).toEqual(body.url);
    });
  });

  it('every route requires auth', async () => {
    const id = randomUUID();
    await request(t.app).get('/api/v1/vault/items').expect(401);
    await request(t.app).post('/api/v1/vault/items').send(newItem()).expect(401);
    await request(t.app).put(`/api/v1/vault/items/${id}`).send({}).expect(401);
    await request(t.app).delete(`/api/v1/vault/items/${id}`).expect(401);
  });

  it('logs contain no ciphertext', async () => {
    const a = await signedInUser(t.pool, 'a@example.com', NOW);
    const body = newItem();
    await create(a.auth, body).expect(201);
    await list(a.auth).expect(200);
    expect(t.rawLogs()).not.toContain(body.password.ct);
  });
});
