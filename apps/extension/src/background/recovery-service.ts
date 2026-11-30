/**
 * Vault recovery and key changes (AppFlow D10, D17, D18; Schema §5.5). SECURITY: TRD §12.2 —
 * the Recovery Key and Master Passwords are used only inside these handlers and never sent.
 */
import {
  AppError,
  STORAGE_KEYS,
  recoveryVerifyResponseSchema,
  vaultKeysDtoSchema,
  type SessionState,
} from '@securevault/shared';
import {
  createRecoveryKey,
  dekAad,
  dekRecoveryAad,
  deriveRecoveryKek,
  fromBase64,
  parseRecoveryKey,
  randomBytes,
  toBase64,
  unwrapDek,
  wrapDek,
} from '@securevault/crypto';
import { browser } from 'wxt/browser';
import type { ApiClient } from './api-client.js';
import { publishSessionState } from './session-state.js';
import type { VaultService } from './vault-service.js';
import {
  WRONG_MASTER_PASSWORD_MESSAGE,
  fromWire,
  toWire,
  type VaultSessionService,
} from './vault-session.js';

export const WRONG_RECOVERY_KEY_MESSAGE = "This Recovery Key doesn't match your vault.";

export interface RecoveryService {
  start(): Promise<void>;
  complete(input: {
    code: string;
    recoveryKey: string;
    newMasterPassword: string;
  }): Promise<SessionState>;
  regenerate(): Promise<{ recoveryKey: string }>;
  changeMasterPassword(input: {
    currentMasterPassword: string;
    newMasterPassword: string;
  }): Promise<void>;
  status(): Promise<{ createdAt: string; confirmed: boolean }>;
  confirm(): Promise<void>;
}

async function readConfirmations(): Promise<Record<string, unknown>> {
  const key = STORAGE_KEYS.local.recoveryConfirmed;
  const raw: unknown = (await browser.storage.local.get(key))[key];
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
}

/** `sv.recoveryConfirmed.v1[userId]` — D8 checkbox state (TRD §5.3). */
async function setRecoveryConfirmed(userId: string, confirmed: boolean): Promise<void> {
  const current = await readConfirmations();
  await browser.storage.local.set({
    [STORAGE_KEYS.local.recoveryConfirmed]: { ...current, [userId]: confirmed },
  });
}

export function createRecoveryService(
  api: ApiClient,
  session: VaultSessionService,
  items: VaultService,
): RecoveryService {
  return {
    async start() {
      await session.requireAuth();
      await api.request('POST', '/vault/recovery/request');
    },

    async complete({ code, recoveryKey, newMasterPassword }) {
      const auth = await session.requireAuth();
      // Typos are caught locally, before the code is spent (AppFlow D10).
      const secret = parseRecoveryKey(recoveryKey);
      try {
        const rec = await api.request('POST', '/vault/recovery/verify', {
          body: { code },
          schema: recoveryVerifyResponseSchema,
        });
        const recoveryKek = await deriveRecoveryKek(secret, fromBase64(rec.recoverySalt));
        let dek: Uint8Array;
        try {
          dek = await unwrapDek(
            fromWire(rec.recoveryWrappedDek),
            recoveryKek,
            dekRecoveryAad(auth.userId),
          );
        } catch {
          throw new AppError('WRONG_RECOVERY_KEY', WRONG_RECOVERY_KEY_MESSAGE);
        }
        try {
          const kdfSalt = randomBytes(16);
          const { kdf, kek } = await session.chooseKdf(newMasterPassword, kdfSalt);
          await api.request('POST', '/vault/recovery/complete', {
            body: {
              grant: rec.grant,
              kdf,
              kdfSalt: toBase64(kdfSalt),
              wrappedDek: toWire(await wrapDek(dek, kek, dekAad(auth.userId))),
            },
            schema: vaultKeysDtoSchema,
          });
          await session.openSession(auth.userId, dek);
        } finally {
          dek.fill(0);
        }
        await items.invalidate();
        return await publishSessionState();
      } finally {
        secret.fill(0);
      }
    },

    async regenerate() {
      return session.withRawDek(async (dek, userId) => {
        const recovery = createRecoveryKey();
        try {
          const recoverySalt = randomBytes(16);
          const recoveryKek = await deriveRecoveryKek(recovery.secret, recoverySalt);
          await api.request('PUT', '/vault/keys/recovery', {
            body: {
              recoverySalt: toBase64(recoverySalt),
              recoveryWrappedDek: toWire(await wrapDek(dek, recoveryKek, dekRecoveryAad(userId))),
            },
            schema: vaultKeysDtoSchema,
          });
          // D17 shows "not confirmed" until the user ticks the D8 checkbox for the new key.
          await setRecoveryConfirmed(userId, false);
          return { recoveryKey: recovery.display };
        } finally {
          recovery.secret.fill(0);
        }
      });
    },

    async status() {
      const auth = await session.requireAuth();
      const keys = await api.request('GET', '/vault/keys', { schema: vaultKeysDtoSchema });
      const confirmed = (await readConfirmations())[auth.userId] === true;
      return { createdAt: keys.recoveryCreatedAt, confirmed };
    },

    async confirm() {
      const auth = await session.requireAuth();
      await setRecoveryConfirmed(auth.userId, true);
    },

    async changeMasterPassword({ currentMasterPassword, newMasterPassword }) {
      await session.withRawDek(async (dek, userId) => {
        const keys = await api.request('GET', '/vault/keys', { schema: vaultKeysDtoSchema });
        // The current Master Password must really unwrap the stored DEK.
        const currentKek = await session.deriveKek(
          currentMasterPassword,
          fromBase64(keys.kdfSalt),
          keys.kdf,
        );
        try {
          (await unwrapDek(fromWire(keys.wrappedDek), currentKek, dekAad(userId))).fill(0);
        } catch {
          throw new AppError('WRONG_MASTER_PASSWORD', WRONG_MASTER_PASSWORD_MESSAGE);
        }
        const kdfSalt = randomBytes(16);
        const { kdf, kek } = await session.chooseKdf(newMasterPassword, kdfSalt);
        await api.request('PUT', '/vault/keys/master', {
          body: {
            kdf,
            kdfSalt: toBase64(kdfSalt),
            wrappedDek: toWire(await wrapDek(dek, kek, dekAad(userId))),
            keyVersion: keys.keyVersion,
          },
          schema: vaultKeysDtoSchema,
        });
      });
    },
  };
}
