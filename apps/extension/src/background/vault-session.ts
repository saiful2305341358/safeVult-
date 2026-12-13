/**
 * Vault session (TRD §5.3–5.4, §9.1): setup, unlock, lock, idle lock, and the only path to the
 * DEK (`withDek`). SECURITY: TRD §12.2–12.3 — the DEK lives only as Base64 in `storage.session`
 * (TRUSTED_CONTEXTS) and as a non-extractable `CryptoKey` cached in this module; the Master
 * Password, KEK and Recovery Key never leave this file's call frames.
 */
import {
  ALARMS,
  AppError,
  KDF_ARGON2ID,
  KDF_PBKDF2,
  STORAGE_KEYS,
  vaultKeysDtoSchema,
  type EncField,
  type SessionState,
} from '@securevault/shared';
import {
  createRecoveryKey,
  dekAad,
  dekRecoveryAad,
  deriveKek,
  deriveRecoveryKek,
  fromBase64,
  generateDek,
  importDek,
  randomBytes,
  toBase64,
  unwrapDek,
  wrapDek,
  type EncFieldBytes,
  type KdfParams,
} from '@securevault/crypto';
import { browser } from 'wxt/browser';
import type { ApiClient } from './api-client.js';
import { publishSessionState, setLockReason } from './session-state.js';
import { getSettings } from './settings-store.js';
import {
  bumpVaultEpoch,
  readAuth,
  readVaultSession,
  removeKeys,
  vaultEpoch,
  writeAuth,
  writeKey,
  type AuthRecord,
  type VaultSession,
} from './storage.js';

export const WRONG_MASTER_PASSWORD_MESSAGE = 'Incorrect Master Password.';
export const VAULT_LOCKED_MESSAGE = 'Vault locked';
const SIGNED_OUT_MESSAGE = 'Your session ended. Please log in again.';

export const toWire = (f: EncFieldBytes): EncField => ({ iv: toBase64(f.iv), ct: toBase64(f.ct) });
export const fromWire = (f: EncField): EncFieldBytes => ({
  iv: fromBase64(f.iv),
  ct: fromBase64(f.ct),
});

export interface VaultCrypto {
  deriveKek: typeof deriveKek;
}

export interface UnlockedVault {
  key: CryptoKey;
  userId: string;
  /** `vaultEpoch()` when this unlocked view was taken; session writes must still match it. */
  epoch: number;
}

export interface VaultSessionService {
  setup(masterPassword: string): Promise<{ recoveryKey: string }>;
  unlock(masterPassword: string): Promise<SessionState>;
  lock(reason: 'idle' | 'manual'): Promise<SessionState>;
  /**
   * Run `fn` with a temporary copy of the raw DEK bytes (re-wrapping only: recovery regenerate,
   * change Master Password). The copy is zeroed when `fn` settles.
   */
  withRawDek<T>(fn: (dek: Uint8Array, userId: string) => Promise<T>): Promise<T>;
  /** Run `fn` with the DEK key; `VAULT_LOCKED` if locked. Updates `lastActivityAt`. */
  withDek<T>(fn: (vault: UnlockedVault) => Promise<T>): Promise<T>;
  /** Store a raw DEK as the unlocked session (setup, unlock, recovery). Wipes `dek`. */
  openSession(userId: string, dek: Uint8Array): Promise<void>;
  /** Derive a KEK for `kdf`; for `setup`-style choice use `chooseKdf`. */
  deriveKek(password: string, salt: Uint8Array, kdf: KdfParams): Promise<CryptoKey>;
  /** Argon2id unless it throws (e.g. WASM blocked) → PBKDF2 (TRD §9.1). */
  chooseKdf(password: string, salt: Uint8Array): Promise<{ kdf: KdfParams; kek: CryptoKey }>;
  /** Alarm handler: lock if idle longer than the configured timeout. */
  checkIdle(now?: number): Promise<void>;
  requireAuth(): Promise<AuthRecord>;
}

