import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Button, CodeInput, useToast } from '../../ui/components/index.js';
import { messageFor } from '../errors.js';
import { useSession } from '../session.js';
import { AuthForm, ScreenTitle } from './auth-forms.js';
import { useSubmit } from './use-submit.js';

export const RESEND_SECONDS = 60;

/** Countdown that starts at `seconds` and can be restarted. */
export function useCountdown(seconds: number): [number, () => void] {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => {
      setLeft((n) => n - 1);
    }, 1000);
    return () => {
      clearTimeout(t);
    };
  }, [left]);
  return [
    left,
    () => {
      setLeft(seconds);
    },
  ];
}

/** D3 Verify email (AppFlow §5). */
export function VerifyEmail() {
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';
  const { setState } = useSession();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [left, restart] = useCountdown(RESEND_SECONDS);
  const [resending, setResending] = useState(false);
  const s = useSubmit();

  if (email === '') return <Navigate to="/login" replace />;

  const verify = async (): Promise<void> => {
    if (!/^\d{6}$/.test(code)) {
      s.fail('Enter the 6-digit code.');
      return;
    }
    await s.run(async () => {
      setState(await send('auth.verifyEmail', { email, code }));
    });
  };

  const resend = async (): Promise<void> => {
    setResending(true);
    try {
      await send('auth.resendCode', { email, purpose: 'verify_email' });
      toast.show({ message: 'New code sent' });
      setCode('');
      restart();
    } catch (err) {
      s.setError(messageFor(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      <ScreenTitle sub={`We sent a 6-digit code to ${email}.`}>Verify your email</ScreenTitle>
      <AuthForm
        label="Verify email"
        error={s.error}
        failures={s.failures}
        onSubmit={() => void verify()}
      >
        <CodeInput
          label="Verification code"
          value={code}
          onChange={setCode}
          autoFocus
          error={s.error}
        />
        <Button type="submit" fullWidth loading={s.pending}>
          Verify
        </Button>
        <Button
          variant="ghost"
          fullWidth
          disabled={left > 0}
          loading={resending}
          onClick={() => void resend()}
        >
          {left > 0 ? `Resend code (${String(left)} s)` : 'Resend code'}
        </Button>
      </AuthForm>
    </>
  );
}
