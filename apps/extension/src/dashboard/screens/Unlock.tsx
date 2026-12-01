import { isAppError } from '@securevault/shared';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { send } from '../../lib/messaging.js';
import { cn } from '../../ui/cn.js';
import { Alert, Button, PasswordInput } from '../../ui/components/index.js';
import { COPY, messageFor } from '../errors.js';
import { useSession } from '../session.js';
import { AuthForm, standaloneLinkClass, ScreenTitle } from './auth-forms.js';

export const D9_NETWORK = "Can't reach the SecureVault server. Check your connection.";

/** D9 Unlock (AppFlow §5). Success → guard restores `?next=` or `#/`. */
export function Unlock() {
  const { state, setState, expectSignOut } = useSession();
  const [pw, setPw] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [network, setNetwork] = useState(false);
  const [shake, setShake] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null);

  const unlock = async (): Promise<void> => {
    if (pw === '') {
      setError('Enter your Master Password.');
      return;
    }
    setPending(true);
    setError(null);
    setNetwork(false);
    try {
      setState(await send('vault.unlock', { masterPassword: pw }));
    } catch (err) {
      if (isAppError(err) && err.code === 'WRONG_MASTER_PASSWORD') {
        setError(COPY.WRONG_MASTER_PASSWORD);
        setPw(''); // cleared & refocused (AppFlow D9)
        setShake((n) => n + 1);
        requestAnimationFrame(() => wrapper.current?.querySelector('input')?.focus());
      } else if (isAppError(err) && err.code === 'NETWORK_ERROR') {
        setNetwork(true);
      } else {
        setError(messageFor(err));
      }
    } finally {
      setPending(false);
    }
  };

  const signOut = async (): Promise<void> => {
    expectSignOut();
    await send('auth.logout').catch(() => undefined);
  };

  return (
    <>
      <ScreenTitle sub={state?.email ?? undefined}>Unlock your vault</ScreenTitle>
      {network && (
        <Alert variant="danger" className="mb-4">
          <span className="flex flex-wrap items-center justify-between gap-2">
            {D9_NETWORK}
            <Button size="sm" variant="secondary" onClick={() => void unlock()}>
              Retry
            </Button>
          </span>
        </Alert>
      )}
      <AuthForm label="Unlock" error={null} onSubmit={() => void unlock()}>
        <div
          ref={wrapper}
          key={shake}
          className={cn(shake > 0 && 'motion-safe:animate-[sv-shake_300ms_ease-in-out]')}
        >
          <PasswordInput
            label="Master Password"
            autoComplete="current-password"
            autoFocus
            value={pw}
            error={error}
            onChange={(e) => {
              setPw(e.target.value);
            }}
          />
        </div>
        <Button type="submit" fullWidth loading={pending}>
          Unlock
        </Button>
      </AuthForm>
      <div className="mt-6 flex flex-col items-center gap-2 text-body">
        <Link to="/recover-vault" className={standaloneLinkClass}>
          Forgot Master Password?
        </Link>
        <button type="button" className={standaloneLinkClass} onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </>
  );
}
