/**
 * Dashboard route table and guard rules (AppFlow §3). Pure functions so the redirect logic is
 * tested exhaustively without rendering.
 */
import type { SessionState } from '@securevault/shared';

export type VaultView = 'signed_out' | 'no_vault' | 'locked' | 'unlocked';

export function viewOf(state: SessionState): VaultView {
  if (state.auth === 'signed_out') return 'signed_out';
  if (state.vault === 'unlocked') return 'unlocked';
  if (state.vault === 'no_vault') return 'no_vault';
  return 'locked';
}

export const STATE_HOME: Record<VaultView, string> = {
  signed_out: '/welcome',
  no_vault: '/setup-vault',
  locked: '/unlock',
  unlocked: '/',
};

/** Route patterns → states allowed to see them (AppFlow §3 table). */
export const ROUTE_ACCESS: readonly { pattern: RegExp; allow: readonly VaultView[] }[] = [
  { pattern: /^\/welcome$/, allow: ['signed_out'] },
  { pattern: /^\/register$/, allow: ['signed_out'] },
  { pattern: /^\/verify-email$/, allow: ['signed_out'] },
  { pattern: /^\/login$/, allow: ['signed_out'] },
  { pattern: /^\/forgot-password$/, allow: ['signed_out'] },
  { pattern: /^\/reset-password$/, allow: ['signed_out'] },
  { pattern: /^\/setup-vault$/, allow: ['no_vault'] },
  // D8: reachable only while a one-time key is pending (after D7: no_vault → unlocked, or D17).
  { pattern: /^\/recovery-key$/, allow: ['no_vault', 'unlocked'] },
  { pattern: /^\/unlock$/, allow: ['locked'] },
  { pattern: /^\/recover-vault$/, allow: ['locked'] },
  { pattern: /^\/$/, allow: ['unlocked'] },
  { pattern: /^\/passwords$/, allow: ['unlocked'] },
  { pattern: /^\/passwords\/new$/, allow: ['unlocked'] },
  { pattern: /^\/passwords\/[^/]+$/, allow: ['unlocked'] },
  { pattern: /^\/passwords\/[^/]+\/edit$/, allow: ['unlocked'] },
  { pattern: /^\/generator$/, allow: ['unlocked'] },
  { pattern: /^\/recovery$/, allow: ['unlocked'] },
  // D18: unlocked shows everything; locked shows only Appearance / Tracking / Sign out.
  { pattern: /^\/settings$/, allow: ['unlocked', 'locked'] },
];

/** Routes whose request is worth restoring after unlock (`?next=`). */
const UNLOCKED_ONLY = (path: string): boolean => {
  const r = ROUTE_ACCESS.find((x) => x.pattern.test(path));
  return r !== undefined && r.allow.length === 1 && r.allow[0] === 'unlocked';
};

/** A `?next=` value is honoured only if it is a known unlocked-only path (no open redirect). */
export function safeNext(next: string | null): string | null {
  if (next === null || !next.startsWith('/') || next.startsWith('//')) return null;
  const path = next.split('?')[0] ?? '';
  return UNLOCKED_ONLY(path) && path !== '/' ? next : null;
}

export interface Redirect {
  to: string;
}

/**
 * Where to go instead of `path`, or null if `path` may render.
 * - A pending Recovery Key → /recovery-key; /recovery-key without one → state home.
 * - Allowed route → stay.
 * - Locked/signed-out user on an unlocked-only route → state home; locked keeps `?next=`.
 * - Unlocked user on /unlock with `?next=` → that route.
 * - Unknown route → state home.
 */
export function resolveRedirect(
  state: SessionState,
  path: string,
  search: string,
  pendingRecoveryKey = false,
  recoveryReturnTo: string | null = null,
): Redirect | null {
  const view = viewOf(state);
  // A pending one-time key pins the user to D8 until it is confirmed.
  if (
    pendingRecoveryKey &&
    (view === 'unlocked' || view === 'no_vault') &&
    path !== '/recovery-key'
  ) {
    return { to: '/recovery-key' };
  }
  const params = new URLSearchParams(search);
  const route = ROUTE_ACCESS.find((r) => r.pattern.test(path));

  if (path === '/recovery-key' && !pendingRecoveryKey) {
    const back = view === 'unlocked' ? safeNext(recoveryReturnTo) : null;
    return { to: back ?? STATE_HOME[view] };
  }

  if (route?.allow.includes(view) === true) return null;

  if (view === 'unlocked') {
    const next = safeNext(params.get('next'));
    return { to: next ?? '/' };
  }
  if (view === 'locked' && route !== undefined && UNLOCKED_ONLY(path) && path !== '/') {
    const requested = `${path}${search}`;
    return { to: `/unlock?next=${encodeURIComponent(requested)}` };
  }
  return { to: STATE_HOME[view] };
}
