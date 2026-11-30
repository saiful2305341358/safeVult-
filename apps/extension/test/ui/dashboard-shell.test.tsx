// Plan step 3.9: dashboard shell — guard, redirects, lock toasts (AppFlow §2–3).
import type { SessionState } from '@securevault/shared';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveRedirect, safeNext, viewOf } from '../../src/dashboard/routes.js';

const S = {
  signedOut: { auth: 'signed_out', vault: 'none', email: null, lockReason: null },
  noVault: { auth: 'signed_in', vault: 'no_vault', email: 'a@example.com', lockReason: null },
  locked: { auth: 'signed_in', vault: 'locked', email: 'a@example.com', lockReason: null },
  unlocked: { auth: 'signed_in', vault: 'unlocked', email: 'a@example.com', lockReason: null },
} satisfies Record<string, SessionState>;

// ---- messaging mock: a controllable background ----
let current: SessionState = S.signedOut;
let listener: ((s: SessionState) => void) | null = null;
const sendMock = vi.fn((type: string): Promise<unknown> => {
  if (type === 'session.getState') return Promise.resolve(current);
  if (type === 'vault.list') return Promise.resolve({ items: [] });
  if (type === 'recovery.status')
    return Promise.resolve({ createdAt: '2026-11-01T00:00:00.000Z', confirmed: true });
  if (type === 'settings.get')
    return Promise.resolve({ theme: 'system', idleTimeoutMinutes: 30, trackingPaused: false });
  if (type === 'vault.lock') {
    current = { ...S.locked, lockReason: 'manual' };
    return Promise.resolve(current);
  }
  return Promise.resolve({});
});
vi.mock('../../src/lib/messaging.js', () => ({
  send: (type: string) => sendMock(type),
  onSessionChanged: (cb: (s: SessionState) => void) => {
    listener = cb;
    return () => {
      listener = null;
    };
  },
}));

const { DashboardApp, createDashboardRouter } = await import('../../src/dashboard/router.js');

function broadcast(s: SessionState): void {
  current = s;
  act(() => {
    listener?.(s);
  });
}

async function renderAt(hash: string, state: SessionState) {
  current = state;
  window.location.hash = hash;
  render(<DashboardApp router={createDashboardRouter()} />);
  await screen.findByRole('heading', { level: 1 });
}

