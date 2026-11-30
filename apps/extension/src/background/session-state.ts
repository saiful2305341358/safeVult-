/**
 * The one `SessionState` (AppFlow §2), computed from storage so it survives service-worker
 * restarts (TRD §5.4), and broadcast as `session.changed` on every transition.
 */
import { SESSION_CHANGED, STORAGE_KEYS, type SessionState } from '@securevault/shared';
import { browser } from 'wxt/browser';
import {
  lockRecordSchema,
  readAuth,
  readKey,
  readVaultSession,
  removeKeys,
  writeKey,
  type StoredLockReason,
} from './storage.js';

/**
 * SECURITY: TRD §5.3, §12.3 — content scripts must not be able to read `storage.session`
 * (DEK, pending captures). TRUSTED_CONTEXTS is also Chrome's default; setting it explicitly
 * guards against a future default change. Failure (an API not present) leaves the default.
 */
export async function restrictSessionStorage(): Promise<void> {
  try {
    await browser.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    // Older browsers without setAccessLevel already default to trusted contexts only.
  }
}

/** `null` records "locked since sign-in"; only an absent record means a browser restart. */
export async function setLockReason(reason: StoredLockReason | null): Promise<void> {
  await writeKey('session', STORAGE_KEYS.session.lock, { reason });
}

export async function computeSessionState(now: number = Date.now()): Promise<SessionState> {
  const lock = await readKey('session', STORAGE_KEYS.session.lock, lockRecordSchema);
  const auth = await readAuth();
  if (auth === null || Date.parse(auth.expiresAt) <= now) {
    return {
      auth: 'signed_out',
      vault: 'none',
      email: null,
      lockReason: lock?.reason === 'signed_out' ? 'signed_out' : null,
    };
  }
  if (!auth.hasVault) {
    return { auth: 'signed_in', vault: 'no_vault', email: auth.email, lockReason: null };
  }
  const vault = await readVaultSession();
  if (vault !== null && vault.userId === auth.userId) {
    return { auth: 'signed_in', vault: 'unlocked', email: auth.email, lockReason: null };
  }
  // Session storage is empty after a browser restart, so no record at all ⇒ restart.
  const reason = lock === null ? 'browser_restart' : lock.reason;
  return {
    auth: 'signed_in',
    vault: 'locked',
    email: auth.email,
    lockReason: reason === 'signed_out' ? null : reason,
  };
}

/** Send `session.changed` to open extension pages. No listener is not an error. */
export async function broadcastSessionState(state: SessionState): Promise<void> {
  try {
    await browser.runtime.sendMessage({ type: SESSION_CHANGED, payload: state });
  } catch {
    // "Receiving end does not exist" when no popup/dashboard is open.
  }
}

/** Recompute and broadcast; returns the new state (call after every transition). */
export async function publishSessionState(): Promise<SessionState> {
  const state = await computeSessionState();
  await broadcastSessionState(state);
  return state;
}

/**
 * Forget the account on this device: token, DEK, vault cache, pending captures (AppFlow §2:
 * logout, any API 401, account deletion). Cookie history and settings are device data and stay.
 */
export async function clearAccountSession(): Promise<SessionState> {
  await removeKeys('local', [STORAGE_KEYS.local.auth]);
  await removeKeys('session', [
    STORAGE_KEYS.session.vault,
    STORAGE_KEYS.session.vaultCache,
    STORAGE_KEYS.session.capture,
  ]);
  await setLockReason('signed_out');
  return publishSessionState();
}
