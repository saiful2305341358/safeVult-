/**
 * Session context for the dashboard (AppFlow §2–3): initial `session.getState`, then live
 * `session.changed` broadcasts. Shows the lock / sign-out toasts on transitions.
 */
import type { SessionState } from '@securevault/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onSessionChanged, send } from '../lib/messaging.js';
import { useToast } from '../ui/components/index.js';

export const LOCK_TOAST = {
  idle: 'Vault locked after inactivity',
  manual: 'Vault locked',
} as const;
export const SESSION_ENDED_TOAST = 'Your session ended. Please log in again.';

export interface PendingRecoveryKey {
  key: string;
  from: 'setup' | 'regenerate';
}

interface SessionApi {
  state: SessionState | null;
  /**
   * One-time Recovery Key awaiting D8 confirmation. In memory only (never URL or storage); while
   * set, the guard keeps the user on `#/recovery-key` (AppFlow D7–D8, D17).
   */
  recoveryKey: PendingRecoveryKey | null;
  showRecoveryKey: (k: PendingRecoveryKey) => void;
  /** D8 confirmed: drop the key; the guard leaves D8 for `returnTo`. */
  clearRecoveryKey: () => void;
  /** Where D8 returns after confirmation (`#/` from setup, `#/recovery` from regenerate). */
  recoveryReturnTo: string | null;
  /** Adopt a state returned by an action (login, unlock…) without waiting for the broadcast. */
  setState: (s: SessionState) => void;
  refresh: () => Promise<void>;
  /** Call before a user-initiated sign-out so no "session ended" toast is shown. */
  expectSignOut: () => void;
}

const SessionContext = createContext<SessionApi | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setRaw] = useState<SessionState | null>(null);
  const [recoveryKey, setRecoveryKey] = useState<PendingRecoveryKey | null>(null);
  const [recoveryReturnTo, setRecoveryReturnTo] = useState<string | null>(null);
  const toast = useToast();
  const prev = useRef<SessionState | null>(null);
  const signOutExpected = useRef(false);

  const adopt = useCallback(
    (next: SessionState) => {
      const before = prev.current;
      prev.current = next;
      setRaw(next);
      if (before === null) return;
      if (before.vault === 'unlocked' && next.vault === 'locked') {
        if (next.lockReason === 'idle') toast.show({ kind: 'info', message: LOCK_TOAST.idle });
        else if (next.lockReason === 'manual')
          toast.show({ kind: 'info', message: LOCK_TOAST.manual });
      }
      if (next.auth === 'signed_out' || next.vault === 'locked') setRecoveryKey(null);
      if (before.auth === 'signed_in' && next.auth === 'signed_out') {
        if (!signOutExpected.current) toast.show({ kind: 'error', message: SESSION_ENDED_TOAST });
        signOutExpected.current = false;
      }
    },
    [toast],
  );

  const refresh = useCallback(async () => {
    adopt(await send('session.getState'));
  }, [adopt]);

  useEffect(() => {
    const off = onSessionChanged(adopt);
    void refresh().catch(() => undefined);
    return off;
  }, [adopt, refresh]);

  const api = useMemo<SessionApi>(
    () => ({
      state,
      recoveryKey,
      recoveryReturnTo,
      showRecoveryKey: (k: PendingRecoveryKey) => {
        setRecoveryReturnTo(null);
        setRecoveryKey(k);
      },
      clearRecoveryKey: () => {
        setRecoveryKey((cur) => {
          setRecoveryReturnTo(cur?.from === 'regenerate' ? '/recovery' : '/');
          return null;
        });
      },
      setState: adopt,
      refresh,
      expectSignOut: () => {
        signOutExpected.current = true;
      },
    }),
    [state, recoveryKey, recoveryReturnTo, adopt, refresh],
  );
  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (ctx === null) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
