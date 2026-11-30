/**
 * vault_keys queries (Schema §5.4–5.5). Every function takes a client from `withUserTx` — RLS
 * scopes each statement to the caller (TRD §12.9). Parameterized SQL only (TRD §12.10).
 */
import type { EncField, KdfParamsDTO, VaultKeysDTO } from '@securevault/shared';
import type { PoolClient } from '../../db/pool.js';

interface KeysRow {
  kdf_algorithm: string;
  kdf_params: Record<string, unknown>;
  kdf_salt: Buffer;
  wrapped_dek_iv: Buffer;
  wrapped_dek_ct: Buffer;
  key_version: number;
  recovery_created_at: Date;
}

const KEYS_COLUMNS =
  'kdf_algorithm, kdf_params, kdf_salt, wrapped_dek_iv, wrapped_dek_ct, key_version, recovery_created_at';

export const b64 = (buf: Buffer): string => buf.toString('base64');
export const bytes = (text: string): Buffer => Buffer.from(text, 'base64');
export const encField = (iv: Buffer, ct: Buffer): EncField => ({ iv: b64(iv), ct: b64(ct) });

/** `kdf` DTO ↔ `kdf_algorithm` + `kdf_params` (Schema §3.1). The DB CHECK pins the values. */
export function kdfToColumns(kdf: KdfParamsDTO): { algorithm: string; params: string } {
  const params =
    kdf.algorithm === 'argon2id'
      ? { memoryKiB: kdf.memoryKiB, iterations: kdf.iterations, parallelism: kdf.parallelism }
      : { iterations: kdf.iterations };
  return { algorithm: kdf.algorithm, params: JSON.stringify(params) };
}

function kdfFromRow(row: KeysRow): KdfParamsDTO {
  const p = row.kdf_params;
  if (row.kdf_algorithm === 'argon2id') {
    return {
      algorithm: 'argon2id',
      memoryKiB: p.memoryKiB as 65536,
      iterations: p.iterations as 3,
      parallelism: p.parallelism as 1,
    };
  }
  return { algorithm: 'pbkdf2-sha256', iterations: p.iterations as 600000 };
}

/** Never includes recovery fields (TRD §8.1; Schema §3.1). */
function toDto(row: KeysRow): VaultKeysDTO {
  return {
    kdf: kdfFromRow(row),
    kdfSalt: b64(row.kdf_salt),
    wrappedDek: encField(row.wrapped_dek_iv, row.wrapped_dek_ct),
    keyVersion: row.key_version,
    recoveryCreatedAt: row.recovery_created_at.toISOString(),
  };
}

export async function selectKeys(client: PoolClient, userId: string): Promise<VaultKeysDTO | null> {
  const { rows } = await client.query<KeysRow>(
    `SELECT ${KEYS_COLUMNS} FROM vault_keys WHERE user_id = $1`,
    [userId],
  );
  const row = rows[0];
  return row === undefined ? null : toDto(row);
}

export interface NewKeys {
  kdf: KdfParamsDTO;
  kdfSalt: string;
  wrappedDek: EncField;
  recoverySalt: string;
  recoveryWrappedDek: EncField;
}

/** Returns null when a row already exists (PK conflict → VAULT_EXISTS). */
export async function insertKeys(
  client: PoolClient,
  userId: string,
  keys: NewKeys,
  now: Date,
): Promise<VaultKeysDTO | null> {
  const kdf = kdfToColumns(keys.kdf);
  const { rows } = await client.query<KeysRow>(
    `INSERT INTO vault_keys
       (user_id, kdf_algorithm, kdf_params, kdf_salt, wrapped_dek_iv, wrapped_dek_ct,
        recovery_salt, recovery_wrapped_dek_iv, recovery_wrapped_dek_ct,
        recovery_created_at, created_at, updated_at)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $10, $10)
     ON CONFLICT (user_id) DO NOTHING
     RETURNING ${KEYS_COLUMNS}`,
    [
      userId,
      kdf.algorithm,
      kdf.params,
      bytes(keys.kdfSalt),
      bytes(keys.wrappedDek.iv),
      bytes(keys.wrappedDek.ct),
      bytes(keys.recoverySalt),
      bytes(keys.recoveryWrappedDek.iv),
      bytes(keys.recoveryWrappedDek.ct),
      now,
    ],
  );
  const row = rows[0];
  return row === undefined ? null : toDto(row);
}

export interface MasterKeys {
  kdf: KdfParamsDTO;
  kdfSalt: string;
  wrappedDek: EncField;
}

/**
 * Replace the master wrapper and bump key_version. With `expectedVersion` set, only if it still
 * matches (optimistic concurrency); null → 0 rows matched.
 */
export async function updateMasterKeys(
  client: PoolClient,
  userId: string,
  keys: MasterKeys,
  expectedVersion: number | null,
): Promise<VaultKeysDTO | null> {
  const kdf = kdfToColumns(keys.kdf);
  const { rows } = await client.query<KeysRow>(
    `UPDATE vault_keys
        SET kdf_algorithm = $2, kdf_params = $3::jsonb, kdf_salt = $4,
            wrapped_dek_iv = $5, wrapped_dek_ct = $6, key_version = key_version + 1
      WHERE user_id = $1 AND ($7::integer IS NULL OR key_version = $7)
      RETURNING ${KEYS_COLUMNS}`,
    [
      userId,
      kdf.algorithm,
      kdf.params,
      bytes(keys.kdfSalt),
      bytes(keys.wrappedDek.iv),
      bytes(keys.wrappedDek.ct),
      expectedVersion,
    ],
  );
  const row = rows[0];
  return row === undefined ? null : toDto(row);
}

export async function updateRecoveryKeys(
  client: PoolClient,
  userId: string,
  keys: { recoverySalt: string; recoveryWrappedDek: EncField },
  now: Date,
): Promise<VaultKeysDTO | null> {
  const { rows } = await client.query<KeysRow>(
    `UPDATE vault_keys
        SET recovery_salt = $2, recovery_wrapped_dek_iv = $3, recovery_wrapped_dek_ct = $4,
            recovery_created_at = $5
      WHERE user_id = $1
      RETURNING ${KEYS_COLUMNS}`,
    [
      userId,
      bytes(keys.recoverySalt),
      bytes(keys.recoveryWrappedDek.iv),
      bytes(keys.recoveryWrappedDek.ct),
      now,
    ],
  );
  const row = rows[0];
  return row === undefined ? null : toDto(row);
}

/** The recovery wrapper — returned only by POST /vault/recovery/verify (Schema §3.1). */
export async function selectRecoveryWrapper(
  client: PoolClient,
  userId: string,
): Promise<{ recoverySalt: string; recoveryWrappedDek: EncField } | null> {
  const { rows } = await client.query<{
    recovery_salt: Buffer;
    recovery_wrapped_dek_iv: Buffer;
    recovery_wrapped_dek_ct: Buffer;
  }>(
    `SELECT recovery_salt, recovery_wrapped_dek_iv, recovery_wrapped_dek_ct
       FROM vault_keys WHERE user_id = $1`,
    [userId],
  );
  const row = rows[0];
  return row === undefined
    ? null
    : {
        recoverySalt: b64(row.recovery_salt),
        recoveryWrappedDek: encField(row.recovery_wrapped_dek_iv, row.recovery_wrapped_dek_ct),
      };
}

export async function keysExist(client: PoolClient, userId: string): Promise<boolean> {
  const { rows } = await client.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM vault_keys WHERE user_id = $1) AS exists',
    [userId],
  );
  return rows[0]?.exists === true;
}
