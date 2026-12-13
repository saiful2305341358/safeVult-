/**
 * Typed access to chrome.storage (TRD §5.3). Every read is zod-validated: a corrupt or foreign
 * value reads as absent instead of flowing into the app. Never uses `storage.sync`.
 */
import { STORAGE_KEYS, tokenSchema } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { z } from 'zod';

type Area = 'local' | 'session';

export async function readKey<T>(area: Area, key: string, schema: z.ZodType<T>): Promise<T | null> {
  const got = await browser.storage[area].get(key);
  const parsed = schema.safeParse(got[key]);
  return parsed.success ? parsed.data : null;
}

export async function writeKey(area: Area, key: string, value: unknown): Promise<void> {
  await browser.storage[area].set({ [key]: value });
}

export async function removeKeys(area: Area, keys: string[]): Promise<void> {
  await browser.storage[area].remove(keys);
}

/** `sv.auth.v1` (local): the API session. Removed on logout / 401. */
export const authRecordSchema = z
  .object({
    token: tokenSchema,
    expiresAt: z.iso.datetime({ offset: true }),
    userId: z.uuid(),
    email: z.string(),
    hasVault: z.boolean(),
  })
  .strict();
export type AuthRecord = z.infer<typeof authRecordSchema>;

/** `sv.vault.v1` (session): present ⇔ unlocked. SECURITY: TRD §12.3 — DEK only here. */
export const vaultSessionSchema = z
  .object({
    userId: z.uuid(),
    dekB64: z.string(),
    unlockedAt: z.number(),
    lastActivityAt: z.number(),
  })
  .strict();
export type VaultSession = z.infer<typeof vaultSessionSchema>;

/** `sv.lock.v1` (session, D-16). */
export const LOCK_REASONS = ['idle', 'manual', 'signed_out'] as const;
export type StoredLockReason = (typeof LOCK_REASONS)[number];
/** `reason: null` = locked since sign-in in this browser session (not a restart). */
export const lockRecordSchema = z.object({ reason: z.enum(LOCK_REASONS).nullable() }).strict();

export const readAuth = (): Promise<AuthRecord | null> =>
  readKey('local', STORAGE_KEYS.local.auth, authRecordSchema);
export const writeAuth = (auth: AuthRecord): Promise<void> =>
  writeKey('local', STORAGE_KEYS.local.auth, auth);
/**
 * Vault epoch: bumped synchronously — before any await — whenever the vault session is cleared or
 * replaced (lock, sign-out, account switch, new unlock). An operation that read the session earlier
 * compares it right before writing session data back, so it can never undo a lock by rewriting the
 * DEK or the vault cache (storage operations are applied in the order they are issued).
 * SECURITY: TRD §12.3, §5.3.
 */
let epoch = 0;
export const vaultEpoch = (): number => epoch;
export function bumpVaultEpoch(): void {
  epoch += 1;
}

export const readVaultSession = (): Promise<VaultSession | null> =>
  readKey('session', STORAGE_KEYS.session.vault, vaultSessionSchema);
