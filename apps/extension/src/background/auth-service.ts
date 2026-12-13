/**
 * Account handlers (TRD §7 `auth.*`, `session.getState`). The token lives only in `sv.auth.v1`
 * (background-only); pages get `SessionState`, never the token.
 */
import { STORAGE_KEYS, tokenResponseSchema, type TokenResponse } from '@securevault/shared';
import { browser } from 'wxt/browser';
import type { ApiClient } from './api-client.js';
import type { Handlers } from './router.js';
import {
  clearAccountSession,
  computeSessionState,
  publishSessionState,
  setLockReason,
} from './session-state.js';
import { bumpVaultEpoch, readAuth, readVaultSession, removeKeys, writeAuth } from './storage.js';

/** Store a fresh API session and drop anything left over from another account. */
async function signIn(res: TokenResponse): Promise<void> {
  const previous = await readVaultSession();
  if (previous !== null && previous.userId !== res.user.id) {
    bumpVaultEpoch();
    await removeKeys('session', [STORAGE_KEYS.session.vault, STORAGE_KEYS.session.vaultCache]);
  }
  await writeAuth({
    token: res.token,
    expiresAt: res.expiresAt,
    userId: res.user.id,
    email: res.user.email,
    hasVault: res.user.hasVault,
  });
  await setLockReason(null);
}

async function forgetRecoveryConfirmation(userId: string): Promise<void> {
  const key = STORAGE_KEYS.local.recoveryConfirmed;
  const raw: unknown = (await browser.storage.local.get(key))[key];
  if (typeof raw !== 'object' || raw === null || !(userId in raw)) return;
  const next = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([id]) => id !== userId),
  );
  await browser.storage.local.set({ [key]: next });
}

export function authHandlers(api: ApiClient): Handlers {
  return {
    'session.getState': () => computeSessionState(),

    'auth.register': async (body) => {
      await api.request('POST', '/auth/register', { body, auth: false });
      return {};
    },

    'auth.verifyEmail': async (body) => {
      const res = await api.request('POST', '/auth/verify-email', {
        body,
        auth: false,
        schema: tokenResponseSchema,
      });
      await signIn(res);
      return publishSessionState();
    },

    'auth.resendCode': async (body) => {
      await api.request('POST', '/auth/resend-code', { body, auth: false });
      return {};
    },

    // EMAIL_NOT_VERIFIED: the API has already emailed a new code; the error reaches the
    // dashboard, which navigates to D3 (AppFlow D4).
    'auth.login': async (body) => {
      const res = await api.request('POST', '/auth/login', {
        body,
        auth: false,
        schema: tokenResponseSchema,
      });
      await signIn(res);
      return publishSessionState();
    },

    'auth.logout': async () => {
      if ((await readAuth()) !== null) {
        try {
          await api.request('POST', '/auth/logout');
        } catch {
          // Offline or already revoked: the local session is cleared regardless.
        }
      }
      await clearAccountSession();
      return {};
    },

    'auth.requestPasswordReset': async (body) => {
      await api.request('POST', '/auth/password-reset/request', { body, auth: false });
      return {};
    },

    'auth.resetPassword': async (body) => {
      await api.request('POST', '/auth/password-reset/confirm', { body, auth: false });
      return {};
    },

    'auth.deleteAccount': async (body) => {
      const auth = await readAuth();
      await api.request('DELETE', '/me', { body });
      if (auth !== null) await forgetRecoveryConfirmation(auth.userId);
      // Cookie history is device data and is kept (AppFlow D18).
      await clearAccountSession();
      return {};
    },
  };
}
