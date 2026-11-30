// Plan step 1.3: Row-Level Security isolation (Schema §4.2, TRD §12.9). Every query here runs
// as the **app role** (securevault_app, NOBYPASSRLS) — the role the running API uses.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool, PoolClient } from '../src/db/pool.js';
import { withUserTx } from '../src/db/tx.js';
import { resetDb, testPool } from './helpers.js';

const FAKE_HASH = `$2b$12$${'a'.repeat(53)}`;

/** Random bytes standing in for ciphertext; only lengths matter to the DB CHECKs. */
const iv = (): Buffer => randomBytes(12);
const ct = (): Buffer => randomBytes(32);

async function createUser(pool: Pool, email: string): Promise<string> {
  // users has no RLS (auth table); the app role may insert.
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, email_verified_at)
     VALUES ($1, $2, now()) RETURNING id`,
    [email, FAKE_HASH],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('user not created');
  return id;
}

async function insertItem(client: PoolClient, ownerId: string): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO vault_items
       (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, ownerId, iv(), ct(), iv(), ct(), iv(), ct()],
  );
  return id;
}

async function insertKeys(client: PoolClient, ownerId: string): Promise<void> {
  await client.query(
    `INSERT INTO vault_keys
       (user_id, kdf_algorithm, kdf_params, kdf_salt, wrapped_dek_iv, wrapped_dek_ct,
        recovery_salt, recovery_wrapped_dek_iv, recovery_wrapped_dek_ct)
     VALUES ($1, 'argon2id', '{"memoryKiB": 65536, "iterations": 3, "parallelism": 1}',
             $2, $3, $4, $5, $6, $7)`,
    [ownerId, randomBytes(16), iv(), randomBytes(48), randomBytes(16), iv(), randomBytes(48)],
  );
}

interface Fixture {
  userA: string;
  userB: string;
  itemsA: string[];
  itemsB: string[];
}

/** Two users, each with vault keys and items, created through RLS-scoped transactions. */
async function seed(pool: Pool): Promise<Fixture> {
  const userA = await createUser(pool, 'alice@example.test');
  const userB = await createUser(pool, 'bob@example.test');
  const itemsA = await withUserTx(pool, userA, async (c) => {
    await insertKeys(c, userA);
    return [await insertItem(c, userA), await insertItem(c, userA)];
  });
  const itemsB = await withUserTx(pool, userB, async (c) => {
    await insertKeys(c, userB);
    return [await insertItem(c, userB), await insertItem(c, userB), await insertItem(c, userB)];
  });
  return { userA, userB, itemsA, itemsB };
}

async function itemIds(client: Pool | PoolClient): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>('SELECT id FROM vault_items ORDER BY id');
  return rows.map((r) => r.id);
}

async function keyOwners(client: Pool | PoolClient): Promise<string[]> {
  const { rows } = await client.query<{ user_id: string }>('SELECT user_id FROM vault_keys');
  return rows.map((r) => r.user_id);
}

describe('RLS isolation as securevault_app (Schema §4.2)', () => {
  const pool = testPool();
  let f: Fixture;

  beforeEach(async () => {
    await resetDb();
    f = await seed(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('runs as the non-bypassing app role', async () => {
    const { rows } = await pool.query<{ role: string; bypass: boolean; superuser: boolean }>(
      `SELECT current_user AS role, rolbypassrls AS bypass, rolsuper AS superuser
         FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({ role: 'securevault_app', bypass: false, superuser: false });
  });

  // 1
  it('SELECT without WHERE returns only the current user’s rows', async () => {
    const sorted = (ids: string[]): string[] => [...ids].sort();
    await withUserTx(pool, f.userA, async (c) => {
      expect(await itemIds(c)).toEqual(sorted(f.itemsA));
      expect(await keyOwners(c)).toEqual([f.userA]);
    });
    await withUserTx(pool, f.userB, async (c) => {
      expect(await itemIds(c)).toEqual(sorted(f.itemsB));
      expect(await keyOwners(c)).toEqual([f.userB]);
    });
  });

  it('SELECT of another user’s item by id returns nothing', async () => {
    const target = f.itemsB[0];
    await withUserTx(pool, f.userA, async (c) => {
      const { rowCount } = await c.query('SELECT 1 FROM vault_items WHERE id = $1', [target]);
      expect(rowCount).toBe(0);
    });
  });

  // 2
  it('UPDATE and DELETE of another user’s rows affect 0 rows', async () => {
    const target = f.itemsB[0];
    await withUserTx(pool, f.userA, async (c) => {
      const upd = await c.query('UPDATE vault_items SET version = version WHERE id = $1', [target]);
      expect(upd.rowCount).toBe(0);
      const del = await c.query('DELETE FROM vault_items WHERE id = $1', [target]);
      expect(del.rowCount).toBe(0);
      // Same for vault_keys, even with no WHERE at all: only A's own row is reachable.
      const updKeys = await c.query(
        'UPDATE vault_keys SET key_version = key_version WHERE user_id = $1',
        [f.userB],
      );
      expect(updKeys.rowCount).toBe(0);
      const delKeys = await c.query('DELETE FROM vault_keys WHERE user_id = $1', [f.userB]);
      expect(delKeys.rowCount).toBe(0);
    });
    // B's data is intact.
    await withUserTx(pool, f.userB, async (c) => {
      expect(await itemIds(c)).toHaveLength(f.itemsB.length);
      expect(await keyOwners(c)).toEqual([f.userB]);
    });
  });

  // 3
  it('INSERT of a row owned by another user fails the WITH CHECK', async () => {
    await expect(withUserTx(pool, f.userA, (c) => insertItem(c, f.userB))).rejects.toThrow(
      /row-level security/,
    );
    await withUserTx(pool, f.userB, async (c) => {
      expect(await itemIds(c)).toHaveLength(f.itemsB.length);
    });
  });

  it('UPDATE cannot move an own row to another user (WITH CHECK)', async () => {
    const own = f.itemsA[0];
    await expect(
      withUserTx(pool, f.userA, (c) =>
        c.query('UPDATE vault_items SET user_id = $1 WHERE id = $2', [f.userB, own]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(withUserTx(pool, f.userA, (c) => insertKeys(c, f.userB))).rejects.toThrow(
      /row-level security/,
    );
  });

  // 4
  it('without app.user_id, vault tables read as empty and writes fail closed', async () => {
    const items = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM vault_items');
    expect(items.rows[0]?.n).toBe(0);
    const keys = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM vault_keys');
    expect(keys.rows[0]?.n).toBe(0);

    const client = await pool.connect();
    try {
      await expect(insertItem(client, f.userA)).rejects.toThrow(/row-level security/);
      const del = await client.query('DELETE FROM vault_items');
      expect(del.rowCount).toBe(0);
    } finally {
      client.release();
    }
  });

  // 5
  it('deleting user A cascades A’s vault rows and leaves B’s', async () => {
    // Plain app-role delete, no app.user_id: FK cascades are not filtered by RLS.
    const del = await pool.query('DELETE FROM users WHERE id = $1', [f.userA]);
    expect(del.rowCount).toBe(1);

    await withUserTx(pool, f.userA, async (c) => {
      expect(await itemIds(c)).toEqual([]);
      expect(await keyOwners(c)).toEqual([]);
    });
    await withUserTx(pool, f.userB, async (c) => {
      expect(await itemIds(c)).toEqual([...f.itemsB].sort());
      expect(await keyOwners(c)).toEqual([f.userB]);
    });
  });
});
