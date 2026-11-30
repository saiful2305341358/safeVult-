/**
 * vault_items queries (Schema §5.6). Callers pass a client from `withUserTx`; every statement also
 * filters by user_id so a missing RLS scope can never widen a query (TRD §12.9–12.10).
 */
import type { CreateItemBody, UpdateItemBody, VaultItemDTO } from '@securevault/shared';
import type { PoolClient } from '../../db/pool.js';
import { bytes, encField } from '../vault-keys/repo.js';

interface ItemRow {
  id: string;
  url_iv: Buffer;
  url_ct: Buffer;
  username_iv: Buffer;
  username_ct: Buffer;
  password_iv: Buffer;
  password_ct: Buffer;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const ITEM_COLUMNS =
  'id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct, version, created_at, updated_at';

function toDto(row: ItemRow): VaultItemDTO {
  return {
    id: row.id,
    url: encField(row.url_iv, row.url_ct),
    username: encField(row.username_iv, row.username_ct),
    password: encField(row.password_iv, row.password_ct),
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function listItems(client: PoolClient, userId: string): Promise<VaultItemDTO[]> {
  const { rows } = await client.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM vault_items WHERE user_id = $1 ORDER BY updated_at DESC, id`,
    [userId],
  );
  return rows.map(toDto);
}

/**
 * Serialize item creation per user for the rest of the transaction, so two concurrent inserts at
 * 4,999 items can't both pass the limit check.
 */
export async function lockUserItems(client: PoolClient, userId: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('vault_items:' || $1, 0))", [
    userId,
  ]);
}

export async function countItems(client: PoolClient, userId: string): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    'SELECT count(*)::integer AS n FROM vault_items WHERE user_id = $1',
    [userId],
  );
  return rows[0]?.n ?? 0;
}

/** Returns null when the id already exists (PK conflict → CONFLICT). */
export async function insertItem(
  client: PoolClient,
  userId: string,
  body: CreateItemBody,
): Promise<VaultItemDTO | null> {
  const { rows } = await client.query<ItemRow>(
    `INSERT INTO vault_items
       (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${ITEM_COLUMNS}`,
    [
      body.id,
      userId,
      bytes(body.url.iv),
      bytes(body.url.ct),
      bytes(body.username.iv),
      bytes(body.username.ct),
      bytes(body.password.iv),
      bytes(body.password.ct),
    ],
  );
  const row = rows[0];
  return row === undefined ? null : toDto(row);
}

/** Optimistic update; null when no row matched id + user + version. */
export async function updateItem(
  client: PoolClient,
  userId: string,
  id: string,
  body: UpdateItemBody,
): Promise<VaultItemDTO | null> {
  const { rows } = await client.query<ItemRow>(
    `UPDATE vault_items
        SET url_iv = $4, url_ct = $5, username_iv = $6, username_ct = $7,
            password_iv = $8, password_ct = $9, version = version + 1
      WHERE id = $1 AND user_id = $2 AND version = $3
      RETURNING ${ITEM_COLUMNS}`,
    [
      id,
      userId,
      body.version,
      bytes(body.url.iv),
      bytes(body.url.ct),
      bytes(body.username.iv),
      bytes(body.username.ct),
      bytes(body.password.iv),
      bytes(body.password.ct),
    ],
  );
  const row = rows[0];
  return row === undefined ? null : toDto(row);
}

export async function itemExists(client: PoolClient, userId: string, id: string): Promise<boolean> {
  const { rows } = await client.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM vault_items WHERE id = $1 AND user_id = $2) AS exists',
    [id, userId],
  );
  return rows[0]?.exists === true;
}

export async function deleteItem(client: PoolClient, userId: string, id: string): Promise<boolean> {
  const { rowCount } = await client.query(
    'DELETE FROM vault_items WHERE id = $1 AND user_id = $2',
    [id, userId],
  );
  return rowCount === 1;
}