export function createVaultSession(
  api: ApiClient,
  crypto: VaultCrypto = { deriveKek },
): VaultSessionService {
  // Cache only (TRD §5.4): rebuilt lazily from `sv.vault.v1` after a service-worker restart.
  let cached: { userId: string; dekB64: string; key: CryptoKey } | null = null;

  async function requireAuth(): Promise<AuthRecord> {
    const auth = await readAuth();
    if (auth === null) throw new AppError('UNAUTHORIZED', SIGNED_OUT_MESSAGE);
    return auth;
  }

  async function openSession(userId: string, dek: Uint8Array): Promise<void> {
    bumpVaultEpoch(); // in-flight work of an earlier session must not write over this one
    const now = Date.now();
    const session: VaultSession = {
      userId,
      dekB64: toBase64(dek),
      unlockedAt: now,
      lastActivityAt: now,
    };
    cached = { userId, dekB64: session.dekB64, key: await importDek(dek) };
    dek.fill(0); // TRD §9.4
    // SECURITY: TRD §12.3 — DEK only in storage.session.
    await writeKey('session', STORAGE_KEYS.session.vault, session);
    await removeKeys('session', [STORAGE_KEYS.session.vaultCache]);
    await setLockReason(null);
  }

  async function chooseKdf(
    password: string,
    salt: Uint8Array,
  ): Promise<{ kdf: KdfParams; kek: CryptoKey }> {
    try {
      return { kdf: KDF_ARGON2ID, kek: await crypto.deriveKek(password, salt, KDF_ARGON2ID) };
    } catch {
      // Only a throwing Argon2id selects the fallback; its params are stored and honoured.
      return { kdf: KDF_PBKDF2, kek: await crypto.deriveKek(password, salt, KDF_PBKDF2) };
    }
  }

  async function lock(reason: 'idle' | 'manual'): Promise<SessionState> {
    bumpVaultEpoch(); // SECURITY: before the removal is issued — see storage.ts
    cached = null;
    await removeKeys('session', [
      STORAGE_KEYS.session.vault,
      STORAGE_KEYS.session.vaultCache,
      STORAGE_KEYS.session.capture,
    ]);
    await setLockReason(reason);
    return publishSessionState();
  }

  return {
    requireAuth,
    openSession,
    chooseKdf,
    lock,
    deriveKek: (password, salt, kdf) => crypto.deriveKek(password, salt, kdf),

    async setup(masterPassword) {
      const auth = await requireAuth();
      if (auth.hasVault)
        throw new AppError('VAULT_EXISTS', 'A vault already exists for this account.');
      const dek = generateDek();
      const kdfSalt = randomBytes(16);
      const recoverySalt = randomBytes(16);
      const recovery = createRecoveryKey();
      try {
        const { kdf, kek } = await chooseKdf(masterPassword, kdfSalt);
        const recoveryKek = await deriveRecoveryKek(recovery.secret, recoverySalt);
        const body = {
          kdf,
          kdfSalt: toBase64(kdfSalt),
          wrappedDek: toWire(await wrapDek(dek, kek, dekAad(auth.userId))),
          recoverySalt: toBase64(recoverySalt),
          recoveryWrappedDek: toWire(await wrapDek(dek, recoveryKek, dekRecoveryAad(auth.userId))),
        };
        try {
          await api.request('POST', '/vault/keys', { body, schema: vaultKeysDtoSchema });
        } catch (err) {
          if (err instanceof AppError && err.code === 'VAULT_EXISTS') {
            await writeAuth({ ...auth, hasVault: true });
            await publishSessionState();
          }
          throw err;
        }
        await writeAuth({ ...auth, hasVault: true });
        await openSession(auth.userId, dek);
        await publishSessionState();
        return { recoveryKey: recovery.display };
      } finally {
        dek.fill(0);
        recovery.secret.fill(0);
      }
    },

    async unlock(masterPassword) {
      const auth = await requireAuth();
      let keys;
      try {
        keys = await api.request('GET', '/vault/keys', { schema: vaultKeysDtoSchema });
      } catch (err) {
        if (err instanceof AppError && err.code === 'VAULT_NOT_FOUND') {
          await writeAuth({ ...auth, hasVault: false });
          await publishSessionState();
        }
        throw err;
      }
      const kek = await crypto.deriveKek(masterPassword, fromBase64(keys.kdfSalt), keys.kdf);
      let dek: Uint8Array;
      try {
        dek = await unwrapDek(fromWire(keys.wrappedDek), kek, dekAad(auth.userId));
      } catch {
        // AES-GCM tag failure = wrong Master Password (no separate verifier, TRD §9.1).
        throw new AppError('WRONG_MASTER_PASSWORD', WRONG_MASTER_PASSWORD_MESSAGE);
      }
      await openSession(auth.userId, dek);
      return publishSessionState();
    },

    async withDek(fn) {
      const epoch = vaultEpoch();
      const auth = await readAuth();
      const session = await readVaultSession();
      if (auth === null || session === null || session.userId !== auth.userId) {
        cached = null;
        throw new AppError('VAULT_LOCKED', VAULT_LOCKED_MESSAGE);
      }
      if (cached?.userId !== session.userId || cached.dekB64 !== session.dekB64) {
        const raw = fromBase64(session.dekB64);
        cached = { userId: session.userId, dekB64: session.dekB64, key: await importDek(raw) };
        raw.fill(0);
      }
      const { key } = cached;
      const lockedMeanwhile = (): boolean => {
        if (epoch === vaultEpoch()) return false;
        cached = null;
        return true;
      };
      // SECURITY: TRD §12.3 — locked / signed out since we read the session: writing it back would
      // put the DEK into storage again and silently undo the lock.
      if (lockedMeanwhile()) throw new AppError('VAULT_LOCKED', VAULT_LOCKED_MESSAGE);
      await writeKey('session', STORAGE_KEYS.session.vault, {
        ...session,
        lastActivityAt: Date.now(),
      });
      // A lock during that write came after it (removal wins); don't start work on a locked vault.
      if (lockedMeanwhile()) throw new AppError('VAULT_LOCKED', VAULT_LOCKED_MESSAGE);
      return fn({ key, userId: session.userId, epoch });
    },

    async withRawDek(fn) {
      const auth = await readAuth();
      const session = await readVaultSession();
      if (auth === null || session === null || session.userId !== auth.userId) {
        throw new AppError('VAULT_LOCKED', VAULT_LOCKED_MESSAGE);
      }
      const dek = fromBase64(session.dekB64);
      try {
        return await fn(dek, session.userId);
      } finally {
        dek.fill(0); // TRD §9.4
      }
    },

    async checkIdle(now = Date.now()) {
      const session = await readVaultSession();
      if (session === null) return;
      const { idleTimeoutMinutes } = await getSettings();
      if (idleTimeoutMinutes === 0) return; // only when the browser closes
      if (now - session.lastActivityAt > idleTimeoutMinutes * 60_000) await lock('idle');
    },
  };
}

/** Alarms (TRD §5.4). `create` replaces a same-name alarm, so calling on every start is safe. */
export async function ensureVaultAlarms(): Promise<void> {
  await browser.alarms.create(ALARMS.idleCheck, { periodInMinutes: 1 });
}
