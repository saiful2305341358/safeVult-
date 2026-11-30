/**
 * Stateful single-user stand-in for the vault endpoints (TRD §8.2), validating request bodies with
 * the same shared zod schemas as the real API. Stores only what the real server would: ciphertext.
 */
import {
  createItemBodySchema,
  createVaultKeysBodySchema,
  recoveryCompleteBodySchema,
  recoveryVerifyBodySchema,
  updateItemBodySchema,
  updateMasterKeysBodySchema,
  updateRecoveryKeysBodySchema,
  type EncField,
  type KdfParamsDTO,
  type VaultItemDTO,
} from '@securevault/shared';
import { apiError, type FakeApi, type FakeReply } from './fake-api.js';

interface KeysRow {
  kdf: KdfParamsDTO;
  kdfSalt: string;
  wrappedDek: EncField;
  recoverySalt: string;
  recoveryWrappedDek: EncField;
  keyVersion: number;
  recoveryCreatedAt: string;
}

export interface FakeVaultServer {
  keys: KeysRow | null;
  items: Map<string, VaultItemDTO>;
  /** The last recovery code "emailed"; tests type it like a user reading Mailpit. */
  recoveryCode: string | null;
  grants: Set<string>;
}

const ISO = (): string => new Date().toISOString();
const invalid = (): FakeReply => apiError(400, 'VALIDATION_ERROR', 'Some fields are invalid.');
const keysDto = (k: KeysRow) => ({
  kdf: k.kdf,
  kdfSalt: k.kdfSalt,
  wrappedDek: k.wrappedDek,
  keyVersion: k.keyVersion,
  recoveryCreatedAt: k.recoveryCreatedAt,
});

export function installVaultServer(api: FakeApi): FakeVaultServer {
  const s: FakeVaultServer = {
    keys: null,
    items: new Map(),
    recoveryCode: null,
    grants: new Set(),
  };
  let grantSeq = 0;

  api.on('GET /vault/keys', () =>
    s.keys === null ? apiError(404, 'VAULT_NOT_FOUND') : { status: 200, body: keysDto(s.keys) },
  );
  api.on('POST /vault/keys', (req) => {
    const b = createVaultKeysBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    if (s.keys !== null)
      return apiError(409, 'VAULT_EXISTS', 'A vault already exists for this account.');
    s.keys = { ...b.data, keyVersion: 1, recoveryCreatedAt: ISO() };
    return { status: 201, body: keysDto(s.keys) };
  });
  api.on('PUT /vault/keys/master', (req) => {
    const b = updateMasterKeysBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    if (s.keys === null) return apiError(404, 'VAULT_NOT_FOUND');
    if (s.keys.keyVersion !== b.data.keyVersion) return apiError(409, 'VERSION_CONFLICT');
    s.keys = {
      ...s.keys,
      kdf: b.data.kdf,
      kdfSalt: b.data.kdfSalt,
      wrappedDek: b.data.wrappedDek,
      keyVersion: s.keys.keyVersion + 1,
    };
    return { status: 200, body: keysDto(s.keys) };
  });
  api.on('PUT /vault/keys/recovery', (req) => {
    const b = updateRecoveryKeysBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    if (s.keys === null) return apiError(404, 'VAULT_NOT_FOUND');
    s.keys = { ...s.keys, ...b.data, recoveryCreatedAt: ISO() };
    return { status: 200, body: keysDto(s.keys) };
  });
  api.on('POST /vault/recovery/request', () => {
    if (s.keys === null) return apiError(404, 'VAULT_NOT_FOUND');
    s.recoveryCode = String(100000 + Math.floor(Math.random() * 899999));
    return { status: 202, body: {} };
  });
  api.on('POST /vault/recovery/verify', (req) => {
    const b = recoveryVerifyBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    if (s.keys === null) return apiError(404, 'VAULT_NOT_FOUND');
    if (s.recoveryCode === null)
      return apiError(400, 'CODE_EXPIRED', 'This code has expired. Request a new one.');
    if (b.data.code !== s.recoveryCode) {
      return apiError(400, 'CODE_INVALID', "That code isn't right.", { attemptsLeft: 4 });
    }
    s.recoveryCode = null;
    const grant = `G${String(++grantSeq).padStart(42, '0')}`;
    s.grants.add(grant);
    return {
      status: 200,
      body: {
        grant,
        recoverySalt: s.keys.recoverySalt,
        recoveryWrappedDek: s.keys.recoveryWrappedDek,
      },
    };
  });
  api.on('POST /vault/recovery/complete', (req) => {
    const b = recoveryCompleteBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    if (!s.grants.delete(b.data.grant) || s.keys === null) {
      return apiError(410, 'RECOVERY_GRANT_EXPIRED', 'This recovery session expired. Start again.');
    }
    s.keys = {
      ...s.keys,
      kdf: b.data.kdf,
      kdfSalt: b.data.kdfSalt,
      wrappedDek: b.data.wrappedDek,
      keyVersion: s.keys.keyVersion + 1,
    };
    return { status: 200, body: keysDto(s.keys) };
  });

  api.on('GET /vault/items', () => ({
    status: 200,
    body: { items: [...s.items.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) },
  }));
  api.on('POST /vault/items', (req) => {
    const b = createItemBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    if (s.items.has(b.data.id)) return apiError(409, 'CONFLICT');
    const now = ISO();
    const item: VaultItemDTO = { ...b.data, version: 1, createdAt: now, updatedAt: now };
    s.items.set(item.id, item);
    return { status: 201, body: item };
  });
  api.on('PUT /vault/items/:id', (req) => {
    const id = req.path.split('/').at(-1) ?? '';
    const b = updateItemBodySchema.safeParse(req.body);
    if (!b.success) return invalid();
    const cur = s.items.get(id);
    if (cur === undefined) return apiError(404, 'ITEM_NOT_FOUND', 'This login no longer exists.');
    if (cur.version !== b.data.version)
      return apiError(409, 'VERSION_CONFLICT', 'This login was changed elsewhere.');
    const next: VaultItemDTO = {
      ...cur,
      url: b.data.url,
      username: b.data.username,
      password: b.data.password,
      version: cur.version + 1,
      updatedAt: new Date(Date.parse(cur.updatedAt) + 1).toISOString(),
    };
    s.items.set(id, next);
    return { status: 200, body: next };
  });
  api.on('DELETE /vault/items/:id', (req) => {
    const id = req.path.split('/').at(-1) ?? '';
    if (!s.items.delete(id)) return apiError(404, 'ITEM_NOT_FOUND', 'This login no longer exists.');
    return { status: 204 };
  });
  return s;
}
