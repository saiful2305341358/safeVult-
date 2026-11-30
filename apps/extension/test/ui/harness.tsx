/**
 * Dashboard test harness: a controllable fake background behind `src/lib/messaging.ts`.
 * Use in a test file with:
 *   vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);
 */
import { AppError, type ErrorCode, type MessageType, type SessionState } from '@securevault/shared';
import { act, render, screen } from '@testing-library/react';
import { vi } from 'vitest';

/** Captured before any test installs fake timers (fake timers may replace `setImmediate`). */
const realSetImmediate = globalThis.setImmediate;

/**
 * Let React run work it scheduled outside `act` (state set by an async mocked `send`): passive
 * effects then register their timers before a test starts advancing fake time.
 */
export async function settle(): Promise<void> {
  await act(
    () =>
      new Promise<void>((resolve) => {
        realSetImmediate(resolve);
      }),
  );
}

export const STATES = {
  signedOut: { auth: 'signed_out', vault: 'none', email: null, lockReason: null },
  noVault: { auth: 'signed_in', vault: 'no_vault', email: 'a@example.com', lockReason: null },
  locked: { auth: 'signed_in', vault: 'locked', email: 'a@example.com', lockReason: null },
  unlocked: { auth: 'signed_in', vault: 'unlocked', email: 'a@example.com', lockReason: null },
} satisfies Record<string, SessionState>;

type Handler = (payload: unknown) => unknown;

const bg = {
  state: STATES.signedOut as SessionState,
  handlers: new Map<string, Handler>(),
  listener: null as ((s: SessionState) => void) | null,
};

export const sendMock = vi.fn((type: MessageType, payload?: unknown): Promise<unknown> => {
  const h = bg.handlers.get(type);
  if (h !== undefined) {
    try {
      return Promise.resolve(h(payload));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }
  if (type === 'session.getState') return Promise.resolve(bg.state);
  if (type === 'vault.list') return Promise.resolve({ items: [] });
  if (type === 'recovery.status')
    return Promise.resolve({ createdAt: '2026-11-01T00:00:00.000Z', confirmed: true });
  if (type === 'settings.get') {
    return Promise.resolve({ theme: 'system', idleTimeoutMinutes: 30, trackingPaused: false });
  }
  return Promise.resolve({});
});

export const messagingMock = {
  send: (type: MessageType, payload?: unknown) => sendMock(type, payload),
  onSessionChanged: (cb: (s: SessionState) => void) => {
    bg.listener = cb;
    return () => {
      bg.listener = null;
    };
  },
};

/** Respond to `type` with `fn(payload)`; throw an `AppError` with `fail()`. */
export function on(type: MessageType, fn: Handler): void {
  bg.handlers.set(type, fn);
}

export function fail(code: ErrorCode, message: string = code, details?: unknown): never {
  throw new AppError(code, message, details);
}

export function broadcast(s: SessionState): void {
  bg.state = s;
  act(() => {
    bg.listener?.(s);
  });
}

export function resetHarness(state: SessionState = STATES.signedOut): void {
  bg.state = state;
  bg.handlers.clear();
  sendMock.mockClear();
}

export function setBackgroundState(s: SessionState): void {
  bg.state = s;
}

export const hashPath = (): string => window.location.hash.replace(/^#/, '');

/** Render the whole dashboard at `hash` with the background in `state`. */
export async function renderDashboard(hash: string, state: SessionState): Promise<void> {
  const { DashboardApp, createDashboardRouter } = await import('../../src/dashboard/router.js');
  bg.state = state;
  window.location.hash = hash;
  render(<DashboardApp router={createDashboardRouter()} />);
  await screen.findByRole('heading', { level: 1 });
  await settle();
}

/** Payloads sent for `type`, in order. */
export function sent(type: MessageType): unknown[] {
  return sendMock.mock.calls.filter((c) => c[0] === type).map((c) => c[1]);
}