const hashPath = (): string => window.location.hash.replace(/^#/, '');

beforeEach(() => {
  sendMock.mockClear();
});

afterEach(() => {
  window.location.hash = '';
});

describe('resolveRedirect (AppFlow §3 table)', () => {
  const ALL: [string, string][] = [
    ['/welcome', 'signed_out'],
    ['/register', 'signed_out'],
    ['/verify-email', 'signed_out'],
    ['/login', 'signed_out'],
    ['/forgot-password', 'signed_out'],
    ['/reset-password', 'signed_out'],
    ['/setup-vault', 'no_vault'],
    ['/unlock', 'locked'],
    ['/recover-vault', 'locked'],
    ['/', 'unlocked'],
    ['/passwords', 'unlocked'],
    ['/passwords/new', 'unlocked'],
    ['/passwords/abc', 'unlocked'],
    ['/passwords/abc/edit', 'unlocked'],
    ['/generator', 'unlocked'],
    ['/recovery', 'unlocked'],
  ];
  const states = {
    signed_out: S.signedOut,
    no_vault: S.noVault,
    locked: S.locked,
    unlocked: S.unlocked,
  } as const;

  it.each(ALL)('%s is allowed only for %s', (path, allowed) => {
    for (const [view, state] of Object.entries(states)) {
      const r = resolveRedirect(state, path, '');
      if (view === allowed) expect(r, `${path} as ${view}`).toBeNull();
      else expect(r, `${path} as ${view}`).not.toBeNull();
    }
  });

  it('disallowed routes go to the state home', () => {
    expect(resolveRedirect(S.signedOut, '/passwords', '')).toEqual({ to: '/welcome' });
    expect(resolveRedirect(S.noVault, '/unlock', '')).toEqual({ to: '/setup-vault' });
    expect(resolveRedirect(S.unlocked, '/login', '')).toEqual({ to: '/' });
    expect(resolveRedirect(S.locked, '/', '')).toEqual({ to: '/unlock' });
  });

  it('locked + unlocked-only route → /unlock?next=<route>', () => {
    expect(resolveRedirect(S.locked, '/passwords/abc', '')).toEqual({
      to: '/unlock?next=%2Fpasswords%2Fabc',
    });
    expect(resolveRedirect(S.locked, '/passwords', '?q=gh')).toEqual({
      to: '/unlock?next=%2Fpasswords%3Fq%3Dgh',
    });
  });

  it('unlocked on /unlock?next= → next (only safe, known unlocked routes)', () => {
    expect(resolveRedirect(S.unlocked, '/unlock', '?next=%2Fpasswords%2Fabc')).toEqual({
      to: '/passwords/abc',
    });
    expect(resolveRedirect(S.unlocked, '/unlock', '?next=%2F%2Fevil.example')).toEqual({ to: '/' });
    expect(resolveRedirect(S.unlocked, '/unlock', '?next=https%3A%2F%2Fevil.example')).toEqual({
      to: '/',
    });
    expect(resolveRedirect(S.unlocked, '/unlock', '?next=%2Flogin')).toEqual({ to: '/' });
    expect(safeNext('/settings')).toBeNull();
  });

  it('settings: unlocked and locked; others go home', () => {
    expect(resolveRedirect(S.unlocked, '/settings', '')).toBeNull();
    expect(resolveRedirect(S.locked, '/settings', '')).toBeNull();
    expect(resolveRedirect(S.signedOut, '/settings', '')).toEqual({ to: '/welcome' });
  });

  it('/recovery-key needs a pending key; a pending key pins the user to it', () => {
    expect(resolveRedirect(S.unlocked, '/', '', true)).toEqual({ to: '/recovery-key' });
    expect(resolveRedirect(S.unlocked, '/passwords', '', true)).toEqual({ to: '/recovery-key' });
    expect(resolveRedirect(S.unlocked, '/recovery-key', '', false)).toEqual({ to: '/' });
    expect(resolveRedirect(S.unlocked, '/recovery-key', '', true)).toBeNull();
    expect(resolveRedirect(S.noVault, '/recovery-key', '', true)).toBeNull();
    expect(resolveRedirect(S.signedOut, '/recovery-key', '', true)).toEqual({ to: '/welcome' });
  });

  it('unknown routes → state home', () => {
    expect(resolveRedirect(S.locked, '/nope', '')).toEqual({ to: '/unlock' });
    expect(resolveRedirect(S.signedOut, '/passwords/a/b/c', '')).toEqual({ to: '/welcome' });
  });

  it('viewOf maps SessionState', () => {
    expect([S.signedOut, S.noVault, S.locked, S.unlocked].map(viewOf)).toEqual([
      'signed_out',
      'no_vault',
      'locked',
      'unlocked',
    ]);
  });
});

describe('rendered shell', () => {
  it.each([
    ['#/', S.signedOut, '/welcome', /Passwords that fill themselves/],
    ['#/passwords', S.noVault, '/setup-vault', 'Create Master Password'],
    ['#/login', S.unlocked, '/', 'Dashboard'],
    ['#/generator', S.locked, '/unlock?next=%2Fgenerator', 'Unlock your vault'],
    ['#/does-not-exist', S.locked, '/unlock', 'Unlock your vault'],
  ])('%s as %o → %s', async (hash, state, path, heading) => {
    await renderAt(hash, state);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(hashPath()).toBe(path);
  });

  it('lock event (idle) redirects to #/unlock?next=… with "Vault locked after inactivity"', async () => {
    await renderAt('#/passwords', S.unlocked);
    await screen.findByRole('heading', { name: 'All Passwords' });
    broadcast({ ...S.locked, lockReason: 'idle' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Unlock your vault' }),
    ).toBeInTheDocument();
    expect(hashPath()).toBe('/unlock?next=%2Fpasswords');
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(
      'Vault locked after inactivity',
    );
  });

  it('Lock now → manual lock toast "Vault locked" and #/unlock', async () => {
    await renderAt('#/', S.unlocked);
    await userEvent.click(await screen.findByRole('button', { name: 'Lock now' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Unlock your vault' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Vault locked')).toBeInTheDocument();
    expect(sendMock).toHaveBeenCalledWith('vault.lock');
  });

  it('unlock while on #/unlock?next= restores the requested route', async () => {
    await renderAt('#/unlock?next=%2Fgenerator', S.locked);
    broadcast(S.unlocked);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Password generator' }),
    ).toBeInTheDocument();
    expect(hashPath()).toBe('/generator');
  });

  it('a 401-style sign-out shows "Your session ended. Please log in again."', async () => {
    await renderAt('#/', S.unlocked);
    broadcast({ ...S.signedOut, lockReason: 'signed_out' });
    expect(
      await screen.findByRole('heading', { level: 1, name: /Passwords that fill themselves/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Your session ended. Please log in again.');
  });

  it('sidebar has the five sections + Lock now only when unlocked', async () => {
    await renderAt('#/', S.unlocked);
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const label of [
      'Dashboard',
      'All Passwords',
      'Password Generator',
      'Recovery',
      'Settings',
    ]) {
      expect(nav).toHaveTextContent(label);
    }
    expect(screen.getByRole('link', { current: 'page' })).toHaveAccessibleName('Dashboard');
    expect(screen.getByRole('button', { name: 'Lock now' })).toBeInTheDocument();
  });

  it('locked settings page renders without the sidebar', async () => {
    await renderAt('#/settings', S.locked);
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });
});
